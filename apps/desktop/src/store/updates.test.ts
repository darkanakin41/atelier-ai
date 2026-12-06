import { describe, it, expect, vi, beforeEach } from "vitest";

const api = vi.hoisted(() => ({ checkForUpdate: vi.fn(), installUpdate: vi.fn() }));
vi.mock("@/lib/updates", () => api);

import { useUpdates } from "./updates";

const UPDATE = { version: "9.0.0", notes: null, installable: true };

describe("useUpdates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUpdates.setState({ status: { kind: "idle" } });
  });

  describe("check", () => {
    it("reports a newer version", async () => {
      api.checkForUpdate.mockResolvedValue(UPDATE);
      await useUpdates.getState().check();
      expect(useUpdates.getState().status).toEqual({ kind: "available", update: UPDATE });
    });

    it("shows the check in progress, then up to date", async () => {
      let resolve!: (v: null) => void;
      api.checkForUpdate.mockReturnValue(new Promise((r) => { resolve = r; }));
      const pending = useUpdates.getState().check();
      expect(useUpdates.getState().status).toEqual({ kind: "checking" });
      resolve(null);
      await pending;
      expect(useUpdates.getState().status).toEqual({ kind: "upToDate" });
    });

    it("reports a failure", async () => {
      api.checkForUpdate.mockRejectedValue("offline");
      await useUpdates.getState().check();
      expect(useUpdates.getState().status).toEqual({ kind: "error", message: "offline" });
    });

    it("stays idle on a quiet check that finds nothing or fails", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      api.checkForUpdate.mockResolvedValueOnce(null).mockRejectedValueOnce("offline");
      await useUpdates.getState().check({ quiet: true });
      expect(useUpdates.getState().status).toEqual({ kind: "idle" });
      await useUpdates.getState().check({ quiet: true });
      expect(useUpdates.getState().status).toEqual({ kind: "idle" });
      expect(error).toHaveBeenCalled();
      error.mockRestore();
    });

    it("still reports a newer version on a quiet check", async () => {
      api.checkForUpdate.mockResolvedValue(UPDATE);
      await useUpdates.getState().check({ quiet: true });
      expect(useUpdates.getState().status).toEqual({ kind: "available", update: UPDATE });
    });

    it("does not check again while a download runs", async () => {
      useUpdates.setState({ status: { kind: "downloading", update: UPDATE, downloaded: 0, total: null } });
      await useUpdates.getState().check();
      expect(api.checkForUpdate).not.toHaveBeenCalled();
    });
  });

  describe("install", () => {
    it("does nothing without an available update", async () => {
      await useUpdates.getState().install();
      expect(api.installUpdate).not.toHaveBeenCalled();
    });

    it("tracks the download progress", async () => {
      useUpdates.setState({ status: { kind: "available", update: UPDATE } });
      api.installUpdate.mockImplementation(async (onProgress: (p: { downloaded: number; total: number }) => void) => {
        onProgress({ downloaded: 5, total: 10 });
      });
      await useUpdates.getState().install();
      expect(useUpdates.getState().status).toEqual({ kind: "downloading", update: UPDATE, downloaded: 5, total: 10 });
    });

    it("reports a failed install", async () => {
      useUpdates.setState({ status: { kind: "available", update: UPDATE } });
      api.installUpdate.mockRejectedValue("bad signature");
      await useUpdates.getState().install();
      expect(useUpdates.getState().status).toEqual({ kind: "error", message: "bad signature" });
    });
  });

  it("dismiss returns to idle", () => {
    useUpdates.setState({ status: { kind: "error", message: "x" } });
    useUpdates.getState().dismiss();
    expect(useUpdates.getState().status).toEqual({ kind: "idle" });
  });
});
