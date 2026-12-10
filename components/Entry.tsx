import Link from "next/link";
import type { ReactNode } from "react";
import { LegalLinks } from "./Legal";
import { Logo } from "./ui";

/** The frame of the pages before the app (signing in, an invitation): the homepage's ground, logo, table and footer, so the way in looks like the homepage. */
export function Entry({ title, line, children }: { title: string; line?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col bg-studio px-5 py-4 sm:px-12 sm:py-7">
      <header className="flex h-10 items-center">
        <Link href="/">
          <Logo />
        </Link>
      </header>
      <div className="my-auto grid items-center gap-12 py-12 lg:grid-cols-[minmax(0,24rem)_1fr] lg:gap-20">
        <div className="flex w-full max-w-sm animate-rise flex-col gap-6">
          <div>
            <h1 className="text-5xl leading-[1.05] font-medium tracking-[-0.04em] sm:text-6xl">{title}</h1>
            {line && <p className="mt-3 text-base text-muted">{line}</p>}
          </div>
          {children}
        </div>
        {/* The homepage's table, as a still: the same scene without the cost or the motion. Its backdrop is the studio ground, so it has no edge. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/welcome/still-wide.webp" alt="" width={943} height={832} className="hidden max-h-[72dvh] w-full animate-fade justify-self-center object-contain lg:block" />
      </div>
      <footer className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        © 2026 Reenact Robotics
        <LegalLinks />
      </footer>
    </main>
  );
}
