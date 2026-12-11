"use client";

/**
 * The sidebar layout, which is the default (components/LookPicker.tsx): the sidebar lists the skills in the three
 * groups of the Skills page, so it takes the place of the Home and Skills links, and Home is the robot with the way
 * to teach it.
 */
import { ArrowUp, CircleHelp, LoaderCircle, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { api, type RunningSession, type Skill } from "@/lib/api";
import { skillGroups, title } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";
import { ButtonLink, Card, Logo } from "./ui";

/** One line of the sidebar: a skill, or a session teaching a new one. */
type Item = {
  key: string;
  href: string;
  name: string;
  working?: boolean;
  asking?: boolean;
};

/**
 * The three groups, each with the one worked on last at the top: a skill Reenact is changing right now first, then
 * the newest. A session teaching a new skill leads Needs review, where its skill will land. Checked again every few
 * seconds, so a skill moves to Approved as soon as it is approved.
 */
function useGroups(): { name: string; items: Item[] }[] {
  const skills = useLoad(api.skills, []);
  const sessions = useLoad(api.sessions, []);
  const reloadSkills = skills.reload;
  const reloadSessions = sessions.reload;
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      reloadSkills();
      reloadSessions();
    }, 5000);
    return () => clearInterval(timer);
  }, [reloadSkills, reloadSessions]);

  const running = sessions.data ?? [];
  const changing = new Map(
    running
      .filter((s) => s.base_skill_id !== null)
      .map((s) => [s.base_skill_id, s]),
  );
  const state = (session: RunningSession) => ({
    href: `/sessions/${session.id}`,
    working: true,
    asking: session.asking,
  });
  const lines = (list: Skill[]): Item[] => {
    const items = list.map((skill): Item => {
      const session = changing.get(skill.id);
      return {
        key: `skill-${skill.id}`,
        href: `/skills/${skill.id}`,
        name: title(skill.name),
        ...(session && state(session)),
      };
    });
    return [
      ...items.filter((item) => item.working),
      ...items.filter((item) => !item.working),
    ];
  };
  const fresh = running
    .filter((s) => s.base_skill_id === null)
    .map((s): Item => ({
      key: `session-${s.id}`,
      name: s.prompt.trim() || "New skill",
      ...state(s),
    }));
  const { approved, review, examples } = skillGroups(skills.data ?? []);
  return [
    { name: "Approved", items: lines(approved) },
    { name: "Needs review", items: [...fresh, ...lines(review)] },
    { name: "Examples", items: lines(examples) },
  ];
}

/** One line, one skill. What Reenact is doing with it is a small mark at the right edge, never a second line. */
function Line({ item, path }: { item: Item; path: string }) {
  const current = path === item.href;
  const doing = item.asking ? "Has a question for you" : "Reenact is working";
  return (
    <Link href={item.href} aria-current={current ? "page" : undefined} title={item.name} className={`flex h-8 items-center gap-2 rounded-control px-2.5 text-sm text-ink hover:bg-white ${current ? "bg-white font-medium" : ""}`}>
      <span className="min-w-0 flex-1 truncate">{item.name}</span>
      {/* Hovering the name shows the whole name; hovering the mark says what it means. */}
      {item.working && (
        <span title={doing} className="shrink-0">
          {item.asking ? <CircleHelp className="size-4 text-second" aria-label={doing} /> : <LoaderCircle className="size-4 animate-spin text-third" aria-label={doing} />}
        </span>
      )}
    </Link>
  );
}

/** The sidebar: the way to teach a skill, the skills in their groups, and `children` (the account) at the foot. */
export function SideList({
  path,
  children,
}: {
  path: string;
  children: ReactNode;
}) {
  const groups = useGroups();
  return (
    <aside
      className="sticky top-0 z-20 flex h-dvh w-64 shrink-0 flex-col gap-3 border-r border-line bg-white p-3 max-sm:hidden"
      data-testid="side-list"
    >
      <Link
        href="/"
        aria-label="Home"
        className="flex h-10 items-center px-1.5"
      >
        <Logo />
      </Link>
      <ButtonLink href="/teach" variant="primary" className="w-full" data-wide>
        <Plus className="size-4" />
        Teach a skill
      </ButtonLink>
      <nav
        aria-label="Skills"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {groups.map(
          ({ name, items }) =>
            items.length > 0 && (
              // The count sits in a box as wide as the mark on a row, so a spinner or question mark lines up under it.
              <section key={name} className="flex flex-col gap-0.5 pt-4 first:pt-3">
                <h3 className="flex items-center justify-between px-2.5 pb-1.5 text-xs font-semibold tracking-wide text-muted uppercase">
                  {name} <span className="min-w-4 text-center font-normal tabular-nums">{items.length}</span>
                </h3>
                {items.map((item) => (
                  <Line key={item.key} item={item} path={path} />
                ))}
              </section>
            ),
        )}
      </nav>
      {children}
    </aside>
  );
}

/**
 * Home once you have a skill: the robot itself, on the same stage and with the same corners as a skill's page, and the
 * way to teach it docked where a skill has its bar. The skills are down the side.
 */
export function RobotHome() {
  const skills = useLoad(api.skills, []).data ?? [];
  const sceneId = useLoad(api.scenes, []).data?.[0]?.id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);
  const { approved, review } = skillGroups(skills);
  return (
    <main className="flex h-dvh min-h-96 animate-rise flex-col p-4 lg:p-6">
      <section className="relative flex-1 overflow-hidden rounded-card border border-line bg-studio" data-testid="robot-home">
        {sceneId && <BenchView sceneId={sceneId} poses={poses} interactive={false} />}
        <Card className="absolute top-4 left-4 flex max-w-[calc(100%-2rem)] items-center gap-2 px-4 py-3 text-sm shadow-float">
          <h1 className="font-medium">UR5e</h1>
          <span className="truncate text-muted">
            In simulation. {approved.length} {approved.length === 1 ? "skill" : "skills"} approved{review.length > 0 && `, ${review.length} to review`}.
          </span>
        </Card>
        <Card className="absolute inset-x-4 bottom-4 shadow-float">
          <Link href="/teach" className="flex items-center gap-3 py-2 pr-2 pl-4 text-sm text-muted">
            <span className="flex-1">Show it a video and say what to do</span>
            <span className="grid size-10 place-items-center rounded-full bg-ink text-white">
              <ArrowUp className="size-5" />
            </span>
          </Link>
        </Card>
      </section>
    </main>
  );
}
