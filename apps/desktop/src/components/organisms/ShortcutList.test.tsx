import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShortcutList } from "./ShortcutList";
import { shortcutsByScope } from "@/lib/shortcuts";

describe("ShortcutList", () => {
  it("renders each group's title and its shortcuts", () => {
    render(<ShortcutList groups={shortcutsByScope()} />);
    expect(screen.getByText("Global")).toBeInTheDocument();
    expect(screen.getByText("Command palette")).toBeInTheDocument();
  });

  it("renders only the groups it is given", () => {
    render(<ShortcutList groups={shortcutsByScope().filter((g) => g.scope === "global")} />);
    expect(screen.getByText("Command palette")).toBeInTheDocument();
    expect(screen.queryByText("Panes")).not.toBeInTheDocument();
  });
});
