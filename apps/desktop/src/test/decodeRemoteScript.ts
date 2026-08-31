// The remote script (env exports, cd, launch line, ...) travels as a
// CommandSpec's `stdin` field (see agents.ts's remoteBashScript), not as a
// base64-encoded argv token — this just gives tests one name to assert
// against regardless of which shape changes again later.
export function decodeRemoteScript(spec: { stdin?: string }): string {
  if (spec.stdin === undefined) throw new Error("no stdin payload on this CommandSpec");
  return spec.stdin;
}
