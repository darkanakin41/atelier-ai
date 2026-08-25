import { describe, it, expect } from "vitest";
import { imageMimeType } from "@/lib/imagePreview";

describe("imageMimeType", () => {
  it("maps known image extensions to their mime type", () => {
    expect(imageMimeType("photo.png")).toBe("image/png");
    expect(imageMimeType("photo.JPG")).toBe("image/jpeg");
    expect(imageMimeType("photo.jpeg")).toBe("image/jpeg");
    expect(imageMimeType("anim.gif")).toBe("image/gif");
    expect(imageMimeType("pic.webp")).toBe("image/webp");
    expect(imageMimeType("pic.bmp")).toBe("image/bmp");
    expect(imageMimeType("favicon.ico")).toBe("image/x-icon");
    expect(imageMimeType("pic.avif")).toBe("image/avif");
  });

  it("returns null for non-image extensions and extensionless names", () => {
    expect(imageMimeType("main.ts")).toBeNull();
    expect(imageMimeType("Makefile")).toBeNull();
    expect(imageMimeType(".gitignore")).toBeNull();
  });

  it("does not treat SVG as an image preview since it already renders as syntax-highlighted source", () => {
    expect(imageMimeType("icon.svg")).toBeNull();
  });
});
