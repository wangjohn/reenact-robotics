"use client";

import { useEffect, useRef, useState } from "react";
import type { Stage } from "./BenchScene";
import { BenchView } from "./BenchView";

const FILES = "/welcome"; // written by backend/scripts/bake_welcome.py
const FPS = 30 * 2; // the run was recorded at 30 frames a second; shown at twice that, like every run in the app
const REST = 2500; // how long the finished tower stands before the run starts over, in milliseconds
const DIP = 500; // the view fades out and back in around the restart, so nothing jumps

// The camera looks from the front right. Beside the words on a wide screen; below them, from further back, on a tall one.
const from = (distance: number): [number, number, number] => [0.47 * distance, 0.14 + 0.305 * distance, -0.3 - 0.827 * distance];
const view = (distance: number, shift: [number, number]): Stage => ({ files: FILES, camera: from(distance), distance, azimuth: Math.atan2(0.47, -0.827), shift });
const WIDE = view(4.3, [0.2, -0.07]);
const TALL = view(7.4, [0, 0.12]);

/** The homepage's robot: one saved run of a skill, played on a loop. Drag to look around the table. */
export function WelcomeScene() {
  const poses = useRef<Float32Array | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);

  useEffect(() => {
    const tall = window.matchMedia("(max-aspect-ratio: 1/1)");
    const pick = () => setStage(tall.matches ? TALL : WIDE);
    pick();
    tall.addEventListener("change", pick);
    return () => tall.removeEventListener("change", pick);
  }, []);

  useEffect(() => {
    let stopped = false;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    Promise.all([fetch(`${FILES}/geometry.json`).then((r) => r.json()), fetch(`${FILES}/run.bin`).then((r) => r.arrayBuffer())]).then(([scene, buffer]) => {
      const frames = new Float32Array(buffer);
      const stride = scene.n_bodies * 7;
      const count = frames.length / stride;
      const show = (index: number) => (poses.current = frames.subarray(index * stride, (index + 1) * stride));
      if (still) return show(count - 1); // the finished tower, for a visitor who asked for less motion
      let started = performance.now();
      const tick = (now: number) => {
        if (stopped) return;
        const index = Math.floor(((now - started) / 1000) * FPS);
        show(Math.min(Math.max(index, 0), count - 1));
        const over = now - started - (count / FPS) * 1000 - REST; // time since the rest ended
        if (box.current) box.current.style.opacity = over > 0 ? "0" : "1";
        if (over > DIP) started = now + 100;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, () => {}); // without the files there is simply no robot; the words stand on their own
    return () => void (stopped = true);
  }, []);

  return (
    <div ref={box} className="absolute inset-0 cursor-grab touch-none transition-opacity duration-500 active:cursor-grabbing">
      {stage && <BenchView key={stage.distance} sceneId={0} poses={poses} stage={stage} />}
    </div>
  );
}
