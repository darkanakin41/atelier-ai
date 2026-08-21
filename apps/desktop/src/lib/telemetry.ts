import * as Sentry from "@sentry/react";

// Sentry.init (see @/instrument.ts) always starts with reporting suppressed;
// this is the only place that lifts it, driven by the user's persisted
// Settings choice. Mutating the live options object (rather than re-calling
// init) is what @sentry/react's own close() does internally too, and is
// necessary here: re-initializing would tear down and rebuild the SDK's
// integrations (global error/rejection handlers) on every settings load.
export function setSentryEnabled(enabled: boolean) {
  const client = Sentry.getClient();
  if (client) client.getOptions().enabled = enabled;
}

// Case-insensitive, and covers the common POSIX temp-dir prefixes alongside
// home directories. Stops at whitespace, so a spaced path segment (`C:\Program
// Files\...`) is only partially redacted — a defense-in-depth scrub, not a
// guarantee, same as the rest of this file.
const PATH_PATTERN = /(?:[A-Za-z]:\\|\\\\|\/(?:home|users|root|tmp|var\/folders)\/)[^\s"']+/gi;

// Strips filesystem paths (which can carry the OS username) out of error
// text before it leaves the machine — used for the exception message/value
// (scrubEvent) and for kept breadcrumbs' text (filterBreadcrumb).
export function scrubPaths(text: string): string {
  return text.replace(PATH_PATTERN, "<path>");
}

const DROPPED_BREADCRUMB_CATEGORIES = new Set(["console", "fetch", "xhr"]);

// This app pipes agent/terminal output through the frontend, so console and
// network breadcrumbs are far more likely than usual to carry sensitive
// content — drop them entirely. Everything else (navigation, clicks, ...) is
// kept but still scrubbed: a click breadcrumb's `message` is built from the
// clicked element's id/class/aria-label/title, which can carry a workspace,
// session, or repo name.
export function filterBreadcrumb(
  breadcrumb: Sentry.Breadcrumb,
): Sentry.Breadcrumb | null {
  if (breadcrumb.category && DROPPED_BREADCRUMB_CATEGORIES.has(breadcrumb.category)) return null;
  if (breadcrumb.message) breadcrumb.message = scrubPaths(breadcrumb.message);
  return breadcrumb;
}

// Scrubs paths out of every exception value on an event before it's sent —
// the counterpart to error.rs's report(), which never sends free text at
// all. JS error messages are more often benign than Rust's (which route
// through AppError and can carry raw SSH stderr), so this redacts rather
// than drops them outright.
export function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubPaths(exception.value);
  }
  if (event.message) event.message = scrubPaths(event.message);
  return event;
}
