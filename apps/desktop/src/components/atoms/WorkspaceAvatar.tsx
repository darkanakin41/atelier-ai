import type { SessionStatus } from "@/lib/sessionStatus";
import { hueForName } from "@/lib/nameHue";

type Props = {
  name: string;
  status?: SessionStatus;
  size?: "sm" | "md";
};

export function WorkspaceAvatar({ name, status = "idle", size = "sm" }: Props) {
  const hue = hueForName(name);
  const initial = (name[0] ?? "?").toUpperCase();
  const dim = size === "sm" ? "size-5 text-[9px]" : "size-6 text-[10px]";

  return (
    <div className="relative shrink-0">
      <div
        className={`${dim} flex items-center justify-center rounded font-mono font-bold text-white/90`}
        style={{ background: `hsl(${hue} 50% 40%)` }}
      >
        {initial}
      </div>
      {status === "blocked" ? (
        <div
          className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full pulse-running ring-1 ring-card"
          style={{ backgroundColor: "var(--primary)", boxShadow: "0 0 4px var(--primary-glow)" }}
        />
      ) : status === "done" ? (
        <div className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full bg-sky-400 ring-1 ring-card" />
      ) : status === "working" ? (
        <div className="absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full bg-emerald-400 ring-1 ring-card" />
      ) : null}
    </div>
  );
}
