/** Plain words for program steps and run events. Code is one tap away, not the first thing shown. */
import type { RunEvent } from "./executor";
import type { Step } from "./skill";

export type StepKind = "motion" | "learned" | "sensing";

export function stepKind(step: Step): StepKind {
  if (step.op === "learned_skill") return "learned";
  if (step.op === "read" || step.op === "branch") return "sensing";
  return "motion";
}

const words = (ref: string) => ref.replace(/[._]/g, " ");

export function describeStep(step: Step): string {
  switch (step.op) {
    case "pick":
      return "Pick up the tube";
    case "move_to":
      return `Move to ${words(step.target)}`;
    case "learned_skill":
      return capitalise(step.instruction);
    case "press":
      return `Press ${words(step.target)}`;
    case "read":
      return `Read ${words(step.from)}`;
    case "place":
      return `Place it in ${words(step.target.replace(".free_slot", ""))}`;
    case "branch":
      return `If ${step.if.replace(">=", "is at least").replace("<=", "is at most")}`;
  }
}

const progressive: Record<Step["op"], string> = {
  pick: "picking up the tube",
  move_to: "moving",
  learned_skill: "seating it in the reader",
  press: "pressing start",
  read: "reading the value",
  place: "placing it",
  branch: "deciding",
};

/** One status line for the review screen, e.g. "Tube 2 of 6 · seating it in the reader · try 2 of 3". */
export function statusLine(events: RunEvent[]): string {
  let item = "";
  let line = "Ready";
  for (const e of events) {
    if (e.type === "item_start") item = `Tube ${e.index + 1} of ${e.total}`;
    if (e.type === "step_start") {
      const tries = e.attempts > 1 ? ` · try ${e.attempt} of ${e.attempts}` : "";
      line = [item, progressive[e.step.op] + tries].filter(Boolean).join(" · ");
    }
    if (e.type === "escalate") line = [item, "asking Claude what to do"].filter(Boolean).join(" · ");
    if (e.type === "completed") line = "Finished";
    if (e.type === "stopped") line = `Stopped: ${e.reason}`;
  }
  return line;
}

export function describeEvent(e: RunEvent): string | null {
  switch (e.type) {
    case "item_start":
      return `Tube ${e.index + 1} of ${e.total}`;
    case "step_start":
      return null;
    case "step_ok":
      return `${describeStep(e.step)}${e.detail ? ` (${e.detail})` : ""}`;
    case "step_failed":
      return `Failed, try ${e.attempt}: ${e.reason}`;
    case "escalate":
      return "Retries spent. Asking for a recovery.";
    case "recovery":
      return `${e.source === "claude" ? "Claude" : "Fixed policy"} chose "${e.recovery.replace(/_/g, " ")}": ${e.reason}`;
    case "item_done":
      return e.placedIn ? `Placed in ${words(e.placedIn)}` : "Done";
    case "item_skipped":
      return `Skipped: ${e.reason}`;
    case "stopped":
      return `Stopped: ${e.reason}`;
    case "completed":
      return "Finished";
  }
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
