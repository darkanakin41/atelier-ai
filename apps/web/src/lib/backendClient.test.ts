import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeBackendClient } from "./backendClient";

const mockFetch = vi.hoisted(() => vi.fn());
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: () => Promise.resolve(body) } as Response;
}

describe("backendClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("getWorkspaces fetches the workspace list", async () => {
    const workspaces = [
      { id: "w1", name: "demo", folder: "/tmp", agentId: "claude", remoteHost: null, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
    ];
    mockFetch.mockResolvedValue(jsonResponse(workspaces));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getWorkspaces();

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/workspaces", { method: "GET" });
    expect(result).toEqual(workspaces);
  });

  it("getSessions fetches a workspace's sessions", async () => {
    const sessions = [
      { id: "s1", workspaceId: "w1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null },
    ];
    mockFetch.mockResolvedValue(jsonResponse(sessions));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getSessions("w1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/workspaces/w1/sessions", { method: "GET" });
    expect(result).toEqual(sessions);
  });

  it("getTranscript fetches a session's transcript", async () => {
    const events = [{ ts: "2024-01-01T00:00:01.000Z", data: "aGVsbG8=" }];
    mockFetch.mockResolvedValue(jsonResponse(events));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getTranscript("s1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/sessions/s1/transcript", { method: "GET" });
    expect(result).toEqual(events);
  });

  it("throws when the response is not ok", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: "not found" }, false, 404));

    const client = makeBackendClient("http://localhost:3000");
    await expect(client.getWorkspaces()).rejects.toThrow("GET /workspaces → 404");
  });
});
