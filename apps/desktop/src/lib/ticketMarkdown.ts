import type { Ticket } from "@atelier/shared";

const UNSAFE_KEY_CHARS = /[^A-Za-z0-9._-]/g;

// Composes a ticket into a markdown file dropped in the target workspace and the
// short pointer prompt the agent is launched with.
export function composeTicketMarkdown(ticket: Ticket): {
  relPath: string;
  content: string;
  instruction: string;
} {
  const safeKey = ticket.key.replace(UNSAFE_KEY_CHARS, "-");
  const relPath = `.atelier/TICKET-${safeKey}.md`;

  const lines: string[] = [
    `# ${ticket.title}`,
    "",
    `- **Key:** ${ticket.key}`,
    `- **Status:** ${ticket.status}`,
    `- **URL:** ${ticket.url}`,
  ];
  if (ticket.assignee) lines.push(`- **Assignee:** ${ticket.assignee}`);
  if (ticket.labels.length) lines.push(`- **Labels:** ${ticket.labels.join(", ")}`);
  if (ticket.parent) lines.push(`- **Parent:** ${ticket.parent.key} — ${ticket.parent.title}`);
  if (ticket.children.length) {
    lines.push("", "## Children", ...ticket.children.map((c) => `- ${c.key} — ${c.title}`));
  }
  lines.push("", "## Description", "", ticket.description || "_No description._");
  if (ticket.comments.length) {
    lines.push("", "## Comments", ...ticket.comments.flatMap((c) => [`**${c.author ?? "unknown"}:**`, c.body, ""]));
  }

  return {
    relPath,
    content: lines.join("\n") + "\n",
    instruction: `Read ./${relPath} and start working on it.`,
  };
}
