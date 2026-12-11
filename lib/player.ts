"use client";

import { useEffect, useRef, useState } from "react";
import { api, type RunEvent, type Simulation } from "./api";

/**
 * Plays a simulation run from the backend, live or saved. Frames and events are
 * fetched as they are produced and shown at the run's own frame rate, so a live
 * run and a replay look the same.
 * With nothing playing it shows the scene at rest, or with `end` the table as that finished run left it.
 */
export function useSimulationPlayer(simId: number | null, sceneId: number | null, end?: { id: number; n_frames: number } | null) {
  const poses = useRef<Float32Array | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [simulation, setSimulation] = useState<Simulation | null>(null); // the run being shown: its scene and, once it ends, its goals
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // With nothing playing, show the scene at rest, or the last frame of the run given as `end`.
  const endId = end?.id ?? null;
  const endFrame = (end?.n_frames ?? 0) - 1;
  useEffect(() => {
    if (simId !== null || sceneId === null) return;
    let canceled = false;
    (endId !== null && endFrame >= 0 ? api.frames(endId, endFrame) : api.scenePose(sceneId)).then(
      (pose) => !canceled && (poses.current = pose),
      (e: Error) => !canceled && setError(e.message),
    );
    return () => void (canceled = true);
  }, [simId, sceneId, endId, endFrame]);

  useEffect(() => {
    if (simId === null) return;
    let canceled = false;
    let frames = new Float32Array(0);
    let stride = 0;
    let fps = 30;
    let finished = false;
    let all: RunEvent[] = [];
    let shown = 0;
    const started = performance.now();

    const poll = async () => {
      while (!canceled && !finished) {
        try {
          const status = await api.simulation(simId, all.length);
          if (!canceled) setSimulation(status);
          stride = status.n_bodies * 7;
          fps = status.fps;
          all = [...all, ...status.events];
          const have = stride ? frames.length / stride : 0;
          if (status.n_frames > have) {
            const more = await api.frames(simId, have);
            const joined = new Float32Array(frames.length + more.length);
            joined.set(frames);
            joined.set(more, frames.length);
            frames = joined;
          }
          finished = status.status !== "running" && frames.length / stride >= status.n_frames;
        } catch (e) {
          if (!canceled) setError((e as Error).message);
          return;
        }
        if (!finished) await new Promise((resolve) => setTimeout(resolve, 150));
      }
    };

    const tick = () => {
      if (canceled) return;
      const have = stride ? frames.length / stride : 0;
      const want = Math.floor(((performance.now() - started) / 1000) * fps * SPEED);
      const index = Math.min(want, have - 1);
      if (index >= 0) poses.current = frames.subarray(index * stride, (index + 1) * stride);
      const visible = all.filter((e) => e.frame <= index + 1).length;
      if (visible !== shown) {
        shown = visible;
        setEvents(all.slice(0, visible));
      }
      if (finished && index >= have - 1) {
        setEvents(all);
        setPlaying(false);
        return;
      }
      requestAnimationFrame(tick);
    };

    // Starting a run resets what is on screen; this is the subscription's setup.
    setEvents([]); // eslint-disable-line react-hooks/set-state-in-effect
    setError(null);
    setPlaying(true);
    void poll();
    requestAnimationFrame(tick);
    return () => void (canceled = true);
  }, [simId]);

  return { poses, events, simulation: simulation?.id === simId ? simulation : null, playing, error };
}

/** Playback speed relative to simulated time. */
const SPEED = 2;
