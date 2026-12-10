import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "./ui";

/** Where questions about the policies go. Shown on both pages. */
export const CONTACT = "hello@reenactrobotics.com";
export const UPDATED = "December 10, 2026";

export function Contact() {
  return <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;
}

/** The links to the two policies, for the foot of a public page. */
export function LegalLinks() {
  return (
    <nav className="flex gap-4" aria-label="Policies">
      <Link className="hover:text-ink" href="/privacy">Privacy</Link>
      <Link className="hover:text-ink" href="/terms">Terms</Link>
    </nav>
  );
}

/** A policy page: the logo, a title, and plain text in one narrow column. Public, like the homepage. */
export function Legal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-studio px-5 py-4 sm:px-12 sm:py-7">
      <header>
        <Link href="/" className="inline-block"><Logo /></Link>
      </header>
      <main className="mx-auto flex max-w-2xl animate-rise flex-col gap-4 py-12 leading-relaxed [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:marker:text-muted">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-muted">Last updated {UPDATED}</p>
        </div>
        {children}
      </main>
      <footer className="mx-auto flex max-w-2xl items-center justify-between border-t border-line pt-5 pb-3 text-sm text-muted">
        <span>© 2026 Reenact Robotics</span>
        <LegalLinks />
      </footer>
    </div>
  );
}
