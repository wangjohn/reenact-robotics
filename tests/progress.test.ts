import { describe, expect, it } from "vitest";
import type { LogEntry, TeachingSession } from "@/lib/api";
import { clock, progress } from "@/lib/progress";

const tool = (id: number, t: number, name: string, more: Partial<LogEntry> = {}): LogEntry => ({ id, t, kind: "tool", tool: name, text: name, status: "ok", ...more });
const session = (log: LogEntry[], more: Partial<TeachingSession> = {}): TeachingSession => ({
  id: 1, status: "working", prompt: "Stack the blocks.", correction: null, video_name: "demo.mp4", has_video: true, has_protocol: false,
  scene_id: null, skill_id: null, keyframes: [], log, n_log: log.length, question: null, elapsed: log.at(-1)?.t ?? 0, ...more,
});
const start = (matches: boolean) => ({ moment: "start" as const, matches, differences: matches ? "None" : "The pad is too far right.", frame: "f.jpg" });
const end = { moment: "end" as const, matches: true, differences: "None", frame: "l.jpg" };

// One whole teaching run: a scene rebuilt after its check failed, a question, and a skill fixed after a failed test.
const WHOLE: LogEntry[] = [
  tool(1, 2, "sample_frames", { detail: "8 frames", image: "overview.jpg" }),
  { id: 2, t: 5, kind: "thinking", text: "Three blocks and a pad." },
  tool(3, 14, "build_scene", { detail: "5 things", image: "a.jpg", check: start(false) }),
  tool(4, 20, "build_scene", { detail: "5 things", image: "b.jpg", check: start(true) }),
  { id: 5, t: 30, kind: "question", text: "Does the order matter?", detail: "Yes" },
  tool(6, 31, "ask_teacher", { detail: "Yes" }),
  tool(7, 35, "write_skill", { status: "failed", detail: "The skill is not valid:\n- goals: missing" }),
  tool(8, 40, "write_skill", { detail: "stack-blocks v1" }),
  tool(9, 53, "run_simulation", { detail: "2 of 3 goals met. green_block fell", passed: false, simulation_id: 11, image: "c.jpg" }),
  { id: 10, t: 55, kind: "note", text: "You: Lower it slowly." },
  tool(11, 60, "write_skill", { detail: "stack-blocks v2" }),
  tool(12, 62, "run_simulation", { detail: "3 of 3 goals met", passed: true, simulation_id: 12, image: "d.jpg", check: end }),
  { id: 13, t: 84, kind: "note", text: "It stacks all three." },
  { id: 14, t: 84, kind: "done", text: "Ready for you to review" },
];

