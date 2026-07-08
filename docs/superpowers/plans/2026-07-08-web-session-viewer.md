# Web Session Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A standalone browser app (`apps/web`) that browses workspaces → sessions → and either watches a live session's terminal output in real time or replays a finished session's transcript, read-only.

**Architecture:** A new Vite + React 19 package with three view-state screens (`WorkspaceList` → `SessionList` → `SessionView`), backed by a native-`fetch` REST client and a plain-WebSocket watch client. It consumes the backend's existing, already-shipped `GET /workspaces`, `GET /workspaces/:id/sessions`, `GET /sessions/:id/transcript`, and `GET /sessions/:id/watch` routes and the existing `PtyWatchMessageSchema` from `@atelier/shared` — **no backend code changes**.

**Tech Stack:** React 19, Vite, TypeScript, Tailwind v4 (`@tailwindcss/vite`, no shadcn/radix), `@xterm/xterm` + `@xterm/addon-fit`, Vitest + `@testing-library/react`.

## Global Constraints

- No comments except where the *why* is non-obvious (workaround, subtle invariant). Match existing style in each file.
- Every new module gets unit tests.
- Don't touch code outside `apps/web/**` and the two new doc files already committed — no drive-by changes to the backend or desktop app, which already implement mirroring and need no changes.
- D.R.Y. within `apps/web`: shared logic (base64 decode, backend base URL) lives in one place and is imported, not re-implemented per file.
- Match the desktop app's `PtyWatcher`/`fromBase64` protocol handling exactly (see `apps/desktop/src/lib/ptyStreaming.ts` and `apps/desktop/src/lib/usePtyWatch.ts`) since both clients talk to the same wire format.

---

### Task 1: Scaffold the `apps/web` package

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/tsconfig.node.json`
- Create: `apps/web/vite.config.ts`
- Create: `apps/web/vitest.config.ts`
- Create: `apps/web/index.html`
- Create: `apps/web/src/vite-env.d.ts`
- Create: `apps/web/src/index.css`
- Create: `apps/web/src/main.tsx`
- Create: `apps/web/src/test/setup.ts`
- Create: `apps/web/src/App.tsx`
- Test: `apps/web/src/App.test.tsx`

**Interfaces:**
- Produces: the `@atelier/web` workspace package, a working Vite dev server, and a default-exported `App` component (placeholder for now — Task 8 replaces its body). Consumed by `apps/web/src/main.tsx` now, and by Task 8's real implementation later (same file, same default export).

- [ ] **Step 1: Create the package config files**

Create `apps/web/package.json`:

```json
{
  "name": "@atelier/web",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "test:ci": "vitest run --coverage --reporter=verbose --reporter=junit \"--outputFile.junit=test-results/junit.xml\""
  },
  "dependencies": {
    "@atelier/shared": "workspace:*",
    "@tailwindcss/vite": "^4.3.2",
    "@xterm/addon-fit": "^0.11.0",
    "@xterm/xterm": "^6.0.0",
    "react": "^19.2.7",
    "react-dom": "^19.2.7",
    "tailwindcss": "^4.3.2"
  },
  "devDependencies": {
    "@testing-library/jest-dom": "^6.9.1",
    "@testing-library/react": "^16.3.2",
    "@testing-library/user-event": "^14.6.1",
    "@types/node": "^26.1.0",
    "@types/react": "^19.2.17",
    "@types/react-dom": "^19.2.3",
    "@vitejs/plugin-react": "^6.0.3",
    "@vitest/coverage-v8": "^4.1.9",
    "jsdom": "^29.1.1",
    "typescript": "~6.0.3",
    "vite": "^8.1.3",
    "vitest": "^4.1.9"
  }
}
```

Create `apps/web/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "useDefineForClassFields": true,
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

Create `apps/web/tsconfig.node.json`:

```json
{
  "compilerOptions": {
    "composite": true,
    "skipLibCheck": true,
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowSyntheticDefaultImports": true
  },
  "include": ["vite.config.ts", "vitest.config.ts"]
}
```

Create `apps/web/vite.config.ts`:

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

