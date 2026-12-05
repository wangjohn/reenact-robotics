"use client";

import { useState } from "react";
import { StepRows } from "@/components/StepRows";
import { Button, Card, CodeBlock, Tabs } from "@/components/ui";
import { api, type RunEvent, type Simulation, type Skill, type StressResult } from "@/lib/api";
import { describeEvent } from "@/lib/describe";
import { useAction } from "@/lib/hooks";

/** The side panels of the Review screen. Each one shows a different view of the same skill. */

export function SkillPanel({ skill, runningPath }: { skill: Skill; runningPath: string | null }) {
  const [view, setView] = useState<"Steps" | "Code" | "Intent" | "Checks">("Steps");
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
      <Tabs value={view} options={["Steps", "Code", "Intent", "Checks"] as const} onChange={setView} />
      {view === "Steps" && <StepRows program={skill.program} runningPath={runningPath} />}
      {view === "Code" && <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock>}
      {view === "Intent" && <div className="text-sm leading-relaxed whitespace-pre-wrap">{skill.intent}</div>}
      {view === "Checks" && (
        <div className="flex flex-col gap-4 text-sm">
          <ul className="flex flex-col gap-2">
            {skill.checks.map((check) => (
              <li key={check.name}>
                <span className="font-mono text-xs">{check.name}</span>
                <span className="block text-muted">{check.description}</span>
              </li>
            ))}
          </ul>
          <div>
            <p className="font-medium">If retries run out, Claude may only choose one of:</p>
            <ul className="mt-1 list-disc pl-5 text-muted">
              <li>Retry the step</li>
              <li>Re-grasp and retry</li>
              <li>Return the tube and skip it</li>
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
              Run {run.id} <span className="font-normal text-muted">· {run.kind === "verification" ? "Claude's test" : run.options.dynamics ? "physics" : "kinematic"}</span>
            </span>
            <span className="text-xs text-muted">{new Date(run.created_at).toLocaleString()}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {run.status}
            {run.result && ` · ${run.result.score.correct} of ${run.result.score.total} sorted`}
            {run.result && run.result.score.misplaced > 0 && `, ${run.result.score.misplaced} misplaced`} · noise {run.options.policy_noise} · seed {run.options.seed}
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

export function StressPanel(props: { skill: Skill; benchId: number | null; noise: number; setNoise: (n: number) => void; readerSilent: boolean; setReaderSilent: (v: boolean) => void }) {
  const [stats, setStats] = useState<StressResult | null>(null);
  const { busy, error, act } = useAction();
  const runTwenty = () => act(async () => setStats(await api.stress({ skill_id: props.skill.id, bench_id: props.benchId ?? undefined, policy_noise: props.noise })));
  const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;
  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="text-xs text-muted">
        The seating step is a simulated learned policy (a scripted stand-in for an action model such as π0). These numbers show the mechanism and say nothing about real action models.
      </p>
      <label className="flex flex-col gap-2 font-medium">
        Policy noise: {props.noise.toFixed(2)}
        <input type="range" min={0} max={1} step={0.05} value={props.noise} onChange={(e) => props.setNoise(Number(e.target.value))} className="accent-primary" />
      </label>
      <Button disabled={busy} onClick={() => void runTwenty()}>
        {busy ? "Running 20 times…" : "Run 20 times"}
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
              <p className="text-2xl font-semibold" data-testid="stress-misplaced">
                {percent(score.misplaced, score.total)}
              </p>
              <p className="text-xs text-muted">of tubes misplaced</p>
              <p className="mt-2 text-xs text-muted">
                {percent(score.correct, score.total)} sorted, {percent(score.returned, score.total)} safely returned
              </p>
            </Card>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <p className="font-medium">Faults for the next run</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-primary" checked={props.readerSilent} onChange={(e) => props.setReaderSilent(e.target.checked)} />
          The reader gives no reading
        </label>
      </div>
    </div>
  );
}
