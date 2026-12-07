"use client";

import { useCallback, useEffect, useState } from "react";
import type { TeachingSession } from "./api";
import { asOf, playbackLength, sessionTime } from "./playback";

/** Loads something from the backend. `reload` fetches it again. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; reload: () => void; set: (value: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let canceled = false;
    load().then(
      (value) => !canceled && (setData(value), setError(null)),
      (e: Error) => !canceled && setError(e.message),
    );
    return () => void (canceled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, reload, set: setData };
}

/** Runs a button's work one at a time: `busy` while it runs, `error` if it throws. */
export function useAction(): { busy: boolean; error: string | null; act: (work: () => Promise<void>) => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act };
}

/** Plays a finished session back from the start when `on` (see playback.ts). `skip` jumps to the end. */
export function usePlayback(session: TeachingSession | null, on: boolean): { session: TeachingSession | null; playing: boolean; skip: () => void } {
  const [clock, setClock] = useState(0);
  const [done, setDone] = useState(!on);
  const loaded = session !== null;
  useEffect(() => {
    if (!on || !loaded) return;
    const started = performance.now();
    const timer = setInterval(() => setClock((performance.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [on, loaded]);
  const playing = on && !done && !!session && session.status !== "working" && clock < playbackLength(session.log);
  return { session: playing ? asOf(session, sessionTime(session.log, clock)) : session, playing, skip: () => setDone(true) };
}
