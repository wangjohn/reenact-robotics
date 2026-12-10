"use client";

import { Check, Palette } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Button, Card } from "./ui";

/** The trial looks, in the order they are offered. Each is a block of the same name in app/looks.css. */
export const LOOKS = [
  ["current", "Current", "As the site is today"],
  ["tidy", "Tidy", "Today's look, ink buttons, green only for status"],
  ["linear", "Linear light", "Dense, small type, indigo accent"],
  ["linear-dark", "Linear dark", "The same, on near-black"],
  ["mono", "Mono", "v0: black and white, hairlines, Geist"],
  ["soft", "Soft", "Devin: floating white cards, pill buttons"],
  ["studio", "Studio", "Gray studio ground, big quiet headings"],
  ["blueprint", "Blueprint", "Square corners, mono labels, one blue"],
  ["paper", "Paper", "Warm paper, serif headings"],
  ["night", "Night", "Navy with a violet accent"],
] as const;

const KEY = "reenact.look";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const look = () => document.documentElement.dataset.look ?? null;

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

/** A small picker in the bottom-right corner for trying the looks on the real pages. It only shows after an address with ?looks was opened in this browser. */
export function LookPicker() {
  const current = useSyncExternalStore(subscribe, look, () => null);
  const [open, setOpen] = useState(false);
  if (current === null) return null;
  return (
    <div className="fixed right-3 bottom-3 z-50 flex flex-col items-end gap-2" data-testid="look-picker">
      {open && (
        <Card className="flex w-72 flex-col p-1.5 shadow-float">
          {LOOKS.map(([name, label, line]) => (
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
        {LOOKS.find(([name]) => name === current)?.[1] ?? "Look"}
      </Button>
    </div>
  );
}
