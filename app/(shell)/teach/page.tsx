"use client";

import { ArrowUp, FileText, Film, Image as Picture, LoaderCircle, Paperclip, Play, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useMemo, useState } from "react";
import { Button, Card, Note } from "@/components/ui";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/hooks";

const ATTACH = "image/jpeg,image/png,image/webp,image/gif,.txt,.md,text/*";
const isPicture = (file: File) => /^image\/(jpeg|png|webp|gif)$/.test(file.type);
const isNotes = (file: File) => file.type.startsWith("text/") || /\.(md|txt)$/i.test(file.name);

/** Screen 1, Show: one composer. A video, what to do, and anything attached to go with it. Nothing else happens here. */
export default function ShowPage() {
  // Each thing taught gets a new, empty composer, so coming back to this page never shows the one already sent.
  const [sent, setSent] = useState(0);
  return <Composer key={sent} onSent={() => setSent((n) => n + 1)} />;
}

function Composer({ onSent }: { onSent: () => void }) {
  const router = useRouter();
  const [video, setVideo] = useState<File | null>(null);
  const [example, setExample] = useState<string | null>(null); // one of the app's own videos, instead of an upload
  const [attached, setAttached] = useState<File[]>([]); // pictures and written notes, sent to Reenact with the prompt
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      } else if (isPicture(file) || isNotes(file)) setAttached((files) => [...files, file]);
      else setError(`Reenact can't read ${file.name}. Attach a JPEG, PNG, WebP, or GIF picture, or a text file.`);
    }
  };

  const ready = !busy && !paused && (!!prompt.trim() || !!clip);
  const teach = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.set("prompt", prompt);
    if (video) form.set("video", video);
    if (example) form.set("example_video", example);
    for (const file of attached) form.append("attachments", file);
    try {
      const session = await api.createSession(form);
      // In one transition, so the composer empties as the page changes and not a moment before.
      startTransition(() => {
        router.push(`/sessions/${session.id}`);
        onSent();
      });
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
              className="absolute top-3 right-3 flex size-8 items-center justify-center rounded-control bg-code/75 text-white hover:bg-code"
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
            <input type="file" multiple accept={`video/*,${ATTACH}`} className="sr-only" onChange={(e) => onFiles(e.target.files)} />
          </label>
        )}

        {/* One box, like a chat composer: the instruction on top, what is attached and the send arrow under it. */}
        <div className="flex flex-col rounded-card border border-line focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
          <textarea
            aria-label="What should it do?"
            rows={2}
            placeholder="What should the robot do?"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void teach();
              }
            }}
            className="field-sizing-content max-h-60 min-h-[calc(2lh+1rem)] resize-none bg-transparent px-4 pt-3.5 pb-0.5 text-base placeholder:text-muted/70 focus:outline-none sm:text-sm"
          />
          <div className="flex items-center gap-1 p-1.5 sm:p-2">
            <label title="Attach a photo or notes" className="relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-2.5 pointer-coarse:after:absolute pointer-coarse:after:-inset-1 text-sm font-medium text-muted hover:bg-ground hover:text-ink">
              <Paperclip className="size-4" />
              <span className={attached.length ? "sr-only" : "max-sm:sr-only"}>Attach a photo or notes</span>
              <input type="file" multiple accept={ATTACH} className="sr-only" onChange={(e) => (onFiles(e.target.files), (e.target.value = ""))} />
            </label>
            <div className="flex min-w-0 gap-1 overflow-x-auto">
              {attached.map((file, i) => (
                <span key={i} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control bg-ground pr-1 pl-3 text-sm font-medium">
                  {isPicture(file) ? <Picture className="size-4 text-primary" /> : <FileText className="size-4 text-primary" />}
                  <span className="max-w-24 truncate sm:max-w-40">{file.name}</span>
                  <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setAttached((files) => files.filter((_, j) => j !== i))} className="relative flex size-7 items-center justify-center rounded-md text-muted hover:bg-white hover:text-ink pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5">
                    <X className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
            <Button variant="primary" size="icon-sm" className="ml-auto" aria-label="Teach" disabled={!ready} onClick={() => void teach()}>
              {busy ? <LoaderCircle className="size-5 animate-spin" /> : <ArrowUp className="size-5" />}
            </Button>
          </div>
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
              <Link href={`/sessions/${recording.session_id}?play=1`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-ink hover:underline">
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
