// Unwraps the base64 payload embedded in a remote ssh launch command (see
// agents.ts's remoteBashScript) so tests can assert on the actual script that
// runs on the remote host.
export function decodeRemoteScript(arg: string): string {
  const match = arg.match(/echo (\S+) \| base64 -d/);
  if (!match) throw new Error(`no base64 payload in: ${arg}`);
  return new TextDecoder().decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)));
}
