import { describe, it, expect } from "vitest";
import { mockTauriInvoke } from "./storybookTauriMock";

function getInvoke() {
  return (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } })
    .__TAURI_INTERNALS__.invoke;
}

describe("mockTauriInvoke", () => {
  it("resolves with the handler's return value for a known command", async () => {
    mockTauriInvoke({ local_read_dir: () => [{ name: "a.ts", is_dir: false }] });
    await expect(getInvoke()("local_read_dir")).resolves.toEqual([{ name: "a.ts", is_dir: false }]);
  });

  it("forwards args to the matching handler", async () => {
    mockTauriInvoke({ read_remote_claude_account: (args) => args?.host });
    await expect(getInvoke()("read_remote_claude_account", { host: "box1" })).resolves.toBe("box1");
  });

  it("rejects with a descriptive error for an unhandled command", async () => {
    mockTauriInvoke({ local_read_dir: () => [] });
    await expect(getInvoke()("local_read_file")).rejects.toThrow(
      "Unhandled Tauri command in Storybook: local_read_file",
    );
  });
});
