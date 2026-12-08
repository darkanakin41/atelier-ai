import { AccountRow } from "@/components/molecules/AccountRow";
import { ManagedAccountsSection } from "@/components/molecules/ManagedAccountsSection";
import { SectionCard } from "@/components/molecules/SectionCard";
import { currentLoginDisplay, errorAccount, readAccount } from "@/lib/claudeAccount";
import { useMachineQuery } from "@/lib/useMachineQuery";
import type { MachineHost } from "@/lib/machineList";

type Props = {
  host?: MachineHost;
  machineName: string;
};

export function MachineAccountsTab({ host, machineName }: Props) {
  const login = useMachineQuery(host, readAccount);
  const account = login.status === "ready" ? login.data : login.status === "error" ? errorAccount(login.error) : null;
  const display = currentLoginDisplay(account);

  return (
    <div className="flex flex-col gap-4">
      <SectionCard title={`Default Claude login on ${machineName}`}>
        <div className="px-2 py-2">
          <AccountRow
            label={machineName}
            dot={display.dot}
            caption="Currently logged in"
            lines={display.lines}
            placeholder={display.placeholder}
            errorTooltip={display.errorTooltip}
          />
        </div>
      </SectionCard>
      <SectionCard title="Managed accounts">
        <div className="px-4 py-3">
          <ManagedAccountsSection host={host} />
        </div>
      </SectionCard>
    </div>
  );
}
