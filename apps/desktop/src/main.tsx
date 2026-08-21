import "./instrument";
import React from "react";
import ReactDOM from "react-dom/client";
import * as Sentry from "@sentry/react";
import App from "./App";
import "./index.css";

document.documentElement.classList.add("dark");
if (import.meta.env.DEV) document.documentElement.classList.add("dev");

function logInDev(error: unknown, errorInfo: React.ErrorInfo) {
  if (import.meta.env.DEV) console.error(error, errorInfo);
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement, {
  // Catches every render error, whether or not it's inside an ErrorBoundary
  // (e.g. @/components/atoms/ErrorBoundary) — a single hook here reports both
  // cases instead of instrumenting each boundary individually. A custom
  // callback is required to also log to the console — reactErrorHandler()
  // with no callback silently drops React's default dev-mode console output.
  onCaughtError: Sentry.reactErrorHandler(logInDev),
  onUncaughtError: Sentry.reactErrorHandler(logInDev),
}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
