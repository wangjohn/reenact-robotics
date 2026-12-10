"use client";

import { Crash } from "@/components/Crash";

/** Shown in place of a page that broke, instead of Next.js's own screen. */
export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return <Crash retry={retry} />;
}
