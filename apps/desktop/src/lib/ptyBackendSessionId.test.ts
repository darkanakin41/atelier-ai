import { describe, it, expect } from "vitest";
import { derivePtyBackendSessionId } from "./ptyBackendSessionId";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("derivePtyBackendSessionId", () => {
  it("returns a valid v4-shaped UUID string", () => {
    expect(derivePtyBackendSessionId("ws-1:0")).toMatch(UUID_RE);
  });

  it("is deterministic for the same ptyId", () => {
    expect(derivePtyBackendSessionId("ws-1:0")).toBe(derivePtyBackendSessionId("ws-1:0"));
  });

  it("differs for different ptyIds", () => {
    expect(derivePtyBackendSessionId("ws-1:0")).not.toBe(derivePtyBackendSessionId("ws-2:0"));
  });

  it("differs across epochs of the same session (reset produces a fresh id)", () => {
    expect(derivePtyBackendSessionId("ws-1:0")).not.toBe(derivePtyBackendSessionId("ws-1:1"));
  });

  it("handles an empty string without throwing", () => {
    expect(() => derivePtyBackendSessionId("")).not.toThrow();
    expect(derivePtyBackendSessionId("")).toMatch(UUID_RE);
  });

  it("produces distinct ids across a batch with no collisions", () => {
    const ids = new Set(Array.from({ length: 500 }, (_, i) => derivePtyBackendSessionId(`pane-${i}:0`)));
    expect(ids.size).toBe(500);
  });
});
