"use client";

import { Activity, FileSearch, FlaskConical, ListChecks, ScrollText, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { runAgentLoop } from "@/agent/loop";
import { BenchView } from "@/components/BenchView";
import { StepRows } from "@/components/StepRows";
import { Button, Card, CodeBlock, inputClass, Logo, StatusPill, Tabs } from "@/components/ui";
import { bench, session, useSession } from "@/lib/session";
import { describeEvent, statusLine } from "@/runtime/describe";
import { runSkill, type RunEvent } from "@/runtime/executor";
import { claudeRecover } from "@/runtime/recover-client";
import { scoreSort } from "@/runtime/score";
import { approve, exportSkill, RECOVERY_LABELS, RECOVERIES, skillStore, type Skill, type Step } from "@/runtime/skill";
import { realtimeClock } from "@/sim/driver";

type Panel = "Skill" | "Evidence" | "Log" | "Stress test";
const PANELS: { name: Panel; icon: typeof Activity }[] = [
  { name: "Skill", icon: ListChecks },
  { name: "Evidence", icon: FileSearch },
  { name: "Log", icon: ScrollText },
  { name: "Stress test", icon: FlaskConical },
];

/** Screen 3, Review: watch the skill run, inspect it, stress it, approve it or ask for a change. */
export default function ReviewPage() {
  const router = useRouter();
  const { skill, videoUrl, passcode } = useSession();
  const [panel, setPanel] = useState<Panel | null>("Skill");
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [noise, setNoise] = useState(0.3);
  const [correction, setCorrection] = useState("");
  const abort = useRef<AbortController | null>(null);

  if (!skill) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-10">
        <Logo />
        <p className="text-sm text-muted">
          There is no skill to review. <Link className="underline" href="/">Teach one first.</Link>
        </p>
      </main>
    );
  }

  const run = async () => {
    setEvents([]);
    setRunning(true);
    abort.current = new AbortController();
    bench.reset({ tubes: 6, seed: Math.floor(Math.random() * 1e6) });
    try {
      const result = await runSkill(skill, {
        scene: bench,
        clock: realtimeClock(4),
        verification: !skill.approved,
        policyNoise: noise,
        seed: Math.floor(Math.random() * 1e6),
        recover: claudeRecover(passcode),
        signal: abort.current.signal,
        onEvent: (event) => setEvents((all) => [...all, event]),
      });
      const next: Skill = {
        ...skill,
        evidence: {
          ...skill.evidence,
          runs: [
            ...skill.evidence.runs,
            { at: new Date().toISOString(), status: result.status, placed: result.placed.length, skipped: result.skipped.length, note: result.reason },
          ],
        },
      };
      session.set({ skill: next });
      skillStore.save(next);
    } finally {
      setRunning(false);
    }
  };

  const stop = () => abort.current?.abort();

  const setApproved = () => {
    const next = approve(skill);
    session.set({ skill: next });
    skillStore.save(next);
  };

  const requestChange = () => {
    void runAgentLoop({ correction });
    router.push("/working");
  };

  const currentStep = running ? ([...events].reverse().find((e) => e.type === "step_start") as { step: Step } | undefined)?.step : null;

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden">
      <div className="absolute inset-0">
        <BenchView scene={bench} />
      </div>

      <header className="pointer-events-none relative flex items-start justify-between gap-4 p-4">
        <Card className="pointer-events-auto flex items-center gap-4 px-4 py-2.5 shadow-float">
          <Link href="/">
            <Logo />
          </Link>
          <span className="text-sm font-medium">{skill.name}</span>
          <StatusPill tone={skill.approved ? "approved" : "pending"}>{skill.approved ? "Approved" : "Not approved"}</StatusPill>
        </Card>
        <Card className="pointer-events-auto px-4 py-2.5 text-sm shadow-float" aria-live="polite">
          {statusLine(events)}
        </Card>
        <span className="w-40" />
      </header>

      {videoUrl && (
        <video src={videoUrl} muted controls playsInline className="absolute bottom-24 left-4 w-56 rounded-card border border-line shadow-float" />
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
            {panel === "Skill" && <SkillPanel skill={skill} running={currentStep} />}
            {panel === "Evidence" && <EvidencePanel skill={skill} />}
            {panel === "Log" && <LogPanel events={events} />}
            {panel === "Stress test" && <StressPanel skill={skill} noise={noise} setNoise={setNoise} />}
          </div>
        </Card>
      )}

      <footer className="relative mt-auto p-4">
        <Card className="flex flex-wrap items-center gap-2 p-2 shadow-float">
          <form
            className="flex min-w-64 flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (correction.trim()) requestChange();
            }}
          >
            <input
              className={`${inputClass} h-11`}
              placeholder="Tell Claude what to change"
              value={correction}
              onChange={(e) => setCorrection(e.target.value)}
            />
            <Button type="submit" disabled={!correction.trim() || running}>
              Send
            </Button>
          </form>
          {running ? <Button onClick={stop}>Stop</Button> : <Button onClick={() => void run()}>{events.length ? "Run again" : "Run"}</Button>}
          <Button disabled={running} onClick={() => bench.shuffle(Math.floor(Math.random() * 1e6))}>
            Shuffle bench
          </Button>
          <Button variant="primary" disabled={skill.approved || running} onClick={setApproved}>
            {skill.approved ? "Approved" : "Approve"}
          </Button>
        </Card>
      </footer>
    </main>
  );
}

