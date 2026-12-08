import { Pencil, Trash2 } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import { IconButton } from "@/components/atoms/IconButton";
import { ConnectorAuthChip } from "@/components/molecules/ConnectorAuthChip";
import { connectorTarget, secretNames, type ConnectorDefinition } from "@/lib/connectors";

type Props = {
  connector: ConnectorDefinition;
  changed: boolean;
  onEdit: () => void;
  onRemove: () => void;
};

export function ProfileConnectorRow({ connector, changed, onEdit, onRemove }: Props) {
  const target = connectorTarget(connector);
  return (
    <tr className="h-11 border-b border-border last:border-b-0">
      <td className="px-4 py-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          {connector.name}
          {changed && (
            <Chip tone="info" variant="outline" className="rounded-sm px-1.5 font-mono">
              added
            </Chip>
          )}
        </span>
      </td>
      <td className="max-w-0 px-4 py-2">
        <code className="block truncate font-mono text-xs text-subtle-foreground" title={target}>
          <span className="text-foreground">{connector.transport}</span> · {target}
        </code>
      </td>
      <td className="max-w-0 px-4 py-2">
        <ConnectorAuthChip auth={connector.auth} secrets={secretNames(connector)} />
      </td>
      <td className="w-20 px-2 py-2 text-right whitespace-nowrap">
        <IconButton icon={Pencil} label={`Edit ${connector.name}`} size="sm" onClick={onEdit} />
        <IconButton icon={Trash2} label={`Remove ${connector.name} from the profile`} size="sm" onClick={onRemove} />
      </td>
    </tr>
  );
}
