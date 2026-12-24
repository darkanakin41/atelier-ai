import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { drawPrompt, launchAnotherWorkspace, launchWorkspaceWithSession, switchToOtherWorkspace } from "./flows";

const line = (content: string, oldLineno: number | null, newLineno: number | null) => ({
  origin: oldLineno ? "-" : "+", content, oldLineno, newLineno,
});
const DIFF = { untrackedError: null, files: [
  { path: "src/billing/invoices.rs", status: "M", staged: true, hunks: [{ header: "@@ -1 +1 @@", lines: [line("old", 1, null), line("new", null, 1)] }] },
  { path: "src/billing/webhooks.rs", status: "M", staged: false, hunks: [{ header: "@@ -1 +1 @@", lines: [line("old", 1, null), line("new", null, 1)] }] },
] };

test("a review over the panes leaves the terminal its size and output, and Escape never reaches it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => ({ sizes: { ...window.__mockPty.sizes }, writes: [...window.__mockPty.writes] }));

  await page.keyboard.press("Control+Shift+D");
  const back = page.getByRole("button", { name: "Back to panes" });
  await expect(back).toBeVisible();
  const panel = await page.getByRole("complementary", { name: "Workspace tools" }).boundingBox();
  expect(panel!.width).toBeGreaterThan(1300);

  await page.evaluate(() => window.__mockPty.emit("printed while covered\r\n".repeat(200)));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__mockPty.sizes)).toEqual(before.sizes);

  await page.keyboard.press("Escape");
  await expect(back).not.toBeVisible();
  await page.keyboard.press("Escape");
  const slider = page.locator(".xterm-scrollable-element .scrollbar.vertical .slider");
  await expect.poll(() => slider.evaluate((el) => parseFloat((el as HTMLElement).style.top) || 0)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ sizes: window.__mockPty.sizes, writes: window.__mockPty.writes }));
  expect(after).toEqual(before);
});

const backToPanes = (page: Page) => page.getByRole("button", { name: "Back to panes" });

test("a review covers a fullscreen pane too", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review-fullscreen" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.keyboard.press("Control+Shift+S");
  await expect(page.locator(".xterm")).toHaveCount(2);
  await page.keyboard.press("Control+Shift+M");
  await expect(page.locator(".xterm").first()).not.toBeVisible();

  await page.evaluate(() => {
    const seen = ((window as unknown as { halfCovered: number[] }).halfCovered = []) as number[];
    new MutationObserver(() => {
      const review = [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Back to panes"));
      const paneArea = document.querySelector('[data-testid="pane-tree-container"]')!.closest("section")!;
      if (review && !paneArea.inert) seen.push(performance.now());
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.keyboard.press("Control+Shift+D");
  await expect(backToPanes(page)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { halfCovered: number[] }).halfCovered)).toEqual([]);
  const onTop = await page.evaluate(() => {
    // What is inert is painted but never found at a point.
    document.querySelectorAll<HTMLElement>("[inert]").forEach((el) => (el.inert = false));
    return [300, 720, 1200].map((x) => !!document.elementFromPoint(x, 500)?.closest('[aria-label="Workspace tools"]'));
  });
  expect(onTop).toEqual([true, true, true]);
});

test("leaving a review with its shortcut, or for a session, gives the terminal the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review-focus" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  const writesTo = (id: string) => page.evaluate((i) => (window.__mockPty.writesTo[i] ?? []).join(""), id);
  const jumpFromNotifications = async () => {
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Needs you/ }).last().click();
  };
  const [first] = await page.evaluate(() => window.__mockPty.startedIds);

  await page.keyboard.press("Control+Shift+D");
  await expect(backToPanes(page)).toBeVisible();
  await page.keyboard.press("Control+Shift+D");
  await expect(backToPanes(page)).not.toBeVisible();
  await page.keyboard.type("shortcut");
  await expect.poll(() => writesTo(first)).toContain("shortcut");

  await launchAnotherWorkspace(page);
  await page.waitForFunction(() => window.__mockPty.startedIds.length === 2);
  const second = await page.evaluate(() => window.__mockPty.startedIds[1]);
  await page.evaluate((text) => window.__mockPty.emit(text), drawPrompt(["ls"]));
  await switchToOtherWorkspace(page);
  await page.keyboard.press("Control+Shift+D");
  await expect(backToPanes(page)).toBeVisible();
  await jumpFromNotifications();
  await expect(backToPanes(page)).not.toBeVisible();
  await page.keyboard.type("jump");
  await expect.poll(() => writesTo(second)).toContain("jump");

  await page.keyboard.press("Control+Shift+D");
  await expect(backToPanes(page)).toBeVisible();
  await jumpFromNotifications();
  await expect(backToPanes(page)).not.toBeVisible();
  await page.keyboard.type("again");
  await expect.poll(() => writesTo(second)).toContain("again");
});

test("a review gives the panes back their exact width at another UI scale", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review-scale" });
  await page.goto("/");
  await page.addStyleTag({ content: "html { font-size: 24px !important }" });
  await launchWorkspaceWithSession(page);
  await page.getByRole("button", { name: "Show panel" }).click();
  await expect(page.getByRole("separator", { name: "Resize workspace panel" })).toBeVisible();
  const paneArea = () => page.locator("section", { has: page.getByTestId("pane-tree-container") }).evaluate((el) => el.getBoundingClientRect().width);
  const before = await paneArea();
  await page.getByRole("tab", { name: "Diff" }).click();
  await expect(backToPanes(page)).toBeVisible();
  expect(await paneArea()).toBe(before);
});

test("a review opened over the panes goes on when the window grows", async ({ page }) => {
  await page.setViewportSize({ width: 850, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review-grow", replies: { read_git_diff: DIFF } });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.getByRole("button", { name: "Show panel" }).click();
  await page.getByRole("tab", { name: "Diff" }).click();
  await expect(backToPanes(page)).toBeVisible();
  await page.getByRole("button", { name: "Comment on line 1" }).click();
  await page.getByRole("textbox", { name: "Comment on line 1" }).fill("half a thought");
  for (const width of [1400, 1700]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    await expect(page.getByRole("textbox", { name: "Comment on line 1" })).toHaveValue("half a thought");
  }
  await expect(page.getByRole("button", { name: "Exit review" })).toBeVisible();
});

test("the file list names each file and its directory, and shows its stage buttons whole when it is narrowest", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review-narrow", replies: { read_git_diff: DIFF } });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.keyboard.press("Control+Shift+D");
  const list = page.getByTestId("diff-file-list");
  await expect(list).toBeVisible();
  await expect(list.getByRole("button", { name: "modified invoices.rs src/billing +1 -1" })).toBeVisible();
  await page.getByRole("separator", { name: "Resize file list" }).focus();
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowLeft");
  const right = await list.evaluate((el) => el.getBoundingClientRect().right);
  for (const name of ["Stage all", "Unstage all"]) {
    const hit = await list.getByRole("button", { name, exact: true }).evaluate((el) => {
      const { left, right, top, height } = el.getBoundingClientRect();
      return { right, whole: [left + 2, right - 2].every((x) => el.contains(document.elementFromPoint(x, top + height / 2))) };
    });
    expect(hit.whole).toBe(true);
    expect(hit.right).toBeLessThanOrEqual(right);
  }
});
