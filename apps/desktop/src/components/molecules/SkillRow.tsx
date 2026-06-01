import { SkillBadge } from "@/components/atoms/SkillBadge";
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
      className="flex w-full flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left transition-colors hover:bg-muted/40"
    >
      <div className="flex w-full items-center gap-2">
        <span className="truncate font-mono text-[11px] text-foreground">{skill.name}</span>
        <span className="ml-auto">
          <SkillBadge badge={skill.badge} />
        </span>
      </div>
      {skill.description && (
        <span className="line-clamp-1 font-mono text-[9px] text-muted-foreground/50">
          {skill.description}
        </span>
      )}
    </button>
  );
}
