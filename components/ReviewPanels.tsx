"use client";

import { Check, LifeBuoy, Loader2, Play, RotateCcw, Square, X } from "lucide-react";
import { useState } from "react";
import { StepRows } from "@/components/StepRows";
import { Prose, sections } from "@/components/Prose";
import { Button, Card, CodeBlock, Disclosure, Note, Row, Section, Tag } from "@/components/ui";
import { api, type Goal, type RunEvent, type Simulation, type Skill, type StressResult } from "@/lib/api";
import { brokenBy, describeEvent, describeGoal, goalDetail, recoveryStory, words } from "@/lib/describe";
import { useAction } from "@/lib/hooks";

/** The side panels of the Review screen. Each one shows a different view of the same skill. */

export function SkillPanel({ skill, runningPath, within, lastGoals }: { skill: Skill; runningPath: string | null; within?: string[]; lastGoals?: Goal[] }) {
  const [code, setCode] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <Section
        label="Steps"
        action={
          <Button variant="ghost" size="sm" className="-mr-3" aria-pressed={code} onClick={() => setCode(!code)}>
            {code ? "Show the steps" : "Show the code"}
          </Button>
        }
      >
        {code ? <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock> : <StepRows program={skill.program} runningPath={runningPath} within={within} />}
      </Section>
      <Section label="Goals">
        <ul data-testid="goals">
          {(lastGoals ?? skill.goals).map((goal, i) => (
            <li key={i}>
              <Row
                lead={<Mark state={goal.met} />}
                detail={
                  <>
                    {goalDetail(goal)}
                    {goal.out_of_order?.length ? <span className="block text-fail">Done too soon, before the {goal.out_of_order.map((name) => words(name)).join(" and the ")}</span> : null}
                  </>
                }
              >
                {describeGoal(goal)}
              </Row>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">Checked in the simulator when a run ends, and after every place to decide whether to retry.</p>
      </Section>
      <Section label="If retries run out">
        <p className="text-sm text-muted">Reenact may only pick it up again and retry, put it back where it was and skip it, or stop and call a person.</p>
      </Section>
    </div>
  );
}

/** Met, not met, or not checked yet. */
function Mark({ state }: { state?: boolean }) {
  if (state === undefined) return <span className="m-0.5 block size-3 rounded-full border-2 border-line" />;
  return state ? <Check className="size-4 text-primary" aria-label="Met" /> : <X className="size-4 text-fail" aria-label="Not met" />;
}

/** On the stage while a run plays: a step ran out of retries, and which approved recovery was carried out. */
export function RecoveryCard({ events }: { events: RunEvent[] }) {
  const story = recoveryStory(events);
  if (!story) return null;
  return (
    <Card className="flex gap-3 p-3 pr-4 shadow-float" data-testid="recovery">
      <LifeBuoy className="mt-0.5 size-4 shrink-0 text-second" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          Retries ran out {story.forced && <Tag kind="learned">Made to fail</Tag>}
        </p>
        <p className="text-muted">{story.failed}</p>
        <p className="font-medium">{story.chosen ?? "Choosing a recovery…"}</p>
        {story.reason && <p className="text-muted">“{story.reason}”</p>}
        {story.outcome && <p className={story.outcome.includes("stopped") ? "text-fail" : "text-primary-ink"}>{story.outcome}</p>}
      </div>
    </Card>
  );
}

const CHECKS = {
  start: ["The starting scene matches the start of the video", "The starting scene differs from the start of the video"],
  end: ["The run changed what the video changed", "The run did not change what the video changed"],
} as const;

/** Where the skill came from, in the order a reviewer asks: what was it shown, does it match, what does Reenact say, what did it understand. */
export function EvidencePanel({ skill }: { skill: Skill }) {
  const e = skill.evidence;
  const [all, setAll] = useState(false);
  const checks = (["start", "end"] as const).flatMap((moment) => (e.video_checks?.[moment] ? [{ moment, ...e.video_checks[moment] }] : []));
  const frames = e.keyframes?.length;
  const source = [e.video ? "A video" : "", e.prompt ? "this instruction" : ""].filter(Boolean).join(" and ");
  const verdict = (e.verdict ?? "").split(/\n\s*\n/);
  const understood = sections(skill.intent ?? "");
  return (
    <div className="flex flex-col gap-6">
      <Section label="Taught from">
        {e.prompt && <p className="text-sm">“{e.prompt}”</p>}
        <p className="text-sm text-muted">{[source && `${source}.`, frames && `Reenact looked at ${frames} frames of the video.`, e.taught_by].filter(Boolean).join(" ") || "No video."}</p>
      </Section>
      {checks.length > 0 && (
        <Section label="Checked against the video">
          <ul>
            {checks.map((check) => (
              <li key={check.moment}>
                <Row
                  lead={check.matches ? <Check className="size-4 text-primary" aria-label="Pass" /> : <X className="size-4 text-fail" aria-label="Fail" />}
                  detail={
                    !check.matches &&
                    check.differences && (
                      <details>
                        <summary className="cursor-pointer underline-offset-2 hover:underline">What differs</summary>
                        <div className="pt-1">
                          <Prose>{check.differences}</Prose>
                        </div>
                      </details>
                    )
                  }
                >
                  {CHECKS[check.moment][check.matches ? 0 : 1]}
                </Row>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        label="Reenact's summary"
        action={
          verdict.length > 1 && (
            <Button variant="ghost" size="sm" className="-mr-3" aria-pressed={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show all"}
            </Button>
          )
        }
      >
        {skill.retest && (
          <p className="text-sm text-fail">
            {brokenBy(skill)
              ? `This stopped working when the arm's driver changed. Reenact ran it again and it ended with: ${brokenBy(skill)}`
              : "No run has met every goal since the arm's driver last changed. Run it to see that it still works."}
          </p>
        )}
        {e.verdict ? <Prose>{all ? e.verdict : verdict[0]}</Prose> : <p className="text-sm text-muted">None. A person wrote this version.</p>}
      </Section>
      {understood.length > 0 && (
        <Section label="What Reenact understood">
          {understood.length === 1 ? (
            <Prose>{understood[0].body}</Prose>
          ) : (
            <div className="border-t border-line">
              {understood.map((part, i) => (
                <Disclosure key={i} label={part.title || "Overview"} open={i === 0}>
                  <Prose>{part.body}</Prose>
                </Disclosure>
              ))}
            </div>
          )}
        </Section>
      )}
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

/** Every saved run of the skill, newest first, as one line each: did it pass, and what happened. */
export function RunsPanel({ runs, current, onReplay, onRerun }: { runs: Simulation[]; current: number | null; onReplay: (id: number) => void; onRerun: (id: number) => void }) {
  if (runs.length === 0) return <p className="text-sm text-muted">No saved runs yet. Press Run to start one.</p>;
  return (
    <ul className="flex flex-col">
      {runs.map((run) => {
        const score = run.result?.score;
        const passed = run.status === "completed" && !!score && score.met === score.total;
        const word = run.status === "running" ? "running" : run.status === "stopped" ? "stopped" : passed ? "passed" : "failed";
        return (
          <li key={run.id} className={`flex gap-3 border-b border-line py-3 last:border-b-0 ${run.id === current ? "-mx-2 rounded-control border-transparent bg-ground px-2" : ""}`} data-testid="run">
            <span className="mt-0.5">
              {run.status === "running" ? <Loader2 className="size-4 animate-spin text-second" /> : passed ? <Check className="size-4 text-primary" /> : run.status === "stopped" ? <Square className="size-3.5 text-muted" /> : <X className="size-4 text-fail" />}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">
                Run {run.id} {word} {run.kind === "verification" && <Tag>Test run</Tag>} {run.options.slip && <Tag kind="learned">Made to fail</Tag>}
              </p>
              <p className="text-muted" title={`Placement error ${run.options.policy_noise}, seed ${run.options.seed}`}>
                {[score && `${score.met} of ${score.total} goals met.`, new Date(run.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" ")}
              </p>
              <div className="mt-1 -ml-3 flex">
                <Button variant="ghost" size="sm" disabled={run.status === "running"} aria-pressed={run.id === current} onClick={() => onReplay(run.id)}>
                  <Play className="size-3.5" />
                  Replay
                </Button>
                <Button variant="ghost" size="sm" disabled={run.status === "running"} onClick={() => onRerun(run.id)}>
                  <RotateCcw className="size-3.5" />
                  Run again from this start
                </Button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function StressPanel(props: { skill: Skill; sceneId: number | null; noise: number; setNoise: (n: number) => void }) {
  const [stats, setStats] = useState<StressResult | null>(null);
  const { busy, error, act } = useAction();
  const runMany = () => act(async () => setStats(await api.stress({ skill_id: props.skill.id, scene_id: props.sceneId ?? undefined, policy_noise: props.noise })));
  const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p>Some steps are done by a learned model, which is less exact. Here a script stands in for that model. This test runs the skill 10 times with checks and 10 times without.</p>
      <label className="flex flex-col gap-2 font-medium">
        Placement error: {props.noise.toFixed(2)}
        <input type="range" min={0} max={2} step={0.1} value={props.noise} onChange={(e) => props.setNoise(Number(e.target.value))} className="accent-primary" />
      </label>
      <Button disabled={busy} onClick={() => void runMany()}>
        {busy ? "Running 10 times each way…" : "Run 10 times each way"}
      </Button>
      {error && <Note>{error}</Note>}
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ["With checks", stats.with_checks],
              ["Without checks", stats.without_checks],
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
      <p className="text-xs text-muted">The placement error also applies to the next run you start.</p>
    </div>
  );
}
