/** Plain words for program steps and run events. Code is one tap away, not the first thing shown. */
import type { Goal, Program, RunEvent, Scene, Simulation, Skill, Step, Stroke } from "./api";

/** A stored name as a person would say it: "red_bin" is "red bin", "leg1" is "leg 1". */
export const words = (ref = "") => ref.replace(/[._-]/g, " ").replace(/([a-z]{2})(\d)/gi, "$1 $2");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A stored name in plain words: "pen-to-tray" is shown as "Pen to tray". */
export const title = (name: string) => capital(words(name));

/** A thing the teacher dragged on the table, in meters (x to the robot's right, y away from it). */
export type Move = { thing: string; from: [number, number]; to: [number, number] };

const at = ([x, y]: [number, number]) => `x ${x.toFixed(2)} m, y ${y.toFixed(2)} m`;

/** What a drag tells Reenact, in words a person can read and Claude can act on. `scene` is the scene as moved, which says what it landed on. */
export function moveNote(m: Move, scene: Scene): string {
  const on = scene.spec.things.find((t) => t.name === m.thing)?.on;
  return `I moved the ${words(m.thing)} ${on ? `onto the ${words(on)}, at` : "to"} ${at(m.to)} (it was at ${at(m.from)}).`;
}

/** The word shown for each kind of step. */
export const opLabel: Record<Step["op"], string> = {
  pick: "Pick", place: "Place", branch: "Check", push: "Push", draw: "Draw", each: "Repeat", move: "Move", grip: "Grip", wait: "Wait", call: "Routine",
};
const thing = (name = "") => (name === "item" ? "it" : `the ${words(name)}`);

export function describeStep(step: Step): string {
  switch (step.op) {
    case "pick":
      return step.object === "item" ? "Pick it up" : `Pick up ${thing(step.object)}`;
    case "place":
      if (step.on === "table") return `${step.stand ? "Stand it on end" : "Put it down"} on the table`;
      return `${step.stand ? "Stand it on end" : "Put it"} on the ${words(step.on)}`;
    case "push":
      return `Push ${thing(step.object)} ${direction(step.direction ?? 0)}`;
    case "draw":
      return describeDrawing(step.strokes ?? [], words(step.on));
    case "each":
      return `For each of the ${words(step.in)}${step.ordered_by ? `, in order of ${step.ordered_by}` : ""}:`;
    case "move":
      return describeMove(step);
    case "grip":
      return step.close ? "Close the gripper" : `Open the gripper${step.width !== undefined ? ` to ${Math.round(step.width * 1000)} mm` : ""}`;
    case "wait":
      return `Wait ${step.seconds ?? 0} s`;
    case "call": {
      const args = Object.values(step.with ?? {}).map((name) => thing(name));
      return `${title(step.routine ?? "")}${args.length ? `: ${args.join(", ")}` : ""}`;
    }
    case "branch":
      return `If ${(step.if ?? "").replace("item.", "its ").replace("==", "is").replace("!=", "is not").replace(">=", "is at least").replace("<=", "is at most")}`;
  }
}

const progressive: Record<Step["op"], string> = {
  pick: "picking it up", place: "putting it down", branch: "deciding", push: "pushing", draw: "drawing", each: "repeating",
  move: "moving", grip: "gripping", wait: "waiting", call: "running a routine",
};

const cm = (meters: number) => `${Math.round(meters * 1000) / 10} cm`;

/** Where on the table, measured from the robot's base as a person standing at it would say it: "34 cm ahead, 20 cm right". */
const spot = ([x, y]: [number, number]) => [`${cm(Math.abs(y))} ${y < 0 ? "behind" : "ahead"}`, x ? `${cm(Math.abs(x))} ${x > 0 ? "right" : "left"}` : ""].filter(Boolean).join(", ");

/** How far from a thing's center: "2 cm right, 0.5 cm nearer of center". */
const offCenter = ([x, y]: [number, number]) => {
  const parts = [x ? `${cm(Math.abs(x))} ${x > 0 ? "right" : "left"}` : "", y ? `${cm(Math.abs(y))} ${y > 0 ? "farther" : "nearer"}` : ""].filter(Boolean);
  return parts.length ? `${parts.join(", ")} of center` : "";
};

/** The exact numbers behind a step, shown small under its sentence: where, and which way it is turned. */
export function stepDetail(step: Step): string {
  const on = step.op === "place" ? step.on : step.op === "move" ? step.to : undefined;
  return [
    step.offset && on ? (on === "table" ? spot(step.offset) : offCenter(step.offset)) : "",
    step.yaw !== undefined ? `turned ${step.yaw}°` : "",
    step.tilt ? `tilted ${step.tilt}°` : "",
  ].filter(Boolean).join(" · ");
}