Create `apps/web/vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    globals: true,
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/main.tsx"],
      reporter: ["text", "cobertura", "html"],
      reportsDirectory: "coverage",
    },
  },
});
```

Create `apps/web/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Atelier — Session Viewer</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `apps/web/src/vite-env.d.ts`:

```ts
/// <reference types="vite/client" />
```

Create `apps/web/src/index.css`:

```css
@import "tailwindcss";

:root {
  color-scheme: dark;
}

body {
  @apply bg-neutral-950 text-neutral-100;
}
```

Create `apps/web/src/test/setup.ts`:

```ts
import "@testing-library/jest-dom";
```

- [ ] **Step 2: Install dependencies so the new workspace package links**

Run: `pnpm install`
Expected: resolves `@atelier/web` into the workspace, no errors.

- [ ] **Step 3: Write the failing test**

Create `apps/web/src/App.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App", () => {
  it("renders the placeholder", () => {
    render(<App />);
    expect(screen.getByText("Atelier session viewer")).toBeInTheDocument();
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- App.test.tsx`
Expected: FAIL — `./App` does not exist.

- [ ] **Step 5: Write minimal implementation**

Create `apps/web/src/App.tsx`:

```tsx
export default function App() {
  return (
    <div className="flex h-screen items-center justify-center">
      <p className="font-mono text-sm text-neutral-400">Atelier session viewer</p>
    </div>
  );
}
```

Create `apps/web/src/main.tsx`:

```tsx
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

document.documentElement.classList.add("dark");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- App.test.tsx`
Expected: PASS

- [ ] **Step 7: Typecheck**

Run: `pnpm --filter @atelier/web typecheck`
Expected: no errors

- [ ] **Step 8: Commit**

```bash
git add apps/web pnpm-lock.yaml
git commit -m "feat(web): scaffold @atelier/web package"
```

---

### Task 2: `lib/backendClient.ts`

**Files:**
- Create: `apps/web/src/lib/backendClient.ts`
- Test: `apps/web/src/lib/backendClient.test.ts`

**Interfaces:**
- Produces: `makeBackendClient(baseUrl: string): BackendClient` with `getWorkspaces(): Promise<Workspace[]>`, `getSessions(workspaceId: string): Promise<Session[]>`, `getTranscript(sessionId: string): Promise<{ts: string, data: string}[]>`; and module-level `BACKEND_URL: string`, `backendClient: BackendClient` (constructed from `BACKEND_URL`). Consumed by `components/WorkspaceList.tsx`, `components/SessionList.tsx`, `components/SessionView.tsx` (Tasks 5–7).

- [ ] **Step 1: Write the failing test**

Create `apps/web/src/lib/backendClient.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeBackendClient } from "./backendClient";

const mockFetch = vi.hoisted(() => vi.fn());
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: () => Promise.resolve(body) } as Response;
}

describe("backendClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("getWorkspaces fetches the workspace list", async () => {
    const workspaces = [
      { id: "w1", name: "demo", folder: "/tmp", agentId: "claude", remoteHost: null, createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
    ];
    mockFetch.mockResolvedValue(jsonResponse(workspaces));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getWorkspaces();

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/workspaces", { method: "GET" });
    expect(result).toEqual(workspaces);
  });

  it("getSessions fetches a workspace's sessions", async () => {
    const sessions = [
      { id: "s1", workspaceId: "w1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null },
    ];
    mockFetch.mockResolvedValue(jsonResponse(sessions));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getSessions("w1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/workspaces/w1/sessions", { method: "GET" });
    expect(result).toEqual(sessions);
  });

  it("getTranscript fetches a session's transcript", async () => {
    const events = [{ ts: "2024-01-01T00:00:01.000Z", data: "aGVsbG8=" }];
    mockFetch.mockResolvedValue(jsonResponse(events));

    const client = makeBackendClient("http://localhost:3000");
    const result = await client.getTranscript("s1");

    expect(mockFetch).toHaveBeenCalledWith("http://localhost:3000/sessions/s1/transcript", { method: "GET" });
    expect(result).toEqual(events);
  });

  it("throws when the response is not ok", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: "not found" }, false, 404));

    const client = makeBackendClient("http://localhost:3000");
    await expect(client.getWorkspaces()).rejects.toThrow("GET /workspaces → 404");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- backendClient.test.ts`
Expected: FAIL — `./backendClient` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/lib/backendClient.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- backendClient.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/backendClient.ts apps/web/src/lib/backendClient.test.ts
git commit -m "feat(web): add backendClient for workspaces/sessions/transcript"
```

