"use client";

/**
 * The trial versions of "skills down the side" (components/LookPicker.tsx): what the sidebar lists and what Home is.
 * A. Queue lists sessions by what they need from you. B. Library lists skills in a fixed order.
 * C. Robot lists what the robot knows and is learning. D. Board keeps the sidebar short and makes Home three columns.
 */
import { ArrowRight, ArrowUp, ArrowUpRight, Check, ChevronDown, CircleHelp, type LucideIcon, Play, Plus } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import ShowPage from "@/app/(shell)/teach/page";
import { api, type Skill } from "@/lib/api";
import { isExample, title } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";
import type { Look } from "./LookPicker";
import { ScenePicture } from "./ScenePicture";
import { SkillStatus } from "./SkillCard";
import { ButtonLink, Card, Logo, Page, PageHeader, Tag } from "./ui";

type Trial = Exclude<Look, "current">;
/** A session still being taught. The backend cannot list these yet, so the trial layouts show two made-up ones. */
type Teaching = { name: string; step: string; asks: boolean; scene: number | null };
const TEACHING: Omit<Teaching, "scene">[] = [
  { name: "Sort screws by length", step: "Has a question for you", asks: true },
  { name: "Wipe the tray", step: "Testing in simulation, run 2", asks: false },
];

/** Everything the layouts list, in the order each group keeps: approved A to Z, to review oldest first. Only the newest version of a skill. */
function useGroups() {
  const all = useLoad(api.skills, []).data ?? [];
  const newest = [...new Map(all.map((skill) => [skill.name, skill])).values()];
  const mine = newest.filter((skill) => !isExample(skill));
  const scene = newest[0]?.scene_id ?? null;
  return {
    teaching: newest.length ? TEACHING.map((t) => ({ ...t, scene })) : [],
    review: mine.filter((skill) => !skill.approved),
    approved: mine.filter((skill) => skill.approved).sort((a, b) => a.name.localeCompare(b.name)),
    examples: newest.filter(isExample),
  };
}

const steps = (skill: Skill) => JSON.stringify(skill.program).split('"op"').length - 1;
const Thumb = ({ scene, className = "h-9 w-14" }: { scene: number | null; className?: string }) => (
  <span className={`shrink-0 overflow-hidden rounded-md bg-studio ${className}`}>{scene !== null && <ScenePicture sceneId={scene} />}</span>
);
const Dot = ({ tone }: { tone: "ok" | "wait" | "busy" }) => (
  <span className={`size-2 shrink-0 rounded-full ${tone === "ok" ? "bg-primary" : tone === "wait" ? "bg-second" : "animate-pulse bg-third"}`} />
);

