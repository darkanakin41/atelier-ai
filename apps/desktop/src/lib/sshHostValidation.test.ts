import { describe, it, expect } from "vitest";
import { validateSshHost } from "./sshHostValidation";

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

  it("accepts hostnames, IPv4 and IPv6 addresses", () => {
    for (const hostname of ["db-1.example.com", "10.0.0.1", "fe80::1", "my_host"]) {
      expect(validateSshHost({ ...BASE, hostname }, [])).toEqual({});
    }
  });

  it("rejects a hostname with whitespace, a leading dash, or ssh tokens", () => {
    for (const hostname of ["prod host", "-oProxyCommand=x", "%h.example.com", "host;id"]) {
      expect(validateSshHost({ ...BASE, hostname }, [])).toEqual({
        hostname: "Hostname can only contain letters, digits, '.', '-', '_' and ':'",
      });
    }
  });

  it("accepts an empty or plain user", () => {
    for (const user of ["", "root", "first.last", "me@corp.example", "deploy-bot"]) {
      expect(validateSshHost({ ...BASE, user }, [])).toEqual({});
    }
  });

  it("rejects a user with whitespace, a leading dash, or shell characters", () => {
    for (const user of ["a b", "-l", "me;id", "$(id)"]) {
      expect(validateSshHost({ ...BASE, user }, [])).toEqual({
        user: "User can only contain letters, digits, '.', '-', '_' and '@'",
      });
    }
  });

  it("reports alias, hostname, and port errors together", () => {
    expect(validateSshHost({ alias: "", hostname: "", user: "", port: "-1", identityFile: "" }, [])).toEqual({
      alias: "Alias is required",
      hostname: "Hostname is required",
      port: "Port must be between 1 and 65535",
    });
  });
});
