import type { Workspace, Session } from "@atelier/shared";

async function request<T>(baseUrl: string, method: string, path: string): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, { method });
  if (!res.ok) {
    const err = new Error(`${method} ${path} → ${res.status}`);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export function makeBackendClient(baseUrl: string) {
  const req = <T>(method: string, path: string) => request<T>(baseUrl, method, path);

  return {
    getWorkspaces: () => req<Workspace[]>("GET", "/workspaces"),
    getSessions: (workspaceId: string) => req<Session[]>("GET", `/workspaces/${workspaceId}/sessions`),
    getTranscript: (sessionId: string) =>
      req<{ ts: string; data: string }[]>("GET", `/sessions/${sessionId}/transcript`),
  };
}

export type BackendClient = ReturnType<typeof makeBackendClient>;

export const BACKEND_URL = import.meta.env.VITE_BACKEND_URL ?? "http://localhost:3000";
export const backendClient = makeBackendClient(BACKEND_URL);
