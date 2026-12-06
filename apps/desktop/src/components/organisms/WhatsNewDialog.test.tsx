import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { WhatsNewDialog } from "./WhatsNewDialog";

const entry = (version: string, body: string) => ({ version, compareUrl: null, date: "2026-01-01", body });
const ENTRIES = [entry("2.2.0", "* newest change"), entry("2.1.0", "* older change")];

function renderDialog(entries = ENTRIES) {
  const onClose = vi.fn();
  const onOpenChangelog = vi.fn();
  render(<WhatsNewDialog open entries={entries} onClose={onClose} onOpenChangelog={onOpenChangelog} />);
  return { onClose, onOpenChangelog };
}

describe("WhatsNewDialog", () => {
  it("names the running version and lists every new entry", () => {
    renderDialog();
    expect(screen.getByText("Atelier was updated to 2.2.0.")).toBeInTheDocument();
    expect(screen.getByText("newest change")).toBeInTheDocument();
    expect(screen.getByText("older change")).toBeInTheDocument();
  });

  it("still opens without bundled notes for the new versions", () => {
    renderDialog([]);
    expect(screen.getByText("Atelier was updated.")).toBeInTheDocument();
  });

  it("closes", () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it("opens the full changelog", () => {
    const { onOpenChangelog } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Full changelog" }));
    expect(onOpenChangelog).toHaveBeenCalled();
  });
});
