"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight, LifeBuoy, Loader2, Play, RotateCcw, Square, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { StepRows } from "@/components/StepRows";
import { Prose, sections } from "@/components/Prose";
import { Button, Card, CodeBlock, Disclosure, Note, Row, Section, Tag } from "@/components/ui";
import { api, type Goal, type RunEvent, type Simulation, type Skill, type StressResult } from "@/lib/api";
import { brokenBy, describeEvent, describeGoal, goalDetail, recoveryStory, words } from "@/lib/describe";
import { useAction } from "@/lib/hooks";

/**
 * The side panel of the Review screen: the four things a reviewer checks before approving, one line each.
 * One line is open at a time and says its answer in a sentence or two. A long list (steps, goals, runs, the log)
 * opens from a line under it and takes the panel until you go back.
 */

/** The lists behind the checklist. One at a time has the panel. */
export type Detail = "Steps" | "What Reenact understood" | "Goals" | "Runs" | "Log" | "Stress test";

type Props = {
  skill: Skill;
  /** Every saved run, newest first, and the newest one of this version that has ended. */
  runs: Simulation[];
  latest?: Simulation;
  /** The run on the stage, if there is one: its id, its events so far, whether it is still going. */
  current: number | null;
  events: RunEvent[];
  running: boolean;
  runningPath: string | null;
  within?: string[];
  /** The goals as the run on the stage left them. */
  lastGoals?: Goal[];
  sceneId: number | null;
  noise: number;
  setNoise: (n: number) => void;
  detail: Detail | null;
  setDetail: (detail: Detail | null) => void;
  onReplay: (id: number) => void;
  onRerun: (id: number) => void;
  /** Approves the skill. Left out when there is nothing to approve. */
  onApprove?: () => void;
  busy: boolean;
};

const passed = (run: Simulation) => run.status === "completed" && !!run.result && run.result.score.met === run.result.score.total;
const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;

