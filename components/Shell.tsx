"use client";

import { House, LayoutGrid, Menu, PanelLeft, Plus, Settings, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@/lib/api";
import { title } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";
import { LOOKS, useLook } from "./LookPicker";
import { Button, ButtonLink, Card, Logo } from "./ui";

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
  const kind = LOOKS[useLook()].shell; // a trial layout may bring its own navigation
  if (kind === "top") return <TopShell path={path}>{children}</TopShell>;
  if (kind !== "side") return <SideShell path={path} kind={kind}>{children}</SideShell>;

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

/** Trial navigation: one bar across the top. The pages on the left after the logo, the one action on the right. */
function TopShell({ path, children }: { path: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-1 flex-col" data-shell="top">
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-8 border-b border-line bg-white px-6">
        <Link href="/" aria-label="Home">
          <Logo compact />
        </Link>
        <nav aria-label="Pages" className="flex h-full items-stretch gap-1">
          {PAGES.map(({ href, label: name }) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={`flex items-center border-b-2 px-3 text-sm font-medium ${path === href ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              {name}
            </Link>
          ))}
        </nav>
        <ButtonLink href="/teach" variant="primary" size="sm" className="ml-auto">
          <Plus className="size-4" />
          Teach a skill
        </ButtonLink>
      </header>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * Trial navigation down the side. "dense": a narrow sidebar with the action on top and your skills under the pages.
 * "list": a wide one that is mostly the list of skills, like a list of conversations. "rail": icons only.
 */
function SideShell({ path, kind, children }: { path: string; kind: "dense" | "list" | "rail"; children: ReactNode }) {
  const skills = useLoad(api.skills, []).data ?? [];
  const rail = kind === "rail";
  const pages = (
    <nav aria-label="Pages" className={`flex flex-col gap-0.5 ${rail ? "items-center gap-2" : ""}`}>
      {PAGES.map(({ href, label: name, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          title={name}
          aria-current={path === href ? "page" : undefined}
          className={`flex items-center gap-2.5 text-sm font-medium ${rail ? "size-11 justify-center rounded-full" : "h-8 rounded-control px-2.5"} ${path === href ? "bg-primary-soft text-primary-ink" : "text-muted hover:bg-ground hover:text-ink"}`}
        >
          <Icon className={rail ? "size-5" : "size-4 shrink-0"} />
          {!rail && name}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-dvh flex-1" data-shell={kind}>
      <aside className={`sticky top-0 flex h-dvh shrink-0 flex-col gap-4 border-r border-line bg-white p-3 max-sm:hidden ${rail ? "w-17 items-center" : kind === "list" ? "w-72" : "w-60"}`}>
        <Link href="/" aria-label="Home" className="flex h-10 items-center px-1">
          {rail ? <Image className="size-8" src="/brand/mark.svg" alt="Reenact Robotics" width={64} height={64} unoptimized /> : <Logo />}
        </Link>
        {rail ? (
          <ButtonLink href="/teach" variant="primary" size="icon" aria-label="Teach a skill" title="Teach a skill" className="rounded-full">
            <Plus className="size-5" />
          </ButtonLink>
        ) : (
          <ButtonLink href="/teach" variant={kind === "list" ? "primary" : "secondary"} className="w-full" data-wide>
            <Plus className="size-4" />
            {kind === "list" ? "New skill" : "Teach a skill"}
          </ButtonLink>
        )}
        {kind !== "list" && pages}
        {!rail && (
          <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
            <h3 className="px-2.5 pb-1 text-xs font-semibold text-muted">{kind === "list" ? "Skills" : "Your skills"}</h3>
            {skills.map((skill) => (
              <Link key={skill.id} href={`/skills/${skill.id}`} className={`flex items-center gap-2.5 rounded-control px-2.5 text-sm text-ink hover:bg-ground ${kind === "list" ? "py-2" : "h-8"}`}>
                <span className={`size-2 shrink-0 rounded-full ${skill.approved ? "bg-primary" : "bg-second"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{title(skill.name)}</span>
                  {kind === "list" && <span className="block truncate text-xs text-muted">{skill.approved ? "Approved" : "Needs review"} · version {skill.version}</span>}
                </span>
              </Link>
            ))}
          </div>
        )}
        {kind === "list" && <div className="border-t border-line pt-3">{pages}</div>}
        {rail && <span className="flex-1" />}
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
