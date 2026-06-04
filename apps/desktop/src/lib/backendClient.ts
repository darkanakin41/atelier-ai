import { fetch } from "@tauri-apps/plugin-http";
import type { Skill, SkillTree, CreateSkill } from "@atelier/shared";

export type BackendWorkspace = {
  id: string;
  name: string;
  folder: string;
  agentId: string;
  remoteHost: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateBackendWorkspace = Omit<BackendWorkspace, "createdAt" | "updatedAt">;
export type UpdateBackendWorkspace = Partial<Omit<BackendWorkspace, "id" | "createdAt" | "updatedAt">>;

export type BackendSession = {
  id: string;
  workspaceId: string;
  startedAt: string;
  exitedAt: string | null;
  exitCode: number | null;
};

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
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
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
    getWorkspaces: () => req<BackendWorkspace[]>("GET", "/workspaces"),
    createWorkspace: (body: CreateBackendWorkspace) =>
      req<BackendWorkspace>("POST", "/workspaces", body),
    updateWorkspace: (id: string, body: UpdateBackendWorkspace) =>
      req<BackendWorkspace>("PATCH", `/workspaces/${id}`, body),
    deleteWorkspace: (id: string) => req<void>("DELETE", `/workspaces/${id}`),
    createSession: (body: { id: string; workspaceId: string }) =>
      req<BackendSession>("POST", "/sessions", body),
    closeSession: (id: string, exitCode: number | null) =>
      req<BackendSession>("PATCH", `/sessions/${id}/close`, { exitCode }),
    getPreferences: () => req<Record<string, unknown>>("GET", "/preferences"),
    setPreference: (key: string, value: unknown) =>
      req<{ key: string; value: string; updatedAt: string }>("PUT", `/preferences/${key}`, { value }),
    getSkills: () => req<Skill[]>("GET", "/skills"),
    getSkill: (name: string) => req<SkillTree>("GET", `/skills/${encodeURIComponent(name)}`),
    createSkill: (body: CreateSkill) => req<Skill>("POST", "/skills", body),
  };
}

export type BackendClient = ReturnType<typeof makeBackendClient>;
