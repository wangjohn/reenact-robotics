"use client";

import { useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { api } from "@/lib/api";
import { BenchView } from "./BenchView";

/**
 * Draws pictures of scenes, one at a time, in a single hidden 3D view. Opening a view compiles its shaders, prepares the
 * studio light and uploads the textures and meshes, so one view for every card does that once rather than once a card.
 * After a few idle seconds the view is closed, so it does not keep the GPU busy.
 */
type Job = { sceneId: number; done: (url: string | null) => void };

const SIZE = { width: 480, height: 300 }; // a card's 16:10 picture, drawn at the screen's pixel density
const PATIENCE = 15_000; // a scene that fails to draw must not hold up the rest
const IDLE = 5_000;

const jobs: Job[] = [];
const asked = new Map<number, Promise<string | null>>(); // one drawing per scene, however many cards show it
let root: Root | null = null;
let box: HTMLDivElement | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

/** A picture of the scene at rest, framed on the table, as a data: URL. Null if it could not be drawn. */
export function paint(sceneId: number): Promise<string | null> {
  const known = asked.get(sceneId);
  if (known) return known;
  const picture = new Promise<string | null>((done) => {
    jobs.push({ sceneId, done });
    if (jobs.length === 1) show();
  });
  asked.set(sceneId, picture);
  picture.then((url) => url || asked.delete(sceneId)); // a failure may be tried again later
  return picture;
}

function show() {
  clearTimeout(idle);
  if (!root || !box) {
    box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    Object.assign(box.style, { position: "fixed", left: "-10000px", top: "0", width: `${SIZE.width}px`, height: `${SIZE.height}px`, pointerEvents: "none" });
    document.body.append(box);
    root = createRoot(box);
  }
  const job = jobs[0];
  if (job) return root.render(<Painting job={job} />);
  idle = setTimeout(() => {
    root?.unmount();
    box?.remove();
    root = box = null;
  }, IDLE);
}

function finish(job: Job, url: string | null) {
  if (jobs[0] !== job) return; // already finished, by its picture or by running out of time
  jobs.shift();
  job.done(url);
  show();
}

/** The view, showing one job's scene. It stays the same view from job to job: only the scene in it changes. */
function Painting({ job }: { job: Job }) {
  const poses = useRef<Float32Array | null>(null);
  useEffect(() => {
    let canceled = false;
    poses.current = null; // no picture until this scene's own poses are in
    api.scenePose(job.sceneId).then(
      (pose) => !canceled && (poses.current = pose),
      () => finish(job, null),
    );
    const late = setTimeout(() => finish(job, null), PATIENCE);
    return () => {
      canceled = true;
      clearTimeout(late);
    };
  }, [job]);
  return <BenchView sceneId={job.sceneId} poses={poses} interactive={false} view="table" onStill={(url) => finish(job, url)} />;
}
