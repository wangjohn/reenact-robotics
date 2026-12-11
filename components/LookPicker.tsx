"use client";

import { useSyncExternalStore } from "react";

/**
 * Which layout this browser shows. The sidebar layout ("list": components/SessionViews.tsx, app/looks.css) is the
 * default. An address with ?preview=off puts the older layout back and ?preview=sidebar undoes that: the inline script
 * in app/layout.tsx remembers the choice and sets data-look on <html> before the first paint.
 */
export type Look = "current" | "list";

const subscribe = () => () => {}; // it only changes with a page load
const look = () => document.documentElement.dataset.look ?? null;

export function useLook(): Look {
  return useSyncExternalStore(subscribe, look, () => "list") === "list" ? "list" : "current"; // the server draws the default
}
