"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { AgentLog } from "@/components/AgentLog";
import { BenchView } from "@/components/BenchView";
import { QuestionCard } from "@/components/QuestionCard";
import { Button, Card, Logo } from "@/components/ui";
import { bench, useSession } from "@/lib/session";

/** Screen 2, Claude works: a live view of the agent loop. */
export default function WorkingPage() {
  const router = useRouter();
  const { entries, question, keyframes, phase } = useSession();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }), [entries.length, question]);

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
          {phase === "working" ? "Claude is working" : phase === "ready" ? "Ready for you to review" : phase === "error" ? "Something went wrong" : "Nothing in progress"}
        </h1>
        {phase === "idle" && entries.length === 0 && (
          <p className="text-sm text-muted">
            Go to <Link className="underline" href="/">Show</Link> to teach a task.
          </p>
        )}
        <AgentLog entries={entries} />
        {question && <QuestionCard pending={question} />}
        {phase === "ready" && (
          <Button variant="primary" className="self-start" onClick={() => router.push("/review")}>
            Review the skill
          </Button>
        )}
        <div ref={end} />
      </section>

      <aside className="flex flex-col gap-4">
        <Card className="overflow-hidden">
          <p className="border-b border-line px-4 py-2.5 text-xs font-medium text-muted">Bench</p>
          <div className="h-52">
            <BenchView scene={bench} interactive={false} />
          </div>
        </Card>
        <Card>
          <p className="border-b border-line px-4 py-2.5 text-xs font-medium text-muted">Keyframes Claude used</p>
          {keyframes.length === 0 ? (
            <p className="p-4 text-sm text-muted">None yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 p-3">
              {keyframes.map((frame) => (
                <figure key={frame.t}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={frame.dataUrl} alt={`Frame at ${frame.t.toFixed(1)} seconds`} className="rounded-md border border-line" />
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
