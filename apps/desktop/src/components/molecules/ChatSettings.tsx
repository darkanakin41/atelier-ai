import { ChatSettingSelect } from "@/components/molecules/ChatSettingSelect";
import { BYPASS_MODE, currentModel, type ChatSetting, type ChatState } from "@/lib/chat";
import { useConfirm } from "@/lib/useConfirm";

type Props = {
  agent: string;
  chat: Pick<ChatState, "options" | "mode" | "model" | "effort">;
  /** The pane is on screen. */
  visible: boolean;
  onChange: (setting: ChatSetting) => void;
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function ChatSettings({ agent, chat: { options, mode, model, effort }, visible, onChange }: Props) {
  const { confirm, confirmDialogJsx } = useConfirm(visible);
  if (!options) return null;
  const chosen = currentModel(options.models, model);

  const changeMode = async (value: string) => {
    const sure =
      value !== BYPASS_MODE ||
      (await confirm({
        title: "Bypass permissions?",
        description: `${agent} will run every command and edit every file without asking, until you change the mode or this session restarts.`,
        confirmLabel: "Bypass permissions",
        destructive: true,
      }));
    if (sure) onChange({ type: "mode", value });
  };

  return (
    <div role="group" aria-label={`${agent} settings`} className="flex flex-wrap items-center gap-0.5">
      <ChatSettingSelect
        label="Permission mode"
        shown={options.modes.find((m) => m.value === mode)?.name ?? mode ?? "Mode"}
        value={mode ?? ""}
        choices={options.modes}
        danger={mode === BYPASS_MODE}
        onChange={(value) => void changeMode(value)}
      />
      {options.models.length > 0 && (
        <ChatSettingSelect
          label="Model"
          shown={chosen?.name ?? model ?? "Model"}
          value={chosen?.value ?? ""}
          choices={options.models}
          onChange={(value) => onChange({ type: "model", value })}
        />
      )}
      {!!chosen?.efforts.length && (
        <ChatSettingSelect
          label="Effort"
          shown={effort ? `${capitalized(effort)} effort` : "Effort"}
          value={effort ?? ""}
          choices={chosen.efforts.map((value) => ({ value, name: capitalized(value), description: "" }))}
          onChange={(value) => onChange({ type: "effort", value })}
        />
      )}
      {confirmDialogJsx}
    </div>
  );
}
