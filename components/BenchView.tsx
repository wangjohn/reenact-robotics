"use client";

import dynamic from "next/dynamic";

/** Loads the 3D scene in the browser only. Until it arrives the box shows the studio's plain backdrop, with no words. */
export const BenchView = dynamic(() => import("./BenchScene"), {
  ssr: false,
  loading: () => <div className="h-full bg-studio" />,
});
