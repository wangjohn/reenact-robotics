"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether this browser is previewing the trial layout (components/SessionViews.tsx, app/looks.css). An address with
 * ?preview=sidebar turns it on and ?preview=off turns it off: the inline script in app/layout.tsx remembers the choice
 * and sets data-look on <html> before the first paint.
 */
export type Look = "current" | "list";

const subscribe = () => () => {}; // it only changes with a page load
const look = () => document.documentElement.dataset.look ?? null;

export function useLook(): Look {
  return useSyncExternalStore(subscribe, look, () => null) === "list" ? "list" : "current";
}
