import { describe, it, expect } from "vitest";
import { parseDiff } from "./diff";

const MODIFIED_DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index abc1234..def5678 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -1,3 +1,4 @@ function example
 context line
+added line
 context line
-removed line`;

const ADDED_DIFF = `diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+line one
+line two`;

const DELETED_DIFF = `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
--- a/src/old.ts
+++ /dev/null
@@ -1,1 +0,0 @@
-gone`;

const RENAMED_DIFF = `diff --git a/src/before.ts b/src/after.ts
rename from src/before.ts
rename to src/after.ts`;

const BINARY_DIFF = `diff --git a/image.png b/image.png
index abc..def 100644
Binary files a/image.png and b/image.png differ`;

const MULTI_FILE_DIFF = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1 +1 @@
-old
+new
diff --git a/b.ts b/b.ts
new file mode 100644
+++ b/b.ts
@@ -0,0 +1 @@
+hello`;

describe("parseDiff", () => {
  it("returns empty array for empty string", () => {
    expect(parseDiff("")).toEqual([]);
  });

  it("returns empty array when no diff --git header", () => {
    expect(parseDiff("some random text\nanother line")).toEqual([]);
  });

  describe("modified file", () => {
    it("extracts path from b/ side", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      expect(file.path).toBe("src/foo.ts");
    });

    it("defaults fileStatus to modified", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      expect(file.fileStatus).toBe("modified");
    });

    it("counts additions and deletions correctly", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      expect(file.additions).toBe(1);
      expect(file.deletions).toBe(1);
    });

    it("captures hunk header", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      expect(file.hunks[0].header).toContain("@@ -1,3 +1,4 @@");
    });

    it("classifies lines correctly", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      const kinds = file.hunks[0].lines.map((l) => l.kind);
      expect(kinds).toEqual(["context", "added", "context", "removed"]);
    });

    it("strips leading +/-/space from line content", () => {
      const [file] = parseDiff(MODIFIED_DIFF);
      const lines = file.hunks[0].lines;
      expect(lines.find((l) => l.kind === "added")?.content).toBe("added line");
      expect(lines.find((l) => l.kind === "removed")?.content).toBe("removed line");
    });
  });

  it("detects added file status", () => {
    const [file] = parseDiff(ADDED_DIFF);
    expect(file.fileStatus).toBe("added");
    expect(file.additions).toBe(2);
    expect(file.deletions).toBe(0);
  });

  it("detects deleted file status", () => {
    const [file] = parseDiff(DELETED_DIFF);
    expect(file.fileStatus).toBe("deleted");
    expect(file.deletions).toBe(1);
  });

  it("detects renamed file status", () => {
    const [file] = parseDiff(RENAMED_DIFF);
    expect(file.fileStatus).toBe("renamed");
    expect(file.path).toBe("src/after.ts");
  });

  it("detects binary files", () => {
    const [file] = parseDiff(BINARY_DIFF);
    expect(file.binary).toBe(true);
  });

  it("parses multiple files", () => {
    const files = parseDiff(MULTI_FILE_DIFF);
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("a.ts");
    expect(files[1].path).toBe("b.ts");
    expect(files[1].fileStatus).toBe("added");
  });
});
