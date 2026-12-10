/** Accounts and organizations (Better Auth). Server only: sign-in, sessions, organizations, invitations. */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { betterAuth, getCurrentAdapter } from "better-auth";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, jwt, organization } from "better-auth/plugins";
import { Pool } from "pg";

const env = process.env;
const baseURL = env.BETTER_AUTH_URL || "http://localhost:3000";

/** Postgres when AUTH_DATABASE_URL is set; otherwise a SQLite file, which is enough for local work. */
function database() {
  if (env.AUTH_DATABASE_URL) return new Pool({ connectionString: env.AUTH_DATABASE_URL });
  const folder = env.REENACT_DATA_DIR || join(process.cwd(), "backend", "data");
  mkdirSync(folder, { recursive: true });
  return new DatabaseSync(join(folder, "auth.db"));
}

/** Send through Resend when RESEND_API_KEY is set; otherwise print the email to the server log. */
async function sendEmail(to: string, subject: string, text: string) {
  if (!env.RESEND_API_KEY) {
    console.log(`\n[email not sent: RESEND_API_KEY is not set]\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM || "Reenact <onboarding@resend.dev>", to, subject, text }),
  });
  if (!response.ok) console.error(`Email to ${to} failed: ${response.status} ${await response.text()}`);
}

/** A sign-in provider is offered only when its credentials are set. */
const provider = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
const github = provider(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
const google = provider(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);

/** SIGNUP_ALLOWED lists who may create an account without an invitation: addresses, @domains, or * for anyone. */
function mayJoin(email: string): boolean {
  const allowed = (env.SIGNUP_ALLOWED ?? "").toLowerCase().split(",").map((entry) => entry.trim());
  return allowed.some((entry) => entry === "*" || entry === email || (entry.startsWith("@") && email.endsWith(entry)));
}

/** SIGNUP_CODES lists access codes that let anyone create an account, such as one given to reviewers. A code is
 * given as a link, /join/CODE, which keeps it in the `reenact_access` cookie (app/join), so the sign-up check below
 * finds it whether the account is made with email, GitHub or Google. */
export function isAccessCode(code: string): boolean {
  const codes = (env.SIGNUP_CODES ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return codes.includes(code.trim().toLowerCase());
}

export const ACCESS_COOKIE = "reenact_access";

function hasAccessCode(headers?: Headers | null): boolean {
  const given = new RegExp(`(?:^|;\\s*)${ACCESS_COOKIE}=([^;]*)`).exec(headers?.get("cookie") ?? "")?.[1];
  if (!given) return false;
  try {
    return isAccessCode(decodeURIComponent(given));
  } catch {
    return false; // a cookie that is not valid percent-encoding
  }
}

/** The organization a token may name: the session's active one, but only while the user still belongs to it. */
async function memberOrganization(userId: string, organizationId?: string | null): Promise<string | null> {
  if (!organizationId) return null;
  const { adapter } = await auth.$context;
  const member = await adapter.findOne({
    model: "member",
    where: [
      { field: "userId", value: userId },
      { field: "organizationId", value: organizationId },
    ],
  });
  return member ? organizationId : null;
}

export const auth = betterAuth({
  baseURL,
  database: database(),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendResetPassword: ({ user, url }) => sendEmail(user.email, "Reset your Reenact password", `Reset your password:\n${url}`),
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true, // signing in before confirming sends a fresh code
    autoSignInAfterVerification: true,
  },
  socialProviders: { ...(github && { github }), ...(google && { google }) },
  databaseHooks: {
    user: {
      create: {
        // Accounts are by invitation: the address must be listed in SIGNUP_ALLOWED, hold a pending invitation,
        // or come with an access code from SIGNUP_CODES.
        before: async (user, ctx) => {
          const email = user.email.toLowerCase();
          // Sign-up runs inside a database transaction, so ask for the adapter that is part of it.
          const adapter = ctx && (await getCurrentAdapter(ctx.context.adapter));
          const invitation = await adapter?.findOne<{ expiresAt: Date }>({
            model: "invitation",
            where: [
              { field: "email", value: email },
              { field: "status", value: "pending" },
            ],
          });
          const invited = !!invitation && new Date(invitation.expiresAt) > new Date();
          if (!invited && !mayJoin(email) && !hasAccessCode(ctx?.headers ?? ctx?.request?.headers)) throw new APIError("FORBIDDEN", { message: "Reenact is invite-only for now. Ask for an invitation." });
        },
        // Everyone gets a personal organization, so nobody starts in an empty state.
        after: async (user, ctx) => {
          if (!ctx) return;
          const { adapter } = ctx.context;
          const name = `${user.name || user.email.split("@")[0]}'s organization`;
          const org = await adapter.create<{ id: string }>({
            model: "organization",
            data: { name, slug: `personal-${user.id.toLowerCase()}`, createdAt: new Date() },
          });
          await adapter.create({
            model: "member",
            data: { organizationId: org.id, userId: user.id, role: "owner", createdAt: new Date() },
          });
        },
      },
    },
    session: {
      create: {
        // A new session opens in the first organization the user belongs to.
        before: async (session, ctx) => {
          const member = await ctx?.context.adapter.findOne<{ organizationId: string }>({
            model: "member",
            where: [{ field: "userId", value: session.userId }],
          });
          return { data: { ...session, activeOrganizationId: member?.organizationId ?? null } };
        },
      },
    },
  },
  plugins: [
    // An address is confirmed by typing an emailed code into the browser that created the account.
    // A link would let someone create an account with another person's address and have that person confirm it.
    emailOTP({
      overrideDefaultEmailVerification: true,
      disableSignUp: true,
      otpLength: 8,
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type !== "email-verification") return; // codes are only for confirming an address
        await sendEmail(email, "Your Reenact code", `Your code is ${otp}\n\nType it on the page where you created your account. If you did not create one, ignore this email and share the code with no one.`);
      },
    }),
    organization({
      requireEmailVerificationOnInvitation: true,
      sendInvitationEmail: (data) =>
        sendEmail(
          data.email,
          `${data.inviter.user.name} invited you to ${data.organization.name} on Reenact`,
          `Join ${data.organization.name}:\n${baseURL}/accept-invitation/${data.id}`,
        ),
    }),
    // A short-lived signed token that names the user and their organization, for the Python backend to verify.
    jwt({
      jwt: {
        definePayload: async ({ user, session }) => ({ org: await memberOrganization(user.id, session.activeOrganizationId) }),
      },
    }),
    nextCookies(), // must stay last
  ],
});