function SkillPanel({ skill, running }: { skill: Skill; running?: Step | null }) {
  const [view, setView] = useState<"Steps" | "Code" | "Intent" | "Checks">("Steps");
  const download = () => {
    const blob = new Blob([JSON.stringify(exportSkill(skill), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${skill.name}.skill.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{skill.description}</p>
      <Tabs value={view} options={["Steps", "Code", "Intent", "Checks"] as const} onChange={setView} />
      {view === "Steps" && <StepRows program={skill.program} running={running} />}
      {view === "Code" && <CodeBlock>{JSON.stringify(skill.program, null, 2)}</CodeBlock>}
      {view === "Intent" && <div className="text-sm leading-relaxed whitespace-pre-wrap">{skill.intent}</div>}
      {view === "Checks" && (
        <div className="flex flex-col gap-4 text-sm">
          <ul className="flex flex-col gap-2">
            {skill.checks.map((check) => (
              <li key={check.name}>
                <span className="font-mono text-xs">{check.name}</span>
                <span className="block text-muted">{check.description}</span>
              </li>
            ))}
          </ul>
          <div>
            <p className="font-medium">If retries run out, Claude may only choose one of:</p>
            <ul className="mt-1 list-disc pl-5 text-muted">
              {RECOVERIES.map((r) => (
                <li key={r}>{RECOVERY_LABELS[r]}</li>
              ))}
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
  const { videoName, protocol, prompt, lastRender } = useSession();
  return (
    <div className="flex flex-col gap-4 text-sm">
      <section>
        <h3 className="font-medium">What you gave</h3>
        <ul className="mt-1 list-disc pl-5 text-muted">
          <li>{videoName ? `Video: ${videoName}` : "No video"}</li>
          <li>{protocol ? "A written protocol" : "No written protocol"}</li>
          {prompt && <li>Prompt: {prompt}</li>}
          <li>{skill.evidence.keyframes.length} keyframes used</li>
        </ul>
      </section>
      <section>
        <h3 className="font-medium">Claude&apos;s summary and verdict</h3>
        <p className="mt-1 whitespace-pre-wrap text-muted">{skill.evidence.verdict ?? "None recorded. This skill was not written by the agent loop."}</p>
      </section>
      {lastRender && (
        <section>
          <h3 className="font-medium">Bench after Claude&apos;s test run</h3>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lastRender} alt="Top-down view of the bench after the simulated run" className="mt-1 rounded-control border border-line" />
        </section>
      )}
      <section>
        <h3 className="font-medium">Runs</h3>
        {skill.evidence.runs.length === 0 ? (
          <p className="mt-1 text-muted">None yet.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1 text-muted">
            {skill.evidence.runs.map((r, i) => (
              <li key={i}>
                {new Date(r.at).toLocaleTimeString()} · {r.status} · {r.placed} placed, {r.skipped} skipped
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function LogPanel({ events }: { events: RunEvent[] }) {
  const lines = events.map(describeEvent).filter((line): line is string => line !== null);
  if (lines.length === 0) return <p className="text-sm text-muted">Press Run to see events here.</p>;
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

type Stats = { withChecks: number; without: number; total: number };

function StressPanel({ skill, noise, setNoise }: { skill: Skill; noise: number; setNoise: (n: number) => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [silent, setSilent] = useState(bench.state.faults.readerSilent);

  const runTwenty = async () => {
    const totals = { withChecks: 0, without: 0, total: 0 };
    for (let seed = 1; seed <= 20; seed++) {
      for (const checksEnabled of [true, false]) {
        const scene = bench.clone();
        scene.reset({ tubes: 6, seed });
        scene.state.faults.readerSilent = false;
        await runSkill(skill, { scene, verification: true, policyNoise: noise, seed, checksEnabled });
        const { correct, total } = scoreSort(scene);
        if (checksEnabled) {
          totals.withChecks += correct;
          totals.total += total;
        } else {
          totals.without += correct;
        }
      }
    }
    setStats(totals);
  };

  const percent = (n: number, total: number) => `${Math.round((100 * n) / total)}%`;

  return (
    <div className="flex flex-col gap-5 text-sm">
      <p className="text-xs text-muted">
        The seating step is a simulated learned policy (a scripted stand-in for an action model such as π0). These numbers show the mechanism and say nothing about real action models.
      </p>
      <label className="flex flex-col gap-2 font-medium">
        Policy noise: {noise.toFixed(2)}
        <input type="range" min={0} max={1} step={0.05} value={noise} onChange={(e) => setNoise(Number(e.target.value))} className="accent-primary" />
      </label>
      <Button onClick={() => void runTwenty()}>Run 20 times</Button>
      {stats && (
        <div className="grid grid-cols-2 gap-3">
          <Card className="p-3">
            <p className="text-xs text-muted">With checks and retries</p>
            <p className="text-2xl font-semibold">{percent(stats.withChecks, stats.total)}</p>
            <p className="text-xs text-muted">tubes sorted correctly</p>
          </Card>
          <Card className="p-3">
            <p className="text-xs text-muted">Bare learned policy</p>
            <p className="text-2xl font-semibold">{percent(stats.without, stats.total)}</p>
            <p className="text-xs text-muted">tubes sorted correctly</p>
          </Card>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <p className="font-medium">Faults</p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={silent}
            onChange={(e) => {
              bench.state.faults.readerSilent = e.target.checked;
              setSilent(e.target.checked);
            }}
          />
          The reader gives no reading
        </label>
      </div>
    </div>
  );
}
