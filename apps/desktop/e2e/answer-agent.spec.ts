import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

const COMMAND = ["cd /srv/app &&", "  rm -rf data &&", "  ./migrate --env=prod"];

async function drawPrompt(page: Page, command: string[]) {
  const rows = [
    "─".repeat(40), " Bash command", "", ...command.map((row) => `   ${row}`), "",
    " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No", "", " Esc to cancel · Tab to amend",
  ];
  await page.evaluate((text) => window.__mockPty.emit(text), `\x1b[2J\x1b[H${rows.join("\r\n")}`);
}

const answers = (page: Page) =>
  page.evaluate(() => window.__mockPty.writes.filter((data) => /^\d\r$/.test(data)));

async function openBlockedPane(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/answer-agent" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  await drawPrompt(page, COMMAND);
  await expect(page.getByRole("region", { name: "Permission required" })).toBeVisible();
}

test("the queue shows the whole command and answers with the agent's own options", async ({ page }) => {
  await openBlockedPane(page, { width: 1400, height: 900 });
  await expect(page.getByRole("region", { name: "Permission required" })).toContainText("./migrate --env=prod");
  await page.keyboard.press("Control+Shift+A");

  const detail = page.getByRole("region", { name: "Selected session" });
  await expect(detail.locator("pre")).toHaveText(COMMAND.join("\n"));
  await expect(page.getByRole("button", { name: /^No 3/ })).toBeVisible();

  await page.keyboard.press("a");
  await expect(page.getByRole("group", { name: "Confirm approval" })).toBeVisible();
  await drawPrompt(page, ["rm -rf /"]);
  await page.keyboard.press("a");
  await expect(detail.locator("pre")).toHaveText("rm -rf /");
  expect(await answers(page)).toEqual([]);

  // D does nothing for 500 ms after one prompt replaces another.
  await page.waitForTimeout(600);
  await page.keyboard.press("d");
  await expect.poll(() => answers(page)).toEqual(["3\r"]);
});

test("a narrow window opens the detail before it can approve", async ({ page }) => {
  await openBlockedPane(page, { width: 1000, height: 800 });
  await page.keyboard.press("Control+Shift+A");
  const command = page.getByRole("region", { name: "Selected session" }).locator("pre");
  await expect(page.getByTestId("attention-queue")).toBeVisible();
  await expect(command).not.toBeVisible();

  await page.keyboard.press("a");
  await expect(command).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("group", { name: "Confirm approval" })).not.toBeVisible();
  expect(await answers(page)).toEqual([]);

  await page.keyboard.press("a");
  await page.keyboard.press("a");
  await expect.poll(() => answers(page)).toEqual(["1\r"]);
});

test("a prompt taller than the pane offers no answer", async ({ page }) => {
  await openBlockedPane(page, { width: 1400, height: 900 });
  await drawPrompt(page, Array.from({ length: 80 }, (_, i) => `echo ${i}`));
  const card = page.getByRole("region", { name: "Permission required" });
  await expect(card).toContainText("did not read all of this prompt");
  await expect(card.getByRole("group", { name: "Permission choices" })).not.toBeVisible();
});
