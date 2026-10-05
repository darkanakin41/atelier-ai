import { Check, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SshCheckRow } from "@/lib/sshConnectionTest";

const ICON = { pass: Check, fail: X, skipped: Minus };
const TONE = { pass: "text-pulse", fail: "text-destructive", skipped: "text-subtle-foreground" };
const STATUS_LABEL = { pass: "passed", fail: "failed", skipped: "skipped" };

type Props = { rows: SshCheckRow[] };

export function SshConnectionTestResults({ rows }: Props) {
  return (
    <ul aria-label="Connection test results" className="flex flex-col gap-1.5">
      {rows.map(({ id, label, outcome }) => {
        const Icon = ICON[outcome.status];
        return (
          <li key={id} className="flex items-start gap-2 font-mono text-micro">
            <Icon aria-hidden className={cn("mt-px size-3 shrink-0", TONE[outcome.status])} />
            <div className="flex min-w-0 flex-col">
              <span>
                {label} <span className={TONE[outcome.status]}>{STATUS_LABEL[outcome.status]}</span>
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
