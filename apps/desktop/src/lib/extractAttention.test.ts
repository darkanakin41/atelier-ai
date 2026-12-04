import { describe, it, expect } from "vitest";
import { extractAttention } from "./extractAttention";

const BASH_PROMPT = [
  "╭──────────────────────────────────────────────╮",
  "│ Bash command                                 │",
  "│                                              │",
  "│   ls -la                                     │",
  "│   List files in the current directory        │",
  "│                                              │",
  "│ Do you want to proceed?                      │",
  "│ ❯ 1. Yes                                     │",
  "│   2. Yes, and don't ask again for ls -la     │",
  "│   3. No                                      │",
  "│                                              │",
  "│ enter to select · esc to cancel · ↑/↓ to navigate │",
  "╰──────────────────────────────────────────────╯",
].join("\n");

const EDIT_PROMPT = [
  "╭──────────────────────────────────────────────╮",
  "│ Edit file                                    │",
  "│                                              │",
  "│   src/auth/guard.ts                          │",
  "│                                              │",
  "│ Do you want to make this edit to guard.ts?   │",
  "│ ❯ 1. Yes                                     │",
  "│   2. No, and tell Claude what to do differently │",
  "│                                              │",
  "│ enter to select · esc to cancel · ↑/↓ to navigate │",
  "╰──────────────────────────────────────────────╯",
].join("\n");

describe("extractAttention", () => {
  it("parses a Bash permission prompt into tool, command, options, and summary", () => {
    const attention = extractAttention(BASH_PROMPT);

    expect(attention).toMatchObject({
      tool: "Bash",
      command: "ls -la",
      options: ["Yes", "Yes, and don't ask again for ls -la", "No"],
      summary: "Claude wants to run a Bash command",
      detail: "ls -la",
    });
    expect(typeof attention?.capturedAt).toBe("number");
  });

  it("parses an Edit permission prompt into the file path and summary", () => {
    const attention = extractAttention(EDIT_PROMPT);

    expect(attention).toMatchObject({
      tool: "Edit",
      command: "src/auth/guard.ts",
      options: ["Yes", "No, and tell Claude what to do differently"],
      summary: "Claude wants to edit src/auth/guard.ts",
      detail: "src/auth/guard.ts",
    });
  });

  it("strips cursors and option numbers from every option row", () => {
    const screen = [
      "Allow this?",
      "❯ 1. Yes",
      "  2. No, and tell Claude what to do differently",
      "  3. Type something.",
      "────────────────────────────────",
      "enter to select · esc to cancel · arrow keys to navigate",
    ].join("\n");

    expect(extractAttention(screen)?.options).toEqual([
      "Yes",
      "No, and tell Claude what to do differently",
      "Type something.",
    ]);
  });

  it("returns null for a screen that is not blocked", () => {
    const screen = "● Done.\n────────────────────────────────\n❯ \n────────────────────────────────";
    expect(extractAttention(screen)).toBeNull();
  });

  it("returns null for a stale footer followed by later narration", () => {
    const screen = [
      "do you want to proceed?",
      "",
      "Wrote 1 line to report.md",
      "All done, see summary above.",
    ].join("\n");
    expect(extractAttention(screen)).toBeNull();
  });

  it("still returns a summary for a blocked prompt with no recognized tool", () => {
    const screen = "Some context\nwaiting for permission";
    expect(extractAttention(screen)).toMatchObject({
      tool: undefined,
      command: undefined,
      options: [],
      summary: "Claude needs your input",
      detail: "waiting for permission",
    });
  });
});
