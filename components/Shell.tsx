"use client";

import { House, LayoutGrid, PanelLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";
import { Button, Logo } from "./ui";

const PAGES = [
  { href: "/", label: "Home", icon: House },
  { href: "/skills", label: "Skills", icon: LayoutGrid },
];

// Whether the sidebar is open is remembered in this browser.
const KEY = "reenact.sidebar";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const isOpen = () => localStorage.getItem(KEY) !== "closed";

/** The sidebar and the page beside it. Closed, the sidebar is a strip of icons. */
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const open = useSyncExternalStore(subscribe, isOpen, () => true);
  const toggle = () => {
    localStorage.setItem(KEY, open ? "closed" : "open");
    listeners.forEach((listener) => listener());
  };
  // Labels are clipped by the sidebar's edge as it narrows, and fade so they do not look cut off.
  const label = `transition-opacity duration-200 ${open ? "max-sm:opacity-0" : "opacity-0"}`;

  return (
    <div className="flex min-h-dvh flex-1">
      <aside
        className={`sticky top-0 flex h-dvh shrink-0 flex-col gap-4 overflow-hidden border-r border-line bg-white p-3 transition-[width] duration-200 ease-out max-sm:w-17 ${open ? "w-52" : "w-17"}`}
      >
        <div className="flex h-11 items-center justify-between gap-2">
          {open && (
            <Link href="/" className="pl-2 max-sm:hidden">
              <Logo />
            </Link>
          )}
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
                <span className={label}>{name}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
