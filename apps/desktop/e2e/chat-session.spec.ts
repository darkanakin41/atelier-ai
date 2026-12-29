import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

const emit = (page: Page, id: string, events: object[]) =>
  page.evaluate(([to, list]) => list.forEach((event) => window.__mockEmit("chat-event", { id: to, event })), [id, events] as const);
const sent = (page: Page, cmd: string) =>
  page.evaluate((name) => window.__mockChat.filter((c) => c.cmd === name).map((c) => c.payload), cmd);

test("holds a conversation, answers an approval and opens the terminal", async ({ page }) => {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/chat" });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("switch", { name: /Chat sessions/ }).click();
  await page.getByRole("switch", { name: "Chat", exact: true }).click();
  await page.keyboard.press("Escape");
  await launchWorkspaceWithSession(page);

  const trust = page.getByRole("region", { name: "Trust this folder?" });
  await expect(trust).toContainText("C:/atelier-e2e/chat");
  await page.screenshot({ path: test.info().outputPath("trust.png") });
  await trust.getByRole("button", { name: "Trust and start" }).click();

  const composer = page.getByRole("textbox", { name: "Message Claude" });
  await composer.fill("Clean the build folder");
  await composer.press("Enter");
  await expect.poll(() => sent(page, "chat_send")).toMatchObject([{ text: "Clean the build folder", delivery: "now" }]);
  const [, { args }] = (await sent(page, "chat_start")) as { args: { id: string } }[];

  await emit(page, args.id, [
    { type: "userMessage", id: "u1", text: "Clean the build folder", waiting: false },
    { type: "turnStarted" },
    { type: "info", model: "claude-opus-5-6", mode: "default", effort: "high" },
    {
      type: "options",
      modes: [{ value: "default", name: "Ask first", description: "Asks before it edits files or runs commands" }, { value: "plan", name: "Plan", description: "Reads and plans" }],
      models: [{ value: "opus", name: "Opus 5.6", description: "For complex work", resolved: "claude-opus-5-6", efforts: ["low", "high"] }],
    },
    { type: "text", id: "t1", text: "I'll look at **what is there** first:\n\n- `dist/`\n- `target/`" },
    { type: "toolStarted", id: "c1", tool: "Bash", summary: "List the build output", detail: "ls -la dist target", subagent: false },
    { type: "toolEnded", id: "c1", output: "dist  target", failed: false },
    { type: "toolStarted", id: "c2", tool: "Bash", summary: "Remove the build output", detail: "rm -rf dist target", subagent: false },
    { type: "queue", items: [{ id: "q1", text: "Then run the tests" }] },
    { type: "approvalRequested", id: "r1", tool: "Bash", summary: "Remove the build output", detail: "rm -rf dist target", subagent: false, remember: "Bash(rm -rf dist target) (this project, for you)" },
  ]);

  const card = page.getByRole("region", { name: "Claude needs your approval" });
  await expect(card.getByText("rm -rf dist target", { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("approval.png") });
  await page.waitForTimeout(600); // A prompt takes no answer before there was time to read it.
  await card.getByRole("button", { name: "Allow", exact: true }).click();
  await expect.poll(() => sent(page, "chat_answer")).toMatchObject([{ requestId: "r1", answer: { type: "allow", remember: false } }]);
  await emit(page, args.id, [{ type: "requestClosed", id: "r1" }]);
  await expect(card).not.toBeVisible();

  await page.getByRole("combobox", { name: /Permission mode/ }).click();
  await page.screenshot({ path: test.info().outputPath("modes.png") });
  await page.getByRole("option", { name: /Plan/ }).click();
  await expect.poll(() => sent(page, "chat_set")).toMatchObject([{ setting: { type: "mode", value: "plan" } }]);

  await emit(page, args.id, [{ type: "turnEnded", outcome: "interrupted", message: null }]);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Open in terminal" }).click();
  await expect.poll(() => page.evaluate(() => window.__mockPty.started)).toBe(true);
  expect(await sent(page, "chat_stop")).toMatchObject([{ id: args.id }]);

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Open as chat" }).click();
  await page.getByRole("button", { name: "Open as chat" }).click();
  await expect(composer).toBeVisible();
  expect(await sent(page, "chat_start")).toHaveLength(3);
});
