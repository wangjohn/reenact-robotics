"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { Stage } from "./BenchScene";
import clip from "@/app/welcome/clip.json"; // written by backend/scripts/bake_welcome_clip.py
import { frameAt } from "@/lib/welcomeClip";
import { TALL, WIDE, type View } from "./welcomeViews";

// No loading words: until the live view has drawn, the page's sketch and still (app/welcome/page.tsx) stand in for it.
const BenchScene = dynamic(() => import("./BenchScene"), { ssr: false });

const FILES = "/welcome"; // written by backend/scripts/bake_welcome.py
const FPS = 30 * 2; // without the clip: the run was recorded at 30 frames a second; shown at twice that, like every run in the app
const REST = 2500; // how long the finished tower stands before the run starts over, in milliseconds
const DIP = 500; // the view fades out and back in around the restart, so nothing jumps
const SWAP = 500; // how long the live view takes to fade in over the still, in milliseconds (the class on the box below)

// The camera looks from the front right, at the distance its view asks for.
const from = (distance: number): [number, number, number] => [0.47 * distance, 0.14 + 0.305 * distance, -0.3 - 0.827 * distance];
const stage = ({ distance, shift }: View): Stage => ({ files: FILES, camera: from(distance), distance, shift });

/** The homepage's robot: one saved run of a skill, played on a loop in step with the clip it was taught from. Drag to look around the table. */
export function WelcomeScene() {
  const poses = useRef<Float32Array | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [frames, setFrames] = useState<{ all: Float32Array; stride: number } | null>(null);
  const [ready, setReady] = useState(false); // the live view has drawn its first frames, which match the still

  useEffect(() => {
    const tall = window.matchMedia("(orientation: portrait)"); // the same test the page's still uses
    const pick = () => {
      setView(tall.matches ? TALL : WIDE);
      setReady(false); // a new view is drawn from scratch; the still shows until it has
    };
    pick();
    tall.addEventListener("change", pick);
    return () => tall.removeEventListener("change", pick);
  }, []);

  useEffect(() => {
    Promise.all([fetch(`${FILES}/geometry.json`).then((r) => r.json()), fetch(`${FILES}/run.bin`).then((r) => r.arrayBuffer())]).then(([scene, buffer]) => {
      const all = new Float32Array(buffer);
      const stride = scene.n_bodies * 7;
      poses.current = all.subarray(0, stride); // the first frame, which is what the still shows
      setFrames({ all, stride });
    }, () => {}); // without the files there is simply no robot; the still and the words stand on their own
  }, []);

  // The run starts once the live view has faded in over the still, so the arm starts moving where the picture left it.
  // The phone clip beside the words (the <video data-clip> in app/welcome/page.tsx, on landscape screens) is the clock: the arm shows the frame that goes with the
  // clip's moment, so the two keep together even when the clip stalls to load. Without a clip that plays, a timer is.
  useEffect(() => {
    if (!ready || !frames) return;
    document.documentElement.dataset.scene = "live";
    const { all, stride } = frames;
    const count = all.length / stride;
    const show = (index: number) => (poses.current = all.subarray(index * stride, (index + 1) * stride));
    const shown = document.querySelector<HTMLVideoElement>("video[data-clip]");
    const video = shown?.offsetParent ? shown : null; // a hidden clip (a short landscape screen) may be paused by the browser, so the timer runs the arm
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (video) video.currentTime = clip.marks.at(-1)![0]; // the clip's last moment beside the finished tower
      return void show(count - 1); // for a visitor who asked for less motion
    }
    let stopped = false;
    let clock: "wait" | "clip" | "timer" = video ? "wait" : "timer";
    let started = performance.now() + SWAP;
    let ended = 0; // when the clip or the run reached its end; the finished tower rests from then
    const play = () => {
      video!.currentTime = 0;
      video!.playbackRate = clip.rate; // slowed: the person in the clip works faster than the robot
      video!.play().then(
        () => void (clock = "clip"),
        () => void ((clock = "timer"), (started = performance.now())), // a phone saving power may refuse to play it
      );
    };
    const wait = video && setTimeout(play, SWAP);
    const toggle = () => void (video!.paused ? video!.play().catch(() => {}) : video!.pause()); // a click on the clip pauses both it and the arm
    video?.addEventListener("click", toggle);
    const tick = (now: number) => {
      if (stopped) return;
      const seconds = (now - started) / 1000;
      const index = clock === "clip" ? frameAt(clip.marks, video!.currentTime) : clock === "timer" ? Math.floor(seconds * FPS) : 0;
      show(Math.min(Math.max(index, 0), count - 1));
      if (!ended && (clock === "clip" ? video!.ended : clock === "timer" && index >= count)) ended = now;
      const over = ended ? now - ended - REST : 0; // time since the rest ended
      if (box.current) box.current.style.opacity = over > 0 ? "0" : "1"; // the still underneath shows through, already at the first frame
      if (over > DIP) {
        ended = 0;
        started = now + 100;
        if (clock === "clip") play();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => {
      stopped = true;
      clearTimeout(wait || undefined);
      video?.pause();
      video?.removeEventListener("click", toggle);
    };
  }, [ready, frames]);

  return (
    <div ref={box} className="absolute inset-0 cursor-grab touch-none transition-opacity duration-500 active:cursor-grabbing" style={{ opacity: ready ? 1 : 0 }}>
      {view && frames && <BenchScene key={view.distance} sceneId={0} poses={poses} stage={stage(view)} onReady={() => setReady(true)} />}
    </div>
  );
}
