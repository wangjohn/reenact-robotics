"use client";

import { ChevronsUpDown, House, LayoutGrid, LogOut, Menu, PanelLeft, Settings, User, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";
import { Button, Card, Logo } from "./ui";

const PAGES = [
  { href: "/", label: "Home", icon: House },
  { href: "/skills", label: "Skills", icon: LayoutGrid },
];

const itemClass = "flex h-10 items-center gap-3 rounded-control px-3 text-left text-sm font-medium text-ink hover:bg-ground";

/** Sign out, then load the sign-in page afresh, so no page Next.js kept in memory still shows the old account. */
// eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load is the point
const signOut = () => void authClient.signOut().then(() => window.location.assign("/sign-in"));

/** Who is signed in: a round badge with their initial, then their name over their email. */
function Who({ name, email }: { name?: string; email?: string }) {
  const initial = (name || email || "").trim().charAt(0).toUpperCase();
  return (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-semibold text-primary-ink">
        {initial || <User className="size-4" />}
      </span>
      <span className="min-w-0 flex-1 text-left leading-tight">
        <span className="block truncate text-sm font-medium text-ink">{name || "Account"}</span>
        {email && <span className="block truncate text-xs text-muted">{email}</span>}
      </span>
    </>
  );
}

/** Settings and Sign out, the two things the account menu holds, on a phone and in the sidebar alike. */
function AccountItems({ path, onPick }: { path: string; onPick: () => void }) {
  return (
    <>
      <Link href="/settings" role="menuitem" aria-current={path === "/settings" ? "page" : undefined} onClick={onPick} className={itemClass}>
        <Settings className="size-5 shrink-0 text-muted" />
        Settings
      </Link>
      <button type="button" role="menuitem" onClick={signOut} className={itemClass}>
        <LogOut className="size-5 shrink-0 text-muted" />
        Sign out
      </button>
    </>
  );
}

/**
 * The account button at the foot of the sidebar: who is signed in, and a menu above it with Settings and Sign out.
 * With the sidebar closed only the badge shows. The menu is fixed to the window so the narrow sidebar does not clip it.
 */
function AccountMenu({ path, name, email }: { path: string; name?: string; email?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => root.current?.contains(e.target as Node) || setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={root} className="mt-auto">
      <button
        type="button"
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        title={email ?? "Account"}
        onClick={() => setOpen(!open)}
        className={`flex h-12 w-full items-center gap-3 rounded-control px-1.5 transition-colors hover:bg-ground ${open || path === "/settings" ? "bg-ground" : ""}`}
      >
        <Who name={name} email={email} />
        <ChevronsUpDown className="size-4 shrink-0 text-muted" />
      </button>
      {open && (
        <div role="menu" aria-label="Account" className="fixed bottom-17 left-3 z-40 flex w-60 flex-col rounded-card border border-line bg-white p-1 shadow-float">
          <div className="flex items-center gap-3 px-1.5 py-2">
            <Who name={name} email={email} />
          </div>
          <div className="my-1 h-px bg-line" />
          <AccountItems path={path} onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

// Whether the sidebar is open is remembered in this browser. The root layout copies it onto <html>
// as data-sidebar before the first paint, and the styles below read it from there.
const KEY = "reenact.sidebar";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const isOpen = () => document.documentElement.dataset.sidebar !== "closed";

/**
 * The sidebar and the page beside it: the pages at the top, the account at the foot. Closed, the sidebar is a strip
 * of icons. A phone gets a thin top bar with one menu instead, which holds the pages and the account.
 */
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
  const user = authClient.useSession().data?.user;

  return (
    <div className="flex min-h-dvh flex-1 max-sm:flex-col">
      {/* A phone: the logo top left, and one menu button top right that holds the pages and the account. */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-line bg-white pr-2 pl-4 sm:hidden">
        <Link href="/" aria-label="Home">
          <Logo />
        </Link>
        <Button variant="ghost" size="icon" aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenu(menuOpen ? null : path)}>
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
        {menuOpen && (
          <Card className="absolute top-full right-2 mt-1 w-60 p-1 shadow-float">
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
            <div className="my-1 h-px bg-line" />
            <div role="menu" aria-label="Account" className="flex flex-col">
              <div className="flex items-center gap-3 px-1.5 py-2">
                <Who name={user?.name} email={user?.email} />
              </div>
              <AccountItems path={path} onPick={() => setMenu(null)} />
            </div>
          </Card>
        )}
      </header>
      <aside
        className={`sticky top-0 z-20 flex h-dvh w-56 shrink-0 flex-col gap-4 overflow-hidden border-r border-line bg-white p-3 ease-out in-data-[sidebar=closed]:w-17 max-sm:hidden ${moved ? "transition-[width] duration-200" : ""}`}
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
        <AccountMenu path={path} name={user?.name} email={user?.email} />
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