/** A low-level move in words, e.g. "Move 5 cm above the basket" or "Move down until it touches something". */
function describeMove(step: Step): string {
  if (step.by) {
    const [x, y, z] = step.by;
    const parts = [x ? `${cm(Math.abs(x))} ${x > 0 ? "right" : "left"}` : "", y ? `${cm(Math.abs(y))} ${y > 0 ? "away" : "nearer"}` : "", z ? `${cm(Math.abs(z))} ${z > 0 ? "up" : "down"}` : ""];
    const how = parts.filter(Boolean).join(", ") || "nowhere";
    return step.until_touch ? `Move ${how} until it touches something` : `Move ${how}`;
  }
  const target = step.to === "table" ? "the table" : thing(step.to);
  const way = step.straight ? "Slide" : "Move";
  const height = step.height ?? 0.05;
  return `${way} ${height ? `${cm(height)} above` : "to"} ${target}`;
}

/** A push direction in words: 0° is the robot's right, 90° away from it. */
function direction(degrees: number): string {
  const names = ["to the right", "away", "to the left", "toward the robot"];
  const quarter = ((Math.round(degrees / 90) % 4) + 4) % 4;
  return Math.abs(degrees - Math.round(degrees / 90) * 90) < 1 ? names[quarter] : `toward ${degrees}°`;
}

/** A draw step in words: what it writes, then how many other lines, e.g. 'Write "Hello!" and draw 2 lines on the paper'. */
function describeDrawing(strokes: Stroke[], sheet: string): string {
  const written = strokes.flatMap((s) => ("text" in s ? [`"${s.text.replace(/\n/g, " / ")}"`] : []));
  const lines = strokes.length - written.length;
  const parts = [written.length ? `Write ${written.join(" and ")}` : "", lines ? `${written.length ? "draw" : "Draw"} ${lines} ${lines === 1 ? "line" : "lines"}` : ""];
  return `${parts.filter(Boolean).join(" and ") || "Draw nothing"} on the ${sheet}`;
}

/** A goal in words, e.g. "Block 1 standing on the table" or "Red block not in the bin". */
export function describeGoal(goal: Goal): string {
  if (goal.fallen) return `${title(goal.object)} knocked over`;
  if (goal.ink) return `Drawing on the ${words(goal.object)}${goal.by ? `, by the ${words(goal.by)}` : ""}`;
  return `${title(goal.object)}${goal.not ? " not" : ""}${goal.stand ? " standing" : ""} on ${goal.on === "table" ? "the table" : words(goal.on)}`;
}

/** The exact numbers behind a goal, shown small under its sentence: where on the table, and what must come first. */
export function goalDetail(goal: Goal): string {
  return [
    goal.on === "table" && goal.offset ? spot(goal.offset) : "",
    goal.after?.length ? `after the ${goal.after.map(words).join(" and the ")}` : "",
  ].filter(Boolean).join(" · ");
}

/** One status line, e.g. "Block 2 of 6 · putting it down · try 2 of 3". */
export function statusLine(events: RunEvent[]): string {
  let item = "";
  let line = "Ready";
  for (const e of events) {
    if (e.type === "item_start") item = `${words(e.item)}, ${(e.index ?? 0) + 1} of ${e.total}`;
    if (e.type === "step_start" && e.op) {
      const tries = (e.attempts ?? 1) > 1 ? ` · try ${e.attempt} of ${e.attempts}` : "";
      line = capital([item, progressive[e.op] + tries].filter(Boolean).join(" · "));
    }
    if (e.type === "escalate") line = capital([item, "choosing a recovery"].filter(Boolean).join(" · "));
    if (e.type === "completed") line = "Finished";
    if (e.type === "stopped") line = `Stopped: ${e.reason}`;
  }
  return line;
}

export function describeEvent(e: RunEvent): string | null {
  switch (e.type) {
    case "item_start":
      return capital(`${words(e.item)}, ${(e.index ?? 0) + 1} of ${e.total}`);
    case "step_start":
    case "item_done":
      return null;
    case "step_ok":
      return `${e.op ? opLabel[e.op] : ""}${e.detail ? `: ${words(e.detail)}` : ""}`;
    case "step_failed":
      return `Failed, try ${e.attempt}${e.forced ? " (made to fail)" : ""}: ${e.reason}`;
    case "escalate":
      return "No tries left. Choosing a recovery.";
    case "recovery":
      return `${e.source === "claude" ? "Reenact" : "Fixed policy"} chose "${RECOVERY_LABELS[e.recovery ?? ""] ?? e.recovery}": ${e.reason}`;
    case "item_skipped":
      return `Skipped: ${e.reason}`;
    case "stopped":
      return `Stopped: ${e.reason}`;
    case "completed":
      return "Finished";
  }
}

