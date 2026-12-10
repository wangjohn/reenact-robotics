"use client";

import { Check, Palette } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Button, Card } from "./ui";

/**
 * The trial layouts, in the order they are offered. Each has a block of the same name in app/looks.css
 * for its colors and button shapes, and says here which navigation and which Skills page it uses.
 */
export const LOOKS = {
  current: { label: "Current", line: "As the site is today", shell: "side", skills: "cards" },
  workbench: { label: "Workbench", line: "Linear: dense sidebar with your skills, skills as a table", shell: "dense", skills: "rows" },
  composer: { label: "Composer", line: "v0: top bar, Home is one big teach box", shell: "top", skills: "cards" },
  sessions: { label: "Sessions", line: "Devin: skills listed down the side, one skill featured", shell: "list", skills: "feature" },
  gallery: { label: "Gallery", line: "Icon rail, large picture tiles, big pill buttons", shell: "rail", skills: "tiles" },
  console: { label: "Console", line: "Top tabs, counts strip, ruled table, block buttons", shell: "top", skills: "rows" },
} as const;
export type Look = keyof typeof LOOKS;

const KEY = "reenact.look";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const look = () => document.documentElement.dataset.look ?? null;

/** The layout the site is drawn in. "current" unless the picker chose another. */
export function useLook(): Look {
  const name = useSyncExternalStore(subscribe, look, () => null);
  return name && name in LOOKS ? (name as Look) : "current";
}

/** Draws the site in a look and remembers it, or with null puts the picker away. */
function choose(name: string | null) {
  if (name) {
    document.documentElement.dataset.look = name;
    localStorage.setItem(KEY, name);
  } else {
    delete document.documentElement.dataset.look;
    localStorage.removeItem(KEY);
  }
  listeners.forEach((listener) => listener());
}

/** A small picker in the bottom-right corner for trying the layouts on the real pages. It only shows after an address with ?looks was opened in this browser. */
export function LookPicker() {
  const current = useSyncExternalStore(subscribe, look, () => null);
  const [open, setOpen] = useState(false);
  if (current === null) return null;
  return (
    <div className="fixed right-3 bottom-3 z-50 flex flex-col items-end gap-2" data-testid="look-picker">
      {open && (
        <Card className="flex w-80 flex-col p-1.5 shadow-float">
          {Object.entries(LOOKS).map(([name, { label, line }]) => (
            <button key={name} aria-pressed={name === current} onClick={() => choose(name)} className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-ground">
              <span className="flex-1">
                <span className="font-medium">{label}</span>
                <span className="block text-xs text-muted">{line}</span>
              </span>
              {name === current && <Check className="size-4 text-primary" />}
            </button>
          ))}
          <button onClick={() => choose(null)} className="mt-1 rounded-md border-t border-line px-2.5 py-2 text-left text-xs text-muted hover:bg-ground">
            Hide this picker
          </button>
        </Card>
      )}
      <Button size="sm" className="shadow-float" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Palette className="size-4" />
        {LOOKS[current as Look]?.label ?? "Look"}
      </Button>
    </div>
  );
}
