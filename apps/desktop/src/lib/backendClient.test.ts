import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFetch = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mockFetch }));

const { makeBackendClient } = await import("./backendClient");

function mockResponse(status: number, body?: unknown): Response {
  return {
    ok: status < 400,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

beforeEach(() => {
  mockFetch.mockReset();
});

const BASE = "http://localhost:3000";

describe("makeBackendClient", () => {
  describe("health()", () => {
    it("calls GET /health and returns parsed JSON", async () => {
      const payload = { status: "ok" };
      mockFetch.mockResolvedValue(mockResponse(200, payload));

      const client = makeBackendClient(BASE);
      const result = await client.health();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/health`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(payload);
    });

    it("does not set Content-Type header", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { status: "ok" }));

      const client = makeBackendClient(BASE);
      await client.health();

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  describe("getWorkspaces()", () => {
    it("calls GET /workspaces and returns array", async () => {
      const workspaces = [
        {
          id: "1",
          name: "Test",
          folder: "/tmp",
          agentId: "agent-1",
          remoteHost: null,
          createdAt: "2024-01-01",
          updatedAt: "2024-01-01",
        },
      ];
      mockFetch.mockResolvedValue(mockResponse(200, workspaces));

      const client = makeBackendClient(BASE);
      const result = await client.getWorkspaces();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(workspaces);
    });

    it("throws when status >= 400", async () => {
      mockFetch.mockResolvedValue(mockResponse(500));

      const client = makeBackendClient(BASE);
      await expect(client.getWorkspaces()).rejects.toThrow("GET /workspaces → 500");
    });

    it("does not set Content-Type header", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, []));

      const client = makeBackendClient(BASE);
      await client.getWorkspaces();

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  describe("createWorkspace(body)", () => {
    it("sends POST to /workspaces with Content-Type and JSON body", async () => {
      const body = {
        id: "new-1",
        name: "New WS",
        folder: "/home/user/project",
        agentId: "agent-2",
        remoteHost: null,
      };
      const created = { ...body, createdAt: "2024-01-01", updatedAt: "2024-01-01" };
      mockFetch.mockResolvedValue(mockResponse(201, created));

      const client = makeBackendClient(BASE);
      const result = await client.createWorkspace(body);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces`);
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(init.body).toBe(JSON.stringify(body));
      expect(result).toEqual(created);
    });
  });

  describe("updateWorkspace(id, body)", () => {
    it("sends PATCH to /workspaces/:id with Content-Type and JSON body", async () => {
      const id = "ws-42";
      const body = { name: "Renamed" };
      const updated = {
        id,
        name: "Renamed",
        folder: "/tmp",
        agentId: "agent-1",
        remoteHost: null,
        createdAt: "2024-01-01",
        updatedAt: "2024-01-02",
      };
      mockFetch.mockResolvedValue(mockResponse(200, updated));

      const client = makeBackendClient(BASE);
      const result = await client.updateWorkspace(id, body);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces/${id}`);
      expect(init.method).toBe("PATCH");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(init.body).toBe(JSON.stringify(body));
      expect(result).toEqual(updated);
    });
  });

  describe("deleteWorkspace(id)", () => {
    it("sends DELETE to /workspaces/:id and returns undefined for 204", async () => {
      const id = "ws-99";
      mockFetch.mockResolvedValue(mockResponse(204));

      const client = makeBackendClient(BASE);
      const result = await client.deleteWorkspace(id);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces/${id}`);
      expect(init.method).toBe("DELETE");
      expect(result).toBeUndefined();
    });

    it("does not set Content-Type header", async () => {
      mockFetch.mockResolvedValue(mockResponse(204));

      const client = makeBackendClient(BASE);
      await client.deleteWorkspace("ws-1");

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  describe("getSessions(workspaceId)", () => {
    it("calls GET /workspaces/:id/sessions and returns array", async () => {
      const sessions = [
        { id: "s1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null },
      ];
      mockFetch.mockResolvedValue(mockResponse(200, sessions));

      const client = makeBackendClient(BASE);
      const result = await client.getSessions("ws1");

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces/ws1/sessions`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(sessions);
    });

    it("does not set Content-Type header", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, []));

      const client = makeBackendClient(BASE);
      await client.getSessions("ws1");

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  describe("createSession(body)", () => {
    it("sends POST to /sessions with id and workspaceId", async () => {
      const body = { id: "sess-1", workspaceId: "ws-1" };
      const created = { ...body, startedAt: "2024-01-01T00:00:00Z", exitedAt: null, exitCode: null };
      mockFetch.mockResolvedValue(mockResponse(201, created));

      const client = makeBackendClient(BASE);
      const result = await client.createSession(body);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions`);
      expect(init.method).toBe("POST");
      expect(init.body).toBe(JSON.stringify(body));
      expect(result).toEqual(created);
    });
  });

  describe("closeSession(id, exitCode)", () => {
    it("sends PATCH to /sessions/:id/close with exitCode", async () => {
      const updated = { id: "sess-1", workspaceId: "ws-1", startedAt: "2024-01-01T00:00:00Z", exitedAt: "2024-01-01T01:00:00Z", exitCode: 0 };
      mockFetch.mockResolvedValue(mockResponse(200, updated));

      const client = makeBackendClient(BASE);
      await client.closeSession("sess-1", 0);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions/sess-1/close`);
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ exitCode: 0 });
    });

    it("accepts null exitCode", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, {}));
      const client = makeBackendClient(BASE);
      await client.closeSession("sess-1", null);
      const [, init] = mockFetch.mock.calls[0];
      expect(JSON.parse(init.body as string)).toEqual({ exitCode: null });
    });
  });

  describe("getPreferences()", () => {
    it("calls GET /preferences and returns the parsed JSON object", async () => {
      const payload = { theme: "dark", language: "en" };
      mockFetch.mockResolvedValue(mockResponse(200, payload));

      const client = makeBackendClient(BASE);
      const result = await client.getPreferences();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/preferences`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(payload);
    });

    it("does not set Content-Type header", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, {}));

      const client = makeBackendClient(BASE);
      await client.getPreferences();

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });
  });

  describe("setPreference(key, value)", () => {
    it("calls PUT /preferences/:key with Content-Type and body { value }", async () => {
      const key = "theme";
      const value = "dark";
      const responseBody = { key, value, updatedAt: "2024-01-01T00:00:00Z" };
      mockFetch.mockResolvedValue(mockResponse(200, responseBody));

      const client = makeBackendClient(BASE);
      await client.setPreference(key, value);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/preferences/${key}`);
      expect(init.method).toBe("PUT");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(JSON.parse(init.body as string)).toEqual({ value });
    });

    it("returns the parsed response { key, value, updatedAt }", async () => {
      const responseBody = { key: "language", value: "en", updatedAt: "2024-06-01T00:00:00Z" };
      mockFetch.mockResolvedValue(mockResponse(200, responseBody));

      const client = makeBackendClient(BASE);
      const result = await client.setPreference("language", "en");

      expect(result).toEqual(responseBody);
    });
  });

  describe("getSkills()", () => {
    it("calls GET /skills and returns array", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, []));

      const client = makeBackendClient(BASE);
      await client.getSkills();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/skills`);
      expect(init.method).toBe("GET");
    });
  });

  describe("getSkill(name)", () => {
    it("calls GET /skills/:name and returns skill tree", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { name: "pdf-tools", files: [] }));

      const client = makeBackendClient(BASE);
      await client.getSkill("pdf-tools");

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/skills/pdf-tools`);
      expect(init.method).toBe("GET");
    });
  });

  describe("request timeout handling", () => {
    it("passes an AbortSignal to fetch", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { status: "ok" }));

      const client = makeBackendClient(BASE);
      await client.health();

      const [, init] = mockFetch.mock.calls[0];
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it("clears the timeout once the request settles (no stale fetch_cancel after completion)", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { status: "ok" }));
      const client = makeBackendClient(BASE);

      const clearSpy = vi.spyOn(globalThis, "clearTimeout");
      await client.health();

      expect(clearSpy).toHaveBeenCalled();
      clearSpy.mockRestore();
    });

    it("clears the timeout even when the request rejects", async () => {
      mockFetch.mockResolvedValue(mockResponse(500));
      const client = makeBackendClient(BASE);

      const clearSpy = vi.spyOn(globalThis, "clearTimeout");
      await expect(client.health()).rejects.toThrow();

      expect(clearSpy).toHaveBeenCalled();
      clearSpy.mockRestore();
    });
  });

  describe("createSkill(body)", () => {
    it("sends POST to /skills with Content-Type and JSON body", async () => {
      const body = { name: "x", description: "d", files: [] };
      mockFetch.mockResolvedValue(mockResponse(201, { name: "x" }));

      const client = makeBackendClient(BASE);
      await client.createSkill(body);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/skills`);
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
      expect(init.body).toBe(JSON.stringify(body));
    });
  });

  describe("listTickets(connectionId, query)", () => {
    it("sends POST to /tickets/list with connectionId and query, returns ListTicketsResponse", async () => {
      const payload = { tickets: [], isLast: true };
      mockFetch.mockResolvedValue(mockResponse(200, payload));

      const client = makeBackendClient(BASE);
      const result = await client.listTickets("conn-1", { projectId: "42" });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/tickets/list`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ connectionId: "conn-1", query: { projectId: "42" } });
      expect(result).toEqual(payload);
    });

    it("includes pageToken in request body when provided", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { tickets: [], isLast: false, nextPageToken: "tok2" }));

      const client = makeBackendClient(BASE);
      await client.listTickets("conn-1", { projectId: "42" }, "tok1");

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.pageToken).toBe("tok1");
    });

    it("omits pageToken from request body when not provided", async () => {
      mockFetch.mockResolvedValue(mockResponse(200, { tickets: [], isLast: true }));

      const client = makeBackendClient(BASE);
      await client.listTickets("conn-1", {});

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.pageToken).toBeUndefined();
    });
  });

  describe("getMachines()", () => {
    it("calls GET /machines and returns array", async () => {
      const machines = [
        { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", online: false },
      ];
      mockFetch.mockResolvedValue(mockResponse(200, machines));

      const client = makeBackendClient(BASE);
      const result = await client.getMachines();

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/machines`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(machines);
    });
  });

  describe("pairMachine()", () => {
    it("calls POST /machines with the pairing payload", async () => {
      const machine = { id: "1", name: "Work laptop", hostname: "darka-laptop", pairedAt: "2024-01-01", online: true };
      mockFetch.mockResolvedValue(mockResponse(201, machine));

      const client = makeBackendClient(BASE);
      const result = await client.pairMachine({ name: "Work laptop", hostname: "darka-laptop" });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/machines`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ name: "Work laptop", hostname: "darka-laptop" });
      expect(result).toEqual(machine);
    });

    it("rejects with the response status attached when pairing fails", async () => {
      mockFetch.mockResolvedValue(mockResponse(400, { error: "invalid request" }));

      const client = makeBackendClient(BASE);
      await expect(client.pairMachine({ name: "", hostname: "darka-laptop" })).rejects.toMatchObject({ status: 400 });
    });
  });

  describe("relayLaunch()", () => {
    it("calls POST /workspaces/:id/relay-launch with the requesting machine's id", async () => {
      const session = { id: "session-1", workspaceId: "ws-1", status: "running" };
      mockFetch.mockResolvedValue(mockResponse(200, session));

      const client = makeBackendClient(BASE);
      const result = await client.relayLaunch("ws-1", "machine-1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/workspaces/ws-1/relay-launch`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ requestingMachineId: "machine-1" });
      expect(result).toEqual(session);
    });

    it("rejects with the response status attached when the home machine is offline", async () => {
      mockFetch.mockResolvedValue(mockResponse(409, { error: "home machine is offline" }));

      const client = makeBackendClient(BASE);
      await expect(client.relayLaunch("ws-1", "machine-1")).rejects.toMatchObject({ status: 409 });
    });
  });

  describe("takeControl()", () => {
    it("calls POST /sessions/:id/take-control with the requesting machine's id", async () => {
      const session = { id: "session-1", workspaceId: "ws-1", controllerMachineId: "machine-1" };
      mockFetch.mockResolvedValue(mockResponse(200, session));

      const client = makeBackendClient(BASE);
      const result = await client.takeControl("session-1", "machine-1");

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions/session-1/take-control`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ requestingMachineId: "machine-1" });
      expect(result).toEqual(session);
    });

    it("rejects with the response status attached when the requesting machine isn't paired", async () => {
      mockFetch.mockResolvedValue(mockResponse(400, { error: "requesting machine is not paired" }));

      const client = makeBackendClient(BASE);
      await expect(client.takeControl("session-1", "machine-1")).rejects.toMatchObject({ status: 400 });
    });
  });

  describe("postStatusEvent(sessionId, body)", () => {
    it("sends POST to /sessions/:id/status-event with the event body", async () => {
      const created = { id: 1, sessionId: "session-1", ts: "2024-01-01T00:00:00.000Z", event: "started", toolName: null, toolTarget: null };
      mockFetch.mockResolvedValue(mockResponse(201, created));

      const client = makeBackendClient(BASE);
      const result = await client.postStatusEvent("session-1", { event: "started", ts: 1704067200000 });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions/session-1/status-event`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({ event: "started", ts: 1704067200000 });
      expect(result).toEqual(created);
    });

    it("includes toolName/toolTarget when provided", async () => {
      mockFetch.mockResolvedValue(mockResponse(201, {}));

      const client = makeBackendClient(BASE);
      await client.postStatusEvent("session-1", { event: "tool", ts: 1704067200000, toolName: "Edit", toolTarget: "foo.rs" });

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body).toEqual({ event: "tool", ts: 1704067200000, toolName: "Edit", toolTarget: "foo.rs" });
    });

    it("rejects with the response status attached when the session is not found", async () => {
      mockFetch.mockResolvedValue(mockResponse(404, { error: "not found" }));

      const client = makeBackendClient(BASE);
      await expect(client.postStatusEvent("session-1", { event: "started", ts: 1704067200000 })).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("searchSessionOutput()", () => {
    it("calls GET /sessions/search with the URL-encoded query and returns the results", async () => {
      const results = [{ sessionId: "s-1", workspaceId: "w-1", snippet: "...matched..." }];
      mockFetch.mockResolvedValue(mockResponse(200, results));

      const client = makeBackendClient(BASE);
      const result = await client.searchSessionOutput("hello world");

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${BASE}/sessions/search?q=hello%20world`);
      expect(init.method).toBe("GET");
      expect(result).toEqual(results);
    });
  });
});
