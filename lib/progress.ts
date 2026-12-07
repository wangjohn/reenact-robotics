/** Turns a teaching session's log into what the progress page shows: four stages, one headline, one live sentence. */
import type { LogEntry, MoveCheck, TeachingSession } from "./api";
import { title } from "./describe";

const STAGES = [
  { name: "Watch the video", headline: "Watching your video", next: "" },
  { name: "Build the scene", headline: "Building the scene", next: "Reenact rebuilds your table in simulation." },
  { name: "Write the skill", headline: "Writing the skill", next: "It writes the steps and the goals to check." },
  { name: "Test in simulation", headline: "Testing the skill", next: "It runs the skill and fixes what fails." },
];

/** The stage each tool belongs to, and the words for it while it runs and once it is done. */
const TOOLS: Record<string, { stage: number; now: string; done: string }> = {
  sample_frames: { stage: 0, now: "Picking frames from your video", done: "Picked frames" },
  look_at_frame: { stage: 0, now: "Looking closely at the video", done: "Looked closely at the video" },
  read_document: { stage: 0, now: "Reading your protocol", done: "Read your protocol" },
  measure_table: { stage: 1, now: "Measuring where things are on the table", done: "Measured the table" },
  build_scene: { stage: 1, now: "Building the scene", done: "Built the scene" },
  look_at_scene: { stage: 1, now: "Looking at the scene", done: "Looked at the scene" },
  write_skill: { stage: 2, now: "Writing the steps and goals", done: "Wrote the skill" },
  run_simulation: { stage: 3, now: "Running the skill", done: "Ran the skill" },
};

/** A check against the video: the video's frame and what to call it, beside the simulation's picture. */
export type Compare = { matches: boolean; differences: string; frame: string; caption: string; image?: string | null };

/** One line inside a stage. `fixed` marks a failure that a later try put right. */
export type Line = {
  id: string;
  mark: "ok" | "running" | "failed" | "you" | "words";
  label: string;
  detail?: string;
  fixed?: boolean;
  /** A test run to show on the stage. */
  run?: number;
  /** The video's frame and the simulation's picture, to show side by side. */
  compare?: Compare;
  /** What Reenact saw of the video at this step: the overview of the whole video, or the moments it looked at closely. */
  picture?: string;
};

export type StageView = {
  name: string;
  state: "done" | "running" | "waiting" | "stopped" | "todo";
  /** One line for a finished stage, or what a coming stage will do. */
  summary: string;
  seconds: number | null;
  lines: Line[];
};

export type CheckState = "matches" | "differs" | "checking" | "waiting";

export type Progress = {
  headline: string;
  live: string;
  stages: StageView[];
  checks: { start: CheckState; end: CheckState };
  /** The moves of the newest test run that were checked against the video, unless the scene or skill changed after it. */
  moves: MoveCheck[];
  /** The test run the stage should show: the newest one, unless the scene or skill changed after it. */
  run: number | null;
  /** That run is still going. */
  runIsLive: boolean;
};

/** "1:12" for 72 seconds. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const ENDED: Record<Exclude<TeachingSession["status"], "working">, string> = {
  ready: "Ready for you to review",
  stopped: "Stopped",
  declined: "Reenact could not learn a skill from this video",
  error: "Something went wrong",
};

const isTool = (e: LogEntry, tool: string, status = "ok") => e.kind === "tool" && e.tool === tool && e.status === status;
const frameWord = (moment: "start" | "end") => (moment === "start" ? "first" : "last");

/** "2 of 3 checked moves match your video." */
export const movesWords = (moves: MoveCheck[]) => `${moves.filter((m) => m.matches).length} of ${moves.length} checked moves match your video.`;

