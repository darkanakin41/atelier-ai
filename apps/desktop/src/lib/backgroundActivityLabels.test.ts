import { describe, it, expect } from "vitest";
import { backgroundSourceLabel, backgroundActivitySummary } from "./backgroundActivityLabels";
import type { BackgroundSource } from "@/lib/sessionStatus";

const CASES: [BackgroundSource, string][] = [
  ["subagent", "Subagent running"],
  ["shell", "Background shell"],
  ["workflow", "Workflow running"],
  ["monitor", "Monitoring"],
  ["watch", "Watching artifact"],
];

describe("backgroundSourceLabel", () => {
  it.each(CASES)("labels %s as %s", (source, label) => {
    expect(backgroundSourceLabel(source)).toBe(label);
  });
});

describe("backgroundActivitySummary", () => {
  it("joins multiple sources into one comma-separated string", () => {
    expect(backgroundActivitySummary(["watch", "monitor"])).toBe("Monitoring, Watching artifact");
  });

  it("returns a single label unjoined for one source", () => {
    expect(backgroundActivitySummary(["subagent"])).toBe("Subagent running");
  });

  it("returns an empty string for no sources", () => {
    expect(backgroundActivitySummary([])).toBe("");
  });

  it("orders sources by a fixed order, not input order", () => {
    expect(backgroundActivitySummary(["watch", "shell", "subagent"])).toBe(
      "Subagent running, Background shell, Watching artifact",
    );
  });
});
