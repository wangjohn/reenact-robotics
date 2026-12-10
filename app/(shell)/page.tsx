"use client";

import { Play } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BenchView } from "@/components/BenchView";
import { useLook } from "@/components/LookPicker";
import { SkillCard } from "@/components/SkillCard";
import { SkillStatus } from "@/components/SkillCard";
import { Button, ButtonLink, Card, Note, Page, PageHeader } from "@/components/ui";
import { api, type Skill } from "@/lib/api";
import { isExample, statusLine, title } from "@/lib/describe";
import { useAction, useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";
import ShowPage from "./teach/page";

const STEPS = [
  ["You show", "A short video of the task and a sentence about what matters."],
  ["Reenact works", "It asks about anything unclear, writes the skill and tests it in simulation."],
  ["You review", "Watch it run, read the steps, then approve it or ask for a change."],
];

/** Home: the robot, and the last skill you taught it. Before the first skill, how to teach one. */
export default function HomePage() {
  const skills = useLoad(api.skills, []);
  const look = useLook();
  // The Composer layout: Home is the teach box itself, with what has been taught under it.
  if (look === "composer") {
    return (
      <>
        <ShowPage />
        <section className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-6 pb-16">
          <h2 className="text-sm font-semibold">Skills</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">{skills.data?.map((skill) => <SkillCard key={skill.id} skill={skill} />)}</div>
        </section>
      </>
    );
  }
  if (skills.error) {
    return (
      <Page>
        <Note>{skills.error}</Note>
        <ButtonLink href="/teach" className="self-start">
          Teach a skill
        </ButtonLink>
      </Page>
    );
  }
  if (!skills.data) return null;
  const latest = skills.data.findLast((skill) => !isExample(skill)); // examples are not yours
  return latest ? <Latest key={latest.id} skill={latest} /> : <FirstVisit />;
}

function Latest({ skill }: { skill: Skill }) {
  const { busy, error, act } = useAction();
  const [runId, setRunId] = useState<number | null>(null);
  const player = useSimulationPlayer(runId, skill.scene_id);
  const watch = () => act(async () => setRunId((await api.startSimulation({ skill_id: skill.id })).id));

  return (
    <Page>
      <PageHeader title="Latest skill">
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </PageHeader>
      <Card className="overflow-hidden">
        <div className="h-[min(56dvh,460px)] bg-studio">
          <BenchView sceneId={player.simulation?.scene_id ?? skill.scene_id} poses={player.poses} interactive={false} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line p-5">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold">{title(skill.name)}</h2>
              <SkillStatus skill={skill} />
            </div>
            <p className="text-sm text-muted">{runId === null ? skill.description : statusLine(player.events)}</p>
          </div>
          <div className="flex gap-2">
            <Button disabled={busy || player.playing} onClick={() => void watch()}>
              {player.playing ? "Running…" : "Watch it run"}
            </Button>
            <ButtonLink href={`/skills/${skill.id}`} variant="primary">
              {skill.approved ? "Open" : "Review"}
            </ButtonLink>
          </div>
        </div>
      </Card>
      {(error ?? player.error) && <Note>{error ?? player.error}</Note>}
    </Page>
  );
}

function FirstVisit() {
  const recording = useLoad(api.examples, []).data?.recordings[0];
  return (
    <Page>
      <PageHeader title="Welcome to Reenact" line="Show the robot a task once. Reenact turns it into a skill you can read, test and approve." />
      {recording ? <Watch session={recording.session_id} prompt={recording.prompt} /> : <Robot />}
      <div className="flex flex-wrap items-center gap-3">
        <ButtonLink href="/teach" variant="primary">
          Teach your own
        </ButtonLink>
        <span className="text-sm text-muted">
          or try it with{" "}
          <Link href="/teach#examples" className="underline hover:text-ink">
            one of our videos
          </Link>
          .
        </span>
      </div>
      <ol className="grid gap-6 sm:grid-cols-3">
        {STEPS.map(([name, text], i) => (
          <li key={name} className="flex gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">{i + 1}</span>
            <div>
              <h3 className="text-sm font-semibold">{name}</h3>
              <p className="text-sm text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Page>
  );
}

/** A finished session, played back on the progress page: the quickest way to see what Reenact does. */
function Watch({ session, prompt }: { session: number; prompt: string }) {
  return (
    <Link href={`/sessions/${session}?play=1`} className="group grid overflow-hidden rounded-card border border-line bg-white sm:grid-cols-2" data-testid="watch">
      <div className="relative bg-code">
        <video src={api.sessionVideo(session)} muted autoPlay loop playsInline className="aspect-video size-full object-cover opacity-90" />
        <span className="absolute top-1/2 left-1/2 grid size-16 -translate-1/2 place-items-center rounded-full bg-white/95 shadow-float transition group-hover:scale-105">
          <Play className="size-6 fill-primary text-primary" />
        </span>
      </div>
      <div className="flex flex-col justify-center gap-2 p-6 sm:p-8">
        <p className="text-xs font-semibold tracking-wide text-primary uppercase">See how it works · 1 min</p>
        <h2 className="text-xl font-semibold">Watch Reenact learn a skill from a video</h2>
        <p className="text-sm text-muted">&ldquo;{prompt}&rdquo; It watches the video, rebuilds the table in simulation, asks about what is unclear, tests the skill, and hands it to you to review.</p>
      </div>
    </Link>
  );
}

/** The robot at rest, for when no recorded session ships with the app. */
function Robot() {
  const scenes = useLoad(api.scenes, []);
  const sceneId = scenes.data?.[0]?.id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);
  return (
    <Card className="overflow-hidden">
      <div className="h-[min(50dvh,400px)] bg-studio">{sceneId && <BenchView sceneId={sceneId} poses={poses} interactive={false} />}</div>
      <div className="border-t border-line p-5">
        <h2 className="text-base font-semibold">UR5e in simulation</h2>
        <p className="text-sm text-muted">It has not learned a skill from you yet.</p>
      </div>
    </Card>
  );
}
