"use client";

import { useLook } from "@/components/LookPicker";
import { SkillCard } from "@/components/SkillCard";
import { SkillFeature } from "@/components/SessionViews";
import { ButtonLink, Note, Page, PageHeader } from "@/components/ui";
import { api, type Skill } from "@/lib/api";
import { skillGroups } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";

/** Skills: everything the robot has been taught, as pictures, grouped by where each stands. */
export default function SkillsPage() {
  const skills = useLoad(api.skills, []);
  const { review, approved, examples } = skillGroups(skills.data ?? []);
  const taught = review.length + approved.length;
  const trial = useLook() !== "current"; // the trial layouts feature one skill and list the rest
  const all = [...approved, ...review, ...examples];

  return (
    <Page>
      <PageHeader title="Skills" line={skills.data && !taught ? "Nothing taught yet. These examples come with every account." : undefined}>
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </PageHeader>
      {skills.error && <Note>{skills.error}</Note>}
      {skills.data?.length === 0 && <p className="text-sm text-muted">No skills yet. Teach the first one.</p>}
      {trial ? (
        <SkillFeature skills={all} />
      ) : (
        <>
          <Group name="Approved" skills={approved} />
          <Group name="Needs review" skills={review} delay={approved.length} />
          <Group name={taught > 0 ? "Examples" : undefined} skills={examples} delay={taught} />
        </>
      )}
    </Page>
  );
}

/** One group of cards under its name and count. Nothing when the group is empty. */
function Group({ name, skills, delay = 0 }: { name?: string; skills: Skill[]; delay?: number }) {
  if (!skills.length) return null;
  return (
    <section className="flex flex-col gap-3">
      {name && (
        <h2 className="text-sm font-semibold">
          {name} <span className="ml-1 font-medium text-muted">{skills.length}</span>
        </h2>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
        {skills.map((skill, i) => (
          <SkillCard key={skill.id} skill={skill} delay={(delay + i) * 60} />
        ))}
      </div>
    </section>
  );
}
