import type { Session } from "@/lib/workspaceTypes";

// Mirrors src-tauri/src/commands/chat_contract.rs.
export type QueuedMessage = { id: string; text: string };

export type ChatQuestion = {
  question: string;
  header: string;
  multiSelect: boolean;
  required: boolean;
  /** The user can answer in their own words. */
  custom: boolean;
  options: { label: string; description: string }[];
};

export type ChatChoice = { value: string; name: string; description: string };
export type ChatModel = ChatChoice & { resolved: string; efforts: string[] };
export type ChatOptions = { modes: ChatChoice[]; models: ChatModel[] };
export type ChatSetting = { type: "mode" | "model" | "effort"; value: string };

/** The mode in which Claude never asks. */
export const BYPASS_MODE = "bypassPermissions";

export type ChatEvent =
  | { type: "info"; model: string | null; mode: string | null; effort: string | null }
  | ({ type: "options" } & ChatOptions)
  | { type: "settingChanged"; setting: ChatSetting }
  | { type: "conversationReset" }
  | { type: "conversationStarted"; id: string }
  | { type: "userMessage"; id: string; text: string; waiting: boolean }
  | { type: "userMessageRead"; id: string }
  | { type: "userMessageReturned"; id: string }
  | { type: "queue"; items: QueuedMessage[] }
  | { type: "turnStarted" }
  | { type: "turnEnded"; outcome: "completed" | "interrupted" | "failed"; message: string | null }
  | { type: "textDelta"; id: string; text: string }
  | { type: "text"; id: string; text: string }
  | { type: "toolStarted"; id: string; tool: string; summary: string; detail: string; subagent: boolean }
  | { type: "toolEnded"; id: string; output: string; failed: boolean }
  | {
      type: "approvalRequested";
      id: string;
      tool: string;
      summary: string;
      detail: string;
      subagent: boolean;
      remember: string | null;
    }
  | { type: "questionRequested"; id: string; intro: string | null; questions: ChatQuestion[] }
  | { type: "requestClosed"; id: string }
  | { type: "notice"; text: string }
  | { type: "exited"; code: number | null; message: string | null };

export type ChatStart = { type: "started"; history: ChatEvent[] } | { type: "untrusted"; folder: string };

export type ChatDelivery = "now" | "afterTurn";

export type ChatAnswer =
  | { type: "allow"; remember: boolean }
  | { type: "deny" }
  | { type: "answers"; answers: string[][] };

export type ChatApproval = Extract<ChatEvent, { type: "approvalRequested" }>;
export type ChatQuestions = Extract<ChatEvent, { type: "questionRequested" }>;
export type ChatRequest = ChatApproval | ChatQuestions;

export type ChatToolEntry = {
  kind: "tool";
  id: string;
  tool: string;
  summary: string;
  detail: string;
  subagent: boolean;
  state: "running" | "done" | "failed" | "stopped";
  output?: string;
};

export type ChatEntry =
  | { kind: "user"; id: string; text: string; waiting: boolean }
  | { kind: "text"; id: string; text: string }
  | ChatToolEntry
  | { kind: "notice"; id: string; text: string; tone: "neutral" | "danger" };

export type ChatState = {
  /** "untrusted": nothing runs until the user trusts `untrustedFolder`. */
  phase: "starting" | "untrusted" | "ready" | "exited";
  untrustedFolder?: string;
  working: boolean;
  entries: ChatEntry[];
  queue: QueuedMessage[];
  requests: ChatRequest[];
  model?: string;
  mode?: string;
  effort?: string;
  options?: ChatOptions;
};

export const NEW_CHAT: ChatState = { phase: "starting", working: false, entries: [], queue: [], requests: [] };

export function isChatSession(session: Pick<Session, "kind" | "launchOptions">): boolean {
  return session.kind === "agent" && !!session.launchOptions?.chat;
}

// From the end: what changes is nearly always one of the last entries.
function patchEntry<K extends ChatEntry["kind"]>(
  entries: ChatEntry[],
  kind: K,
  id: string,
  patch: (entry: Extract<ChatEntry, { kind: K }>) => ChatEntry,
): ChatEntry[] | undefined {
  let index = entries.length - 1;
  while (index >= 0 && !(entries[index].kind === kind && entries[index].id === id)) index--;
  if (index < 0) return undefined;
  const next = [...entries];
  next[index] = patch(entries[index] as Extract<ChatEntry, { kind: K }>);
  return next;
}

