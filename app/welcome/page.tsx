import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import { WelcomeScene } from "@/components/WelcomeScene";
import { TALL, WIDE, type View } from "@/components/welcomeViews";
import { LegalLinks } from "@/components/Legal";
import { ButtonLink, Logo } from "@/components/ui";
import clip from "./clip.json"; // written by backend/scripts/bake_welcome_clip.py
import sketch from "./sketch.json"; // written by backend/scripts/bake_welcome_still.py, with the stills in public/welcome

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
      <Standin />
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
          {/* The real phone clip the robot learned from. components/WelcomeScene.tsx plays it once the robot is ready and keeps the robot in step; a click pauses both.
              Only on landscape screens tall enough for it: on a phone it would cover the table. */}
          <figure className="w-[min(13rem,22vw)] portrait:hidden [@media(max-height:719px)]:hidden">
            <video
              data-clip
              src="/welcome/clip.mp4"
              poster="/welcome/clip.webp"
              muted
              playsInline
              preload="auto"
              aria-label="The phone video the robot learned the task from"
              title="Click to pause"
              className="pointer-events-auto w-full cursor-pointer rounded-xl bg-line shadow-float"
              style={{ aspectRatio: `${clip.width} / ${clip.height}` }}
            />
            <figcaption className="mt-2 font-mono text-xs text-muted">The real video, half speed</figcaption>
          </figure>
        </div>

        <footer className="portrait:mt-auto landscape:mt-12 flex items-center justify-between text-sm text-muted">
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            © 2026 Reenact Robotics
            <LegalLinks />
          </span>
          <span className="font-mono text-xs opacity-0 transition-opacity duration-500 max-sm:hidden [[data-scene=live]_&]:opacity-100">
            Skill running in simulation. Drag to look around.
          </span>
        </footer>
      </div>
    </main>
  );
}

const NOTHING = "data:image/gif;base64,R0lGODlhAQABAAAAACw="; // a blank 1×1 picture

type Baked = { frame: number[]; box: number[]; paths: string[] };

/**
 * Where a baked picture goes so it lands exactly where the live view will draw the same thing.
 * The live camera's picture scales with the screen's height and is pushed sideways by the view's shift,
 * so the place is a fraction of the width plus a length in screen heights (cqh).
 */
function place({ shift }: View, { frame, box }: Baked) {
  const [fw, fh] = frame;
  const [x, y, w, h] = box;
  const across = (x + w / 2 - fw / 2) / fh - (shift[0] * fw) / fh;
  const down = (y + h / 2 - fh / 2) / fh - shift[1];
  return {
    left: `calc(${50 + shift[0] * 100}% + ${across * 100}cqh)`,
    top: `calc(${50 + shift[1] * 100}% + ${down * 100}cqh)`,
    height: `${(h / fh) * 100}cqh`,
    aspectRatio: `${w} / ${h}`,
  };
}

/**
 * What stands in for the robot while the live view loads. A pen sketch of the bench draws itself from the
 * first paint, a still of the live view's first frame develops over it, and the live view fades in over that.
 * A second visit in the same tab, or a visitor who asked for less motion, gets the still at once.
 */
function Standin() {
  const views = [
    { view: WIDE, baked: sketch.wide, src: "/welcome/still-wide.webp", only: "portrait:hidden", other: "(orientation: portrait)" },
    { view: TALL, baked: sketch.tall, src: "/welcome/still-tall.webp", only: "landscape:hidden", other: "(orientation: landscape)" },
  ];
  return (
    <div className="pointer-events-none absolute inset-0 [container-type:size]" aria-hidden>
      <script dangerouslySetInnerHTML={{ __html: `try{sessionStorage.seen&&(document.documentElement.dataset.seen="");sessionStorage.seen=1}catch{}` }} />
      {views.map(({ view, baked, src, only, other }) => (
        <div key={src} className={`absolute -translate-1/2 ${only}`} style={place(view, baked)}>
          <svg className="sketch absolute inset-0 size-full" viewBox={baked.box.join(" ")}>
            {baked.paths.map((d, i) => (
              <path key={i} d={d} pathLength={1} style={{ animationDelay: `${((i / baked.paths.length) * 0.5).toFixed(3)}s` }} />
            ))}
          </svg>
          <picture>
            {/* A hidden picture still downloads, so the other orientation's gets an empty one instead. */}
            <source media={other} srcSet={NOTHING} />
            <img className="still absolute inset-0 size-full" src={src} alt="" fetchPriority="high" />
          </picture>
        </div>
      ))}
    </div>
  );
}
