import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { drawPrompt, launchWorkspaceWithSession } from "./flows";

const FOLDER = "C:/atelier-e2e/snippets";
const REPO = { isRepo: true, branch: "fix-checkout", dirtyCount: 0, worktrees: [], repoPrefix: "" };

const writes = (page: Page) => page.evaluate(() => window.__mockPty.writes.filter((text) => !text.startsWith("\x1b[I") && !text.startsWith("\x1b[O")));
const terminal = (page: Page) => page.locator(".xterm-helper-textarea");
const palette = (page: Page) => page.getByRole("dialog", { name: "Command Palette" });

async function openSnippets(page: Page) {
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(";");
}

async function createSnippet(page: Page, name: string, text: string) {
  await openSnippets(page);
  await page.getByRole("option", { name: "New snippet…" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Text").fill(text);
  await page.getByLabel("Name").press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(terminal(page)).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await installTauriMock(page, { folderPath: FOLDER, replies: { read_git_repo_info: REPO } });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await terminal(page).focus();
  await page.evaluate(() => { window.__mockPty.writes.length = 0; });
});

test("a snippet without a question goes to the agent as one line, not sent", async ({ page }) => {
  await createSnippet(page, "Review", "Review {{branch}}.\nChange nothing.");
  await openSnippets(page);
  await page.keyboard.press("Escape");
  await expect(terminal(page)).toBeFocused();

  await openSnippets(page);
  await expect(page.getByText("to #01")).toBeVisible();
  // Held down: the repeats must not submit the text.
  await page.keyboard.down("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(terminal(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await writes(page)).toEqual(["\x1b[200~Review fix-checkout. Change nothing.\x1b[201~"]);
});

test("asks for a value, suggests the last one, and gives the focus back", async ({ page }) => {
  await createSnippet(page, "Ticket", "Check {{ticket}}");
  await openSnippets(page);
  await page.keyboard.down("Enter");
  const field = page.getByLabel("ticket", { exact: true });
  await expect(field).toBeFocused();
  await page.keyboard.up("Enter");
  await page.keyboard.type("SHOP-412");
  await expect(page.getByRole("group", { name: "Text to insert" })).toHaveText("Check SHOP-412");
  await page.keyboard.press("Enter");
  await expect(terminal(page)).toBeFocused();
  expect(await writes(page)).toEqual(["\x1b[200~Check SHOP-412\x1b[201~"]);

  await openSnippets(page);
  await page.keyboard.down("Enter");
  await expect(field).toHaveValue("SHOP-412");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(terminal(page)).toBeFocused();
  expect(await writes(page)).toHaveLength(1);
});

test("an agent that needs the user gets nothing", async ({ page }) => {
  await createSnippet(page, "Plain", "Do it");
  await page.evaluate((prompt) => window.__mockPty.emit(prompt), drawPrompt(["ls"]));
  await openSnippets(page);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("This agent needs you. Answer it, then send again.");
  await expect(page.getByRole("button", { name: "Insert" })).toBeFocused();
  expect(await writes(page)).toEqual([]);
});

test("keeps every key typed ahead of the dialog, and an immediate Escape", async ({ page }) => {
  await createSnippet(page, "Ticket", "Check {{ticket}} on {{branch}}");
  await openSnippets(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("SHOP-412");
  await expect(page.getByRole("group", { name: "Text to insert" })).toHaveText("Check SHOP-412 on fix-checkout");
  await page.keyboard.press("Escape");
  await expect(terminal(page)).toBeFocused();

  await openSnippets(page);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(terminal(page)).toBeFocused();
  expect(await writes(page)).toEqual([]);
});
