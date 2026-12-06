"use client";

import { useState } from "react";
import { BenchView } from "@/components/BenchView";
import { SkillStatus } from "@/components/SkillCard";
import { Button, ButtonLink, Card, Note } from "@/components/ui";
import { api, type Skill } from "@/lib/api";
import { statusLine, title } from "@/lib/describe";
import { useAction, useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";

const STEPS = [
  ["You show", "A short video of the task and a sentence about what matters."],
  ["Reenact works", "It asks about anything unclear, writes the skill and tests it in simulation."],
  ["You review", "Watch it run, read the steps, then approve it or ask for a change."],
];

/** Home: the robot, and the last skill you taught it. Before the first skill, how to teach one. */
export default function HomePage() {
  const skills = useLoad(api.skills, []);
  if (skills.error) {
    return (
      <main className="mx-auto flex w-full max-w-5xl flex-col items-start gap-4 px-6 py-10">
        <Note>{skills.error}</Note>
        <ButtonLink href="/teach">Teach a skill</ButtonLink>
      </main>
    );
  }
  if (!skills.data) return null;
  const latest = skills.data.findLast((skill) => skill.session_id !== null && !skill.evidence.recorded); // examples are not yours
  return latest ? <Latest key={latest.id} skill={latest} /> : <FirstVisit />;
}

function Latest({ skill }: { skill: Skill }) {
  const { busy, error, act } = useAction();
  const [runId, setRunId] = useState<number | null>(null);
  const player = useSimulationPlayer(runId, skill.scene_id);
  const watch = () => act(async () => setRunId((await api.startSimulation({ skill_id: skill.id })).id));

  return (
    <main className="mx-auto flex w-full max-w-5xl animate-rise flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Latest skill</h1>
        <ButtonLink href="/teach" variant="primary">
          Teach a skill
        </ButtonLink>
      </div>
      <Card className="overflow-hidden">
        <div className="h-[min(56dvh,460px)] bg-ground">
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
            <ButtonLink href={`/review?skill=${skill.id}`} variant="primary">
              {skill.approved ? "Open" : "Review"}
            </ButtonLink>
          </div>
        </div>
      </Card>
      {(error ?? player.error) && <Note>{error ?? player.error}</Note>}
    </main>
  );
}

function FirstVisit() {
  const scenes = useLoad(api.scenes, []);
  const sceneId = scenes.data?.[0]?.id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);
  return (
    <main className="mx-auto flex w-full max-w-5xl animate-rise flex-col gap-6 px-6 py-10">
      <div>
        <h1 className="text-2xl font-semibold">Your robot is ready</h1>
        <p className="mt-1 text-sm text-muted">You start with a robot arm in simulation. Show it a task and watch it do the same.</p>
      </div>
      <Card className="overflow-hidden">
        <div className="h-[min(50dvh,400px)] bg-ground">{sceneId && <BenchView sceneId={sceneId} poses={poses} interactive={false} />}</div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line p-5">
          <div className="flex min-w-60 flex-1 flex-col gap-1">
            <h2 className="text-base font-semibold">UR5e in simulation</h2>
            <p className="text-sm text-muted">It has not learned a skill from you yet.</p>
          </div>
          <div className="flex gap-2">
            <ButtonLink href="/skills">See the examples</ButtonLink>
            <ButtonLink href="/teach" variant="primary">
              Teach your first skill
            </ButtonLink>
          </div>
        </div>
      </Card>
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
    </main>
  );
}
