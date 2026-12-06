"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, controlClass, ErrorNote, inputClass } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { useAction } from "@/lib/hooks";

const ROLES = ["member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];

/** Settings: you, and the active organization: who is in it, who has been invited, and a way to start another. */
export default function SettingsPage() {
  const router = useRouter();
  const session = authClient.useSession();
  const organizations = authClient.useListOrganizations();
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

  const user = session.data?.user;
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
    <main className="mx-auto flex w-full max-w-2xl animate-rise flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {user && (
        <Card className="flex flex-wrap items-center gap-3 p-5 text-sm">
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{user.name}</div>
            <div className="truncate text-muted">{user.email}</div>
          </div>
          <Button onClick={() => void authClient.signOut().then(() => router.push("/sign-in"))}>Sign out</Button>
        </Card>
      )}
      {org && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <h2 className="text-base font-semibold">{org.name}</h2>
            {(organizations.data?.length ?? 0) > 1 && (
              <select
                className={`${controlClass} h-9 max-w-48`}
                aria-label="Organization"
                value={org.id}
                // Everything on screen belongs to the old organization, so load the page again in the new one.
                onChange={(e) => void authClient.organization.setActive({ organizationId: e.target.value }).then(() => window.location.reload())}
              >
                {organizations.data?.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <Card className="flex flex-col p-5">
            <h3 className="pb-2 text-sm font-semibold">Members</h3>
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
              <h3 className="text-sm font-semibold">Invite someone</h3>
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
          <h3 className="text-sm font-semibold">Start another organization</h3>
          <form className="flex gap-2" onSubmit={create}>
            <input className={`${inputClass} h-11`} required placeholder="Organization name" aria-label="Organization name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <Button type="submit" disabled={busy}>
              Create
            </Button>
          </form>
        </Card>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </main>
  );
}
