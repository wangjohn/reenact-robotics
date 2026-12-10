"use client";

import { useCallback, useEffect, useState } from "react";
import type { TeachingSession } from "./api";
import { asOf, playbackLength, sessionTime } from "./playback";

/**
 * Loads something from the backend. `reload` fetches it again.
 * When `deps` change (another skill's id, say), `data` is null until the new answer arrives: never what was loaded for the old ones.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; reload: () => void; set: (value: T) => void } {
  const key = JSON.stringify(deps); // what the data is for
  const [loaded, setLoaded] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let canceled = false;
    load().then(
      (data) => !canceled && setLoaded({ key, data, error: null }),
      (e: Error) => !canceled && setLoaded((was) => ({ key, data: was.key === key ? was.data : null, error: e.message })),
    );
    return () => void (canceled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const current = loaded.key === key ? loaded : { data: null, error: null };
  return { data: current.data, error: current.error, reload, set: (data) => setLoaded({ key, data, error: null }) };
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
