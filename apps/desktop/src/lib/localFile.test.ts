import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

import { readFileContent, readFileContentBinary, writeTextFile, writeBinaryFile, writeAtelierBinaryFile } from "./localFile";

beforeEach(() => {
  mockInvoke.mockClear();
});

describe("readFileContent", () => {
  it("reads a local file when remoteHost is undefined", async () => {
    mockInvoke.mockResolvedValue("content");
    await readFileContent("/repo/file.txt");
    expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/repo/file.txt" });
  });

  it("reads a remote file, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue("content");
    await readFileContent("/repo/file.txt", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("remote_read_file", { path: "/repo/file.txt", host: "myhost" });
  });

  it("resolves with the content returned by invoke", async () => {
    mockInvoke.mockResolvedValue("file contents");
    await expect(readFileContent("/f")).resolves.toBe("file contents");
  });
});

describe("readFileContentBinary", () => {
  it("reads a local binary file when remoteHost is undefined", async () => {
    mockInvoke.mockResolvedValue("base64==");
    await readFileContentBinary("/repo/image.png");
    expect(mockInvoke).toHaveBeenCalledWith("local_read_file_binary", { path: "/repo/image.png" });
  });

  it("reads a remote binary file, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue("base64==");
    await readFileContentBinary("/repo/image.png", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("remote_read_file_binary", { path: "/repo/image.png", host: "myhost" });
  });
});

describe("writeTextFile", () => {
  it("invokes write_text_file with the path and content", async () => {
    mockInvoke.mockResolvedValue(undefined);
    await writeTextFile("/tmp/out.txt", "hello");
    expect(mockInvoke).toHaveBeenCalledWith("write_text_file", { path: "/tmp/out.txt", content: "hello" });
  });
});

describe("writeBinaryFile", () => {
  it("invokes write_binary_file with the path and base64 data", async () => {
    mockInvoke.mockResolvedValue(undefined);
    await writeBinaryFile("/tmp/out.png", "abc123");
    expect(mockInvoke).toHaveBeenCalledWith("write_binary_file", { path: "/tmp/out.png", base64Data: "abc123" });
  });
});

describe("writeAtelierBinaryFile", () => {
  it("writes locally when remoteHost is undefined", async () => {
    mockInvoke.mockResolvedValue("/repo/.atelier/screenshots/shot.png");
    await writeAtelierBinaryFile("/repo", ".atelier/screenshots/shot.png", "abc123");
    expect(mockInvoke).toHaveBeenCalledWith("write_atelier_binary_file", {
      folder: "/repo",
      relPath: ".atelier/screenshots/shot.png",
      base64Data: "abc123",
    });
  });

  it("writes remotely, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue("/repo/.atelier/screenshots/shot.png");
    await writeAtelierBinaryFile("/repo", ".atelier/screenshots/shot.png", "abc123", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("remote_write_atelier_binary_file", {
      folder: "/repo",
      relPath: ".atelier/screenshots/shot.png",
      base64Data: "abc123",
      host: "myhost",
    });
  });

  it("resolves with the path returned by invoke", async () => {
    mockInvoke.mockResolvedValue("/repo/.atelier/screenshots/shot.png");
    await expect(writeAtelierBinaryFile("/repo", "rel.png", "abc")).resolves.toBe(
      "/repo/.atelier/screenshots/shot.png",
    );
  });
});
