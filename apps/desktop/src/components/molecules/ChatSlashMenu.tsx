import { cn } from "@/lib/utils";
import { SkillBadge } from "@/components/atoms/SkillBadge";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  skills: MergedSkill[];
  activeIndex: number;
  onSelect: (name: string) => void;
};

/** The "/" autocomplete popup — skill discovery only. Selecting a row fills
 * `/skill-name ` into the composer; claude -p itself parses and dispatches
 * the leading "/" once sent (confirmed live 2026-09-09 via an `is_meta: true`
 * / `local_command_source` event), so nothing here sends or interprets the
 * command — this is purely "what's available to type." */
export function ChatSlashMenu({ skills, activeIndex, onSelect }: Props) {
  if (skills.length === 0) {
    return (
      <div className="absolute inset-x-0 bottom-full mb-1 rounded-lg border border-border bg-card px-3 py-2 text-micro text-subtle-foreground shadow-lg">
        No matching skills.
      </div>
    );
  }

  return (
    <div
      role="listbox"
      aria-label="Skills"
      className="absolute inset-x-0 bottom-full mb-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-card py-1 shadow-lg"
    >
      {skills.map((skill, i) => (
        <button
          key={skill.name}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          onClick={() => onSelect(skill.name)}
          className={cn(
            "flex w-full items-start gap-2 px-3 py-1.5 text-left",
            i === activeIndex ? "bg-muted" : "hover:bg-surface-1",
          )}
        >
          <span className="mt-0.5 shrink-0 font-mono text-micro text-primary">/{skill.name}</span>
          <span className="min-w-0 flex-1 truncate text-micro text-subtle-foreground">{skill.description}</span>
          <SkillBadge badge={skill.badge} pluginName={skill.plugin?.plugin} />
        </button>
      ))}
    </div>
  );
}
