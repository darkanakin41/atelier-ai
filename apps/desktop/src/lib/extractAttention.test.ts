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
      command: "ls -la\nList files in the current directory",
      options: ["Yes", "Yes, and don't ask again for ls -la", "No"],
      summary: "Claude wants to run a Bash command",
      detail: "Do you want to proceed?",
      complete: true,
    });
  });

  it("parses an Edit permission prompt into the file path and summary", () => {
    const attention = extractAttention(EDIT_PROMPT);

    expect(attention).toMatchObject({
      tool: "Edit",
      command: "src/auth/guard.ts",
      options: ["Yes", "No, and tell Claude what to do differently"],
      summary: "Claude wants to edit src/auth/guard.ts",
      detail: "Do you want to make this edit to guard.ts?",
      complete: true,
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

  const RULE = "─".repeat(60);
  const ANSWERS = [" ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No", "", " Esc to cancel · Tab to amend"];
  function prompt(rows: string[], { above = ["● Earlier output", RULE], answers = ANSWERS } = {}) {
    return [...above, " Bash command", "", ...rows, "", " Do you want to proceed?", ...answers].join("\n");
  }

  describe("the whole command", () => {
    it("keeps every row up to the question, blank rows and indents included", () => {
      const attention = extractAttention(
        prompt(["   cd /srv/app &&", "     rm -rf build \\", "", "   && deploy --env=prod", "   Deploy the app"]),
      );
      expect(attention?.command).toBe(
        "cd /srv/app &&\n  rm -rf build \\\n\n&& deploy --env=prod\nDeploy the app",
      );
      expect(attention?.complete).toBe(true);
    });

    it.each([
      ["a tool heading", "Bash command"],
      ["a rule", RULE],
      ["a box corner", "╭────╮"],
      ["a question", "Do you want to proceed?"],
      ["an option", "1. Yes"],
      ["a footer", "Esc to cancel · Tab to amend"],
      ["a bullet", "● done"],
      ["a prompt cursor", "❯ ls"],
    ])("does not lose the start of a command that contains %s", (_name, row) => {
      const attention = extractAttention(prompt(["   rm -rf /srv", `   ${row}`, "   echo ok"]));
      expect(attention?.command).toBe(`rm -rf /srv\n${row}\necho ok`);
      expect(attention?.complete).toBe(true);
    });

    it("does not lose the start of a boxed command that draws its own box", () => {
      const screen = [
        "╭──────────────────────────╮",
        "│ Bash command             │",
        "│   rm -rf /srv            │",
        "│   ╭────╮                 │",
        "│   echo ok                │",
        "│ Do you want to proceed?  │",
        "│ ❯ 1. Yes                 │",
        "│   2. No                  │",
        "│ enter to select · esc to cancel · ↑/↓ to navigate │",
        "╰──────────────────────────╯",
      ].join("\n");
      expect(extractAttention(screen)).toMatchObject({ command: "rm -rf /srv\n╭────╮\necho ok", complete: true });
    });

    it("joins an option and a question that Claude folded", () => {
      const screen = prompt(["   ls"], {
        answers: [" ❯ 1. Yes", "   2. Yes, and don't ask again for ls", "      commands in /srv", "   3. No"],
      }).replace("Do you want to proceed?", "Do you want to run this in\n /srv/app?");
      expect(extractAttention(screen)).toMatchObject({
        detail: "Do you want to run this in /srv/app?",
        options: ["Yes", "Yes, and don't ask again for ls commands in /srv", "No"],
        complete: true,
      });
    });

    it("recognises the heading Claude uses for a new file", () => {
      const screen = prompt([" src/a.ts", "╌╌╌╌╌╌", "  1 const a = 1", "╌╌╌╌╌╌"]).replace("Bash command", "Create file");
      expect(extractAttention(screen)).toMatchObject({
        tool: "Write",
        summary: "Claude wants to write src/a.ts",
        complete: true,
      });
    });
  });

  describe("text next to the tool heading", () => {
    const withHeading = (heading: string, rows = ["   npm test"]) => prompt(rows).replace("Bash command", heading);

    it("shows it above the command", () => {
      expect(extractAttention(withHeading("Bash command (unsandboxed)"))).toMatchObject({
        tool: "Bash",
        command: "Bash command (unsandboxed)\nnpm test",
        complete: true,
      });
    });

    it("does not take it for the path of the file", () => {
      const attention = extractAttention(withHeading("Edit file (outside /srv/app)", ["   src/a.ts"]));
      expect(attention?.summary).toBe("Claude wants to edit src/a.ts");
    });

    it.each([
      ["a hidden character", withHeading("Bash command \u202e(note)")],
      ["text that was left out", withHeading("Bash command (note…")],
      ["no command below it", withHeading("Bash command (unsandboxed)", [])],
    ])("is incomplete with %s", (_name, screen) => {
      expect(extractAttention(screen)?.complete).toBe(false);
    });
  });

  it.each([
    "tab to amend · esc to cancel",
    "enter to confirm · esc to cancel",
    "Esc to cancel · Tab to amend · ctrl+e to explain",
  ])("reads a prompt that ends with the footer %j", (footer) => {
    const screen = prompt(["   ls"], { answers: [" ❯ 1. Yes", "   2. No", "", ` ${footer}`] });
    expect(extractAttention(screen)).toMatchObject({ options: ["Yes", "No"], complete: true });
  });

  it("reads a command with accented Latin letters", () => {
    const command = "git commit -m \"Créer l’accès où ça manque, façon naïve : e\u0301té, Übung, œuvre\"";
    expect(extractAttention(prompt([`   ${command}`]))).toMatchObject({ command, complete: true });
  });

  describe("an incomplete reading", () => {
    it.each([
      ["the top scrolled off screen", prompt(["   && rm -rf /srv"], { above: [] })],
      ["text at the left edge", prompt(["   ls", "rm -rf /srv"])],
      ["a heading it does not know", prompt(["   ls"]).replace("Bash command", "Some new tool")],
      ["nothing between heading and question", prompt([])],
      ["text that Claude left out", prompt(["   ls", "   … +12 lines (ctrl+o to expand)"])],
      ["a character that reorders text", prompt(["   ls \u202egpj.exe"])],
      ["a zero-width character", prompt(["   ls a\u200bb"])],
      ["a variation selector", prompt(["   ls a\ufe0fb"])],
      ["a filler that looks like a space", prompt(["   ls a\u3164b"])],
      ["a no-break space", prompt(["   ls a\u00a0b"])],
      ["a no-break space at the end of a row", prompt(["   ls a\u00a0"])],
      ["a line separator at the end of a row", prompt(["   ls a\u2028"])],
      ["a Cyrillic letter", prompt(["   ls \u0430.txt"])],
      ["a Greek letter", prompt(["   ls \u03bf.txt"])],
      ["a mathematical letter", prompt(["   ls \u{1d41a}.txt"])],
      ["a full-width letter", prompt(["   ls \uff41.txt"])],
      ["a full-width symbol", prompt(["   ls \uff0fsrv"])],
      ["a hidden character in an option", prompt(["   ls"], { answers: [" ❯ 1. Yes\u200b", "   2. No"] })],
      ["a footer with more text", prompt(["   ls"], { answers: [" ❯ 1. Yes", "   2. No", "", " Esc to cancel: more text"] })],
      [
        "a known footer with an unknown hint",
        prompt(["   ls"], { answers: [" ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend · more text"] }),
      ],
      [
        "a footer with more text right below the options",
        prompt(["   ls"], { answers: [" ❯ 1. Yes", "   2. No", " Esc to cancel: more text"] }),
      ],
      [
        "a composer below the prompt",
        prompt(["   ls"], {
          answers: [...ANSWERS, RULE, "❯ draft", RULE, "enter to select · esc to cancel · ↑/↓ to navigate"],
        }),
      ],
      ["an option missing from the list", prompt(["   ls"], { answers: [" ❯ 1. Yes", "   3. No"] })],
      ["options without numbers", prompt(["   ls"], { answers: [" ❯ Yes", "   No"] })],
      ["text after the options", prompt(["   ls"], { answers: [...ANSWERS, " Something else"] })],
    ])("reports %s", (_name, screen) => {
      expect(extractAttention(screen)?.complete).toBe(false);
    });

    it("ignores the same characters in the output above the prompt", () => {
      const above = ["● Read 3 files…", "  \u0430\u00a0\uff41\u200b", RULE];
      expect(extractAttention(prompt(["   ls"], { above }))?.complete).toBe(true);
    });

    it("reports a prompt that the terminal folded, but not folded output above it", () => {
      const screen = prompt(["   ls"]);
      const wrappedAt = (row: number) => screen.split("\n").map((_, i) => i === row);
      expect(extractAttention(screen, wrappedAt(0))?.complete).toBe(true);
      expect(extractAttention(screen, wrappedAt(1))?.complete).toBe(false);
      expect(extractAttention(screen, wrappedAt(4))?.complete).toBe(false);
    });
  });
});
