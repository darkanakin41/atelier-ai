import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { SettingsScreen } from "./SettingsScreen";
import { useSettings } from "@/store/settings";
import { useBackend } from "@/store/backend";
import { useAgentAvailability } from "@/store/agentAvailability";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";

function seedStores() {
  useSettings.setState({
    defaultAgentId: "claude",
    terminalFontSize: 14,
    terminalTheme: "atelier-dark",
    notifications: {
      enabled: true,
      onBlocked: true,
      onDone: true,
      toast: true,
      system: true,
      systemOnlyWhenUnfocused: true,
      sound: false,
    },
    loaded: true,
    load: async () => {},
    update: async () => {},
  });
  useBackend.setState({
    url: "http://localhost:3000",
    online: true,
    setUrl: fn(),
    client: {
      getConnections: fn().mockResolvedValue([]),
      createConnection: fn().mockResolvedValue(undefined),
      deleteConnection: fn().mockResolvedValue(undefined),
      testConnection: fn().mockResolvedValue({ ok: true }),
    } as unknown as ReturnType<typeof useBackend.getState>["client"],
  });
  useAgentAvailability.setState({
    availability: { claude: true },
    checked: true,
    checkAvailability: async () => {},
  });
  mockTauriInvoke({
    read_ssh_hosts: () => [],
    read_local_claude_account: () => ({
      status: "ok",
      email: "me@home.dev",
      organizationName: null,
      displayName: null,
    }),
    read_local_usage: () => ({ days: [], files: [] }),
  });
}

function SettingsScreenHarness({ initialTab }: { initialTab: string }) {
  const [tab, setTab] = useState(initialTab);
  return (
    <div className="relative h-[700px] w-[900px]">
      <SettingsScreen onClose={fn()} activeTab={tab} onTabChange={setTab} />
    </div>
  );
}

const meta = {
  title: "Organisms/SettingsScreen",
  component: SettingsScreen,
  tags: ["autodocs"],
  args: { onClose: fn(), activeTab: "general", onTabChange: fn() },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      seedStores();
      return <Story />;
    },
  ],
} satisfies Meta<typeof SettingsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const General: Story = {
  render: () => <SettingsScreenHarness initialTab="general" />,
};

export const Notifications: Story = {
  render: () => <SettingsScreenHarness initialTab="notifications" />,
};

export const About: Story = {
  render: () => <SettingsScreenHarness initialTab="about" />,
};
