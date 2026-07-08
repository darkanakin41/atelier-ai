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
