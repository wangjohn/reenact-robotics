"use client";

import { SkillCard } from "@/components/SkillCard";
import { ButtonLink, Note, Page, PageHeader } from "@/components/ui";
import { api, type Skill } from "@/lib/api";
import { skillGroups } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";

/** Skills: everything the robot has been taught, as pictures, grouped by where each stands. A skill that is the only one gets the page's width. */
export default function SkillsPage() {
  const skills = useLoad(api.skills, []);
  const { review, approved, examples } = skillGroups(skills.data ?? []);
  const taught = review.length + approved.length;

  return (
    <Page>
      <PageHeader title="Skills" line={skills.data && !taught ? "Nothing taught yet. These examples come with every account." : undefined}>
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </PageHeader>
      {skills.error && <Note>{skills.error}</Note>}
      {skills.data?.length === 0 && <p className="text-sm text-muted">No skills yet. Teach the first one.</p>}
      <Group name="Approved" skills={approved} large={taught === 1} />
      <Group name="Needs review" skills={review} large={taught === 1} delay={approved.length} />
      <Group name={taught > 0 ? "Examples" : undefined} skills={examples} large={!taught && examples.length === 1} delay={taught} />
    </Page>
  );
}

/** One group of cards under its name and count. Nothing when the group is empty. */
function Group({ name, skills, large, delay = 0 }: { name?: string; skills: Skill[]; large: boolean; delay?: number }) {
  if (!skills.length) return null;
  return (
    <section className="flex flex-col gap-3">
      {name && (
        <h2 className="text-sm font-semibold">
          {name} <span className="ml-1 font-medium text-muted">{skills.length}</span>
        </h2>
      )}
      <div className={large ? undefined : "grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4"}>
        {skills.map((skill, i) => (
          <SkillCard key={skill.id} skill={skill} large={large} delay={(delay + i) * 60} />
        ))}
      </div>
    </section>
  );
}
