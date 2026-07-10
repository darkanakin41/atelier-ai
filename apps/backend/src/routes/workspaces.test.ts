import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { workspaceRoutes } from "./workspaces.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../db/client.js", () => ({ db: mockDb }));

const mockControl = vi.hoisted(() => ({
  isMachineOnline: vi.fn(),
  sendCommand: vi.fn(),
  awaitLaunchAck: vi.fn(),
}));
vi.mock("../ws/machine-control.js", () => mockControl);

const mockMachines = vi.hoisted(() => ({ machineExists: vi.fn() }));
vi.mock("../db/machines.js", () => mockMachines);

const WS_ID = "00000000-0000-4000-8000-000000000001";
const MACHINE_ID = "00000000-0000-4000-8000-000000000051";
const REQUESTING_MACHINE_ID = "00000000-0000-4000-8000-000000000052";
const SESSION_ID = "00000000-0000-4000-8000-000000000053";

const sampleWorkspace = {
  id: WS_ID,
  name: "My Workspace",
  folder: "/home/user/project",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("workspaceRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(workspaceRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /workspaces", () => {
    it("returns the list of workspaces ordered by createdAt", async () => {
      const data = [sampleWorkspace];
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue(data);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(data);
    });

    it("returns an empty array when there are no workspaces", async () => {
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/workspaces" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });

  describe("POST /workspaces", () => {
    it("creates a workspace and returns 201 with the created record", async () => {
      const body = { id: WS_ID, name: "New WS", folder: "/tmp", agentId: "claude", remoteHost: null };
      const created = { ...body, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([created]);
      mockDb.insert.mockReturnValue(chain);

      const res = await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ id: WS_ID, name: "New WS", folder: "/tmp" });
    });

    it("passes the parsed body to db.insert().values()", async () => {
      const WS_ID2 = "00000000-0000-4000-8000-000000000002";
      const body = { id: WS_ID2, name: "WS2", folder: "/home", agentId: "claude", remoteHost: "ssh.example.com" };
      const chain = { values: vi.fn(), returning: vi.fn() };
      chain.values.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...body, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" }]);
      mockDb.insert.mockReturnValue(chain);

      await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });

      expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ id: WS_ID2, remoteHost: "ssh.example.com" }));
    });

    it("returns 400 when the body is missing required fields", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/workspaces",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "No id or folder" }),
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe("PATCH /workspaces/:id", () => {
    it("updates the workspace and returns the updated record", async () => {
      const updated = { ...sampleWorkspace, name: "Renamed" };
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([updated]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: "/workspaces/ws-1",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "Renamed" }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ name: "Renamed" });
    });

    it("returns 404 when no workspace matches the id", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.update.mockReturnValue(chain);

      const res = await app.inject({
        method: "PATCH",
        url: "/workspaces/nonexistent",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "X" }),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });

    it("includes updatedAt in the set() call", async () => {
      const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
      chain.set.mockReturnValue(chain);
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([{ ...sampleWorkspace, agentId: "local" }]);
      mockDb.update.mockReturnValue(chain);

      await app.inject({
        method: "PATCH",
        url: "/workspaces/ws-1",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ agentId: "local" }),
      });

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ agentId: "local", updatedAt: expect.any(Date) }));
    });
  });

  describe("DELETE /workspaces/:id", () => {
    it("deletes the workspace and returns 204 with empty body", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([sampleWorkspace]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: "/workspaces/ws-1" });

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("returns 404 when no workspace matches the id", async () => {
      const chain = { where: vi.fn(), returning: vi.fn() };
      chain.where.mockReturnValue(chain);
      chain.returning.mockResolvedValue([]);
      mockDb.delete.mockReturnValue(chain);

      const res = await app.inject({ method: "DELETE", url: "/workspaces/nonexistent" });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not found" });
    });
  });

  describe("POST /workspaces/:id/relay-launch", () => {
    function mockSelectChain(rows: unknown[]) {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue(rows);
      return chain;
    }

    function post(body: unknown) {
      return app.inject({
        method: "POST",
        url: `/workspaces/${WS_ID}/relay-launch`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
    }

    beforeEach(() => {
      mockMachines.machineExists.mockResolvedValue(true);
    });

    it("returns 400 when the body is missing requestingMachineId", async () => {
      const res = await post({});
      expect(res.statusCode).toBe(400);
    });

    it("returns 400 when the requesting machine is not a paired machine", async () => {
      mockMachines.machineExists.mockResolvedValue(false);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "requesting machine is not paired" });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it("returns 404 when the workspace does not exist", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([]));

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(404);
    });

    it("returns 400 when the workspace has no home machine", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: null }]));

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(400);
      expect(mockControl.sendCommand).not.toHaveBeenCalled();
    });

    it("returns 409 when the home machine is offline", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(false);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(409);
      expect(mockControl.sendCommand).not.toHaveBeenCalled();
    });

    it("returns 409 when sendCommand fails to deliver (machine went offline mid-request)", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(true);
      mockControl.sendCommand.mockReturnValue(false);

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(409);
      expect(mockControl.awaitLaunchAck).not.toHaveBeenCalled();
    });

    it("returns 504 when the home machine never acks", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(true);
      mockControl.sendCommand.mockReturnValue(true);
      mockControl.awaitLaunchAck.mockRejectedValue(new Error("timed out waiting for the home machine to respond"));

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(504);
      expect(res.json()).toEqual({ error: "timed out waiting for the home machine to respond" });
    });

    it("sends a launchWorkspace command with a fresh requestId and the requesting machine's id", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(true);
      mockControl.sendCommand.mockReturnValue(true);
      mockControl.awaitLaunchAck.mockResolvedValue(SESSION_ID);
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ id: SESSION_ID, workspaceId: WS_ID }]));

      await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(mockControl.sendCommand).toHaveBeenCalledWith(MACHINE_ID, {
        type: "launchWorkspace",
        requestId: expect.any(String),
        workspaceId: WS_ID,
        requestingMachineId: REQUESTING_MACHINE_ID,
      });
      const [, command] = mockControl.sendCommand.mock.calls[0];
      expect(mockControl.awaitLaunchAck).toHaveBeenCalledWith(command.requestId, MACHINE_ID);
    });

    it("returns the session row once the home machine acks", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(true);
      mockControl.sendCommand.mockReturnValue(true);
      mockControl.awaitLaunchAck.mockResolvedValue(SESSION_ID);
      const sessionRow = { id: SESSION_ID, workspaceId: WS_ID, ownerMachineId: MACHINE_ID };
      mockDb.select.mockReturnValueOnce(mockSelectChain([sessionRow]));

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(sessionRow);
    });

    it("returns 500 if the acked session can't be found (shouldn't happen in practice)", async () => {
      mockDb.select.mockReturnValueOnce(mockSelectChain([{ ...sampleWorkspace, homeMachineId: MACHINE_ID }]));
      mockControl.isMachineOnline.mockReturnValue(true);
      mockControl.sendCommand.mockReturnValue(true);
      mockControl.awaitLaunchAck.mockResolvedValue(SESSION_ID);
      mockDb.select.mockReturnValueOnce(mockSelectChain([]));

      const res = await post({ requestingMachineId: REQUESTING_MACHINE_ID });

      expect(res.statusCode).toBe(500);
    });
  });
});
