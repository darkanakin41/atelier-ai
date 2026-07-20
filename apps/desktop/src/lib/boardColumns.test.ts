import { describe, it, expect } from "vitest";
import { columnForStatus, statusPillStyle, BOARD_COLUMNS } from "./boardColumns";

describe("columnForStatus", () => {
  it.each([
    ["blocked", "blocked"],
    ["On Hold", "blocked"],
    ["stalled", "blocked"],
    ["In Review", "review"],
    ["QA", "review"],
    ["Testing", "review"],
    ["Done", "done"],
    ["closed", "done"],
    ["merged", "done"],
    ["Resolved", "done"],
    ["Complete", "done"],
    ["In Progress", "progress"],
    ["doing", "progress"],
    ["WIP", "progress"],
    ["Started", "progress"],
    ["opened", "open"],
    ["To Do", "open"],
    ["Backlog", "open"],
    ["some-custom-workflow-state", "open"],
  ])("buckets %s as %s", (status, expected) => {
    expect(columnForStatus(status)).toBe(expected);
  });

  it("is case-insensitive", () => {
    expect(columnForStatus("BLOCKED")).toBe("blocked");
    expect(columnForStatus("DoNe")).toBe("done");
  });
});

describe("statusPillStyle", () => {
  it("returns the color/glow of the column the status buckets into", () => {
    const blocked = BOARD_COLUMNS.find((c) => c.key === "blocked")!;
    expect(statusPillStyle("On Hold")).toEqual({ backgroundColor: blocked.glow, color: blocked.color });
  });

  it("gives the same status the same style regardless of exact text used by different providers", () => {
    expect(statusPillStyle("closed")).toEqual(statusPillStyle("Merged"));
    expect(statusPillStyle("closed")).toEqual(statusPillStyle("Resolved"));
  });
});
