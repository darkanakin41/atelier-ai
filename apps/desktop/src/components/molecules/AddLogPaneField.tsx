import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CommandField } from "@/components/molecules/CommandField";

type Props = {
  onAdd: (command: string) => void;
};

export function AddLogPaneField({ onAdd }: Props) {
  const [draft, setDraft] = useState("");

  const handleSubmit = () => {
    const command = draft.trim();
    if (!command) return;
    onAdd(command);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-1.5">
      <CommandField
        id="add-log-pane-command"
        label="Log pane command"
        value={draft}
        onChange={setDraft}
        placeholder="tail -f build.log"
      />
      <Button size="xs" variant="outline" onClick={handleSubmit} disabled={!draft.trim()}>
        <Play className="size-3" />
        Add log pane
      </Button>
    </div>
  );
}
