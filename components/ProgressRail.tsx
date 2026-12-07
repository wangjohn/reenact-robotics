"use client";

import { Check, ChevronDown, ChevronRight, Columns2, Eye, Loader2, MessageSquare, Pause, Play, Square, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Skill, TeachingSession } from "@/lib/api";
import { clock, type CheckState, type Compare, type Line, type Progress, type StageView } from "@/lib/progress";
import { AgentLog } from "./AgentLog";
import { StepRows } from "./StepRows";
import { Button, ButtonLink, Card, Tag } from "./ui";

type Props = {
  session: TeachingSession;
  view: Progress;
  /** The newest version of the skill, once one is written: its steps show under "Write the skill". */
  skill: Skill | null;
  /** What the run on the stage is doing right now, for the line of a run in progress. */
  runStatus: string;
  /** The run being replayed on the stage, if any. */
  replaying: number | null;
  onReplay: (run: number, label: string) => void;
  onCompare: (compare: Compare) => void;
  onPicture: (line: Line) => void;
  onStop: () => void;
  /** The open question's card. */
  question: ReactNode;
};

/** The right-hand column: one headline, one live sentence, then the work in stages that open to show their detail. */
export function ProgressRail({ session, view, skill, runStatus, replaying, onReplay, onCompare, onPicture, onStop, question }: Props) {
  const [opened, setOpened] = useState<Record<string, boolean>>({}); // the stages the teacher opened or closed by hand
  const [everything, setEverything] = useState(false);
  const [stopping, setStopping] = useState(false);
  const working = session.status === "working";
  const ready = session.status === "ready";

  return (
    <Card className="flex flex-col lg:w-104 lg:shrink-0 lg:overflow-hidden" data-testid="progress">
      <header className="border-b border-line p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-xl font-semibold">{view.headline}</h1>
          <span className="font-mono text-xs text-muted">{clock(session.elapsed)}</span>
        </div>
        {view.live && (
          <p className="mt-1 text-sm text-muted" data-testid="live">
            {view.live} {view.runIsLive && runStatus && `${runStatus}.`}
          </p>
        )}
        {ready ? (
          <>
            {session.has_video && (
              <div className="mt-3 flex flex-col gap-1">
                <CheckLine moment="start" state={view.checks.start} />
                <CheckLine moment="end" state={view.checks.end} />
                <MovesLine moves={view.moves} />
              </div>
            )}
            <ButtonLink variant="primary" className="mt-4 w-full" href={`/review?skill=${session.skill_id}`}>
              Review the skill
            </ButtonLink>
          </>
        ) : (
          <div className="mt-4 flex gap-1" role="img" aria-label={`Stage ${view.stages.findIndex((s) => s.state !== "done") + 1} of ${view.stages.length}`}>
            {view.stages.map((stage) => (
              <span key={stage.name} className={`h-1 flex-1 rounded-full ${BAR[stage.state]}`} />
            ))}
          </div>
        )}
      </header>

      <div className="flex flex-1 flex-col gap-5 p-5 lg:overflow-y-auto">
        {everything ? (
          <AgentLog sessionId={session.id} entries={session.log} />
        ) : (
          view.stages.map((stage) => {
            const open = opened[stage.name] ?? (stage.state === "running" || stage.state === "waiting" || stage.state === "stopped");
            return (
              <section key={stage.name} className="flex gap-3" data-testid="stage" data-state={stage.state}>
                <StageMark state={stage.state} />
                <div className="min-w-0 flex-1">
                  <button
                    className="flex min-h-6 w-full items-center gap-2 text-left disabled:cursor-default"
                    aria-expanded={open}
                    disabled={stage.state === "todo"}
                    onClick={() => setOpened({ ...opened, [stage.name]: !open })}
                  >
                    <span className={`flex-1 text-base font-semibold ${stage.state === "todo" ? "text-muted" : ""}`}>{stage.name}</span>
                    {stage.seconds !== null && <span className="font-mono text-xs text-muted">{clock(stage.seconds)}</span>}
                    {stage.state !== "todo" && (open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />)}
                  </button>
                  {stage.summary && <p className="mt-0.5 text-sm text-muted">{stage.summary}</p>}
                  {open && (
                    <div className="mt-3 flex flex-col gap-3">
                      {stage.lines.map((line) => (
                        <LineRow key={line.id} line={line} runStatus={runStatus} selected={line.run !== undefined && line.run === replaying} onReplay={onReplay} onCompare={onCompare} onPicture={onPicture} />
                      ))}
                      {stage.name === "Write the skill" && skill && (
                        <div className="rounded-control border border-line p-1">
                          <StepRows program={skill.program} />
                        </div>
                      )}
                      {(stage.state === "waiting" || stage.state === "running") && question}
                    </div>
                  )}
                </div>
              </section>
            );
          })
        )}
      </div>

      <footer className="flex min-h-14 items-center justify-between gap-2 border-t border-line px-3">
        <Button variant="ghost" size="sm" aria-pressed={everything} onClick={() => setEverything(!everything)}>
          {everything ? "Show the stages" : "Show all activity"}
        </Button>
        {!working ? (
          <ButtonLink variant="ghost" size="sm" href="/teach">
            Teach another skill
          </ButtonLink>
        ) : stopping ? (
          <span className="flex items-center gap-1 text-sm text-muted">
            Stop teaching?
            <Button size="sm" onClick={onStop}>
              Stop
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStopping(false)}>
              Keep going
            </Button>
          </span>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setStopping(true)}>
            Stop
          </Button>
        )}
      </footer>
    </Card>
  );
}

