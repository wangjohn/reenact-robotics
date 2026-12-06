"use client";

import { House, LayoutGrid, PanelLeft, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Logo } from "./ui";

const PAGES = [
  { href: "/", label: "Home", icon: House },
  { href: "/skills", label: "Skills", icon: LayoutGrid },
  { href: "/settings", label: "Settings", icon: Settings },
];

// Whether the sidebar is open is remembered in this browser. The root layout copies it onto <html>
// as data-sidebar before the first paint, and the styles below read it from there.
const KEY = "reenact.sidebar";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const isOpen = () => document.documentElement.dataset.sidebar !== "closed";

/** The sidebar and the page beside it. Closed, or on a phone, the sidebar is a strip of icons. */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const open = useSyncExternalStore(subscribe, isOpen, () => true);
  const [moved, setMoved] = useState(false); // slide only when the button is pressed, never as the page loads
  const toggle = () => {
    const next = open ? "closed" : "open";
    document.documentElement.dataset.sidebar = next;
    localStorage.setItem(KEY, next);
    setMoved(true);
    listeners.forEach((listener) => listener());
  };

  return (
    <div className="flex min-h-dvh flex-1">
      <aside
        className={`sticky top-0 flex h-dvh w-52 shrink-0 flex-col gap-4 overflow-hidden border-r border-line bg-white p-3 ease-out in-data-[sidebar=closed]:w-17 max-sm:w-17 ${moved ? "transition-[width] duration-200" : ""}`}
      >
        <div className="flex h-11 items-center justify-between gap-2">
          <Link href="/" className="pl-2 in-data-[sidebar=closed]:hidden max-sm:hidden">
            <Logo />
          </Link>
          <Button variant="ghost" size="icon" className="max-sm:hidden" aria-label={open ? "Close the sidebar" : "Open the sidebar"} aria-expanded={open} onClick={toggle}>
            <PanelLeft className="size-5" />
          </Button>
        </div>
        <nav aria-label="Pages" className="flex flex-col gap-1">
          {PAGES.map(({ href, label: name, icon: Icon }) => {
            const current = path === href;
            return (
              <Link
                key={href}
                href={href}
                title={name}
                aria-current={current ? "page" : undefined}
                className={`flex h-11 items-center gap-3 rounded-control px-3 text-sm font-medium whitespace-nowrap transition-colors ${current ? "bg-primary-soft text-primary-ink" : "text-muted hover:bg-ground hover:text-ink"}`}
              >
                <Icon className="size-5 shrink-0" />
                <span className="transition-opacity duration-200 in-data-[sidebar=closed]:opacity-0 max-sm:opacity-0">{name}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
