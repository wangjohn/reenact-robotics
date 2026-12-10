"use client";

import { LegalLinks } from "@/components/Legal";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, Card, CardHeader, Input, Note, Page, PageHeader, Select } from "@/components/ui";
import { authClient } from "@/lib/auth-client";
import { title } from "@/lib/describe";
import { api } from "@/lib/api";
import { useAction, useLoad } from "@/lib/hooks";

const ROLES = ["member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];

/** Settings: you, and the active organization: who is in it and who has been invited. */
export default function SettingsPage() {
  const router = useRouter();
  const session = authClient.useSession();
  const organizations = authClient.useListOrganizations();
  const organization = authClient.useActiveOrganization();
  const { busy, error, act } = useAction();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const spend = useLoad(api.spend, []).data;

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

  return (
    <Page>
      <PageHeader title="Settings" />
      <div className="flex max-w-2xl flex-col gap-4">
        {user && (
          <Card>
            <CardHeader>
              <h2>You</h2>
            </CardHeader>
            <div className="flex flex-wrap items-center gap-3 p-4 text-sm">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{user.name}</div>
                <div className="truncate text-muted">{user.email}</div>
              </div>
              <Button size="sm" onClick={() => void authClient.signOut().then(() => router.push("/sign-in"))}>
                Sign out
              </Button>
            </div>
          </Card>
        )}
        {org && (
          <Card>
            <CardHeader>
              <h2 className="truncate">{org.name}</h2>
              {(organizations.data?.length ?? 0) > 1 && (
                <Select
                  small
                  className="max-w-48 font-normal"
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
                </Select>
              )}
            </CardHeader>
            <div className="divide-y divide-line">
              {org.members.map((member) => (
                <div key={member.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{member.user.name}</div>
                    <div className="truncate text-muted">{member.user.email}</div>
                  </div>
                  {canManage && member.id !== me?.id ? (
                    <>
                      <Select
                        small
                        aria-label={`Role of ${member.user.name}`}
                        value={member.role}
                        onChange={(e) => void run(() => authClient.organization.updateMemberRole({ memberId: member.id, role: e.target.value as Role }))}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {title(r)}
                          </option>
                        ))}
                      </Select>
                      <Button variant="ghost" size="sm" onClick={() => void run(() => authClient.organization.removeMember({ memberIdOrEmail: member.id }))}>
                        Remove
                      </Button>
                    </>
                  ) : (
                    <span className="text-muted">{title(member.role)}</span>
                  )}
                </div>
              ))}
              {pending.map((invitation) => (
                <div key={invitation.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate">{invitation.email}</span>
                  <span className="text-muted">Invited as {invitation.role}</span>
                  <Button variant="ghost" size="sm" onClick={() => void run(() => authClient.organization.cancelInvitation({ invitationId: invitation.id }))}>
                    Cancel
                  </Button>
                </div>
              ))}
            </div>
            {canManage && (
              <form className="flex flex-col gap-2 border-t border-line p-4 sm:flex-row" onSubmit={invite}>
                <Input type="email" required placeholder="Invite by email" aria-label="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} />
                <div className="flex gap-2">
                  <Select aria-label="Role" className="flex-1" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {title(r)}
                      </option>
                    ))}
                  </Select>
                  <Button variant="primary" type="submit" disabled={busy}>
                    Invite
                  </Button>
                </div>
              </form>
            )}
          </Card>
        )}
        {spend && (
          <Card>
            <CardHeader>
              <h2>Usage this month</h2>
              <span className="font-normal tabular-nums">
                ${spend.spent.toFixed(2)} of ${spend.limit.toFixed(2)}
              </span>
            </CardHeader>
            <div className="flex flex-col gap-3 p-4 text-sm">
              <div
                className="h-2 overflow-hidden rounded-full bg-line"
                role="progressbar"
                aria-label="Usage this month"
                aria-valuemin={0}
                aria-valuemax={spend.limit}
                aria-valuenow={Math.min(spend.spent, spend.limit)}
              >
                <div
                  className={`h-full rounded-full ${spend.spent >= spend.limit ? "bg-fail" : "bg-primary"}`}
                  style={{ width: `${spend.limit > 0 ? Math.min(100, (spend.spent / spend.limit) * 100) : 100}%` }}
                />
              </div>
              <p className="text-muted">
                {spend.paused ?? "Teaching a skill costs about 20 cents. Running a skill you already have is free. The limit starts again on the 1st of each month."}
              </p>
            </div>
          </Card>
        )}
        {error && <Note>{error}</Note>}
        <div className="text-sm text-muted">
          <LegalLinks />
        </div>
      </div>
    </Page>
  );
}
