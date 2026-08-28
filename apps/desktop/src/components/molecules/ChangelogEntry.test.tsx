import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChangelogEntry } from "./ChangelogEntry";

const entry = {
  version: "1.2.3",
  compareUrl: "https://example.com/compare/1.2.2...1.2.3",
  date: "2026-07-01",
  body: "### Features\n\n* **desktop:** add thing",
};

describe("ChangelogEntry", () => {
  it("renders the version as a link to the compare URL", () => {
    render(<ChangelogEntry entry={entry} />);
    const link = screen.getByRole("link", { name: "1.2.3" });
    expect(link).toHaveAttribute("href", entry.compareUrl);
  });

  it("renders the date", () => {
    render(<ChangelogEntry entry={entry} />);
    expect(screen.getByText("2026-07-01")).toBeInTheDocument();
  });

  it("renders the version as plain text when there is no compare URL", () => {
    render(<ChangelogEntry entry={{ ...entry, compareUrl: null }} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
  });

  it("renders the version as plain text when the compare URL has an unsafe scheme", () => {
    render(<ChangelogEntry entry={{ ...entry, compareUrl: "javascript:alert(1)" }} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("1.2.3")).toBeInTheDocument();
  });

  it("renders the body as markdown", () => {
    render(<ChangelogEntry entry={entry} />);
    expect(screen.getByText("Features")).toBeInTheDocument();
    expect(screen.getByText(/add thing/)).toBeInTheDocument();
  });

  it("does not render a NEW badge by default", () => {
    render(<ChangelogEntry entry={entry} />);
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();
  });

  it("renders a NEW badge when isNew is true", () => {
    render(<ChangelogEntry entry={entry} isNew />);
    expect(screen.getByText("NEW")).toBeInTheDocument();
  });

  it("does not carry a phantom hover underline on the non-linked version span (#395)", () => {
    render(<ChangelogEntry entry={{ ...entry, compareUrl: null }} />);
    expect(screen.getByText("1.2.3").className).not.toContain("hover:underline");
  });
});
