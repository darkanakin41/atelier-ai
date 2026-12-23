import { Eyebrow } from "@/components/atoms/Eyebrow";
import { StatusDot } from "@/components/atoms/StatusDot";
import { LIVE_STATUS_LABEL } from "@/lib/liveSessions";
import type { SessionStatus } from "@/lib/sessionStatus";
import { cn } from "@/lib/utils";

export type CommandPreviewItem =
  | { kind: "workspace"; name: string; folder: string; remoteHost?: string; status: SessionStatus }
  | { kind: "mru"; workspaceName: string; sessionName?: string; sessionKind?: string; sessionId: string; workspaceId: string }
  | { kind: "ghost"; name: string; folder: string; remoteHost?: string }
  | { kind: "action"; label: string; hint?: string };

type Props = { item?: CommandPreviewItem; className?: string };

export function CommandPalettePreview({ item, className }: Props) {
  return (
    <aside
      aria-label="Selection details"
      className={cn("flex min-w-0 flex-col gap-3 border-l border-border bg-surface-1/40 p-4", className)}
    >
      {!item ? (
        <p className="font-mono text-xs text-subtle-foreground">Select a row to preview it.</p>
      ) : item.kind === "workspace" ? (
        <>
          <div className="flex items-center gap-2">
            <StatusDot status={item.status} />
            <h3 className="min-w-0 truncate text-sm font-semibold">{item.name}</h3>
          </div>
          <Eyebrow tone="section">Workspace</Eyebrow>
          <dl className="flex flex-col gap-1.5 font-mono text-xs">
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Folder</dt><dd className="min-w-0 truncate text-foreground">{item.folder}</dd></div>
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Machine</dt><dd className="text-foreground">{item.remoteHost ?? "This machine"}</dd></div>
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">State</dt><dd className="text-foreground">{item.status === "exited" ? "Exited" : LIVE_STATUS_LABEL[item.status]}</dd></div>
          </dl>
          <p className="mt-auto font-mono text-micro text-subtle-foreground">↵ open workspace</p>
        </>
      ) : item.kind === "mru" ? (
        <>
          <h3 className="min-w-0 truncate text-sm font-semibold">{item.sessionName ?? "Session"}</h3>
          <Eyebrow tone="section">Session</Eyebrow>
          <dl className="flex flex-col gap-1.5 font-mono text-xs">
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Workspace</dt><dd className="min-w-0 truncate text-foreground">{item.workspaceName}</dd></div>
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Kind</dt><dd className="text-foreground">{item.sessionKind ?? "session"}</dd></div>
          </dl>
          <p className="mt-auto font-mono text-micro text-subtle-foreground">↵ open session</p>
        </>
      ) : item.kind === "ghost" ? (
        <>
          <h3 className="min-w-0 truncate text-sm font-semibold">{item.name}</h3>
          <Eyebrow tone="section">Reopen from history</Eyebrow>
          <dl className="flex flex-col gap-1.5 font-mono text-xs">
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Folder</dt><dd className="min-w-0 truncate text-foreground">{item.folder}</dd></div>
            <div className="flex gap-2"><dt className="w-12 shrink-0 text-subtle-foreground">Machine</dt><dd className="text-foreground">{item.remoteHost ?? "This machine"}</dd></div>
          </dl>
          <p className="mt-auto font-mono text-micro text-subtle-foreground">↵ recreate and open</p>
        </>
      ) : (
        <>
          <h3 className="min-w-0 truncate text-sm font-semibold">{item.label}</h3>
          <Eyebrow tone="section">Command</Eyebrow>
          {item.hint ? <p className="font-mono text-xs text-muted-foreground">{item.hint}</p> : null}
          <p className="mt-auto font-mono text-micro text-subtle-foreground">↵ run</p>
        </>
      )}
    </aside>
  );
}
