import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GRAB_BUDGET, redactSecretsInText } from "@atelier/shared";
import { subscribeById } from "@/lib/tauriEventSubscription";

export type GrabAccessibility = {
  role: string | null;
  accessibleName: string | null;
};

export type GrabComputedStyles = {
  display: string;
  position: string;
  width: string;
  height: string;
  margin: string;
  padding: string;
  color: string;
  backgroundColor: string;
  border: string;
  borderRadius: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  textAlign: string;
  zIndex: string;
};

export type GrabScreenshot = {
  dataUrl: string;
  byteSize: number;
};

export type GrabSelection = {
  type: "select" | "context";
  pageTitle: string;
  selector: string;
  domPath: string;
  classes: string[];
  accessibility: GrabAccessibility;
  computedStyles: GrabComputedStyles;
  htmlSnippet: string;
  textSnippet: string;
  nearbyText: string[];
  reactComponentName: string | null;
  reactSourceFile: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  screenshot: GrabScreenshot | null;
};

type GrabSelectedPayload = GrabSelection & { id: string };

// Redacts secret-shaped substrings and enforces GRAB_BUDGET length caps on the free-text
// fields grab_overlay.js can't sanitize itself (it's a plain injected browser script with
// no access to @atelier/shared) — this is the authoritative point where #201's captured
// payload is made safe before it enters app state. grab_overlay.js's own client-side caps
// are only a rough safety net against absurdly large postMessage payloads.
function sanitizeSelection(selection: GrabSelection): GrabSelection {
  return {
    ...selection,
    // Trimmed before the emptiness check downstream (GrabConfirmationSheet's title-or-url
    // fallback) treats a whitespace-only title the same as a genuinely empty one.
    pageTitle: redactSecretsInText(selection.pageTitle.trim()).slice(0, GRAB_BUDGET.maxTitleLength),
    selector: selection.selector.slice(0, GRAB_BUDGET.maxSelectorLength),
    domPath: selection.domPath.slice(0, GRAB_BUDGET.maxDomPathLength),
    classes: selection.classes.slice(0, GRAB_BUDGET.maxClassesCount).map((c) => c.slice(0, GRAB_BUDGET.maxClassNameLength)),
    accessibility: {
      role: selection.accessibility.role?.slice(0, GRAB_BUDGET.maxRoleLength) ?? null,
      accessibleName: selection.accessibility.accessibleName
        ? redactSecretsInText(selection.accessibility.accessibleName).slice(0, GRAB_BUDGET.maxAccessibleNameLength)
        : null,
    },
    computedStyles: Object.fromEntries(
      Object.entries(selection.computedStyles).map(([key, value]) => [key, value.slice(0, GRAB_BUDGET.maxComputedStyleValueLength)]),
    ) as GrabComputedStyles,
    htmlSnippet: redactSecretsInText(selection.htmlSnippet).slice(0, GRAB_BUDGET.maxHtmlSnippetLength),
    textSnippet: redactSecretsInText(selection.textSnippet).slice(0, GRAB_BUDGET.maxTextSnippetLength),
    nearbyText: selection.nearbyText
      .slice(0, GRAB_BUDGET.maxNearbyTextEntries)
      .map((entry) => redactSecretsInText(entry).slice(0, GRAB_BUDGET.maxNearbyTextEntryLength)),
    reactComponentName: selection.reactComponentName?.slice(0, GRAB_BUDGET.maxReactComponentNameLength) ?? null,
    reactSourceFile: selection.reactSourceFile?.slice(0, GRAB_BUDGET.maxReactSourceFileLength) ?? null,
  };
}

// Minimal PoC glue for the grab-mode overlay spike (#199), extended by #201 to carry the
// full captured element payload. Toggles the JS-side armed flag in the preview webview and
// surfaces the last selection posted back from it, sanitized. The confirmation-sheet UI
// that turns a selection into something actionable is out of scope here — that's #203.
export function usePreviewGrabMode(workspaceId: string) {
  const [armed, setArmed] = useState(false);
  const [lastSelection, setLastSelection] = useState<GrabSelection | null>(null);

  useEffect(() => {
    return subscribeById<GrabSelectedPayload>("preview-grab-selected", workspaceId, ({ id: _id, ...selection }) => {
      setLastSelection(sanitizeSelection(selection));
    });
  }, [workspaceId]);

  const applyArmed = useCallback((next: boolean) => {
    setArmed(next);
    invoke("preview_grab_set_armed", { paneId: workspaceId, armed: next }).catch(() => {});
  }, [workspaceId]);

  const toggle = useCallback(() => applyArmed(!armed), [armed, applyArmed]);
  const disarm = useCallback(() => applyArmed(false), [applyArmed]);

  return { armed, toggle, disarm, lastSelection };
}
