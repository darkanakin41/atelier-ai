import { describe, it, expect } from "vitest";
import { PREFIX_MODES, PREFIX_HINTS } from "./commandPalettePrefixModes";

describe("commandPalettePrefixModes", () => {
  it("maps each prefix character to its mode", () => {
    expect(PREFIX_MODES).toEqual({
      ">": "actions",
      "#": "projects",
      "/": "files",
      "!": "scripts",
      ";": "snippets",
    });
  });

  it("derives one hint per prefix, in PREFIX_MODES order", () => {
    expect(PREFIX_HINTS).toEqual([
      { prefix: ">", mode: "actions", label: "Actions" },
      { prefix: "#", mode: "projects", label: "Projects" },
      { prefix: "/", mode: "files", label: "Files" },
      { prefix: "!", mode: "scripts", label: "Scripts" },
      { prefix: ";", mode: "snippets", label: "Snippets" },
    ]);
  });
});
