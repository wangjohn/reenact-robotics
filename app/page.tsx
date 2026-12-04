"use client";

import { FileText, Film, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { runAgentLoop } from "@/agent/loop";
import { Button, Card, inputClass, Logo, StatusPill } from "@/components/ui";
import { session, useSession, useSkills } from "@/lib/session";
import { referenceSkill } from "@/runtime/reference-skill";
import type { Skill } from "@/runtime/skill";

const EXAMPLES = [
  {
    title: "Sort samples by their reading",
    prompt:
      "Take each tube from the input rack, seat it in the reader, press start, and sort it by the reading.",
  },
  {
    title: "Read every tube, keep them all",
    prompt: "Run every tube in the input rack through the reader and put them all in the keep rack.",
  },
];

/** Screen 1, Show: gather what the teacher has. Nothing else happens here. */
export default function ShowPage() {
  const router = useRouter();
  const { videoName, protocol, prompt, passcode } = useSession();
  const skills = useSkills();

  const onFiles = async (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      if (file.type.startsWith("video/")) {
        session.set({ videoUrl: URL.createObjectURL(file), videoName: file.name });
      } else if (file.type.startsWith("text/") || /\.(md|txt)$/i.test(file.name)) {
        session.set({ protocol: await file.text() });
      }
    }
  };

  const teach = () => {
    session.set({ entries: [], keyframes: [], skill: null, lastRender: null });
    void runAgentLoop();
    router.push("/working");
  };

  const open = (skill: Skill) => {
    session.set({ skill, entries: [] });
    router.push("/review");
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <Logo />
      <div>
        <h1 className="text-2xl font-semibold">Show the robot what to do</h1>
        <p className="mt-1 text-sm text-muted">
          Give it a video of the task and say what you want. It will ask if something is unclear.
        </p>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void onFiles(e.dataTransfer.files);
          }}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-control border border-dashed border-line bg-ground px-4 py-8 text-center text-sm text-muted hover:border-primary"
        >
          <Upload className="size-5" />
          Drop a video and, if you have one, the written protocol
          <input type="file" multiple accept="video/*,.txt,.md,text/*" className="sr-only" onChange={(e) => void onFiles(e.target.files)} />
        </label>
        {(videoName || protocol) && (
          <ul className="flex flex-col gap-1 text-sm">
            {videoName && (
              <li className="flex items-center gap-2">
                <Film className="size-4 text-primary" /> {videoName}
              </li>
            )}
            {protocol && (
              <li className="flex items-center gap-2">
                <FileText className="size-4 text-primary" /> Written protocol ({protocol.length.toLocaleString()} characters)
              </li>
            )}
          </ul>
        )}

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Bench
          <select className={`${inputClass} h-11`} defaultValue="sample-bench">
            <option value="sample-bench">Sample bench · simulated arm, reader, three racks</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          What should it do?
          <textarea
            className={`${inputClass} min-h-24 py-2.5`}
            placeholder="Sort the tubes by their reading."
            value={prompt}
            onChange={(e) => session.set({ prompt: e.target.value })}
          />
        </label>

        <div className="flex items-center gap-3">
          <input
            type="password"
            className={`${inputClass} h-11 max-w-40`}
            placeholder="Passcode"
            aria-label="Passcode"
            value={passcode}
            onChange={(e) => session.set({ passcode: e.target.value })}
          />
          <Button variant="primary" className="ml-auto" disabled={!prompt.trim() && !videoName} onClick={teach}>
            Teach
          </Button>
        </div>
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">No video? Try one of these</h2>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <Button key={example.title} onClick={() => session.set({ prompt: example.prompt })}>
              {example.title}
            </Button>
          ))}
          <Button onClick={() => open(referenceSkill())}>Open the hand-written skill</Button>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">Skills taught on this bench</h2>
        {skills.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <Card className="divide-y divide-line">
            {skills.map((skill) => (
              <button key={skill.name} onClick={() => open(skill)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ground">
                <span className="flex-1">
                  <span className="block text-sm font-medium">{skill.name}</span>
                  <span className="block text-xs text-muted">{skill.description}</span>
                </span>
                <StatusPill tone={skill.approved ? "approved" : "pending"}>{skill.approved ? "Approved" : "Not approved"}</StatusPill>
              </button>
            ))}
          </Card>
        )}
      </section>

      <p className="text-xs text-muted">
        This is a simulation. See the <Link className="underline" href="https://github.com/wangjohn/reenact-robotics#what-is-simulated">README</Link> for what is faked.
      </p>
    </main>
  );
}