function withNotice(state: ChatState, text: string, tone: "neutral" | "danger"): ChatEntry[] {
  return [...state.entries, { kind: "notice", id: `notice-${state.entries.length}`, text, tone }];
}

export function stopRunningTools(entries: ChatEntry[]): ChatEntry[] {
  return entries.map((e) => (e.kind === "tool" && e.state === "running" ? { ...e, state: "stopped" } : e));
}

export function applyChatEvent(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "info":
      return { ...state, model: event.model ?? state.model, mode: event.mode ?? state.mode, effort: event.effort ?? state.effort };
    case "options":
      return { ...state, options: { modes: event.modes, models: event.models } };
    case "userMessage": {
      const { id, text, waiting } = event;
      return { ...state, entries: [...state.entries, { kind: "user", id, text, waiting }] };
    }
    case "userMessageRead":
      return { ...state, entries: patchEntry(state.entries, "user", event.id, (e) => ({ ...e, waiting: false })) ?? state.entries };
    case "userMessageReturned":
      return { ...state, entries: state.entries.filter((e) => e.kind !== "user" || e.id !== event.id) };
    case "settingChanged":
    case "conversationStarted":
      return state;
    case "conversationReset":
      return { ...state, entries: state.entries.filter((e) => e.kind === "user" && e.waiting) };
    case "queue":
      return { ...state, queue: event.items };
    case "turnStarted":
      return { ...state, working: true };
    case "turnEnded": {
      const entries =
        event.outcome === "completed"
          ? state.entries
          : withNotice(state, event.message ?? "Stopped", event.outcome === "failed" ? "danger" : "neutral");
      return { ...state, working: false, entries: stopRunningTools(entries) };
    }
    case "textDelta":
    case "text": {
      const { id, text, type } = event;
      const entries =
        patchEntry(state.entries, "text", id, (e) => ({ ...e, text: type === "text" ? text : e.text + text })) ??
        [...state.entries, { kind: "text" as const, id, text }];
      return { ...state, entries };
    }
    case "toolStarted": {
      const { id, tool, summary, detail, subagent } = event;
      return { ...state, entries: [...state.entries, { kind: "tool", id, tool, summary, detail, subagent, state: "running" }] };
    }
    case "toolEnded": {
      const { output, failed } = event;
      const entries = patchEntry(state.entries, "tool", event.id, (e) => ({ ...e, output, state: failed ? "failed" : "done" }));
      return entries ? { ...state, entries } : state;
    }
    case "approvalRequested":
    case "questionRequested":
      return { ...state, requests: [...state.requests, event] };
    case "requestClosed":
      return { ...state, requests: state.requests.filter((r) => r.id !== event.id) };
    case "notice":
      return { ...state, entries: withNotice(state, event.text, "neutral") };
    case "exited":
      return {
        ...state,
        phase: "exited",
        working: false,
        requests: [],
        entries: stopRunningTools(event.message ? withNotice(state, event.message, "danger") : state.entries),
      };
  }
}

/** What the user wrote that the agent has not read, as text to send again. */
export function unsentText(chat: ChatState | undefined, draft: string | undefined): string {
  const waiting = chat?.entries.filter((e) => e.kind === "user" && e.waiting) ?? [];
  return [...waiting, ...(chat?.queue ?? [])].map((m) => ("text" in m ? m.text : "")).concat(draft ?? "").filter(Boolean).join("\n\n");
}

/** The entry of the model in use. "default" is an alias of another entry, which says more. */
export function currentModel(models: ChatModel[], model: string | undefined): ChatModel | undefined {
  const matches = models.filter((m) => m.resolved === model || m.value === model);
  return matches.find((m) => m.value !== "default") ?? matches[0];
}

export function chatTranscript(entries: ChatEntry[]): string {
  return entries
    .map((e) => {
      switch (e.kind) {
        case "user":
          return `> ${e.text.replace(/\n/g, "\n> ")}`;
        case "tool":
          return [`[${e.tool}] ${e.detail}`, e.output].filter(Boolean).join("\n");
        default:
          return e.text;
      }
    })
    .join("\n\n");
}
