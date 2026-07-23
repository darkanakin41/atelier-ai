import type { BrowserGrabPayload, GrabIntent, GrabPriority } from "@atelier/shared";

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

// #207 (Copy) reuses this to format the same single-annotation grab payload,
// so keep this pure and free of any PTY/UI concerns.
export function formatGrabPayloadAsMarkdown(payload: BrowserGrabPayload): string {
  const { target, screenshot, pageContext, intent, priority, userComment } = payload;

  const lines: string[] = [];

  lines.push(`**${INTENT_LABELS[intent]}** (${PRIORITY_LABELS[priority]}):`);
  lines.push(userComment.trim() || "_(no comment provided)_");
  lines.push("");

  lines.push(`Element: \`${target.selector}\``);
  lines.push(`Page: ${pageContext.url}`);

  if (target.accessibility.role || target.accessibility.accessibleName) {
    const role = target.accessibility.role ?? "—";
    const name = target.accessibility.accessibleName ?? "—";
    lines.push(`Accessible name/role: ${name} / ${role}`);
  }

  if (screenshot) {
    lines.push("(screenshot attached)");
  }

  lines.push("");
  lines.push("```html");
  lines.push(target.htmlSnippet);
  lines.push("```");

  if (target.nearbyText.length > 0) {
    lines.push("");
    lines.push("Nearby text:");
    for (const text of target.nearbyText) {
      lines.push(`- ${text}`);
    }
  }

  return lines.join("\n");
}
