import type { Provider, Ticket, ListTicketsResponse } from "@atelier/shared";

// The provider credentials a connector needs, resolved server-side from a connection row.
export interface ConnectionContext {
  baseUrl: string;
  token: string;
  email?: string;
}

export function toConnectionContext(conn: { baseUrl: string; token: string; email?: string | null }): ConnectionContext {
  return { baseUrl: conn.baseUrl, token: conn.token, email: conn.email ?? undefined };
}

export interface TicketConnector {
  provider: Provider;
  // Validates provider-specific query params; throws ZodError on invalid input.
  validateQuery(params: unknown): unknown;
  // `query` must be the validated output of validateQuery.
  listTickets(conn: ConnectionContext, query: unknown, pageToken?: string): Promise<ListTicketsResponse>;
  getTicket(conn: ConnectionContext, id: string): Promise<Ticket>;
  // Verifies the credentials reach the provider; throws on failure.
  testConnection(conn: ConnectionContext): Promise<void>;
}
