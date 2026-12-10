"use client";

import { Entry } from "./Entry";
import { Button } from "./ui";

/** What a page shows in place of itself when it breaks. */
export function Crash({ retry }: { retry: () => void }) {
  return (
    <Entry title="Something went wrong" line="Reenact could not show this page.">
      <title>Something went wrong · Reenact Robotics</title>
      <div className="flex gap-2">
        <Button variant="ink" className="flex-1" onClick={retry}>
          Try again
        </Button>
        {/* A fresh load, not a link: a link to the page that broke would change nothing, and what broke may be the app around the page. */}
        {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
        <Button onClick={() => window.location.assign("/")}>Go to Home</Button>
      </div>
    </Entry>
  );
}
