import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import type { SessionStatus } from "@/lib/sessionStatus";

type Props = {
  message: string;
  type: string;
  time: string;
  onOpen?: () => void;
};

function dotStatus(type: string): SessionStatus {
  return type === "blocked" || type === "working" || type === "done" || type === "exited" ? type : "idle";
}

export function DashboardActivityRow({ message, type, time, onOpen }: Props) {
  const content = (
    <>
      <StatusDot status={dotStatus(type)} />
      <TruncatedText value={message} className="min-w-0 flex-1 font-mono text-xs" />
      <span className="shrink-0 font-mono text-xs text-subtle-foreground">{time}</span>
    </>
  );
  const className = "flex h-8 w-full items-center gap-2 rounded-md px-3 text-left transition-colors hover:bg-surface-2 focus-ring";
  return onOpen ? (
    <button type="button" onClick={onOpen} className={className}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
