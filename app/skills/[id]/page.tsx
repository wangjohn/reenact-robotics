"use client";

import { ArrowUp, Clapperboard, Download, FlaskConical, Shuffle, X, Zap } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BenchView } from "@/components/BenchView";
import { CheckLine } from "@/components/ProgressRail";
import { EvidencePanel, LogPanel, RecoveryCard, RunsPanel, SkillPanel, StressPanel } from "@/components/ReviewPanels";
import { BackCard, Button, Card, ChoiceMenu, Input, Logo, Menu, Note, StatusPill, Tabs } from "@/components/ui";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { approvalLine, isExample, lastLearnedPath, moveNote, neverPassed as didNotPass, statusLine, title, type Move } from "@/lib/describe";
import { useAction, useLoad } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";

const TABS = ["Skill", "Evidence", "Log", "Runs"] as const;
type View = (typeof TABS)[number] | "Stress test";

export default function ReviewPage() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}

/**
 * /skills/8. The key gives each skill its own state, so a run of one skill can never show on another.
 * An id that is not a number loads skill 0, which does not exist, so the page says "No such skill".
 */
function ById() {
  const { id } = useParams<{ id: string }>();
  return <Review key={id} skillId={Number(id) || 0} />;
}

/**
 * Screen 3, Review: watch the skill run, inspect it, stress it, approve it or ask for a change.
 * Laid out like the progress page: the scene on an inset stage, the skill in a docked panel beside it.
 */
