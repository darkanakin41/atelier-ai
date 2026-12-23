import { Square, SquareCheck, SquareMinus } from "lucide-react";
import { STAGE_STATE_LABEL, type StageState } from "@/lib/gitDiff";

const ICONS = { staged: SquareCheck, "partly-staged": SquareMinus, unstaged: Square };

/** Read like a tri-state checkbox: checked, dash or empty, so the states differ by shape and not only by color. */
export function StageStateIcon({ state }: { state: StageState }) {
  const Icon = ICONS[state];
  const label = STAGE_STATE_LABEL[state];
  return (
    <span role="img" aria-label={label} title={label} className={state === "partly-staged" ? "shrink-0 text-signal-amber" : "shrink-0"}>
      <Icon className="size-3" aria-hidden="true" />
    </span>
  );
}
