import { fetch } from "@tauri-apps/plugin-http";
import type {
  Skill,
  SkillTree,
  CreateSkill,
  Connection,
  CreateConnection,
  UpdateConnection,
  Ticket,
  ListTicketsResponse,
  Workspace,
  CreateWorkspace,
  UpdateWorkspace,
  Session,
  CreateSession,
  Machine,
  PairMachine,
  RelayLaunchRequest,
  TakeControlRequest,
  SessionSearchResult,
  ActivityDigestEntry,
  StatusEventBody,
  StatusEvent,
} from "@atelier/shared";

async function request<T>(
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  // plugin-http leaves its abort listener attached after the request settles, so a
  // still-armed AbortSignal.timeout fires fetch_cancel on a freed resource ("resource
  // id invalid"). Clear the timer on settle so it never fires post-completion.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body != null ? { "Content-Type": "application/json" } : {},
      body: body != null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(`${method} ${path} → ${res.status}`);
      (err as Error & { status?: number }).status = res.status;
      throw err;
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function makeBackendClient(baseUrl: string) {
  const req = <T>(method: string, path: string, body?: unknown) =>
    request<T>(baseUrl, method, path, body);

  return {
    health: () => req<{ status: string }>("GET", "/health"),
    getWorkspaces: () => req<Workspace[]>("GET", "/workspaces"),
    createWorkspace: (body: CreateWorkspace) =>
      req<Workspace>("POST", "/workspaces", body),
    updateWorkspace: (id: string, body: UpdateWorkspace) =>
      req<Workspace>("PATCH", `/workspaces/${id}`, body),
    deleteWorkspace: (id: string) => req<void>("DELETE", `/workspaces/${id}`),
    getSessions: (workspaceId: string) => req<Session[]>("GET", `/workspaces/${workspaceId}/sessions`),
    createSession: (body: CreateSession) =>
      req<Session>("POST", "/sessions", body),
    closeSession: (id: string, exitCode: number | null) =>
      req<Session>("PATCH", `/sessions/${id}/close`, { exitCode }),
    getPreferences: () => req<Record<string, unknown>>("GET", "/preferences"),
    setPreference: (key: string, value: unknown) =>
      req<{ key: string; value: string; updatedAt: string }>("PUT", `/preferences/${key}`, { value }),
    getSkills: () => req<Skill[]>("GET", "/skills"),
    getSkill: (name: string) => req<SkillTree>("GET", `/skills/${encodeURIComponent(name)}`),
    createSkill: (body: CreateSkill) => req<Skill>("POST", "/skills", body),
    getConnections: () => req<Connection[]>("GET", "/connections"),
    createConnection: (body: CreateConnection) => req<Connection>("POST", "/connections", body),
    updateConnection: (id: string, body: UpdateConnection) =>
      req<Connection>("PATCH", `/connections/${id}`, body),
    deleteConnection: (id: string) => req<void>("DELETE", `/connections/${id}`),
    testConnection: (id: string) =>
      req<{ ok: boolean; message?: string }>("POST", `/connections/${id}/test`),
    listTickets: (connectionId: string, query: Record<string, unknown>, pageToken?: string) =>
      req<ListTicketsResponse>("POST", "/tickets/list", { connectionId, query, ...(pageToken !== undefined ? { pageToken } : {}) }),
    getTicket: (connectionId: string, id: string) =>
      req<Ticket>("POST", "/tickets/get", { connectionId, id }),
    getMachines: () => req<Machine[]>("GET", "/machines"),
    pairMachine: (body: PairMachine) => req<Machine>("POST", "/machines", body),
    relayLaunch: (workspaceId: string, requestingMachineId: string) =>
      req<Session>("POST", `/workspaces/${workspaceId}/relay-launch`, {
        requestingMachineId,
      } satisfies RelayLaunchRequest),
    takeControl: (sessionId: string, requestingMachineId: string) =>
      req<Session>("POST", `/sessions/${sessionId}/take-control`, {
        requestingMachineId,
      } satisfies TakeControlRequest),
    postStatusEvent: (sessionId: string, body: StatusEventBody) =>
      req<StatusEvent>("POST", `/sessions/${sessionId}/status-event`, body),
    searchSessionOutput: (q: string) =>
      req<SessionSearchResult[]>("GET", `/sessions/search?q=${encodeURIComponent(q)}`),
    getActivityDigest: (since: string) =>
      req<ActivityDigestEntry[]>("GET", `/activity/digest?since=${encodeURIComponent(since)}`),
  };
}

export type BackendClient = ReturnType<typeof makeBackendClient>;