function Review({ skillId }: { skillId: number }) {
  const router = useRouter();
  const skill = useLoad(() => api.skill(skillId), [skillId]);
  const [sceneId, setSceneId] = useState<number | null>(null);
  const [simId, setSimId] = useState<number | null>(null);
  const [view, setView] = useState<View>("Skill");
  const [cinematic, setCinematic] = useState(false);
  const [noise, setNoise] = useState(0.5);
  const [correction, setCorrection] = useState("");
  const [justApproved, setJustApproved] = useState(false); // offers a run on a new layout, once
  const members = authClient.useActiveOrganization().data?.members;
  const { busy, error, act } = useAction();
  const [preparing, setPreparing] = useState(false); // a download is being written

  const scene = sceneId ?? skill.data?.scene_id ?? null; // the scene the skill was written for, until shuffled
  const player = useSimulationPlayer(simId, scene);
  const runs = useLoad(() => api.simulations(skillId), [skillId]);

  // When a run starts or ends, the run list changes. When it ends, its record is on the skill's evidence too.
  const reloadSkill = skill.reload;
  const reloadRuns = runs.reload;
  useEffect(() => {
    if (simId === null) return;
    reloadRuns();
    if (!player.playing) reloadSkill();
  }, [player.playing, simId, reloadSkill, reloadRuns]);

  if (!skill.data) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-10">
        <Logo />
        <p className="text-sm text-muted">
          {skill.error ?? "Loading…"} <Link className="underline" href="/skills">Back to Skills.</Link>
        </p>
      </main>
    );
  }
  const s = skill.data;

  // "Make a step fail": the last learned step misses on every try, so the run has to choose a recovery.
  const slipPath = lastLearnedPath(s.program);
  const run = (slip?: string) =>
    act(async () => setSimId((await api.startSimulation({ skill_id: s.id, scene_id: scene ?? undefined, policy_noise: noise, slip })).id));
  const shuffle = () =>
    act(async () => {
      const next = await api.shuffleScene(scene ?? s.scene_id);
      setSimId(null);
      setSceneId(next.id);
    });
  const approve = () =>
    act(async () => {
      skill.set(await api.approve(s.id));
      setJustApproved(true);
    });
  // The payoff of approving: the same skill on a table it has not seen.
  const tryNewLayout = () =>
    act(async () => {
      const next = await api.shuffleScene(scene ?? s.scene_id);
      setSceneId(next.id);
      setSimId((await api.startSimulation({ skill_id: s.id, scene_id: next.id, policy_noise: noise })).id);
      setJustApproved(false);
    });
  const approval = approvalLine(s, members?.find((member) => member.userId === s.approved_by)?.user.name);
  const requestChange = () =>
    act(async () => {
      const form = new FormData();
      form.set("skill_id", String(s.id));
      form.set("correction", correction);
      if (scene) form.set("scene_id", String(scene));
      router.push(`/sessions/${(await api.createSession(form)).id}`);
    });
  // A skill that has been tested but never passed, as it is now, can be taught again from its video.
  const tested = (runs.data ?? []).filter((r) => r.skill_id === s.id && r.status !== "running");
  const neverPassed = didNotPass(s, runs.data ?? []);
  // What its newest run came to: "0 of 2 goals met. The gripper is not holding something that marks."
  const last = tested[0]?.result;
  const failure = neverPassed ? `The last test run failed: ${[last && `${last.score.met} of ${last.score.total} goals met`, last?.reason?.replace(/\.$/, "")].filter(Boolean).join(". ") || "it stopped early"}.` : "";
  const tryAgain = () => act(async () => router.push(`/sessions/${(await api.retrySkill(s.id, failure)).id}`));
  // A dragged thing saves the scene with it moved, so a run shows the change, and says so in the request.
  const move = async (m: Move) => {
    let moved = false;
    await act(async () => {
      const next = await api.moveThing(scene ?? s.scene_id, m.thing, m.to);
      setSceneId(next.id);
      setCorrection((text) => `${text.trim()} ${moveNote(m, next)}`.trim());
      moved = true;
    });
    return moved;
  };
  // The URScript is written from a fresh run in simulation, which takes a few seconds, so the file is fetched first and then saved.
  const download = (format: "folder" | "urscript") =>
    act(async () => {
      setPreparing(true);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await api.skillFile(s.id, format));
      link.download = `${s.name}-v${s.version}.${format === "folder" ? "zip" : "script"}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000); // not at once: the browser may not have started saving it yet
    }).finally(() => setPreparing(false));

  const running = player.playing;
  const runningStep = running ? [...player.events].reverse().find((e) => e.type === "step_start") : undefined;
  const runningPath = runningStep?.path ?? null;
  const stageScene = player.simulation?.scene_id ?? scene;
  const checks = s.evidence.video_checks;

  return (
    <main className="flex min-h-dvh flex-col gap-4 p-4 lg:h-dvh lg:flex-row lg:gap-6 lg:p-6">
      <section className="relative h-[55dvh] shrink-0 overflow-hidden rounded-card border border-line bg-white lg:h-auto lg:flex-1" data-testid="stage">
        {stageScene && <BenchView sceneId={stageScene} poses={player.poses} cinematic={cinematic} onMove={simId === null && !busy ? move : undefined} />}

        <div className="absolute top-4 left-4 max-w-[calc(100%-2rem)]">
          <BackCard title={title(s.name)} detail={`Version ${s.version}`} example={isExample(s)}>
            {s.approved ? (
              <StatusPill tone="approved">{approval}</StatusPill>
            ) : neverPassed ? (
              // Nothing to approve yet. The status opens the run that failed, so the reason is one press away.
              <>
                <button
                  type="button"
                  className="shrink-0"
                  title={failure}
                  aria-label="Did not pass. See the run that failed"
                  onClick={() => {
                    setView("Runs");
                    setSimId(tested[0].id);
                  }}
                >
                  <StatusPill tone="failed">Did not pass</StatusPill>
                </button>
                <Button variant="primary" size="sm" className="shrink-0 whitespace-nowrap" disabled={running || busy} onClick={() => void tryAgain()}>
                  Try again
                </Button>
              </>
            ) : (
              <Button variant="primary" size="sm" disabled={running || busy} onClick={() => void approve()}>
                Approve
              </Button>
            )}
          </BackCard>
        </div>

        {s.session_id && s.evidence.video && (
          <Card className="absolute top-4 right-4 w-[min(16rem,45%)] p-2 shadow-float max-md:hidden" data-testid="video">
            <p className="px-1 pb-2 text-sm font-semibold">Your video</p>
            <video src={api.sessionVideo(s.session_id)} muted controls playsInline className="aspect-video w-full rounded-control bg-code" />
            {checks && (checks.start || checks.end) && (
              <div className="flex flex-col gap-1 px-1 pt-2 pb-1">
                {checks.start && <CheckLine moment="start" state={checks.start.matches ? "matches" : "differs"} />}
                {checks.end && <CheckLine moment="end" state={checks.end.matches ? "matches" : "differs"} />}
              </div>
            )}
          </Card>
        )}

        <div className="absolute inset-x-4 bottom-4 flex flex-col gap-2">
          {(error || player.error) && <Note className="shadow-float">{error ?? player.error}</Note>}
          {justApproved && (
            <Card className="flex flex-wrap items-center gap-3 border-primary p-2 pl-4 shadow-float" data-testid="approved-card">
              <p className="min-w-0 flex-1 basis-60 text-sm">
                <span className="font-semibold">Approved.</span> <span className="text-muted">See it work on a layout it has not seen.</span>
              </p>
              <Button size="sm" onClick={() => setJustApproved(false)}>
                Not now
              </Button>
              <Button variant="primary" size="sm" disabled={running || busy} onClick={() => void tryNewLayout()}>
                Try a new layout
              </Button>
            </Card>
          )}
          {simId !== null && <RecoveryCard events={player.events} />}
          {simId !== null && (
            // Only once there is a run: before that there is nothing to report, and "Ready" beside Approve read like a status.
            <Card className="flex items-center gap-3 p-2 pl-4 shadow-float" data-testid="status-line">
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">Run {simId}</span> <span className="text-muted">{statusLine(player.events)}</span>
              </p>
              {running ? (
                <Button size="sm" onClick={() => void api.stop(simId)}>
                  Stop
                </Button>
              ) : (
                <Button size="sm" onClick={() => setSimId(null)}>
                  Close
                </Button>
              )}
            </Card>
          )}
          <form
            className="flex gap-2 rounded-card border border-line bg-white p-2 shadow-float"
            onSubmit={(e) => {
              e.preventDefault();
              if (correction.trim()) void requestChange();
            }}
          >
            <Button type="button" className="shrink-0" disabled={running || busy} onClick={() => void run()}>
              {simId === null ? "Run" : "Run again"}
            </Button>
            <Input placeholder="Drag a thing, or tell Reenact what to change" aria-label="What to change" value={correction} onChange={(e) => setCorrection(e.target.value)} />
            <Button type="submit" variant="primary" size="icon" aria-label="Send the change" disabled={!correction.trim() || running || busy}>
              <ArrowUp className="size-5" />
            </Button>
          </form>
        </div>
      </section>

      <Card className="flex flex-col lg:w-104 lg:shrink-0 lg:overflow-hidden" data-testid="panel">
        <header className="flex items-start justify-between gap-2 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <h1 className="text-base font-semibold">{title(s.name)}</h1>
            <p className="mt-0.5 text-sm text-muted">{s.description}</p>
          </div>
          <div className="-mr-2">
            <Menu
              items={[
                { label: "Stress test", icon: FlaskConical, onSelect: () => setView("Stress test") },
                ...(slipPath ? [{ label: "Make a step fail", icon: Zap, onSelect: () => void run(slipPath), disabled: running || busy }] : []),
                { label: "Shuffle the scene", icon: Shuffle, onSelect: () => void shuffle(), disabled: running || busy },
                { label: "Cinematic view", icon: Clapperboard, onSelect: () => setCinematic(!cinematic), checked: cinematic },
              ]}
            />
          </div>
        </header>

        {view === "Stress test" ? (
          <div className="flex min-h-12 items-center justify-between border-b border-line px-5 text-sm font-semibold">
            <h2>Stress test</h2>
            <Button variant="ghost" size="icon" aria-label="Close the stress test" className="-mr-3" onClick={() => setView("Skill")}>
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <div className="px-5">
            <Tabs value={view} options={TABS} onChange={setView} />
          </div>
        )}

        <div className="flex-1 p-5 lg:overflow-y-auto">
          {view === "Skill" && <SkillPanel skill={s} runningPath={runningPath} within={runningStep?.within} lastGoals={running ? undefined : player.simulation?.result?.goals} />}
          {view === "Evidence" && <EvidencePanel skill={s} />}
          {view === "Log" && <LogPanel events={player.events} />}
          {view === "Runs" && (
            <RunsPanel runs={runs.data ?? []} current={simId} onReplay={setSimId} onRerun={(id) => act(async () => setSimId((await api.rerun(id)).id))} />
          )}
          {view === "Stress test" && <StressPanel skill={s} sceneId={scene} noise={noise} setNoise={setNoise} />}
        </div>

        <footer className="flex min-h-14 items-center justify-between gap-2 border-t border-line pr-3 pl-5">
          <span className="flex items-center gap-2 text-sm text-muted" data-testid="review-status">
            <span className={`size-1.5 rounded-full ${s.approved ? "bg-primary" : neverPassed ? "bg-fail" : "bg-second"}`} />
            {s.approved ? approval : neverPassed ? "Did not pass its last test run" : "Needs review"}
          </span>
          <ChoiceMenu
            label={preparing ? "Preparing…" : "Download"}
            icon={Download}
            disabled={busy}
            choices={[
              {
                title: "Skill folder (.zip)",
                detail: "The skill itself, in the Agent Skills format: SKILL.md, the program, the checks and the scene. Things are named by role, so it works on a rearranged table.",
                onSelect: () => download("folder"),
              },
              {
                title: "URScript for a UR5e (.script)",
                detail: "One passing run in this scene, as joint moves for a real UR arm or its simulator, URSim. It replays this scene's positions and does not look at the table. Not yet tried on a real arm.",
                onSelect: () => download("urscript"),
              },
            ]}
          />
        </footer>
      </Card>
    </main>
  );
}
