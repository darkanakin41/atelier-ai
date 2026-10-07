import { describe, it, expect } from "vitest";
import { validateSshHost } from "./sshHostValidation";
import samples from "../../../../packages/shared/src/fixtures/sshHostFields.json";

const BASE = { alias: "prod", hostname: "10.0.0.1", user: "", port: "", identityFile: "" };

describe("validateSshHost", () => {
  it("passes with only alias and hostname filled in", () => {
    expect(validateSshHost(BASE, [])).toEqual({});
  });

  it("rejects an empty alias", () => {
    expect(validateSshHost({ ...BASE, alias: "" }, [])).toEqual({ alias: "Alias is required" });
  });

  it("rejects an alias that is already registered", () => {
    expect(validateSshHost(BASE, ["prod", "lab"])).toEqual({ alias: "Alias is already registered" });
  });

  it("allows keeping the same alias while editing that host", () => {
    expect(validateSshHost(BASE, ["prod", "lab"], "prod")).toEqual({});
  });

  it("rejects an empty hostname", () => {
    expect(validateSshHost({ ...BASE, hostname: "" }, [])).toEqual({ hostname: "Hostname is required" });
  });

  it("accepts an empty port (optional)", () => {
    expect(validateSshHost({ ...BASE, port: "" }, [])).toEqual({});
  });

  it("rejects a non-numeric port", () => {
    expect(validateSshHost({ ...BASE, port: "abc" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a port below 1", () => {
    expect(validateSshHost({ ...BASE, port: "0" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a port above 65535", () => {
    expect(validateSshHost({ ...BASE, port: "70000" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("rejects a non-integer port", () => {
    expect(validateSshHost({ ...BASE, port: "22.5" }, [])).toEqual({
      port: "Port must be between 1 and 65535",
    });
  });

  it("accepts a valid port", () => {
    expect(validateSshHost({ ...BASE, port: "2222" }, [])).toEqual({});
  });

  describe("agrees with the Rust validators on the shared samples", () => {
    it.each(samples.hostname.valid)("accepts hostname %j", (hostname) => {
      expect(validateSshHost({ ...BASE, hostname }, []).hostname).toBeUndefined();
    });
    it.each(samples.hostname.invalid)("rejects hostname %j", (hostname) => {
      expect(validateSshHost({ ...BASE, hostname }, []).hostname).toBeDefined();
    });
    it.each(samples.user.valid)("accepts user %j", (user) => {
      expect(validateSshHost({ ...BASE, user }, []).user).toBeUndefined();
    });
    it.each(samples.user.invalid)("rejects user %j", (user) => {
      expect(validateSshHost({ ...BASE, user }, []).user).toBeDefined();
    });
    it.each(samples.port.valid)("accepts port %j", (port) => {
      expect(validateSshHost({ ...BASE, port: String(port) }, []).port).toBeUndefined();
    });
    it.each(samples.port.invalid)("rejects port %j", (port) => {
      expect(validateSshHost({ ...BASE, port: String(port) }, []).port).toBeDefined();
    });
  });

  it("explains a hostname with disallowed characters", () => {
    expect(validateSshHost({ ...BASE, hostname: "prod host" }, [])).toEqual({
      hostname: "Hostname can only contain letters, digits, '.', '-', '_' and ':'",
    });
  });

  it("explains an over-long hostname or user", () => {
    expect(validateSshHost({ ...BASE, hostname: "a".repeat(254), user: "u".repeat(256) }, [])).toEqual({
      hostname: "Hostname can be at most 253 characters",
      user: "User can be at most 255 characters",
    });
  });

  it("accepts an empty user", () => {
    expect(validateSshHost({ ...BASE, user: "" }, [])).toEqual({});
  });

  it("explains a user with disallowed characters", () => {
    expect(validateSshHost({ ...BASE, user: "me;id" }, [])).toEqual({
      user: "User can only contain letters, digits, '.', '-', '_' and '@'",
    });
  });

  it("reports alias, hostname, and port errors together", () => {
    expect(validateSshHost({ alias: "", hostname: "", user: "", port: "-1", identityFile: "" }, [])).toEqual({
      alias: "Alias is required",
      hostname: "Hostname is required",
      port: "Port must be between 1 and 65535",
    });
  });
});
