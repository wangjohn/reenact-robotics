"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { AgentLog } from "@/components/AgentLog";
import { BenchView } from "@/components/BenchView";
import { QuestionCard } from "@/components/QuestionCard";
import { Button, Card, inputClass, Logo } from "@/components/ui";
import { api, type LogEntry, type TeachingSession } from "@/lib/api";
import { useSimulationPlayer } from "@/lib/player";

export default function WorkingPage() {
  return (
    <Suspense>
      <Working />
    </Suspense>
  );
}

/** Screen 2, Claude works: a live view of the agent loop running on the backend. */
function Working() {
  const router = useRouter();
  const sessionId = Number(useSearchParams().get("session")) || null;
  const [session, setSession] = useState<TeachingSession | null>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("");
  const sceneId = session?.scene_id ?? null;
  const { poses } = useSimulationPlayer(null, sceneId);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    const poll = async () => {
      while (!cancelled) {
        try {
          // The whole log is small, and entries change in place (a tool line goes from running to done).
          const state = await api.session(sessionId);
          if (cancelled) return;
          setSession(state);
          setEntries(state.log);
          if (state.status !== "working") return;
        } catch (e) {
          if (!cancelled) setError((e as Error).message);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
    };
    void poll();
    return () => void (cancelled = true);
  }, [sessionId]);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries.length, session?.question]);

  const status = session?.status;
  return (
    <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-6 px-6 py-8 lg:grid-cols-[1fr_320px]">
      <section className="flex min-w-0 flex-col gap-4">
        <div className="flex items-center justify-between">
          <Logo />
          <Link href="/" className="text-sm text-muted hover:text-ink">
            Start over
          </Link>
        </div>
        <h1 className="text-xl font-semibold">
          {!sessionId ? "Nothing in progress" : status === "ready" ? "Ready for you to review" : status === "stopped" ? "Stopped" : status === "declined" ? "Claude could not learn a task from this" : status === "error" ? "Something went wrong" : "Claude is working"}
        </h1>
        {!sessionId && (
          <p className="text-sm text-muted">
            Go to <Link className="underline" href="/">Show</Link> to teach a task.
          </p>
        )}
        {error && <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{error}</p>}
        {sessionId && (
          <Card className="overflow-hidden" data-testid="scene-card">
            <p className="border-b border-line px-4 py-2.5 text-xs font-medium text-muted">
              The scene Claude is working in{sceneId ? "" : " (it appears here as soon as Claude builds it)"}
            </p>
            <div className="h-72">{sceneId ? <BenchView sceneId={sceneId} poses={poses} /> : <div className="grid h-full place-items-center text-sm text-muted">No scene yet</div>}</div>
            {status === "working" && (
              <form
                className="flex gap-2 border-t border-line p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!note.trim()) return;
                  void api.note(sessionId, note).then(() => setNote(""), (err: Error) => setError(err.message));
                }}
              >
                <input className={`${inputClass} h-10`} placeholder="Something off? Tell Claude, e.g. the cup is further left" value={note} onChange={(e) => setNote(e.target.value)} />
                <Button type="submit" className="h-10" disabled={!note.trim()}>
                  Send
                </Button>
                <Button type="button" className="h-10" onClick={() => void api.stopSession(sessionId)}>
                  Stop
                </Button>
              </form>
            )}
          </Card>
        )}
        {sessionId && <AgentLog sessionId={sessionId} entries={entries} />}
        {sessionId && session?.question && (
          <QuestionCard {...session.question} onAnswer={(text) => void api.answer(sessionId, text).catch((e: Error) => setError(e.message))} />
        )}
        {status === "ready" && session?.skill_id && (
          <Button variant="primary" className="self-start" onClick={() => router.push(`/review?skill=${session.skill_id}`)}>
            Review the skill
          </Button>
        )}
        <div ref={end} />
      </section>

      <aside className="flex flex-col gap-4">
        <Card>
          <p className="border-b border-line px-4 py-2.5 text-xs font-medium text-muted">Keyframes Claude used</p>
          {!session?.keyframes.length ? (
            <p className="p-4 text-sm text-muted">None yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 p-3">
              {session.keyframes.map((frame) => (
                <figure key={frame.image}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={api.sessionImage(session.id, frame.image)} alt={`Frame at ${frame.t.toFixed(1)} seconds`} className="rounded-md border border-line" />
                  <figcaption className="mt-0.5 font-mono text-[11px] text-muted">{frame.t.toFixed(1)} s</figcaption>
                </figure>
              ))}
            </div>
          )}
        </Card>
      </aside>
    </main>
  );
}
