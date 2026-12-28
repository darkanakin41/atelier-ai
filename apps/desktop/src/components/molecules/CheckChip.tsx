import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { ElapsedTime } from "@/components/atoms/ElapsedTime";
import { describeCheckResult, type CheckView } from "@/lib/projectCheck";

const SIGN = { success: Check, danger: X, neutral: null };

/** Where a check stands, in words. */
export function CheckChip({ view }: { view: CheckView }) {
  let tone: ChipTone = "neutral";
  let Sign: typeof Check | null = null;
  let label: ReactNode;
  if (view.kind === "unset") label = "No check set";
  else if (view.kind === "none") label = "Not checked";
  else if (view.kind === "waiting") label = "Waiting to check";
  else if (view.kind === "running") {
    tone = "info";
    label = view.stopping ? "Stopping…" : <>Checking{view.host && ` on ${view.host}`}… <ElapsedTime since={view.startedAt} /></>;
  } else {
    const text = describeCheckResult(view.result, view.outOfDate, view.host);
    ({ tone, label } = text);
    Sign = SIGN[text.tone];
  }
  return (
    <Chip tone={tone} className="shrink gap-1 rounded-md font-mono whitespace-normal">
      {Sign && <Sign className="size-3 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </Chip>
  );
}
