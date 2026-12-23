import { HttpException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { CHANGE_ACTIONS, formatMoney, intentActionSchema, type Expense, type IntentAction, type ItemMatch } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { todayInTimeZone } from "../../common/time";
import { AiUsageService } from "../ai/ai-usage.service";
import { AiRouterService, RouterOutputInvalidError } from "../ai/router";
import { amountsInText, guardAmounts } from "../ai/amount-guard";
import { AMOUNT, ASK_PERIOD, ASK_WHEN, CURRENCY, currencyOf, HELP, routeByRules, toMinor } from "../ai/rule-router";
import { rangeFromWords } from "../../common/period";
import { parseSaveFollowUp } from "../documents/document-name";
import { cleanFilename, DocumentsService } from "../documents/documents.service";
import { AnalyticsService } from "../finance/analytics.service";
import { ReportsService } from "../finance/reports.service";
import { TransactionsService } from "../finance/transactions.service";
import { NotesService } from "../organizer/notes.service";
import { RemindersService } from "../organizer/reminders.service";
import { TasksService } from "../organizer/tasks.service";
import { resolveDateExpression } from "../organizer/date-expression";
import { AgentFailedError, AgentService, CLAIMS_CHANGE as AGENT_CLAIMS, endsWithQuestion, SERVER_RESULT, type AgentTurn } from "./agent.service";
import { asksForAll, saidByUser } from "./grounding";
import { SearchService } from "../search/search.service";
import { AgentToolsService } from "./agent-tools";
import { ChangeService, type ChangeAction, type ChangeUndo } from "./changes.service";
import { alertsIn, hasMore, splitRepeats } from "./repeat-alert";
import { amountQuestion, asBareText, isServerQuestion, parseBareList, parseItemAmounts, parseTextChoice, pricedList, textQuestion, type BareText, type PricedItem, type TextChoice } from "./text-choice";
import { isBareLink, linksIn, parseLinkSave } from "./link-save";

export interface OrchestrationInput {
  inboundMessageId: string;
  userId: string;
  text: string;
  /** Provider id of the bot message the user replied to, if any. */
  replyToProviderId?: string | null;
}

/** What a correction changed, kept so "undo" can put it back. */
interface CorrectionPayload {
  type: "correct";
  transaction_id: string;
  tx_type: "expense" | "income";
  previous: { amount_minor: number; currency: string };
  reverted?: boolean;
}

/** What a receipt category change replaced, stored on its message_actions row so "undo" can put it back. */
interface RecategorizeUndo {
  transaction_id: string;
  previous_category: string | null;
  reverted?: boolean;
}

interface Target {
  inboundId: string;
  entities: Entity[];
  ageMinutes: number;
  /** Set when the target message was itself a correction (undo reverts it instead of deleting). */
  correction?: CorrectionPayload;
  /** Set when the target message changed a receipt's category (undo restores it instead of deleting the expense). */
  recategorized?: RecategorizeUndo;
  /** Set when the target message edited, deleted, restored or confirmed records by name. */
  changes?: ChangeUndo[];
}

/** A list the user was asked to pick from ("which one?") or to confirm ("delete these 5?"). */
interface ChoicePayload {
  action: ChangeAction | Extract<IntentAction, { type: "document.send" }>;
  ids: string[];
  /** What was asked, when nothing else records it, so a retried job asks the same again. */
  question?: string;
}

/** A bank alert that was already saved, waiting for a yes to save its records once more. */
interface RepeatPayload {
  repeat: IntentAction[];
  ids: string[];
  question: string;
}

/** An expense or income saved from an earlier alert, as it is now. */
interface AlertRecord {
  id: string;
  type: "expense" | "income";
  name: string | null;
  amount_minor: number;
  currency: string;
  day: string;
  category: string | null;
  payment_method: string | null;
}

/** Text sent without saying what it is, waiting for the user's choice or, for an expense, for what it cost. */
interface TextPayload {
  stage: "choose" | "amount";
  text: string;
  list: BareText;
  question: string;
}

interface Entity {
  kind: "transaction" | "note" | "task" | "reminder" | "document";
  id: string;
  /** For transactions: expense or income. */
  txType?: "expense" | "income";
  label: string;
}

export interface OrchestrationResult {
  status: "done" | "needs_review" | "failed";
  error: string | null;
  reply: string;
  /** Saved documents to send back as files after the reply text. */
  documentIds?: string[];
}

interface UserRow {
  timezone: string;
  default_currency: string;
}

interface ActionRow {
  seq: number;
  action_type: string;
  entity_id: string | null;
  status: "pending" | "done" | "failed" | "skipped";
  payload_json: IntentAction;
  result_text: string | null;
}

interface PendingPayload {
  actions: IntentAction[];
  unresolved_index: number;
  question: string;
  attempts: number;
}

const HELP_TEXT =
  'I can save notes ("note: ..."), tasks ("task: ..."), reminders ("remind me tomorrow 5pm to call Sam"), expenses ("spent 500 on lunch"), income ("received 250000 from salary"), and answer "summary", "report last month", "biggest expense this year", "top merchants", "top items", "convert 50 usd to pkr", "search <words>" or "recent expenses". Send a receipt photo to log it.';
const PENDING_TTL_MINUTES = 15;
const HISTORY_TURNS = 6;
const MAX_CLARIFICATION_ATTEMPTS = 3;
const MAX_REPLY_CHARS = 3500;
const UNDO_WINDOW_MINUTES = 10;
const REVIEW_YES = /^(?:confirm(?:ed)?|yes|yep|yeah|ok(?:ay)?|correct|right|(?:yes,?\s+)?(?:it'?s|that'?s|looks)\s+(?:right|correct|good|fine|ok))[.!]?$/i;

/** A number from the list, "all", "cancel", or null when the user wrote about something else. */
export function choiceAnswer(kind: "pick" | "confirm", count: number, text: string): number | "all" | "cancel" | null {
  const t = text.trim().toLowerCase();
  if (/^(?:no|nope|cancel|stop|never ?mind|don'?t|leave it)[.!]?$/.test(t)) return "cancel";
  if (kind === "pick" && count === 1 && /^(?:yes|y|yeah|yep|ok(?:ay)?|sure|that one|this one)[.!]?$/.test(t)) return 1;
  if (kind === "confirm") return /^(?:yes|y|yeah|yep|ok(?:ay)?|sure|confirm|go ahead|do it|yes,? (?:delete|do it|go ahead)(?: them| it)?)[.!]?$/.test(t) ? "all" : null;
  if (/^(?:all|all of them|both|every one|everything)[.!]?$/.test(t)) return "all";
  const n = t.match(/^(?:number\s+|no\.?\s*|#|the\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:\s+one)?[.)]?$/);
  if (!n) return null;
  const i = Number(n[1]);
  return i >= 1 && i <= count ? i : null;
}
/** "add it again", "yes, save it": the other ways to say yes to saving a repeated alert. */
const ADD_AGAIN = /^(?:yes,?\s+)?(?:please\s+)?(?:(?:add|save|log)(?:\s+(?:it|this|that|them|both))?(?:\s+again)?|again)(?:\s+please)?[.!]?$/i;
/** How far back a pasted alert is compared with the ones already saved. */
const REPEAT_DAYS = 90;
const BULK_DELETE = /^(?:please\s+)?(?:delete|remove|clear|erase)\s+(?:all|every)\s+(?:of\s+)?(?:my\s+|the\s+)?(expense|income|note|task|todo|reminder|document|doc)s?(?:\s+(.+?))?[.!]?$/i;

/** "delete all expenses from yesterday". Null when more is said than a kind and a date; the agent handles that. */
export function parseBulkDelete(text: string, today: string): ItemMatch | null {
  const m = text.trim().match(BULK_DELETE);
  if (!m) return null;
  const noun = m[1]!.toLowerCase();
  const kind = noun === "todo" ? "task" : noun === "doc" ? "document" : (noun as ItemMatch["kind"]);
  const period = m[2]?.replace(/^(?:(?:i\s+)?(?:added|saved|made|created)\s+)?(?:from|in|on|of|for|during)?\s*/i, "").trim() || null;
  if (period && !rangeFromWords(period, today)) return null;
  return { kind, query: "", period, all: true };
}

/** "delete all expenses except today": what to leave out can't be checked, so nothing is deleted. */
const DELETE_EXCEPT = /^(?:please\s+)?(?:delete|remove|clear|erase)\s+(?:all|every|everything)\b.*\b(?:except|excluding|other than|apart from|but not|but)\b/i;
const UNDO = /^(?:please\s+)?undo(?:\s+(?:that|it|this|please|(?:the\s+)?last(?:\s+(?:one|change|action))?))*[.!]?$/i;
/** "send me my ID card". Only used when a saved document has that name. */
const SEND = /^(?:(?:please|can you|could you)\s+)*send\s+(?:me\s+)?(?:(?:my|the|a copy of)\s+)*(.+?)(?:\s+please)?[.!?]*$/i;
/** Something in a reminder that may be a time the fixed command could not read, so the agent should look at it. */
const TIME_HINT = /\d|\b(?:today|tonight|tomorrow|morning|afternoon|evening|night|noon|midnight|hour|minute|day|week|month|year|every|each|daily|weekly|monthly|yearly|(?:mon|tues|wednes|thurs|fri|satur|sun)day)s?\b/i;
const ONE_DELETE = /^(?:please\s+)?(?:can you\s+)?(?:delete|remove|erase)\s+(.+?)(?:\s+from\s+(?:my\s+|the\s+)?(expense|income|note|task|todo|reminder|document|doc)s?)?(?:\s+please)?[.!?]?$/i;
const KIND_WORD = /^(.*?)\s*\b(expense|income|note|task|todo|reminder|document|doc)\b$/i;
/** Words that need the conversation, a part of a record, or a second request to be understood: the agent handles those. */
const NEEDS_CONTEXT = /\b(?:it|that|this|them|those|these|one|ones|last|latest|previous|recent|newest|oldest|first|second|third|biggest|largest|smallest|all|every|everything|both|then|or|except|but|from|in|inside|out of|word|line|category|photo|undo)\b/i;

/** "delete the uber expense", "delete Tile Bill (Invoice) - Added on 2026-12-04". Null when a name alone doesn't say what is meant. */
export function parseDelete(text: string): { kind: ItemMatch["kind"] | null; query: string } | null {
  const m = text.trim().match(ONE_DELETE);
  if (!m || text.includes("\n") || looksCompound(text)) return null;
  const called = m[1]!.match(/^(?:the\s+|my\s+)?(expense|income|note|task|todo|reminder|document|doc)\s+(?:called|named|titled)\s+(.+)$/i);
  if (called && !m[2]) return parseDelete(`delete ${called[2]!} from ${called[1]!}`);
  const tail = m[1]!.match(KIND_WORD);
  const noun = (m[2] ?? tail?.[2])?.toLowerCase();
  const kind = noun === "todo" ? "task" : noun === "doc" ? "document" : ((noun as ItemMatch["kind"] | undefined) ?? null);
  const query = (m[2] ? m[1]! : tail ? tail[1]! : m[1]!).replace(/^(?:the|my|an?)(?:\s+|$)/i, "").replace(/[*_“”"]/g, "").trim();
  // "delete photo" may name a document titled "Photo"; it is only offered, and without one the agent takes over.
  return query.length < 2 || query.length > 200 || (NEEDS_CONTEXT.test(query) && !/^photo$/i.test(query)) ? null : { kind, query };
}

const MAX_FILES_PER_REPLY = 3;
/** A menu answer ("2") is not an amount the user gave, so it must not support one later. */
const MENU_NUMBER = /^\s*[1-5][.)]?\s*$/;
const CORRECTION = new RegExp(String.raw`^(?:that was|it was|change (?:that|it) to|correct(?:ion)?(?: it)?(?: to)?|actually|(?:no,?\s+)?(?:the )?(?:total|amount) (?:is|was|should be))\s+(?:rs\.?\s*)?${AMOUNT}${CURRENCY}\s*$`, "i");

/** "spent 500 on lunch and remind me tomorrow..." is two requests; the command patterns would swallow the second into the first. */
const COMPOUND = /\b(?:and|then|also|plus)\s+(?:then\s+)?(?:remind|note|task|add|tell|show|save|log|list|what|how|convert|set|create)\b/i;
const looksCompound = (text: string): boolean => COMPOUND.test(text) && !/^(?:note|task|remind(?: me)?)\s*:/i.test(text);
const CLAIMS_CHANGE = /\b(?:saved|added|created|recorded|logged|scheduled|updated|changed|transferred|deleted|done)\b/i;

const expenseOf = (e: PricedItem): IntentAction => ({
  type: "expense.create",
  payload: { merchant: e.name, transaction_date: e.day, amount_minor: e.amount_minor, currency: e.currency, category: null, payment_method: null },
});

const isDateAction = (a: IntentAction): a is Extract<IntentAction, { type: "task.create" | "reminder.create" }> =>
  a.type === "reminder.create" || (a.type === "task.create" && !!a.payload.due_expression);

const dateExpressionOf = (a: IntentAction): string =>
  a.type === "reminder.create" ? a.payload.date_expression : a.type === "task.create" ? (a.payload.due_expression ?? "") : "";

/**
 * Turns a routed message into domain operations. The router only proposes; every action is re-validated
 * by the owning service, dates are resolved deterministically here, and each action is executed at most
 * once per message (message_actions + dedupe keys), so retries and replays never duplicate records.
 */
@Injectable()
export class OrchestratorService {
  private readonly log = new Logger(OrchestratorService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly router: AiRouterService,
    private readonly aiUsage: AiUsageService,
    private readonly transactions: TransactionsService,
    private readonly notes: NotesService,
    private readonly tasks: TasksService,
    private readonly reminders: RemindersService,
    private readonly reports: ReportsService,
    private readonly analytics: AnalyticsService,
    private readonly agent: AgentService,
    private readonly agentTools: AgentToolsService,
    private readonly documents: DocumentsService,
    private readonly changes: ChangeService,
    private readonly searcher: SearchService,
  ) {}

  /** A request that can't be carried out is answered, not retried: a retry fails the same way and holds up the user's next messages. */
  async handle(input: OrchestrationInput): Promise<OrchestrationResult> {
    try {
      return await this.route(input);
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
      this.log.warn(`message refused: ${this.reasonOf(err)}`);
      return { status: "failed", error: "refused", reply: `I couldn't do that: ${this.reasonOf(err)}` };
    }
  }

  private async route(input: OrchestrationInput): Promise<OrchestrationResult> {
    const replay = await this.replayIfHandled(input);
    if (replay) return replay;

    const text = input.text.trim();
    if (/^help$/i.test(text)) return this.done(HELP_TEXT);

    const user = (await this.pool.query<UserRow>("SELECT timezone, default_currency FROM users WHERE id = $1", [input.userId])).rows[0]!;

    // Changing something already saved. These act on a specific earlier message and never go through the router.
    if (UNDO.test(text)) return this.record(input, "undo", await this.undo(input));
    const repeated = await this.repeatedAlert(input, user, text);
    if (repeated) return repeated;
    // The answer to "what should I do with this?". Before corrections: "it was 4500" is then the price being asked for.
    const waiting = await this.openText(input.userId);
    if (waiting) {
      const answered = await this.answerText(input, user, waiting.payload, text);
      await this.closePending(waiting.id, answered ? "confirmed" : "cancelled"); // without an answer the user moved on
      if (answered) return answered;
    }
    const fix = text.match(CORRECTION);
    if (fix) return this.correct(input, fix[1]!, fix[2], fix[3]);

    // The user's answer to "which one?" or "delete these 5?".
    const choice = await this.openChoice(input.userId);
    if (choice) {
      const repeat = "repeat" in choice.payload ? choice.payload.repeat : null;
      const answer = repeat && ADD_AGAIN.test(text) ? "all" : choiceAnswer(choice.kind, choice.payload.ids.length, text);
      if (answer === "cancel") {
        await this.closePending(choice.id, "cancelled");
        return this.done("Okay, I left everything as it was.");
      }
      if (answer) {
        await this.closePending(choice.id, "confirmed");
        if ("repeat" in choice.payload) return this.run(input, user, choice.payload.repeat, 1);
        const ids = answer === "all" ? choice.payload.ids : [choice.payload.ids[answer - 1]!];
        const { action } = choice.payload;
        if (action.type === "document.send") return this.run(input, user, ids.slice(0, MAX_FILES_PER_REPLY).map((id) => ({ ...action, payload: { ...action.payload, ids: [id] } })), 1);
        return this.run(input, user, [{ ...choice.payload.action, payload: { ...choice.payload.action.payload, ids, all: ids.length > 1 } } as IntentAction], 1);
      }
      await this.closePending(choice.id, "cancelled"); // the user moved on
    }

    // "confirm" / "yes, that's right" after a receipt was saved for review.
    if (REVIEW_YES.test(text)) {
      const waiting = await this.reviewWaiting(input);
      if (waiting) return this.run(input, user, [{ type: "expense.confirm", payload: { kind: "expense", query: "", all: false, ids: [waiting] } }], 1);
    }

    // "delete all expenses from today": the same list and question every time, whatever the model would make of it.
    const bulk = parseBulkDelete(text, todayInTimeZone(user.timezone));
    if (bulk) return this.run(input, user, [{ type: "item.delete", payload: bulk }], 1);

    if (DELETE_EXCEPT.test(text)) return this.done("I can't leave some out when deleting, so I haven't deleted anything. Tell me what to delete instead, for example \"delete all expenses from yesterday\".");

    // "delete the uber expense": a name that fits one kind of record needs no model to find it.
    const del = parseDelete(text);
    if (del) {
      const kind = await this.changes.kindNamed({ userId: input.userId, today: todayInTimeZone(user.timezone), timezone: user.timezone }, del.query, del.kind);
      if (kind) return this.run(input, user, [{ type: "item.delete", payload: { kind, query: del.query, all: false } }], 1);
    }

    // "send me my ID card", when a document is called that. Anything else may need the conversation.
    const send = looksCompound(text) || text.includes("\n") ? null : text.match(SEND)?.[1];
    if (send && send.length <= 200 && (await this.agentTools.findDocuments(input.userId, send, user.timezone)).some((d) => d.named || d.exact)) {
      return this.run(input, user, [{ type: "document.send", payload: { query: send } }], 1);
    }

    // "save this link ..." or, after sending one, "save it as docs". A photo sent after the link is what "it" means instead.
    const keepLink = parseLinkSave(text);
    if (keepLink) {
      const here = linksIn(text);
      const links = here.length ? here : await this.recentLinks(input);
      if (links.length) return this.run(input, user, [this.linkNote(links, keepLink.name)], 1);
    }

    // A photo sent just before, to be kept as a document. Without such a photo the words are routed like any other message.
    const keep = parseSaveFollowUp(text);
    if (keep) {
      const saved = await this.savePhoto(input, keep.name);
      if (saved) return this.record(input, "document.save", this.done(saved.text), { type: "document.save", payload: { title: keep.name } }, saved.entityId);
    }

    const pending = await this.openPending(input.userId);
    if (pending) {
      if (/^(cancel|never ?mind|stop|forget it)$/i.test(text)) {
        await this.closePending(pending.id, "cancelled");
        return this.done("Okay, cancelled.");
      }
      const continued = await this.continuePending(input, user, pending.id, pending.payload, text);
      if (continued) return continued;
      await this.closePending(pending.id, "cancelled"); // the user moved on to something else
    }

    if (isBareLink(text)) return this.done('I can\'t open links, but I can keep this one for you. Reply "save it", or "save it as" and a name.');

    const categories = (await this.pool.query<{ name: string; kind: string }>("SELECT name, kind FROM categories WHERE user_id = $1 AND archived_at IS NULL", [input.userId])).rows;
    const routerInput = {
      text,
      today: todayInTimeZone(user.timezone),
      timezone: user.timezone,
      defaultCurrency: user.default_currency,
      expenseCategories: categories.filter((c) => c.kind === "expense").map((c) => c.name),
      incomeCategories: categories.filter((c) => c.kind === "income").map((c) => c.name),
      aiAllowed: await this.aiUsage.allowed(input.userId),
    };

    // Exact commands ("note: ...", "report last month") are handled deterministically and for free. Everything else
    // goes to the tool-calling agent when a model is configured and the user's daily AI budget allows it.
    const byRules = routeByRules(routerInput);
    const unrecognised = byRules.actions.length === 1 && byRules.actions[0]!.type === "clarify" && byRules.actions[0]!.payload.question === HELP;
    // The fixed command knew what was asked but not when; the agent reads more ways to say it.
    const asked = byRules.actions[0]?.type === "clarify" ? byRules.actions[0].payload.question : null;
    const needsWhen = asked === ASK_PERIOD || (asked === ASK_WHEN && TIME_HINT.test(text));
    if (unrecognised) {
      const list = parseBareList(text);
      if (list && !(await this.justAsked(input))) return this.askText(input, text, list);
    }
    if (this.agent.enabled && routerInput.aiAllowed && (unrecognised || needsWhen || looksCompound(text))) return this.runAgent(input, user, routerInput);

    let routed;
    try {
      routed = await this.router.route(routerInput);
      if (routed.costMicros) await this.aiUsage.reserve(input.userId).then(() => this.aiUsage.addCost(input.userId, routed!.costMicros!));
    } catch (err) {
      if (err instanceof RouterOutputInvalidError) {
        this.log.warn(`router output rejected: ${err.message.slice(0, 200)}`);
        return { status: "failed", error: "router_invalid", reply: "Sorry, I couldn't understand that. Try again, or send \"help\"." };
      }
      throw err; // transient provider error: retried by the queue
    }

    const clarify = routed.actions.find((a) => a.type === "clarify");
    if (clarify || routed.needs_clarification || routed.actions.length === 0) {
      return { status: "done", error: "clarification", reply: clarify?.type === "clarify" ? clarify.payload.question : HELP_TEXT };
    }
    // Edits and deletes by name come only from the agent's checked tool calls, never from the older single-shot router.
    const safe = routed.actions.filter((a) => !CHANGE_ACTIONS.has(a.type));
    if (safe.length === 0) return { status: "done", error: "clarification", reply: HELP_TEXT };
    return this.run(input, user, safe, 1);
  }

  // ---------- tool-calling agent ----------

  /**
   * The model reads through tools and proposes writes. Reads are answered from fixed queries; writes go through the
   * same validation, date resolution and idempotent execution as every other action, so the model never saves anything itself.
   */
  private async runAgent(input: OrchestrationInput, user: UserRow, ri: { today: string; timezone: string; defaultCurrency: string; expenseCategories: string[]; incomeCategories: string[] }): Promise<OrchestrationResult> {
    await this.aiUsage.reserve(input.userId);
    let res;
    try {
      res = await this.agent.run({
        ctx: { userId: input.userId, timezone: ri.timezone, today: ri.today, defaultCurrency: ri.defaultCurrency },
        text: input.text,
        expenseCategories: ri.expenseCategories,
        incomeCategories: ri.incomeCategories,
        history: (await this.history(input)).filter((h) => !isServerQuestion(h.assistant)),
      });
    } catch (err) {
      if (err instanceof AgentFailedError) {
        this.log.warn(`agent output rejected: ${err.message.slice(0, 200)}`);
        return { status: "failed", error: "agent_invalid", reply: 'Sorry, I couldn\'t understand that. Try again, or send "help".' };
      }
      throw err; // transient provider error: retried by the queue
    }
    await this.aiUsage.addCost(input.userId, res.costMicros);
    this.log.log(`agent: ${res.steps} step(s), ${res.actions.length} write(s), reads=${res.readsUsed}`);

    if (res.askWhatToSave) return this.askText(input, input.text.trim(), asBareText(input.text));

    const guarded = guardAmounts(input.text, { actions: res.actions, needs_clarification: false });
    if (guarded.needs_clarification) {
      const q = guarded.actions[0];
      return { status: "done", error: "clarification", reply: q?.type === "clarify" ? q.payload.question : HELP_TEXT };
    }

    const blocked = res.blockedWrite ? "I left out a change that didn't match what you wrote. If you want it, send it in your own words." : null;
    // A model talked into a change by injected text tends to report it as done; that claim is false once the change was refused.
    // Without a read there is nothing to report either, only the model's own explanation of the refusal.
    if (res.blockedWrite && res.answer && (!res.readsUsed || CLAIMS_CHANGE.test(res.answer))) res = { ...res, answer: null };
    // The model sometimes repeats a change from an earlier message along with the new one; that one was already done.
    // Asking for the same thing again in this message is a real request (there may be a second "tea").
    const repeats = await this.recentChanges(input);
    const seen = new Set<string>();
    const edits = res.actions.some((a) => a.type === "item.update");
    const fresh = res.actions.filter((a) => {
      if (!CHANGE_ACTIONS.has(a.type)) return true;
      // An edit sometimes comes with a confirmation nobody asked for.
      if (a.type === "expense.confirm" && edits && !/\b(?:confirm|approve|correct|right|ok(?:ay)?|yes|good)\b/i.test(input.text)) return false;
      const key = changeKey(a);
      const query = (a.payload as ItemMatch).query;
      if (seen.has(key) || (repeats.has(key) && query && !saidByUser(query, [input.text]))) return false;
      seen.add(key);
      return true;
    });
    if (fresh.length === 0 && res.actions.length > 0 && !res.answer && !res.clarification) return this.done("That's already done.");
    res = { ...res, actions: fresh };
    if (res.actions.length === 0) {
      const reply = [res.clarification ?? res.answer ?? (blocked ? null : HELP_TEXT), blocked].filter(Boolean).join("\n\n");
      return { status: "done", error: res.clarification ? "clarification" : null, reply: reply.slice(0, MAX_REPLY_CHARS) };
    }

    const asked = await this.askBulkDelete(input, ri, res.actions);
    if (asked) return asked;

    const done = await this.run(input, user, res.actions, 1);
    // The server already said what it changed; a model line saying the same (or more) is dropped.
    const extra = [res.readsUsed && res.answer && !AGENT_CLAIMS.test(res.answer) ? res.answer : null, res.clarification, blocked].filter(Boolean).join("\n");
    return extra ? { ...done, reply: `${done.reply}\n${extra}`.slice(0, MAX_REPLY_CHARS) } : done;
  }

  /**
   * Several deletes from one message are only run at once when the user named each record in it ("delete the tea and the
   * samosa"). Otherwise ("delete all expenses from today", split up by the model) they are listed and wait for "yes".
   */
  private async askBulkDelete(input: OrchestrationInput, ri: { today: string; timezone: string }, actions: IntentAction[]): Promise<OrchestrationResult | null> {
    const deletes = actions.filter((a): a is Extract<IntentAction, { type: "item.delete" }> => a.type === "item.delete");
    if (deletes.length < 2) return null;
    if (!asksForAll(input.text) && deletes.every((a) => a.payload.query && saidByUser(a.payload.query, [input.text]))) return null;
    const kind = deletes[0]!.payload.kind;
    const ask = await this.changes.askDelete({ userId: input.userId, today: ri.today, timezone: ri.timezone }, kind, deletes.filter((a) => a.payload.kind === kind).map((a) => a.payload));
    if (!ask) return this.done("I only delete several things at once when I'm sure which ones. Name them, or say for example \"delete all expenses from today\".");
    const rest = deletes.some((a) => a.payload.kind !== kind) || actions.length > deletes.length;
    const question = rest ? `${ask.text}\nI'll do one thing at a time, so send the rest after this.` : ask.text;
    await this.saveChoice(input, "confirm_items", { action: { type: "item.delete", payload: { kind, query: "", all: true } }, ids: ask.found.map((f) => f.id), question });
    return this.done(question);
  }

  /** Opens a question about saved records; only the latest one can be answered. */
  private async saveChoice(input: OrchestrationInput, type: "pick_item" | "confirm_items" | "save_text", payload: ChoicePayload | RepeatPayload | TextPayload): Promise<void> {
    await this.pool.query("UPDATE pending_actions SET status = 'cancelled' WHERE user_id = $1 AND action_type IN ('pick_item', 'confirm_items', 'save_text') AND status = 'open'", [input.userId]);
    await this.pool.query(
      `INSERT INTO pending_actions (user_id, inbound_message_id, action_type, payload_json, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [input.userId, input.inboundMessageId, type, JSON.stringify(payload), PENDING_TTL_MINUTES],
    );
  }

  // ---------- a bank alert sent twice ----------

  /**
   * A bank alert that was already saved is not saved again without asking. New alerts in the same message are saved as
   * usual. Null when nothing in the message repeats an alert whose record still exists.
   */
  private async repeatedAlert(input: OrchestrationInput, user: UserRow, text: string): Promise<OrchestrationResult | null> {
    if (alertsIn(text).length === 0) return null;
    const saved = await this.savedAlerts(input);
    const split = splitRepeats(text, [...saved.keys()]);
    if (!split) return null;
    const records = [...new Map(split.repeated.flatMap((a) => saved.get(a)!).map((r) => [r.id, r])).values()];
    const today = todayInTimeZone(user.timezone);
    const lines = records.map((r) => `${r.name ?? (r.type === "income" ? "Income" : "Expense")} · ${formatMoney(r.amount_minor, r.currency)}${dayNote(r.day, today)}`);

    if (hasMore(split.rest)) {
      const done = await this.route({ ...input, text: split.rest });
      const left = [
        lines.length ? `Already saved before, so I left it out: ${lines.join("; ")}. To add it again, send it on its own.` : null,
        split.doubled ? "The same alert was in your message twice, so I used it once." : null,
      ].filter(Boolean);
      // Notes go first when the reply asks something, so the question stays last and can be answered.
      const parts = endsWithQuestion(done.reply) ? [...left, done.reply] : [done.reply, ...left];
      return { ...done, reply: parts.join("\n").slice(0, MAX_REPLY_CHARS) };
    }

    const question = lines.length > 1 ? `You already saved these:\n${lines.join("\n")}\nShould I add them again? (yes / no)` : `You already saved this one: ${lines[0]}. Should I add it again? (yes / no)`;
    const repeat = records.map((r): IntentAction =>
      r.type === "income"
        ? { type: "income.create", payload: { source: r.name ?? "Income", received_on: r.day, amount_minor: r.amount_minor, currency: r.currency } }
        : { type: "expense.create", payload: { merchant: r.name, transaction_date: r.day, amount_minor: r.amount_minor, currency: r.currency, category: r.category, payment_method: r.payment_method } },
    );
    await this.saveChoice(input, "confirm_items", { repeat, ids: records.map((r) => r.id), question });
    return { status: "done", error: "needs_clarification", reply: question };
  }

  /** Alerts from this user's earlier messages with the records they created that still exist, newest first. */
  private async savedAlerts(input: OrchestrationInput): Promise<Map<string, AlertRecord[]>> {
    const { rows } = await this.pool.query<{ text: string; records: AlertRecord[] }>(
      `SELECT i.text, jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type, 'name', t.counterparty, 'amount_minor', t.amount_minor, 'currency', t.currency,
                'day', t.occurred_on, 'category', c.name, 'payment_method', t.payment_method) ORDER BY m.seq) AS records
         FROM inbound_messages i
         JOIN message_actions m ON m.inbound_message_id = i.id AND m.action_type IN ('expense.create', 'income.create') AND m.status = 'done'
         JOIN transactions t ON t.id = m.entity_id AND t.user_id = $1 AND t.type IN ('expense', 'income') AND t.deleted_at IS NULL
         LEFT JOIN categories c ON c.id = t.category_id
        WHERE i.user_id = $1 AND i.text IS NOT NULL AND i.received_at > now() - make_interval(days => $3)
          AND i.seq < (SELECT seq FROM inbound_messages WHERE id = $2)
        GROUP BY i.id ORDER BY i.seq DESC`,
      [input.userId, input.inboundMessageId, REPEAT_DAYS],
    );
    const saved = new Map<string, AlertRecord[]>();
    for (const row of rows) {
      const alerts = alertsIn(row.text);
      for (const alert of alerts) {
        // A message with several alerts made several records: each alert's own is the one with its amount and name.
        const own = alerts.length === 1 ? row.records : ownRecord(alert, row.records);
        if (own.length && !saved.has(alert)) saved.set(alert, own);
      }
    }
    return saved;
  }

  // ---------- text sent without saying what it is ----------

  private async askText(input: OrchestrationInput, text: string, list: BareText): Promise<OrchestrationResult> {
    const question = textQuestion(list);
    await this.saveChoice(input, "save_text", { stage: "choose", text, list, question });
    return { status: "done", error: "needs_clarification", reply: question };
  }

  private async openText(userId: string): Promise<{ id: string; payload: TextPayload } | null> {
    const row = (
      await this.pool.query<{ id: string; payload_json: TextPayload }>(
        "SELECT id, payload_json FROM pending_actions WHERE user_id = $1 AND action_type = 'save_text' AND status = 'open' AND expires_at > now() ORDER BY expires_at DESC LIMIT 1",
        [userId],
      )
    ).rows[0];
    return row ? { id: row.id, payload: row.payload_json } : null;
  }

  /** Null when the message doesn't answer the open question. */
  private async answerText(input: OrchestrationInput, user: UserRow, p: TextPayload, answer: string): Promise<OrchestrationResult | null> {
    const choice: TextChoice | null = parseTextChoice(answer);
    if (p.stage === "amount") {
      if (choice?.kind === "ignore" && !/\d/.test(answer)) return this.done("Okay, I didn't save it.");
      const priced = parseItemAmounts(answer, p.list, user.default_currency, todayInTimeZone(user.timezone));
      return priced && this.run(input, user, priced.map(expenseOf), 1);
    }
    if (!choice) return null;
    switch (choice.kind) {
      case "ignore":
        return this.done("Okay, I didn't save it.");
      case "unclear":
        return this.askText(input, p.text, p.list);
      case "note":
        return this.run(input, user, [{ type: "note.create", payload: { title: choice.name ?? p.list.title, content: p.text, tags: [] } } as IntentAction], 1);
      case "tasks":
        return this.run(input, user, p.list.items.map((title) => ({ type: "task.create", payload: { title: title.slice(0, 200) } }) as IntentAction), 1);
      case "expense": {
        const priced = pricedList(p.list, user.default_currency);
        if (priced) return this.run(input, user, priced.map(expenseOf), 1);
        const question = amountQuestion(p.list);
        await this.saveChoice(input, "save_text", { ...p, stage: "amount", question });
        return { status: "done", error: "needs_clarification", reply: question };
      }
      case "document": {
        const name = choice.name ?? p.list.title ?? this.clip(p.list.items.join(", "), 40);
        const { document, created } = await this.documents.store(input.userId, Buffer.from(p.text, "utf8"), cleanFilename(name));
        const title = this.clip(document.title, 60);
        return this.record(input, "document.save", this.done(created ? `Saved “${title}” to your documents.` : `That's already in your documents as “${title}”.`), { type: "document.save", payload: { title: document.title } }, created ? document.id : undefined);
      }
    }
  }

  /** The bot's last message, in the past half hour, ended with a question that this one may answer. */
  private async justAsked(input: OrchestrationInput): Promise<boolean> {
    return endsWithQuestion((await this.history(input)).at(-1)?.assistant);
  }

  /**
   * The last few exchanges from the past half hour, so the model can resolve "yes", "tomorrow 5pm", "the second one"
   * or "this receipt". A photo or file appears as a marker plus its caption; its content is only reachable through a tool.
   */
  private async history(input: OrchestrationInput): Promise<AgentTurn[]> {
    const rows = (
      await this.pool.query<{ text: string | null; message_type: string; reply_text: string; acted: boolean }>(
        `SELECT text, message_type, reply_text, EXISTS (SELECT 1 FROM message_actions m WHERE m.inbound_message_id = inbound_messages.id AND m.status = 'done') AS acted
           FROM inbound_messages
          WHERE user_id = $1 AND (text IS NOT NULL OR message_type IN ('image', 'document')) AND reply_text IS NOT NULL
            AND seq < (SELECT seq FROM inbound_messages WHERE id = $2) AND received_at > now() - interval '30 minutes'
          ORDER BY seq DESC LIMIT $3`,
        [input.userId, input.inboundMessageId, HISTORY_TURNS],
      )
    ).rows;
    return rows.reverse().map((r) => {
      const marker = r.message_type === "image" ? "(sent a photo)" : r.message_type === "document" ? "(sent a file)" : null;
      const text = r.text?.slice(0, 1000) ?? "";
      return { user: marker ? `${marker}${text ? ` ${text}` : ""}` : text, assistant: `${r.acted ? `${SERVER_RESULT} ` : ""}${r.reply_text.slice(0, 1000)}`, userWords: MENU_NUMBER.test(text) ? "" : text };
    });
  }

  // ---------- undo and correction ----------

  /** Stores the outcome so a retried job replays the same reply instead of acting twice. */
  private async record(input: OrchestrationInput, type: string, result: OrchestrationResult, payload: object = { type }, documentId?: string): Promise<OrchestrationResult> {
    await this.pool.query(
      `INSERT INTO message_actions (user_id, inbound_message_id, seq, action_type, payload_json, status, result_text, entity_type, entity_id)
       VALUES ($1, $2, 0, $3, $4, 'done', $5, $6, $7) ON CONFLICT (inbound_message_id, seq) DO NOTHING`,
      [input.userId, input.inboundMessageId, type, JSON.stringify(payload), result.reply, documentId ? "document" : null, documentId ?? null],
    );
    return result;
  }

  /** The message being undone or corrected: the one replied to, otherwise the latest recent one that saved something. */
  private async findTarget(input: OrchestrationInput): Promise<Target | null> {
    const candidates: string[] = [];
    if (input.replyToProviderId) {
      const row = (
        await this.pool.query<{ in_reply_to: string }>(
          "SELECT in_reply_to FROM outbound_messages WHERE provider_message_id = $1 AND user_id = $2 AND in_reply_to IS NOT NULL",
          [input.replyToProviderId, input.userId],
        )
      ).rows[0];
      if (!row) return null;
      candidates.push(row.in_reply_to);
    } else {
      const recent = await this.pool.query<{ id: string }>(
        `SELECT id FROM inbound_messages
          WHERE user_id = $1 AND status IN ('done', 'needs_review')
            AND seq < (SELECT seq FROM inbound_messages WHERE id = $2)
            AND received_at > now() - make_interval(mins => $3)
          ORDER BY seq DESC LIMIT 8`,
        [input.userId, input.inboundMessageId, UNDO_WINDOW_MINUTES],
      );
      candidates.push(...recent.rows.map((r) => r.id));
    }
    for (const id of candidates) {
      const changes = await this.changesOf(input.userId, id);
      if (changes.length) {
        const age = (await this.pool.query<{ m: number }>("SELECT extract(epoch FROM now() - received_at) / 60 AS m FROM inbound_messages WHERE id = $1", [id])).rows[0]!.m;
        return { inboundId: id, entities: await this.liveEntities(input.userId, id), ageMinutes: Number(age), changes };
      }
      const correction = await this.correctionOf(input.userId, id);
      const recategorized = correction ? null : await this.recategorizationOf(input.userId, id);
      const changed = correction ?? (recategorized ? { transaction_id: recategorized.transaction_id } : null);
      const entities = changed ? await this.entityOfCorrection(input.userId, changed) : await this.liveEntities(input.userId, id);
      if (entities.length === 0) continue;
      const age = (await this.pool.query<{ m: number }>("SELECT extract(epoch FROM now() - received_at) / 60 AS m FROM inbound_messages WHERE id = $1", [id])).rows[0]!.m;
      return { inboundId: id, entities, ageMinutes: Number(age), correction: correction ?? undefined, recategorized: recategorized ?? undefined };
    }
    return null;
  }

  /** The correction a message made, unless it has already been reverted. */
  private async correctionOf(userId: string, inboundId: string): Promise<CorrectionPayload | null> {
    const row = (
      await this.pool.query<{ payload_json: CorrectionPayload }>(
        "SELECT payload_json FROM message_actions WHERE user_id = $1 AND inbound_message_id = $2 AND action_type = 'correct' AND payload_json ? 'transaction_id'",
        [userId, inboundId],
      )
    ).rows[0];
    return row && !row.payload_json.reverted ? row.payload_json : null;
  }

  /** The by-name changes a message made, newest first, without those already undone. */
  private async changesOf(userId: string, inboundId: string): Promise<ChangeUndo[]> {
    const rows = (
      await this.pool.query<{ payload_json: { undo_change?: ChangeUndo } }>(
        "SELECT payload_json FROM message_actions WHERE user_id = $1 AND inbound_message_id = $2 AND payload_json ? 'undo_change' AND status = 'done' ORDER BY seq DESC",
        [userId, inboundId],
      )
    ).rows;
    return rows.map((r) => r.payload_json.undo_change!).filter((u) => !u.reverted);
  }

  /** By-name changes done (and not undone) by this user's earlier messages in the undo window. */
  private async recentChanges(input: OrchestrationInput): Promise<Set<string>> {
    const rows = (
      await this.pool.query<{ payload_json: IntentAction & { undo_change?: ChangeUndo } }>(
        `SELECT m.payload_json FROM message_actions m JOIN inbound_messages i ON i.id = m.inbound_message_id
          WHERE m.user_id = $1 AND m.inbound_message_id <> $2 AND m.status = 'done' AND m.payload_json ? 'undo_change'
            AND i.received_at > now() - make_interval(mins => $3)`,
        [input.userId, input.inboundMessageId, UNDO_WINDOW_MINUTES],
      )
    ).rows;
    return new Set(rows.filter((r) => !r.payload_json.undo_change?.reverted).map((r) => changeKey(r.payload_json)));
  }

  private async recategorizationOf(userId: string, inboundId: string): Promise<RecategorizeUndo | null> {
    const row = (
      await this.pool.query<{ payload_json: { undo?: RecategorizeUndo } }>(
        "SELECT payload_json FROM message_actions WHERE user_id = $1 AND inbound_message_id = $2 AND action_type = 'expense.recategorize' AND status = 'done' ORDER BY seq DESC LIMIT 1",
        [userId, inboundId],
      )
    ).rows[0];
    const undo = row?.payload_json.undo;
    return undo && !undo.reverted ? undo : null;
  }

  private async entityOfCorrection(userId: string, c: { transaction_id: string }): Promise<Entity[]> {
    const t = (
      await this.pool.query<{ id: string; type: "expense" | "income"; counterparty: string | null; amount_minor: string; currency: string }>(
        "SELECT id, type, counterparty, amount_minor, currency FROM transactions WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL",
        [c.transaction_id, userId],
      )
    ).rows[0];
    return t ? [{ kind: "transaction", id: t.id, txType: t.type, label: `${t.type} ${t.counterparty ?? ""} ${formatMoney(Number(t.amount_minor), t.currency)}`.replace(/\s+/g, " ").trim() }] : [];
  }

  /** Records that message created and that still exist (not deleted, not cancelled). */
  private async liveEntities(userId: string, inboundId: string): Promise<Entity[]> {
    const fromActions = (kind: string) => `id IN (SELECT entity_id FROM message_actions WHERE inbound_message_id = $2 AND entity_type = '${kind}')`;
    const [tx, notes, tasks, reminders, documents] = await Promise.all([
      this.pool.query<{ id: string; type: "expense" | "income"; counterparty: string | null; amount_minor: string; currency: string }>(
        `SELECT id, type, counterparty, amount_minor, currency FROM transactions
          WHERE user_id = $1 AND deleted_at IS NULL AND (source_message_id = $2 OR ${fromActions("transaction")})`,
        [userId, inboundId],
      ),
      this.pool.query<{ id: string; content: string }>(`SELECT id, content FROM notes WHERE user_id = $1 AND deleted_at IS NULL AND ${fromActions("note")}`, [userId, inboundId]),
      this.pool.query<{ id: string; title: string }>(`SELECT id, title FROM tasks WHERE user_id = $1 AND deleted_at IS NULL AND ${fromActions("task")}`, [userId, inboundId]),
      this.pool.query<{ id: string; title: string }>(`SELECT id, title FROM reminders WHERE user_id = $1 AND status <> 'cancelled' AND ${fromActions("reminder")}`, [userId, inboundId]),
      // Only documents that message saved, not ones it sent back or renamed.
      this.pool.query<{ id: string; title: string }>(`SELECT id, coalesce(title, filename, 'Untitled') AS title FROM documents WHERE user_id = $1 AND deleted_at IS NULL AND id IN (SELECT entity_id FROM message_actions WHERE inbound_message_id = $2 AND entity_type = 'document' AND action_type = 'document.save')`, [userId, inboundId]),
    ]);
    return [
      ...tx.rows.map((r): Entity => ({ kind: "transaction", id: r.id, txType: r.type, label: `${r.type} ${r.counterparty ?? ""} ${formatMoney(Number(r.amount_minor), r.currency)}`.replace(/\s+/g, " ").trim() })),
      ...notes.rows.map((r): Entity => ({ kind: "note", id: r.id, label: `note "${this.clip(r.content, 40)}"` })),
      ...tasks.rows.map((r): Entity => ({ kind: "task", id: r.id, label: `task "${this.clip(r.title, 40)}"` })),
      ...reminders.rows.map((r): Entity => ({ kind: "reminder", id: r.id, label: `reminder "${this.clip(r.title, 40)}"` })),
      ...documents.rows.map((r): Entity => ({ kind: "document", id: r.id, label: `document "${this.clip(r.title, 40)}"` })),
    ];
  }

  private async undo(input: OrchestrationInput): Promise<OrchestrationResult> {
    const target = await this.findTarget(input);
    if (!target) {
      return this.done(input.replyToProviderId ? "There's nothing left to undo for that message." : "I don't see anything from the last 10 minutes to undo. You can delete older items in the dashboard.");
    }
    if (target.ageMinutes > UNDO_WINDOW_MINUTES) {
      return this.done(`Undo works for ${UNDO_WINDOW_MINUTES} minutes after saving. You can delete it in the dashboard.`);
    }
    let changedBack: string | null = null;
    if (target.changes) {
      // Same kind of change several times ("delete the tea and the samosa") is put back and reported as one.
      const groups: ChangeUndo[] = [];
      for (const c of target.changes) {
        const last = groups[groups.length - 1];
        if (last?.op === c.op) last.items = [...c.items, ...last.items];
        else groups.push({ op: c.op, items: [...c.items] });
      }
      const texts: string[] = [];
      for (const g of groups) texts.push(await this.changes.revert(input.userId, g));
      await this.pool.query(
        `UPDATE message_actions SET payload_json = jsonb_set(payload_json, '{undo_change,reverted}', 'true') WHERE inbound_message_id = $1 AND payload_json ? 'undo_change'`,
        [target.inboundId],
      );
      changedBack = texts.join("\n");
    }
    if (target.correction) {
      const c = target.correction;
      const current = c.tx_type === "income" ? await this.transactions.getIncome(input.userId, c.transaction_id) : await this.transactions.getExpense(input.userId, c.transaction_id);
      await this.transactions.update(input.userId, c.tx_type, c.transaction_id, { version: current.version, amount_minor: c.previous.amount_minor, currency: c.previous.currency });
      await this.pool.query(
        `UPDATE message_actions SET payload_json = payload_json || '{"reverted": true}'::jsonb WHERE inbound_message_id = $1 AND action_type = 'correct'`,
        [target.inboundId],
      );
      return this.done(`Reverted: ${formatMoney(current.amount_minor, current.currency)} → ${formatMoney(c.previous.amount_minor, c.previous.currency)}.`);
    }
    if (target.recategorized) {
      const r = target.recategorized;
      const current = await this.transactions.getExpense(input.userId, r.transaction_id);
      await this.transactions.update(input.userId, "expense", r.transaction_id, { version: current.version, category: r.previous_category });
      await this.pool.query(
        `UPDATE message_actions SET payload_json = jsonb_set(payload_json, '{undo,reverted}', 'true') WHERE inbound_message_id = $1 AND action_type = 'expense.recategorize'`,
        [target.inboundId],
      );
    }
    // A category change is reverted above; anything else that message created is removed like any other undo.
    const toRemove = target.recategorized ? await this.liveEntities(input.userId, target.inboundId) : target.entities;
    const reverted = target.recategorized ? `Reverted: category back to ${target.recategorized.previous_category ?? "Uncategorized"}.` : null;
    const removed: string[] = [];
    for (const e of toRemove) {
      try {
        if (e.kind === "transaction") await this.transactions.remove(input.userId, e.txType!, e.id);
        else if (e.kind === "note") await this.notes.remove(input.userId, e.id);
        else if (e.kind === "task") await this.tasks.remove(input.userId, e.id);
        else if (e.kind === "document") await this.documents.remove(input.userId, e.id);
        else await this.reminders.cancel(input.userId, e.id);
        removed.push(e.label);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err; // already gone: nothing to undo for this one
      }
    }
    const undone = removed.length ? `Undone: ${removed.join("; ")}.` : null;
    return this.done([changedBack, reverted, undone].filter(Boolean).join("\n") || "That was already removed.");
  }

  private async correct(input: OrchestrationInput, amount: string, suffix: string | undefined, currencyWord: string | undefined): Promise<OrchestrationResult> {
    const refuse = (reply: string) => this.record(input, "correct", this.done(reply));
    const target = await this.findTarget(input);
    const transactions = target?.entities.filter((e) => e.kind === "transaction") ?? [];
    if (!target || transactions.length === 0) return refuse("I don't see a recent expense or income to correct. You can edit older ones in the dashboard.");
    if (transactions.length > 1) return refuse("That message saved more than one amount. Reply to the one you mean, or edit it in the dashboard.");
    if (target.ageMinutes > UNDO_WINDOW_MINUTES && !input.replyToProviderId) return refuse("That was a while ago. Please edit it in the dashboard.");

    const entity = transactions[0]!;
    const current = entity.txType === "income" ? await this.transactions.getIncome(input.userId, entity.id) : await this.transactions.getExpense(input.userId, entity.id);
    const currency = currencyWord ? currencyOf(currencyWord, current.currency) : current.currency;
    const minor = toMinor(amount, suffix, currency);
    if (minor == null) return refuse("I couldn't read that amount. Try: that was 3500");

    await this.transactions.update(input.userId, entity.txType!, entity.id, { version: current.version, amount_minor: minor, currency });
    // Stating the amount is the user's own confirmation of a record that was waiting for review.
    if (entity.txType === "expense" && "status" in current && current.status === "pending_review") await this.transactions.confirm(input.userId, entity.id);
    const payload: CorrectionPayload = {
      type: "correct",
      transaction_id: entity.id,
      tx_type: entity.txType!,
      previous: { amount_minor: current.amount_minor, currency: current.currency },
    };
    return this.record(input, "correct", this.done(`Updated: ${formatMoney(current.amount_minor, current.currency)} → ${formatMoney(minor, currency)}.`), payload);
  }

  // ---------- running actions ----------

  /** Resolves dates first: if anything is ambiguous, nothing is executed and one question is asked. */
  /** Saves text read from a photo or file the user asked to keep as a note. Recorded like any other action, so "undo" works. */
  async saveNote(input: OrchestrationInput, title: string | null, content: string): Promise<OrchestrationResult> {
    const replay = await this.replayIfHandled(input);
    if (replay) return replay;
    const user = (await this.pool.query<UserRow>("SELECT timezone, default_currency FROM users WHERE id = $1", [input.userId])).rows[0]!;
    return this.run(input, user, [{ type: "note.create", payload: { title: title ?? undefined, content: content.slice(0, 20_000), tags: [] } } as IntentAction], 1);
  }

  private async run(input: OrchestrationInput, user: UserRow, actions: IntentAction[], attempts: number): Promise<OrchestrationResult> {
    const now = Date.now();
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i]!;
      if (!isDateAction(action)) continue;
      const res = resolveDateExpression(dateExpressionOf(action), now, user.timezone);
      if (res.kind === "resolved") continue;

      const title = action.payload.title;
      const question =
        res.kind === "ambiguous"
          ? `For "${title}": ${res.reason} When exactly? (Reply "cancel" to drop it.)`
          : `I couldn't work out when "${title}" should be. Try "tomorrow 5pm" or "monday 9am". (Reply "cancel" to drop it.)`;
      const payload: PendingPayload = { actions, unresolved_index: i, question, attempts };
      await this.pool.query(
        `INSERT INTO pending_actions (user_id, inbound_message_id, action_type, payload_json, expires_at)
         VALUES ($1, $2, 'date_clarification', $3, now() + make_interval(mins => $4))`,
        [input.userId, input.inboundMessageId, JSON.stringify(payload), PENDING_TTL_MINUTES],
      );
      return { status: "done", error: "needs_clarification", reply: question };
    }

    await this.pool.query(
      `INSERT INTO message_actions (user_id, inbound_message_id, seq, action_type, payload_json)
       SELECT $1, $2, ord - 1, a->>'type', a FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS t(a, ord)
       ON CONFLICT (inbound_message_id, seq) DO NOTHING`,
      [input.userId, input.inboundMessageId, JSON.stringify(actions)],
    );
    return this.executePending(input, user);
  }

  private async executePending(input: OrchestrationInput, user: UserRow): Promise<OrchestrationResult> {
    const rows = await this.loadActions(input.inboundMessageId);
    for (const row of rows) {
      if (row.status !== "pending") continue;
      const action = intentActionSchema.parse(row.payload_json);
      try {
        const result = await this.perform(input, user, row.seq, action);
        await this.pool.query(
          "UPDATE message_actions SET status = $3, result_text = $4, entity_type = $5, entity_id = $6 WHERE inbound_message_id = $1 AND seq = $2",
          [input.inboundMessageId, row.seq, result.skipped ? "skipped" : "done", result.text, result.entityType ?? null, result.entityId ?? null],
        );
      } catch (err) {
        // Validation-type failures are final for this action; anything else is retried with the whole job.
        if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
        const reason = this.reasonOf(err);
        await this.pool.query("UPDATE message_actions SET status = 'failed', result_text = $3 WHERE inbound_message_id = $1 AND seq = $2", [
          input.inboundMessageId,
          row.seq,
          `Couldn't ${this.verb(action)}: ${reason}`,
        ]);
      }
    }
    return this.compose(await this.loadActions(input.inboundMessageId));
  }

  private async perform(
    input: OrchestrationInput,
    user: UserRow,
    seq: number,
    action: IntentAction,
  ): Promise<{ text: string; entityType?: string; entityId?: string; skipped?: boolean }> {
    const userId = input.userId;
    const key = `wa:${input.inboundMessageId}:${seq}`;
    const today = todayInTimeZone(user.timezone);

    switch (action.type) {
      case "expense.create": {
        const p = action.payload;
        const category = await this.categoryName(userId, "expense", p.category);
        const e = await this.transactions.create(
          userId,
          "expense",
          { merchant: p.merchant ?? "Expense", transaction_date: p.transaction_date ?? today, amount_minor: p.amount_minor, currency: p.currency, category, payment_method: p.payment_method },
          key,
          "whatsapp",
        );
        return { text: `Saved expense: ${p.merchant ?? "Expense"} · ${formatMoney(p.amount_minor, p.currency)}${category ? ` · ${category}` : ""}${dayNote(p.transaction_date, today)}`, entityType: "transaction", entityId: e.id };
      }
      case "income.create": {
        const p = action.payload;
        const i = await this.transactions.create(
          userId,
          "income",
          { source: p.source, received_on: p.received_on ?? today, amount_minor: p.amount_minor, currency: p.currency },
          key,
          "whatsapp",
        );
        return { text: `Saved income: ${p.source} · ${formatMoney(p.amount_minor, p.currency)}${dayNote(p.received_on, today)}`, entityType: "transaction", entityId: i.id };
      }
      case "note.create": {
        const n = await this.notes.create(userId, { content: action.payload.content, title: action.payload.title ?? null, tags: action.payload.tags }, key);
        const links = linksIn(n.content);
        const text = links.join("\n") === n.content ? `Saved ${links.length > 1 ? "the links" : "the link"} to your notes${n.title ? ` as “${this.clip(n.title, 60)}”` : ""}:\n${this.clip(n.content, 300)}` : `Note saved${n.title ? ` as “${this.clip(n.title, 60)}”` : ""}: "${this.clip(n.content, 60)}"`;
        return { text, entityType: "note", entityId: n.id };
      }
      case "task.create": {
        const expr = action.payload.due_expression;
        const due = expr ? resolveDateExpression(expr, Date.now(), user.timezone) : null;
        const t = await this.tasks.create(
          userId,
          { title: action.payload.title, due_at: due?.kind === "resolved" ? new Date(due.instant).toISOString() : null },
          key,
        );
        return { text: `Task added: "${t.title}"${t.due_at ? ` · due ${this.when(Date.parse(t.due_at), user.timezone)}` : ""}`, entityType: "task", entityId: t.id };
      }
      case "reminder.create": {
        const res = resolveDateExpression(action.payload.date_expression, Date.now(), user.timezone);
        if (res.kind !== "resolved") throw new HttpException("Could not resolve the reminder time", 422);
        const r = await this.reminders.create(
          userId,
          { title: action.payload.title, scheduled_at: new Date(res.instant).toISOString(), timezone: user.timezone, recurrence_rule: action.payload.recurrence_rule ?? null },
          key,
        );
        return {
          text: `Reminder set: "${r.title}" · ${this.when(res.instant, user.timezone)}${r.recurrence_rule ? ` (${r.recurrence_rule.toLowerCase().replace("freq=", "repeats ")})` : ""}`,
          entityType: "reminder",
          entityId: r.id,
        };
      }
      case "expense.recategorize": {
        const target = await this.agentTools.recentExpense(userId);
        if (!target) return { text: "I don't see an expense from the last 30 minutes to change. You can edit older expenses in the dashboard.", skipped: true };
        const category = await this.categoryName(userId, "expense", action.payload.category);
        if (!category) throw new HttpException(`there's no expense category named "${this.clip(action.payload.category, 40)}"`, 422);
        const before = await this.transactions.getExpense(userId, target.id);
        const e = (await this.transactions.update(userId, "expense", target.id, { version: target.version, category })) as Expense;
        // No entity is recorded, so "undo" restores the old category instead of deleting the receipt's expense.
        const undo: RecategorizeUndo = { transaction_id: target.id, previous_category: before.category?.name ?? null };
        await this.pool.query("UPDATE message_actions SET payload_json = payload_json || jsonb_build_object('undo', $3::jsonb) WHERE inbound_message_id = $1 AND seq = $2", [
          input.inboundMessageId,
          seq,
          JSON.stringify(undo),
        ]);
        return { text: `Category set to ${category} for ${e.merchant ? this.clip(e.merchant, 40) : "the receipt"} · ${formatMoney(e.amount_minor, e.currency)}` };
      }
      case "document.send": {
        const picked = action.payload.ids?.[0];
        if (picked) {
          const d = (await this.pool.query<{ title: string }>("SELECT coalesce(title, filename, 'Untitled') AS title FROM documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [picked, userId])).rows[0];
          return d ? { text: `Sending “${this.clip(d.title, 60)}”.`, entityType: "document", entityId: picked } : { text: "That document no longer exists.", skipped: true };
        }
        const matches = await this.agentTools.findDocuments(userId, action.payload.query, user.timezone);
        // One document whose name contains the user's words wins over looser matches (same type, words inside the file).
        const named = matches.filter((d) => d.named);
        const found = named.length === 1 ? named : matches;
        if (found.length === 0) return { text: `I couldn't find a saved document matching "${this.clip(action.payload.query, 40)}". Ask "what documents do I have?" to see them.`, skipped: true };
        if (found.length > 1) {
          const shown = found.slice(0, 5);
          const list = shown.map((d, i) => `${i + 1}. ${this.clip(d.title, 60)} · added ${d.added}`).join("\n");
          await this.saveChoice(input, "pick_item", { action, ids: shown.map((d) => d.id) });
          return { text: `I found ${found.length > 5 ? "more than 5" : found.length} documents:\n${list}\nWhich one should I send? Reply with its number.`, skipped: true };
        }
        return { text: `Sending “${this.clip(found[0]!.title, 60)}”.`, entityType: "document", entityId: found[0]!.id };
      }
      case "document.save":
        return (await this.savePhoto(input, action.payload.title ?? null)) ?? { text: "I don't see a photo from the last 30 minutes to save. Send it again with a caption like \"save ID card\".", skipped: true };
      case "item.delete":
      case "item.update":
      case "item.restore":
      case "expense.confirm": {
        const out = await this.changes.execute({ userId, today, timezone: user.timezone }, action);
        if (out.kind === "done") {
          await this.pool.query("UPDATE message_actions SET payload_json = payload_json || jsonb_build_object('undo_change', $3::jsonb) WHERE inbound_message_id = $1 AND seq = $2", [
            input.inboundMessageId,
            seq,
            JSON.stringify(out.undo),
          ]);
          return { text: out.text };
        }
        if (out.kind === "pick" || out.kind === "confirm") {
          await this.saveChoice(input, out.kind === "pick" ? "pick_item" : "confirm_items", { action, ids: out.found.map((f) => f.id) });
        }
        return { text: out.text, skipped: true };
      }
      case "query":
        return { text: await this.query(userId, action.payload.operation, action.payload.params) };
      case "clarify":
        return { text: action.payload.question, skipped: true };
    }
  }

  private linkNote(links: string[], name: string | null): IntentAction {
    return { type: "note.create", payload: { content: links.join("\n"), title: name, tags: ["link"] } };
  }

  /** Links in the message replied to, otherwise in the user's latest message of the past half hour that had a link, photo or file. */
  private async recentLinks(input: OrchestrationInput): Promise<string[]> {
    const row = (
      await this.pool.query<{ text: string | null; message_type: string }>(
        `SELECT text, message_type FROM inbound_messages
          WHERE user_id = $1 AND seq < (SELECT seq FROM inbound_messages WHERE id = $2)
            AND (provider_message_id = $3 OR (received_at > now() - interval '30 minutes' AND (text ~* 'https?://' OR message_type IN ('image', 'document'))))
          ORDER BY (provider_message_id IS NOT DISTINCT FROM $3) DESC, seq DESC LIMIT 1`,
        [input.userId, input.inboundMessageId, input.replyToProviderId ?? null],
      )
    ).rows[0];
    return row && row.message_type === "text" ? linksIn(row.text ?? "") : [];
  }

  private async savePhoto(input: OrchestrationInput, name: string | null): Promise<{ text: string; entityType?: string; entityId?: string } | null> {
    const res = await this.documents.storeRecentPhoto(input.userId, input.inboundMessageId, name, input.replyToProviderId ?? null);
    if (!res) return null;
    const title = this.clip(res.document.title, 60);
    const text = res.created ? `Saved “${title}” to your documents.` : `That photo is already in your documents as “${title}”.`;
    // "undo" removes what this message saved; when a receipt was also logged, the reply promises it removes that expense instead.
    if (res.loggedExpense) return { text: `${text} I had also logged it as an expense; send "undo" to remove that.` };
    return res.created ? { text, entityType: "document", entityId: res.document.id } : { text };
  }

  // ---------- read-only queries ----------

  private async query(userId: string, op: string, params: Record<string, unknown>): Promise<string> {
    if (["top_transactions", "top_merchants", "top_items", "stats", "report", "convert"].includes(op) || (["summary", "category_totals"].includes(op) && Object.keys(params).length > 0)) {
      return this.analytics.answer(userId, op, params);
    }
    if (op === "summary") {
      const s = await this.reports.summary(userId, {});
      if (s.currencies.length === 0) return "Nothing recorded this month yet.";
      const lines = s.currencies.map(
        (c) => `${c.currency}: income ${formatMoney(c.income_minor, c.currency)} · spent ${formatMoney(c.net_expense_minor, c.currency)} · net ${formatMoney(c.net_flow_minor, c.currency)}`,
      );
      if (s.pending_review_count) lines.push(`${s.pending_review_count} record(s) await your review and are not counted.`);
      return `This month:\n${lines.join("\n")}`;
    }
    if (op === "category_totals") {
      const c = await this.reports.categories(userId, {});
      if (c.items.length === 0) return "No spending recorded this month yet.";
      return `Spending by category:\n${c.items.slice(0, 6).map((i) => `${i.category?.name ?? "Uncategorized"}: ${formatMoney(i.total_minor, i.currency)}`).join("\n")}`;
    }
    if (op === "search") {
      const q = typeof params.q === "string" ? params.q.trim() : "";
      if (!q) return "What should I search for?";
      const found = await this.searcher.search(userId, { q: q.replace(/^(?:(?:my|the|an?|for)\s+)+/i, "") || q, limit: 3 });
      if (found.length === 0) return `Nothing saved matches "${q}".`;
      const line = (r: (typeof found)[number]) => (r.type === "note" ? `Note: ${this.clip(r.snippet ?? r.title, 80)}` : `${r.type[0]!.toUpperCase()}${r.type.slice(1)}: ${this.clip(r.title, 80)}${(r.type === "expense" || r.type === "income") && r.snippet ? ` · ${r.snippet} · ${r.date}` : ""}`);
      return `Matching "${q}":\n${found.map((r) => `• ${line(r)}`).join("\n")}`;
    }
    if (op === "list_transactions") {
      const page = await this.transactions.list(userId, "expense", { limit: 5 });
      if (page.items.length === 0) return "No expenses recorded yet.";
      return `Recent expenses:\n${(page.items as { merchant: string | null; amount_minor: number; currency: string; transaction_date: string }[])
        .map((e) => `${e.merchant ?? "Expense"} · ${formatMoney(e.amount_minor, e.currency)} · ${e.transaction_date}`)
        .join("\n")}`;
    }
    return "I can't answer that yet.";
  }

  // ---------- clarification state ----------

  private async openPending(userId: string): Promise<{ id: string; payload: PendingPayload } | null> {
    await this.pool.query("UPDATE pending_actions SET status = 'expired' WHERE user_id = $1 AND action_type = 'date_clarification' AND status = 'open' AND expires_at <= now()", [userId]);
    const row = (
      await this.pool.query<{ id: string; payload_json: PendingPayload }>(
        "SELECT id, payload_json FROM pending_actions WHERE user_id = $1 AND action_type = 'date_clarification' AND status = 'open' ORDER BY expires_at DESC LIMIT 1",
        [userId],
      )
    ).rows[0];
    return row ? { id: row.id, payload: row.payload_json } : null;
  }

  private async openChoice(userId: string): Promise<{ id: string; kind: "pick" | "confirm"; payload: ChoicePayload | RepeatPayload } | null> {
    const row = (
      await this.pool.query<{ id: string; action_type: string; payload_json: ChoicePayload | RepeatPayload }>(
        `SELECT id, action_type, payload_json FROM pending_actions
          WHERE user_id = $1 AND action_type IN ('pick_item', 'confirm_items') AND status = 'open' AND expires_at > now()
          ORDER BY expires_at DESC LIMIT 1`,
        [userId],
      )
    ).rows[0];
    return row ? { id: row.id, kind: row.action_type === "pick_item" ? "pick" : "confirm", payload: row.payload_json } : null;
  }

  /** The expense waiting for review that "confirm" refers to: the one replied to, else the latest receipt of the last 30 minutes. */
  private async reviewWaiting(input: OrchestrationInput): Promise<string | null> {
    const row = (
      await this.pool.query<{ id: string }>(
        `SELECT t.id FROM transactions t JOIN inbound_messages m ON m.id = t.source_message_id
          WHERE t.user_id = $1 AND t.type = 'expense' AND t.status = 'pending_review' AND t.deleted_at IS NULL
            AND (m.id = (SELECT in_reply_to FROM outbound_messages WHERE provider_message_id = $2 AND user_id = $1)
                 OR ($2::text IS NULL AND m.received_at > now() - interval '30 minutes'
                     AND m.seq = (SELECT max(seq) FROM inbound_messages WHERE user_id = $1 AND message_type IN ('image', 'document') AND seq < (SELECT seq FROM inbound_messages WHERE id = $3))))
          ORDER BY m.seq DESC LIMIT 1`,
        [input.userId, input.replyToProviderId ?? null, input.inboundMessageId],
      )
    ).rows[0];
    return row?.id ?? null;
  }

  private closePending(id: string, status: "confirmed" | "cancelled"): Promise<unknown> {
    return this.pool.query("UPDATE pending_actions SET status = $2 WHERE id = $1", [id, status]);
  }

  /** The user's reply to "when exactly?". Returns null when the reply is not a time, i.e. a new request. */
  private async continuePending(input: OrchestrationInput, user: UserRow, pendingId: string, p: PendingPayload, answer: string): Promise<OrchestrationResult | null> {
    const res = resolveDateExpression(answer, Date.now(), user.timezone);
    if (res.kind === "invalid") return null;

    if (res.kind === "ambiguous") {
      if (p.attempts + 1 >= MAX_CLARIFICATION_ATTEMPTS) {
        await this.closePending(pendingId, "cancelled");
        return this.done("I still can't tell when you mean, so I've dropped that. Send it again with a specific day and time.");
      }
      const question = `${res.reason} When exactly? (Reply "cancel" to drop it.)`;
      await this.pool.query("UPDATE pending_actions SET payload_json = $2 WHERE id = $1", [pendingId, JSON.stringify({ ...p, attempts: p.attempts + 1, question })]);
      return this.done(question);
    }

    const resolvedIso = new Date(res.instant).toISOString();
    const actions = p.actions.map((a, i): IntentAction => {
      if (i !== p.unresolved_index) return a;
      if (a.type === "reminder.create") return { ...a, payload: { ...a.payload, date_expression: resolvedIso } };
      if (a.type === "task.create") return { ...a, payload: { ...a.payload, due_expression: resolvedIso } };
      return a;
    });
    await this.closePending(pendingId, "confirmed");
    return this.run(input, user, actions, p.attempts);
  }

  // ---------- replay and formatting ----------

  /** A retried job reuses what was already decided for this message instead of routing again. */
  private async replayIfHandled(input: OrchestrationInput): Promise<OrchestrationResult | null> {
    const rows = await this.loadActions(input.inboundMessageId);
    if (rows.length > 0) {
      if (rows.some((r) => r.status === "pending")) {
        const user = (await this.pool.query<UserRow>("SELECT timezone, default_currency FROM users WHERE id = $1", [input.userId])).rows[0]!;
        return this.executePending(input, user); // crashed mid-way: finish the remaining actions
      }
      return this.compose(rows);
    }
    const asked = (
      await this.pool.query<{ payload_json: PendingPayload }>("SELECT payload_json FROM pending_actions WHERE inbound_message_id = $1 LIMIT 1", [input.inboundMessageId])
    ).rows[0];
    return asked ? { status: "done", error: "needs_clarification", reply: asked.payload_json.question } : null;
  }

  private async loadActions(inboundMessageId: string): Promise<ActionRow[]> {
    return (
      await this.pool.query<ActionRow>("SELECT seq, action_type, entity_id, status, payload_json, result_text FROM message_actions WHERE inbound_message_id = $1 ORDER BY seq", [inboundMessageId])
    ).rows;
  }

  private compose(rows: ActionRow[]): OrchestrationResult {
    const failed = rows.filter((r) => r.status === "failed").length;
    const reply = rows.map((r) => r.result_text).filter(Boolean).join("\n").slice(0, MAX_REPLY_CHARS);
    const documentIds = [...new Set(rows.filter((r) => r.action_type === "document.send" && r.status === "done" && r.entity_id).map((r) => r.entity_id!))].slice(0, MAX_FILES_PER_REPLY);
    const files = documentIds.length ? { documentIds } : {};
    if (failed === 0) return { status: "done", error: null, reply, ...files };
    return { status: failed === rows.length ? "failed" : "needs_review", error: "action_failed", reply, ...files };
  }

  private done(reply: string): OrchestrationResult {
    return { status: "done", error: null, reply };
  }

  private async categoryName(userId: string, kind: "expense" | "income", wanted: string | null | undefined): Promise<string | undefined> {
    if (!wanted) return undefined;
    const row = (await this.pool.query<{ name: string }>("SELECT name FROM categories WHERE user_id = $1 AND kind = $2 AND archived_at IS NULL AND lower(name) = lower($3)", [userId, kind, wanted])).rows[0];
    return row?.name; // an unknown category is left empty rather than failing the whole save
  }

  private when(instant: number, timeZone: string): string {
    return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(instant));
  }

  private clip(text: string, max: number): string {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  }

  private verb(a: IntentAction): string {
    return { "expense.create": "save that expense", "income.create": "save that income", "note.create": "save that note", "task.create": "add that task", "reminder.create": "set that reminder", "expense.recategorize": "change that category", "document.save": "save that document", "document.send": "send that document", "item.delete": "delete that", "item.update": "change that", "item.restore": "restore that", "expense.confirm": "confirm that", query: "answer that", clarify: "ask that" }[a.type];
  }

  private reasonOf(err: HttpException): string {
    const r = err.getResponse();
    const message = typeof r === "string" ? r : ((r as { message?: unknown }).message ?? err.message);
    return String(Array.isArray(message) ? message[0] : message).slice(0, 120);
  }
}

/** " · 7 Dec 2026" when a record is dated another day than today, so a misread date shows in the reply. */
function dayNote(day: string | null | undefined, today: string): string {
  if (!day || day === today) return "";
  return ` · ${new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
}

function ownRecord(alert: string, records: AlertRecord[]): AlertRecord[] {
  const { amounts } = amountsInText(alert, 2);
  const priced = records.filter((r) => amounts.includes(r.amount_minor));
  const named = priced.filter((r) => r.name && saidByUser(r.name, [alert]));
  return (named.length ? named : priced).slice(0, 1);
}

/** What a by-name change does, ignoring how the server stored it: same type, record words and new values. */
function changeKey(a: IntentAction): string {
  const p = a.payload as { kind?: string; query?: string; period?: string | null; amount?: string | null; all?: boolean; changes?: Record<string, unknown> | null };
  const changes = Object.entries(p.changes ?? {}).filter(([, v]) => v != null).sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify([a.type, p.kind, (p.query ?? "").trim().toLowerCase(), p.period ?? null, p.amount ?? null, !!p.all, changes]);
}
