// Pi never asks before a tool call. This makes it ask Atelier, which answers
// by the chat's mode or asks the user (see chat_pi.rs). An error here blocks
// the call. shortcut: an extension that loads after this one can still change an
// allowed call; upgrade when Pi can order its extensions. Calls from scripts and to MCP servers pass through it too.
import { lstatSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Only this side can follow links: Pi can run on another host than Atelier.
function realPath(path) {
  let existing = path;
  while (!lstatSync(existing, { throwIfNoEntry: false }) && dirname(existing) !== existing) existing = dirname(existing);
  try {
    return realpathSync.native(existing);
  } catch {
    return null;
  }
}

export default function (pi) {
  pi.on("session_start", (_event, ctx) => ctx.ui.setStatus("atelier", "ready"));
  pi.on("tool_call", async (event, ctx) => {
    const path = event.input?.path;
    const call = JSON.stringify({
      call: event.toolCallId,
      tool: event.toolName,
      input: event.input,
      folder: ctx.cwd,
      realFolder: realPath(ctx.cwd),
      realPath: typeof path === "string" ? realPath(resolve(ctx.cwd, path)) : null,
    });
    const allowed = await ctx.ui.confirm("atelier:tool_call", call, { signal: ctx.signal });
    if (allowed !== true) return { block: true, reason: "The user denied this request." };
  });
}
