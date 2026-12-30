import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
// @ts-expect-error Pi loads this file as it is, so it has no types.
import extension from "../../src-tauri/src/commands/chat_pi_approvals.js";

let root: string;
let folder: string;

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "atelier-pi-approvals-")));
  folder = join(root, "project");
  mkdirSync(join(folder, "src"), { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function call(answer: unknown, input: unknown) {
  const hooks: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
  extension({ on: (name: string, hook: (typeof hooks)[string]) => (hooks[name] = hook) });
  const confirm = vi.fn(async (_title: string, _message: string) => answer);
  const result = await hooks.tool_call({ toolCallId: "c", toolName: "write", input }, { cwd: folder, ui: { confirm } });
  return { result, asked: JSON.parse(confirm.mock.calls[0][1]) };
}

it.each([true, false, undefined, "yes"])("lets a call run only for the answer true: %s", async (answer) => {
  const { result } = await call(answer, { command: "ls" });
  expect(result).toEqual(answer === true ? undefined : { block: true, reason: "The user denied this request." });
});

it("tells where a new file would really be", async () => {
  const { asked } = await call(true, { path: "src/new/a.ts" });
  expect(asked).toMatchObject({ call: "c", tool: "write", folder, realFolder: folder, realPath: join(folder, "src") });
});

it.each([{}, { path: 5 }, undefined])("gives no place for a call without a path: %j", async (input) => {
  expect((await call(true, input)).asked.realPath).toBeNull();
});

// Windows lets only some users create links.
it.skipIf(process.platform === "win32")("follows links, and gives no place for a broken one", async () => {
  symlinkSync(root, join(folder, "out"));
  symlinkSync(join(root, "missing"), join(folder, "broken"));
  expect((await call(true, { path: "out/a" })).asked.realPath).toBe(root);
  expect((await call(true, { path: "broken" })).asked.realPath).toBeNull();
});
