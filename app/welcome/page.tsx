import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import { WelcomeScene } from "@/components/WelcomeScene";
import { ButtonLink, Logo } from "@/components/ui";

export const metadata: Metadata = {
  metadataBase: new URL("https://reenactrobotics.com"),
  title: "Reenact Robotics",
  description: "Robots that learn by watching. Record a video of a task. Reenact figures out how a robot can do it and then shows it running in a simulation.",
  openGraph: { images: ["/brand/png/og-image.png"] },
};

/** The public homepage: one screen that says what Reenact is, and a way in. Shown at "/" to a visitor who is not signed in. */
export default function WelcomePage() {
  return (
    <main className="relative h-dvh min-h-[560px] overflow-hidden bg-studio">
      <WelcomeScene />

      {/* The words lie over the robot's view; only the links take clicks, so a drag anywhere else turns the table. */}
      <div className="pointer-events-none relative flex h-full flex-col px-5 py-4 sm:px-12 sm:py-7 [&_a]:pointer-events-auto">
        <header className="flex items-center justify-between">
          <Logo />
          <ButtonLink href="/sign-in" variant="ink" className="px-5">
            Sign in <ArrowRight size={16} aria-hidden />
          </ButtonLink>
        </header>

        <div className="flex animate-rise flex-col gap-4 sm:gap-5 portrait:mt-10 landscape:mt-auto">
          <h1 className="max-w-[11ch] text-[2.75rem] leading-[1.03] font-medium tracking-[-0.04em] sm:text-7xl">Robots that learn by watching.</h1>
          <p className="max-w-[26rem] text-base leading-relaxed text-muted sm:text-lg">
            Record a video of a task. Reenact figures out how a robot can do it and then shows it running in a simulation.
          </p>
        </div>

        <footer className="portrait:mt-auto landscape:mt-12 flex items-center justify-between text-sm text-muted">
          <span>© 2026 Reenact Robotics</span>
          <span className="font-mono text-xs max-sm:hidden">Skill running in simulation. Drag to look around.</span>
        </footer>
      </div>
    </main>
  );
}
