"use client";

import { useState } from "react";
import { useSimulationPlayer } from "@/lib/player";
import { BenchView } from "./BenchView";

const stills = new Map<number, string>(); // one picture per scene, kept while the tab is open

/** A scene at rest as a picture. The 3D view draws it once; after that it is an image. */
export function ScenePicture({ sceneId }: { sceneId: number }) {
  const [, redraw] = useState(0);
  const still = stills.get(sceneId);
  const { poses } = useSimulationPlayer(null, still ? null : sceneId);
  if (still) {
    // eslint-disable-next-line @next/next/no-img-element -- a picture made in this browser, not a file to optimise
    return <img src={still} alt="" className="size-full object-cover" />;
  }
  return (
    <BenchView
      sceneId={sceneId}
      poses={poses}
      interactive={false}
      onStill={(url) => {
        stills.set(sceneId, url);
        redraw((n) => n + 1);
      }}
    />
  );
}
