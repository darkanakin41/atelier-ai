import { Eyebrow } from "@/components/atoms/Eyebrow";
import { SnippetText } from "@/components/atoms/SnippetText";
import { StatusDot } from "@/components/atoms/StatusDot";
import { LIVE_STATUS_LABEL } from "@/lib/liveSessions";
import type { SessionStatus } from "@/lib/sessionStatus";
import { AUTOMATIC_VARIABLES, fillSnippet, snippetVariables } from "@/lib/snippets";
import { cn } from "@/lib/utils";

export type CommandPreviewItem =
  | { kind: "workspace"; name: string; folder: string; remoteHost?: string; status: SessionStatus }
  | { kind: "mru"; workspaceName: string; sessionName?: string; sessionKind?: string; sessionId: string; workspaceId: string }
  | { kind: "ghost"; name: string; folder: string; remoteHost?: string }
  | { kind: "snippet"; name: string; text: string }
  | { kind: "action"; label: string; hint?: string };

type Props = { item?: CommandPreviewItem; className?: string };

const NO_VALUES: ReadonlyMap<string, string> = new Map();

export function CommandPalettePreview({ item, className }: Props) {
  const variables = item?.kind === "snippet" ? snippetVariables(item.text) : [];
  const automatic = variables.filter((name) => AUTOMATIC_VARIABLES.includes(name));
  const asked = variables.filter((name) => !AUTOMATIC_VARIABLES.includes(name));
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
      ) : item.kind === "snippet" ? (
        <>
          <h3 className="min-w-0 shrink-0 truncate text-sm font-semibold">{item.name}</h3>
          <Eyebrow tone="section">Snippet</Eyebrow>
          <SnippetText parts={fillSnippet(item.text, NO_VALUES)} className="min-h-0 overflow-y-auto" />
          {automatic.length > 0 && <p className="text-xs text-muted-foreground">Filled in by Atelier: {automatic.join(", ")}</p>}
          {asked.length > 0 && <p className="text-xs text-muted-foreground">Asked before inserting: {asked.join(", ")}</p>}
          <p className="mt-auto font-mono text-micro text-subtle-foreground">↵ insert, not sent</p>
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
