"use client";

import { FileSearch, FlaskConical, History, ListChecks, ScrollText, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BenchView } from "@/components/BenchView";
import { StepRows } from "@/components/StepRows";
import { Button, Card, CodeBlock, inputClass, Logo, StatusPill, Tabs, Tag } from "@/components/ui";
import { api, type Goal, type RunEvent, type Simulation, type Skill, type StressResult } from "@/lib/api";
import { describeEvent, statusLine } from "@/lib/describe";
import { useLoad } from "@/lib/hooks";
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
  const [panel, setPanel] = useState<Panel | null>("Skill");
  const [noise, setNoise] = useState(0.5);
  const [correction, setCorrection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scene = sceneId ?? skill.data?.scene_id ?? null; // the scene the skill was written for, until shuffled
  const player = useSimulationPlayer(simId, scene);
  const runs = useLoad(() => (skillId ? api.simulations(skillId) : Promise.resolve([])), [skillId, player.playing]);

  // When a run ends, its record is on the skill's evidence and run list.
  const reloadSkill = skill.reload;
  useEffect(() => {
    if (!player.playing && simId !== null) reloadSkill();
  }, [player.playing, simId, reloadSkill]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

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
        {(player.simulation?.scene_id ?? scene) && <BenchView sceneId={(player.simulation?.scene_id ?? scene)!} poses={player.poses} />}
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
        <Card className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-2 p-2 shadow-float">
          <form
            className="flex min-w-56 flex-1 gap-2 border-line sm:border-r sm:pr-2"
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
            Shuffle scene
          </Button>
          <Button variant="primary" disabled={s.approved || running || busy} onClick={() => void approve()}>
            {s.approved ? "Approved" : "Approve"}
          </Button>
        </Card>
      </footer>
    </main>
  );
}

