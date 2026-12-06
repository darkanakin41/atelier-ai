import type { AttentionQueueItem } from "@/lib/attentionQueue";
import { ATTENTION_SNOOZE_MINUTES } from "@/store/attentionSnooze";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { Eyebrow } from "@/components/atoms/Eyebrow";

export type SnoozedAttentionEntry = { item: AttentionQueueItem; until: number };

export function formatSnoozeRemaining(until: number, now: number): string {
  const remaining = until - now;
  if (remaining <= 0) return "due now";
  const minutes = Math.ceil(remaining / 60_000);
  if (minutes < 60) return `${minutes}m left`;
  return `${Math.ceil(minutes / 60)}h left`;
}

type Props = {
  entries: SnoozedAttentionEntry[];
  now: number;
  onReturn: (item: AttentionQueueItem) => void;
  onSnooze: (item: AttentionQueueItem, minutes: number) => void;
};

export function AttentionLaterTray({ entries, now, onReturn, onSnooze }: Props) {
  return (
    <section aria-label="Snoozed sessions" className="shrink-0 border-t border-border px-3 py-3">
      <div className="flex items-baseline justify-between">
        <Eyebrow tone="section">Later</Eyebrow>
        <span className="font-mono text-micro tabular-nums text-subtle-foreground">{entries.length}</span>
      </div>
      {entries.length === 0 ? (
        <p className="mt-1 font-mono text-micro text-subtle-foreground">Nothing snoozed</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {entries.map(({ item, until }) => (
            <li key={item.sessionId} className="rounded-md border border-border/60 p-2">
              <div className="flex min-w-0 items-center gap-2">
                <TruncatedText value={item.sessionName} className="min-w-0 flex-1 font-mono text-xs" />
                <span className="shrink-0 font-mono text-micro text-subtle-foreground">
                  {formatSnoozeRemaining(until, now)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => onReturn(item)}
                  className="h-7 rounded-md border border-signal-amber/40 px-2 font-mono text-micro text-signal-amber transition-colors hover:bg-signal-amber/15"
                >
                  Return now
                </button>
                {ATTENTION_SNOOZE_MINUTES.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    aria-label={`Snooze ${item.sessionName} for ${minutes} minutes`}
                    onClick={() => onSnooze(item, minutes)}
                    className="h-7 rounded-md border border-border px-1.5 font-mono text-micro text-muted-foreground transition-colors hover:bg-surface-1 hover:text-foreground"
                  >
                    {minutes}m
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