// Tangerine is what is happening now or needs you; green is done.
const BAR: Record<StageView["state"], string> = {
  done: "bg-primary",
  running: "animate-pulse bg-second",
  waiting: "bg-second",
  stopped: "bg-muted",
  todo: "bg-line",
};

function StageMark({ state }: { state: StageView["state"] }) {
  const badge = "grid size-6 shrink-0 place-items-center rounded-full";
  if (state === "done") return <span className={`${badge} bg-primary-soft text-primary-ink`}><Check className="size-3.5" strokeWidth={2.5} /></span>;
  if (state === "running") return <span className={`${badge} bg-second-soft text-second`}><Loader2 className="size-3.5 animate-spin" strokeWidth={2.5} /></span>;
  if (state === "waiting") return <span className={`${badge} bg-second-soft text-second-ink`}><Pause className="size-3.5" strokeWidth={2.5} /></span>;
  if (state === "stopped") return <span className={`${badge} bg-ground text-muted`}><Square className="size-3" strokeWidth={2.5} /></span>;
  return <span className={`${badge} border-2 border-line`} />;
}

function LineRow({ line, runStatus, selected, onReplay, onCompare, onPicture }: { line: Line; runStatus: string; selected: boolean } & Pick<Props, "onReplay" | "onCompare" | "onPicture">) {
  if (line.mark === "words") return <p className="pl-7 text-sm whitespace-pre-wrap text-muted">{line.label}</p>;
  const detail = line.mark === "running" && line.run !== undefined ? runStatus : line.detail;
  return (
    <div className={`flex gap-3 ${selected ? "-m-2 rounded-control bg-ground p-2" : ""}`}>
      <span className="mt-0.5">
        {line.mark === "ok" && <Check className="size-4 text-primary" />}
        {line.mark === "running" && <Loader2 className="size-4 animate-spin text-second" />}
        {line.mark === "failed" && <X className={`size-4 ${line.fixed ? "text-muted" : "text-fail"}`} />}
        {line.mark === "you" && <MessageSquare className="size-4 text-muted" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {line.label} {line.fixed && <Tag>Fixed</Tag>}
        </p>
        {detail && <p className="text-sm text-muted">{detail}</p>}
        {(line.compare || line.picture || (line.mark !== "running" && line.run !== undefined)) && (
          <div className="mt-1 -ml-3 flex">
            {line.mark !== "running" && line.run !== undefined && (
              <Action icon={Play} label="Replay" pressed={selected} onClick={() => onReplay(line.run!, line.label)} />
            )}
            {line.compare && <Action icon={Columns2} label="Compare" onClick={() => onCompare(line.compare!)} />}
            {line.picture && <Action icon={Eye} label="See what it saw" onClick={() => onPicture(line)} />}
          </div>
        )}
      </div>
    </div>
  );
}

/** A small action on a line: it shows that line's evidence on the stage. */
function Action({ icon: Icon, label, pressed, onClick }: { icon: typeof Play; label: string; pressed?: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" className={pressed ? "bg-ground text-ink" : ""} aria-pressed={pressed} onClick={onClick}>
      <Icon className="size-3.5" />
      {label}
    </Button>
  );
}

const CHECK_WORDS: Record<"start" | "end", Record<CheckState, string>> = {
  start: { matches: "matches your first frame", differs: "does not match your first frame yet", checking: "checking your first frame", waiting: "checked when the scene is built" },
  end: { matches: "matches your last frame", differs: "does not match your last frame yet", checking: "checked when this run ends", waiting: "checked after a test run" },
};

/** How many of a run's moves matched the moments of the video that show them, in one line. Nothing when none were checked. */
export function MovesLine({ moves }: { moves: { matches: boolean }[] }) {
  if (!moves.length) return null;
  const matched = moves.filter((m) => m.matches).length;
  return (
    <p className="flex items-start gap-2 text-sm" data-testid="check-moves">
      <span className="mt-0.5">{matched === moves.length ? <Check className="size-4 text-primary" /> : <X className="size-4 text-fail" />}</span>
      <span>
        <span className="font-semibold">Moves</span>{" "}
        <span className="text-muted">
          {matched} of {moves.length} checked match your video
        </span>
      </span>
    </p>
  );
}

/** Whether the simulation matches the video at its start or its end, in one line. */
export function CheckLine({ moment, state }: { moment: "start" | "end"; state: CheckState }) {
  return (
    <p className="flex items-start gap-2 text-sm" data-testid={`check-${moment}`} data-state={state}>
      <span className="mt-0.5">
        {state === "matches" && <Check className="size-4 text-primary" />}
        {state === "differs" && <X className="size-4 text-fail" />}
        {state === "checking" && <Loader2 className="size-4 animate-spin text-second" />}
        {state === "waiting" && <span className="m-0.5 block size-3 rounded-full border-2 border-line" />}
      </span>
      <span>
        <span className="font-semibold">{moment === "start" ? "Start" : "End"}</span> <span className="text-muted">{CHECK_WORDS[moment][state]}</span>
      </span>
    </p>
  );
}