function SkillPanel({ skill, runningPath, lastGoals }: { skill: Skill; runningPath: string | null; lastGoals?: Goal[] }) {
  const [view, setView] = useState<"Steps" | "Code" | "Intent" | "Goals">("Steps");
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(skill.files, null, 2)], { type: "application/json" }));
    link.download = `${skill.name}-v${skill.version}.skill.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{skill.description}</p>
      <Tabs value={view} options={["Steps", "Code", "Intent", "Goals"] as const} onChange={setView} />
      {view === "Steps" && <StepRows program={skill.program} runningPath={runningPath} />}
      {view === "Code" && <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock>}
      {view === "Intent" && <div className="text-sm leading-relaxed whitespace-pre-wrap">{skill.intent}</div>}
      {view === "Goals" && (
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted">When a run ends, each of these is checked in the simulator. After every place, the same check decides whether to retry.</p>
          <ul className="flex flex-col gap-1.5">
            {(lastGoals ?? skill.goals).map((goal, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className={`size-2 rounded-full ${goal.met === undefined ? "bg-line" : goal.met ? "bg-primary" : "bg-fail"}`} />
                {goal.object.replace(/_/g, " ")} on {goal.on.replace(/[._]/g, " ")}
              </li>
            ))}
          </ul>
          <div>
            <p className="font-medium">If retries run out, Claude may only choose one of:</p>
            <ul className="mt-1 list-disc pl-5 text-muted">
              <li>Pick it up again and retry</li>
              <li>Put it back where it was and skip it</li>
              <li>Stop and call a person</li>
            </ul>
          </div>
        </div>
      )}
      <Button className="self-start" onClick={download}>
        Export the skill folder
      </Button>
    </div>
  );
}

function EvidencePanel({ skill }: { skill: Skill }) {
  const e = skill.evidence;
  return (
    <div className="flex flex-col gap-4 text-sm">
      <section>
        <h3 className="font-medium">What it was taught from</h3>
        <ul className="mt-1 list-disc pl-5 text-muted">
          <li>{e.video ? `Video: ${e.video}` : "No video"}</li>
          {e.prompt && <li>Prompt: {e.prompt}</li>}
          {e.taught_by && <li>{e.taught_by}</li>}
          <li>{e.keyframes?.length ?? 0} keyframes used</li>
        </ul>
      </section>
      {e.video_checks && Object.keys(e.video_checks).length > 0 && (
        <section>
          <h3 className="font-medium">Checked against the video</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {(["start", "end"] as const).map((moment) => {
              const check = e.video_checks?.[moment];
              return (
                check && (
                  <li key={moment} className="flex items-baseline gap-2">
                    <Tag kind={check.matches ? "motion" : "fail"}>{check.matches ? "pass" : "fail"}</Tag>
                    <span>
                      {moment === "start" ? "Starting scene and the first frame" : "End of the run and the last frame"}
                      {!check.matches && <span className="block whitespace-pre-wrap text-muted">{check.differences}</span>}
                    </span>
                  </li>
                )
              );
            })}
          </ul>
        </section>
      )}
      <section>
        <h3 className="font-medium">Claude&apos;s summary and verdict</h3>
        <p className="mt-1 whitespace-pre-wrap text-muted">{e.verdict ?? "None recorded. This version was not written by the agent loop."}</p>
      </section>
      <p className="text-xs text-muted">Every run of this skill, including Claude&apos;s own test runs, is saved under Runs and can be replayed.</p>
    </div>
  );
}

function LogPanel({ events }: { events: RunEvent[] }) {
  const lines = events.map(describeEvent).filter((line): line is string => line !== null);
  if (lines.length === 0) return <p className="text-sm text-muted">Press Run, or replay a saved run, to see events here.</p>;
  return (
    <ol className="flex flex-col gap-1 font-mono text-xs">
      {lines.map((line, i) => (
        <li key={i} className={line.startsWith("Failed") || line.startsWith("Stopped") ? "text-fail" : ""}>
          {line}
        </li>
      ))}
    </ol>
  );
}

function RunsPanel({ runs, current, onReplay, onRerun }: { runs: Simulation[]; current: number | null; onReplay: (id: number) => void; onRerun: (id: number) => void }) {
  if (runs.length === 0) return <p className="text-sm text-muted">No saved runs yet.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {runs.map((run) => (
        <li key={run.id} className={`rounded-control border p-3 text-sm ${run.id === current ? "border-primary" : "border-line"}`}>
          <div className="flex items-center justify-between">
            <span className="font-medium">
              Run {run.id} <span className="font-normal text-muted">· {run.kind === "verification" ? "Claude's test" : "run"}</span>
            </span>
            <span className="text-xs text-muted">{new Date(run.created_at).toLocaleString()}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {run.status}
            {run.result?.score && ` · ${run.result.score.met} of ${run.result.score.total} goals met`} · noise {run.options.policy_noise} · seed {run.options.seed}
          </p>
          <div className="mt-2 flex gap-2">
            <Button className="h-9" disabled={run.status === "running"} onClick={() => onReplay(run.id)}>
              Replay
            </Button>
            <Button className="h-9" disabled={run.status === "running"} onClick={() => onRerun(run.id)}>
              Run again from this start
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function StressPanel(props: { skill: Skill; sceneId: number | null; noise: number; setNoise: (n: number) => void }) {
  const [stats, setStats] = useState<StressResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runMany = async () => {
    setBusy(true);
    setError(null);
    try {
      setStats(await api.stress({ skill_id: props.skill.id, scene_id: props.sceneId ?? undefined, policy_noise: props.noise }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;
  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="text-xs text-muted">
        Steps tagged as learned are done by a simulated learned policy: a scripted stand-in for an action model such as π0, which lets go a little off target. The physics is real, so a bad placement can topple a stack. These numbers show the mechanism and say nothing about real action models.
      </p>
      <label className="flex flex-col gap-2 font-medium">
        Policy noise: {props.noise.toFixed(2)}
        <input type="range" min={0} max={2} step={0.1} value={props.noise} onChange={(e) => props.setNoise(Number(e.target.value))} className="accent-primary" />
      </label>
      <Button disabled={busy} onClick={() => void runMany()}>
        {busy ? "Running 10 times each way…" : "Run 10 times each way"}
      </Button>
      {error && <p className="text-fail">{error}</p>}
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ["With checks and retries", stats.with_checks],
              ["Bare learned policy", stats.without_checks],
            ] as const
          ).map(([label, score]) => (
            <Card key={label} className="p-3">
              <p className="text-xs text-muted">{label}</p>
              <p className="text-2xl font-semibold" data-testid="stress-met">
                {percent(score.met, score.total)}
              </p>
              <p className="text-xs text-muted">of goals met</p>
              <p className="mt-2 text-xs text-muted">
                {score.perfect_runs} of {stats.runs} runs met every goal
              </p>
            </Card>
          ))}
        </div>
      )}
      <p className="text-xs text-muted">The noise setting also applies to the next run you start with Run.</p>
    </div>
  );
}
