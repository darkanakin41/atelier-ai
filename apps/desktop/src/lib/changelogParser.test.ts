import { describe, it, expect } from "vitest";
import { parseChangelog, compareVersions, deriveProjectUrl, entriesSince } from "./changelogParser";

describe("parseChangelog", () => {
  it("returns an empty array when there are no entries", () => {
    expect(parseChangelog("# Changelog\n\nAll notable changes...\n")).toEqual([]);
  });

  it("parses a single entry", () => {
    const raw = `# Changelog

## [1.2.3](https://example.com/compare/1.2.2...1.2.3) (2026-07-01)

### Features

* **desktop:** add thing ([abc123](https://example.com/commit/abc123))
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      version: "1.2.3",
      compareUrl: "https://example.com/compare/1.2.2...1.2.3",
      date: "2026-07-01",
      body: "### Features\n\n* **desktop:** add thing ([abc123](https://example.com/commit/abc123))",
    });
  });

  it("parses multiple entries in document order and stops each body at the next header", () => {
    const raw = `## [2.0.0](https://example.com/compare/1.0.0...2.0.0) (2026-07-02)

### Features

* big change

## [1.0.0](https://example.com/compare/0.9.0...1.0.0) (2026-06-01)

### Bug Fixes

* first fix
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(2);
    expect(entries[0].version).toBe("2.0.0");
    expect(entries[0].body).toBe("### Features\n\n* big change");
    expect(entries[1].version).toBe("1.0.0");
    expect(entries[1].body).toBe("### Bug Fixes\n\n* first fix");
  });

  it("parses a header with no compare link (semantic-release's first-ever release format)", () => {
    const raw = `## 1.0.0 (2026-06-01)

### Features

* first feature
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      version: "1.0.0",
      compareUrl: null,
      date: "2026-06-01",
      body: "### Features\n\n* first feature",
    });
  });

  it("parses a mix of linked and link-less headers without body bleed", () => {
    const raw = `## [2.0.0](https://example.com/compare/1.0.0...2.0.0) (2026-07-02)

### Features

* big change

## 1.0.0 (2026-06-01)

### Bug Fixes

* first fix
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      version: "2.0.0",
      compareUrl: "https://example.com/compare/1.0.0...2.0.0",
      date: "2026-07-02",
      body: "### Features\n\n* big change",
    });
    expect(entries[1]).toEqual({
      version: "1.0.0",
      compareUrl: null,
      date: "2026-06-01",
      body: "### Bug Fixes\n\n* first fix",
    });
  });

  it("parses a CRLF-terminated header", () => {
    const raw =
      "# Changelog\r\n" +
      "\r\n" +
      "## [1.2.3](https://example.com/compare/1.2.2...1.2.3) (2026-07-01)\r\n" +
      "\n" +
      "### Features\n" +
      "\n" +
      "* thing\n";
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe("1.2.3");
    expect(entries[0].compareUrl).toBe("https://example.com/compare/1.2.2...1.2.3");
    expect(entries[0].date).toBe("2026-07-01");
  });

  it("ignores preamble text before the first header", () => {
    const raw = `# Changelog

Some intro text that isn't a version entry.

## [1.0.0](https://example.com/compare/0.9.0...1.0.0) (2026-06-01)

### Features

* first feature
`;
    const entries = parseChangelog(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0].version).toBe("1.0.0");
  });
});

describe("compareVersions", () => {
  it("returns positive when the first version is newer", () => {
    expect(compareVersions("2.0.0", "1.9.9")).toBeGreaterThan(0);
  });

  it("returns negative when the first version is older", () => {
    expect(compareVersions("1.9.9", "2.0.0")).toBeLessThan(0);
  });

  it("returns 0 for equal versions", () => {
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
  });

  it("compares numerically per segment, not lexically", () => {
    expect(compareVersions("2.10.0", "2.9.0")).toBeGreaterThan(0);
  });

  it("compares minor and patch when major is equal", () => {
    expect(compareVersions("1.3.0", "1.2.9")).toBeGreaterThan(0);
    expect(compareVersions("1.2.4", "1.2.3")).toBeGreaterThan(0);
  });

  it("returns 0 for a malformed version instead of throwing", () => {
    expect(compareVersions("not-a-version", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0", "also-not-a-version")).toBe(0);
  });
});

describe("deriveProjectUrl", () => {
  it("strips the /compare/... suffix from a compare URL", () => {
    expect(deriveProjectUrl("https://host/project/atelier-ai/compare/v1.0.0...v1.0.1")).toBe(
      "https://host/project/atelier-ai",
    );
  });

  it("returns null for a null compareUrl", () => {
    expect(deriveProjectUrl(null)).toBeNull();
  });

  it("returns null when the URL has no /compare/ segment", () => {
    expect(deriveProjectUrl("https://host/project/atelier-ai")).toBeNull();
  });

  it("returns null for an unsafe URL scheme instead of trusting parsed file content", () => {
    expect(deriveProjectUrl("javascript:alert(1)/compare/x")).toBeNull();
  });
});

describe("entriesSince", () => {
  const entry = (version: string) => ({ version, compareUrl: null, date: "2026-01-01", body: "" });
  const entries = ["2.10.0", "2.9.1", "2.9.0", "2.8.0"].map(entry);

  it("keeps the versions after lastSeen up to current, newest first", () => {
    expect(entriesSince(entries, "2.8.0", "2.9.1").map((e) => e.version)).toEqual(["2.9.1", "2.9.0"]);
  });

  it("is empty when nothing is newer than lastSeen", () => {
    expect(entriesSince(entries, "2.10.0", "2.10.0")).toEqual([]);
  });
});
