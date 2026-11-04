import { chatWithTools, type AgentMessage, type ChatStep, type ToolSpec } from "./openai.client";

export type { AgentMessage, ChatStep, ToolCall, ToolSpec } from "./openai.client";

/**
 * One function-calling turn of the assistant. `enabled` is false when no model is configured; callers then use
 * the deterministic command router instead.
 */
export abstract class AiToolChatService {
  abstract readonly enabled: boolean;
  abstract step(messages: AgentMessage[], tools: ToolSpec[]): Promise<ChatStep>;
}

export class OpenAiToolChatService extends AiToolChatService {
  readonly enabled = true;
  step(messages: AgentMessage[], tools: ToolSpec[]): Promise<ChatStep> {
    return chatWithTools(messages, tools);
  }
}

export class DisabledToolChatService extends AiToolChatService {
  readonly enabled = false;
  async step(): Promise<ChatStep> {
    throw new Error("no AI provider configured");
  }
}
