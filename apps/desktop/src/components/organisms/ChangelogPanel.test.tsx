import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { compareVersions, deriveProjectUrl } from "@/lib/changelogParser";

const { mockEntries, mockSettingsState } = vi.hoisted(() => ({
  mockEntries: [] as unknown[],
  mockSettingsState: { lastSeenVersion: undefined as string | undefined },
}));

vi.mock("@/lib/changelog", () => ({
  get CHANGELOG_ENTRIES() {
    return mockEntries;
  },
  compareVersions: (a: string, b: string) => compareVersions(a, b),
  deriveProjectUrl: (url: string | null) => deriveProjectUrl(url),
}));

vi.mock("@/store/settings", () => ({
  useSettings: Object.assign(vi.fn(), { getState: () => mockSettingsState }),
}));

import { ChangelogPanel } from "./ChangelogPanel";

beforeEach(() => {
  mockEntries.length = 0;
  mockSettingsState.lastSeenVersion = undefined;
});

describe("ChangelogPanel", () => {
  it("shows a fallback message when there are no entries", () => {
    render(<ChangelogPanel />);
    expect(screen.getByText("No changelog available.")).toBeInTheDocument();
  });

  it("shows the latest entry's version as the current version", () => {
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByText("Current version")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "2.0.0" })).toHaveLength(1);
  });

  it("renders every entry, not just the latest", () => {
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByRole("link", { name: "2.0.0" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "1.0.0" })).toBeInTheDocument();
  });

  it("badges only entries newer than the version last seen when the panel mounted", () => {
    mockSettingsState.lastSeenVersion = "1.0.0";
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/compare/1...2", date: "2026-07-02", body: "* new" },
      { version: "1.0.0", compareUrl: "https://example.com/compare/0...1", date: "2026-06-01", body: "* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getAllByText("NEW")).toHaveLength(1);
  });

  it("badges nothing when lastSeenVersion is undefined (first-ever launch)", () => {
    mockEntries.push({ version: "2.0.0", compareUrl: "https://example.com/compare/1...2", date: "2026-07-02", body: "* new" });
    render(<ChangelogPanel />);
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();
  });

  it("links out to the full changelog derived from the latest entry's compare URL", () => {
    mockEntries.push({
      version: "2.0.0",
      compareUrl: "https://gitlab.example.com/project/atelier-ai/compare/v1.0.0...v2.0.0",
      date: "2026-07-02",
      body: "* new",
    });
    render(<ChangelogPanel />);
    expect(screen.getByRole("link", { name: /view full changelog/i })).toHaveAttribute(
      "href",
      "https://gitlab.example.com/project/atelier-ai/-/blob/main/CHANGELOG.md",
    );
  });

  it("omits the full-changelog link when the latest entry has no compare URL", () => {
    mockEntries.push({ version: "1.0.0", compareUrl: null, date: "2026-06-01", body: "* first" });
    render(<ChangelogPanel />);
    expect(screen.queryByRole("link", { name: /view full changelog/i })).not.toBeInTheDocument();
  });
});
