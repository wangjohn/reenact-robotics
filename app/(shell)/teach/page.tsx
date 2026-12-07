"use client";

import { ArrowUp, FileText, Film, Play, Plus, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Note, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

const isSteps = (file: File) => file.type.startsWith("text/") || /\.(md|txt)$/i.test(file.name);

/** Screen 1, Show: one composer. A video, what to do, and two small choices. Nothing else happens here. */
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

  // The clip the teacher added plays where they dropped it.
  const videoUrl = useMemo(() => (video ? URL.createObjectURL(video) : null), [video]);
  useEffect(() => () => void (videoUrl && URL.revokeObjectURL(videoUrl)), [videoUrl]);
  const clip = videoUrl ? { src: videoUrl, name: video!.name } : chosen ? { src: api.exampleVideo(chosen.name), name: chosen.title } : null;

  const onFiles = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      if (file.type.startsWith("video/")) {
        setVideo(file);
        setExample(null);
      } else if (isSteps(file)) setProtocol(file);
    }
  };

  const ready = !busy && !paused && (!!prompt.trim() || !!clip);
  const teach = async () => {
    if (!ready) return;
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
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
      <div>
        <h1 className="text-2xl font-semibold">Teach a skill</h1>
        <p className="mt-1 text-sm text-muted">Show Reenact a task on a table and say what you want.</p>
      </div>

      {paused && <p className="rounded-control bg-second-soft px-3 py-2 text-sm text-second-ink">{paused}</p>}
      <Card
        className="flex flex-col gap-3 p-3 sm:gap-4 sm:p-5"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onFiles(e.dataTransfer.files);
        }}
      >
        {clip ? (
          <figure className="relative aspect-video overflow-hidden rounded-control bg-code sm:aspect-auto sm:h-72">
            <video key={clip.src} src={clip.src} muted autoPlay loop playsInline controls className="size-full object-contain" />
            <figcaption className="absolute top-3 left-3 flex max-w-[calc(100%-4.5rem)] items-center gap-2 rounded-lg bg-code/75 px-2.5 py-1.5 text-xs font-medium text-white">
              <Film className="size-3.5 shrink-0" />
              <span className="truncate">{clip.name}</span>
            </figcaption>
            <button
              type="button"
              aria-label="Remove the video"
              onClick={() => (video ? setVideo(null) : setExample(null))}
              className="absolute top-3 right-3 flex size-9 items-center justify-center rounded-control bg-code/75 text-white hover:bg-code"
            >
              <X className="size-4" />
            </button>
          </figure>
        ) : (
          <label className="flex h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-control border-[1.5px] border-dashed border-muted/30 bg-ground text-center hover:border-primary sm:h-72">
            <span className="flex size-14 items-center justify-center rounded-full border border-line bg-white text-primary">
              <Upload className="size-6" />
            </span>
            <span className="text-base font-medium">
              <span className="sm:hidden">Add a video of the task</span>
              <span className="max-sm:hidden">Drop a video of the task</span>
            </span>
            <span className="text-sm text-muted max-sm:hidden">
              or <span className="font-medium text-primary-ink underline">choose a file</span>
            </span>
            <input type="file" multiple accept="video/*,.txt,.md,text/*" className="sr-only" onChange={(e) => onFiles(e.target.files)} />
          </label>
        )}

        <div className="flex items-end gap-2 rounded-control border border-line py-1.5 pr-1.5 pl-3.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
          <textarea
            aria-label="What should it do?"
            rows={1}
            placeholder="What should it do?"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void teach();
              }
            }}
            className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base placeholder:text-muted/70 focus:outline-none sm:text-sm"
          />
          <Button variant="primary" size="icon" aria-label="Teach" disabled={!ready} onClick={() => void teach()}>
            <ArrowUp className="size-5" />
          </Button>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {protocol ? (
            <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control bg-ground pr-1 pl-3 text-sm font-medium">
              <FileText className="size-4 text-primary" />
              <span className="max-w-24 truncate sm:max-w-40">{protocol.name}</span>
              <button type="button" aria-label="Remove the steps" onClick={() => setProtocol(null)} className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-white hover:text-ink">
                <X className="size-3.5" />
              </button>
            </span>
          ) : (
            <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2 text-sm font-medium text-muted hover:bg-ground sm:px-3 hover:text-ink">
              <Plus className="size-4" />
              <span className="sm:hidden">Steps</span>
              <span className="max-sm:hidden">Add written steps</span>
              <input type="file" accept=".txt,.md,text/*" className="sr-only" onChange={(e) => onFiles(e.target.files)} />
            </label>
          )}
          <Select
            small
            aria-label="Scene"
            className="min-w-0 border-transparent max-sm:flex-1 px-2 font-medium sm:px-3 text-muted hover:bg-ground hover:text-ink"
            value={sceneId ?? ""}
            onChange={(e) => setSceneId(Number(e.target.value) || null)}
          >
            <option value="">Scene: From video</option>
            {(scenes.data ?? []).map((scene) => (
              <option key={scene.id} value={scene.id}>
                Scene: {scene.name}
              </option>
            ))}
          </Select>
          <span className="ml-auto text-xs text-muted max-sm:hidden">
            {busy ? "Starting…" : ready ? "Reenact asks if anything is unclear." : "Add a video or say what to do to start."}
          </span>
        </div>
        {error && <Note>{error}</Note>}
      </Card>

      {!!examples?.videos.length && (
        <section className="flex flex-col gap-3" aria-labelledby="examples">
          <div className="flex items-center justify-between gap-2">
            <h2 id="examples" className="text-sm font-semibold">
              Examples
            </h2>
            {recording && (
              <Link href={`/working?session=${recording.session_id}&play=1`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-ink hover:underline">
                <Play className="size-3.5" />
                <span className="sm:hidden">Watch one</span>
                <span className="max-sm:hidden">Watch one being taught</span>
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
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
                className={`overflow-hidden rounded-xl border bg-white text-left transition hover:border-primary ${v.name === example ? "border-primary ring-2 ring-primary/25" : "border-line"}`}
              >
                <video src={`${api.exampleVideo(v.name)}#t=1`} muted playsInline preload="metadata" className="pointer-events-none aspect-video w-full bg-ground object-cover" />
                <span className="block px-3 py-2.5 text-sm font-medium">{v.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
