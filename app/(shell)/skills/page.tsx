"use client";

import { SkillCard } from "@/components/SkillCard";
import { ButtonLink, Note, Page, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { isExample } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4";

/** Skills: everything the robot has been taught, as pictures. One skill of your own gets the page to itself. */
export default function SkillsPage() {
  const skills = useLoad(api.skills, []);
  const all = skills.data ?? [];
  const mine = all.filter((skill) => !isExample(skill)).reverse(); // taught here, newest first
  const examples = all.filter(isExample);
  const alone = mine.length === 1 ? mine[0] : all.length === 1 ? all[0] : null;

  return (
    <Page>
      <PageHeader title="Skills" line={skills.data && !mine.length ? "Nothing taught yet. These examples come with every account." : undefined}>
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </PageHeader>
      {skills.error && <Note>{skills.error}</Note>}
      {skills.data?.length === 0 && <p className="text-sm text-muted">No skills yet. Teach the first one.</p>}
      {alone ? <SkillCard skill={alone} large /> : mine.length > 0 && <div className={GRID}>{mine.map((skill, i) => <SkillCard key={skill.id} skill={skill} delay={i * 60} />)}</div>}
      {examples.length > 0 && examples[0] !== alone && (
        <section className="flex flex-col gap-3">
          {mine.length > 0 && <h2 className="text-sm font-medium text-muted">Examples</h2>}
          <div className={GRID}>
            {examples.map((skill, i) => (
              <SkillCard key={skill.id} skill={skill} delay={(mine.length + i) * 60} />
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}
