import { describe, expect, it, beforeEach } from "vitest";
import { useAnnouncer } from "./announcer";

describe("useAnnouncer", () => {
  beforeEach(() => {
    useAnnouncer.setState({ message: "", id: 0 });
  });

  it("starts with an empty message", () => {
    expect(useAnnouncer.getState().message).toBe("");
  });

  it("announce sets the message", () => {
    useAnnouncer.getState().announce("Session finished");
    expect(useAnnouncer.getState().message).toBe("Session finished");
  });

  it("announce overwrites the previous message", () => {
    useAnnouncer.getState().announce("first");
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
