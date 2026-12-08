import type { DriftItem } from "@/lib/profileDrift";

const CONNECTOR_KINDS: DriftItem["kind"][] = ["connector", "connector-sign-in", "connector-extra"];

export function isConnectorItem(item: DriftItem): boolean {
  return CONNECTOR_KINDS.includes(item.kind);
}

export type QueryStatus = "loading" | "ready" | "error";

// The drift is only known once both reads are in.
export function combinedStatus(a: QueryStatus, b: QueryStatus): QueryStatus {
  if (a === "error" || b === "error") return "error";
  return a === "loading" || b === "loading" ? "loading" : "ready";
}
