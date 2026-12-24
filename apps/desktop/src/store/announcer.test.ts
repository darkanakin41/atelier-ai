import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { useAnnouncer } from "./announcer";

describe("useAnnouncer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
    useAnnouncer.setState({ message: "", id: 0 });
  });
  afterEach(() => void vi.useRealTimers());

  it("starts with an empty message", () => {
    expect(useAnnouncer.getState().message).toBe("");
  });

  it("announce sets the message", () => {
    useAnnouncer.getState().announce("Session finished");
    expect(useAnnouncer.getState().message).toBe("Session finished");
  });

  it("keeps a message that another one follows at once, so that both are heard", () => {
    useAnnouncer.getState().announce("Session closed");
    useAnnouncer.getState().announce("No sessions need you");
    expect(useAnnouncer.getState().message).toBe("Session closed · No sessions need you");
  });

  it("announce overwrites an older message", () => {
    useAnnouncer.getState().announce("first");
    vi.advanceTimersByTime(500);
    useAnnouncer.getState().announce("second");
    expect(useAnnouncer.getState().message).toBe("second");
  });

  it("bumps id on every announce, even for a repeated identical message", () => {
    useAnnouncer.getState().announce("Needs you");
    const firstId = useAnnouncer.getState().id;
    useAnnouncer.getState().announce("Needs you");
    expect(useAnnouncer.getState().id).toBe(firstId + 1);
  });
});
