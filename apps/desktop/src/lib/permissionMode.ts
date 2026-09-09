const PERMISSION_MODE_FLAG = /--permission-mode[=\s]+(\S+)/g;

/** Last `--permission-mode` occurrence in a flag string, or null if none is
 * present — the CLI (and every flag parser this app targets) takes the last
 * occurrence of a repeated flag, so only the final match matters. */
export function lastPermissionModeOverride(extraArgs?: string): string | null {
  const overrides = [...(extraArgs ?? "").matchAll(PERMISSION_MODE_FLAG)];
  return overrides.length ? overrides[overrides.length - 1][1] : null;
}

/**
 * The permission mode a chat turn will ACTUALLY run at — accounting for
 * last-flag-wins against buildChatCommand's own layering (chatFlags, carrying
 * `escalate`'s one-shot acceptEdits, are placed BEFORE launchArgs, carrying
 * any sticky `--permission-mode` override from extraArgs). An explicit
 * override in extraArgs — including a sticky "Bypass permissions" choice —
 * therefore always wins over a one-shot escalate, silently defeating the
 * "escalate only ever reaches acceptEdits, never bypassPermissions" intent
 * documented on buildChatCommand. Verified live 2026-09-09: this function
 * mirrors that real precedence so callers (ChatStatusStrip's display,
 * useChatSession's awaitingApproval gating) agree with what the CLI actually
 * runs, instead of assuming escalate is authoritative.
 */
export function resolveChatPermissionMode(extraArgs: string | undefined, escalate: boolean): string {
  return lastPermissionModeOverride(extraArgs) ?? (escalate ? "acceptEdits" : "plan");
}
