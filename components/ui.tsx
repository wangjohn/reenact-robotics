"use client";

/** The component kit: the small pieces every screen is built from. */
import { Check, ChevronDown, ChevronLeft, Ellipsis, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** The logo from `public/brand`. `compact` shows only the mark on a phone, where the name does not fit. */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center">
      {compact && <Image className="h-7 w-auto sm:hidden" src="/brand/mark.svg" alt="Reenact Robotics" width={64} height={64} unoptimized />}
      <Image className={cx("h-6 w-auto", compact && "max-sm:hidden")} src="/brand/logo-full.svg" alt="Reenact Robotics" width={375} height={64} unoptimized priority />
    </span>
  );
}

/** Two heights, 40px and 32px, with the 14px text. An icon button is square at the same heights. */
type ButtonLook = { variant?: "primary" | "ink" | "secondary" | "ghost"; size?: "md" | "sm" | "icon" | "icon-sm" };

const buttonClass = ({ variant = "secondary", size = "md" }: ButtonLook, className?: string) =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-control text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    { md: "h-10 px-4", sm: "h-8 px-3", icon: "size-10 shrink-0", "icon-sm": "size-8 shrink-0" }[size],
    variant === "primary" && "bg-primary text-white hover:bg-primary-ink",
    variant === "ink" && "bg-ink text-white hover:bg-ink/85", // the quiet way in, where green would be the only color on the page
    variant === "secondary" && "border border-line bg-white text-ink hover:bg-ground",
    variant === "ghost" && "text-muted hover:bg-ground hover:text-ink",
    className,
  );

export function Button({ variant, size, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & ButtonLook) {
  return <button {...props} className={buttonClass({ variant, size }, className)} />;
}

/** A link to another page that looks like a button. */
export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & ButtonLook) {
  return <Link {...props} className={buttonClass({ variant, size }, className)} />;
}

/** A page in the sidebar app. Every one has the same column, so its left edge stays put from page to page. */
export function Page({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex w-full max-w-5xl animate-rise flex-col gap-6 px-6 py-10">{children}</main>;
}

/** The top of a page: its title, one line under it, and an action on the right if there is one. The title sits at the same height on every page. */
export function PageHeader({ title, line, children }: { title: string; line?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {line && <p className="mt-1 text-sm text-muted">{line}</p>}
      </div>
      {children}
    </div>
  );
}

export function Card({ className, children, ...props }: HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return (
    <div {...props} className={cx("rounded-card border border-line bg-white", className)}>
      {children}
    </div>
  );
}

const TAG = {
  motion: "bg-primary-soft text-primary-ink",
  learned: "bg-second-soft text-second-ink",
  sensing: "bg-third-soft text-third-ink",
  neutral: "bg-ground text-muted",
  fail: "bg-fail-soft text-fail",
} as const;

export function Tag({ kind = "neutral", children }: { kind?: keyof typeof TAG; children: ReactNode }) {
  return <span className={cx("rounded-md px-1.5 py-0.5 text-xs font-medium", TAG[kind])}>{children}</span>;
}

const PILL = { approved: ["bg-primary-soft text-primary-ink", "bg-primary"], pending: ["bg-second-soft text-second-ink", "bg-second"], failed: ["bg-fail-soft text-fail", "bg-fail"] };

export function StatusPill({ tone, children }: { tone: keyof typeof PILL; children: ReactNode }) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap", PILL[tone][0])}
    >
      <span className={cx("size-1.5 rounded-full", PILL[tone][1])} />
      {children}
    </span>
  );
}

export function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-control bg-code p-3 font-mono text-xs leading-relaxed text-white">
      {children}
    </pre>
  );
}

