import { cn } from "@/lib/utils";
import { SkillBadge } from "@/components/atoms/SkillBadge";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  skill: Pick<MergedSkill, "name" | "description" | "badge">;
  onSelect: (name: string) => void;
};

export function SkillRow({ skill, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={() => onSelect(skill.name)}
      className={cn("flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left transition-colors hover:bg-surface-2", CONSOLE_ROW_DIVIDER)}
    >
      <div className="flex w-full items-center gap-2">
        <TruncatedText value={skill.name} className="font-mono text-xs text-foreground" />
        <span className="ml-auto">
          <SkillBadge badge={skill.badge} />
        </span>
      </div>
      {skill.description && (
        <span className="line-clamp-1 font-mono text-micro text-subtle-foreground">
          {skill.description}
        </span>
      )}
    </button>
  );
}
