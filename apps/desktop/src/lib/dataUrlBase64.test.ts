import { describe, it, expect } from "vitest";
import { dataUrlToBase64 } from "./dataUrlBase64";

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
