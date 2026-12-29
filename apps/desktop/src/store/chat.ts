import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { omitKey } from "@/lib/omitKey";
import { applyChatEvent, NEW_CHAT, stopRunningTools, unsentText, type ChatEvent, type ChatState } from "@/lib/chat";

type State = {
  // Keyed by ptyId, so a reset pane gets a new chat. Kept here and not in the
  // pane, which unmounts when its workspace is no longer a recent one.
  chats: Record<string, ChatState>;
  drafts: Record<string, string>;
  open: (id: string) => void;
  apply: (id: string, events: ChatEvent[]) => void;
  markReady: (id: string) => void;
  askTrust: (id: string, folder: string) => void;
  setDraft: (id: string, draft: string) => void;
  /** Adds text for the user to read and send. */
  appendDraft: (id: string, text: string) => void;
  /** Forgets the chat of a pane whose process is gone, and keeps its unsent text as the draft of `to`. */
  handOver: (from: string, to: string) => void;
  /** Resolves once the agent's process is gone. */
  close: (id: string) => Promise<void>;
};

export const useChats = create<State>((set, get) => ({
  chats: {},
  drafts: {},

  open: (id) => set((s) => ({ chats: { ...s.chats, [id]: NEW_CHAT } })),

  apply: (id, events) =>
    set((s) => {
      const chat = s.chats[id];
      return chat ? { chats: { ...s.chats, [id]: events.reduce(applyChatEvent, chat) } } : s;
    }),

  markReady: (id) =>
    set((s) => {
      const chat = s.chats[id];
      if (chat?.phase !== "starting") return s;
      // A resumed conversation can end in a call that never got its result.
      return { chats: { ...s.chats, [id]: { ...chat, phase: "ready", entries: stopRunningTools(chat.entries) } } };
    }),

  askTrust: (id, folder) =>
    set((s) => (s.chats[id] ? { chats: { ...s.chats, [id]: { ...NEW_CHAT, phase: "untrusted", untrustedFolder: folder } } } : s)),

  setDraft: (id, draft) => set((s) => ({ drafts: { ...s.drafts, [id]: draft } })),

  appendDraft: (id, text) =>
    set((s) => {
      const draft = s.drafts[id];
      return { drafts: { ...s.drafts, [id]: draft ? `${draft.trimEnd()}\n${text}` : text } };
    }),

  handOver: (from, to) =>
    set((s) => {
      const text = unsentText(s.chats[from], s.drafts[from]);
      const drafts = omitKey(s.drafts, from);
      return { chats: omitKey(s.chats, from), drafts: text ? { ...drafts, [to]: text } : drafts };
    }),

  close: async (id) => {
    const isOpen = !!get().chats[id];
    // A terminal can hold the draft of the chat it was before.
    set((s) => ({ chats: omitKey(s.chats, id), drafts: omitKey(s.drafts, id) }));
    if (!isOpen) return;
    await invoke("chat_stop", { id });
  },
}));
