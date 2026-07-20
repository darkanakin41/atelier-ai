import { useState } from "react";
import { str } from "@/lib/boardQuery";

type UseRawQueryToggleParams = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  queryKey: string;
  compose: (value: Record<string, unknown>) => string;
  preserveKeys?: string[];
};

type RawQueryToggle = {
  mode: boolean;
  text: string;
  toggle: (enabled: boolean) => void;
  setText: (next: string) => void;
  reset: () => void;
};

// Shared shape for the "guided fields ⇄ raw query string" toggle used by the
// Jira (JQL) and GitHub (search) board forms. `preserveKeys` are scope fields
// that must survive the switch (e.g. GitHub's `org`) rather than being composed
// away like the guided fields; an unset preserved key is omitted so we never
// emit `{ key: undefined }` into a query that would fail schema validation.
export function useRawQueryToggle({
  value,
  onChange,
  queryKey,
  compose,
  preserveKeys = [],
}: UseRawQueryToggleParams): RawQueryToggle {
  const [mode, setMode] = useState(typeof value[queryKey] === "string");
  const [text, setTextState] = useState(str(value[queryKey]));

  function preserved(): Record<string, unknown> {
    const kept: Record<string, unknown> = {};
    for (const key of preserveKeys) {
      const v = value[key];
      if (v !== undefined && v !== "") kept[key] = v;
    }
    return kept;
  }

  function toggle(enabled: boolean): void {
    if (enabled) {
      const composed = compose(value);
      setTextState(composed);
      setMode(true);
      onChange({ ...preserved(), [queryKey]: composed });
    } else {
      // Guided fields baked into the composed query string are not restored on
      // toggle-off — only the raw-query key is dropped. Restoring them would
      // require re-parsing the query string, which is out of scope.
      const rest = { ...value };
      delete rest[queryKey];
      setMode(false);
      onChange(rest);
    }
  }

  function setText(next: string): void {
    setTextState(next);
    onChange({ ...preserved(), [queryKey]: next });
  }

  // Force the toggle back to guided/off without emitting — the caller (e.g.
  // GitHub's scope switch) already clears the relevant keys from `value`, so
  // re-emitting here would fight that update. Used to keep internal mode/text
  // in sync when the query key is dropped externally rather than via toggle().
  function reset(): void {
    setMode(false);
    setTextState("");
  }

  return { mode, text, toggle, setText, reset };
}
