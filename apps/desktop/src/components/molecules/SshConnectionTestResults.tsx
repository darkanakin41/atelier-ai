import { Check, Minus, X } from "lucide-react";
import { Chip, type ChipTone } from "@/components/atoms/Chip";
import type { SshCheckOutcome, SshCheckRow } from "@/lib/sshConnectionTest";

const ICON = { pass: Check, fail: X, skipped: Minus };
const TONE: Record<SshCheckOutcome["status"], ChipTone> = { pass: "success", fail: "danger", skipped: "muted" };
const STATUS_LABEL = { pass: "passed", fail: "failed", skipped: "skipped" };

type Props = { rows: SshCheckRow[] };

export function SshConnectionTestResults({ rows }: Props) {
  return (
    <ul aria-label="Connection test results" className="flex flex-col gap-1.5">
      {rows.map(({ id, label, outcome }) => {
        const Icon = ICON[outcome.status];
        return (
          <li key={id} className="flex items-start gap-2 font-mono text-micro">
            <Chip tone={TONE[outcome.status]} variant="text" className="mt-px">
              <Icon aria-hidden className="size-3" />
            </Chip>
            <div className="flex min-w-0 flex-col">
              <span>
                {label}{" "}
                <Chip tone={TONE[outcome.status]} variant="text">
                  {STATUS_LABEL[outcome.status]}
                </Chip>
              </span>
              {outcome.status !== "skipped" && (
                <span className="break-all text-subtle-foreground">{outcome.detail}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
