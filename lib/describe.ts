/** Plain words for program steps and run events. Code is one tap away, not the first thing shown. */
import type { RunEvent, Step } from "./api";

export type StepKind = "motion" | "learned" | "sensing";

export function stepKind(step: Step): StepKind {
  if (step.learned) return "learned";
  return step.op === "branch" ? "sensing" : "motion";
}

const words = (ref = "") => ref.replace(/[._]/g, " ");
const thing = (name = "") => (name === "item" ? "it" : `the ${words(name)}`);

export function describeStep(step: Step): string {
  switch (step.op) {
    case "pick":
      return `Pick up ${thing(step.object)}`;
    case "place":
      return `Put it on the ${words(step.on)}${step.offset ? `, ${step.offset.map((v) => `${Math.round(v * 1000)} mm`).join(" and ")} from its centre` : ""}${step.yaw !== undefined ? `, turned to ${step.yaw}°` : ""}`;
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
      line = [item, progressive[e.op] + tries].filter(Boolean).join(" · ");
    }
    if (e.type === "escalate") line = [item, "choosing a recovery"].filter(Boolean).join(" · ");
    if (e.type === "completed") line = "Finished";
    if (e.type === "stopped") line = `Stopped: ${e.reason}`;
  }
  return line;
}

export function describeEvent(e: RunEvent): string | null {
  switch (e.type) {
    case "item_start":
      return `${words(e.item)}, ${(e.index ?? 0) + 1} of ${e.total}`;
    case "step_start":
    case "item_done":
      return null;
    case "step_ok":
      return `${e.op}${e.detail ? `: ${words(e.detail)}` : ""}`;
    case "step_failed":
      return `Failed, try ${e.attempt}: ${e.reason}`;
    case "escalate":
      return "Retries spent. Asking for a recovery.";
    case "recovery":
      return `${e.source === "claude" ? "Claude" : "Fixed policy"} chose "${e.recovery?.replace(/_/g, " ")}": ${e.reason}`;
    case "item_skipped":
      return `Skipped: ${e.reason}`;
    case "stopped":
      return `Stopped: ${e.reason}`;
    case "completed":
      return "Finished";
  }
}
