import { Eyebrow } from "@/components/atoms/Eyebrow";
import { AttentionActionList } from "@/components/molecules/AttentionActionList";
import { formatKeystroke, type AttentionActionDescriptor } from "@/lib/attentionActions";
import { ATTENTION_SNOOZE_MINUTES } from "@/store/attentionSnooze";
import { cn } from "@/lib/utils";

type Props = {
  decide: AttentionActionDescriptor[];
  later: AttentionActionDescriptor[];
  approveKeystroke: string | null;
  sendsKeystroke?: string | null;
  awaitingConfirm: boolean;
  onConfirm: () => void;
  onCancelConfirm: () => void;
  onSnoozeMinutes?: (minutes: number) => void;
  variant?: "rail" | "sheet";
};

export function AttentionDecideRail({
  decide,
  later,
  approveKeystroke,
  sendsKeystroke,
  awaitingConfirm,
  onConfirm,
  onCancelConfirm,
  onSnoozeMinutes,
  variant = "rail",
}: Props) {
  return (
    <div className={cn("flex flex-col gap-4", variant === "sheet" && "px-4 pb-3")}>
      <section>
        <Eyebrow tone="section">Decide</Eyebrow>
        {sendsKeystroke && (
          <p className="mt-2 font-mono text-micro text-subtle-foreground">
            Sends {formatKeystroke(sendsKeystroke)} to the pane
          </p>
        )}
        <div className="mt-2">
          <AttentionActionList actions={decide} />
        </div>

        {awaitingConfirm && approveKeystroke && (
          <div
            role="group"
            aria-label="Confirm approval"
            className="mt-2 rounded-md border border-signal-amber/40 bg-signal-amber/10 p-2.5"
          >
            <p className="font-mono text-micro text-signal-amber">
              Send {formatKeystroke(approveKeystroke)} to the pane?
            </p>
            <div className="mt-2 flex gap-1.5">
              <button
                type="button"
                onClick={onConfirm}
                className="h-8 flex-1 rounded-md border border-signal-amber/40 bg-signal-amber/20 font-mono text-micro text-signal-amber hover:bg-signal-amber/30"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={onCancelConfirm}
                className="h-8 flex-1 rounded-md border border-border font-mono text-micro text-muted-foreground hover:bg-surface-1 hover:text-foreground"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <section>
        <Eyebrow tone="section">Later</Eyebrow>
        <div className="mt-2">
          <AttentionActionList actions={later} />
        </div>
        {onSnoozeMinutes && (
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Snooze for">
            {ATTENTION_SNOOZE_MINUTES.map((minutes) => (
              <button
                key={minutes}
                type="button"
                aria-label={`${minutes} minutes`}
                onClick={() => onSnoozeMinutes(minutes)}
                className="h-7 rounded-md border border-border px-2 font-mono text-micro text-muted-foreground transition-colors hover:bg-surface-1 hover:text-foreground"
              >
                {minutes}m
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
