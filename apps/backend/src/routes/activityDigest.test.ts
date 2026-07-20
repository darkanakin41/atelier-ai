import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { activityDigestRoutes } from "./activityDigest.js";
import { zodErrorHandler } from "../lib/errorHandler.js";

const mockGetActivityDigest = vi.hoisted(() => vi.fn());
vi.mock("../db/activityDigest.js", () => ({ getActivityDigest: mockGetActivityDigest }));

const SESS_ID = "00000000-0000-4000-8000-000000000011";
const WS_ID = "00000000-0000-4000-8000-000000000001";

describe("activityDigestRoutes", () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    app.setErrorHandler(zodErrorHandler);
    await app.register(activityDigestRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /activity/digest", () => {
    it("returns 400 when since is missing", async () => {
      const res = await app.inject({ method: "GET", url: "/activity/digest" });
      expect(res.statusCode).toBe(400);
      expect(mockGetActivityDigest).not.toHaveBeenCalled();
    });

    it("returns 400 when since is not a valid datetime", async () => {
      const res = await app.inject({ method: "GET", url: "/activity/digest?since=not-a-date" });
      expect(res.statusCode).toBe(400);
      expect(mockGetActivityDigest).not.toHaveBeenCalled();
    });

    it("parses since and returns the digest entries", async () => {
      const entries = [
        {
          sessionId: SESS_ID,
          workspaceId: WS_ID,
          workspaceName: "atelier-ai",
          machineId: null,
          machineName: null,
          startedAt: "2024-01-01T00:00:00.000Z",
          exitedAt: null,
          exitCode: null,
          lastEventAt: "2024-01-01T00:10:00.000Z",
          category: "awaitingInput",
        },
      ];
      mockGetActivityDigest.mockResolvedValue(entries);

      const res = await app.inject({
        method: "GET",
        url: "/activity/digest?since=2024-01-01T00%3A00%3A00.000Z",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(entries);
      expect(mockGetActivityDigest).toHaveBeenCalledWith(new Date("2024-01-01T00:00:00.000Z"));
    });

    it("returns an empty array when nothing changed since last-seen", async () => {
      mockGetActivityDigest.mockResolvedValue([]);

      const res = await app.inject({
        method: "GET",
        url: "/activity/digest?since=2024-01-01T00%3A00%3A00.000Z",
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([]);
    });
  });
});
