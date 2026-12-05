/** Runs before every page and backend call. Nothing here is public except signing in. */
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { auth } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const signedIn = !!getSessionCookie(request); // a quick look only; the backend does the real check

  // Pages: send a visitor who is not signed in to the sign-in page, and bring them back afterwards.
  if (!pathname.startsWith("/api/")) {
    if (signedIn || pathname === "/sign-in" || pathname.startsWith("/accept-invitation/")) return NextResponse.next();
    const signIn = new URL("/sign-in", request.url);
    if (pathname !== "/") signIn.searchParams.set("next", pathname + search);
    return NextResponse.redirect(signIn);
  }

  // Backend calls: swap the sign-in cookie for the short-lived signed token the backend checks.
  const headers = new Headers(request.headers);
  headers.delete("authorization"); // only a token made here is passed on
  // A page on another site must not be able to act as the signed-in visitor.
  const site = request.headers.get("sec-fetch-site");
  const ours = !site || site === "same-origin" || site === "none";
  if (signedIn && ours) {
    const made = await auth.api.getToken({ headers: request.headers }).catch(() => null);
    if (made) headers.set("authorization", `Bearer ${made.token}`);
  }
  return NextResponse.next({ request: { headers } });
}

// Everything except sign-in's own routes (/api/auth) and static files.
export const config = { matcher: ["/((?!api/auth/|_next/|look/|favicon.ico).*)"] };
