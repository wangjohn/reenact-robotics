/** Plain words for program steps and run events. Code is one tap away, not the first thing shown. */
import type { Program, RunEvent, Scene, Skill, Step } from "./api";

export type StepKind = "motion" | "learned" | "sensing";

export function stepKind(step: Step): StepKind {
  if (step.learned) return "learned";
  return step.op === "branch" ? "sensing" : "motion";
}

export const words = (ref = "") => ref.replace(/[._-]/g, " ");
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
export const opLabel: Record<Step["op"], string> = { pick: "Pick", place: "Place", branch: "Check" };
const thing = (name = "") => (name === "item" ? "it" : `the ${words(name)}`);

export function describeStep(step: Step): string {
  switch (step.op) {
    case "pick":
      return step.object === "item" ? "Pick it up" : `Pick up ${thing(step.object)}`;
    case "place":
      return `Put it on the ${words(step.on)}${step.offset ? `, ${step.offset.map((v) => `${Math.round(v * 1000)} mm`).join(" and ")} from its center` : ""}${step.yaw !== undefined ? `, turned to ${step.yaw}°` : ""}`;
    case "branch":
      return `If ${(step.if ?? "").replace("item.", "its ").replace("==", "is").replace("!=", "is not").replace(">=", "is at least").replace("<=", "is at most")}`;
  }
}

const progressive: Record<Step["op"], string> = { pick: "picking it up", place: "putting it down", branch: "deciding" };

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
