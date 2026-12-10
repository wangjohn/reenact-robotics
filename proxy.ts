/** Runs before every page and backend call. Only the homepage, the two policies and signing in (with invitation and join links) are public. */
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { auth } from "@/lib/auth";

/** Where the two pages that used to take an id in the query live now: /review?skill=8 is /skills/8, /working?session=6 is /sessions/6. */
const MOVED: Record<string, { id: string; to: string }> = { "/review": { id: "skill", to: "/skills" }, "/working": { id: "session", to: "/sessions" } };

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Old links keep working. The rest of the query (?play=1) comes along.
  const moved = MOVED[pathname];
  if (moved) {
    const to = request.nextUrl.clone();
    const id = to.searchParams.get(moved.id) ?? "";
    to.searchParams.delete(moved.id);
    to.pathname = /^\d+$/.test(id) ? `${moved.to}/${id}` : "/skills"; // only a number becomes part of the address
    return NextResponse.redirect(to, 308);
  }

  const signedIn = !!getSessionCookie(request); // a quick look only; the backend does the real check

  // Pages: send a visitor who is not signed in to the sign-in page, and bring them back afterwards.
  if (!pathname.startsWith("/api/")) {
    if (signedIn || pathname === "/sign-in" || pathname === "/privacy" || pathname === "/terms" || pathname.startsWith("/accept-invitation/") || pathname.startsWith("/join/")) return NextResponse.next();
    if (pathname === "/") return NextResponse.rewrite(new URL("/welcome", request.url)); // the public homepage, at the same address as the app's Home
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", pathname + search);
    return NextResponse.redirect(signIn);
  }

  // Backend calls: swap the sign-in cookie for the short-lived signed token the backend checks.
  const headers = new Headers(request.headers);
  headers.delete("authorization"); // only a token made here is passed on
  headers.delete("cookie"); // the backend only needs the token
  // A page on another site must not be able to act as the signed-in visitor.
  // Older browsers do not say where a call came from, so fall back to the Origin they send.
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const ours = site ? site === "same-origin" || site === "none" : !origin || origin.split("//")[1] === request.headers.get("host");
  if (signedIn && ours) {
    const made = await auth.api.getToken({ headers: request.headers }).catch(() => null);
    if (made) headers.set("authorization", `Bearer ${made.token}`);
  }
  return NextResponse.next({ request: { headers } });
}

// Everything except sign-in's own routes (/api/auth) and static files, which include the logo and icons.
export const config = { matcher: ["/((?!api/auth/|_next/|look/|brand/|welcome/|favicon.ico|icon.svg|apple-icon.png|opengraph-image.png).*)"] };
