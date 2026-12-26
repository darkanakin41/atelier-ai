import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { FileDiff } from "@/lib/gitDiff";
import { folderPair } from "@/lib/sharedChanges";
import { SharedFileDialog } from "./SharedFileDialog";

const { mockReadGitDiff } = vi.hoisted(() => ({ mockReadGitDiff: vi.fn() }));
vi.mock("@/lib/gitDiff", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gitDiff")>()),
  readGitDiff: mockReadGitDiff,
}));
vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const diffOf = (content: string): FileDiff[] => [
  { path: "a.ts", status: "M", staged: false, hunks: [{ header: "@@ -1 +1 @@", lines: [{ origin: "+", content, oldLineno: null, newLineno: 1 }] }] },
];
const show = () =>
  render(
    <SharedFileDialog
      shared={{
        pair: folderPair("/a", "/b"),
        base: "a".repeat(40),
        file: { leftPath: "a.ts", rightPath: "a.ts", overlaps: true },
        path: "a.ts",
        folder: "/a",
        otherName: "Migrate search",
        otherPath: "a.ts",
        otherFolder: "/b",
        otherBranch: null,
      }}
      onClose={vi.fn()}
      onRestoreFocus={vi.fn()}
    />,
  );

beforeEach(() => void mockReadGitDiff.mockReset());

it.each([["/a", "/b"], ["/b", "/a"]])("reads only the side %s again on retry", async (failing, other) => {
  let isBroken = true;
  mockReadGitDiff.mockImplementation((folder: string) =>
    folder === failing && isBroken ? Promise.reject(new Error("offline")) : Promise.resolve(diffOf(`side_${folder.slice(1)}`)),
  );
  show();
  expect(await screen.findByText(/Couldn't load diff — offline/)).toBeInTheDocument();
  expect(await screen.findByText(`side_${other.slice(1)}`)).toBeInTheDocument();
  isBroken = false;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(`side_${failing.slice(1)}`)).toBeInTheDocument();
  expect(mockReadGitDiff.mock.calls.map(([folder]) => folder)).toEqual(["/a", "/b", failing]);
});

it("reports untracked files that could not be read, instead of claiming that the file is not there", async () => {
  mockReadGitDiff.mockImplementation((folder: string) =>
    Promise.resolve(folder === "/a" ? diffOf("own") : Object.assign([], { untrackedError: "denied" })),
  );
  show();
  const dialog = screen.getByRole("dialog");
  expect(await within(dialog).findByText("Couldn't load untracked files — denied")).toBeInTheDocument();
  expect(dialog).not.toHaveAccessibleDescription(/outside its workspace folder/);
  expect(within(dialog).queryByText(/has no change to this file/)).not.toBeInTheDocument();
});
