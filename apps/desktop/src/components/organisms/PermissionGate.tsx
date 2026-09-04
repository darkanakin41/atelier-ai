import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import tauriTransport from "@/lib/SessionManager";
import { computeOptionKeystrokes, parsePermissionPrompt, type OptionTarget } from "@/lib/permissionKeystrokes";
import { type PromptOption } from "@/lib/classifyScreen";
import { StatusDot } from "@/components/atoms/StatusDot";
import { useAnnouncer } from "@/store/announcer";

type Props = {
  ptyId: string;
  toolName?: string;
  toolTarget?: string;
  /** Whether this pane is the one the user is currently looking at. Focus is
   * only ever moved onto this bar's buttons while true — a background pane
   * going "blocked" must not yank keyboard focus away from whatever pane the
   * human is actually working in. */
  isActive?: boolean;
  /** Reads the pane's currently visible screen text — used at click-time
   * (not render-time) so the decision reflects whatever's on screen the
   * moment the human acts. */
  getScreen: () => string;
  /** Called once real keystrokes were actually sent — the parent dismisses
   * the bar immediately rather than waiting for the terminal to re-render and
   * get reclassified, which can lag or (if Claude's hooks never fire a
   * transition for this specific resolution) never happen at all. */
  onResolved?: () => void;
};

// How often the button list is refreshed from the live screen while this
// bar is mounted AND active. There's no "the terminal redrew" event to
// subscribe to while status stays "blocked" (usePtySession only emits a
// transition INTO blocked, not on every subsequent chunk) — so a light poll
// is what keeps the buttons matching a menu that wasn't done painting yet, or
// that changes shape (e.g. a follow-up sub-prompt) without the pane ever
// leaving "blocked". Paused entirely for a background pane the human isn't
// looking at — see the `isActive`-gated effect below.
const REFRESH_MS = 200;

function sameOptions(a: PromptOption[], b: PromptOption[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (o, i) => o.label === b[i].label && o.number === b[i].number && o.isCursor === b[i].isCursor,
    )
  );
}

// Long paths/commands are shown as their basename/tail rather than the full
// string, matching the dossier's "Write SessionPane.tsx" example.
function shortTarget(target: string): string {
  const parts = target.split(/[\\/]/);
  const last = parts[parts.length - 1];
  return last || target;
}

