import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { mockEntries } = vi.hoisted(() => ({ mockEntries: [] as unknown[] }));

vi.mock("@/lib/changelog", () => ({
  get CHANGELOG_ENTRIES() {
    return mockEntries;
  },
}));

import { ChangelogPanel } from "./ChangelogPanel";

describe("ChangelogPanel", () => {
  it("shows a fallback message when there are no entries", () => {
    mockEntries.length = 0;
    render(<ChangelogPanel />);
    expect(screen.getByText("No changelog available.")).toBeInTheDocument();
  });

  it("shows the latest entry's version as the current version", () => {
    mockEntries.length = 0;
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByText("Current version")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "2.0.0" })).toHaveLength(1);
  });

  it("renders every entry, not just the latest", () => {
    mockEntries.length = 0;
    mockEntries.push(
      { version: "2.0.0", compareUrl: "https://example.com/2", date: "2026-07-02", body: "### Features\n\n* new" },
      { version: "1.0.0", compareUrl: "https://example.com/1", date: "2026-06-01", body: "### Features\n\n* old" },
    );
    render(<ChangelogPanel />);
    expect(screen.getByRole("link", { name: "2.0.0" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "1.0.0" })).toBeInTheDocument();
  });
});
