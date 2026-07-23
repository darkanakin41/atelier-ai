import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockClient } = vi.hoisted(() => ({
  mockClient: { postStatusEvent: vi.fn() },
}));

vi.mock("@/store/backend", () => ({
  useBackend: { getState: () => ({ client: mockClient }) },
}));

const { derivePtyBackendSessionId } = await import("./ptyBackendSessionId");
const { pushStatusEventToBackend } = await import("./statusEventBackendPush");

const PTY_ID = "0:1";
const BACKEND_SESSION_ID = derivePtyBackendSessionId(PTY_ID);

beforeEach(() => {
  mockClient.postStatusEvent.mockReset().mockResolvedValue({});
});

describe("pushStatusEventToBackend", () => {
  it("posts the event to the backend using the ptyId's derived backend session id", async () => {
    await pushStatusEventToBackend(PTY_ID, "started");

    expect(mockClient.postStatusEvent).toHaveBeenCalledWith(
      BACKEND_SESSION_ID,
      expect.objectContaining({ event: "started" }),
    );
  });

  it("includes toolName/toolTarget when provided", async () => {
    await pushStatusEventToBackend(PTY_ID, "tool", { toolName: "Edit", toolTarget: "foo.rs" });

    expect(mockClient.postStatusEvent).toHaveBeenCalledWith(
      BACKEND_SESSION_ID,
      expect.objectContaining({ event: "tool", toolName: "Edit", toolTarget: "foo.rs" }),
    );
  });

  it("omits toolName/toolTarget when not provided", async () => {
    await pushStatusEventToBackend(PTY_ID, "blocked");

    const [, body] = mockClient.postStatusEvent.mock.calls[0];
    expect(body).not.toHaveProperty("toolName");
    expect(body).not.toHaveProperty("toolTarget");
  });

  it("includes only toolName when toolTarget is absent", async () => {
    await pushStatusEventToBackend(PTY_ID, "tool", { toolName: "Edit" });

    const [, body] = mockClient.postStatusEvent.mock.calls[0];
    expect(body).toMatchObject({ event: "tool", toolName: "Edit" });
    expect(body).not.toHaveProperty("toolTarget");
  });

  it("includes only toolTarget when toolName is absent", async () => {
    await pushStatusEventToBackend(PTY_ID, "tool", { toolTarget: "foo.rs" });

    const [, body] = mockClient.postStatusEvent.mock.calls[0];
    expect(body).toMatchObject({ event: "tool", toolTarget: "foo.rs" });
    expect(body).not.toHaveProperty("toolName");
  });

  it("ignores an unknown event kind", async () => {
    await pushStatusEventToBackend(PTY_ID, "submitted");

    expect(mockClient.postStatusEvent).not.toHaveBeenCalled();
  });

  it("swallows a rejected backend post instead of throwing", async () => {
    mockClient.postStatusEvent.mockRejectedValue(new Error("network error"));

    await expect(pushStatusEventToBackend(PTY_ID, "done")).resolves.toBeUndefined();
  });
});
