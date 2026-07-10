import { describe, it, expect, vi, beforeEach } from "vitest";
import { CHANNEL } from "./listener.js";
import { flattenSqlQueryChunks } from "../testUtils/sql.js";
import { mockTxUpdate } from "../testUtils/db.js";

const mockDb = vi.hoisted(() => ({ select: vi.fn(), transaction: vi.fn() }));
vi.mock("./client.js", () => ({ db: mockDb }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const MACHINE_ID = "00000000-0000-4000-8000-000000000021";
const OWNER_ID = "00000000-0000-4000-8000-000000000022";

describe("db/sessions", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("getSession", () => {
    it("returns the session row when found", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([{ id: SESS_ID }]);
      mockDb.select.mockReturnValue(chain);

      const { getSession } = await import("./sessions.js");
      expect(await getSession(SESS_ID)).toEqual({ id: SESS_ID });
    });

    it("returns undefined when no session matches", async () => {
      const chain = { from: vi.fn(), where: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.where.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chain);

      const { getSession } = await import("./sessions.js");
      expect(await getSession(SESS_ID)).toBeUndefined();
    });
  });

  describe("takeControl", () => {
    it("reassigns controllerMachineId and notifies when the row updates", async () => {
      const { chain, execute } = mockTxUpdate(mockDb, [{ id: SESS_ID, controllerMachineId: MACHINE_ID }]);

      const { takeControl } = await import("./sessions.js");
      const result = await takeControl(SESS_ID, MACHINE_ID);

      expect(result).toEqual({ id: SESS_ID, controllerMachineId: MACHINE_ID });
      expect(chain.set).toHaveBeenCalledWith({ controllerMachineId: MACHINE_ID });
      expect(execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("pg_notify");
      const expectedPayload = JSON.stringify({ sessionId: SESS_ID, kind: "controlChanged", controllerMachineId: MACHINE_ID });
      expect(flattened.params).toContain(expectedPayload);
    });

    it("returns undefined and does not notify when no session matches", async () => {
      const { execute } = mockTxUpdate(mockDb, []);

      const { takeControl } = await import("./sessions.js");
      const result = await takeControl(SESS_ID, MACHINE_ID);

      expect(result).toBeUndefined();
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("revertControlToOwner", () => {
    it("reverts control and notifies when the row updates", async () => {
      const { execute } = mockTxUpdate(mockDb, [{ id: SESS_ID, controllerMachineId: OWNER_ID }]);

      const { revertControlToOwner } = await import("./sessions.js");
      const result = await revertControlToOwner(SESS_ID, MACHINE_ID);

      expect(result).toBe(true);
      expect(execute).toHaveBeenCalledTimes(1);
      const [sqlArg] = execute.mock.calls[0];
      const flattened = flattenSqlQueryChunks(sqlArg);
      expect(flattened.text).toContain("pg_notify");
      expect(flattened.params).toContain(CHANNEL);
      const expectedPayload = JSON.stringify({ sessionId: SESS_ID, kind: "controlChanged", controllerMachineId: OWNER_ID });
      expect(flattened.params).toContain(expectedPayload);
    });

    it("returns false and does not notify when no row matches (already reverted / not the controller)", async () => {
      const { execute } = mockTxUpdate(mockDb, []);

      const { revertControlToOwner } = await import("./sessions.js");
      const result = await revertControlToOwner(SESS_ID, MACHINE_ID);

      expect(result).toBe(false);
      expect(execute).not.toHaveBeenCalled();
    });

    it("passes the session id and requesting machine id into the update chain", async () => {
      const { chain } = mockTxUpdate(mockDb, [{ id: SESS_ID, controllerMachineId: OWNER_ID }]);

      const { revertControlToOwner } = await import("./sessions.js");
      await revertControlToOwner(SESS_ID, MACHINE_ID);

      expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ controllerMachineId: expect.anything() }));
      expect(chain.where).toHaveBeenCalledTimes(1);
    });
  });
});
