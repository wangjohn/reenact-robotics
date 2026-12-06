"use client";

import { SkillCard } from "@/components/SkillCard";
import { ButtonLink, Note } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4";

/** Skills: everything the robot has been taught, as pictures. One skill of your own gets the page to itself. */
export default function SkillsPage() {
  const skills = useLoad(api.skills, []);
  const all = skills.data ?? [];
  const mine = all.filter((skill) => skill.session_id !== null && !skill.evidence.recorded).reverse(); // taught here, newest first
  const examples = all.filter((skill) => skill.session_id === null || skill.evidence.recorded); // written by hand, shipped with the app
  const alone = mine.length === 1 ? mine[0] : all.length === 1 ? all[0] : null;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Skills</h1>
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </div>
      {skills.error && <Note>{skills.error}</Note>}
      {skills.data?.length === 0 && <p className="text-sm text-muted">No skills yet. Teach the first one.</p>}
      {alone ? <SkillCard skill={alone} large /> : mine.length > 0 && <div className={GRID}>{mine.map((skill, i) => <SkillCard key={skill.id} skill={skill} delay={i * 60} />)}</div>}
      {examples.length > 0 && examples[0] !== alone && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted">{mine.length ? "Examples" : "Nothing taught yet. These examples come with the app."}</h2>
          <div className={GRID}>
            {examples.map((skill, i) => (
              <SkillCard key={skill.id} skill={skill} delay={(mine.length + i) * 60} />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
