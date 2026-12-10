"use client";

/**
 * The trial versions of the robot layout (components/LookPicker.tsx): the robot on top of the sidebar, what it has
 * been taught under it, and Home as the robot itself. The versions differ in how the sidebar groups and names things.
 */
import { ArrowUp, ArrowUpRight, Check, CircleAlert, CircleHelp, LoaderCircle, type LucideIcon, Play, Plus } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { api, type Skill } from "@/lib/api";
import { isExample, title } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";
import type { Look } from "./LookPicker";
import { ScenePicture } from "./ScenePicture";
import { SkillStatus } from "./SkillCard";
import { Button, ButtonLink, Card, Logo, Page, Tag } from "./ui";

type Trial = Exclude<Look, "current">;
const STAGES = ["Watch", "Build", "Write", "Test"]; // the four stages of the progress page

/** Anything in the sidebar: a skill, or a session still teaching one. */
type Item = {
  key: string;
  href: string;
  name: string;
  state: "working" | "asking" | "failed" | "review" | "approved" | "example";
  /** One quiet line under the name. */
  line?: string;
  /** How far a session is: 0 to 3, a stage of STAGES. */
  stage?: number;
  minutes?: number;
  question?: { text: string; options: string[] };
  scene: number | null;
};

/** Sessions still running. The backend cannot list these yet, so the trial layouts show made-up ones, one in each state. */
const TEACHING: Pick<Item, "name" | "state" | "line" | "stage" | "minutes" | "question">[] = [
  { name: "Sort screws by length", state: "asking", line: "Has a question for you", stage: 1, minutes: 3, question: { text: "Longest on the left, or on the right?", options: ["Left", "Right"] } },
  { name: "Wipe the tray", state: "working", line: "Testing in simulation, run 2", stage: 3, minutes: 6 },
  { name: "Fold the towel", state: "failed", line: "Couldn't get this to pass", stage: 3, minutes: 12 },
];
/** An approved skill that is being changed keeps its place, and says so. Made up too. */
const CHANGING: Record<string, string> = { "sort-pink-and-blue": "Writing version 4" };

/** Everything the sidebar lists. Only the newest version of a skill. Approved are A to Z, so one never moves. */
function useItems() {
  const all = useLoad(api.skills, []).data ?? [];
  const replay = useLoad(api.examples, []).data?.recordings[0]?.session_id; // a made-up session opens a real, finished one being replayed
  const newest = [...new Map(all.map((skill) => [skill.name, skill])).values()];
  const scene = newest[0]?.scene_id ?? null;
  const item = (skill: Skill, state: Item["state"], line?: string): Item => ({ key: `skill-${skill.id}`, href: `/skills/${skill.id}`, name: title(skill.name), state, line, scene: skill.scene_id });
  const mine = newest.filter((skill) => !isExample(skill));
  return {
    teaching: newest.length ? TEACHING.map((t): Item => ({ ...t, key: t.name, href: replay ? `/sessions/${replay}?play=1` : "/teach", scene })) : [],
    review: mine.filter((skill) => !skill.approved).map((skill) => item(skill, "review", "Passed its test. Waiting for your approval")),
    approved: mine
      .filter((skill) => skill.approved)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((skill) => (CHANGING[skill.name] ? { ...item(skill, "approved", CHANGING[skill.name]), stage: 2 } : item(skill, "approved"))),
    examples: newest.filter(isExample).map((skill) => item(skill, "example")),
  };
}
type Items = ReturnType<typeof useItems>;

/** The state of an item as one small mark. */
function Mark({ item }: { item: Item }) {
  if (item.state === "approved" && item.stage !== undefined) return <LoaderCircle className="size-4 shrink-0 animate-spin text-third" aria-label="Being changed" />;
  if (item.state === "approved") return <Check className="size-4 shrink-0 text-primary" aria-label="Approved" />;
  if (item.state === "working") return <LoaderCircle className="size-4 shrink-0 animate-spin text-third" aria-label="Working" />;
  if (item.state === "asking") return <CircleHelp className="size-4 shrink-0 text-second" aria-label="Has a question" />;
  if (item.state === "failed") return <CircleAlert className="size-4 shrink-0 text-fail" aria-label="Did not pass" />;
  if (item.state === "review") return <span className="mx-1 size-2 shrink-0 rounded-full bg-second" aria-label="Needs review" />;
  return <Play className="size-3.5 shrink-0 text-muted" aria-label="Example" />;
}

/** Four short bars: the stages done, the one running, the ones to come. */
function StageBar({ stage, done, failed }: { stage: number; done?: boolean; failed?: boolean }) {
  return (
    <span className="flex gap-0.5" role="img" aria-label={done ? "All four stages done" : `Stage ${stage + 1} of 4: ${STAGES[stage]}`}>
      {STAGES.map((name, i) => (
        <span key={name} className={`h-1 flex-1 rounded-full ${done || i < stage ? "bg-ink/60" : i === stage ? (failed ? "bg-fail" : "animate-pulse bg-third") : "bg-ink/10"}`} />
      ))}
    </span>
  );
}

