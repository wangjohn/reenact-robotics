"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { Stage } from "./BenchScene";
import { TALL, WIDE, type View } from "./welcomeViews";

// No loading words: until the live view has drawn, the page's sketch and still (app/welcome/page.tsx) stand in for it.
const BenchScene = dynamic(() => import("./BenchScene"), { ssr: false });

const FILES = "/welcome"; // written by backend/scripts/bake_welcome.py
const FPS = 30 * 2; // the run was recorded at 30 frames a second; shown at twice that, like every run in the app
const REST = 2500; // how long the finished tower stands before the run starts over, in milliseconds
const DIP = 500; // the view fades out and back in around the restart, so nothing jumps
const SWAP = 500; // how long the live view takes to fade in over the still, in milliseconds (the class on the box below)

// The camera looks from the front right, at the distance its view asks for.
const from = (distance: number): [number, number, number] => [0.47 * distance, 0.14 + 0.305 * distance, -0.3 - 0.827 * distance];
const stage = ({ distance, shift }: View): Stage => ({ files: FILES, camera: from(distance), distance, azimuth: Math.atan2(0.47, -0.827), shift });

/** The homepage's robot: one saved run of a skill, played on a loop. Drag to look around the table. */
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
  useEffect(() => {
    if (!ready || !frames) return;
    document.documentElement.dataset.scene = "live";
    const { all, stride } = frames;
    const count = all.length / stride;
    const show = (index: number) => (poses.current = all.subarray(index * stride, (index + 1) * stride));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return void show(count - 1); // the finished tower, for a visitor who asked for less motion
    let stopped = false;
    let started = performance.now() + SWAP;
    const tick = (now: number) => {
      if (stopped) return;
      const index = Math.floor(((now - started) / 1000) * FPS);
      show(Math.min(Math.max(index, 0), count - 1));
      const over = now - started - (count / FPS) * 1000 - REST; // time since the rest ended
      if (box.current) box.current.style.opacity = over > 0 ? "0" : "1"; // the still underneath shows through, already at the first frame
      if (over > DIP) started = now + 100;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => void (stopped = true);
  }, [ready, frames]);

  return (
    <div ref={box} className="absolute inset-0 cursor-grab touch-none transition-opacity duration-500 active:cursor-grabbing" style={{ opacity: ready ? 1 : 0 }}>
      {view && frames && <BenchScene key={view.distance} sceneId={0} poses={poses} stage={stage(view)} onReady={() => setReady(true)} />}
    </div>
  );
}
