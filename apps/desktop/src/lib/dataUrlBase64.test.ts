import { describe, it, expect } from "vitest";
import { base64ByteLength, base64ToBytes, dataUrlToBase64 } from "./dataUrlBase64";

describe("dataUrlToBase64", () => {
  it("strips the data-url prefix", () => {
    expect(dataUrlToBase64("data:image/png;base64,iVBORw0KGgo=")).toBe("iVBORw0KGgo=");
  });

  it("returns the input unchanged when there is no prefix", () => {
    expect(dataUrlToBase64("iVBORw0KGgo=")).toBe("iVBORw0KGgo=");
  });

  it("only strips up to the first comma", () => {
    expect(dataUrlToBase64("data:image/png;base64,aa,bb")).toBe("aa,bb");
  });
});

describe("base64ToBytes", () => {
  it("decodes base64 into the original bytes", () => {
    expect(Array.from(base64ToBytes("aGVsbG8="))).toEqual([104, 101, 108, 108, 111]);
  });

  it("preserves high bytes that are not valid UTF-8", () => {
    expect(Array.from(base64ToBytes("AP+AAf4="))).toEqual([0, 255, 128, 1, 254]);
  });

  it("decodes the empty string to an empty array", () => {
    expect(base64ToBytes("")).toHaveLength(0);
  });
});

describe("base64ByteLength", () => {
  it.each(["", "aGVsbG8=", "AP+AAf4=", "aGVsbG8hIQ==", "YWJjZA=="])("matches the decoded length for %s", (base64) => {
    expect(base64ByteLength(base64)).toBe(base64ToBytes(base64).length);
  });

  it("measures a large payload without decoding it", () => {
    expect(base64ByteLength("A".repeat(4_000_000))).toBe(3_000_000);
  });
});
