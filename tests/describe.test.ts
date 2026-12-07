/** The plain words shown for program steps and run events. */
import { expect, test } from "vitest";
import type { RunEvent, Skill } from "@/lib/api";
import { describeEvent, describeStep, isExample, moveNote, statusLine, stepKind, title } from "@/lib/describe";

const event = (type: RunEvent["type"], more: Partial<RunEvent> = {}): RunEvent => ({ type, frame: 0, ...more });

test("a stored name is shown in plain words", () => {
  expect(title("pen-to-tray")).toBe("Pen to tray");
  expect(title("sort_blocks.v2")).toBe("Sort blocks v2");
});

test("each step reads as a sentence", () => {
  expect(describeStep({ op: "pick", object: "item" })).toBe("Pick it up");
  expect(describeStep({ op: "pick", object: "block_a" })).toBe("Pick up the block a");
  expect(describeStep({ op: "place", on: "red_bin" })).toBe("Put it on the red bin");
  expect(describeStep({ op: "place", on: "mat.left", offset: [0.02, -0.005], yaw: 90 })).toBe("Put it on the mat left, 20 mm and -5 mm from its center, turned to 90°");
  expect(describeStep({ op: "place", on: "mat", yaw: 0 })).toBe("Put it on the mat, turned to 0°");
  expect(describeStep({ op: "branch", if: "item.color == red" })).toBe("If its color is red");
  expect(describeStep({ op: "branch", if: "item.length >= 0.1" })).toBe("If its length is at least 0.1");
  expect(describeStep({ op: "branch", if: "item.shape != box" })).toBe("If its shape is not box");
});

test("a step is motion, sensing, or learned", () => {
  expect(stepKind({ op: "pick" })).toBe("motion");
  expect(stepKind({ op: "branch" })).toBe("sensing");
  expect(stepKind({ op: "place", learned: true })).toBe("learned");
});

test("the status line follows a run from start to finish", () => {
  const run = [
    event("item_start", { item: "block_2", index: 1, total: 6 }),
    event("step_start", { op: "pick", attempt: 1, attempts: 1 }),
    event("step_start", { op: "place", attempt: 2, attempts: 3 }),
    event("escalate"),
    event("completed"),
  ];
  const lines = run.map((_, i) => statusLine(run.slice(0, i + 1)));
  expect(statusLine([])).toBe("Ready");
  expect(lines).toEqual(["Ready", "Block 2, 2 of 6 · picking it up", "Block 2, 2 of 6 · putting it down · try 2 of 3", "Block 2, 2 of 6 · choosing a recovery", "Finished"]);
  expect(statusLine([event("step_start", { op: "branch" })])).toBe("Deciding");
  expect(statusLine([...run, event("stopped", { reason: "block a did not end up on mat" })])).toBe("Stopped: block a did not end up on mat");
});

test("each run event has a line in the log, except the ones that would only repeat", () => {
  expect(describeEvent(event("item_start", { item: "block_2", index: 1, total: 6 }))).toBe("Block 2, 2 of 6");
  expect(describeEvent(event("step_start"))).toBeNull();
  expect(describeEvent(event("item_done"))).toBeNull();
  expect(describeEvent(event("step_ok", { op: "place", detail: "block_a on mat" }))).toBe("Place: block a on mat");
  expect(describeEvent(event("step_ok", { op: "branch" }))).toBe("Check");
  expect(describeEvent(event("step_failed", { attempt: 2, reason: "it slipped" }))).toBe("Failed, try 2: it slipped");
  expect(describeEvent(event("escalate"))).toBe("No tries left. Choosing a recovery.");
  expect(describeEvent(event("recovery", { source: "policy", recovery: "return_and_skip", reason: "Put it back." }))).toBe('Fixed policy chose "return and skip": Put it back.');
  expect(describeEvent(event("recovery", { source: "claude", recovery: "retry", reason: "It only slipped." }))).toBe('Reenact chose "retry": It only slipped.');
  expect(describeEvent(event("item_skipped", { reason: "out of reach" }))).toBe("Skipped: out of reach");
  expect(describeEvent(event("stopped", { reason: "You stopped it" }))).toBe("Stopped: You stopped it");
  expect(describeEvent(event("completed"))).toBe("Finished");
});

test("a skill taught here is yours; a hand-written or recorded one is an example", () => {
  const skill = (session_id: number | null, recorded?: boolean) => ({ session_id, evidence: { recorded } }) as unknown as Skill;
  expect(isExample(skill(null))).toBe(true);
  expect(isExample(skill(7, true))).toBe(true);
  expect(isExample(skill(7))).toBe(false);
});

test("a dragged thing becomes a note that says where it went and where it was", () => {
  const scene = (on: string | null) => ({ id: 2, name: "Blocks", spec: { things: [{ name: "red_block", on }, { name: "blue_block" }] } });
  const move = { thing: "red_block", from: [0.05, 0.5], to: [0.1234, 0.451] } as const satisfies Parameters<typeof moveNote>[0];
  expect(moveNote(move, scene(null))).toBe("I moved the red block to x 0.12 m, y 0.45 m (it was at x 0.05 m, y 0.50 m).");
  expect(moveNote(move, scene("blue_block"))).toBe("I moved the red block onto the blue block, at x 0.12 m, y 0.45 m (it was at x 0.05 m, y 0.50 m).");
});
