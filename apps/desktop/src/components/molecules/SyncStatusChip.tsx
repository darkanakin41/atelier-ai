import {
  Ban,
  Check,
  CircleDashed,
  Clock,
  Download,
  Hand,
  KeyRound,
  Minus,
  Plus,
  Settings2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";

export type SyncStatus =
  | "missing"
  | "update"
  | "extra"
  | "setting"
  | "manual"
  | "sign-in"
  | "blocked"
  | "in-sync"
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "cancelled";

const STATUS: Record<SyncStatus, { tone: ChipTone; icon?: LucideIcon; label: string }> = {
  missing: { tone: "info", icon: Download, label: "Missing" },
  update: { tone: "info", icon: CircleDashed, label: "Update" },
  extra: { tone: "neutral", icon: Plus, label: "Not in profile" },
  setting: { tone: "info", icon: Settings2, label: "Setting" },
  manual: { tone: "warning", icon: Hand, label: "Manual install" },
  "sign-in": { tone: "warning", icon: KeyRound, label: "Needs sign-in" },
  blocked: { tone: "warning", icon: Ban, label: "Can't sync" },
  "in-sync": { tone: "neutral", icon: Check, label: "In sync" },
  queued: { tone: "muted", icon: Clock, label: "Queued" },
  running: { tone: "success", label: "Running" },
  done: { tone: "info", icon: Check, label: "Done" },
  failed: { tone: "danger", icon: TriangleAlert, label: "Failed" },
  cancelled: { tone: "muted", icon: Minus, label: "Cancelled" },
};

type Props = { status: SyncStatus; label?: string };

export function SyncStatusChip({ status, label }: Props) {
  const { tone, icon: Icon, label: fallback } = STATUS[status];
  return (
    <Chip tone={tone} variant="outline" className="gap-1 rounded-sm font-mono">
      {status === "running" ? (
        <LoadingSpinner className="size-3 text-pulse" />
      ) : (
        Icon && <Icon className="size-3" aria-hidden="true" />
      )}
      {label ?? fallback}
    </Chip>
  );
}
