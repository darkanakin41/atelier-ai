import { expect, it, vi } from "vitest";
import { discoverPiSession } from "./piSession";

const m = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: m.invoke }));

it.each([
  ["0190abcd-1234-7abc-8def-1234567890ab", "0190abcd-1234-7abc-8def-1234567890ab"],
  ["; rm -rf ~ ", undefined],
  [null, undefined],
])("takes %s as %s", async (found, id) => {
  m.invoke.mockResolvedValue(found);
  await expect(discoverPiSession("/work")).resolves.toBe(id);
});
