import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchAnotherWorkspace, launchWorkspaceWithSession } from "./flows";

async function openWorkspace(page: Page) {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/layout" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
}

test("every page title starts at the same left edge", async ({ page }) => {
  await openWorkspace(page);
  await launchAnotherWorkspace(page);
  const openFromMenu = (name: string) => async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  const pages: Record<string, () => Promise<void>> = {
    Home: () => page.getByRole("button", { name: "Home", exact: true }).click(),
    Settings: () => page.getByRole("button", { name: "Settings", exact: true }).click(),
    Machines: openFromMenu("Machines"),
    "Compare workspaces": openFromMenu("Compare workspaces"),
  };
  const edges: Record<number, number[]> = { 900: [], 1440: [], 2560: [] };
  for (const [title, open] of Object.entries(pages)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open();
    const heading = page.getByRole("main").getByRole("heading", { level: 1, name: title, exact: true });
    await expect(heading).toBeVisible();
    for (const width of [900, 1440, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      edges[width].push((await heading.boundingBox())!.x);
    }
  }
  for (const [width, lefts] of Object.entries(edges)) expect(new Set(lefts).size, `at ${width}px: ${lefts}`).toBe(1);
});
