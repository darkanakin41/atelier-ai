import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowUp, Play, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/components/atoms/StatusDot";
import { ChatSlashMenu } from "@/components/molecules/ChatSlashMenu";
import { useSkills } from "@/store/skills";

type Props = {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** True once a plan-mode reply has finished — every non-escalated turn
   * runs in plan mode (see agents.ts's buildChatCommand), so the reply just
   * shown is a proposal, not something that ran. */
  awaitingApproval?: boolean;
  /** Sends one escalated (--permission-mode acceptEdits) confirmation
   * turn so the plan can actually execute. */
  onApprove?: () => void;
  /** True while a turn is in flight — swaps the send button for a Stop
   * button. Chat mode has no TTY for a real Ctrl+C signal, so `onStop` kills
   * the subprocess directly instead. */
  working?: boolean;
  onStop?: () => void;
  /** Enables the "/" skill-autocomplete — the folder skills are loaded for.
   * Omitted (e.g. no workspace folder yet) just means no autocomplete. */
  folder?: string;
};

// Matches "/" then a run of non-space characters at the very start of the
// composer — the skill-name-in-progress. Anything after a space is the
// skill's own arguments, no longer part of the name being typed.
const SLASH_QUERY = /^\/(\S*)$/;

export function ChatComposer({ onSend, disabled, awaitingApproval, onApprove, working, onStop, folder }: Props) {
  const [value, setValue] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  // Escape dismisses the popup without touching what's typed (standard
  // combobox behavior); typing again re-opens it.
  const [menuDismissed, setMenuDismissed] = useState(false);

  const skillRows = useSkills((s) => s.rows);
  const viewSkills = useSkills((s) => s.view);
  useEffect(() => {
    if (folder) void viewSkills("chat", folder, null);
  }, [folder, viewSkills]);

  const slashQuery = value.match(SLASH_QUERY)?.[1];
  const matchingSkills = useMemo(() => {
    if (slashQuery === undefined) return [];
    const q = slashQuery.toLowerCase();
    return skillRows.filter((s) => s.name.toLowerCase().includes(q));
  }, [slashQuery, skillRows]);
  const slashMenuOpen = slashQuery !== undefined && !menuDismissed;
  useEffect(() => {
    if (activeIndex >= matchingSkills.length) setActiveIndex(0);
  }, [activeIndex, matchingSkills.length]);

  const selectSkill = (name: string) => {
    setValue(`/${name} `);
    setActiveIndex(0);
  };

  const submit = () => {
    const text = value.trim();
    if (!text || disabled) return;
    onSend(text);
    setValue("");
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen) {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuDismissed(true);
        return;
      }
      // With no matches there is nothing to navigate or accept — the menu
      // only says "No matching skills", so arrows do nothing and Enter falls
      // through to sending the typed text.
      if (matchingSkills.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % matchingSkills.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + matchingSkills.length) % matchingSkills.length);
          return;
        }
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          // activeIndex can briefly outrun a just-narrowed list, before the
          // clamping effect above has run.
          selectSkill((matchingSkills[activeIndex] ?? matchingSkills[0]).name);
          return;
        }
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-3">
      {awaitingApproval && onApprove && (
        <div className="flex items-center gap-2 rounded-lg border border-signal-amber/30 bg-signal-amber-glow px-3 py-2">
          <StatusDot tone="amber" label="Chat mode runs in plan mode — nothing executes automatically" />
          <span className="flex-1 text-micro text-foreground">
            Replies run in plan mode — nothing above has executed. Approve to let the last reply's actions run.
          </span>
          <button
            type="button"
            onClick={onApprove}
            disabled={disabled}
            className="flex shrink-0 items-center gap-1 rounded-md border border-signal-amber bg-signal-amber/10 px-2 py-1 text-micro font-semibold text-signal-amber hover:bg-signal-amber/20 disabled:opacity-50"
          >
            <Play className="size-3" />
            Approve &amp; run
          </button>
        </div>
      )}
      <div className="relative flex items-end gap-2 rounded-lg border border-border bg-card px-3 py-2">
        {slashMenuOpen && <ChatSlashMenu skills={matchingSkills} activeIndex={activeIndex} onSelect={selectSkill} />}
        <textarea
          id="chat-composer-input"
          aria-label="Message Claude"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setMenuDismissed(false);
          }}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          rows={1}
          placeholder="Reply to Claude…"
          className="max-h-40 min-h-6 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground disabled:opacity-50"
        />
        {working && onStop ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            title="Stop — chat mode has no terminal for Ctrl+C, this kills the in-flight turn directly"
            className="flex size-6 shrink-0 items-center justify-center rounded-md bg-signal-amber/15 text-signal-amber hover:bg-signal-amber/25"
          >
            <Square className="size-3" fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={disabled || !value.trim()}
            aria-label="Send message"
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md",
              value.trim() && !disabled ? "bg-primary text-primary-foreground" : "bg-muted text-subtle-foreground",
            )}
          >
            <ArrowUp className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
