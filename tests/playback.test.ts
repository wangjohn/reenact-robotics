import { describe, expect, it } from "vitest";
import type { LogEntry, TeachingSession } from "@/lib/api";
import { asOf, playbackLength, sessionTime } from "@/lib/playback";
import { progress } from "@/lib/progress";

const tool = (id: number, t: number, name: string, more: Partial<LogEntry> = {}): LogEntry => ({ id, t, kind: "tool", tool: name, text: name, status: "ok", ...more });
const LOG: LogEntry[] = [
  tool(1, 6, "sample_frames", { detail: "10 frames" }),
  tool(2, 17, "build_scene", { detail: "5 things", image: "a.jpg", check: { moment: "start", matches: true, differences: "None", frame: "f.jpg" } }),
  { id: 3, t: 200, kind: "question", text: "Does the order matter?", detail: "Yes" }, // the teacher took three minutes to answer
  tool(4, 210, "write_skill", { detail: "stack v1" }),
  tool(5, 214, "run_simulation", { detail: "4 of 4 goals met", passed: true, simulation_id: 12 }),
  { id: 6, t: 230, kind: "done", text: "Ready for you to review" },
];
const FINISHED: TeachingSession = {
  id: 1, status: "ready", prompt: "Stack the blocks.", correction: null, video_name: "demo.mp4", has_video: true, has_protocol: false,
  scene_id: 4, skill_id: 9, keyframes: [{ t: 0, image: "k.jpg" }], log: LOG, n_log: LOG.length, question: null, elapsed: 230,
};
const at = (clock: number) => asOf(FINISHED, sessionTime(LOG, clock));

describe("playing back a recorded session", () => {
  it("takes seconds, not the minutes the session took", () => {
    expect(playbackLength(LOG)).toBe(20);
    expect(sessionTime(LOG, 0)).toBe(6);
    expect(sessionTime(LOG, 6)).toBe(17 + 183 / 2); // halfway through the long wait for an answer
    expect(sessionTime(LOG, 99)).toBe(230);
  });

  it("shows each stage as it was happening, then the finished session", () => {
    const watching = at(1);
    expect(progress(watching).headline).toBe("Watching your video");
    expect([watching.scene_id, watching.skill_id, watching.keyframes]).toEqual([null, null, []]);

    const building = at(4.5); // the scene is being built: no picture or check yet, and no scene to show
    expect(building.log.at(-1)).toEqual({ id: 2, kind: "tool", text: "build_scene", t: 17, tool: "build_scene", status: "running", simulation_id: undefined });
    expect(progress(building).live).toBe("Building the scene.");
    expect([building.scene_id, building.keyframes.length]).toEqual([null, 1]);

    const testing = at(17); // the run plays on the stage while it goes
    expect([testing.status, testing.scene_id, testing.skill_id, progress(testing).run, progress(testing).runIsLive]).toEqual(["working", 4, 9, 12, true]);

    expect(at(20)).toBe(FINISHED);
  });

  it("keeps a scene that was given at the start, and plays a log from before lines had times", () => {
    const old = { ...FINISHED, log: LOG.slice(3).map(({ t, ...entry }) => entry) }; // eslint-disable-line @typescript-eslint/no-unused-vars
    expect(playbackLength(old.log)).toBe(4);
    expect(asOf(old, sessionTime(old.log, 1)).scene_id).toBe(4);
    expect(sessionTime([], 3)).toBe(0);
  });
});