/** An example ships with the app (written by hand, or a recorded session); every other skill was taught here. */
export const isExample = (skill: Skill) => skill.session_id === null || !!skill.evidence.recorded;

/** Why a skill stopped working when the arm's driver changed, once it has been run again by itself and did not meet its goals. */
export const brokenBy = (skill: Pick<Skill, "retest" | "evidence">) => (skill.retest && skill.evidence.recheck?.reason) || null;

/** A skill that has been tested, as it is now, and has not passed once: there is nothing to approve or watch yet. `runs` are the skill's, newest first. */
export function neverPassed(skill: Pick<Skill, "id" | "approved">, runs: Simulation[]): boolean {
  const tested = runs.filter((r) => r.skill_id === skill.id && r.status !== "running");
  return !skill.approved && tested.length > 0 && !tested.some((r) => r.status === "completed" && r.result?.score.met === r.result?.score.total);
}

/** "Approved by Dana, Dec 10": who approved a skill and when, as far as it is known. `name` is the approver's, looked up from their id. */
export function approvalLine(skill: Pick<Skill, "approved_at">, name?: string): string {
  const day = skill.approved_at && new Date(skill.approved_at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return ["Approved", name && ` by ${name}`, day && `, ${day}`].filter(Boolean).join("");
}

/** The Skills page in groups, newest first: everything approved, what needs a look (first the approved ones that did not pass
 * when Reenact ran them again, then yours still to review), and examples nobody has approved. */
export function skillGroups(skills: Skill[]) {
  const newest = [...skills].reverse();
  return {
    review: [...newest.filter(brokenBy), ...newest.filter((skill) => !skill.approved && !isExample(skill))],
    approved: newest.filter((skill) => skill.approved && !brokenBy(skill)),
    examples: skills.filter((skill) => !skill.approved && isExample(skill)),
  };
}

/** The only recoveries a run may carry out. The backend holds the same list. */
export const RECOVERY_LABELS: Record<string, string> = {
  retry: "Pick it up again and retry",
  return_and_skip: "Put it back where it was and skip it",
  stop: "Stop and call a person",
};

/** The path of the last learned step, the one a run is asked to make slip. Null when there is none. */
export function lastLearnedPath(program: Program): string | null {
  let found: string | null = null;
  const walk = (steps: Step[], path: string) =>
    steps.forEach((step, i) => {
      if (step.learned) found = `${path}.${i}`;
      if (step.op === "branch") {
        walk(step.then ?? [], `${path}.${i}.then`);
        walk(step.else ?? [], `${path}.${i}.else`);
      }
      if (step.op === "each") walk(step.steps ?? [], `${path}.${i}.steps`);
    });
  walk(program.steps, "steps");
  return found;
}

export type Recovery = { failed: string; forced: boolean; chosen: string | null; reason: string; outcome: string | null };

/** The first time a run spent a step's retries: what failed, which recovery was chosen and by whom, and how it ended. */
export function recoveryStory(events: RunEvent[]): Recovery | null {
  const start = events.findIndex((e) => e.type === "escalate");
  if (start < 0) return null;
  const path = events[start].path;
  const failures = events.slice(0, start).filter((e) => e.type === "step_failed" && e.path === path);
  const story: Recovery = {
    failed: `${capital(words(events[start].reason))} after ${failures.length} ${failures.length === 1 ? "try" : "tries"}.`,
    forced: failures.some((e) => e.forced),
    chosen: null,
    reason: "",
    outcome: null,
  };
  const chosen = events.slice(start).find((e) => e.type === "recovery");
  if (!chosen) return story;
  story.chosen = `${chosen.source === "claude" ? "Reenact" : "The fixed policy"} chose: ${RECOVERY_LABELS[chosen.recovery ?? ""] ?? chosen.recovery}`;
  story.reason = chosen.reason ?? "";
  const ended = events.slice(events.indexOf(chosen) + 1).find((e) => (e.type === "step_ok" && e.path === path) || e.type === "stopped" || e.type === "item_skipped");
  if (ended?.type === "step_ok") story.outcome = "It worked, and the run carried on.";
  if (ended?.type === "item_skipped") story.outcome = "Put back. The run carried on with the next one.";
  if (ended?.type === "stopped") story.outcome = chosen.recovery === "stop" ? "The run stopped for a person." : "It failed again, so the run stopped.";
  return story;
}
