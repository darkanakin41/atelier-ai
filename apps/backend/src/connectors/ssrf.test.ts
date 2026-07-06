import { describe, it, expect, afterEach, vi } from "vitest";
import { assertSafeUrl, safeFetch } from "./ssrf.js";

afterEach(() => {
  delete process.env.SSRF_ALLOW_PRIVATE;
  vi.unstubAllGlobals();
});

describe("assertSafeUrl", () => {
  it("allows public hostnames", () => {
    expect(() => assertSafeUrl("https://gitlab.example.com/api")).not.toThrow();
    expect(() => assertSafeUrl("https://myorg.atlassian.net")).not.toThrow();
  });

  it("allows private DNS hostnames (on-prem instances)", () => {
    expect(() => assertSafeUrl("https://gitlab.local.darkanakin41.com/api/v4")).not.toThrow();
  });

  it("rejects localhost and loopback aliases", () => {
    expect(() => assertSafeUrl("http://localhost:8080")).toThrow();
    expect(() => assertSafeUrl("http://ip6-localhost/")).toThrow();
  });

  it("rejects loopback and private IPv4 literals", () => {
    expect(() => assertSafeUrl("http://127.0.0.1/")).toThrow();
    expect(() => assertSafeUrl("http://10.0.0.1/")).toThrow();
    expect(() => assertSafeUrl("http://172.16.5.4/")).toThrow();
    expect(() => assertSafeUrl("http://192.168.1.1/")).toThrow();
    expect(() => assertSafeUrl("http://0.0.0.0/")).toThrow();
  });

  it("rejects the cloud metadata link-local address", () => {
    expect(() => assertSafeUrl("http://169.254.169.254/latest/meta-data")).toThrow();
  });

  it("allows public IPv4 literals outside private ranges", () => {
    expect(() => assertSafeUrl("https://172.15.0.1/")).not.toThrow();
    expect(() => assertSafeUrl("https://8.8.8.8/")).not.toThrow();
  });

  it("rejects private and loopback IPv6 literals", () => {
    expect(() => assertSafeUrl("http://[::1]/")).toThrow();
    expect(() => assertSafeUrl("http://[fe80::1]/")).toThrow();
    expect(() => assertSafeUrl("http://[fd12:3456::1]/")).toThrow();
    expect(() => assertSafeUrl("http://[::ffff:169.254.169.254]/")).toThrow();
  });

  it("rejects non-http(s) schemes", () => {
    expect(() => assertSafeUrl("file:///etc/passwd")).toThrow();
    expect(() => assertSafeUrl("ftp://example.com/")).toThrow();
  });

  it("rejects malformed URLs", () => {
    expect(() => assertSafeUrl("not a url")).toThrow();
  });

  it("bypasses all checks when SSRF_ALLOW_PRIVATE=true", () => {
    process.env.SSRF_ALLOW_PRIVATE = "true";
    expect(() => assertSafeUrl("http://127.0.0.1:5432/")).not.toThrow();
    expect(() => assertSafeUrl("http://169.254.169.254/")).not.toThrow();
  });
});

describe("safeFetch", () => {
  it("disables redirect following and does not follow a 302 to a private target", async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      status: 302,
      ok: false,
      headers: new Headers({ location: "http://169.254.169.254/latest/meta-data" }),
      json: async () => ({ secret: "metadata" }),
    });
    vi.stubGlobal("fetch", fetchFn);

    await expect(safeFetch("https://gitlab.example.com/api")).rejects.toThrow(/redirect/);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://gitlab.example.com/api",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("rejects an opaque-redirect filtered response (undici manual mode)", async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      type: "opaqueredirect",
      status: 0,
      ok: false,
      headers: new Headers(),
    });
    vi.stubGlobal("fetch", fetchFn);

    await expect(safeFetch("https://gitlab.example.com/api")).rejects.toThrow(/redirect/);
  });

  it("blocks a private initial URL before fetching", async () => {
    const fetchFn = vi.fn();
    vi.stubGlobal("fetch", fetchFn);

    await expect(safeFetch("http://127.0.0.1/")).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("returns the response for a non-redirect status", async () => {
    const res = { status: 200, ok: true, headers: new Headers() };
    const fetchFn = vi.fn().mockResolvedValue(res);
    vi.stubGlobal("fetch", fetchFn);

    await expect(safeFetch("https://gitlab.example.com/api")).resolves.toBe(res);
  });
});
