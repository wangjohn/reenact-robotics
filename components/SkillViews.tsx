"use client";

/** Other ways to draw the Skills page, one per trial layout (components/LookPicker.tsx). The cards of today are in SkillCard.tsx. */
import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { Skill } from "@/lib/api";
import { isExample, title } from "@/lib/describe";
import { ScenePicture } from "./ScenePicture";
import { SkillStatus } from "./SkillCard";
import { ButtonLink, Card, Tag } from "./ui";

const steps = (skill: Skill) => JSON.stringify(skill.program).split('"skill"').length - 1 || skill.goals.length;

/** A strip of counts across the top. */
export function SkillCounts({ skills }: { skills: Skill[] }) {
  const counts = [
    ["Skills", skills.length],
    ["Approved", skills.filter((s) => s.approved).length],
    ["Needs review", skills.filter((s) => !s.approved && !isExample(s)).length],
    ["Examples", skills.filter(isExample).length],
  ] as const;
  return (
    <dl className="grid grid-cols-2 divide-x divide-line rounded-card border border-line bg-white sm:grid-cols-4" data-testid="counts">
      {counts.map(([name, n]) => (
        <div key={name} className="flex flex-col gap-1 px-5 py-4">
          <dt className="text-xs font-semibold text-muted">{name}</dt>
          <dd className="text-3xl font-medium tabular-nums">{n}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A table: one skill a line, with a small picture, what it does, where it stands. */
export function SkillRows({ skills }: { skills: Skill[] }) {
  return (
    <Card className="overflow-hidden" data-testid="rows">
      <div className="grid grid-cols-[1fr_7rem_5rem_9rem] items-center gap-4 border-b border-line px-4 py-2 text-xs font-semibold text-muted max-sm:hidden">
        <span>Skill</span>
        <span>Goals</span>
        <span>Version</span>
        <span>Status</span>
      </div>
      {skills.map((skill) => (
        <Link key={skill.id} href={`/skills/${skill.id}`} className="grid items-center gap-4 border-b border-line px-4 py-2.5 text-sm last:border-b-0 hover:bg-ground sm:grid-cols-[1fr_7rem_5rem_9rem]">
          <span className="flex min-w-0 items-center gap-3">
            <span className="h-10 w-16 shrink-0 overflow-hidden rounded-md bg-studio">
              <ScenePicture sceneId={skill.scene_id} />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 font-medium">
                {title(skill.name)} {isExample(skill) && <Tag>Example</Tag>}
              </span>
              <span className="block truncate text-muted">{skill.description}</span>
            </span>
          </span>
          <span className="text-muted tabular-nums max-sm:hidden">{skill.goals.length} goals</span>
          <span className="text-muted tabular-nums max-sm:hidden">v{skill.version}</span>
          <span>
            <SkillStatus skill={skill} />
          </span>
        </Link>
      ))}
    </Card>
  );
}

/** Large pictures two across, the name written over each. */
export function SkillTiles({ skills }: { skills: Skill[] }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2" data-testid="tiles">
      {skills.map((skill) => (
        <Link key={skill.id} href={`/skills/${skill.id}`} className="group relative aspect-[16/10] overflow-hidden rounded-card bg-studio">
          <div className="size-full transition-transform duration-500 ease-out group-hover:scale-[1.03]">
            <ScenePicture sceneId={skill.scene_id} />
          </div>
          <span className="absolute top-4 right-4">
            <SkillStatus skill={skill} />
          </span>
          <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 bg-linear-to-t from-code/70 to-transparent p-5 pt-16 text-white">
            <span>
              <span className="block text-2xl font-medium tracking-tight">{title(skill.name)}</span>
              <span className="line-clamp-1 text-sm opacity-80">{skill.description}</span>
            </span>
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-white text-code transition-transform group-hover:translate-x-0.5">
              <ArrowRight className="size-5" />
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

/** The newest skill large, with what to do next, and the rest as short lines under it. */
export function SkillFeature({ skills }: { skills: Skill[] }) {
  const [first, ...rest] = skills;
  if (!first) return null;
  return (
    <div className="flex flex-col gap-6" data-testid="feature">
      <Card className="grid overflow-hidden lg:grid-cols-[3fr_2fr]">
        <div className="aspect-[16/10] bg-studio lg:aspect-auto lg:min-h-96">
          <ScenePicture sceneId={first.scene_id} />
        </div>
        <div className="flex flex-col gap-4 p-7">
          <SkillStatus skill={first} />
          <h2 className="text-2xl font-medium tracking-tight">{title(first.name)}</h2>
          <p className="text-sm text-muted">{first.description}</p>
          <dl className="grid grid-cols-3 gap-3 border-y border-line py-4 text-sm">
            {[
              ["Steps", steps(first)],
              ["Goals", first.goals.length],
              ["Version", first.version],
            ].map(([name, n]) => (
              <div key={name}>
                <dt className="text-xs text-muted">{name}</dt>
                <dd className="text-xl font-medium tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-auto flex flex-col gap-2">
            <ButtonLink href={`/skills/${first.id}`} variant="primary" className="w-full">
              {first.approved ? "Open" : "Review and approve"}
            </ButtonLink>
            <ButtonLink href="/teach" className="w-full">
              Teach another
            </ButtonLink>
          </div>
        </div>
      </Card>
      <div className="flex flex-col">
        {rest.map((skill) => (
          <Link key={skill.id} href={`/skills/${skill.id}`} className="group flex items-center gap-4 border-t border-line py-3 text-sm">
            <span className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-studio">
              <ScenePicture sceneId={skill.scene_id} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{title(skill.name)}</span>
              <span className="block truncate text-muted">{skill.description}</span>
            </span>
            <SkillStatus skill={skill} />
            <ArrowUpRight className="size-4 text-muted group-hover:text-ink" />
          </Link>
        ))}
      </div>
    </div>
  );
}