---

### Task 3: `lib/ptyWatch.ts`

**Files:**
- Create: `apps/web/src/lib/ptyWatch.ts`
- Test: `apps/web/src/lib/ptyWatch.test.ts`

**Interfaces:**
- Produces: `fromBase64(base64: string): Uint8Array` and class `PtyWatcher` with `connect(wsUrl: string, onMessage: (raw: string) => void, onClose?: () => void): Promise<void>` and `close(): void`. Consumed by `components/SessionView.tsx` (Task 7).
- This mirrors `apps/desktop/src/lib/ptyStreaming.ts`'s `PtyWatcher`/`fromBase64` exactly, except `connect` takes the full WebSocket URL directly (the web app has no `useBackend` store to look a base URL up from — the caller builds the URL from `backendClient`'s `BACKEND_URL`).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/lib/ptyWatch.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

let lastWs: MockWebSocket | null = null;

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readonly url: string;
  readyState = MockWebSocket.OPEN;
  send = vi.fn();
  close = vi.fn();
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    lastWs = this;
    setTimeout(() => this.onopen?.(new Event("open")), 0);
  }
}

vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));

const { PtyWatcher, fromBase64 } = await import("./ptyWatch");

const WATCH_URL = "ws://localhost:3000/sessions/s1/watch";

beforeEach(() => {
  lastWs = null;
});

describe("PtyWatcher.connect", () => {
  it("resolves once the socket opens", async () => {
    const watcher = new PtyWatcher();
    await expect(watcher.connect(WATCH_URL, () => {})).resolves.toBeUndefined();
  });

  it("invokes onMessage with each raw frame received", async () => {
    const watcher = new PtyWatcher();
    const onMessage = vi.fn();
    await watcher.connect(WATCH_URL, onMessage);

    lastWs!.onmessage?.({ data: '{"type":"closed"}' } as MessageEvent);

    expect(onMessage).toHaveBeenCalledWith('{"type":"closed"}');
  });

  it("invokes onClose when the socket closes unexpectedly", async () => {
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(WATCH_URL, () => {}, onClose);

    lastWs!.onclose?.(new Event("close"));

    expect(onClose).toHaveBeenCalled();
  });
});

