/** Which frame of the homepage robot's run goes with a moment of the phone clip beside it (app/welcome/clip.json). */
export type Marks = number[][]; // [second of the clip, frame of the run], from the clip's start to its end

/** The run's frame at `seconds` into the clip, moving evenly between the marks either side of it. */
export function frameAt(marks: Marks, seconds: number): number {
  const next = marks.findIndex(([t]) => t > seconds);
  if (next <= 0) return next === 0 ? marks[0][1] : marks[marks.length - 1][1];
  const [[t0, f0], [t1, f1]] = [marks[next - 1], marks[next]];
  return Math.round(f0 + ((seconds - t0) / (t1 - t0)) * (f1 - f0));
}
