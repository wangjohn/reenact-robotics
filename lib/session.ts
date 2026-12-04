/**
 * What the three screens share: what the teacher gave, the agent's log, the
 * skill being worked on, and the bench. Lives in memory for the tab; saved
 * skills go to the skill store.
 */
"use client";

import { useSyncExternalStore } from "react";
import type { Frame } from "@/agent/frames";
import { STORE_KEY, type Skill } from "@/runtime/skill";
import { Scene } from "@/sim/scene";

export type LogEntry = {
  id: number;
  kind: "note" | "thinking" | "tool" | "question" | "error" | "done";
  text: string;
  detail?: string;
  status?: "running" | "ok" | "failed";
  image?: string;
};

export type PendingQuestion = {
  question: string;
  suggestions: string[];
  answer: (text: string) => void;
};

export type Session = {
  videoUrl: string | null;
  videoName: string | null;
  protocol: string | null;
  prompt: string;
  entries: LogEntry[];
  keyframes: Frame[];
  question: PendingQuestion | null;
  skill: Skill | null;
  phase: "idle" | "working" | "ready" | "error";
  lastRender: string | null;
  passcode: string;
};

const initial: Session = {
  videoUrl: null,
  videoName: null,
  protocol: null,
  prompt: "",
  entries: [],
  keyframes: [],
  question: null,
  skill: null,
  phase: "idle",
  lastRender: null,
  passcode: "",
};

let state = initial;
let nextId = 1;
const listeners = new Set<() => void>();

/** The bench shown on screen. Headless runs work on a clone of it. */
export const bench = new Scene({ tubes: 6, seed: 7 });

export const session = {
  get: () => state,
  set(patch: Partial<Session>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
  log(entry: Omit<LogEntry, "id">): number {
    const id = nextId++;
    this.set({ entries: [...state.entries, { ...entry, id }] });
    return id;
  },
  update(id: number, patch: Partial<LogEntry>) {
    this.set({ entries: state.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useSession(): Session {
  return useSyncExternalStore(session.subscribe, session.get, () => initial);
}

/** Re-render when the scene changes. Returns a counter that changes on every update. */
export function useSceneVersion(scene: Scene): number {
  return useSyncExternalStore(
    (onChange) => {
      const off = scene.subscribe(() => {
        versions.set(scene, (versions.get(scene) ?? 0) + 1);
        onChange();
      });
      return off;
    },
    () => versions.get(scene) ?? 0,
    () => 0,
  );
}
const versions = new WeakMap<Scene, number>();

/** The saved skills, read from the browser's store. */
export function useSkills(): Skill[] {
  const raw = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("storage", onChange);
      return () => window.removeEventListener("storage", onChange);
    },
    () => localStorage.getItem(STORE_KEY) ?? "[]",
    () => "[]",
  );
  try {
    return JSON.parse(raw) as Skill[];
  } catch {
    return [];
  }
}
