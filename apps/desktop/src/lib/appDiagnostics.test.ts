import { describe, it, expect } from "vitest";
import { formatAppDiagnostics } from "./appDiagnostics";

describe("formatAppDiagnostics", () => {
  it("formats version, commit hash, OS, and config dir as plain lines", () => {
    const text = formatAppDiagnostics({
      version: "1.2.3",
      commitHash: "abc1234",
      os: "Windows",
      osVersion: "11",
      arch: "x86_64",
      configDir: "C:\\Users\\me\\AppData\\Roaming\\atelier",
    });
    expect(text).toBe(
      "Atelier 1.2.3 (abc1234)\nOS: Windows 11 (x86_64)\nConfig: C:\\Users\\me\\AppData\\Roaming\\atelier",
    );
  });

  it("falls back to 'unknown' when the config dir couldn't be resolved", () => {
    const text = formatAppDiagnostics({
      version: "1.0.0",
      commitHash: "unknown",
      os: "Linux",
      osVersion: "6.1",
      arch: "x86_64",
      configDir: null,
    });
    expect(text).toContain("Config: unknown");
  });
});
