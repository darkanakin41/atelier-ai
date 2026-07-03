import { describe, it, expect } from "vitest";
import { parseChangelog } from "./changelog";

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
