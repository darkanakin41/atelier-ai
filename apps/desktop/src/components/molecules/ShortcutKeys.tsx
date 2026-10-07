import { Fragment } from "react";
import { Kbd } from "@/components/atoms/Kbd";
import { chordTokens } from "@/lib/shortcuts";

type Props = {
  keys: readonly string[];
};

function separator(text: string) {
  return <span className="font-mono text-micro text-subtle-foreground">{text}</span>;
}

export function ShortcutKeys({ keys }: Props) {
  return (
    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
      {keys.map((chord, i) => (
        <Fragment key={chord}>
          {i > 0 && separator("/")}
          {chordTokens(chord).map((token, j) => (
            <Fragment key={j}>
              {j > 0 && separator("+")}
              <Kbd>{token}</Kbd>
            </Fragment>
          ))}
        </Fragment>
      ))}
    </span>
  );
}