/** One line of the sidebar: a lead (dot, picture or icon), a name, and one quiet line under it. */
function Line({ href, lead, name, sub, current }: { href: string; lead: ReactNode; name: string; sub?: ReactNode; current?: boolean }) {
  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={`flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm hover:bg-white ${current ? "bg-white" : ""}`}>
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        {sub && <span className="block truncate text-xs text-muted">{sub}</span>}
      </span>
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

type PageLink = { href: string; label: string; icon: LucideIcon };

/** The sidebar of a trial layout. */
export function SideList({ look, path, pages }: { look: Trial; path: string; pages: PageLink[] }) {
  const { teaching, review, approved, examples } = useGroups();
  const open = (skill: Skill) => `/skills/${skill.id}`;
  const at = (skill: Skill) => path === open(skill);
  const nav = (
    <nav aria-label="Pages" className="flex flex-col gap-0.5">
      {pages.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={`flex h-8 items-center gap-2.5 rounded-control px-2.5 text-sm font-medium ${path === href ? "bg-white text-ink" : "text-muted hover:bg-white hover:text-ink"}`}>
          <Icon className="size-4 shrink-0" />
          {label}
        </Link>
      ))}
    </nav>
  );
  return (
    <aside className="sticky top-0 flex h-dvh w-72 shrink-0 flex-col gap-3 border-r border-line bg-white p-3 max-sm:hidden" data-testid="side-list">
      <Link href="/" aria-label="Home" className="flex h-10 items-center px-1.5">
        <Logo />
      </Link>
      {look === "robot" && (
        <Link href="/" className="flex items-center gap-3 rounded-card bg-white p-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-studio">
            <Image className="size-5" src="/brand/mark.svg" alt="" width={64} height={64} unoptimized />
          </span>
          <span className="min-w-0 text-sm">
            <span className="block font-semibold">UR5e</span>
            <span className="block truncate text-xs text-muted">In simulation · knows {approved.length} skills</span>
          </span>
        </Link>
      )}
      <ButtonLink href="/teach" variant="primary" className="w-full" data-wide>
        <Plus className="size-4" />
        {look === "robot" ? "Teach it something" : "New skill"}
      </ButtonLink>
      {look === "board" && nav}

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {look === "queue" && (
          <>
            <Group name="Needs you" count={teaching.filter((t) => t.asks).length + review.length}>
              {teaching.filter((t) => t.asks).map((t) => <Line key={t.name} href="/teach" lead={<Dot tone="wait" />} name={t.name} sub={t.step} />)}
              {review.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Dot tone="wait" />} name={title(skill.name)} sub="Ready for you to review" />)}
            </Group>
            <Group name="Working">
              {teaching.filter((t) => !t.asks).map((t) => <Line key={t.name} href="/teach" lead={<Dot tone="busy" />} name={t.name} sub={t.step} />)}
            </Group>
            <Group name="Done" count={approved.length}>
              {approved.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Dot tone="ok" />} name={title(skill.name)} sub={`Approved · version ${skill.version}`} />)}
            </Group>
          </>
        )}
        {look === "library" && (
          <>
            <Group name="Approved" count={approved.length}>
              {approved.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub={`Version ${skill.version} · ${steps(skill)} steps`} />)}
            </Group>
            <Group name="Needs review" count={review.length}>
              {review.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub={`Version ${skill.version} · not approved yet`} />)}
            </Group>
            <Group name="Being taught" count={teaching.length}>
              {teaching.map((t) => <Line key={t.name} href="/teach" lead={<Thumb scene={t.scene} className="h-9 w-14 opacity-50" />} name={t.name} sub={t.step} />)}
            </Group>
            <details className="group mt-2 border-t border-line pt-1">
              <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-2 text-xs font-semibold text-muted [&::-webkit-details-marker]:hidden">
                Examples {examples.length}
                <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
              </summary>
              {examples.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub="Comes with Reenact" />)}
            </details>
          </>
        )}
        {look === "robot" && (
          <>
            <Group name="Knows">
              {approved.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Check className="size-4 shrink-0 text-primary" />} name={title(skill.name)} />)}
            </Group>
            <Group name="Learning">
              {teaching.map((t) => <Line key={t.name} href="/teach" lead={t.asks ? <CircleHelp className="size-4 shrink-0 text-second" /> : <Dot tone="busy" />} name={t.name} sub={t.step} />)}
              {review.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Dot tone="wait" />} name={title(skill.name)} sub="Waiting for your approval" />)}
            </Group>
            <Group name="Lessons to try">
              {examples.map((skill) => <Line key={skill.id} href={open(skill)} current={at(skill)} lead={<Play className="size-3.5 shrink-0 text-muted" />} name={title(skill.name)} />)}
            </Group>
          </>
        )}
        {look === "board" && (
          <dl className="mt-2 flex flex-col gap-1 border-t border-line px-2.5 pt-3 text-sm">
            {([["Being taught", teaching.length], ["Needs review", review.length], ["Approved", approved.length]] as const).map(([name, n]) => (
              <div key={name} className="flex justify-between">
                <dt className="text-muted">{name}</dt>
                <dd className="font-medium tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {look === "queue" && (
        <Link href="/skills" className="flex items-center justify-between rounded-control px-2.5 py-2 text-sm text-muted hover:bg-white hover:text-ink">
          Examples <span className="tabular-nums">{examples.length}</span>
        </Link>
      )}
      {look !== "board" && <div className="border-t border-line pt-3">{nav}</div>}
    </aside>
  );
}

/** A small card: the scene, the name, one line. */
function Tile({ href, scene, name, sub, tag }: { href: string; scene: number | null; name: string; sub: ReactNode; tag?: string }) {
  return (
    <Link href={href} className="group flex flex-col overflow-hidden rounded-card border border-line bg-white">
      <Thumb scene={scene} className="aspect-[16/10] w-full rounded-none" />
      <span className="flex flex-col gap-0.5 p-3 text-sm">
        <span className="flex items-center gap-2 font-medium">
          <span className="truncate">{name}</span> {tag && <Tag>{tag}</Tag>}
        </span>
        <span className="truncate text-xs text-muted">{sub}</span>
      </span>
    </Link>
  );
}

/** A wide line with a picture, for a short list on a page. */
function Wide({ href, scene, name, sub, action }: { href: string; scene: number | null; name: string; sub: ReactNode; action: string }) {
  return (
    <Link href={href} className="group flex items-center gap-4 rounded-card border border-line bg-white p-3 text-sm">
      <Thumb scene={scene} className="h-14 w-24 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="block truncate text-muted">{sub}</span>
      </span>
      <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 font-medium group-hover:bg-ground">
        {action} <ArrowRight className="size-3.5" />
      </span>
    </Link>
  );
}

/** Home in a trial layout. */
export function TrialHome({ look }: { look: Trial }) {
  const groups = useGroups();
  const { teaching, review, approved, examples } = groups;

  if (look === "queue") {
    // The teach box first, like a new conversation. Under it, only what is waiting on you.
    return (
      <>
        <ShowPage />
        <section className="mx-auto flex w-full max-w-184 flex-col gap-2 px-6 pb-16">
          <h2 className="text-sm font-semibold">Needs you</h2>
          {teaching.filter((t) => t.asks).map((t) => <Wide key={t.name} href="/teach" scene={t.scene} name={t.name} sub={t.step} action="Answer" />)}
          {review.map((skill) => <Wide key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub="Passed its test run. Ready for you to review." action="Review" />)}
        </section>
      </>
    );
  }

  if (look === "library") {
    // The skill that most needs a look, large. Then the rest of the library as pictures.
    return (
      <Page>
        <PageHeader title="Your skills" line={`${approved.length} approved, ${review.length} to review, ${teaching.length} being taught.`} />
        <SkillFeature skills={[...review, ...approved].slice(0, 1)} />
        <h2 className="text-sm font-semibold">Approved</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
          {approved.map((skill) => <Tile key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub={`Version ${skill.version} · ${steps(skill)} steps`} />)}
        </div>
        <h2 className="text-sm font-semibold">Examples</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
          {examples.map((skill) => <Tile key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub="Comes with Reenact" tag="Example" />)}
        </div>
      </Page>
    );
  }

  if (look === "robot") return <RobotHome {...groups} />;

  // Board: a skill moves left to right as it is taught, reviewed and approved.
  const columns: [string, string, ReactNode[]][] = [
    ["Being taught", "Reenact is working, or waiting on an answer.", teaching.map((t) => <Tile key={t.name} href="/teach" scene={t.scene} name={t.name} sub={t.step} />)],
    ["Needs review", "Passed its test run. Yours to check.", review.map((skill) => <Tile key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub={`Version ${skill.version}`} />)],
    ["Approved", "Ready to run.", approved.map((skill) => <Tile key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub={`Version ${skill.version}`} />)],
  ];
  return (
    <Page>
      <PageHeader title="Home" line="Every skill, by how far along it is.">
        <ButtonLink href="/teach" variant="primary">
          <Plus className="size-4" />
          New skill
        </ButtonLink>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-3" data-testid="board">
        {columns.map(([name, line, cards]) => (
          <section key={name} className="flex flex-col gap-3 rounded-card bg-ink/4 p-3">
            <div className="px-1 pt-1">
              <h2 className="text-sm font-semibold">
                {name} <span className="ml-1 font-normal text-muted tabular-nums">{cards.length}</span>
              </h2>
              <p className="text-xs text-muted">{line}</p>
            </div>
            {cards}
          </section>
        ))}
      </div>
      <h2 className="text-sm font-semibold">Start from an example</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
        {examples.map((skill) => <Tile key={skill.id} href={`/skills/${skill.id}`} scene={skill.scene_id} name={title(skill.name)} sub="Watch it, then teach your own" tag="Example" />)}
      </div>
    </Page>
  );
}

/** Home as the robot itself: it fills the page, what it knows sits beside it, and the way to teach it is docked under it. */
function RobotHome({ teaching, review, approved, examples }: ReturnType<typeof useGroups>) {
  const sceneId = useLoad(api.scenes, []).data?.[0]?.id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);
  return (
    <Page>
      <Card className="relative overflow-hidden" data-testid="robot-home">
        <div className="h-[min(64dvh,560px)] bg-studio">{sceneId && <BenchView sceneId={sceneId} poses={poses} interactive={false} />}</div>
        <div className="absolute top-5 left-5 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">UR5e</h1>
          <p className="text-sm text-muted">In simulation. Knows {approved.length} skills, learning {teaching.length + review.length}.</p>
        </div>
        <Link href="/teach" className="absolute inset-x-5 bottom-5 flex items-center gap-3 rounded-full border border-line bg-white py-2 pr-2 pl-5 text-sm text-muted shadow-float">
          <span className="flex-1">Show it a video and say what to do</span>
          <span className="grid size-9 place-items-center rounded-full bg-ink text-white">
            <ArrowUp className="size-5" />
          </span>
        </Link>
      </Card>
      <div className="grid gap-6 sm:grid-cols-3">
        <Group name="Knows">
          {approved.map((skill) => <Line key={skill.id} href={`/skills/${skill.id}`} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub={`Approved · version ${skill.version}`} />)}
        </Group>
        <Group name="Learning">
          {teaching.map((t) => <Line key={t.name} href="/teach" lead={<Thumb scene={t.scene} />} name={t.name} sub={t.step} />)}
          {review.map((skill) => <Line key={skill.id} href={`/skills/${skill.id}`} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub="Waiting for your approval" />)}
        </Group>
        <Group name="Lessons to try">
          {examples.map((skill) => <Line key={skill.id} href={`/skills/${skill.id}`} lead={<Thumb scene={skill.scene_id} />} name={title(skill.name)} sub="An example that comes with Reenact" />)}
        </Group>
      </div>
    </Page>
  );
}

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