describe("progress", () => {
  it("groups a finished session into four done stages with what happened in each", () => {
    const view = progress(session(WHOLE, { status: "ready", elapsed: 84, keyframes: Array(8).fill({ t: 0, image: "k.jpg" }) }));
    expect(view.headline).toBe("Ready for you to review");
    expect(view.live).toBe("It passed its last test run: 3 of 3 goals met.");
    expect(view.stages.map((s) => [s.name, s.state, s.summary, s.seconds])).toEqual([
      ["Watch the video", "done", "8 frames from your video.", 14],
      ["Build the scene", "done", "5 things. Matches the start of your video.", 21],
      ["Write the skill", "done", "Stack blocks, version 2.", 18],
      ["Test in simulation", "done", "2 runs. Matches the change in your video.", 31],
    ]);
    expect(view.checks).toEqual({ start: "matches", end: "matches" });
    expect(view.run).toBe(12);
    const [, build, write, test] = view.stages.map((s) => s.lines.map((l) => [l.mark, l.label, l.fixed ?? false]));
    // A failure that a later try put right is marked as fixed, and thinking stays out of the stages.
    expect(build).toEqual([
      ["failed", "Built the scene", true], ["ok", "Built the scene", false], ["you", "Does the order matter?", false],
    ]);
    expect(write).toEqual([["failed", "Writing the steps and goals did not work", true], ["ok", "Wrote the skill", false]]);
    expect(test).toEqual([
      ["failed", "Run 1 failed", true], ["you", "You said", false], ["ok", "Changed the skill", false],
      ["ok", "Run 2 passed", false], ["words", "It stacks all three.", false],
    ]);
    // The overview sheet of the whole video can be opened from its line.
    expect(view.stages[0].lines[0]).toMatchObject({ label: "Picked 8 frames", picture: "overview.jpg" });
    expect(view.stages[3].lines[0].run).toBe(11);
    expect(view.stages[1].lines[0]).toMatchObject({ detail: "5 things. Does not match the start of your video. The pad is too far right.", compare: { frame: "f.jpg", image: "a.jpg" } });
    expect(view.stages[3].lines.at(-2)?.detail).toBe("3 of 3 goals met. Matches the change in your video.");
  });

  it("says what is happening now and what comes next while it works", () => {
    const watching = progress(session([tool(1, 2, "sample_frames", { status: "running" })], { elapsed: 3 }));
    expect([watching.headline, watching.live]).toEqual(["Watching your video", "Picking frames from your video."]);
    expect(watching.stages.map((s) => s.state)).toEqual(["running", "todo", "todo", "todo"]);
    expect(watching.stages[1].summary).toBe("Reenact rebuilds your table in simulation.");

    const testing = progress(session([...WHOLE.slice(0, 8), tool(9, 53, "run_simulation", { status: "running", simulation_id: 11 })], { elapsed: 55 }));
    expect([testing.headline, testing.live, testing.run, testing.runIsLive]).toEqual(["Testing the skill", "Run 1.", 11, true]);
    expect(testing.checks).toEqual({ start: "matches", end: "checking" });
    expect(testing.stages[3].lines).toEqual([{ id: "9", mark: "running", label: "Run 1", run: 11 }]);
    // The video ended on credits: the run is not marked failed, and the page says the check could not be made.
    const credits = { moment: "end" as const, unclear: true, matches: false, differences: "Credits on a black screen.", frame: "c.jpg", t: 9.8 };
    const unclear = progress(session([...WHOLE.slice(0, 8), tool(9, 53, "run_simulation", { detail: "3 of 3 goals met", passed: true, simulation_id: 11, check: credits })]));
    expect(unclear.checks.end).toBe("unclear");
    expect(unclear.stages[3].lines[0]).toMatchObject({ mark: "ok", detail: "3 of 3 goals met. Could not check against your video: Credits on a black screen." });

    expect(progress(session(WHOLE.slice(0, 4))).live).toBe("Thinking about the next step.");
    const asked = progress(session(WHOLE.slice(0, 4), { question: { question: "Does the order matter?", suggestions: [] } }));
    expect([asked.headline, asked.stages[1].state]).toEqual(["Reenact has a question", "waiting"]);
    // Unanswered for ten minutes: work goes on with a best guess, and the question can still be answered.
    const assumed = progress(session(WHOLE.slice(0, 4), { question: { question: "Does the order matter?", suggestions: [], assumed: true } }));
    expect([assumed.headline, assumed.live, assumed.stages[1].state]).toEqual(["Building the scene", "Thinking about the next step.", "running"]);
  });

  it("leaves out stages that never happen", () => {
    // No video: nothing to watch. A run from before the skill changed is no longer the one to show.
    const noVideo = progress(session([tool(1, 1, "look_at_scene"), ...WHOLE.slice(7, 11)], { has_video: false, video_name: null }));
    expect(noVideo.stages.map((s) => s.name)).toEqual(["Build the scene", "Write the skill", "Test in simulation"]);
    expect([noVideo.run, noVideo.checks.end]).toEqual([null, "waiting"]);
    // Stopped early: the stage it stopped in, and none of the ones it never reached.
    const stopped = progress(session([...WHOLE.slice(0, 4), { id: 5, t: 22, kind: "error", text: "Could not reach the Claude API." }], { status: "error" }));
    expect([stopped.headline, stopped.live]).toEqual(["Something went wrong", ""]);
    expect(stopped.stages.map((s) => s.state)).toEqual(["done", "stopped"]);
    expect(stopped.stages[1].lines.at(-1)).toEqual({ id: "5", mark: "failed", label: "Could not reach the Claude API." });
    // No passing run: it says so, with the reason from the closing line, and never "Ready".
    const failed = progress(session([...WHOLE.slice(0, 9), { id: 10, t: 60, kind: "done", text: "The last test run failed: 2 of 3 goals met. green_block fell." }], { status: "failed" }));
    expect([failed.headline, failed.live]).toEqual(["Couldn't get this to pass", "The last test run failed: 2 of 3 goals met. green_block fell."]);
    expect(failed.stages.at(-1)?.state).toBe("stopped");
    // A session from before lines carried times or tool names still shows, without times.
    const old = progress(session([{ id: 1, kind: "tool", text: "Building the scene", status: "ok", detail: "5 things" }], { status: "ready" }));
    expect(old.stages.map((s) => [s.state, s.seconds, s.lines[0]?.label])).toEqual([["done", null, "Building the scene"]]);
    expect(old.live).toBe("Look it over before you approve it.");
  });

  it("writes seconds as a clock", () => {
    expect([clock(6), clock(72), clock(600)]).toEqual(["0:06", "1:12", "10:00"]);
  });
});
