"use client";

/* MOCKS ONLY, not for merge: four ways to arrange the Review side panel, opened with ?mock=a|b|c|d. */
import { Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Play, RotateCcw, Square, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Prose, sections } from "@/components/Prose";
import { StepRows } from "@/components/StepRows";
import { Button, Card, Row, Section, Tabs, Tag } from "@/components/ui";
import type { Goal, RunEvent, Simulation, Skill } from "@/lib/api";
import { describeEvent, describeGoal, goalDetail, statusLine } from "@/lib/describe";

export type MockBag = {
  skill: Skill;
  runs: Simulation[];
  events: RunEvent[];
  simId: number | null;
  running: boolean;
  runningPath: string | null;
  lastGoals?: Goal[];
  onReplay: (id: number) => void;
  onApprove: () => void;
};

const passed = (run: Simulation) => run.status === "completed" && !!run.result && run.result.score.met === run.result.score.total;
const when = (run: Simulation) => new Date(run.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Mark({ state }: { state?: boolean | "running" | "stopped" }) {
  if (state === "running") return <Loader2 className="size-4 animate-spin text-second" />;
  if (state === "stopped") return <Square className="size-3.5 text-muted" />;
  if (state === undefined) return <span className="m-0.5 block size-3 rounded-full border-2 border-line" />;
  return state ? <Check className="size-4 text-primary" /> : <X className="size-4 text-fail" />;
}
const runMark = (run: Simulation) => (run.status === "running" ? "running" : run.status === "stopped" ? "stopped" : passed(run));

/** A line that opens: a mark or nothing, a label, a short answer on the right. */
function Fold({ lead, label, answer, tone, open, group, children }: { lead?: ReactNode; label: ReactNode; answer?: ReactNode; tone?: "fail"; open?: boolean; group?: string; children: ReactNode }) {
  return (
    <details open={open} name={group} className="group border-b border-line last:border-b-0">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        {lead !== undefined && <span className="flex size-5 shrink-0 items-center">{lead}</span>}
        <span className="min-w-0 flex-1 font-medium">{label}</span>
        {answer && <span className={`shrink-0 ${tone === "fail" ? "text-fail" : "text-muted"}`}>{answer}</span>}
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

function Goals({ goals }: { goals: Goal[] }) {
  return (
    <ul>
      {goals.map((goal, i) => (
        <li key={i}>
          <Row lead={<Mark state={goal.met} />} detail={goalDetail(goal)}>
            {describeGoal(goal)}
          </Row>
        </li>
      ))}
    </ul>
  );
}

/** The log as the same rows as everything else, not as code. */
function LogRows({ events }: { events: RunEvent[] }) {
  const lines = events.map(describeEvent).filter((line): line is string => line !== null);
  if (!lines.length) return <p className="text-sm text-muted">Press Run, or pick a run, to see what happened.</p>;
  return (
    <ol>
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

/** One run as one quiet line. Press it to replay. The one on screen opens to show what happened. */
function RunLines({ bag }: { bag: MockBag }) {
  if (!bag.runs.length) return <p className="text-sm text-muted">No runs yet. Press Run to start one.</p>;
  return (
    <ul>
      {bag.runs.map((run) => {
        const on = run.id === bag.simId;
        return (
          <li key={run.id} className="border-b border-line last:border-b-0">
            <button type="button" className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-control px-2 py-2.5 text-left text-sm hover:bg-ground" onClick={() => bag.onReplay(run.id)}>
              <span className="flex size-5 shrink-0 items-center">
                <Mark state={runMark(run)} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">Run {run.id}</span>{" "}
                <span className="text-muted">{run.result ? `${run.result.score.met} of ${run.result.score.total} goals` : run.status}</span>{" "}
                {run.kind === "verification" && <Tag>Test run</Tag>}
              </span>
              <span className="shrink-0 text-xs text-muted">{when(run)}</span>
              {on ? <ChevronDown className="size-4 rotate-180 text-muted" /> : <Play className="size-3.5 text-muted" />}
            </button>
            {on && (
              <div className="pb-3 pl-8">
                <LogRows events={bag.events} />
                <Button variant="ghost" size="sm" className="mt-1 -ml-3">
                  <RotateCcw className="size-3.5" />
                  Run again from this start
                </Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Understood({ skill }: { skill: Skill }) {
  const parts = sections(skill.intent ?? "");
  return (
    <div className="flex flex-col gap-3">
      {skill.evidence.prompt && <p className="text-sm">“{skill.evidence.prompt}”</p>}
      {parts[0] && <Prose>{parts[0].body}</Prose>}
    </div>
  );
}

const videoAnswer = (skill: Skill) => {
  const c = skill.evidence.video_checks;
  const all = [c?.start, c?.end].filter(Boolean);
  if (!all.length) return { ok: undefined, text: "Not checked" };
  const ok = all.every((check) => check!.matches);
  return { ok, text: ok ? "Matches" : "Differs" };
};

function VideoChecks({ skill }: { skill: Skill }) {
  const c = skill.evidence.video_checks;
  return (
    <ul>
      {c?.start && <li><Row lead={<Mark state={c.start.matches} />}>{c.start.matches ? "The starting scene matches the start of the video" : "The starting scene differs from the start of the video"}</Row></li>}
      {c?.end && <li><Row lead={<Mark state={c.end.matches} />}>{c.end.matches ? "The run changed what the video changed" : "The run did not change what the video changed"}</Row></li>}
    </ul>
  );
}

const StressStub = () => (
  <div className="flex flex-col gap-3 text-sm">
    <p className="text-muted">Runs the skill 10 times with checks and 10 times without, with the placing made less exact.</p>
    <Button size="sm" className="self-start">Run 10 times each way</Button>
  </div>
);

/** A. One page, folded: no tabs. Every part is one line with its answer; open the one you want. */
function OnePage({ bag }: { bag: MockBag }) {
  const { skill, runs } = bag;
  const goals = bag.lastGoals ?? skill.goals;
  const met = goals.filter((g) => g.met).length;
  const judged = goals.some((g) => g.met !== undefined);
  const video = videoAnswer(skill);
  const done = runs.filter((r) => r.status !== "running");
  const steps = skill.program.steps.length;
  return (
    <div className="flex-1 px-5 pb-5 lg:overflow-y-auto">
      <div className="border-t border-line">
        <Fold label="Steps" answer={`${steps} steps`} open>
          <StepRows program={skill.program} runningPath={bag.runningPath} />
        </Fold>
        <Fold label="Goals" answer={judged ? `${met} of ${goals.length} met` : `${goals.length} goals`} tone={judged && met < goals.length ? "fail" : undefined}>
          <Goals goals={goals} />
        </Fold>
        <Fold label="Your video" answer={video.text} tone={video.ok === false ? "fail" : undefined}>
          <VideoChecks skill={skill} />
        </Fold>
        <Fold label="What Reenact understood">
          <Understood skill={skill} />
        </Fold>
        <Fold label="Runs" answer={done.length ? `${done.filter(passed).length} of ${done.length} passed` : "None yet"}>
          <RunLines bag={bag} />
        </Fold>
        <Fold label="Stress test" answer="Not run">
          <StressStub />
        </Fold>
      </div>
    </div>
  );
}

/** B. Two tabs. Skill is what it will do and why; Runs is everything that happened, with the log inside its run. */
function TwoTabs({ bag }: { bag: MockBag }) {
  const [tab, setTab] = useState<"Skill" | "Runs">(bag.simId === null ? "Skill" : "Runs");
  const { skill } = bag;
  return (
    <>
      <div className="px-5">
        <Tabs value={tab} options={["Skill", "Runs"] as const} onChange={setTab} />
      </div>
      <div className="flex-1 p-5 lg:overflow-y-auto">
        {tab === "Skill" ? (
          <div className="flex flex-col gap-6">
            <Section label="Taught from">
              {skill.evidence.prompt && <p className="text-sm">“{skill.evidence.prompt}”</p>}
              <VideoChecks skill={skill} />
            </Section>
            <Section label="Steps">
              <StepRows program={skill.program} runningPath={bag.runningPath} />
            </Section>
            <Section label="Goals">
              <Goals goals={bag.lastGoals ?? skill.goals} />
            </Section>
            <div className="border-t border-line">
              <Fold label="What Reenact understood">
                <Understood skill={skill} />
              </Fold>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <Section label="Runs">
              <RunLines bag={bag} />
            </Section>
            <Section label="Stress test">
              <StressStub />
            </Section>
          </div>
        )}
      </div>
    </>
  );
}

/** C. The side panel keeps only what the skill is. What happened lives under the scene: see RunBar. */
function SkillOnly({ bag }: { bag: MockBag }) {
  const [tab, setTab] = useState<"Skill" | "Evidence">("Skill");
  const { skill } = bag;
  return (
    <>
      <div className="px-5">
        <Tabs value={tab} options={["Skill", "Evidence"] as const} onChange={setTab} />
      </div>
      <div className="flex-1 p-5 lg:overflow-y-auto">
        {tab === "Skill" ? (
          <div className="flex flex-col gap-6">
            <Section label="Steps">
              <StepRows program={skill.program} runningPath={bag.runningPath} />
            </Section>
            <Section label="Goals">
              <Goals goals={bag.lastGoals ?? skill.goals} />
            </Section>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <Section label="Taught from">
              <Understood skill={skill} />
            </Section>
            <Section label="Checked against the video">
              <VideoChecks skill={skill} />
            </Section>
          </div>
        )}
      </div>
    </>
  );
}

/** C. Under the scene: the run as a track with one piece per step, the line that is happening now, and the other runs to switch to. */
export function RunBar({ bag, total, onStop, onClose }: { bag: MockBag; total: number; onStop: () => void; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const steps: ("ok" | "failed" | "now")[] = [];
  for (const e of bag.events) {
    if (e.type === "step_start" && (e.attempt ?? 1) === 1) steps.push("now");
    if (e.type === "step_ok") steps[steps.length - 1] = "ok";
    if (e.type === "step_failed") steps[steps.length - 1] = "failed";
  }
  const lines = bag.events.map(describeEvent).filter((line): line is string => line !== null);
  const count = Math.max(total, steps.length);
  return (
    <Card className="flex flex-col gap-2.5 p-3 pl-4 shadow-float">
      {open && (
        <div className="max-h-40 overflow-y-auto border-b border-line pb-2">
          <RunLines bag={{ ...bag, simId: null }} />
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" className="-ml-3 text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="font-semibold">Run {bag.simId}</span>
          <ChevronDown className={`size-4 text-muted ${open ? "" : "rotate-180"}`} />
        </Button>
        <p className="min-w-0 flex-1 truncate text-sm text-muted">{statusLine(bag.events)}</p>
        <span className="shrink-0 text-xs text-muted tabular-nums">
          Step {Math.min(steps.length, count)} of {count}
        </span>
        <Button size="sm" onClick={bag.running ? onStop : onClose}>
          {bag.running ? "Stop" : "Close"}
        </Button>
      </div>
      <div className="flex gap-1" role="img" aria-label="Steps of this run">
        {Array.from({ length: count }, (_, i) => (
          <span key={i} title={lines[i]} className={`h-1.5 flex-1 rounded-full ${steps[i] === "ok" ? "bg-primary" : steps[i] === "failed" ? "bg-fail" : steps[i] === "now" ? "bg-second" : "bg-line"}`} />
        ))}
      </div>
      {lines.length > 0 && <p className="truncate text-xs text-muted">Last: {lines[lines.length - 1]}</p>}
    </Card>
  );
}

/** D. A checklist: the questions a reviewer has, each with its answer, each opening to its proof. Approve sits under it. */
function Checklist({ bag }: { bag: MockBag }) {
  const { skill, runs } = bag;
  const c = skill.evidence.video_checks;
  const done = runs.filter((r) => r.status !== "running");
  const best = done.find(passed) ?? done[0];
  const goals = bag.lastGoals ?? best?.result?.goals ?? skill.goals;
  const allMet = !!best && passed(best);
  const steps = skill.program.steps.length;
  return (
    <div className="flex flex-1 flex-col lg:overflow-hidden">
      <div className="flex-1 px-5 pb-5 lg:overflow-y-auto">
        <h3 className="flex h-8 items-center text-xs font-semibold text-muted">Before you approve</h3>
        <div className="border-t border-line">
          <Fold lead={<Mark state={true} />} label="It understood the task" answer={`${steps} steps`}>
            <Understood skill={skill} />
            <div className="mt-3">
              <StepRows program={skill.program} runningPath={bag.runningPath} />
            </div>
          </Fold>
          <Fold lead={<Mark state={c?.start?.matches} />} label="It starts where your video starts" answer={c?.start ? (c.start.matches ? "Matches" : "Differs") : "Not checked"} tone={c?.start?.matches === false ? "fail" : undefined}>
            <p className="text-sm text-muted">{c?.start?.matches ? "The starting scene matches the first frame of your video." : c?.start?.differences || "No video to check against."}</p>
          </Fold>
          <Fold lead={<Mark state={c?.end?.matches} />} label="It ends where your video ends" answer={c?.end ? (c.end.matches ? "Matches" : "Differs") : "Not checked"} tone={c?.end?.matches === false ? "fail" : undefined}>
            <p className="text-sm text-muted">{c?.end?.matches ? "A run changed the table the same way your video did." : c?.end?.differences || "No video to check against."}</p>
          </Fold>
          <Fold lead={<Mark state={best ? allMet : undefined} />} label="It meets its goals in the simulator" answer={best?.result ? `${best.result.score.met} of ${best.result.score.total}` : "Not run"} tone={best && !allMet ? "fail" : undefined} open={bag.simId !== null}>
            <Goals goals={goals} />
            <h4 className="mt-3 flex h-8 items-center text-xs font-semibold text-muted">Runs</h4>
            <RunLines bag={bag} />
          </Fold>
          <Fold lead={<Mark />} label="It holds up when placing is less exact" answer="Not tested">
            <StressStub />
          </Fold>
        </div>
      </div>
      {!skill.approved && (
        <div className="border-t border-line p-3">
          <Button variant="primary" className="w-full" onClick={bag.onApprove}>
            Approve
          </Button>
        </div>
      )}
    </div>
  );
}

/** A line that leads to the full list, which takes over the panel until you go back. */
function More({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="-mx-2 mt-1 flex h-9 w-[calc(100%+1rem)] items-center justify-between rounded-control px-2 text-left text-sm text-muted hover:bg-ground hover:text-ink" onClick={onClick}>
      {children}
      <ChevronRight className="size-4" />
    </button>
  );
}

/** E. The checklist, quieter: four lines, one open at a time, a sentence each. The long lists are one press further, on their own. */
function QuietChecklist({ bag }: { bag: MockBag }) {
  const [detail, setDetail] = useState<null | "Steps" | "Goals" | "Runs">(null);
  const { skill, runs } = bag;
  const video = videoAnswer(skill);
  const done = runs.filter((r) => r.status !== "running");
  const latest = done[0];
  const ok = latest ? passed(latest) : undefined;
  const steps = skill.program.steps.length;
  const missed = (latest?.result?.goals ?? []).filter((g) => g.met === false);
  if (detail)
    return (
      <div className="flex flex-1 flex-col lg:overflow-hidden">
        <div className="flex min-h-12 items-center gap-1 border-y border-line px-3 text-sm font-semibold">
          <Button variant="ghost" size="icon-sm" aria-label="Back" onClick={() => setDetail(null)}>
            <ChevronLeft className="size-4" />
          </Button>
          <h2>{detail}</h2>
        </div>
        <div className="flex-1 p-5 lg:overflow-y-auto">
          {detail === "Steps" && <StepRows program={skill.program} runningPath={bag.runningPath} />}
          {detail === "Goals" && <Goals goals={latest?.result?.goals ?? skill.goals} />}
          {detail === "Runs" && <RunLines bag={bag} />}
        </div>
      </div>
    );
  return (
    <div className="flex flex-1 flex-col lg:overflow-hidden">
      <div className="flex-1 px-5 pb-5 lg:overflow-y-auto">
        <div className="border-t border-line">
          <Fold group="check" lead={<Mark state={true} />} label="Understood the task">
            {skill.evidence.prompt && <p className="text-sm text-muted">From your video and “{skill.evidence.prompt}”</p>}
            <More onClick={() => setDetail("Steps")}>See the {steps} steps</More>
          </Fold>
          <Fold group="check" lead={<Mark state={video.ok} />} label="Matches your video" tone={video.ok === false ? "fail" : undefined}>
            <p className="text-sm text-muted">{video.ok ? "It starts where your video starts and ends where it ends." : video.ok === false ? "The scene or the result differs from your video." : "There is no video to check against."}</p>
          </Fold>
          <Fold group="check" lead={<Mark state={ok} />} label="Passes in the simulator" answer={latest?.result ? `${latest.result.score.met} of ${latest.result.score.total} goals` : "Not run"} tone={ok === false ? "fail" : undefined}>
            {latest ? (
              <>
                <p className="text-sm text-muted">
                  Run {latest.id}, {when(latest)}.{missed.length ? ` Missed: ${missed.map(describeGoal).slice(0, 2).join("; ")}${missed.length > 2 ? `, and ${missed.length - 2} more` : ""}.` : " Every goal was met."}
                </p>
                <More onClick={() => bag.onReplay(latest.id)}>Replay this run</More>
                <More onClick={() => setDetail("Goals")}>See the {latest.result?.score.total} goals</More>
                <More onClick={() => setDetail("Runs")}>See all {done.length} runs</More>
              </>
            ) : (
              <p className="text-sm text-muted">Press Run to try it.</p>
            )}
          </Fold>
          <Fold group="check" lead={<Mark />} label="Holds up when placing is less exact" answer="Not tested">
            <Button size="sm">Run 10 times each way</Button>
          </Fold>
        </div>
      </div>
      {!skill.approved && (
        <div className="border-t border-line p-3">
          <Button variant="primary" className="w-full" onClick={bag.onApprove}>
            Approve
          </Button>
        </div>
      )}
    </div>
  );
}

export function MockPanel({ mock, bag }: { mock: string; bag: MockBag }) {
  if (mock === "e") return <QuietChecklist bag={bag} />;
  if (mock === "a") return <OnePage bag={bag} />;
  if (mock === "b") return <TwoTabs bag={bag} />;
  if (mock === "c") return <SkillOnly bag={bag} />;
  return <Checklist bag={bag} />;
}
