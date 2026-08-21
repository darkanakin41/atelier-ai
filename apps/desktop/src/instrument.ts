import * as Sentry from "@sentry/react";
import { setSentryEnabled, filterBreadcrumb, scrubEvent } from "@/lib/telemetry";

// Imported first in main.tsx (before App) so a module-scope throw anywhere in
// App's import graph is still reported. Sentry.init must run with its normal
// options (not `enabled: false`) — that flag skips installing the SDK's
// integrations (global error/rejection handlers) entirely, permanently, even
// after being flipped back on later. Suppressing reporting until the user's
// opt-in loads is done via setSentryEnabled() instead, which only gates
// transmission, not capture. DSN is baked in at build time (Sentry DSNs are
// not secret) via VITE_SENTRY_DSN.
Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  beforeBreadcrumb: filterBreadcrumb,
  beforeSend: scrubEvent,
});
setSentryEnabled(false);