/** One part of a side panel: a small label, an action on its right if there is one, then the content. Every panel is a column of these. */
export function Section({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <div className="flex h-8 items-center justify-between">
        <h3 className="text-xs font-semibold text-muted">{label}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One line of a list in a side panel: a number or a mark, a sentence, and its fine print under it. Steps, goals and checks all use it, so they line up. */
export function Row({ lead, detail, className, children }: { lead: ReactNode; detail?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cx("flex gap-3 py-1.5 text-sm", className)}>
      <span className="flex h-5 w-5 shrink-0 items-center text-xs text-muted tabular-nums">{lead}</span>
      <div className="min-w-0 flex-1">
        <p>{children}</p>
        {detail && <div className="text-muted">{detail}</div>}
      </div>
    </div>
  );
}

/** A line that opens to show more under it. */
export function Disclosure({ label, open, children }: { label: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b border-line last:border-b-0">
      <summary className="flex h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        {label}
        <ChevronDown className="size-4 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  );
}

/** The title bar of a card. Put a button after the title to show it on the right. */
export function CardHeader({ children }: { children: ReactNode }) {
  return <div className="flex min-h-12 items-center justify-between gap-2 border-b border-line px-4 text-sm font-semibold">{children}</div>;
}

/** One line that reports a result. The red one says something went wrong. */
export function Note({ tone = "fail", className, children }: { tone?: "fail" | "ok"; className?: string; children: ReactNode }) {
  return (
    <p role={tone === "fail" ? "alert" : "status"} className={cx("rounded-control px-3 py-2 text-sm", tone === "fail" ? "bg-fail-soft text-fail" : "bg-primary-soft text-primary-ink", className)}>
      {children}
    </p>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-5 border-b border-line" role="tablist">
      {options.map((option) => (
        <button
          key={option}
          role="tab"
          aria-selected={option === value}
          onClick={() => onChange(option)}
          className={cx(
            "-mb-px border-b-2 pb-2 text-sm font-medium",
            option === value ? "border-primary text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

// One focus ring for every control: the border turns green and thickens. The page-wide outline is off here so it does not draw a second ring.
const controlClass = "rounded-control border border-line bg-white px-3 text-sm placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-50";
/** For a textarea. Use `Input` and `Select` for the rest. */
export const inputClass = `w-full ${controlClass}`;

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, "h-10", className)} />;
}

/**
 * A dropdown as wide as its content. Pass `w-full` to fill the row, `small` to sit beside small buttons.
 * The only place a `<select>` is drawn (lint enforces it). The browser's arrow is hidden and ours
 * (`select-chevron` in app/globals.css) sits inside the same padding as the text, in every browser.
 */
export function Select({ small, className, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { small?: boolean }) {
  // eslint-disable-next-line no-restricted-syntax -- the one allowed <select>
  return <select {...props} className={cx(controlClass, "select-chevron truncate pr-9", small ? "h-8" : "h-10", className)} />;
}

/**
 * The card in the top-left corner of a full-screen page: a way back to Skills, where you are, then any actions.
 * The same on progress and Review, so the way out is always in the same place.
 */
/** `example` marks a skill that ships with the app, so a replay of it is not taken for this organization's own work. */
export function BackCard({ title, detail, example, children }: { title: string; detail?: string; example?: boolean; children?: ReactNode }) {
  return (
    <Card className={cx("flex min-w-0 items-center gap-2 p-1.5 shadow-float", !children && "pr-4")} data-testid="back-card">
      <Link href="/skills" aria-label="Back to Skills" className="grid size-8 shrink-0 place-items-center rounded-control text-muted hover:bg-ground hover:text-ink">
        <ChevronLeft className="size-5" />
      </Link>
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <span className="text-muted max-sm:hidden">Skills</span>
        <span className="text-line max-sm:hidden">/</span>
        <span className="truncate font-medium">
          {title} {detail && <span className="font-normal text-muted max-sm:hidden">{detail}</span>}
        </span>
        {example && <Tag>Example</Tag>}
      </span>
      {children && (
        <>
          <span className="mx-1 h-6 w-px shrink-0 bg-line" />
          {children}
        </>
      )}
    </Card>
  );
}

export type MenuItem = { label: string; icon: LucideIcon; onSelect: () => void; checked?: boolean; disabled?: boolean };

/** Closes a menu on a press anywhere outside it and on Escape. Put the returned ref on the element that holds the button and the menu. */
export function useDismiss(open: boolean, close: () => void) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => root.current?.contains(e.target as Node) || close();
    const escape = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open, close]);
  return root;
}

/** A "More" button that opens a short list of actions below it, anchored to its right edge. */
export function Menu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, useCallback(() => setOpen(false), []));
  return (
    <div ref={root} className="relative">
      <Button variant="ghost" size="icon" aria-label="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis className="size-5" />
      </Button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-20 mt-1 flex w-56 flex-col rounded-card border border-line bg-white p-1.5 shadow-float">
          {items.map(({ label, icon: Icon, onSelect, checked, disabled }) => (
            <button
              key={label}
              role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={checked}
              disabled={disabled}
              className="flex h-10 items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-ground disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
            >
              <Icon className="size-4 text-muted" />
              <span className="flex-1">{label}</span>
              {checked && <Check className="size-4 text-primary" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export type Choice = { title: string; detail: string; onSelect: () => void };

/** A quiet button that opens a few choices above it, each with a line saying what it is. For a footer's right end. */
export function ChoiceMenu({ label, icon: Icon, disabled, choices }: { label: string; icon: LucideIcon; disabled?: boolean; choices: Choice[] }) {
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, useCallback(() => setOpen(false), []));
  return (
    <div ref={root} className="relative">
      <Button variant="ghost" size="sm" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon className="size-4" />
        {label}
      </Button>
      {open && (
        <div role="menu" aria-label={label} className="absolute right-0 bottom-full z-20 mb-1 flex w-80 max-w-[calc(100vw-3rem)] flex-col rounded-card border border-line bg-white p-1.5 shadow-float">
          {choices.map(({ title, detail, onSelect }) => (
            <button
              key={title}
              role="menuitem"
              className="flex flex-col gap-0.5 rounded-md px-2.5 py-2 text-left hover:bg-ground"
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
            >
              <span className="text-sm font-medium">{title}</span>
              <span className="text-sm text-muted">{detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
