/** The plain words shown for program steps and run events. */
import { expect, test } from "vitest";
import type { RunEvent, Simulation, Skill } from "@/lib/api";
import { approvalLine, brokenBy, describeEvent, describeGoal, describeStep, isExample, goalDetail, lastLearnedPath, moveNote, neverPassed, recoveryStory, skillGroups, statusLine, stepDetail, title } from "@/lib/describe";

const event = (type: RunEvent["type"], more: Partial<RunEvent> = {}): RunEvent => ({ type, frame: 0, ...more });

test("a stored name is shown in plain words", () => {
  expect(title("pen-to-tray")).toBe("Pen to tray");
  expect(title("sort_blocks.v2")).toBe("Sort blocks v2");
});

test("each step reads as a sentence", () => {
  expect(describeStep({ op: "pick", object: "item" })).toBe("Pick it up");
  expect(describeStep({ op: "pick", object: "block_a" })).toBe("Pick up the block a");
  expect(describeStep({ op: "place", on: "red_bin" })).toBe("Put it on the red bin");
  expect(describeStep({ op: "place", on: "mat.left", offset: [0.02, -0.005], yaw: 90 })).toBe("Put it on the mat left");
  expect(stepDetail({ op: "place", on: "mat.left", offset: [0.02, -0.005], yaw: 90 })).toBe("2 cm right, 0.5 cm nearer of center · turned 90°");
  expect(stepDetail({ op: "place", on: "mat", offset: [0, 0] })).toBe("");
  expect(stepDetail({ op: "pick", object: "leg1" })).toBe("");
  expect(describeStep({ op: "pick", object: "leg1" })).toBe("Pick up the leg 1");
  expect(describeStep({ op: "place", on: "mat", yaw: 0 })).toBe("Put it on the mat");
  expect(describeStep({ op: "branch", if: "item.color == red" })).toBe("If its color is red");
  expect(describeStep({ op: "branch", if: "item.length >= 0.1" })).toBe("If its length is at least 0.1");
  expect(describeStep({ op: "branch", if: "item.shape != box" })).toBe("If its shape is not box");
});

test("standing, pushing, drawing and repeating read as sentences too", () => {
  expect(describeStep({ op: "place", on: "table", offset: [-0.025, 0.45], yaw: 90, stand: true })).toBe("Stand it on end on the table");
  expect(stepDetail({ op: "place", on: "table", offset: [-0.025, 0.45], yaw: 90, stand: true })).toBe("45 cm ahead, 2.5 cm left · turned 90°");
  expect(stepDetail({ op: "move", to: "table", offset: [0, -0.1], tilt: 30 })).toBe("10 cm behind · tilted 30°");
  expect(describeStep({ op: "place", on: "block_1", stand: true })).toBe("Stand it on end on the block 1");
  expect(describeStep({ op: "push", object: "domino_1", direction: 0 })).toBe("Push the domino 1 to the right");
  expect(describeStep({ op: "push", object: "domino_1", direction: 45 })).toBe("Push the domino 1 toward 45°");
  expect(describeStep({ op: "draw", on: "paper", strokes: [[[0, 0], [0, 0.02]], [[0.01, 0], [0.01, 0.02]]] })).toBe("Draw 2 lines on the paper");
  expect(describeStep({ op: "each", in: "blocks", steps: [] })).toBe("For each of the blocks:");
  expect(describeStep({ op: "each", in: "blocks", ordered_by: "color", steps: [] })).toBe("For each of the blocks, in order of color:");
  expect(describeStep({ op: "place", on: "table", offset: [0.1, 0.5] })).toBe("Put it down on the table");
  expect(describeStep({ op: "push", object: "item", direction: -90 })).toBe("Push it toward the robot");
  expect(describeStep({ op: "push", object: "domino_9" })).toBe("Push the domino 9 to the right");
  expect(describeStep({ op: "draw", on: "paper", strokes: [[[0, 0], [0, 0.02]]] })).toBe("Draw 1 line on the paper");
  expect(describeStep({ op: "draw", on: "paper", strokes: [{ text: "Hello!", at: [0, 0], height: 0.03 }, { arc: [0, 0, 0.02] }] })).toBe('Write "Hello!" and draw 1 line on the paper');
  expect(describeGoal({ object: "paper", ink: [{ arc: [0, 0, 0.02] }], by: "pen" })).toBe("Drawing on the paper, by the pen");
  expect(statusLine([event("step_start", { op: "draw", attempt: 1, attempts: 1 })])).toBe("Drawing");
  expect(lastLearnedPath({ steps: [{ op: "each", in: "blocks", steps: [{ op: "pick", object: "item" }, { op: "place", on: "bin", learned: true }] }] })).toBe("steps.0.steps.1");
});

