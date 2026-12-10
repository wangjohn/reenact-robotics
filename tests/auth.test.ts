/** Accounts against a real, empty sign-in database: who may join, what a new account gets, and what its token says. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeJwt } from "jose";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

process.env.REENACT_DATA_DIR = mkdtempSync(join(tmpdir(), "reenact-auth-"));
process.env.BETTER_AUTH_SECRET = "a-secret-used-only-by-these-tests";
delete process.env.AUTH_DATABASE_URL;
delete process.env.RESEND_API_KEY;

let auth: typeof import("@/lib/auth").auth;
const emails: string[] = []; // without a Resend key, emails are printed instead of sent
const password = "correct horse battery staple";

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation((text) => void emails.push(String(text)));
  ({ auth } = await import("@/lib/auth"));
  const { getMigrations } = await import("better-auth/db/migration");
  await (await getMigrations(auth.options)).runMigrations();
});
beforeEach(() => {
  process.env.SIGNUP_ALLOWED = "";
  delete process.env.SIGNUP_CODES;
  emails.length = 0;
});

const signUp = (email: string, name = "Ada") => auth.api.signUpEmail({ body: { name, email, password } });
const linkIn = (email: string) => /https?:\/\/\S+/.exec(email)![0];

/** Confirms the address with the emailed code, signs in, and returns the headers of a signed-in browser. */
async function signIn(email: string) {
  const otp = /Your code is (\S+)/.exec(emails.findLast((text) => text.includes(`To: ${email}`) && text.includes("Your code is"))!)![1]; // a refused sign-in sends a newer code
  await auth.api.verifyEmailOTP({ body: { email, otp } });
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return new Headers({ cookie: headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") });
}

const membersOf = async (userId: string) =>
  (await auth.$context).adapter.findMany<{ id: string; organizationId: string; role: string }>({ model: "member", where: [{ field: "userId", value: userId }] });

/** Tries to create an account and says whether one now exists. A refusal looks the same to the visitor as success
 * (Better Auth answers both alike, so nobody can probe for addresses), so look in the database. */
async function joins(email: string, name = "Ada") {
  await signUp(email, name);
  return !!(await (await auth.$context).adapter.findOne({ model: "user", where: [{ field: "email", value: email.toLowerCase() }] }));
}

test("nobody can create an account unless SIGNUP_ALLOWED lists them", async () => {
  expect(await joins("stranger@example.com")).toBe(false);
  process.env.SIGNUP_ALLOWED = "ada@example.com, @lab.org";
  expect(await joins("stranger@example.com")).toBe(false);
  expect(await joins("someone@notlab.org")).toBe(false); // a domain is matched whole
  expect(await joins("ada@example.com.evil.net")).toBe(false);
  expect(emails).toEqual([]); // and nothing is sent to an address that was refused
  expect(await joins("Ada@Example.com")).toBe(true);
  expect(await joins("grace@lab.org")).toBe(true);
  process.env.SIGNUP_ALLOWED = "*";
  expect(await joins("anyone@anywhere.net")).toBe(true);
  expect(emails).toHaveLength(3);
});

test("an access code from SIGNUP_CODES, kept in the join link's cookie, lets any address join", async () => {
  process.env.SIGNUP_CODES = "Review-2026, other";
  const withCookie = (cookie: string) => new Headers({ cookie });
  const joinsWith = async (email: string, cookie: string) => {
    await auth.api.signUpEmail({ body: { name: "Ada", email, password }, headers: withCookie(cookie) });
    return !!(await (await auth.$context).adapter.findOne({ model: "user", where: [{ field: "email", value: email } ] }));
  };
  expect(await joinsWith("wrong@example.com", "reenact_access=nope")).toBe(false);
  expect(await joinsWith("bad@example.com", "reenact_access=%E0%A4%A")).toBe(false); // not valid encoding
  expect(await joinsWith("other-cookie@example.com", "x_reenact_access=other")).toBe(false);
  expect(await joinsWith("reviewer@example.com", "theme=dark; reenact_access=review-2026")).toBe(true); // case ignored
  process.env.SIGNUP_CODES = "";
  expect(await joinsWith("late@example.com", "reenact_access=")).toBe(false);
  expect(await joinsWith("later@example.com", "reenact_access=other")).toBe(false); // a removed code stops working
});

test("a join link keeps a right code in a cookie and opens Create account; a wrong one goes to plain sign-in", async () => {
  process.env.SIGNUP_CODES = "review-2026";
  const { GET } = await import("@/app/join/[code]/route");
  const visit = (code: string) => GET(new NextRequest(`https://reenactrobotics.com/join/${code}`), { params: Promise.resolve({ code }) });
  const right = await visit("Review-2026");
  expect(right.headers.get("location")).toBe("/sign-in?join=1"); // relative: behind the proxy the request's own address is local
  expect(right.cookies.get("reenact_access")).toMatchObject({ value: "Review-2026", httpOnly: true, secure: true, sameSite: "lax" });
  const wrong = await visit("guess");
  expect(wrong.headers.get("location")).toBe("/sign-in");
  expect(wrong.cookies.get("reenact_access")).toBeUndefined();
});

test("a new account must confirm its email, then gets its own organization and a token that names it", async () => {
  process.env.SIGNUP_ALLOWED = "linus@example.com";
  const { user } = await signUp("linus@example.com", "Linus");
  await expect(auth.api.signInEmail({ body: { email: "linus@example.com", password } })).rejects.toThrow("Email not verified");

  const [member, ...others] = await membersOf(user.id);
  expect(others).toEqual([]);
  expect(member.role).toBe("owner");
  const headers = await signIn("linus@example.com");
  expect((await auth.api.getFullOrganization({ headers }))?.name).toBe("Linus's organization");

  // The backend trusts this token's `org`, so it must be the organization the user belongs to, and nothing once they leave it.
  const claims = decodeJwt((await auth.api.getToken({ headers })).token);
  expect(claims).toMatchObject({ sub: user.id, org: member.organizationId });
  expect(claims.exp! - claims.iat!).toBeLessThanOrEqual(15 * 60);
  await (await auth.$context).adapter.delete({ model: "member", where: [{ field: "id", value: member.id }] });
  expect(decodeJwt((await auth.api.getToken({ headers })).token).org).toBeNull();
});

test("an invitation lets its address join without being listed, and only that organization's owner can send one", async () => {
  process.env.SIGNUP_ALLOWED = "owner@example.com";
  await signUp("owner@example.com", "Olive");
  const owner = await signIn("owner@example.com");
  const invitation = await auth.api.createInvitation({ headers: owner, body: { email: "guest@elsewhere.net", role: "member" } });
  expect(emails.at(-1)).toContain(`Olive invited you to Olive's organization on Reenact`);
  expect(linkIn(emails.at(-1)!)).toBe(`http://localhost:3000/accept-invitation/${invitation.id}`);

  expect(await joins("other@elsewhere.net")).toBe(false);
  const { user } = await signUp("guest@elsewhere.net", "Gus");
  const guest = await signIn("guest@elsewhere.net");
  await auth.api.acceptInvitation({ headers: guest, body: { invitationId: invitation.id } });
  expect((await membersOf(user.id)).map((member) => member.role).sort()).toEqual(["member", "owner"]); // Olive's, and their own

  // A member of Olive's organization cannot invite people into it.
  await auth.api.setActiveOrganization({ headers: guest, body: { organizationId: invitation.organizationId } });
  await expect(auth.api.createInvitation({ headers: guest, body: { email: "friend@elsewhere.net", role: "member" } })).rejects.toThrow();
});

test("with a Resend key, emails go out through Resend, and a failure there does not break the request", async () => {
  process.env.SIGNUP_ALLOWED = "reset@example.com";
  await signUp("reset@example.com");
  process.env.RESEND_API_KEY = "re_test";
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("down", { status: 500 }));
  const complaint = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", send);
  try {
    emails.length = 0;
    await auth.api.requestPasswordReset({ body: { email: "reset@example.com" } });
    await vi.waitFor(() => expect(send).toHaveBeenCalled()); // sent in the background, so the answer does not wait on it
    const [url, init] = send.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({ Authorization: "Bearer re_test" });
    expect(JSON.parse(String(init.body))).toMatchObject({ to: "reset@example.com", subject: "Reset your Reenact password" });
    expect(emails).toEqual([]); // not printed as well
    await vi.waitFor(() => expect(complaint).toHaveBeenCalledWith("Email to reset@example.com failed: 500 down"));
  } finally {
    delete process.env.RESEND_API_KEY;
    vi.unstubAllGlobals();
  }
});
