import { describe, it, expect } from "vitest";
import { defaultScreenshotFilename } from "./screenshotFilename";

const FIXED_DATE = new Date("2026-07-23T18:30:05.123Z");

describe("defaultScreenshotFilename", () => {
  it("derives hostname + path from a URL with a path", () => {
    expect(defaultScreenshotFilename("https://example.com/foo/bar", FIXED_DATE)).toBe(
      "example-com-foo-bar_2026-07-23T18-30-05-123Z.png",
    );
  });

  it("uses just the hostname for a URL with no path", () => {
    expect(defaultScreenshotFilename("https://example.com/", FIXED_DATE)).toBe("example-com_2026-07-23T18-30-05-123Z.png");
    expect(defaultScreenshotFilename("https://example.com", FIXED_DATE)).toBe("example-com_2026-07-23T18-30-05-123Z.png");
  });

  it("strips the query string from the derived name", () => {
    expect(defaultScreenshotFilename("https://example.com/foo?token=secret&x=1", FIXED_DATE)).toBe(
      "example-com-foo_2026-07-23T18-30-05-123Z.png",
    );
  });

  it("falls back to 'screenshot' when the URL is empty", () => {
    expect(defaultScreenshotFilename("", FIXED_DATE)).toBe("screenshot_2026-07-23T18-30-05-123Z.png");
  });

  it("sanitizes an unparseable URL string instead of throwing", () => {
    expect(defaultScreenshotFilename("not a url!!", FIXED_DATE)).toBe("not-a-url_2026-07-23T18-30-05-123Z.png");
  });

  it("sanitizes filename-unsafe characters from the hostname/path (port is not part of hostname)", () => {
    expect(defaultScreenshotFilename("https://localhost:3000/path with spaces/日本語", FIXED_DATE)).toBe(
      "localhost-path-with-spaces_2026-07-23T18-30-05-123Z.png",
    );
  });

  it("falls back to the raw (still-encoded) path when decodeURIComponent would throw on malformed percent-encoding", () => {
    expect(defaultScreenshotFilename("https://example.com/100%off", FIXED_DATE)).toBe(
      "example-com-100-off_2026-07-23T18-30-05-123Z.png",
    );
  });

  it("defaults `now` to the current time when omitted", () => {
    const name = defaultScreenshotFilename("https://example.com");
    expect(name).toMatch(/^example-com_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.png$/);
  });
});