export function progress(session: TeachingSession): Progress {
  const log = session.log;
  // Stages only move forward: a skill rewritten after a failed test is part of testing.
  const first = session.has_video && !session.correction ? 0 : 1;
  let current = first;
  const groups: LogEntry[][] = STAGES.map(() => []);
  for (const entry of log) {
    if (entry.kind === "tool") current = Math.max(current, TOOLS[entry.tool ?? ""]?.stage ?? current);
    groups[current].push(entry);
  }

  const later = (entry: LogEntry, test: (e: LogEntry) => boolean) => log.some((e) => e.id > entry.id && test(e));
  const runs = log.filter((e) => e.kind === "tool" && e.tool === "run_simulation");
  const writes = log.filter((e) => isTool(e, "write_skill"));

  function lines(entry: LogEntry): Line[] {
    const id = String(entry.id);
    if (entry.kind === "question") return [{ id, mark: "you", label: entry.text, detail: `You: ${entry.detail}` }];
    if (entry.kind === "error") return [{ id, mark: "failed", label: entry.text }];
    if (entry.kind === "note") {
      return entry.text.startsWith("You: ") ? [{ id, mark: "you", label: "You said", detail: entry.text.slice(5) }] : [{ id, mark: "words", label: entry.text }];
    }
    // Thinking and the closing line are in "Show all activity". A question is shown by its own line or card.
    if (entry.kind !== "tool" || entry.tool === "ask_teacher") return [];
    const tool = TOOLS[entry.tool ?? ""] ?? { now: entry.text, done: entry.text };
    const n = runs.indexOf(entry) + 1;
    if (entry.status === "running") return [{ id, mark: "running", label: n ? `Run ${n}` : tool.now, run: entry.simulation_id }];
    if (entry.status === "failed") {
      return [{ id, mark: "failed", label: `${tool.now} did not work`, detail: entry.detail?.split("\n")[0], fixed: later(entry, (e) => isTool(e, entry.tool ?? "")) }];
    }
    let line: Line = { id, mark: "ok", label: tool.done, detail: entry.detail };
    if (entry.tool === "sample_frames") line = { id, mark: "ok", label: `Picked ${entry.detail}` };
    if ((entry.tool === "sample_frames" || entry.tool === "look_at_frame") && entry.image) line.picture = entry.image;
    if (entry.tool === "write_skill") {
      const [, name, version] = entry.detail?.match(/^(.*) v(\d+)$/) ?? [];
      line = { id, mark: "ok", label: writes[0] === entry ? "Wrote the skill" : "Changed the skill", detail: name ? `${title(name)}, version ${version}` : entry.detail };
    }
    if (entry.tool === "run_simulation") {
      const fixed = !entry.passed && later(entry, (e) => isTool(e, "run_simulation") && !!e.passed);
      line = { id, mark: entry.passed ? "ok" : "failed", label: `Run ${n} ${entry.passed ? "passed" : "failed"}`, detail: entry.detail, fixed, run: entry.simulation_id };
    }
    // The check against the video belongs to the line that made the scene or ran the skill, and each checked move gets a line below a run.
    const moves = (entry.moves ?? []).map((move) => moveLine(entry, move));
    const check = entry.check;
    if (!check) return [line, ...moves];
    const which = frameWord(check.moment);
    const fixed = later(entry, (e) => e.check?.moment === check.moment && e.check.matches);
    const words = check.matches ? `Matches your ${which} frame.` : `Does not match your ${which} frame. ${check.differences}`;
    return [{ ...line, mark: check.matches ? line.mark : "failed", fixed: line.fixed || (!check.matches && fixed),
              detail: [line.detail && `${line.detail}.`, words].filter(Boolean).join(" "),
              compare: { ...check, caption: `Your video, ${which} frame`, image: entry.image } }, ...moves];
  }

  function moveLine(entry: LogEntry, move: MoveCheck): Line {
    const at = `${move.t.toFixed(1)} s`;
    const fixed = !move.matches && later(entry, (e) => !!e.moves?.some((m) => m.move === move.move && m.matches));
    return { id: `${entry.id}-move-${move.move}`, mark: move.matches ? "ok" : "failed", fixed,
             label: `Move ${move.move} of ${move.of} ${move.matches ? "matches" : "does not match"} your video`,
             detail: [`${title(move.what)}, against your video at ${at}.`, !move.matches && move.differences].filter(Boolean).join(" "),
             compare: { ...move, caption: `Your video at ${at}` } };
  }

  // The newest check of each kind still stands unless the scene or skill changed after it.
  const lastBuild = log.findLast((e) => isTool(e, "build_scene"));
  const lastRun = runs.at(-1);
  const stale = lastRun ? later(lastRun, (e) => isTool(e, "build_scene") || isTool(e, "write_skill")) : true;
  const working = session.status === "working";
  // After ten minutes without an answer Reenact carries on with its best guess, so the question no longer holds it up.
  const waiting = !!session.question && !session.question.assumed;
  const checkState = (entry: LogEntry | undefined, tool: string): CheckState =>
    working && log.some((e) => isTool(e, tool, "running")) ? "checking" : entry?.check ? (entry.check.matches ? "matches" : "differs") : "waiting";
  const checks = { start: checkState(lastBuild, "build_scene"), end: checkState(stale ? undefined : lastRun, "run_simulation") };
  const moves = (!stale && lastRun?.moves) || [];

  const summaries = [
    session.keyframes.length ? `${session.keyframes.length} frames from your video.` : "",
    [lastBuild?.detail && `${title(lastBuild.detail)}.`, checks.start === "matches" && "Matches your first frame."].filter(Boolean).join(" "),
    writes.length ? `${lines(writes.at(-1)!)[0].detail}.` : "",
    [runs.length && `${runs.length} ${runs.length === 1 ? "run" : "runs"}.`, moves.length && movesWords(moves), checks.end === "matches" && "Matches your last frame."].filter(Boolean).join(" "),
  ];

  const starts = groups.map((group, i) => (i === first ? 0 : (group[0]?.t ?? null)));
  const stages = STAGES.map((stage, i): StageView => {
    const state = i < current || (i === current && session.status === "ready") ? "done" : i > current ? "todo" : working ? (waiting ? "waiting" : "running") : "stopped";
    const end = starts.slice(i + 1).find((t) => t !== null) ?? session.elapsed;
    return {
      name: stage.name,
      state,
      summary: state === "done" ? summaries[i] : state === "todo" ? stage.next : "",
      seconds: state === "done" && starts[i] !== null && log[0]?.t !== undefined ? Math.max(0, Math.round(end - starts[i]!)) : null,
      lines: groups[i].flatMap(lines),
    };
    // A stage that never happened is left out: no video to watch, or work that ended early.
  }).filter((stage, i) => (i >= first || stage.lines.length > 0) && !(stage.state === "todo" && !working));

  const running = log.findLast((e) => e.kind === "tool" && e.status === "running");
  const live = !working
    ? session.status === "ready" ? (lastRun?.passed ? `It passed its last test run: ${lastRun.detail}.` : "Look it over before you approve it.") : ""
    : waiting
      ? "One answer needed before it goes on."
      : running
        ? `${runs.includes(running) ? `Run ${runs.indexOf(running) + 1}` : (TOOLS[running.tool ?? ""]?.now ?? running.text)}.`
        : "Thinking about the next step.";

  return {
    headline: working ? (waiting ? "Reenact has a question" : STAGES[current].headline) : ENDED[session.status as keyof typeof ENDED],
    live,
    stages,
    checks,
    moves,
    run: stale ? null : (lastRun?.simulation_id ?? null),
    runIsLive: !stale && lastRun?.status === "running",
  };
}
