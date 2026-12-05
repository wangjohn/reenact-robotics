"use client";

import { FileSearch, FlaskConical, History, ListChecks, ScrollText, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BenchView } from "@/components/BenchView";
import { EvidencePanel, LogPanel, RunsPanel, SkillPanel, StressPanel } from "@/components/ReviewPanels";
import { Button, Card, inputClass, Logo, StatusPill } from "@/components/ui";
import { api } from "@/lib/api";
import { statusLine } from "@/lib/describe";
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
  const benches = useLoad(api.benches, []);
  const [benchId, setBenchId] = useState<number | null>(Number(params.get("bench")) || null);
  const [simId, setSimId] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel | null>("Skill");
  const [noise, setNoise] = useState(0.3);
  const [readerSilent, setReaderSilent] = useState(false);
  const [correction, setCorrection] = useState("");
  const { busy, error, act } = useAction();

  const bench = benchId ?? benches.data?.[0]?.id ?? null;
  const player = useSimulationPlayer(simId, bench);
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
          {skill.error ?? "Loading…"} <Link className="underline" href="/">Back to Show.</Link>
        </p>
      </main>
    );
  }
  const s = skill.data;

  const run = () => act(async () => setSimId((await api.startSimulation({ skill_id: s.id, bench_id: bench ?? undefined, policy_noise: noise, reader_silent: readerSilent })).id));
  const shuffle = () =>
    act(async () => {
      const next = await api.shuffleBench();
      setSimId(null);
      setBenchId(next.id);
      benches.reload();
    });
  const approve = () => act(async () => skill.set(await api.approve(s.id)));
  const requestChange = () =>
    act(async () => {
      const form = new FormData();
      form.set("skill_id", String(s.id));
      form.set("correction", correction);
      if (bench) form.set("bench_id", String(bench));
      router.push(`/working?session=${(await api.createSession(form)).id}`);
    });

  const running = player.playing;
  const runningPath = running ? ([...player.events].reverse().find((e) => e.type === "step_start")?.path ?? null) : null;

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden">
      <div className="absolute inset-0">
        <BenchView poses={player.poses} />
      </div>

      <header className="pointer-events-none relative flex items-start justify-between gap-4 p-4">
        <Card className="pointer-events-auto flex items-center gap-4 px-4 py-2.5 shadow-float">
          <Link href="/">
            <Logo />
          </Link>
          <span className="text-sm font-medium">
            {s.name} <span className="font-normal text-muted">v{s.version}</span>
          </span>
          <StatusPill tone={s.approved ? "approved" : "pending"}>{s.approved ? "Approved" : "Not approved"}</StatusPill>
        </Card>
        <Card className="pointer-events-auto px-4 py-2.5 text-sm shadow-float" data-testid="status-line">
          {simId === null ? "Ready" : statusLine(player.events)}
          {simId !== null && <span className="ml-2 text-muted">run {simId}</span>}
        </Card>
        <span className="w-40" />
      </header>

      {(error || player.error) && (
        <p className="relative mx-auto rounded-control bg-fail-soft px-3 py-2 text-sm text-fail shadow-float">{error ?? player.error}</p>
      )}

      {s.session_id && s.evidence.video && (
        <video src={api.sessionVideo(s.session_id)} muted controls playsInline className="absolute bottom-24 left-4 w-56 rounded-card border border-line shadow-float" />
      )}

      <nav className="absolute top-20 right-4 flex flex-col gap-2" aria-label="Panels">
        {PANELS.map(({ name, icon: Icon }) => (
          <button
            key={name}
            title={name}
            aria-label={name}
            aria-pressed={panel === name}
            onClick={() => setPanel(panel === name ? null : name)}
            className={`grid size-11 place-items-center rounded-control border shadow-float ${
              panel === name ? "border-primary bg-primary text-white" : "border-line bg-white text-muted hover:text-ink"
            }`}
          >
            <Icon className="size-5" />
          </button>
        ))}
      </nav>

      {panel && (
        <Card className="absolute top-20 right-20 bottom-24 flex w-[380px] max-w-[calc(100vw-7rem)] flex-col overflow-hidden shadow-float">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">{panel}</h2>
            <button aria-label="Close" onClick={() => setPanel(null)} className="text-muted hover:text-ink">
              <X className="size-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            {panel === "Skill" && <SkillPanel skill={s} runningPath={runningPath} />}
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
              <StressPanel skill={s} benchId={bench} noise={noise} setNoise={setNoise} readerSilent={readerSilent} setReaderSilent={setReaderSilent} />
            )}
          </div>
        </Card>
      )}

      <footer className="relative mt-auto p-4">
        <Card className="flex flex-wrap items-center gap-2 p-2 shadow-float">
          <form
            className="flex min-w-64 flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (correction.trim()) void requestChange();
            }}
          >
            <input className={`${inputClass} h-11`} placeholder="Tell Claude what to change" value={correction} onChange={(e) => setCorrection(e.target.value)} />
            <Button type="submit" disabled={!correction.trim() || running || busy}>
              Send
            </Button>
          </form>
          {running && simId !== null ? (
            <Button onClick={() => void api.stop(simId)}>Stop</Button>
          ) : (
            <Button disabled={busy} onClick={() => void run()}>
              {simId === null ? "Run" : "Run again"}
            </Button>
          )}
          <Button disabled={running || busy} onClick={() => void shuffle()}>
            Shuffle bench
          </Button>
          <Button variant="primary" disabled={s.approved || running || busy} onClick={() => void approve()}>
            {s.approved ? "Approved" : "Approve"}
          </Button>
        </Card>
      </footer>
    </main>
  );
}
