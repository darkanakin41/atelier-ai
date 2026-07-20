import { BoardTextField } from "@/components/molecules/BoardTextField";

type Props = {
  id: string;
  value: unknown;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function BoardAssigneeField({ id, value, onChange, placeholder }: Props) {
  return <BoardTextField id={id} label="Assignee" value={value} onChange={onChange} placeholder={placeholder} />;
}
