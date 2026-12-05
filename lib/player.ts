"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type RunEvent, type Simulation } from "./api";

/**
 * Plays a simulation run from the backend, live or saved. Frames and events are
 * fetched as they are produced and shown at the run's own frame rate, so a live
 * run and a replay look the same.
 */
export function useSimulationPlayer(simId: number | null, benchId: number | null) {
  const poses = useRef<Float32Array | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // With nothing playing, show the bench at rest.
  useEffect(() => {
    if (simId !== null || benchId === null) return;
    let cancelled = false;
    api.benchPose(benchId).then(
      (pose) => !cancelled && (poses.current = pose),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => void (cancelled = true);
  }, [simId, benchId]);

  useEffect(() => {
    if (simId === null) return;
    let cancelled = false;
    let frames = new Float32Array(0);
    let stride = 0;
    let fps = 30;
    let finished = false;
    let all: RunEvent[] = [];
    let shown = 0;
    const started = performance.now();

    const poll = async () => {
      while (!cancelled && !finished) {
        try {
          const status = await api.simulation(simId, all.length);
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
          if (!cancelled) setSimulation(status);
          finished = status.status !== "running" && frames.length / stride >= status.n_frames;
        } catch (e) {
          if (!cancelled) setError((e as Error).message);
          return;
        }
        if (!finished) await new Promise((resolve) => setTimeout(resolve, 150));
      }
    };

    const tick = () => {
      if (cancelled) return;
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
    setSimulation(null);
    setError(null);
    setPlaying(true);
    void poll();
    requestAnimationFrame(tick);
    return () => void (cancelled = true);
  }, [simId]);

  const clearError = useCallback(() => setError(null), []);
  return { poses, events, simulation, playing, error, clearError };
}

/** Playback speed relative to simulated time. */
const SPEED = 2;
