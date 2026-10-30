import type { RouterResult } from "@munshi/contracts";

export interface RouterInput {
  text: string;
  /** User's local calendar date, YYYY-MM-DD. */
  today: string;
  timezone: string;
  defaultCurrency: string;
  /** The user's own category names; a model must pick from these or leave the category empty. */
  expenseCategories: string[];
  incomeCategories: string[];
  /** False once the user's daily AI budget is spent: only deterministic commands are handled. */
  aiAllowed: boolean;
}

export type RoutedResult = RouterResult & { costMicros?: number };

/** The router returns proposals only. The server validates and executes them; the model has no tools. */
export abstract class AiRouterService {
  abstract route(input: RouterInput): Promise<RoutedResult>;
}

/** The provider answered with something that does not match the action contract. */
export class RouterOutputInvalidError extends Error {}
