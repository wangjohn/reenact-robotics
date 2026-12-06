/**
 * Plays a finished teaching session back as if it were happening now, so anyone can watch Reenact work
 * without filming a video or paying for Claude. The progress page draws a played-back session like a live one.
 */
import type { LogEntry, TeachingSession } from "./api";

/** The longest pause between two log lines in a playback, in seconds. Claude thinking, a test run or the
 * teacher answering a question can take minutes; a playback should take about a minute. */
const LONGEST_PAUSE = 4;

/** When a line was written, in seconds since teaching started. Logs from before lines had times get one every two seconds. */
const when = (log: LogEntry[], i: number) => log[i].t ?? i * 2;

/** How long the playback of this log takes, in seconds. */
export function playbackLength(log: LogEntry[]): number {
  let length = 0;
  for (let i = 1; i < log.length; i++) length += Math.min(when(log, i) - when(log, i - 1), LONGEST_PAUSE);
  return length;
}

/** Where in the session a playback is, `clock` seconds after it started: seconds since teaching started. */
export function sessionTime(log: LogEntry[], clock: number): number {
  if (!log.length) return 0;
  let played = 0;
  for (let i = 1; i < log.length; i++) {
    const from = when(log, i - 1);
    const gap = when(log, i) - from;
    const pause = Math.min(gap, LONGEST_PAUSE);
    if (clock < played + pause) return from + (gap * (clock - played)) / pause;
    played += pause;
  }
  return when(log, log.length - 1);
}

/** The session as the teacher saw it `time` seconds after teaching started. */
export function asOf(session: TeachingSession, time: number): TeachingSession {
  const log = session.log;
  const shown = log.filter((_, i) => when(log, i) <= time);
  if (shown.length === log.length) return session;
  // A tool's line is written when it starts and filled in when it ends, which is about when the next line is written.
  const lines = shown.map((entry, i): LogEntry => {
    if (entry.kind !== "tool" || i < shown.length - 1) return entry;
    const { id, kind, text, t, tool, simulation_id } = entry;
    return { id, kind, text, t, tool, simulation_id, status: "running" };
  });
  const done = (tool: string) => lines.some((e) => e.tool === tool && e.status === "ok");
  // Something that one of the tools made is there once that tool has finished, unless it was there from the start.
  const madeBy = (tool: string) => !log.some((e) => e.tool === tool) || done(tool);
  return {
    ...session,
    status: "working",
    log: lines,
    n_log: lines.length,
    keyframes: done("sample_frames") ? session.keyframes : [],
    scene_id: madeBy("build_scene") ? session.scene_id : null,
    skill_id: madeBy("write_skill") ? session.skill_id : null,
    question: null,
    elapsed: time,
  };
}
