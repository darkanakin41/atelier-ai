import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShortcutList } from "./ShortcutList";
import { filterShortcutGroups, SHORTCUT_GROUPS } from "@/lib/settingsSearch";

describe("ShortcutList", () => {
  it("renders each group's title and its shortcuts", () => {
    render(<ShortcutList groups={SHORTCUT_GROUPS} />);
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Command palette")).toBeInTheDocument();
  });

  it("renders only the groups it is given", () => {
    render(<ShortcutList groups={filterShortcutGroups(SHORTCUT_GROUPS, "command palette")} />);
    expect(screen.getByText("Command palette")).toBeInTheDocument();
    expect(screen.queryByText("Panes")).not.toBeInTheDocument();
  });
});