export function ReviewChecklist(props: Props) {
  const { skill, latest, detail, setDetail } = props;
  const [open, setOpen] = useState<string | null>(null); // the line that is open, kept while a list has the panel
  const [code, setCode] = useState(false);
  const [stats, setStats] = useState<StressResult | null>(null);
  const e = skill.evidence;
  const checks = (["start", "end"] as const).flatMap((moment) => (e.video_checks?.[moment] ? [{ moment, ...e.video_checks[moment] }] : []));
  const matches = checks.length ? checks.every((check) => check.matches) : undefined;
  const score = latest?.result?.score;
  const missed = (latest?.result?.goals ?? []).filter((goal) => goal.met === false);
  const broken = brokenBy(skill);
  // A replay also plays, so a run counts as going only until it is saved as ended.
  const live = props.running && !props.runs.some((run) => run.id === props.current && run.status !== "running");
  // The goals of the run on the stage, or else of the latest run, or else as written, not yet checked.
  const goalsOf = props.lastGoals ? props.current : latest?.result ? latest.id : null;
  const goals = props.lastGoals ?? latest?.result?.goals ?? skill.goals;
  const line = (label: string) => ({ label, open: open === label, onOpen: (is: boolean) => setOpen((was) => (is ? label : was === label ? null : was)) });

  if (detail)
    return (
      <div className="flex flex-1 flex-col lg:overflow-hidden" data-testid="detail">
        <div className="flex min-h-12 items-center gap-1 border-y border-line px-3 text-sm font-semibold">
          <Button variant="ghost" size="icon-sm" aria-label="Back to the checklist" onClick={() => setDetail(null)}>
            <ChevronLeft className="size-4" />
          </Button>
          <h2 className="flex-1">{detail}</h2>
          {detail === "Steps" && (
            <Button variant="ghost" size="sm" aria-pressed={code} onClick={() => setCode(!code)}>
              {code ? "Show the steps" : "Show the code"}
            </Button>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-4 p-5 lg:overflow-y-auto">
          {detail === "Steps" && (
            <>
              {code ? <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock> : <StepRows program={skill.program} runningPath={props.runningPath} within={props.within} />}
              <p className="text-sm text-muted">If retries run out, Reenact may only pick it up again and retry, put it back where it was and skip it, or stop and call a person.</p>
            </>
          )}
          {detail === "What Reenact understood" && <Understood skill={skill} />}
          {detail === "Goals" && (
            <>
              <ul data-testid="goals">
                {goals.map((goal, i) => (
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
              <p className="text-sm text-muted">
                {goalsOf !== null && `As run ${goalsOf} left them. `}Checked in the simulator when a run ends, and after every place to decide whether to retry.
              </p>
            </>
          )}
          {detail === "Runs" && <RunsPanel runs={props.runs} current={props.current} onReplay={props.onReplay} onRerun={props.onRerun} />}
          {detail === "Log" && <LogPanel events={props.events} />}
          {detail === "Stress test" && <StressPanel skill={skill} sceneId={props.sceneId} noise={props.noise} setNoise={props.setNoise} stats={stats} setStats={setStats} />}
        </div>
      </div>
    );

  return (
    <div className="flex flex-1 flex-col lg:overflow-hidden">
      <div className="flex-1 px-5 pb-5 lg:overflow-y-auto" data-testid="checklist">
        <div className="border-t border-line">
          <Line {...line("Understood the task")} lead={<Mark state={e.verdict ? true : undefined} />}>
            {e.prompt && <p className="text-sm">“{e.prompt}”</p>}
            <p className="text-sm text-muted">
              {[e.video ? "Taught from your video." : !e.prompt && "A person wrote this version.", e.keyframes?.length && `Reenact looked at ${e.keyframes.length} frames of it.`, e.taught_by].filter(Boolean).join(" ")}
            </p>
            <More onClick={() => setDetail("Steps")}>See the {skill.program.steps.length} steps</More>
            {(skill.intent || e.verdict) && <More onClick={() => setDetail("What Reenact understood")}>See what Reenact understood</More>}
          </Line>
          <Line {...line("Matches your video")} lead={<Mark state={matches} />} answer={matches === undefined ? "Not checked" : matches ? undefined : "Differs"} fail={matches === false}>
            {checks.length === 0 && <p className="text-sm text-muted">There is no video to check against.</p>}
            {checks.map((check) => (
              <div key={check.moment} className="text-sm text-muted">
                <p className={check.matches ? "" : "text-fail"}>{CHECKS[check.moment][check.matches ? 0 : 1]}.</p>
                {!check.matches && check.differences && (
                  <details>
                    <summary className="cursor-pointer underline-offset-2 hover:underline">What differs</summary>
                    <div className="pt-1">
                      <Prose>{check.differences}</Prose>
                    </div>
                  </details>
                )}
              </div>
            ))}
          </Line>
          <Line
            {...line("Passes in the simulator")}
            lead={live ? <Loader2 className="size-4 animate-spin text-second" /> : <Mark state={skill.retest ? false : latest ? passed(latest) : undefined} />}
            answer={live ? "Running" : skill.retest ? "Run it again" : score ? `${score.met} of ${score.total} goals` : "Not run"}
            fail={!live && (skill.retest || (!!latest && !passed(latest)))}
          >
            {skill.retest && (
              <p className="text-sm text-fail">
                {broken ? `Reenact ran this again after the arm's driver changed, and it did not pass: ${broken}` : "No run has met every goal since the arm's driver last changed. Run it to see that it still works."}
              </p>
            )}
            {latest ? (
              <p className="text-sm text-muted">
                Run {latest.id}, {new Date(latest.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. {outcome(latest, missed)}
              </p>
            ) : (
              <p className="text-sm text-muted">No saved runs yet. Press Run to start one.</p>
            )}
            {latest && <More onClick={() => props.onReplay(latest.id)}>Replay run {latest.id}</More>}
            {props.current !== null && <More onClick={() => setDetail("Log")}>See what happened in run {props.current}</More>}
            <More onClick={() => setDetail("Goals")}>See the {goals.length} goals</More>
            {props.runs.length > 0 && <More onClick={() => setDetail("Runs")}>See all {props.runs.length} runs</More>}
          </Line>
          <Line {...line("Holds up when placing is off")} lead={<Mark state={stats ? stats.with_checks.perfect_runs === stats.runs : undefined} />} answer={stats ? `${percent(stats.with_checks.met, stats.with_checks.total)} of goals` : "Not tested"}>
            <p className="text-sm text-muted">The stress test runs the skill 10 times with checks and 10 times without, with its learned steps made less exact.</p>
            <More onClick={() => setDetail("Stress test")}>Open the stress test</More>
          </Line>
        </div>
      </div>
      {props.onApprove && (
        <div className="border-t border-line p-3">
          <Button variant="primary" className="w-full" disabled={props.running || props.busy} onClick={props.onApprove}>
            Approve
          </Button>
        </div>
      )}
    </div>
  );
}

/** What the latest run came to, in a sentence or two: "The arm would touch the table. Missed: bar 2 on the table, and 2 more." */
function outcome(run: Simulation, missed: Goal[]): string {
  if (passed(run)) return "Every goal was met.";
  const why = run.result?.reason ? `${run.result.reason.replace(/\.$/, "")}.` : !run.result && "It stopped early.";
  const names = missed.slice(0, 2).map(describeGoal).join("; ");
  const which = missed.length === run.result?.score.total ? "No goal was met." : missed.length > 0 && `Missed: ${names}${missed.length > 2 ? `, and ${missed.length - 2} more` : ""}.`;
  return [why, which].filter(Boolean).join(" ");
}

/** One line of the checklist: a mark, what was checked, and its answer. It opens to a sentence and the ways further in. */
function Line({ lead, label, answer, fail, open, onOpen, children }: { lead: ReactNode; label: string; answer?: string; fail?: boolean; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  return (
    <details open={open} onToggle={(e) => onOpen(e.currentTarget.open)} className="group border-b border-line last:border-b-0">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <span className="flex size-5 shrink-0 items-center">{lead}</span>
        <span className="min-w-0 flex-1 font-medium">{label}</span>
        {answer && <span className={`shrink-0 ${fail ? "text-fail" : "text-muted"}`}>{answer}</span>}
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-1 pb-3">{children}</div>
    </details>
  );
}

/** A line that leads to a full list, which takes the panel until you go back. */
function More({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="-mx-2 flex h-9 w-[calc(100%+1rem)] items-center justify-between rounded-control px-2 text-left text-sm text-muted hover:bg-ground hover:text-ink" onClick={onClick}>
      {children}
      <ChevronRight className="size-4" />
    </button>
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

/** What Reenact said when it finished, then what it understood of the task, part by part. */
function Understood({ skill }: { skill: Skill }) {
  const understood = sections(skill.intent ?? "");
  return (
    <div className="flex flex-col gap-6">
      <Section label="Reenact's summary">{skill.evidence.verdict ? <Prose>{skill.evidence.verdict}</Prose> : <p className="text-sm text-muted">None. A person wrote this version.</p>}</Section>
      {understood.length > 0 && (
        <Section label="The task">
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

/** What happened in the run on the stage, one line per event. */
function LogPanel({ events }: { events: RunEvent[] }) {
  const lines = events.map(describeEvent).filter((line): line is string => line !== null);
  if (lines.length === 0) return <p className="text-sm text-muted">Press Run, or replay a saved run, to see events here.</p>;
  return (
    <ol data-testid="log">
      {lines.map((line, i) => {
        const bad = line.startsWith("Failed") || line.startsWith("Stopped");
        return (
          <li key={i}>
            <Row lead={bad ? <X className="size-4 text-fail" /> : i + 1} className={bad ? "text-fail" : ""}>
              {line}
            </Row>
          </li>
        );
      })}
    </ol>
  );
}

/** Every saved run of the skill, newest first, as one line each: did it pass, and what happened. */
function RunsPanel({ runs, current, onReplay, onRerun }: { runs: Simulation[]; current: number | null; onReplay: (id: number) => void; onRerun: (id: number) => void }) {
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

function StressPanel(props: { skill: Skill; sceneId: number | null; noise: number; setNoise: (n: number) => void; stats: StressResult | null; setStats: (stats: StressResult) => void }) {
  const { stats, setStats } = props;
  const { busy, error, act } = useAction();
  const runMany = () => act(async () => setStats(await api.stress({ skill_id: props.skill.id, scene_id: props.sceneId ?? undefined, policy_noise: props.noise })));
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
