import { describe, it, expect } from "vitest";
import leaks from "../../../../packages/shared/src/fixtures/connectorLeaks.json";
import masking from "../../../../packages/shared/src/fixtures/connectorMasking.json";
import { HEADER_NAME_PATTERN, maskArgs, maskCommand, maskUrl, merged } from "./connectorMasking";

type Sample<T> = { in: T; out: T; found?: string[]; written?: string[] };

describe("HEADER_NAME_PATTERN", () => {
  it("takes letters, digits and dashes only", () => {
    const cases: [string, boolean][] = [["", false], ["X_Key", false], ["X-Key ", false], ["Clé", false], ["X-Api-Key2", true]];
    for (const [name, valid] of cases) expect(HEADER_NAME_PATTERN.test(name), JSON.stringify(name)).toBe(valid);
  });
});

describe("masking", () => {
  it("agrees with the samples the Rust side checks, found values included", () => {
    for (const row of masking.args as Sample<string[]>[]) {
      const found: string[] = [];
      expect(maskArgs(row.in, found), row.in.join(" ")).toEqual(row.out);
      if (row.found) expect(found, row.in.join(" ")).toEqual(row.found);
    }
    for (const row of masking.urls as Sample<string>[]) {
      const found: string[] = [];
      expect(maskUrl(row.in, found), row.in).toBe(row.out);
      if (row.found) expect(found, row.in).toEqual(row.found);
    }
    for (const row of masking.commands as Sample<string>[]) {
      const found: string[] = [];
      const written: string[] = [];
      expect(maskCommand(row.in, found, written), row.in).toBe(row.out);
      if (row.found) {
        expect(found, row.in).toEqual(row.found);
        expect(written, row.in).toEqual(row.written ?? []);
      }
    }
  });

  it("gives an empty range that touches another one mask", () => {
    expect(merged([[4, 4], [1, 4]])).toEqual([[1, 4]]);
    expect(merged([[4, 6], [4, 4]])).toEqual([[4, 6]]);
    expect(merged([[4, 4], [4, 4]])).toEqual([[4, 4]]);
    expect(merged([[1, 2], [3, 3]])).toEqual([[1, 2], [3, 3]]);
    expect(merged([[1, 3], [3, 5]])).toEqual([[1, 3], [3, 5]]);
  });

  // Bounds well above the expected run time: a quadratic scan takes minutes.
  it("masks a long command with many credentials in linear time", () => {
    const command = `node https://h/?${"a=1&".repeat(30_000)}`;
    const started = performance.now();
    const masked = maskCommand(command);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(masked.split("••••").length - 1).toBe(30_000);
  });

  it("finds URLs inside a long argument in linear time", () => {
    const cases: [string, number][] = [
      [`x${"a:".repeat(60_000)}`, 0],
      [`x${",https://u:p@h".repeat(10_000)}`, 10_000],
      [`x${"=a:b:c".repeat(20_000)}`, 0],
      [`x${" https://u:p@h?a=1".repeat(10_000)}`, 20_000],
    ];
    for (const [text, masks] of cases) {
      const started = performance.now();
      const [masked] = maskArgs([text]);
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(masked.split("••••").length - 1).toBe(masks);
    }
  });
});

describe("the leak corpus the Rust side checks", () => {
  it("masks and finds the credential of every known leak spelling", () => {
    for (const row of leaks as { command?: string; args?: string[]; url?: string; secret: string }[]) {
      const found: string[] = [];
      const written: string[] = [];
      const shown = [
        maskCommand(row.command ?? "", found, written),
        ...maskArgs(row.args ?? [], found),
        maskUrl(row.url ?? "", found),
      ].join(" ");
      expect(shown, JSON.stringify(row)).not.toContain(row.secret);
      expect(
        [...found, ...written].some((value) => value.includes(row.secret)),
        JSON.stringify(row),
      ).toBe(true);
    }
  });
});
