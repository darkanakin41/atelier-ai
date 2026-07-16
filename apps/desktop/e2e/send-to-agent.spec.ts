import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("sends a ticket to a new agent workbench", async ({ page }) => {
  await installTauriMock(page, {
    folderPath: "C:\\atelier-e2e\\ticket-workbench",
    connections: [
      {
        id: "9f7f7b9a-1111-4c11-8a11-000000000001",
        name: "GitLab — atelier-ai",
        provider: "gitlab",
        baseUrl: "https://gitlab.example.com",
      },
    ],
    tickets: [
      {
        id: "101",
        key: "ATL-101",
        title: "Fix flaky terminal resize",
        description: "Investigate and fix the flaky resize behavior.",
        labels: ["bug"],
      },
    ],
  });
  await page.goto("/");

  await page.getByRole("tab", { name: "Board" }).click();
  await page.getByLabel("Connection").click();
  await page.getByRole("option", { name: "GitLab — atelier-ai" }).click();

  await page.getByText("Fix flaky terminal resize", { exact: true }).click();
  await page.getByRole("button", { name: "Send to agent" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("ATL-101")).toBeVisible();

  await dialog.getByLabel("Workbench").click();
  await page.getByRole("option", { name: "New workbench…" }).click();

  await dialog.getByLabel("Name").fill("Ticket Workbench");
  await dialog.getByRole("button", { name: "Pick folder…" }).click();
  await expect(dialog.getByText("C:\\atelier-e2e\\ticket-workbench")).toBeVisible();

  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog).not.toBeVisible();

  // The dialog opened the freshly created workbench and launched an agent
  // session pre-loaded with the ticket instruction.
  await expect(page.locator("header").getByText("Ticket Workbench", { exact: true })).toBeVisible();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(page.getByText("working", { exact: true })).toBeVisible();
});
