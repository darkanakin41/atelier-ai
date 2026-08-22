import { useAsyncList } from "@/lib/useAsyncList";
import { listLocalAccounts, listRemoteAccounts, type AccountMeta } from "@/lib/claudeAccounts";

// Resolves the human-chosen label for whichever managed account id is active
// on a host, for a live "account@host" status indicator. accountId is an
// opaque id (see store/claudeAccounts.ts) — only the account list carries the
// label a user actually recognizes.
export function resolveActiveAccountLabel(accounts: AccountMeta[], accountId: string | undefined): string | undefined {
  if (!accountId) return undefined;
  return accounts.find((a) => a.id === accountId)?.label;
}

export function useActiveAccountLabel(remoteHost: string | undefined, accountId: string | undefined): string | undefined {
  // Re-fetching on accountId too (not just remoteHost) picks up an account
  // created and activated within the same app session, which a host-only dep
  // would otherwise miss until restart.
  const { data: accounts } = useAsyncList(
    () => (remoteHost ? listRemoteAccounts(remoteHost) : listLocalAccounts()),
    { deps: [remoteHost, accountId] },
  );
  return resolveActiveAccountLabel(accounts, accountId);
}
