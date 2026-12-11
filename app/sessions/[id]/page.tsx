"use client";

import { ArrowUp, X } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { BenchView } from "@/components/BenchView";
import { CheckLine, ProgressRail } from "@/components/ProgressRail";
import { QuestionCard } from "@/components/QuestionCard";
import { BackCard, Button, Card, CardHeader, Input, Logo, Note } from "@/components/ui";
import { api, type TeachingSession } from "@/lib/api";
import { isExample, moveNote, statusLine, title, type Move } from "@/lib/describe";
import { useLoad, usePlayback } from "@/lib/hooks";
import { useSimulationPlayer } from "@/lib/player";
import { progress, type Compare, type Line } from "@/lib/progress";

export default function WorkingPage() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}

/**
 * /sessions/6. The key gives each session its own state, so one session's log can never show on another.
 * An id that is not a number loads session 0, which does not exist, so the page says "No such session".
 */
function ById() {
  const { id } = useParams<{ id: string }>();
  return <Working key={id} sessionId={Number(id) || 0} />;
}

/**
 * Screen 2, the progress page: the scene Reenact is building on the left, its work in stages on the right.
 * Laid out like Review, so finishing feels like the panel changing rather than a new page.
 */
function Working({ sessionId }: { sessionId: number }) {
  const params = useSearchParams();
  const router = useRouter();
  const [loaded, setSession] = useState<TeachingSession | null>(null);
  // ?play=1 plays a finished session back from the start, as if it were happening now.
  const playback = usePlayback(loaded, params.get("play") === "1");
  const session = playback.session;
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [replay, setReplay] = useState<{ run: number; label: string } | null>(null);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [seen, setSeen] = useState<Line | null>(null);
  const stage = useRef<HTMLElement>(null);

  useEffect(() => {
    let canceled = false;
    const poll = async () => {
      while (!canceled) {
        try {
          // The whole log is small, and entries change in place (a tool line goes from running to done).
          const state = await api.session(sessionId);
          if (canceled) return;
          setSession(state);
          if (state.status !== "working") return;
        } catch (e) {
          if (!canceled) setError((e as Error).message);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
    };
    void poll();
    return () => void (canceled = true);
  }, [sessionId]);

  const view = session && progress(session);
  // The stage shows the run being replayed, else the newest test run, live while it is going.
  // After a drag the stage shows the scene as moved, until Reenact builds its own from the note.
  const [moved, setMoved] = useState<{ from: number; id: number } | null>(null);
  const restScene = moved && moved.from === session?.scene_id ? moved.id : (session?.scene_id ?? null);
  const player = useSimulationPlayer(replay?.run ?? view?.run ?? null, restScene);
  const sceneId = player.simulation?.scene_id ?? restScene;
  const skill = useLoad(() => (session?.skill_id ? api.skill(session.skill_id) : Promise.resolve(null)), [session?.skill_id]);
  const asking = session?.status === "working" && session.question;
  const live = session?.status === "working" && !playback.playing;

  // On a phone the stage scrolls away: bring it back when a line's evidence is shown on it.
  useEffect(() => {
    if (replay || compare || seen) stage.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [replay, compare, seen]);

  // Someone who switched tabs sees that Reenact is waiting for them, or is done. Leaving the page puts the title back.
  const headline = view?.headline;
  useEffect(() => {
    if (!headline) return;
    const before = document.title;
    document.title = `${headline} · Reenact`;
    return () => void (document.title = before);
  }, [headline]);

  if (!session || !view) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-10">
        <Logo />
        {error ? <Note>{error}</Note> : <p className="text-sm text-muted">Loading…</p>}
        <p className="text-sm text-muted">
          <Link className="underline" href="/teach">Teach a skill</Link> to start.
        </p>
      </main>
    );
  }

  const act = (work: Promise<unknown>) => void work.catch((e: Error) => setError(e.message));
  const status = statusLine(player.events).replace(/^Ready$/, ""); // nothing has happened in the run yet
  const picture = (name: string) => api.sessionImage(session.id, name);
  // While the built scene is at rest, a thing dragged on it goes to Reenact as a note, the same as a typed one.
  // The backend checks the spot (and saves it as a scene), so a drop off the table or onto another thing goes back.
  const move = async (m: Move) => {
    try {
      const next = await api.moveThing(sceneId!, m.thing, m.to);
      await api.note(session.id, moveNote(m, next));
      setMoved({ from: session.scene_id!, id: next.id });
      setError(null);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return (
    <main className="flex min-h-dvh flex-col gap-4 p-4 lg:h-dvh lg:flex-row lg:gap-6 lg:p-6">
      <section ref={stage} className="relative h-[45dvh] shrink-0 overflow-hidden rounded-card border border-line bg-white lg:h-auto lg:flex-1" data-testid="stage">
        {sceneId ? (
          <BenchView sceneId={sceneId} poses={player.poses} cinematic={false} onMove={live && !replay && !view.run ? move : undefined} />
        ) : (
          !session.has_video && <p className="grid h-full place-items-center text-sm text-muted">The scene appears here once it is built.</p>
        )}

        {/* On a phone the video card takes the right 45% once the scene is up, so the name stops short of it. */}
        <div className={`absolute top-4 left-4 max-w-[calc(100%-2rem)] ${session.has_video && sceneId ? "max-sm:max-w-[calc(55%-2rem)]" : ""}`}>
          <BackCard title={skill.data ? title(skill.data.name) : "New skill"} example={playback.playing || (!!skill.data && isExample(skill.data))} />
        </div>

        {session.has_video && (
          // One card in both places, so it glides from the middle to the corner when the scene appears.
          <Card className="absolute p-2 shadow-float transition-all duration-700 ease-out" style={sceneId ? CORNER : MIDDLE} data-testid="video">
            <p className="px-1 pb-2 text-sm font-semibold">Your video</p>
            <video src={api.sessionVideo(session.id)} muted controls playsInline className="aspect-video w-full rounded-control bg-code" />
            {sceneId ? (
              <div className="flex flex-col gap-1 px-1 pt-2 pb-1 max-sm:hidden">
                <CheckLine moment="start" state={view.checks.start} />
                <CheckLine moment="end" state={view.checks.end} />
              </div>
            ) : (
              <div className="flex gap-1.5 pt-2">
                {session.keyframes.map((frame) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={frame.image} src={picture(frame.image)} alt={`Frame at ${frame.t.toFixed(1)} seconds`} className="aspect-video min-w-0 flex-1 animate-rise rounded-md object-cover" />
                ))}
              </div>
            )}
          </Card>
        )}

        {compare && (
          <Card className="absolute inset-4 z-10 flex flex-col overflow-hidden shadow-float" role="dialog" aria-label="Your video beside the simulation">
            <CardHeader>
              <h2>{compare.matches ? "The simulation matches your video" : "The simulation did not match your video"}</h2>
              <Button variant="ghost" size="icon" aria-label="Close" className="-mr-3" onClick={() => setCompare(null)}>
                <X className="size-4" />
              </Button>
            </CardHeader>
            <div className="flex-1 overflow-y-auto p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                {[{ name: compare.frame, caption: compare.t === undefined ? `Your video, ${compare.moment === "start" ? "first" : "last"} frame` : `Your video at ${compare.t.toFixed(1)} s` }, { name: compare.image, caption: "The simulation" }].map(
                  ({ name, caption }) =>
                    name && (
                      <figure key={caption}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={picture(name)} alt={caption} className="w-full rounded-control border border-line" />
                        <figcaption className="pt-2 text-sm font-medium">{caption}</figcaption>
                      </figure>
                    ),
                )}
              </div>
              {!compare.matches && <p className="pt-4 text-sm text-muted">{compare.differences}</p>}
            </div>
          </Card>
        )}

        {seen?.picture && (
          <Card className="absolute inset-4 z-10 flex flex-col overflow-hidden shadow-float" role="dialog" aria-label="What Reenact saw">
            <CardHeader>
              <h2>What Reenact saw</h2>
              <Button variant="ghost" size="icon" aria-label="Close" className="-mr-3" onClick={() => setSeen(null)}>
                <X className="size-4" />
              </Button>
            </CardHeader>
            <figure className="flex-1 overflow-y-auto p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picture(seen.picture)} alt={seen.label} className="w-full rounded-control border border-line" />
              <figcaption className="pt-2 text-sm font-medium">
                {seen.label}
                {seen.detail && <span className="text-muted">, {seen.detail}</span>}
              </figcaption>
            </figure>
          </Card>
        )}

        <div className="absolute inset-x-4 bottom-4 flex flex-col gap-2">
          {error && <Note className="shadow-float">{error}</Note>}
          {replay ? (
            <Card className="flex items-center gap-3 p-2 pl-4 shadow-float" data-testid="replay">
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">Replaying {replay.label.replace(/ (passed|failed)$/, "").toLowerCase()}</span> <span className="text-muted">{status}</span>
              </p>
              <Button size="sm" onClick={() => setReplay(null)}>
                {session.status === "working" ? "Back to live" : "Close"}
              </Button>
            </Card>
          ) : playback.playing ? (
            <Card className="flex items-center gap-3 p-2 pl-4 shadow-float" data-testid="playback">
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">
                  Replaying<span className="max-sm:hidden"> back a finished session</span>
                </span> <span className="text-muted">(sped up)</span>
              </p>
              <Button size="sm" onClick={playback.skip}>
                Skip to the end
              </Button>
            </Card>
          ) : (
            live &&
            !asking && (
              <form
                className="flex gap-2 rounded-card border border-line bg-white p-2 shadow-float"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (note.trim()) act(api.note(session.id, note).then(() => setNote("")));
                }}
              >
                <Input placeholder={sceneId ? (view.run ? "Tell Reenact what to change" : "Drag a thing, or tell Reenact what to change") : "Add anything the video does not show"} value={note} onChange={(e) => setNote(e.target.value)} />
                <Button type="submit" variant="primary" size="icon" aria-label="Send" disabled={!note.trim()}>
                  <ArrowUp className="size-5" />
                </Button>
              </form>
            )
          )}
        </div>
      </section>

      <ProgressRail
        session={session}
        view={view}
        skill={skill.data}
        runStatus={replay ? "" : status}
        replaying={replay?.run ?? null}
        onReplay={(run, label) => setReplay({ run, label })}
        onCompare={(c) => {
          setSeen(null);
          setCompare(c);
        }}
        onPicture={(line) => {
          setCompare(null);
          setSeen(line);
        }}
        onStop={playback.playing ? playback.skip : () => act(api.stopSession(session.id))}
        onRetry={() => act(api.retrySkill(session.skill_id!, view.live).then((next) => router.push(`/sessions/${next.id}`)))}
        question={asking && <QuestionCard {...asking} onAnswer={(text) => act(api.answer(session.id, text))} />}
      />
    </main>
  );
}

// Lengths on both sides, so the browser can animate between them.
const MIDDLE = { top: "5rem", right: "max(1rem, calc(50% - 20rem))", width: "min(40rem, calc(100% - 2rem))" };
const CORNER = { top: "1rem", right: "1rem", width: "min(16rem, 45%)" };
