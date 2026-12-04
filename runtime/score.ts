import type { Scene } from "@/sim/scene";

/** How many tubes ended in the rack their reading calls for (keep at 0.5 or higher). */
export function scoreSort(scene: Scene, threshold = 0.5): { correct: number; total: number } {
  const tubes = scene.state.tubes;
  const correct = tubes.filter((t) => {
    const want = t.value >= threshold ? "keep_rack" : "discard_rack";
    return t.location.at === "rack" && t.location.rack === want;
  }).length;
  return { correct, total: tubes.length };
}