describe("PtyWatcher.close", () => {
  it("closes the underlying socket", async () => {
    const watcher = new PtyWatcher();
    await watcher.connect(WATCH_URL, () => {});
    watcher.close();
    expect(lastWs!.close).toHaveBeenCalled();
  });

  it("does not invoke onClose after a deliberate close", async () => {
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(WATCH_URL, () => {}, onClose);
    watcher.close();
    lastWs!.onclose?.(new Event("close"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("fromBase64", () => {
  it("round-trips through btoa", () => {
    const original = new TextEncoder().encode("hello pty");
    const b64 = btoa(String.fromCharCode(...original));
    expect(fromBase64(b64)).toEqual(original);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- ptyWatch.test.ts`
Expected: FAIL — `./ptyWatch` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/lib/ptyWatch.ts`:

```ts
export function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class PtyWatcher {
  private ws: WebSocket | null = null;
  private deliberateClose = false;
  private connectTimeout: ReturnType<typeof setTimeout> | null = null;

  connect(wsUrl: string, onMessage: (raw: string) => void, onClose?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      this.connectTimeout = setTimeout(() => reject(new Error("ws timeout")), 5000);
      ws.onopen = () => {
        if (this.connectTimeout) clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
        if (this.deliberateClose) {
          ws.close();
          return;
        }
        resolve();
      };
      ws.onerror = () => {
        if (this.connectTimeout) clearTimeout(this.connectTimeout);
        this.connectTimeout = null;
        reject(new Error("ws error"));
      };
      ws.onmessage = (ev) => onMessage(ev.data as string);
      ws.onclose = () => {
        if (!this.deliberateClose) onClose?.();
      };
    });
  }

  close(): void {
    this.deliberateClose = true;
    if (this.connectTimeout) {
      clearTimeout(this.connectTimeout);
      this.connectTimeout = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- ptyWatch.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/ptyWatch.ts apps/web/src/lib/ptyWatch.test.ts
git commit -m "feat(web): add PtyWatcher WebSocket client for /sessions/:id/watch"
```

---

### Task 4: `components/Terminal.tsx`

**Files:**
- Create: `apps/web/src/components/Terminal.tsx`
- Test: `apps/web/src/components/Terminal.test.tsx`

**Interfaces:**
- Produces: `type TerminalHandle = { write: (data: Uint8Array) => void; writeln: (text: string) => void }` and a `forwardRef`-based `Terminal` component (no props besides the ref). Consumed by `components/SessionView.tsx` (Task 7).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/components/Terminal.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { createRef } from "react";
import { Terminal, type TerminalHandle } from "./Terminal";

const h = vi.hoisted(() => ({
  write: vi.fn(),
  writeln: vi.fn(),
  dispose: vi.fn(),
  fit: vi.fn(),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    write = h.write;
    writeln = h.writeln;
    dispose = h.dispose;
    loadAddon() {}
    open() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {
      h.fit();
    }
  },
}));

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

describe("Terminal", () => {
  it("fits the terminal on mount", () => {
    render(<Terminal />);
    expect(h.fit).toHaveBeenCalled();
  });

  it("forwards write() through the ref to the underlying xterm instance", () => {
    const ref = createRef<TerminalHandle>();
    render(<Terminal ref={ref} />);
    const bytes = new Uint8Array([1, 2, 3]);
    ref.current?.write(bytes);
    expect(h.write).toHaveBeenCalledWith(bytes);
  });

  it("forwards writeln() through the ref", () => {
    const ref = createRef<TerminalHandle>();
    render(<Terminal ref={ref} />);
    ref.current?.writeln("[session ended]");
    expect(h.writeln).toHaveBeenCalledWith("[session ended]");
  });

  it("disposes the terminal on unmount", () => {
    const { unmount } = render(<Terminal />);
    unmount();
    expect(h.dispose).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- Terminal.test.tsx`
Expected: FAIL — `./Terminal` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/components/Terminal.tsx`:

```tsx
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

export type TerminalHandle = {
  write: (data: Uint8Array) => void;
  writeln: (text: string) => void;
};

export const Terminal = forwardRef<TerminalHandle>(function Terminal(_props, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const xtermRef = useRef<XTerm | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      write: (data) => xtermRef.current?.write(data),
      writeln: (text) => xtermRef.current?.writeln(text),
    }),
    [],
  );

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({ disableStdin: true, fontSize: 13 });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();
    xtermRef.current = term;

    const observer = new ResizeObserver(() => fitAddon.fit());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      term.dispose();
      xtermRef.current = null;
    };
  }, []);

  return <div ref={containerRef} className="h-full w-full" />;
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- Terminal.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/Terminal.tsx apps/web/src/components/Terminal.test.tsx
git commit -m "feat(web): add read-only Terminal component"
```

---

### Task 5: `components/WorkspaceList.tsx`

**Files:**
- Create: `apps/web/src/components/WorkspaceList.tsx`
- Test: `apps/web/src/components/WorkspaceList.test.tsx`

**Interfaces:**
- Consumes: `backendClient` from `../lib/backendClient` (Task 2).
- Produces: `WorkspaceList({ onSelect }: { onSelect: (workspace: Workspace) => void })`. Consumed by `App.tsx` (Task 8).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/components/WorkspaceList.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WorkspaceList } from "./WorkspaceList";

const mockGetWorkspaces = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({ backendClient: { getWorkspaces: mockGetWorkspaces } }));

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("WorkspaceList", () => {
  beforeEach(() => {
    mockGetWorkspaces.mockReset();
  });

  it("renders each workspace once loaded", async () => {
    mockGetWorkspaces.mockResolvedValue([WORKSPACE]);
    render(<WorkspaceList onSelect={() => {}} />);
    expect(await screen.findByText("demo")).toBeInTheDocument();
  });

  it("shows an empty state when there are no workspaces", async () => {
    mockGetWorkspaces.mockResolvedValue([]);
    render(<WorkspaceList onSelect={() => {}} />);
    expect(await screen.findByText("No workspaces")).toBeInTheDocument();
  });

  it("calls onSelect with the clicked workspace", async () => {
    mockGetWorkspaces.mockResolvedValue([WORKSPACE]);
    const onSelect = vi.fn();
    render(<WorkspaceList onSelect={onSelect} />);
    await userEvent.click(await screen.findByText("demo"));
    expect(onSelect).toHaveBeenCalledWith(WORKSPACE);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- WorkspaceList.test.tsx`
Expected: FAIL — `./WorkspaceList` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/components/WorkspaceList.tsx`:

```tsx
import { useEffect, useState } from "react";
import type { Workspace } from "@atelier/shared";
import { backendClient } from "../lib/backendClient";

export function WorkspaceList({ onSelect }: { onSelect: (workspace: Workspace) => void }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    backendClient
      .getWorkspaces()
      .then((w) => {
        if (!cancelled) setWorkspaces(w);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) return <p className="p-4 font-mono text-sm text-neutral-400">Loading workspaces…</p>;
  if (workspaces.length === 0) return <p className="p-4 font-mono text-sm text-neutral-400">No workspaces</p>;

  return (
    <ul className="flex flex-col gap-1 p-4">
      {workspaces.map((w) => (
        <li key={w.id}>
          <button
            type="button"
            onClick={() => onSelect(w)}
            className="w-full rounded px-3 py-2 text-left font-mono text-sm text-neutral-200 hover:bg-neutral-800"
          >
            {w.name}
          </button>
        </li>
      ))}
    </ul>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- WorkspaceList.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/WorkspaceList.tsx apps/web/src/components/WorkspaceList.test.tsx
git commit -m "feat(web): add WorkspaceList view"
```

---

### Task 6: `components/SessionList.tsx`

**Files:**
- Create: `apps/web/src/components/SessionList.tsx`
- Test: `apps/web/src/components/SessionList.test.tsx`

**Interfaces:**
- Consumes: `backendClient` from `../lib/backendClient` (Task 2).
- Produces: `SessionList({ workspace, onSelect, onBack }: { workspace: Workspace; onSelect: (session: Session) => void; onBack: () => void })`. Consumed by `App.tsx` (Task 8).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/components/SessionList.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SessionList } from "./SessionList";

const mockGetSessions = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({ backendClient: { getSessions: mockGetSessions } }));

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};
const LIVE = { id: "s1", workspaceId: "w1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null };
const EXITED = {
  id: "s2",
  workspaceId: "w1",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

describe("SessionList", () => {
  beforeEach(() => {
    mockGetSessions.mockReset();
  });

  it("fetches sessions for the given workspace", async () => {
    mockGetSessions.mockResolvedValue([]);
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    expect(mockGetSessions).toHaveBeenCalledWith("w1");
  });

  it("sorts live sessions before exited ones", async () => {
    mockGetSessions.mockResolvedValue([EXITED, LIVE]);
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    const items = await screen.findAllByRole("button");
    expect(items[1]).toHaveTextContent("s1");
    expect(items[2]).toHaveTextContent("s2");
  });

  it("calls onSelect with the clicked session", async () => {
    mockGetSessions.mockResolvedValue([LIVE]);
    const onSelect = vi.fn();
    render(<SessionList workspace={WORKSPACE} onSelect={onSelect} onBack={() => {}} />);
    await userEvent.click(await screen.findByText("s1"));
    expect(onSelect).toHaveBeenCalledWith(LIVE);
  });

  it("calls onBack when the back button is clicked", async () => {
    mockGetSessions.mockResolvedValue([]);
    const onBack = vi.fn();
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={onBack} />);
    await userEvent.click(screen.getByText("← Workspaces"));
    expect(onBack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- SessionList.test.tsx`
Expected: FAIL — `./SessionList` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/components/SessionList.tsx`:

```tsx
import { useEffect, useState } from "react";
import type { Session, Workspace } from "@atelier/shared";
import { backendClient } from "../lib/backendClient";

export function SessionList({
  workspace,
  onSelect,
  onBack,
}: {
  workspace: Workspace;
  onSelect: (session: Session) => void;
  onBack: () => void;
}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    backendClient
      .getSessions(workspace.id)
      .then((s) => {
        if (!cancelled) setSessions(s);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspace.id]);

  const sorted = [...sessions].sort((a, b) => {
    const aLive = a.exitedAt === null ? 0 : 1;
    const bLive = b.exitedAt === null ? 0 : 1;
    return aLive - bLive;
  });

  return (
    <div className="flex flex-col gap-2 p-4">
      <button
        type="button"
        onClick={onBack}
        className="w-fit font-mono text-xs text-neutral-400 hover:text-neutral-200"
      >
        ← Workspaces
      </button>
      {loading && <p className="font-mono text-sm text-neutral-400">Loading sessions…</p>}
      {!loading && sorted.length === 0 && <p className="font-mono text-sm text-neutral-400">No sessions</p>}
      {!loading && (
        <ul className="flex flex-col gap-1">
          {sorted.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onSelect(s)}
                className="flex w-full items-center gap-2 rounded px-3 py-2 text-left font-mono text-sm text-neutral-200 hover:bg-neutral-800"
              >
                <span className={s.exitedAt === null ? "text-emerald-400" : "text-neutral-500"}>
                  {s.exitedAt === null ? "● live" : "○ exited"}
                </span>
                {s.id}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- SessionList.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/SessionList.tsx apps/web/src/components/SessionList.test.tsx
git commit -m "feat(web): add SessionList view"
```

---

### Task 7: `components/SessionView.tsx`

**Files:**
- Create: `apps/web/src/components/SessionView.tsx`
- Test: `apps/web/src/components/SessionView.test.tsx`

**Interfaces:**
- Consumes: `backendClient`, `BACKEND_URL` from `../lib/backendClient` (Task 2); `PtyWatcher`, `fromBase64` from `../lib/ptyWatch` (Task 3); `Terminal`, `TerminalHandle` from `./Terminal` (Task 4); `PtyWatchMessageSchema` from `@atelier/shared`.
- Produces: `SessionView({ session, onBack }: { session: Session; onBack: () => void })`. Consumed by `App.tsx` (Task 8).

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/components/SessionView.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { SessionView } from "./SessionView";

const mockGetTranscript = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({
  backendClient: { getTranscript: mockGetTranscript },
  BACKEND_URL: "http://localhost:3000",
}));

const mockConnect = vi.hoisted(() => vi.fn());
const mockClose = vi.hoisted(() => vi.fn());
vi.mock("../lib/ptyWatch", () => ({
  PtyWatcher: class {
    connect = mockConnect;
    close = mockClose;
  },
  fromBase64: (b64: string) => new TextEncoder().encode(b64),
}));

const h = vi.hoisted(() => ({ write: vi.fn(), writeln: vi.fn() }));
vi.mock("./Terminal", () => ({
  Terminal: ({ ref }: { ref?: { current: unknown } }) => {
    if (ref) ref.current = { write: h.write, writeln: h.writeln };
    return <div data-testid="terminal" />;
  },
}));

const LIVE = { id: "s1", workspaceId: "w1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null };
const EXITED = {
  id: "s2",
  workspaceId: "w1",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

describe("SessionView", () => {
  beforeEach(() => {
    mockGetTranscript.mockReset().mockResolvedValue([]);
    mockConnect.mockReset().mockResolvedValue(undefined);
    mockClose.mockReset();
  });

  it("fetches the transcript and never opens a watch socket for an exited session", async () => {
    mockGetTranscript.mockResolvedValue([{ ts: "2024-01-01T00:00:01.000Z", data: "aGVsbG8=" }]);
    render(<SessionView session={EXITED} onBack={() => {}} />);
    await waitFor(() => expect(mockGetTranscript).toHaveBeenCalledWith("s2"));
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("opens a watch socket and never fetches a transcript for a live session", async () => {
    render(<SessionView session={LIVE} onBack={() => {}} />);
    await waitFor(() => expect(mockConnect).toHaveBeenCalled());
    expect(mockConnect.mock.calls[0][0]).toBe("ws://localhost:3000/sessions/s1/watch");
    expect(mockGetTranscript).not.toHaveBeenCalled();
  });

  it("calls onBack when the back button is clicked", () => {
    const onBack = vi.fn();
    render(<SessionView session={EXITED} onBack={onBack} />);
    screen.getByText("← Sessions").click();
    expect(onBack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- SessionView.test.tsx`
Expected: FAIL — `./SessionView` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `apps/web/src/components/SessionView.tsx`:

```tsx
import { useEffect, useRef } from "react";
import type { Session } from "@atelier/shared";
import { PtyWatchMessageSchema } from "@atelier/shared";
import { Terminal, type TerminalHandle } from "./Terminal";
import { backendClient, BACKEND_URL } from "../lib/backendClient";
import { PtyWatcher, fromBase64 } from "../lib/ptyWatch";

export function SessionView({ session, onBack }: { session: Session; onBack: () => void }) {
  const termRef = useRef<TerminalHandle>(null);

  useEffect(() => {
    let cancelled = false;

    if (session.exitedAt !== null) {
      backendClient.getTranscript(session.id).then((events) => {
        if (cancelled) return;
        for (const event of events) termRef.current?.write(fromBase64(event.data));
      });
      return () => {
        cancelled = true;
      };
    }

    const watcher = new PtyWatcher();
    const wsUrl = `${BACKEND_URL.replace(/^http/, "ws")}/sessions/${session.id}/watch`;
    watcher.connect(
      wsUrl,
      (raw) => {
        if (cancelled) return;
        const parsed = PtyWatchMessageSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) return;
        const message = parsed.data;
        if (message.type === "backlog") {
          for (const event of message.events) termRef.current?.write(fromBase64(event.data));
        } else if (message.type === "chunk") {
          termRef.current?.write(fromBase64(message.data));
        } else {
          termRef.current?.writeln("\r\n[session ended]");
        }
      },
      () => {
        if (cancelled) return;
        termRef.current?.writeln("\r\n[watch disconnected]");
      },
    );

    return () => {
      cancelled = true;
      watcher.close();
    };
  }, [session.id, session.exitedAt]);

  return (
    <div className="flex h-full flex-col">
      <button
        type="button"
        onClick={onBack}
        className="w-fit p-2 font-mono text-xs text-neutral-400 hover:text-neutral-200"
      >
        ← Sessions
      </button>
      <div className="min-h-0 flex-1">
        <Terminal ref={termRef} />
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- SessionView.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/SessionView.tsx apps/web/src/components/SessionView.test.tsx
git commit -m "feat(web): add SessionView (live watch + transcript replay)"
```

---

### Task 8: Wire `App.tsx` across the three screens

**Files:**
- Modify: `apps/web/src/App.tsx` (replaces the Task 1 placeholder)
- Modify: `apps/web/src/App.test.tsx` (replaces the Task 1 placeholder test)

**Interfaces:**
- Consumes: `WorkspaceList` (Task 5), `SessionList` (Task 6), `SessionView` (Task 7).
- Produces: the real `App` default export — the same import path `main.tsx` already uses (Task 1), now with the full workspaces → sessions → session flow instead of the placeholder.

- [ ] **Step 1: Replace the test file in full**

Replace `apps/web/src/App.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};
const SESSION = {
  id: "s1",
  workspaceId: "w1",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

vi.mock("./components/WorkspaceList", () => ({
  WorkspaceList: ({ onSelect }: { onSelect: (w: typeof WORKSPACE) => void }) => (
    <button onClick={() => onSelect(WORKSPACE)}>select-workspace</button>
  ),
}));
vi.mock("./components/SessionList", () => ({
  SessionList: ({ onSelect, onBack }: { onSelect: (s: typeof SESSION) => void; onBack: () => void }) => (
    <div>
      <button onClick={() => onSelect(SESSION)}>select-session</button>
      <button onClick={onBack}>back-to-workspaces</button>
    </div>
  ),
}));
vi.mock("./components/SessionView", () => ({
  SessionView: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>back-to-sessions</button>,
}));

describe("App", () => {
  it("starts on the workspace list", () => {
    render(<App />);
    expect(screen.getByText("select-workspace")).toBeInTheDocument();
  });

  it("navigates workspaces → sessions → session and back", async () => {
    render(<App />);
    await userEvent.click(screen.getByText("select-workspace"));
    expect(screen.getByText("select-session")).toBeInTheDocument();

    await userEvent.click(screen.getByText("select-session"));
    expect(screen.getByText("back-to-sessions")).toBeInTheDocument();

    await userEvent.click(screen.getByText("back-to-sessions"));
    expect(screen.getByText("select-session")).toBeInTheDocument();

    await userEvent.click(screen.getByText("back-to-workspaces"));
    expect(screen.getByText("select-workspace")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/web test -- App.test.tsx`
Expected: FAIL — `App` still renders the Task 1 placeholder, none of the mocked screen text appears.

- [ ] **Step 3: Replace the implementation in full**

Replace `apps/web/src/App.tsx`:

```tsx
import { useState } from "react";
import type { Session, Workspace } from "@atelier/shared";
import { WorkspaceList } from "./components/WorkspaceList";
import { SessionList } from "./components/SessionList";
import { SessionView } from "./components/SessionView";

type Screen =
  | { name: "workspaces" }
  | { name: "sessions"; workspace: Workspace }
  | { name: "session"; workspace: Workspace; session: Session };

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: "workspaces" });

  if (screen.name === "workspaces") {
    return <WorkspaceList onSelect={(workspace) => setScreen({ name: "sessions", workspace })} />;
  }

  if (screen.name === "sessions") {
    return (
      <SessionList
        workspace={screen.workspace}
        onSelect={(session) => setScreen({ name: "session", workspace: screen.workspace, session })}
        onBack={() => setScreen({ name: "workspaces" })}
      />
    );
  }

  return (
    <SessionView
      session={screen.session}
      onBack={() => setScreen({ name: "sessions", workspace: screen.workspace })}
    />
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @atelier/web test -- App.test.tsx`
Expected: PASS

- [ ] **Step 5: Run the full web test suite and typecheck**

Run: `pnpm --filter @atelier/web test && pnpm --filter @atelier/web typecheck`
Expected: PASS, no errors

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/App.tsx apps/web/src/App.test.tsx
git commit -m "feat(web): wire App across workspace/session/watch screens"
```

---

### Task 9: Manual smoke check

**Files:** none (verification only)

- [ ] **Step 1: Start the backend and the web dev server**

Run (two terminals, or `concurrently`):
```bash
pnpm --filter @atelier/backend dev
pnpm --filter @atelier/web dev
```
Expected: web dev server starts (default Vite port, e.g. `http://localhost:5173`).

- [ ] **Step 2: Exercise the golden path in a browser**

Open the printed URL. Verify:
- The workspace list loads and shows at least one workspace (create one via the desktop app first if the backend DB is empty).
- Clicking a workspace shows its sessions, live ones marked and sorted first.
- Opening a live session (started from the desktop app) streams terminal output in real time.
- Opening an exited session replays its transcript once, with no WebSocket connection (check the browser Network tab).
- The back buttons return to the session list, then the workspace list.

- [ ] **Step 3: Report results**

No commit — this is a verification step. Note any discrepancy against the steps above before considering the plan complete.
