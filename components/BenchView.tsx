"use client";

import dynamic from "next/dynamic";

/** Loads the 3D scene in the browser only. */
export const BenchView = dynamic(() => import("./BenchScene"), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center bg-studio text-sm text-muted">Loading the scene…</div>,
});
