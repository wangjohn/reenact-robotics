"use client";

import { FileText, Film, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { Button, Card, inputClass, Logo, StatusPill } from "@/components/ui";
import { api, getPasscode, setPasscode } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

/** Ready-made scenes, for trying it without a video. Each fills in the scene and a prompt. */
const EXAMPLES = [
  { scene: "Pen to tray", prompt: "Pick up the pen and put it in the tray." },
  { scene: "Sort blocks", prompt: "Sort the blocks by colour into the bins." },
  { scene: "Pack kit", prompt: "Pack every part into its place in the kit tray." },
  { scene: "Stack blocks", prompt: "Stack the four blocks into a tower on the mat." },
  { scene: "Jenga tower", prompt: "Build a Jenga tower on the base, three blocks to a layer, each layer across the one below." },
];

/** Screen 1, Show: gather what the teacher has. Nothing else happens here. */
export default function ShowPage() {
  const router = useRouter();
  const [video, setVideo] = useState<File | null>(null);
  const [protocol, setProtocol] = useState<File | null>(null);
  const [prompt, setPrompt] = useState("");
  const [sceneId, setSceneId] = useState<number | null>(null);
  const [passcode, setPass] = useState(getPasscode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skills = useLoad(api.skills, [passcode]);
  const scenes = useLoad(api.scenes, [passcode]);

  const onFiles = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      if (file.type.startsWith("video/")) setVideo(file);
      else if (file.type.startsWith("text/") || /\.(md|txt)$/i.test(file.name)) setProtocol(file);
    }
  };

  const teach = async () => {
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("prompt", prompt);
    if (sceneId) form.set("scene_id", String(sceneId));
    if (video) form.set("video", video);
    if (protocol) form.set("protocol", protocol);
    try {
      const session = await api.createSession(form);
      router.push(`/working?session=${session.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between">
        <Logo />
        <AccountMenu />
      </div>
      <div>
        <h1 className="text-2xl font-semibold">Show the robot what to do</h1>
        <p className="mt-1 text-sm text-muted">Give it a video of someone doing a task on a table and say what you want. Claude builds the scene, asks if something is unclear, and tests its work in simulation.</p>
      </div>

      <Card className="flex flex-col gap-4 p-5">
        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFiles(e.dataTransfer.files);
          }}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-control border border-dashed border-line bg-ground px-4 py-8 text-center text-sm text-muted hover:border-primary"
        >
          <Upload className="size-5" />
          Drop a video and, if you have one, the written protocol
          <input type="file" multiple accept="video/*,.txt,.md,text/*" className="sr-only" onChange={(e) => onFiles(e.target.files)} />
        </label>
        {(video || protocol) && (
          <ul className="flex flex-col gap-1 text-sm">
            {video && (
              <li className="flex items-center gap-2">
                <Film className="size-4 text-primary" /> {video.name}
              </li>
            )}
            {protocol && (
              <li className="flex items-center gap-2">
                <FileText className="size-4 text-primary" /> {protocol.name}
              </li>
            )}
          </ul>
        )}

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Scene
          <select className={`${inputClass} h-11`} value={sceneId ?? ""} onChange={(e) => setSceneId(Number(e.target.value) || null)}>
            <option value="">Build it from my video</option>
            {(scenes.data ?? []).map((scene) => (
              <option key={scene.id} value={scene.id}>
                {scene.name} · {scene.spec.things.length} things
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          What should it do?
          <textarea className={`${inputClass} min-h-24 py-2.5`} placeholder="Pick up the pen and put it in the tray." value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>

        <div className="flex items-center gap-3">
          <input
            type="password"
            className={`${inputClass} h-11 max-w-40`}
            placeholder="Passcode"
            aria-label="Passcode"
            value={passcode}
            onChange={(e) => {
              setPasscode(e.target.value);
              setPass(e.target.value);
            }}
          />
          <Button variant="primary" className="ml-auto" disabled={busy || (!prompt.trim() && !video)} onClick={() => void teach()}>
            {busy ? "Starting…" : "Teach"}
          </Button>
        </div>
        {error && <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{error}</p>}
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">No video? Try one of these</h2>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <Button
              key={example.scene}
              onClick={() => {
                setPrompt(example.prompt);
                setSceneId(scenes.data?.find((scene) => scene.name === example.scene)?.id ?? null);
              }}
            >
              {example.scene}
            </Button>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted">Skills</h2>
        {skills.error ? (
          <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{skills.error}</p>
        ) : !skills.data ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : (
          <Card className="divide-y divide-line">
            {skills.data.map((skill) => (
              <button key={skill.id} onClick={() => router.push(`/review?skill=${skill.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ground">
                <span className="flex-1">
                  <span className="block text-sm font-medium">
                    {skill.name} <span className="font-normal text-muted">v{skill.version}</span>
                  </span>
                  <span className="block text-xs text-muted">{skill.description}</span>
                </span>
                <StatusPill tone={skill.approved ? "approved" : "pending"}>{skill.approved ? "Approved" : "Not approved"}</StatusPill>
              </button>
            ))}
          </Card>
        )}
      </section>
    </main>
  );
}
