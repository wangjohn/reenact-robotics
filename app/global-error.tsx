"use client";

import { Crash } from "@/components/Crash";
import "./globals.css";

/** Shown when the root layout itself breaks. It replaces that layout, so it brings its own document and styles. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body>
        <Crash retry={retry} />
      </body>
    </html>
  );
}
