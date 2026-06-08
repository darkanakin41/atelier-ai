import type { TicketConnector } from "./types.js";
import { gitlabConnector } from "./gitlab.js";

const connectors: Record<string, TicketConnector> = {
  gitlab: gitlabConnector,
};

export function getConnector(provider: string): TicketConnector {
  const connector = connectors[provider];
  if (!connector) throw new Error(`No ticket connector for provider: ${provider}`);
  return connector;
}
