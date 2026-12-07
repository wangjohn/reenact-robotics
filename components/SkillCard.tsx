import Link from "next/link";
import type { Skill } from "@/lib/api";
import { isExample, title } from "@/lib/describe";
import { ScenePicture } from "./ScenePicture";
import { StatusPill } from "./ui";

export function SkillStatus({ skill }: { skill: Skill }) {
  return <StatusPill tone={skill.approved ? "approved" : "pending"}>{skill.approved ? "Approved" : "Needs review"}</StatusPill>;
}

/** One skill in the gallery: its scene, its name and, for one taught here, where it stands. `large` is for a skill shown on its own. */
export function SkillCard({ skill, large = false, delay = 0 }: { skill: Skill; large?: boolean; delay?: number }) {
  return (
    <Link
      href={`/review?skill=${skill.id}`}
      style={{ animationDelay: `${delay}ms` }}
      className="group flex animate-rise flex-col overflow-hidden rounded-card border border-line bg-white transition-shadow duration-300 hover:shadow-float"
    >
      <div className={`overflow-hidden bg-studio ${large ? "h-80" : "aspect-[16/10]"}`}>
        <div className="size-full transition-transform duration-500 ease-out group-hover:scale-[1.03]">
          <ScenePicture sceneId={skill.scene_id} />
        </div>
      </div>
      <div className={`flex flex-col gap-2 border-t border-line ${large ? "p-5" : "p-4"}`}>
        <div className="flex items-center justify-between gap-3">
          <h3 className={`font-semibold ${large ? "text-base" : "text-sm"}`}>{title(skill.name)}</h3>
          {!isExample(skill) && <SkillStatus skill={skill} />}
        </div>
        <p className="line-clamp-2 text-sm text-muted">{skill.description}</p>
      </div>
    </Link>
  );
}
