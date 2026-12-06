"use client";

import { ArrowUp, Clapperboard, FileSearch, FlaskConical, History, ListChecks, Menu, Shuffle, ScrollText, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BenchView } from "@/components/BenchView";
import { EvidencePanel, LogPanel, RunsPanel, SkillPanel, StressPanel } from "@/components/ReviewPanels";
import { Button, Card, CardHeader, ErrorNote, inputClass, Logo, StatusPill } from "@/components/ui";
import { api } from "@/lib/api";
import { statusLine, title } from "@/lib/describe";
import { useAction, useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";

type Panel = "Skill" | "Evidence" | "Log" | "Runs" | "Stress test";
const PANELS: { name: Panel; icon: LucideIcon }[] = [
  { name: "Skill", icon: ListChecks },
  { name: "Evidence", icon: FileSearch },
  { name: "Log", icon: ScrollText },
  { name: "Runs", icon: History },
  { name: "Stress test", icon: FlaskConical },
];

export default function ReviewPage() {
  return (
    <Suspense>
      <Review />
    </Suspense>
  );
}

/** Screen 3, Review: watch the skill run, inspect it, stress it, approve it or ask for a change. */
function Review() {
  const router = useRouter();
  const params = useSearchParams();
  const skillId = Number(params.get("skill")) || null;
  const skill = useLoad(() => (skillId ? api.skill(skillId) : Promise.reject(new Error("No skill chosen."))), [skillId]);
  const [sceneId, setSceneId] = useState<number | null>(Number(params.get("scene")) || null);
  const [simId, setSimId] = useState<number | null>(null);
  // Open on a wide screen. On a phone the panel would cover the robot, so it starts closed.
  const [panel, setPanel] = useState<Panel | null>(() => (typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches ? "Skill" : null));
  const [menuOpen, setMenuOpen] = useState(false);
  const [cinematic, setCinematic] = useState(false);
  const [noise, setNoise] = useState(0.5);
  const [correction, setCorrection] = useState("");
  const { busy, error, act } = useAction();

  const scene = sceneId ?? skill.data?.scene_id ?? null; // the scene the skill was written for, until shuffled
  const player = useSimulationPlayer(simId, scene);
  const runs = useLoad(() => (skillId ? api.simulations(skillId) : Promise.resolve([])), [skillId, player.playing]);

  // When a run ends, its record is on the skill's evidence and run list.
  const reloadSkill = skill.reload;
  useEffect(() => {
    if (!player.playing && simId !== null) reloadSkill();
  }, [player.playing, simId, reloadSkill]);

  if (!skill.data) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-10">
        <Logo />
        <p className="text-sm text-muted">
          {skill.error ?? "Loading…"} <Link className="underline" href="/">Back to the start.</Link>
        </p>
      </main>
    );
  }
  const s = skill.data;

  const run = () => act(async () => setSimId((await api.startSimulation({ skill_id: s.id, scene_id: scene ?? undefined, policy_noise: noise })).id));
  const shuffle = () =>
    act(async () => {
      const next = await api.shuffleScene(scene ?? s.scene_id);
      setSimId(null);
      setSceneId(next.id);
    });
  const approve = () => act(async () => skill.set(await api.approve(s.id)));
  const requestChange = () =>
    act(async () => {
      const form = new FormData();
      form.set("skill_id", String(s.id));
      form.set("correction", correction);
      if (scene) form.set("scene_id", String(scene));
      router.push(`/working?session=${(await api.createSession(form)).id}`);
    });

  const running = player.playing;
  const runningPath = running ? ([...player.events].reverse().find((e) => e.type === "step_start")?.path ?? null) : null;

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden">
      <div className="absolute inset-0">
        {(player.simulation?.scene_id ?? scene) && <BenchView sceneId={(player.simulation?.scene_id ?? scene)!} poses={player.poses} cinematic={cinematic} />}
      </div>

      <header className="pointer-events-none relative flex p-4 pr-18 sm:pr-44">
        <Card className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-2 shadow-float sm:gap-x-4 sm:px-4 sm:py-2.5">
          <Link href="/">
            <Logo compact />
          </Link>
          <span className="text-sm font-medium">
            {title(s.name)} <span className="font-normal text-muted max-sm:hidden">Version {s.version}</span>
          </span>
          {s.approved ? (
            <StatusPill tone="approved">Approved</StatusPill>
          ) : (
            <Button variant="primary" size="sm" disabled={running || busy} onClick={() => void approve()}>
              Approve
            </Button>
          )}
          <span className={`border-line text-sm text-muted sm:border-l sm:pl-4 ${simId === null ? "max-sm:hidden" : "max-sm:basis-full max-sm:px-1"}`} data-testid="status-line">
            {simId === null ? "Ready" : `Run ${simId} · ${statusLine(player.events)}`}
          </span>
        </Card>
      </header>

      {(error || player.error) && (
        <ErrorNote className="relative mx-auto shadow-float">{error ?? player.error}</ErrorNote>
      )}

      {s.session_id && s.evidence.video && (
        <video src={api.sessionVideo(s.session_id)} muted controls playsInline className="absolute bottom-24 left-4 w-56 rounded-card border border-line shadow-float" />
      )}

      <nav className="absolute top-4 right-4 flex flex-col items-end gap-2" aria-label="Panels">
        {/* A phone shows one menu button. The panel buttons open from it. */}
        <Button size="icon" aria-label="Menu" aria-expanded={menuOpen} className="shadow-float sm:hidden" onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </Button>
        {PANELS.map(({ name, icon: Icon }) => (
          <Button
            key={name}
            aria-pressed={panel === name}
            variant={panel === name ? "primary" : "secondary"}
            className={`w-36 justify-start shadow-float ${menuOpen ? "" : "max-sm:hidden"}`}
            onClick={() => {
              setPanel(panel === name ? null : name);
              setMenuOpen(false);
            }}
          >
            <Icon className="size-5" />
            {name}
          </Button>
        ))}
        <Button
          aria-pressed={cinematic}
          variant={cinematic ? "primary" : "secondary"}
          className={`w-36 justify-start shadow-float sm:mt-2 ${menuOpen ? "" : "max-sm:hidden"}`}
          onClick={() => {
            setCinematic(!cinematic);
            setMenuOpen(false);
          }}
        >
          <Clapperboard className="size-5" />
          Cinematic
        </Button>
        <Button
          className={`w-36 justify-start shadow-float ${menuOpen ? "" : "max-sm:hidden"}`}
          disabled={running || busy}
          onClick={() => {
            setMenuOpen(false);
            void shuffle();
          }}
        >
          <Shuffle className="size-5" />
          Shuffle
        </Button>
      </nav>

      {panel && (
        <Card className="absolute top-4 right-20 bottom-24 flex w-[380px] max-sm:inset-x-4 max-sm:top-26 max-sm:bottom-24 max-sm:w-auto max-sm:max-w-none sm:right-44 max-w-[calc(100vw-7rem)] flex-col overflow-hidden shadow-float">
          <CardHeader>
            <h2>{panel}</h2>
            <Button variant="ghost" size="icon" aria-label="Close" className="-mr-3" onClick={() => setPanel(null)}>
              <X className="size-4" />
            </Button>
          </CardHeader>
          <div className="flex-1 overflow-y-auto p-4">
            {panel === "Skill" && <SkillPanel skill={s} runningPath={runningPath} lastGoals={running ? undefined : player.simulation?.result?.goals} />}
            {panel === "Evidence" && <EvidencePanel skill={s} />}
            {panel === "Log" && <LogPanel events={player.events} />}
            {panel === "Runs" && (
              <RunsPanel
                runs={runs.data ?? []}
                current={simId}
                onReplay={setSimId}
                onRerun={(id) => act(async () => setSimId((await api.rerun(id)).id))}
              />
            )}
            {panel === "Stress test" && (
              <StressPanel skill={s} sceneId={scene} noise={noise} setNoise={setNoise} />
            )}
          </div>
        </Card>
      )}

      <footer className="relative mt-auto p-4">
        <Card className="mx-auto flex w-full max-w-2xl items-center gap-2 p-2 shadow-float">
          {running && simId !== null ? (
            <Button onClick={() => void api.stop(simId)}>Stop</Button>
          ) : (
            <Button disabled={busy} onClick={() => void run()}>
              {simId === null ? "Run" : "Run again"}
            </Button>
          )}
          <form
            className="flex min-w-0 flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (correction.trim()) void requestChange();
            }}
          >
            <input className={`${inputClass} h-11`} placeholder="Tell Claude what to change" value={correction} onChange={(e) => setCorrection(e.target.value)} />
            <Button type="submit" variant="primary" size="icon" aria-label="Send the change to Claude" disabled={!correction.trim() || running || busy}>
              <ArrowUp className="size-5" />
            </Button>
          </form>
        </Card>
      </footer>
    </main>
  );
}