test("each kind of goal reads as a sentence", () => {
  expect(describeGoal({ object: "block_1", on: "red_bin" })).toBe("Block 1 on red bin");
  expect(describeGoal({ object: "block_red", on: "bin", not: true })).toBe("Block red not on bin");
  expect(describeGoal({ object: "block_1", on: "table", offset: [0, 0.45], stand: true })).toBe("Block 1 standing on the table");
  expect(goalDetail({ object: "block_1", on: "table", offset: [0.2, 0.45], stand: true, after: ["pink_1", "pink_2"] })).toBe("45 cm ahead, 20 cm right · after the pink 1 and the pink 2");
  expect(goalDetail({ object: "block_1", on: "red_bin" })).toBe("");
  expect(describeGoal({ object: "domino_3", fallen: true })).toBe("Domino 3 knocked over");
  expect(describeGoal({ object: "paper", ink: [[[0, 0], [0, 0.02]]] })).toBe("Drawing on the paper");
  expect(describeGoal({ object: "pencil", on: "table" })).toBe("Pencil on the table");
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
  expect(describeEvent(event("recovery", { source: "policy", recovery: "return_and_skip", reason: "Put it back." }))).toBe('Fixed policy chose "Put it back where it was and skip it": Put it back.');
  expect(describeEvent(event("recovery", { source: "claude", recovery: "retry", reason: "It only slipped." }))).toBe('Reenact chose "Pick it up again and retry": It only slipped.');
  expect(describeEvent(event("step_failed", { attempt: 1, reason: "it slipped", forced: true }))).toBe("Failed, try 1 (made to fail): it slipped");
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

test("the slip goes on the last learned step, wherever it sits", () => {
  expect(lastLearnedPath({ steps: [{ op: "pick", object: "a" }, { op: "branch", if: "a.color == red" }] })).toBeNull();
  const program = {
    steps: [
      { op: "place" as const, on: "mat", learned: true },
      { op: "branch" as const, if: "item.color == red", then: [{ op: "place" as const, on: "red_bin" }], else: [{ op: "place" as const, on: "blue_bin", learned: true }] },
    ],
  };
  expect(lastLearnedPath(program)).toBe("steps.1.else.0");
});

test("a recovery is told from the slip to how it ended", () => {
  const failed = [1, 2, 3].map((attempt) => event("step_failed", { path: "steps.7", attempt, forced: true }));
  const run = [
    event("step_failed", { path: "steps.1", attempt: 1 }),
    ...failed,
    event("escalate", { path: "steps.7", reason: "block_d did not end up on block_c" }),
  ];
  expect(recoveryStory(run.slice(0, 2))).toBeNull();
  expect(recoveryStory(run)).toEqual({ failed: "Block d did not end up on block c after 3 tries.", forced: true, chosen: null, reason: "", outcome: null });

  const chose = (recovery: string, source: RunEvent["source"] = "claude") => [...run, event("recovery", { recovery, source, reason: "It landed off center." })];
  const retried = recoveryStory([...chose("retry"), event("step_ok", { path: "steps.6" }), event("step_ok", { path: "steps.7" })]);
  expect(retried).toMatchObject({ chosen: "Reenact chose: Pick it up again and retry", reason: "It landed off center.", outcome: "It worked, and the run carried on." });
  expect(recoveryStory(chose("retry"))?.outcome).toBeNull(); // still trying
  expect(recoveryStory([...chose("retry"), event("stopped")])?.outcome).toBe("It failed again, so the run stopped.");
  expect(recoveryStory([...chose("stop", "policy"), event("stopped")])).toMatchObject({ chosen: "The fixed policy chose: Stop and call a person", outcome: "The run stopped for a person." });
  expect(recoveryStory([...chose("return_and_skip"), event("item_skipped")])?.outcome).toBe("Put back. The run carried on with the next one.");

  const once = [event("step_failed", { path: "steps.0", attempt: 1 }), event("escalate", { path: "steps.0", reason: "x" }), event("recovery", { recovery: "odd" })];
  expect(recoveryStory(once)).toMatchObject({ failed: "X after 1 try.", forced: false, chosen: "The fixed policy chose: odd" });
});

test("low-level steps and routine calls read as sentences", () => {
  expect(describeStep({ op: "move", to: "basket", height: 0.08 })).toBe("Move 8 cm above the basket");
  expect(describeStep({ op: "move", to: "item", height: 0, yaw: 90, tilt: -30 })).toBe("Move to it");
  expect(describeStep({ op: "move", to: "table", offset: [0.1, 0.5], straight: true })).toBe("Slide 5 cm above the table");
  expect(describeStep({ op: "move", by: [0.02, -0.03, 0] })).toBe("Move 2 cm right, 3 cm nearer");
  expect(describeStep({ op: "move", by: [0, 0.01, -0.1], until_touch: true })).toBe("Move 1 cm away, 10 cm down until it touches something");
  expect(describeStep({ op: "move", by: [0, 0, 0] })).toBe("Move nowhere");
  expect(describeStep({ op: "grip", close: true })).toBe("Close the gripper");
  expect(describeStep({ op: "grip", close: false })).toBe("Open the gripper");
  expect(describeStep({ op: "grip", close: false, width: 0.045 })).toBe("Open the gripper to 45 mm");
  expect(describeStep({ op: "wait", seconds: 1.5 })).toBe("Wait 1.5 s");
  expect(describeStep({ op: "call", routine: "carry_to", with: { thing: "pink_1", into: "item" } })).toBe("Carry to: the pink 1, it");
  expect(describeStep({ op: "call", routine: "tidy" })).toBe("Tidy");
});

test("a status line names a low-level step while it runs", () => {
  expect(statusLine([{ type: "step_start", frame: 0, op: "move", path: "routines.carry.steps.1", within: ["steps.0"] }])).toBe("Moving");
});

test("the Skills page groups skills by where they stand, and an approved example counts as approved", () => {
  const skill = (id: number, approved: boolean, session_id: number | null) => ({ id, approved, session_id, evidence: {} }) as unknown as Skill;
  const groups = skillGroups([skill(1, false, null), skill(2, true, null), skill(3, false, 7), skill(4, true, 8), skill(5, false, 9)]);
  const ids = (list: Skill[]) => list.map((s) => s.id);
  expect(ids(groups.review)).toEqual([5, 3]);
  expect(ids(groups.approved)).toEqual([4, 2]);
  expect(ids(groups.examples)).toEqual([1]);
  const broken = { ...skill(6, true, 10), retest: true, evidence: { recheck: { driver_version: 3, reason: "no room" } } } as Skill;
  const after = skillGroups([skill(3, false, 7), skill(4, true, 8), broken]);
  expect(ids(after.review)).toEqual([6, 3]); // approved, but it did not pass when run again: it needs a look first
  expect(ids(after.approved)).toEqual([4]);
});

test("a skill is called broken only once it was run again on the new driver and did not meet its goals", () => {
  const recheck = { driver_version: 3, reason: "The fingers cannot get around leg2" };
  expect(brokenBy({ retest: true, evidence: { recheck } })).toBe(recheck.reason);
  expect(brokenBy({ retest: true, evidence: {} })).toBeNull(); // not run again yet
  expect(brokenBy({ retest: false, evidence: { recheck } })).toBeNull(); // a later run met every goal
});

test("a skill has not passed while it has test runs and none of them met every goal", () => {
  const run = (status: string, met: number, skill_id = 1) => ({ skill_id, status, result: { score: { met, total: 2 } } }) as unknown as Simulation;
  const skill = { id: 1, approved: false };
  expect(neverPassed(skill, [run("stopped", 0), run("completed", 1)])).toBe(true);
  expect(neverPassed(skill, [run("stopped", 0), run("completed", 2)])).toBe(false);
  expect(neverPassed(skill, [])).toBe(false); // not tested yet
  expect(neverPassed(skill, [run("running", 0), run("stopped", 0, 9)])).toBe(false); // still running, and another version's run
  expect(neverPassed({ id: 1, approved: true }, [run("stopped", 0)])).toBe(false);
});

test("an approval says who gave it and when, as far as it is known", () => {
  const at = "2026-12-10T18:00:00+00:00";
  expect(approvalLine({ approved_at: at }, "Dana")).toBe("Approved by Dana, Dec 10");
  expect(approvalLine({ approved_at: at })).toBe("Approved, Dec 10"); // the approver has left the organization
  expect(approvalLine({ approved_at: null })).toBe("Approved"); // approved before this was kept
});
