import { describe, it, expect } from "vitest";
import { localOrRemote } from "./workspaceIpc";

describe("localOrRemote", () => {
  it("returns the local command and args unchanged when remoteHost is undefined", () => {
    const [cmd, args] = localOrRemote(undefined, "local_read_dir", "remote_read_dir", { folder: "/a" });
    expect(cmd).toBe("local_read_dir");
    expect(args).toEqual({ folder: "/a" });
  });

  it("returns the remote command with host merged into args when remoteHost is set", () => {
    const [cmd, args] = localOrRemote("dev.example.com", "local_read_dir", "remote_read_dir", { folder: "/a" });
    expect(cmd).toBe("remote_read_dir");
    expect(args).toEqual({ folder: "/a", host: "dev.example.com" });
  });
});
