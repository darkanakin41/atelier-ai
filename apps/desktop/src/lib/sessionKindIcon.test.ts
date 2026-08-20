import { describe, it, expect } from "vitest";
import { Bot, SquareTerminal, Play, FileText, ScrollText } from "lucide-react";
import { sessionKindIcon, sessionKindLabel } from "./sessionKindIcon";
import type { Session } from "./workspaceTypes";

describe("sessionKindIcon", () => {
  const cases: [Session["kind"], unknown][] = [
    ["agent", Bot],
    ["terminal", SquareTerminal],
    ["script", Play],
    ["file", FileText],
    ["log", ScrollText],
  ];

  it.each(cases)("maps %s to its icon", (kind, icon) => {
    expect(sessionKindIcon(kind)).toBe(icon);
  });

  const labelCases: [Session["kind"], string][] = [
    ["agent", "Agent session"],
    ["terminal", "Terminal"],
    ["script", "Script"],
    ["file", "File"],
    ["log", "Log"],
  ];

  it.each(labelCases)("maps %s to its label", (kind, label) => {
    expect(sessionKindLabel(kind)).toBe(label);
  });
});
