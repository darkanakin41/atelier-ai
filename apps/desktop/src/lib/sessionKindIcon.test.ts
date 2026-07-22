import { describe, it, expect } from "vitest";
import { Bot, SquareTerminal, Eye, Play, Globe, FileText, ScrollText } from "lucide-react";
import { sessionKindIcon, sessionKindLabel } from "./sessionKindIcon";
import type { Session } from "./workspaceTypes";

describe("sessionKindIcon", () => {
  const cases: [Session["kind"], unknown][] = [
    ["agent", Bot],
    ["terminal", SquareTerminal],
    ["watch", Eye],
    ["script", Play],
    ["preview", Globe],
    ["file", FileText],
    ["log", ScrollText],
  ];

  it.each(cases)("maps %s to its icon", (kind, icon) => {
    expect(sessionKindIcon(kind)).toBe(icon);
  });

  const labelCases: [Session["kind"], string][] = [
    ["agent", "Agent session"],
    ["terminal", "Terminal"],
    ["watch", "Watch"],
    ["script", "Script"],
    ["preview", "Preview"],
    ["file", "File"],
    ["log", "Log"],
  ];

  it.each(labelCases)("maps %s to its label", (kind, label) => {
    expect(sessionKindLabel(kind)).toBe(label);
  });
});
