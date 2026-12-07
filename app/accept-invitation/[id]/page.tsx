"use client";

import { useParams, useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { Entry } from "@/components/Entry";
import { Button, ButtonLink, Note } from "@/components/ui";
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
    else router.push(accept ? "/settings" : "/");
  };

  const found = invitation.data?.data;
  return (
    <Entry title="You have been invited">
      {session.isPending || !invitation.data ? null : !session.data ? (
        <>
          <p className="text-sm text-muted">Sign in or create an account with the email address the invitation was sent to.</p>
          <ButtonLink href={`/sign-in?next=/accept-invitation/${id}`} variant="ink">
            Sign in to continue
          </ButtonLink>
        </>
      ) : !found ? (
        <p className="text-sm text-muted">
          This invitation is not for {session.data.user.email}, or it has expired or been canceled. Ask the person who invited you to send a new one.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            {found.inviterEmail} invited you to join <span className="font-medium text-ink">{found.organizationName}</span> as {found.role}.
          </p>
          <div className="flex gap-2">
            <Button variant="ink" className="flex-1" onClick={() => void answer(true)}>
              Join
            </Button>
            <Button onClick={() => void answer(false)}>Decline</Button>
          </div>
        </>
      )}
      {error && <Note>{error}</Note>}
    </Entry>
  );
}
