"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { Button, Card, controlClass, inputClass, Logo } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { useAction } from "@/lib/hooks";

const ROLES = ["member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];

/** The active organization: who is in it, who has been invited, and a way to start another. */
export default function OrganizationPage() {
  const session = authClient.useSession();
  const organization = authClient.useActiveOrganization();
  const { busy, error, act } = useAction();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [newName, setNewName] = useState("");

  /** Run one organization call, show its error if it has one, then load the organization again. */
  const run = (call: () => Promise<{ error: { message?: string } | null }>) =>
    act(async () => {
      const { error } = await call();
      if (error) throw new Error(error.message ?? "That did not work.");
      organization.refetch();
    });

  const org = organization.data;
  const me = org?.members.find((member) => member.userId === session.data?.user.id);
  const canManage = me?.role === "owner" || me?.role === "admin";
  const pending = org?.invitations.filter((invitation) => invitation.status === "pending") ?? [];

  const invite = (event: FormEvent) => {
    event.preventDefault();
    void run(() => authClient.organization.inviteMember({ email, role })).then(() => setEmail(""));
  };
  const create = (event: FormEvent) => {
    event.preventDefault();
    const slug = `${newName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Math.random().toString(36).slice(2, 7)}`;
    void run(() => authClient.organization.create({ name: newName, slug })).then(() => setNewName(""));
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <div className="flex items-center justify-between">
        <Link href="/">
          <Logo />
        </Link>
        <AccountMenu />
      </div>
      {!session.isPending && !session.data && (
        <p className="text-sm text-muted">
          <Link href="/sign-in?next=/organization" className="font-medium text-primary hover:underline">
            Sign in
          </Link>{" "}
          to see your organization.
        </p>
      )}
      {org && (
        <>
          <h1 className="text-2xl font-semibold">{org.name}</h1>
          <Card className="flex flex-col p-5">
            <h2 className="pb-2 text-sm font-semibold">Members</h2>
            {org.members.map((member) => (
              <div key={member.id} className="flex items-center gap-3 border-t border-line py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{member.user.name}</div>
                  <div className="truncate text-muted">{member.user.email}</div>
                </div>
                {canManage && member.id !== me?.id ? (
                  <>
                    <select
                      className={`${controlClass} h-9`}
                      aria-label={`Role of ${member.user.name}`}
                      value={member.role}
                      onChange={(e) => void run(() => authClient.organization.updateMemberRole({ memberId: member.id, role: e.target.value as Role }))}
                    >
                      {ROLES.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                    <Button variant="ghost" className="h-9 px-2" onClick={() => void run(() => authClient.organization.removeMember({ memberIdOrEmail: member.id }))}>
                      Remove
                    </Button>
                  </>
                ) : (
                  <span className="text-muted">{member.role}</span>
                )}
              </div>
            ))}
          </Card>

          {canManage && (
            <Card className="flex flex-col gap-3 p-5">
              <h2 className="text-sm font-semibold">Invite someone</h2>
              <form className="flex gap-2" onSubmit={invite}>
                <input className={`${inputClass} h-11`} type="email" required placeholder="name@example.com" aria-label="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} />
                <select className={`${controlClass} h-11`} aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  {ROLES.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
                <Button variant="primary" type="submit" disabled={busy}>
                  Invite
                </Button>
              </form>
              {pending.map((invitation) => (
                <div key={invitation.id} className="flex items-center gap-3 border-t border-line pt-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{invitation.email}</span>
                  <span className="text-muted">invited as {invitation.role}</span>
                  <Button variant="ghost" className="h-9 px-2" onClick={() => void run(() => authClient.organization.cancelInvitation({ invitationId: invitation.id }))}>
                    Cancel
                  </Button>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
      {session.data && (
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="text-sm font-semibold">Start another organization</h2>
          <form className="flex gap-2" onSubmit={create}>
            <input className={`${inputClass} h-11`} required placeholder="Organization name" aria-label="Organization name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <Button type="submit" disabled={busy}>
              Create
            </Button>
          </form>
        </Card>
      )}
      {error && <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{error}</p>}
    </main>
  );
}
