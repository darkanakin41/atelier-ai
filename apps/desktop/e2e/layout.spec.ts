import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchAnotherWorkspace, launchWorkspaceWithSession } from "./flows";

const LONG_TITLE = "Refactor billing webhooks and make every handler idempotent";

async function openWorkspace(page: Page) {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/layout" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
}

function paneHeaders(page: Page) {
  return page.locator("[data-pane-focus-wrapper]").evaluateAll((panes) =>
    panes.map((pane) => {
      const header = pane.querySelector('[aria-label="Drag to reorder pane"]')!.parentElement!;
      const title = header.querySelector(".truncate")!;
      const buttons = [...header.querySelectorAll("button[aria-label]")].map((b) => b.getBoundingClientRect());
      return {
        overflows: header.scrollWidth > header.clientWidth,
        titleHeight: title.getBoundingClientRect().height,
        smallestButton: Math.min(...buttons.flatMap((b) => [b.width, b.height])),
      };
    }),
  );
}

test("a pane header keeps its long title on one line and its buttons at 24px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWorkspace(page);
  await page.getByRole("button", { name: "Split right" }).click();
  await page.getByRole("button", { name: "Split right" }).last().click();
  const panes = page.locator("[data-pane-focus-wrapper]");
  await expect(panes).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await panes.nth(i).getByRole("button", { name: /^#0/ }).dblclick();
    await panes.nth(i).getByLabel("Session name").fill(LONG_TITLE);
    await panes.nth(i).getByLabel("Session name").press("Enter");
  }

  for (const width of [900, 1100, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(async () => (await paneHeaders(page)).every((h) => !h.overflows && h.titleHeight < 20 && h.smallestButton >= 24), `at ${width}px`)
      .toBe(true);
  }
});

test("a narrow pane splits from its menu, which then gives the focus back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWorkspace(page);
  await page.getByRole("button", { name: "Split right" }).click();
  await page.getByRole("button", { name: "Split right" }).last().click();
  await page.setViewportSize({ width: 900, height: 800 });
  const panes = page.locator("[data-pane-focus-wrapper]");
  await expect(panes).toHaveCount(3);
  await expect(panes.last().getByRole("button", { name: "Split right" })).toHaveCount(0);

  await panes.last().getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Split down" }).click();
  await expect(panes).toHaveCount(4);
  await expect(page.getByRole("group", { name: /^Pane #03/ }).getByRole("button", { name: "More actions" })).toBeFocused();
});

test("a split from the keyboard that narrows the header moves the focus to its menu", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openWorkspace(page);
  await page.getByRole("button", { name: "Split right" }).click();
  const second = page.getByRole("group", { name: /^Pane #02/ });
  await second.getByRole("button", { name: "Split right" }).press("Enter");
  await expect(page.locator("[data-pane-focus-wrapper]")).toHaveCount(3);
  await expect(second.getByRole("button", { name: "Split right" })).toHaveCount(0);
  await expect(second.getByRole("button", { name: "More actions" })).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("every page title starts at the same left edge", async ({ page }) => {
  await openWorkspace(page);
  await launchAnotherWorkspace(page);
  const openFromMenu = (name: string) => async () => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  // Home's title is its status line, such as "1 needs you, 1 working".
  const homeTitle = /^\d+ (needs? you|working|done|idle)(, |$)/;
  const pages: [title: string | RegExp, open: () => Promise<void>][] = [
    [homeTitle, () => page.getByRole("button", { name: "Home", exact: true }).click()],
    ["Settings", () => page.getByRole("button", { name: "Settings", exact: true }).click()],
    ["Machines", openFromMenu("Machines")],
    ["Compare workspaces", openFromMenu("Compare workspaces")],
  ];
  const edges: Record<number, number[]> = { 900: [], 1440: [], 2560: [] };
  for (const [title, open] of pages) {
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
