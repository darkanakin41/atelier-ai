import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import { ChatApprovalCard } from "@/components/molecules/ChatApprovalCard";
import { ChatSettings } from "@/components/molecules/ChatSettings";
import { ChatMessage } from "@/components/molecules/ChatMessage";
import { ChatQuestionCard } from "@/components/molecules/ChatQuestionCard";
import { ChatTrustCard } from "@/components/molecules/ChatTrustCard";
import { ChatComposer } from "@/components/organisms/ChatComposer";
import type { TerminalHandle } from "@/components/Terminal";
import { Button } from "@/components/ui/button";
import { chatTranscript, NEW_CHAT, type ChatAnswer, type ChatDelivery, type ChatSetting } from "@/lib/chat";
import {
  answerChat,
  interruptChat,
  removeQueued,
  sendChatMessage,
  sendQueuedNow,
  startChat,
  trustAndStartChat,
  type ChatLaunch,
} from "@/lib/chatSession";
import { agentShortLabel } from "@/lib/agents";
import { registerPaneFocus } from "@/lib/paneFocusRegistry";
import { ptyIdFor } from "@/lib/workspaceTypes";
import { useChats } from "@/store/chat";

type Props = {
  launch: ChatLaunch;
  visible: boolean;
  onShortcut: (e: KeyboardEvent) => boolean;
  onResume: () => void;
  onOpenInTerminal: () => void;
  onSetting: (setting: ChatSetting) => void;
};

const AT_END_PX = 40;

export const ChatView = forwardRef<TerminalHandle, Props>(function ChatView({ launch, visible, onShortcut, onResume, onOpenInTerminal, onSetting }, ref) {
  const { sessionId } = launch.session;
  const id = ptyIdFor(launch.session);
  const agent = agentShortLabel(launch.agentId);
  const chat = useChats((s) => s.chats[id]) ?? NEW_CHAT;
  const draft = useChats((s) => s.drafts[id]) ?? "";
  const { setDraft, appendDraft } = useChats.getState();
  const logRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [followsEnd, setFollowsEnd] = useState(true);
  const request = chat.requests[0];

  const launchRef = useRef(launch);
  useEffect(() => void startChat(launchRef.current), []);

  const insertText = useCallback((text: string) => {
    appendDraft(id, text);
    composerRef.current?.focus();
  }, [appendDraft, id]);

  useImperativeHandle(ref, () => ({
    exportBuffer: () => chatTranscript(useChats.getState().chats[id]?.entries ?? []),
    focus: () => composerRef.current?.focus(),
    insertText,
  }), [id, insertText]);

  useEffect(() => registerPaneFocus(sessionId, () => composerRef.current?.focus()), [sessionId]);
  useEffect(() => {
    const handler = (e: Event) => insertText((e as CustomEvent<string>).detail);
    window.addEventListener(`insert-text:${sessionId}`, handler);
    return () => window.removeEventListener(`insert-text:${sessionId}`, handler);
  }, [sessionId, insertText]);

  const scrollToEnd = () => logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  // The request card takes room from the log, so its size matters too.
  useLayoutEffect(() => {
    if (followsEnd && visible) scrollToEnd();
  }, [chat.entries, request, followsEnd, visible]);

  const send = async (delivery: ChatDelivery) => {
    const text = draft.trim();
    setDraft(id, "");
    setFollowsEnd(true);
    if (!(await sendChatMessage(id, text, delivery))) appendDraft(id, text);
  };

  const answer = (choice: ChatAnswer) => {
    void answerChat(id, request.id, choice);
    composerRef.current?.focus();
  };

  // ssh exits with 255 for its own errors, and with the command's code otherwise.
  const lostConnection = !!launch.host && launch.session.exitCode === 255;

  const statusText =
    chat.phase === "starting" ? (launch.host ? `Starting ${agent} on ${launch.host}…` : `Starting ${agent}…`)
    : request ? "Waiting for your answer"
    : chat.working ? `${agent} is working…`
    : "";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1">
        <div
          ref={logRef}
          role="log"
          aria-label="Conversation"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be reachable by keyboard
          tabIndex={0}
          onScroll={(e) => {
            const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
            if (clientHeight > 0) setFollowsEnd(scrollHeight - scrollTop - clientHeight < AT_END_PX);
          }}
          className="h-full overflow-y-auto px-3 py-3 focus-ring"
        >
          <div className="mx-auto flex max-w-3xl flex-col gap-3">
            {chat.entries.length === 0 && (chat.phase === "starting" || chat.phase === "ready") && (
              <p className="py-8 text-center text-sm text-subtle-foreground">
                {chat.phase === "starting" ? `Starting ${agent}…` : "Write a message to start."}
              </p>
            )}
            {chat.entries.map((entry) => <ChatMessage key={`${entry.kind}:${entry.id}`} entry={entry} agent={agent} />)}
          </div>
        </div>
        {!followsEnd && (
          <Button size="xs" variant="secondary" className="absolute bottom-2 left-1/2 -translate-x-1/2 shadow-md" onClick={() => setFollowsEnd(true)}>
            <ArrowDown /> Latest
          </Button>
        )}
      </div>
      <div className="shrink-0 px-3 pb-3">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {chat.requests.length > 1 && (
            <p className="text-xs text-muted-foreground">{chat.requests.length} requests wait for you. This is the first.</p>
          )}
          {request?.type === "approvalRequested" && (
            <ChatApprovalCard key={request.id} agent={agent} sessionId={sessionId} request={request} visible={visible} onAnswer={answer} />
          )}
          {request?.type === "questionRequested" && <ChatQuestionCard key={request.id} agent={agent} request={request} onAnswer={answer} />}
          {chat.phase === "untrusted" ? (
            <ChatTrustCard
              agent={agent}
              folder={chat.untrustedFolder ?? ""}
              host={launch.host}
              onTrust={() => void trustAndStartChat(launch, chat.untrustedFolder ?? "")}
              onOpenInTerminal={onOpenInTerminal}
            />
          ) : chat.phase === "exited" ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="flex-1">
              {lostConnection
                ? `The connection to ${launch.host} ended. ${agent} may still be finishing its step there: Resume waits for it.`
                : `${agent} is not running. The conversation is saved.`}
            </span>
              <Button size="sm" onClick={onResume}>Resume</Button>
            </div>
          ) : (
            <ChatComposer
              ref={composerRef}
              id={id}
              agent={agent}
              draft={draft}
              working={chat.working}
              disabled={chat.phase !== "ready"}
              queue={chat.queue}
              status={statusText}
              settings={<ChatSettings agent={agent} chat={chat} visible={visible} onChange={onSetting} />}
              onDraftChange={(text) => setDraft(id, text)}
              onSend={(delivery) => void send(delivery)}
              onStop={() => void interruptChat(id)}
              onSendQueued={(messageId) => void sendQueuedNow(id, messageId)}
              onRemoveQueued={(messageId) => void removeQueued(id, messageId)}
              onShortcut={onShortcut}
            />
          )}
        </div>
      </div>
    </div>
  );
});
