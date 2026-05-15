import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GitDiffViewer } from "./GitDiffViewer";

const SIMPLE_DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index abc..def 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -1,3 +1,3 @@ function foo
 line1
-line2
+line3
`;

const TWO_FILE_DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index abc..def 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -1,2 +1,2 @@
 ctx
-old
+new
diff --git a/src/bar.ts b/src/bar.ts
new file mode 100644
index 000..aaa 100644
--- /dev/null
+++ b/src/bar.ts
@@ -0,0 +1 @@
+added line
`;

const BINARY_DIFF = `diff --git a/img/logo.png b/img/logo.png
index abc..def 100644
Binary files a/img/logo.png and b/img/logo.png differ
`;

const baseProps = {
  status: "idle" as const,
  diff: null,
  error: null,
  onRefresh: vi.fn(),
};

describe("GitDiffViewer", () => {
  it("renders header label 'git diff HEAD' when status is idle", () => {
    render(<GitDiffViewer {...baseProps} status="idle" />);
    expect(screen.getByText("git diff HEAD")).toBeInTheDocument();
  });

  it("renders no visible content body when status is idle", () => {
    render(<GitDiffViewer {...baseProps} status="idle" />);
    expect(screen.queryByText("LOADING…")).not.toBeInTheDocument();
    expect(screen.queryByText("No changes.")).not.toBeInTheDocument();
  });

  it("shows 'LOADING…' when status is loading", () => {
    render(<GitDiffViewer {...baseProps} status="loading" />);
    expect(screen.getByText("LOADING…")).toBeInTheDocument();
  });

  it("disables the refresh button when status is loading", () => {
    render(<GitDiffViewer {...baseProps} status="loading" />);
    expect(screen.getByRole("button", { name: "Refresh diff" })).toBeDisabled();
  });

  it("enables the refresh button when status is idle", () => {
    render(<GitDiffViewer {...baseProps} status="idle" />);
    expect(screen.getByRole("button", { name: "Refresh diff" })).not.toBeDisabled();
  });

  it("shows the error message when status is error", () => {
    render(<GitDiffViewer {...baseProps} status="error" error="git: not a repo" />);
    expect(screen.getByText("git: not a repo")).toBeInTheDocument();
  });

  it("shows 'No changes.' when status is done but diff is empty", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff="" />);
    expect(screen.getByText("No changes.")).toBeInTheDocument();
  });

  it("shows 'No changes.' when status is done but diff is null", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={null} />);
    expect(screen.getByText("No changes.")).toBeInTheDocument();
  });

  it("shows singular '1 file changed' when one file is present", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    expect(screen.getByText("1 file changed")).toBeInTheDocument();
  });

  it("shows plural '2 files changed' when two files are present", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={TWO_FILE_DIFF} />);
    expect(screen.getByText("2 files changed")).toBeInTheDocument();
  });

  it("renders file row with filename and status label", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    expect(screen.getByText("foo.ts")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("does not show hunk lines before a file row is clicked", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    expect(screen.queryByText("line3")).not.toBeInTheDocument();
  });

  it("expands file row and shows hunk lines when clicked", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    fireEvent.click(screen.getByText("foo.ts"));
    expect(screen.getByText("line3")).toBeInTheDocument();
    expect(screen.getByText("line2")).toBeInTheDocument();
    expect(screen.getByText("line1")).toBeInTheDocument();
  });

  it("collapses file row when clicked a second time", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    const row = screen.getByText("foo.ts");
    fireEvent.click(row);
    expect(screen.getByText("line3")).toBeInTheDocument();
    fireEvent.click(row);
    expect(screen.queryByText("line3")).not.toBeInTheDocument();
  });

  it("shows 'Binary file' label when expanded file is binary", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={BINARY_DIFF} />);
    fireEvent.click(screen.getByText("logo.png"));
    expect(screen.getByText("Binary file")).toBeInTheDocument();
  });

  it("shows addition and deletion counts on the file row", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={SIMPLE_DIFF} />);
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("-1")).toBeInTheDocument();
  });

  it("shows 'A' status label for added files", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={TWO_FILE_DIFF} />);
    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("calls onRefresh when the refresh button is clicked", () => {
    const onRefresh = vi.fn();
    render(<GitDiffViewer {...baseProps} status="done" diff={null} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh diff" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not call onRefresh when the button is clicked while loading", () => {
    const onRefresh = vi.fn();
    render(<GitDiffViewer {...baseProps} status="loading" onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh diff" }));
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("expands multiple files independently", () => {
    render(<GitDiffViewer {...baseProps} status="done" diff={TWO_FILE_DIFF} />);
    fireEvent.click(screen.getByText("foo.ts"));
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.queryByText("added line")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("bar.ts"));
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("added line")).toBeInTheDocument();
  });
});
