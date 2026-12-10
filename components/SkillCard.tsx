import { CircleCheck } from "lucide-react";
import Link from "next/link";
import type { Skill } from "@/lib/api";
import { brokenBy, isExample, title } from "@/lib/describe";
import { ScenePicture } from "./ScenePicture";
import { StatusPill } from "./ui";

/** `failed` is for a skill that has not passed a test run yet: see neverPassed. */
export function SkillStatus({ skill, failed = false }: { skill: Skill; failed?: boolean }) {
  if (failed) return <StatusPill tone="failed">Did not pass</StatusPill>;
  return <StatusPill tone={skill.approved ? "approved" : "pending"}>{skill.approved ? "Approved" : "Needs review"}</StatusPill>;
}

/** What a gallery card says beside the name: a check once approved, a red line when Reenact ran it again and it did not pass, the next thing to do for one of yours, nothing for an untouched example. */
function Mark({ skill }: { skill: Skill }) {
  if (brokenBy(skill)) return <span className="shrink-0 text-xs font-medium text-fail">Did not pass</span>;
  if (skill.approved)
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-primary-ink">
        <CircleCheck className="size-4 text-primary" aria-hidden />
        Approved
      </span>
    );
  if (isExample(skill)) return null;
  return <span className="shrink-0 rounded-control border border-line px-2.5 py-1 text-xs font-medium">Review</span>;
}

/** One skill in the gallery: its scene, its name and where it stands. */
export function SkillCard({ skill, delay = 0 }: { skill: Skill; delay?: number }) {
  return (
    <Link
      href={`/skills/${skill.id}`}
      style={{ animationDelay: `${delay}ms` }}
      className="group flex animate-rise flex-col overflow-hidden rounded-card border border-line bg-white transition-shadow duration-300 hover:shadow-float"
    >
      <div className="aspect-[16/10] overflow-hidden bg-studio">
        <div className="size-full transition-transform duration-500 ease-out group-hover:scale-[1.03]">
          <ScenePicture sceneId={skill.scene_id} />
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-line p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">{title(skill.name)}</h3>
          <Mark skill={skill} />
        </div>
        <p className="line-clamp-2 text-sm text-muted">{skill.description}</p>
      </div>
    </Link>
  );
}
