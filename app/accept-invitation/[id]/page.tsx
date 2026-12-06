"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, Card, Logo } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { useLoad } from "@/lib/hooks";

export default function AcceptInvitationPage() {
  return (
    <Suspense>
      <AcceptInvitation />
    </Suspense>
  );
}

/** Where an invitation email lands: sign in if needed, then join the organization. */
function AcceptInvitation() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const session = authClient.useSession();
  const invitation = useLoad(() => authClient.organization.getInvitation({ query: { id } }), [id, session.data?.user.id]);
  const [error, setError] = useState<string | null>(null);

  const answer = async (accept: boolean) => {
    const call = accept ? authClient.organization.acceptInvitation : authClient.organization.rejectInvitation;
    const result = await call({ invitationId: id });
    if (result.error) setError(result.error.message ?? "That did not work.");
    else router.push(accept ? "/organization" : "/");
  };

  const found = invitation.data?.data;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-6 px-6 py-16">
      <Logo />
      <Card className="flex flex-col gap-4 p-6">
        <h1 className="text-xl font-semibold">You have been invited</h1>
        {session.isPending || !invitation.data ? null : !session.data ? (
          <>
            <p className="text-sm text-muted">Sign in or create an account with the email address the invitation was sent to.</p>
            <Link href={`/sign-in?next=/accept-invitation/${id}`}>
              <Button variant="primary" className="w-full">
                Sign in to continue
              </Button>
            </Link>
          </>
        ) : !found ? (
          <p className="text-sm text-muted">
            This invitation is not for {session.data.user.email}, or it has expired or been cancelled. Ask the person who invited you to send a new one.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">
              {found.inviterEmail} invited you to join <span className="font-medium text-ink">{found.organizationName}</span> as {found.role}.
            </p>
            <div className="flex gap-2">
              <Button variant="primary" className="flex-1" onClick={() => void answer(true)}>
                Join
              </Button>
              <Button onClick={() => void answer(false)}>Decline</Button>
            </div>
          </>
        )}
        {error && <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{error}</p>}
      </Card>
    </main>
  );
}
