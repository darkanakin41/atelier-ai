import { SessionBar } from "@/components/SessionBar";
import { Terminal } from "@/components/Terminal";
import { AGENTS, useSession } from "@/store/session";

function App() {
  const { folder, agent, sessionKey } = useSession();
  const cfg = AGENTS[agent];
  const ready = sessionKey > 0 && folder;

  return (
    <main className="flex h-screen flex-col bg-background p-4">
      <header className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">Atelier</h1>
          <span className="text-xs text-muted-foreground">phase 1</span>
        </div>
        <SessionBar />
      </header>
      <div className="flex-1 overflow-hidden rounded-lg border border-border bg-[#0a0a0a] p-2">
        {ready ? (
          <Terminal
            key={sessionKey}
            command={cfg.command}
            args={cfg.args}
            cwd={folder}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Pick a folder and click Launch.
          </div>
        )}
      </div>
    </main>
  );
}

export default App;
