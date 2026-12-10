"use client";

import { House, LayoutGrid, Menu, PanelLeft, Settings, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useLook } from "./LookPicker";
import { SideList } from "./SessionViews";
import { Button, Card, Logo } from "./ui";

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

/** The sidebar and the page beside it. Closed, the sidebar is a strip of icons. A phone gets a thin top bar with a menu instead. */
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
  const [menu, setMenu] = useState<string | null>(null); // the page the phone menu was opened on: it closes when the page changes
  const menuOpen = menu === path;
  const look = useLook(); // a trial layout brings its own sidebar
  if (look !== "current") {
    return (
      <div className="flex min-h-dvh flex-1" data-shell={look}>
        <SideList look={look} path={path} pages={PAGES} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-1 max-sm:flex-col">
      {/* A phone: the logo top left, and one menu button top right that holds the pages. */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-line bg-white pr-2 pl-4 sm:hidden">
        <Link href="/" aria-label="Home">
          <Logo />
        </Link>
        <Button variant="ghost" size="icon" aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenu(menuOpen ? null : path)}>
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
        {menuOpen && (
          <Card className="absolute top-full right-2 mt-1 w-48 p-1 shadow-float">
            <nav aria-label="Pages" className="flex flex-col">
              {PAGES.map(({ href, label: name, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={path === href ? "page" : undefined}
                  onClick={() => setMenu(null)}
                  className={`flex h-10 items-center gap-3 rounded-control px-3 text-sm font-medium ${path === href ? "bg-primary-soft text-primary-ink" : "text-ink hover:bg-ground"}`}
                >
                  <Icon className="size-5 shrink-0" />
                  {name}
                </Link>
              ))}
            </nav>
          </Card>
        )}
      </header>
      <aside
        className={`sticky top-0 flex h-dvh w-56 shrink-0 flex-col gap-4 overflow-hidden border-r border-line bg-white p-3 ease-out in-data-[sidebar=closed]:w-17 max-sm:hidden ${moved ? "transition-[width] duration-200" : ""}`}
      >
        <div className="flex h-10 items-center justify-between gap-2">
          <Link href="/" className="in-data-[sidebar=closed]:hidden">
            <Logo />
          </Link>
          <Button variant="ghost" size="icon" aria-label={open ? "Close the sidebar" : "Open the sidebar"} aria-expanded={open} onClick={toggle}>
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
                className={`flex h-10 items-center gap-3 rounded-control px-3 text-sm font-medium whitespace-nowrap transition-colors ${current ? "bg-primary-soft text-primary-ink" : "text-muted hover:bg-ground hover:text-ink"}`}
              >
                <Icon className="size-5 shrink-0" />
                <span className="transition-opacity duration-200 in-data-[sidebar=closed]:opacity-0">{name}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
