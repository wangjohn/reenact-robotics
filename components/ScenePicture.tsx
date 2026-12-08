"use client";

import { useEffect, useRef, useState } from "react";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";

const stills = new Map<number, string>(); // one picture per scene, kept while the tab is open
let line = Promise.resolve(); // pictures are drawn one at a time: a browser allows only a few 3D views at once

// Pictures are also kept between visits. Each build of the app has its own store, so a deploy draws them again with its look.
const STORE = `scene-pictures-${process.env.NEXT_PUBLIC_BUILD ?? "dev"}`;
const address = (sceneId: number) => `/scene-pictures/${sceneId}`; // a key in the store, never fetched
const store = () => (typeof caches === "undefined" ? null : caches.open(STORE).catch(() => null)); // none on plain http

/** A picture of this scene from an earlier visit, if there is one. */
async function kept(sceneId: number): Promise<string | null> {
  const cache = await store();
  const found = await cache?.match(address(sceneId)).catch(() => undefined);
  if (!found) return null;
  return URL.createObjectURL(await found.blob());
}

/** Keeps a new picture for later visits, and throws away the stores of older builds. */
function keep(sceneId: number, url: string) {
  void (async () => {
    const cache = await store();
    if (!cache) return;
    await cache.put(address(sceneId), await fetch(url)); // the picture is a data: URL, so this fetch stays in the browser
    for (const name of await caches.keys()) if (name.startsWith("scene-pictures-") && name !== STORE) await caches.delete(name);
  })().catch(() => {});
}

/** True once the element is on screen or about to be: off-screen cards wait their turn behind the ones you can see. */
function useNear(ref: React.RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    const watch = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: "200px" });
    watch.observe(element);
    return () => watch.disconnect();
  }, [ref, near]);
  return near;
}

/** A scene at rest as a picture, framed on the table. The 3D view draws it once; after that it is an image. */
export function ScenePicture({ sceneId }: { sceneId: number }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  const [looked, setLooked] = useState(stills.has(sceneId)); // whether the store was checked for an earlier picture
  const [turn, setTurn] = useState(false);
  const still = stills.get(sceneId);
  const { poses } = useSimulationPlayer(null, turn && !still ? sceneId : null);

  useEffect(() => {
    if (looked) return;
    let canceled = false;
    kept(sceneId).then(
      (url) => {
        if (url && stills.has(sceneId)) URL.revokeObjectURL(url); // another card for this scene got there first
        else if (url) stills.set(sceneId, url);
        if (!canceled) setLooked(true);
      },
      () => !canceled && setLooked(true),
    );
    return () => void (canceled = true);
  }, [looked, sceneId]);

  useEffect(() => {
    if (still || !looked || !near) return;
    let done = () => {};
    let left = false;
    line = line.then(() => {
      if (left) return;
      setTurn(true);
      return new Promise<void>((resolve) => {
        done = resolve;
        setTimeout(resolve, 8000); // a scene that fails to draw must not hold up the rest
      });
    });
    return () => {
      left = true;
      done();
    };
  }, [still, looked, near, sceneId]);

  return (
    <div ref={box} className="size-full bg-studio">
      {still ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser, not a file to optimize
        <img src={still} alt="" className="size-full animate-fade object-cover" />
      ) : (
        turn && (
          <BenchView
            sceneId={sceneId}
            poses={poses}
            interactive={false}
            view="table"
            onStill={(url) => {
              stills.set(sceneId, url);
              keep(sceneId, url);
              setTurn(false); // draws this again as the image, and lets the next picture start
            }}
          />
        )
      )}
    </div>
  );
}
