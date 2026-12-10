"use client";

import { Entry } from "./Entry";
import { Button, ButtonLink } from "./ui";

/** What a page shows in place of itself when it breaks. */
export function Crash({ retry }: { retry: () => void }) {
  return (
    <Entry title="Something went wrong" line="Reenact could not show this page.">
      <title>Something went wrong · Reenact Robotics</title>
      <div className="flex gap-2">
        <Button variant="ink" className="flex-1" onClick={retry}>
          Try again
        </Button>
        <ButtonLink href="/">Go to Home</ButtonLink>
      </div>
    </Entry>
  );
}
