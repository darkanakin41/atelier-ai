import { useEffect, useCallback } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus, Columns2, Rows2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sidebar } from "@/components/Sidebar";
import { NewWorkspacePage } from "@/components/NewWorkspacePage";
import { SessionPane } from "@/components/SessionPane";
import { buildCommand } from "@/lib/agents";
import { useWorkspaces } from "@/store/workspaces";

function App() {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const loaded = useWorkspaces((s) => s.loaded);
  const load = useWorkspaces((s) => s.load);
  const addSession = useWorkspaces((s) => s.addSession);
  const closeSession = useWorkspaces((s) => s.closeSession);
  const focusSession = useWorkspaces((s) => s.focusSession);
  const setDirection = useWorkspaces((s) => s.setDirection);
  const reorderSessions = useWorkspaces((s) => s.reorderSessions);
  const markExited = useWorkspaces((s) => s.markExited);
  const deactivate = useWorkspaces((s) => s.deactivate);

  useEffect(() => {
    load();
  }, [load]);

  const activeWorkspace = workspaces.find((w) => w.id === activeId);
  const activeLayout = activeId ? layouts[activeId] : undefined;

  const handleShortcut = useCallback(
    (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === "T") {
        if (activeId) addSession(activeId);
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "N") {
        deactivate();
        return true;
      }
      return false;
    },
    [activeId, addSession, deactivate],
  );

  // Catch shortcuts when focus is outside any terminal
  useEffect(() => {
    const handler = (e: KeyboardEvent) => handleShortcut(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleShortcut]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !activeId) return;
    reorderSessions(activeId, String(active.id), String(over.id));
  }

  const isHorizontal = activeLayout?.direction === "horizontal";

  return (
    <main className="flex h-screen bg-background">
      <Sidebar onNewWorkspace={deactivate} />

      <section className="flex flex-1 flex-col overflow-hidden">
        {/* workspace header */}
        <header className="flex items-center justify-between border-b border-border bg-card/60 px-4 py-2">
          <div className="flex items-center gap-3">
            {activeWorkspace ? (
              <>
                <span className="font-mono text-xs font-semibold">{activeWorkspace.name}</span>
                <span className="hidden font-mono text-[10px] text-muted-foreground/50 sm:block">
                  {activeWorkspace.folder}
                </span>
              </>
            ) : (
              <span
                className="font-mono text-[10px] font-semibold tracking-[0.25em] uppercase"
                style={{ color: "var(--amber-dim)" }}
              >
                ATELIER
              </span>
            )}
          </div>

          {activeLayout && (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                title={`Switch to ${isHorizontal ? "vertical" : "horizontal"} split`}
                onClick={() =>
                  activeId &&
                  setDirection(activeId, isHorizontal ? "vertical" : "horizontal")
                }
              >
                {isHorizontal ? (
                  <Rows2 className="size-4" />
                ) : (
                  <Columns2 className="size-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="New session (Ctrl+Shift+T)"
                onClick={() => activeId && addSession(activeId)}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          )}
        </header>

        {/* terminal area */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#050811]">
          {!activeLayout ? (
            loaded ? <NewWorkspacePage /> : (
              <div className="flex h-full w-full items-center justify-center font-mono text-xs text-muted-foreground/30 tracking-widest">
                LOADING…
              </div>
            )
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={activeLayout.sessions.map((s) => s.sessionId)}
                strategy={
                  isHorizontal
                    ? horizontalListSortingStrategy
                    : verticalListSortingStrategy
                }
              >
                <div
                  className={`flex h-full w-full gap-1 p-1 ${isHorizontal ? "flex-row" : "flex-col"}`}
                >
                  {activeLayout.sessions.map((session, index) => {
                    const ws = workspaces.find((w) => w.id === activeId);
                    if (!ws) return null;
                    const cmd = buildCommand(ws.agentId, ws.folder, ws.remoteHost);
                    return (
                      <SessionPane
                        key={session.sessionId}
                        session={session}
                        index={index}
                        isActive={session.sessionId === activeLayout.activeSessionId}
                        workspaceId={activeId!}
                        command={cmd.command}
                        args={cmd.args}
                        cwd={cmd.cwd}
                        onFocus={() => focusSession(activeId!, session.sessionId)}
                        onClose={() => closeSession(activeId!, session.sessionId)}
                        onExit={() => markExited(activeId!, session.sessionId)}
                        onShortcut={handleShortcut}
                      />
                    );
                  })}
                </div>
              </SortableContext>
            </DndContext>
          )}

          {/* background workspace terminals (keep PTYs alive while not active) */}
          {Object.entries(layouts)
            .filter(([wsId]) => wsId !== activeId)
            .map(([wsId, layout]) => {
              const ws = workspaces.find((w) => w.id === wsId);
              if (!ws) return null;
              const cmd = buildCommand(ws.agentId, ws.folder, ws.remoteHost);
              return layout.sessions.map((session) => (
                <div
                  key={session.sessionId}
                  style={{ position: "absolute", visibility: "hidden", pointerEvents: "none", inset: 0 }}
                  aria-hidden
                >
                  <SessionPane
                    session={session}
                    index={0}
                    isActive={false}
                    workspaceId={wsId}
                    command={cmd.command}
                    args={cmd.args}
                    cwd={cmd.cwd}
                    onFocus={() => {}}
                    onClose={() => closeSession(wsId, session.sessionId)}
                    onExit={() => markExited(wsId, session.sessionId)}
                    onShortcut={() => false}
                  />
                </div>
              ));
            })}
        </div>
      </section>
    </main>
  );
}

export default App;
