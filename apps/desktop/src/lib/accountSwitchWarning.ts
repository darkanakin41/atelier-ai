import { collectLeaves } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import type { ConfirmOptions } from "@/lib/useConfirm";

export type WorkspaceHostRef = { id: string; remoteHost?: string };

export function hostKeyFor(remoteHost?: string): string {
  return remoteHost ?? "local";
}

// Swapping credentials mutates the single shared ~/.claude.json on a host —
// a live agent session there is reading/refreshing under whatever identity
// is currently spliced in. "Live" means still working or waiting on input;
// a done/idle/exited session isn't actively touching the credentials file.
export function hasLiveAgentSessionsOnHost(
  workspaces: WorkspaceHostRef[],
  layouts: Record<string, WorkspaceLayout>,
  hostKey: string,
  excludeWorkspaceId?: string,
): boolean {
  return workspaces
    .filter((w) => hostKeyFor(w.remoteHost) === hostKey && w.id !== excludeWorkspaceId)
    .some((w) =>
      collectLeaves(layouts[w.id]?.root ?? null).some(
        (leaf) =>
          leaf.session.kind === "agent" &&
          (leaf.session.status === "working" || leaf.session.status === "blocked"),
      ),
    );
}

// Warn only when the switch would actually change the host's live identity
// (a target account differs from whatever was last activated there) while
// another agent session on that same host is still live. No warning for a
// host with no recorded activation yet, or when re-selecting the same account.
export function shouldWarnAccountSwitch(params: {
  hostKey: string;
  targetAccountId: string | undefined;
  hostActiveAccount: Record<string, string>;
  hasLiveSessionsOnHost: boolean;
}): boolean {
  const { hostKey, targetAccountId, hostActiveAccount, hasLiveSessionsOnHost } = params;
  if (!targetAccountId) return false;
  const active = hostActiveAccount[hostKey];
  if (!active || active === targetAccountId) return false;
  return hasLiveSessionsOnHost;
}

// Warn-and-confirm gate shared by every account-switch call site: launching an
// agent (App) and changing a workspace's account (AccountPicker). Returns true
// when the switch may proceed — either no warning was warranted, or the user
// accepted it — and false only when the user declined the warning.
export async function confirmAccountSwitchIfNeeded(params: {
  hostKey: string;
  targetAccountId: string | undefined;
  hostActiveAccount: Record<string, string>;
  hasLiveSessionsOnHost: boolean;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}): Promise<boolean> {
  const { confirm, ...warnParams } = params;
  if (!shouldWarnAccountSwitch(warnParams)) return true;
  return confirm({
    title: "Switch Claude identity on this machine?",
    description:
      "Another Claude session is currently running on this host. Switching accounts changes the shared login for ALL sessions there, including that one — it may pick up the wrong identity or overwrite a token mid-refresh.",
    confirmLabel: "Switch anyway",
    destructive: true,
  });
}
