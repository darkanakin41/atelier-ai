import { RotateCcw } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { IconButton } from "@/components/atoms/IconButton";
import { ModifiedBadge } from "@/components/atoms/ModifiedBadge";

type Props = {
  label: string;
  htmlFor: string;
  /** Set when the row's content is a widget group rather than a single
   *  labelable control (e.g. AgentPicker's radiogroup). Renders a plain
   *  heading with an id instead of a <label for> that would point at a
   *  non-labelable element — pass that id via formRowLabelId(htmlFor) to
   *  the group's aria-labelledby. */
  groupLabel?: boolean;
  /** Optional helper text rendered under the control, explaining the setting. */
  helper?: string;
  /** Set when the value differs from its default — shows the modified badge
   *  and, with onReset, a reset affordance. */
  modified?: boolean;
  onReset?: () => void;
  children: React.ReactNode;
};

/** The id FormRow gives its label, derived from htmlFor. Use it as an
 *  aria-labelledby target when the row's control is a group (e.g. AgentPicker)
 *  rather than a single labelable element. */
export function formRowLabelId(htmlFor: string): string {
  return `${htmlFor}-label`;
}

export function FormRow({ label, htmlFor, groupLabel, helper, modified, onReset, children }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {groupLabel ? (
            <Eyebrow as="span" id={formRowLabelId(htmlFor)} tone="field">
              {label}
            </Eyebrow>
          ) : (
            <Eyebrow as={Label} id={formRowLabelId(htmlFor)} htmlFor={htmlFor} tone="field">
              {label}
            </Eyebrow>
          )}
          {modified && <ModifiedBadge />}
        </div>
        {modified && onReset && (
          <IconButton icon={RotateCcw} label={`Reset ${label}`} size="sm" onClick={onReset} />
        )}
      </div>
      {children}
      {helper && <p className="font-mono text-xs text-subtle-foreground">{helper}</p>}
    </div>
  );
}
