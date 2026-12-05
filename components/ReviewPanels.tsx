"use client";

import { useState } from "react";
import { StepRows } from "@/components/StepRows";
import { Button, Card, CodeBlock, Tabs, Tag } from "@/components/ui";
import { api, type Goal, type RunEvent, type Simulation, type Skill, type StressResult } from "@/lib/api";
import { describeEvent } from "@/lib/describe";
import { useAction } from "@/lib/hooks";

/** The side panels of the Review screen. Each one shows a different view of the same skill. */

export function SkillPanel({ skill, runningPath, lastGoals }: { skill: Skill; runningPath: string | null; lastGoals?: Goal[] }) {
  const [view, setView] = useState<"Steps" | "Code" | "Intent" | "Goals">("Steps");
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(skill.files, null, 2)], { type: "application/json" }));
    link.download = `${skill.name}-v${skill.version}.skill.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{skill.description}</p>
      <Tabs value={view} options={["Steps", "Code", "Intent", "Goals"] as const} onChange={setView} />
      {view === "Steps" && <StepRows program={skill.program} runningPath={runningPath} />}
      {view === "Code" && <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock>}
      {view === "Intent" && <div className="text-sm leading-relaxed whitespace-pre-wrap">{skill.intent}</div>}
      {view === "Goals" && (
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted">When a run ends, each of these is checked in the simulator. After every place, the same check decides whether to retry.</p>
          <ul className="flex flex-col gap-1.5">
            {(lastGoals ?? skill.goals).map((goal, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className={`size-2 rounded-full ${goal.met === undefined ? "bg-line" : goal.met ? "bg-primary" : "bg-fail"}`} />
                {goal.object.replace(/_/g, " ")} on {goal.on.replace(/[._]/g, " ")}
              </li>
            ))}
          </ul>
          <div>
            <p className="font-medium">If retries run out, Claude may only choose one of:</p>
            <ul className="mt-1 list-disc pl-5 text-muted">
              <li>Pick it up again and retry</li>
              <li>Put it back where it was and skip it</li>
              <li>Stop and call a person</li>
            </ul>
          </div>
        </div>
      )}
      <Button className="self-start" onClick={download}>
        Export the skill folder
      </Button>
    </div>
  );
}

export function EvidencePanel({ skill }: { skill: Skill }) {
  const e = skill.evidence;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <section>
        <h3 className="font-medium">What it was taught from</h3>
        <ul className="mt-1 list-disc pl-5 text-muted">
          <li>{e.video ? `Video: ${e.video}` : "No video"}</li>
          {e.prompt && <li>Prompt: {e.prompt}</li>}
          {e.taught_by && <li>{e.taught_by}</li>}
          <li>{e.keyframes?.length ?? 0} keyframes used</li>
        </ul>
      </section>
      {e.video_checks && Object.keys(e.video_checks).length > 0 && (
        <section>
          <h3 className="font-medium">Checked against the video</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {(["start", "end"] as const).map((moment) => {
              const check = e.video_checks?.[moment];
              return (
                check && (
                  <li key={moment} className="flex items-baseline gap-2">
                    <Tag kind={check.matches ? "motion" : "fail"}>{check.matches ? "pass" : "fail"}</Tag>
                    <span>
                      {moment === "start" ? "Starting scene and the first frame" : "End of the run and the last frame"}
                      {!check.matches && <span className="block whitespace-pre-wrap text-muted">{check.differences}</span>}
                    </span>
                  </li>
                )
              );
            })}
          </ul>
        </section>
      )}
      <section>
        <h3 className="font-medium">Claude&apos;s summary and verdict</h3>
        <p className="mt-1 whitespace-pre-wrap text-muted">{e.verdict ?? "None recorded. This version was not written by the agent loop."}</p>
      </section>
      <p className="text-xs text-muted">Every run of this skill, including Claude&apos;s own test runs, is saved under Runs and can be replayed.</p>
    </div>
  );
}

export function LogPanel({ events }: { events: RunEvent[] }) {
  const lines = events.map(describeEvent).filter((line): line is string => line !== null);
  if (lines.length === 0) return <p className="text-sm text-muted">Press Run, or replay a saved run, to see events here.</p>;
  return (
    <ol className="flex flex-col gap-1 font-mono text-xs">
      {lines.map((line, i) => (
        <li key={i} className={line.startsWith("Failed") || line.startsWith("Stopped") ? "text-fail" : ""}>
          {line}
        </li>
      ))}
    </ol>
  );
}

export function RunsPanel({ runs, current, onReplay, onRerun }: { runs: Simulation[]; current: number | null; onReplay: (id: number) => void; onRerun: (id: number) => void }) {
  if (runs.length === 0) return <p className="text-sm text-muted">No saved runs yet.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {runs.map((run) => (
        <li key={run.id} className={`rounded-control border p-3 text-sm ${run.id === current ? "border-primary" : "border-line"}`}>
          <div className="flex items-center justify-between">
            <span className="font-medium">
              Run {run.id} <span className="font-normal text-muted">· {run.kind === "verification" ? "Claude's test" : "run"}</span>
            </span>
            <span className="text-xs text-muted">{new Date(run.created_at).toLocaleString()}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {run.status}
            {run.result?.score && ` · ${run.result.score.met} of ${run.result.score.total} goals met`} · noise {run.options.policy_noise} · seed {run.options.seed}
          </p>
          <div className="mt-2 flex gap-2">
            <Button className="h-9" disabled={run.status === "running"} onClick={() => onReplay(run.id)}>
              Replay
            </Button>
            <Button className="h-9" disabled={run.status === "running"} onClick={() => onRerun(run.id)}>
              Run again from this start
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StressPanel(props: { skill: Skill; sceneId: number | null; noise: number; setNoise: (n: number) => void }) {
  const [stats, setStats] = useState<StressResult | null>(null);
  const { busy, error, act } = useAction();
  const runMany = () => act(async () => setStats(await api.stress({ skill_id: props.skill.id, scene_id: props.sceneId ?? undefined, policy_noise: props.noise })));
  const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;
  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="text-xs text-muted">
        Steps tagged as learned are done by a simulated learned policy: a scripted stand-in for an action model such as π0, which lets go a little off target. The physics is real, so a bad placement can topple a stack. These numbers show the mechanism and say nothing about real action models.
      </p>
      <label className="flex flex-col gap-2 font-medium">
        Policy noise: {props.noise.toFixed(2)}
        <input type="range" min={0} max={2} step={0.1} value={props.noise} onChange={(e) => props.setNoise(Number(e.target.value))} className="accent-primary" />
      </label>
      <Button disabled={busy} onClick={() => void runMany()}>
        {busy ? "Running 10 times each way…" : "Run 10 times each way"}
      </Button>
      {error && <p className="text-fail">{error}</p>}
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ["With checks and retries", stats.with_checks],
              ["Bare learned policy", stats.without_checks],
            ] as const
          ).map(([label, score]) => (
            <Card key={label} className="p-3">
              <p className="text-xs text-muted">{label}</p>
              <p className="text-2xl font-semibold" data-testid="stress-met">
                {percent(score.met, score.total)}
              </p>
              <p className="text-xs text-muted">of goals met</p>
              <p className="mt-2 text-xs text-muted">
                {score.perfect_runs} of {stats.runs} runs met every goal
              </p>
            </Card>
          ))}
        </div>
      )}
      <p className="text-xs text-muted">The noise setting also applies to the next run you start with Run.</p>
    </div>
  );
}
