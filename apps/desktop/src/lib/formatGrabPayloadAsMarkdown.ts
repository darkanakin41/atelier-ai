import type { BrowserGrabPayload, GrabIntent, GrabPriority } from "@atelier/shared";
import { stripHiddenCharacters } from "@/lib/hiddenCharacters";
import { toSingleLine } from "@/lib/terminalInput";

const INTENT_LABELS: Record<GrabIntent, string> = {
  fix: "Fix",
  change: "Change",
  question: "Question",
  approve: "Approve",
};

const PRIORITY_LABELS: Record<GrabPriority, string> = {
  blocking: "blocking",
  important: "important",
  suggestion: "suggestion",
};

// Every field below except the user's own comment comes from an arbitrary web page.
// Keeping each on the single line it was placed on, with no control or hidden
// characters and no code fence, stops it from reading as part of the user's own request.
function sanitizeUntrustedText(text: string): string {
  return toSingleLine(stripHiddenCharacters(text)).replace(/`{3,}/g, (run) => run.split("").join("​"));
}

// #207 (Copy) reuses this to format the same single-annotation grab payload,
// so keep this pure and free of any PTY/UI concerns.
export function formatGrabPayloadAsMarkdown(payload: BrowserGrabPayload, screenshotPath?: string): string {
  const { target, screenshot, pageContext, intent, priority, userComment } = payload;

  const lines: string[] = [];

  lines.push(`**${INTENT_LABELS[intent]}** (${PRIORITY_LABELS[priority]}):`);
  lines.push(userComment.trim() || "_(no comment provided)_");
  lines.push("");

  lines.push(`Element: \`${sanitizeUntrustedText(target.selector)}\``);
  if (target.reactComponentName) {
    const sourceFile = target.reactSourceFile ? ` (${sanitizeUntrustedText(target.reactSourceFile)})` : "";
    lines.push(`Component: ${sanitizeUntrustedText(target.reactComponentName)}${sourceFile}`);
  }
  lines.push(`Page: ${sanitizeUntrustedText(pageContext.url)}`);
  if (pageContext.title) lines.push(`Page title: ${sanitizeUntrustedText(pageContext.title)}`);

  if (target.accessibility.role || target.accessibility.accessibleName) {
    const role = sanitizeUntrustedText(target.accessibility.role ?? "—");
    const name = sanitizeUntrustedText(target.accessibility.accessibleName ?? "—");
    lines.push(`Accessible name/role: ${name} / ${role}`);
  }

  if (screenshot) {
    // Copy (#207) has nowhere to put the image, so it keeps the placeholder; Attach (#229)
    // writes the PNG into the workspace first and passes the path the agent can open. Saying
    // the image is annotated tells the agent the marks are the user pointing at something,
    // not part of the page.
    const noun = screenshot.annotated ? "Annotated screenshot" : "Screenshot";
    lines.push(screenshotPath ? `${noun}: ${screenshotPath}` : `(${noun.toLowerCase()} attached)`);
  }

  lines.push("");
  lines.push("```html");
  lines.push(sanitizeUntrustedText(target.htmlSnippet));
  lines.push("```");

  if (target.nearbyText.length > 0) {
    lines.push("");
    lines.push("Nearby text:");
    for (const text of target.nearbyText) {
      lines.push(`- ${sanitizeUntrustedText(text)}`);
    }
  }

  return lines.join("\n");
}
