import type { Metadata } from "next";
import { Entry } from "@/components/Entry";
import { ButtonLink } from "@/components/ui";

export const metadata: Metadata = { title: "Page not found · Reenact Robotics" };

/** Shown for an address the app has no page for. Only someone signed in gets this far; proxy.ts sends everyone else to sign in. */
export default function NotFound() {
  return (
    <Entry title="Page not found" line="Reenact has no page at this address.">
      <ButtonLink href="/" variant="ink">
        Go to Home
      </ButtonLink>
    </Entry>
  );
}
