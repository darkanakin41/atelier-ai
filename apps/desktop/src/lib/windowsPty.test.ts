import { describe, expect, it, vi } from "vitest";
import { detectWindowsPty, windowsPtyFromPlatformVersion } from "./windowsPty";

describe("windowsPtyFromPlatformVersion", () => {
  it("maps Windows 11 (platformVersion major >= 13) to a reflow-capable ConPTY build", () => {
    expect(windowsPtyFromPlatformVersion("13.0.0")).toEqual({ backend: "conpty", buildNumber: 22000 });
    expect(windowsPtyFromPlatformVersion("19.0.0")).toEqual({ backend: "conpty", buildNumber: 22000 });
  });

  it("maps Windows 10 (platformVersion major < 13) to a pre-reflow ConPTY build", () => {
    expect(windowsPtyFromPlatformVersion("10.0.0")).toEqual({ backend: "conpty", buildNumber: 10240 });
    expect(windowsPtyFromPlatformVersion("0.3.0")).toEqual({ backend: "conpty", buildNumber: 10240 });
  });

  it("treats an unparseable version as pre-reflow", () => {
    expect(windowsPtyFromPlatformVersion("")).toEqual({ backend: "conpty", buildNumber: 10240 });
  });
});

describe("detectWindowsPty", () => {
  it("returns undefined without user-agent client hints", async () => {
    await expect(detectWindowsPty(undefined)).resolves.toBeUndefined();
  });

  it("returns undefined off Windows without querying high-entropy values", async () => {
    const getHighEntropyValues = vi.fn();
    await expect(detectWindowsPty({ platform: "macOS", getHighEntropyValues })).resolves.toBeUndefined();
    expect(getHighEntropyValues).not.toHaveBeenCalled();
  });

  it("derives the ConPTY info from the Windows platformVersion", async () => {
    const getHighEntropyValues = vi.fn().mockResolvedValue({ platformVersion: "15.0.0" });
    await expect(detectWindowsPty({ platform: "Windows", getHighEntropyValues })).resolves.toEqual({
      backend: "conpty",
      buildNumber: 22000,
    });
    expect(getHighEntropyValues).toHaveBeenCalledWith(["platformVersion"]);
  });

  it("falls back to pre-reflow when platformVersion is missing", async () => {
    const getHighEntropyValues = vi.fn().mockResolvedValue({});
    await expect(detectWindowsPty({ platform: "Windows", getHighEntropyValues })).resolves.toEqual({
      backend: "conpty",
      buildNumber: 10240,
    });
  });
});
