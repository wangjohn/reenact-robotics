/**
 * Keyframes from a video, in the browser. Claude receives sampled frames, not
 * video. Frames are chosen where the picture changes most; uniform sampling is
 * known to do badly on this task.
 */
export type Frame = { t: number; dataUrl: string };

async function loadVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("The video could not be read"));
  });
  return video;
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    video.onseeked = () => resolve();
    video.currentTime = Math.min(Math.max(t, 0), Math.max(video.duration - 0.05, 0));
  });
}

function draw(video: HTMLVideoElement, width: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * video.videoHeight) / video.videoWidth) || width;
  canvas.getContext("2d", { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length / 4);
}

export async function videoDuration(url: string): Promise<number> {
  return (await loadVideo(url)).duration;
}

export async function frameAt(url: string, t: number, width = 1024): Promise<Frame> {
  const video = await loadVideo(url);
  await seek(video, t);
  return { t: video.currentTime, dataUrl: draw(video, width).toDataURL("image/jpeg", 0.85) };
}

/** The first frame, the last frame, and the moments of greatest change between them. */
export async function sampleKeyframes(url: string, maxFrames = 10): Promise<Frame[]> {
  const video = await loadVideo(url);
  const candidates = Math.min(60, Math.max(maxFrames * 4, Math.ceil(video.duration * 2)));
  const times = Array.from({ length: candidates }, (_, i) => (i / (candidates - 1)) * video.duration);

  const changes: { t: number; change: number }[] = [];
  let previous: Uint8ClampedArray | null = null;
  for (const t of times) {
    await seek(video, t);
    const small = draw(video, 64);
    const pixels = small.getContext("2d")!.getImageData(0, 0, small.width, small.height).data;
    changes.push({ t, change: previous ? difference(pixels, previous) : Infinity });
    previous = pixels;
  }
  changes[changes.length - 1].change = Infinity; // always keep the end state

  const minGap = video.duration / (maxFrames * 2);
  const chosen: number[] = [];
  for (const { t } of [...changes].sort((a, b) => b.change - a.change)) {
    if (chosen.length >= maxFrames) break;
    if (chosen.every((c) => Math.abs(c - t) >= minGap)) chosen.push(t);
  }

  const frames: Frame[] = [];
  for (const t of chosen.sort((a, b) => a - b)) {
    await seek(video, t);
    frames.push({ t: video.currentTime, dataUrl: draw(video, 768).toDataURL("image/jpeg", 0.8) });
  }
  return frames;
}
