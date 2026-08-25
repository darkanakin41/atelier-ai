import { Label } from "@/components/ui/label";
import { Eyebrow } from "@/components/atoms/Eyebrow";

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
  children: React.ReactNode;
};

/** The id FormRow gives its label, derived from htmlFor. Use it as an
 *  aria-labelledby target when the row's control is a group (e.g. AgentPicker)
 *  rather than a single labelable element. */
export function formRowLabelId(htmlFor: string): string {
  return `${htmlFor}-label`;
}

export function FormRow({ label, htmlFor, groupLabel, helper, children }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      {groupLabel ? (
        <Eyebrow as="span" id={formRowLabelId(htmlFor)} tone="field">
          {label}
        </Eyebrow>
      ) : (
        <Eyebrow as={Label} id={formRowLabelId(htmlFor)} htmlFor={htmlFor} tone="field">
          {label}
        </Eyebrow>
      )}
      {children}
      {helper && <p className="font-mono text-micro text-subtle-foreground">{helper}</p>}
    </div>
  );
}
