"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { Button, Select } from "./ui";

/** Top-right of a page: a sign-in link, or the organization switcher and the signed-in person. */
export function AccountMenu() {
  const router = useRouter();
  const session = authClient.useSession();
  const organizations = authClient.useListOrganizations();
  if (session.isPending) return null;
  if (!session.data)
    return (
      <Link href="/sign-in" className="text-sm font-medium text-primary hover:underline">
        Sign in
      </Link>
    );
  const activeId = session.data.session.activeOrganizationId;
  // The active organization, unless the person has since been removed from it.
  const active = organizations.data?.find((org) => org.id === activeId)?.id ?? "";
  return (
    <div className="flex items-center gap-2 text-sm">
      {/* Most people have one organization, so the switcher shows only when there is a choice to make. */}
      {(!active || (organizations.data?.length ?? 0) > 1) && (
        <Select
          small
          className="max-w-40 max-sm:max-w-28"
          aria-label="Organization"
          value={active}
          // Everything on screen belongs to the old organization, so load the page again in the new one.
          onChange={(e) => void authClient.organization.setActive({ organizationId: e.target.value }).then(() => window.location.reload())}
        >
          {!active && <option value="">Choose organization</option>}
          {(organizations.data ?? []).map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      )}
      <Link href="/organization" className="font-medium text-muted hover:text-ink">
        Members
      </Link>
      <Button variant="ghost" size="sm" className="whitespace-nowrap" title={session.data.user.email} onClick={() => void authClient.signOut().then(() => router.push("/sign-in"))}>
        Sign out
      </Button>
    </div>
  );
}
