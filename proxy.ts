/** Runs before each backend call: turns the visitor's sign-in cookie into the signed token the backend checks. */
import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { auth } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("authorization"); // only a token made here is passed on
  // Reading scenes, skills and recorded runs is public, so only the calls the backend checks get a token.
  const checked = request.method !== "GET" || request.nextUrl.pathname.startsWith("/api/sessions");
  // A page on another site must not be able to act as the signed-in visitor.
  const site = request.headers.get("sec-fetch-site");
  const ours = !site || site === "same-origin" || site === "none";
  if (checked && ours && getSessionCookie(request)) {
    const made = await auth.api.getToken({ headers: request.headers }).catch(() => null);
    if (made) headers.set("authorization", `Bearer ${made.token}`);
  }
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/api/((?!auth/).*)"] };
