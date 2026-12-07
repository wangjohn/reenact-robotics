"use client";

import { useEffect, useState } from "react";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";

const stills = new Map<number, string>(); // one picture per scene, kept while the tab is open
let line = Promise.resolve(); // pictures are drawn one at a time: a browser allows only a few 3D views at once

/** A scene at rest as a picture, framed on the table. The 3D view draws it once; after that it is an image. */
export function ScenePicture({ sceneId }: { sceneId: number }) {
  const [turn, setTurn] = useState(false);
  const still = stills.get(sceneId);
  const { poses } = useSimulationPlayer(null, turn && !still ? sceneId : null);
  useEffect(() => {
    if (still) return;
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
  }, [still, sceneId]);

  if (still) {
    // eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser, not a file to optimize
    return <img src={still} alt="" className="size-full object-cover" />;
  }
  if (!turn) return null;
  return (
    <BenchView
      sceneId={sceneId}
      poses={poses}
      interactive={false}
      view="table"
      onStill={(url) => {
        stills.set(sceneId, url);
        setTurn(false); // draws this again as the image, and lets the next picture start
      }}
    />
  );
}