/** One line of the sidebar. `bar` draws how far it is under the name, `markRight` moves the mark to the right edge. */
function Line({ item, path, bar, markRight }: { item: Item; path?: string; bar?: boolean; markRight?: boolean }) {
  const current = path === item.href;
  const staged = bar && (item.stage !== undefined || item.state === "review");
  return (
    <Link href={item.href} aria-current={current ? "page" : undefined} className={`flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm hover:bg-white ${current ? "bg-white" : ""}`}>
      {!markRight && <Mark item={item} />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate font-medium">{item.name}</span>
        {staged && <StageBar stage={item.stage ?? 3} done={item.state === "review"} failed={item.state === "failed"} />}
        {item.line && <span className="truncate text-xs text-muted">{item.line}</span>}
      </span>
      {markRight && <Mark item={item} />}
    </Link>
  );
}

function Group({ name, count, children }: { name: string; count?: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="flex items-center gap-1.5 px-2.5 pt-2 pb-1 text-xs font-semibold text-muted">
        {name} {count !== undefined && <span className="font-normal tabular-nums">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

/** How each version groups the sidebar: a name, and what is under it, in order. */
function groups(look: Trial, { teaching, review, approved, examples }: Items): [string, Item[]][] {
  const mine = (state: Item["state"][]) => teaching.filter((t) => state.includes(t.state));
  const changing = approved.filter((a) => a.stage !== undefined);
  if (look === "robot") return [["Knows", approved], ["Learning", [...teaching, ...review]], ["Lessons to try", examples]];
  if (look === "turns")
    return [
      ["Your turn", [...mine(["asking", "failed"]), ...review]],
      ["Reenact is working", [...mine(["working"]), ...changing]],
      ["Ready to run", approved.filter((a) => a.stage === undefined)],
      ["Examples", examples],
    ];
  if (look === "stages") return [["In progress", [...teaching, ...review]], ["Skills", approved]];
  return [["Skills", [...approved, ...review, ...teaching].sort((a, b) => a.name.localeCompare(b.name))], ["Examples", examples]];
}

type PageLink = { href: string; label: string; icon: LucideIcon };

/** The sidebar of a trial layout: the robot, the way to teach it, what it has been taught, then the pages. */
export function SideList({ look, path, pages }: { look: Trial; path: string; pages: PageLink[] }) {
  const items = useItems();
  return (
    <aside className="sticky top-0 flex h-dvh w-72 shrink-0 flex-col gap-3 border-r border-line bg-white p-3 max-sm:hidden" data-testid="side-list">
      <Link href="/" aria-label="Home" className="flex h-10 items-center px-1.5">
        <Logo />
      </Link>
      <Link href="/" className="flex items-center gap-3 rounded-card bg-white p-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-studio">
          <Image className="size-5" src="/brand/mark.svg" alt="" width={64} height={64} unoptimized />
        </span>
        <span className="min-w-0 text-sm">
          <span className="block font-semibold">UR5e</span>
          <span className="block truncate text-xs text-muted">In simulation · {items.approved.length} skills</span>
        </span>
      </Link>
      <ButtonLink href="/teach" variant="primary" className="w-full" data-wide>
        <Plus className="size-4" />
        Teach a skill
      </ButtonLink>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {groups(look, items).map(([name, list]) => (
          <Group key={name} name={name} count={look === "robot" ? undefined : list.length}>
            {list.map((item) => (
              <Line key={item.key} item={item} path={path} bar={look === "stages"} markRight={look === "flat"} />
            ))}
          </Group>
        ))}
      </div>
      <nav aria-label="Pages" className="flex flex-col gap-0.5 border-t border-line pt-3">
        {pages.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={`flex h-8 items-center gap-2.5 rounded-control px-2.5 text-sm font-medium ${path === href ? "bg-white text-ink" : "text-muted hover:bg-white hover:text-ink"}`}>
            <Icon className="size-4 shrink-0" />
            {label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}

const HEADING: Record<Trial, string> = { robot: "Learning now", turns: "Your turn", stages: "In progress", flat: "In progress" };

/** One session on Home: its name, how far it is, and the next thing to do about it, right there. */
function Session({ item }: { item: Item }) {
  return (
    <div className="flex flex-col gap-2 border-t border-line px-4 py-3 text-sm first:border-t-0">
      <div className="flex items-center gap-2">
        <Mark item={item} />
        <Link href={item.href} className="min-w-0 flex-1 truncate font-medium hover:underline">
          {item.name}
        </Link>
        {item.minutes !== undefined && <span className="text-xs text-muted tabular-nums">{item.minutes} min</span>}
      </div>
      <StageBar stage={item.stage ?? 3} done={item.state === "review"} failed={item.state === "failed"} />
      {item.question ? (
        <>
          <p>{item.question.text}</p>
          <div className="flex gap-2">
            {item.question.options.map((option) => (
              <Button key={option} size="sm">
                {option}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted">{item.line}</span>
          {item.state === "review" && (
            <ButtonLink href={item.href} size="sm" variant="primary">
              Review
            </ButtonLink>
          )}
          {item.state === "failed" && (
            <ButtonLink href="/teach" size="sm">
              Try again
            </ButtonLink>
          )}
        </div>
      )}
    </div>
  );
}

/** Home in a trial layout: the robot itself, what it is being taught beside it, and the way to teach it docked under it. */
export function TrialHome({ look }: { look: Trial }) {
  const items = useItems();
  const { teaching, review, approved, examples } = items;
  const sceneId = useLoad(api.scenes, []).data?.[0]?.id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);
  // "Whose turn" shows only what waits on you. The others show everything on its way.
  const active = look === "turns" ? [...teaching.filter((t) => t.state !== "working"), ...review] : [...teaching, ...review.slice(0, 1)];
  return (
    <Page>
      <Card className="relative overflow-hidden" data-testid="robot-home">
        <div className="h-[min(70dvh,620px)] bg-studio">{sceneId && <BenchView sceneId={sceneId} poses={poses} interactive={false} />}</div>
        <div className="absolute top-5 left-5 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">UR5e</h1>
          <p className="text-sm text-muted">
            In simulation. {approved.length} skills approved, {teaching.length + review.length} on the way.
          </p>
        </div>
        {active.length > 0 && (
          <Card className="absolute top-5 right-5 flex max-h-[calc(100%-7.5rem)] w-80 flex-col overflow-y-auto shadow-float" data-testid="active">
            <h2 className="px-4 pt-3 pb-1 text-xs font-semibold text-muted">{HEADING[look]}</h2>
            {active.map((item) => (
              <Session key={item.key} item={item} />
            ))}
          </Card>
        )}
        <Link href="/teach" className="absolute inset-x-5 bottom-5 flex items-center gap-3 rounded-full border border-line bg-white py-2 pr-2 pl-5 text-sm text-muted shadow-float">
          <span className="flex-1">Show it a video and say what to do</span>
          <span className="grid size-9 place-items-center rounded-full bg-ink text-white">
            <ArrowUp className="size-5" />
          </span>
        </Link>
      </Card>
      <h2 className="text-sm font-semibold">{look === "robot" ? "Lessons to try" : "Examples"}</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
        {examples.map((item) => (
          <Link key={item.key} href={item.href} className="flex flex-col overflow-hidden rounded-card border border-line bg-white">
            <span className="aspect-[16/10] bg-studio">{item.scene !== null && <ScenePicture sceneId={item.scene} />}</span>
            <span className="flex items-center gap-2 p-3 text-sm font-medium">
              <span className="truncate">{item.name}</span> <Tag>Example</Tag>
            </span>
          </Link>
        ))}
      </div>
    </Page>
  );
}

const steps = (skill: Skill) => JSON.stringify(skill.program).split('"op"').length - 1;
const Thumb = ({ scene, className }: { scene: number | null; className: string }) => (
  <span className={`shrink-0 overflow-hidden bg-studio ${className}`}>{scene !== null && <ScenePicture sceneId={scene} />}</span>
);

/** The first skill large, with what to do next, and the rest as short lines under it. */
export function SkillFeature({ skills }: { skills: Skill[] }) {
  const [first, ...rest] = skills;
  if (!first) return null;
  return (
    <div className="flex flex-col gap-6" data-testid="feature">
      <Card className="grid overflow-hidden lg:grid-cols-[3fr_2fr]">
        <div className="aspect-[16/10] bg-studio lg:aspect-auto lg:min-h-80">
          <ScenePicture sceneId={first.scene_id} />
        </div>
        <div className="flex flex-col gap-4 p-7">
          <span>
            <SkillStatus skill={first} />
          </span>
          <h2 className="text-2xl font-medium tracking-tight">{title(first.name)}</h2>
          <p className="text-sm text-muted">{first.description}</p>
          <dl className="grid grid-cols-3 gap-3 border-y border-line py-4 text-sm">
            {[
              ["Steps", steps(first)],
              ["Goals", first.goals.length],
              ["Version", first.version],
            ].map(([name, n]) => (
              <div key={name}>
                <dt className="text-xs text-muted">{name}</dt>
                <dd className="text-xl font-medium tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-auto flex flex-col gap-2">
            <ButtonLink href={`/skills/${first.id}`} variant="primary" className="w-full">
              {first.approved ? "Open" : "Review and approve"}
            </ButtonLink>
            <ButtonLink href="/teach" className="w-full">
              Teach another
            </ButtonLink>
          </div>
        </div>
      </Card>
      <div className="flex flex-col">
        {rest.map((skill) => (
          <Link key={skill.id} href={`/skills/${skill.id}`} className="group flex items-center gap-4 border-t border-line py-3 text-sm">
            <Thumb scene={skill.scene_id} className="h-12 w-20 rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 font-medium">
                {title(skill.name)} {isExample(skill) && <Tag>Example</Tag>}
              </span>
              <span className="block truncate text-muted">{skill.description}</span>
            </span>
            <SkillStatus skill={skill} />
            <ArrowUpRight className="size-4 text-muted group-hover:text-ink" />
          </Link>
        ))}
      </div>
    </div>
  );
}
