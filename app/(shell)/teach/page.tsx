"use client";

import { FileText, Film, Play, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Note, Select, inputClass } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

/** Screen 1, Show: gather what the teacher has. Nothing else happens here. */
export default function ShowPage() {
  const router = useRouter();
  const [video, setVideo] = useState<File | null>(null);
  const [example, setExample] = useState<string | null>(null); // one of the app's own videos, instead of an upload
  const [protocol, setProtocol] = useState<File | null>(null);
  const [prompt, setPrompt] = useState("");
  const [sceneId, setSceneId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scenes = useLoad(api.scenes, []);
  const examples = useLoad(api.examples, []).data;
  const recording = examples?.recordings[0];
  const chosen = examples?.videos.find((v) => v.name === example);
  const paused = useLoad(api.spend, []).data?.paused; // said before a video is uploaded, not after

  const onFiles = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      if (file.type.startsWith("video/")) {
        setVideo(file);
        setExample(null);
      }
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
    if (example) form.set("example_video", example);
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
      <div>
        <h1 className="text-2xl font-semibold">Teach a skill</h1>
        <p className="mt-1 text-sm text-muted">Give the robot a video of a task on a table and say what you want. Reenact builds the scene, asks about anything unclear, and tests the skill in simulation.</p>
      </div>

      {paused && <p className="rounded-control bg-second-soft px-3 py-2 text-sm text-second-ink">{paused}</p>}
      <Card className="flex flex-col gap-4 p-5">
        {chosen ? (
          <figure className="flex flex-col gap-2" data-testid="example-video">
            <video src={api.exampleVideo(chosen.name)} muted autoPlay loop playsInline controls className="aspect-video w-full rounded-control bg-code" />
            <figcaption className="flex items-center gap-2 text-sm">
              <Film className="size-4 text-primary" /> {chosen.title}
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setExample(null)}>
                <X className="size-4" /> Remove
              </Button>
            </figcaption>
          </figure>
        ) : (
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              onFiles(e.dataTransfer.files);
            }}
            className="flex cursor-pointer flex-col items-center gap-2 rounded-control border border-dashed border-line bg-ground px-4 py-8 text-center text-sm text-muted hover:border-primary"
          >
            <Upload className="size-5" />
            Drop a video here. You can add written steps too.
            <input type="file" multiple accept="video/*,.txt,.md,text/*" className="sr-only" onChange={(e) => onFiles(e.target.files)} />
          </label>
        )}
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
          What should it do?
          <textarea className={`${inputClass} min-h-24 py-2.5`} placeholder="Pick up the pen and put it in the tray." value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Scene
          <Select className="w-full" value={sceneId ?? ""} onChange={(e) => setSceneId(Number(e.target.value) || null)}>
            <option value="">Build it from my video</option>
            {(scenes.data ?? []).map((scene) => (
              <option key={scene.id} value={scene.id}>
                {scene.name}
              </option>
            ))}
          </Select>
        </label>

        <div className="flex items-center gap-3">
          <Button variant="primary" className="ml-auto" disabled={busy || !!paused || (!prompt.trim() && !video && !example)} onClick={() => void teach()}>
            {busy ? "Starting…" : "Teach"}
          </Button>
        </div>
        {error && <Note>{error}</Note>}
      </Card>

      {!!examples?.videos.length && (
        <section className="flex flex-col gap-3" aria-labelledby="examples">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="examples" className="text-sm font-semibold text-muted">
              No video yet? Try one of ours
            </h2>
            {recording && (
              <Link href={`/working?session=${recording.session_id}&play=1`} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                <Play className="size-3.5" /> Watch one being taught, 1 min
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {examples.videos.map((v) => (
              <button
                key={v.name}
                type="button"
                aria-pressed={v.name === example}
                onClick={() => {
                  setExample(v.name);
                  setVideo(null);
                  setPrompt(v.prompt);
                  setSceneId(null); // Reenact builds the scene from the video
                }}
                className={`overflow-hidden rounded-control border bg-white text-left transition hover:border-primary ${v.name === example ? "border-primary ring-2 ring-primary/25" : "border-line"}`}
              >
                <video src={`${api.exampleVideo(v.name)}#t=1`} muted playsInline preload="metadata" className="pointer-events-none aspect-video w-full bg-ground object-cover" />
                <span className="block px-3 py-2 text-sm font-medium">{v.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