export function PermissionGate({ ptyId, toolName, toolTarget, isActive = true, getScreen, onResolved }: Props) {
  // Read via a ref rather than closing over the `getScreen` prop directly —
  // the parent passes a fresh inline closure on every render, and depending
  // on it in the effect below would tear down and restart the poll on every
  // parent re-render instead of running on a stable interval for as long as
  // this bar stays mounted.
  const getScreenRef = useRef(getScreen);
  getScreenRef.current = getScreen;

  const [{ options, questionLine }, setParsed] = useState(() => parsePermissionPrompt(getScreenRef.current()));

  const target = toolTarget ? shortTarget(toolTarget) : undefined;

  // Announced to the screen-reader live region — once on mount (regardless of
  // `isActive`; a background pane going blocked still needs you even while
  // you're looking at another one), and again whenever the poll below finds
  // the option set actually changed (a follow-up sub-prompt from the same
  // tool, which never leaves "blocked" and so never remounts this bar). Read
  // via a ref, like getScreenRef above, so the interval closure set up once
  // in the effect below always speaks the latest toolName/toolTarget.
  const labelRef = useRef("");
  labelRef.current = `Needs you${toolName ? ` — ${toolName}` : ""}${target ? `: ${target}` : ""}`;

  useEffect(() => {
    useAnnouncer.getState().announce(labelRef.current);
  }, []);

  // Only ticks while this pane is the active one — a blocked pane the human
  // isn't looking at gains nothing from re-parsing its screen 200ms at a
  // time. Re-running the effect on `isActive` flips does the resume: it
  // fires one immediate `refresh()` the moment the pane becomes active again
  // (same as the initial mount) so the buttons/question reflect whatever
  // changed while paused, then resumes the interval from there.
  useEffect(() => {
    if (!isActive) return;
    const refresh = () => {
      const screen = getScreenRef.current();
      const next = parsePermissionPrompt(screen);
      setParsed((prev) => {
        if (sameOptions(prev.options, next.options) && next.questionLine === prev.questionLine) return prev;
        if (!sameOptions(prev.options, next.options)) useAnnouncer.getState().announce(labelRef.current);
        return next;
      });
    };
    refresh(); // don't wait a full REFRESH_MS if the initial render raced a not-yet-painted screen
    const id = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(id);
  }, [isActive]);

  const labelId = useId();
  const firstButtonRef = useRef<HTMLButtonElement>(null);
  const hasFocusedRef = useRef(false);

  // Move focus to the first actionable button once — a keyboard user must
  // not be left to hunt for it. Depends on `options` (not just mount)
  // because the initial screen read can race a not-yet-painted prompt and
  // come up empty, in which case the button this wants to focus doesn't
  // exist yet; `hasFocusedRef` then stops it from re-stealing focus once the
  // poll above fills the button list in. Skipped entirely while this pane
  // isn't the one the user is looking at, so a background pane going
  // "blocked" can't yank focus out from under them.
  useEffect(() => {
    if (!isActive || hasFocusedRef.current || !firstButtonRef.current) return;
    hasFocusedRef.current = true;
    firstButtonRef.current.focus();
  }, [isActive, options]);

  const send = (target: OptionTarget) => {
    const screen = getScreenRef.current();
    const keys = computeOptionKeystrokes(screen, target);
    if (!keys) {
      // The option set changed since render, or the prompt shape is
      // ambiguous — don't guess, see permissionKeystrokes.ts. Logged (not
      // silent) so a real-world prompt shape we don't yet recognize is
      // diagnosable instead of just "the button did nothing."
      console.warn("[PermissionGate] couldn't compute keystrokes for the current screen", { target, screen });
      toast.error("Couldn't read this prompt — respond to it directly in the terminal.");
      return;
    }
    tauriTransport.write(ptyId, keys);
    onResolved?.();
  };

  return (
    <InlineBanner
      tone="attention"
      role="alert"
      aria-labelledby={labelId}
      className="pointer-events-auto absolute inset-x-0 top-7 z-20 bg-[color-mix(in_srgb,var(--signal-amber)_14%,var(--background))] py-1.5 font-mono text-micro"
    >
      <StatusDot tone="amber" animate />
      <Eyebrow id={labelId} size="md" className="shrink-0 text-signal-amber">
        Needs you{toolName ? ` — ${toolName}` : ""}
      </Eyebrow>
      {target && (
        <TruncatedText value={target} className="min-w-0 flex-1 text-muted-foreground normal-case tracking-normal" />
      )}
      {options.length > 0 ? (
        <div className="ml-auto flex max-w-[70%] shrink-0 flex-wrap justify-end gap-1">
          {options.map((option, index) => (
            <button
              key={`${option.number ?? ""}:${option.label}`}
              ref={index === 0 ? firstButtonRef : undefined}
              type="button"
              title={option.label}
              onClick={(e) => { e.stopPropagation(); send(option); }}
              className={cn(
                "max-w-40 truncate rounded-md border px-2 py-0.5 text-micro font-medium tracking-wide transition-colors",
                option.isCursor
                  ? "border-signal-amber bg-signal-amber/10 font-semibold text-signal-amber hover:bg-signal-amber/20"
                  : "border-border/40 text-muted-foreground hover:bg-surface-1 hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : (
        <span className="ml-auto flex max-w-[70%] min-w-0 shrink items-baseline gap-1.5 text-muted-foreground normal-case tracking-normal">
          {questionLine ? (
            <>
              <span className="shrink-0">Respond in the terminal —</span>
              <TruncatedText value={questionLine} className="min-w-0 text-foreground" />
            </>
          ) : (
            <span className="shrink-0">Respond in the terminal</span>
          )}
        </span>
      )}
    </InlineBanner>
  );
}
