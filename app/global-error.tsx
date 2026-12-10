"use client";

import { Crash } from "@/components/Crash";
import { fontClass } from "./fonts";
import "./globals.css";

/** Shown when the root layout itself breaks. It replaces that layout, so it brings its own document, styles and typefaces. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className={`${fontClass} h-full antialiased`}>
      <body>
        <Crash retry={retry} />
      </body>
    </html>
  );
}
