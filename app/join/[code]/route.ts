import { NextResponse } from "next/server";
import { ACCESS_COOKIE, isAccessCode } from "@/lib/auth";

/** A reviewer's link, /join/CODE. A right code is kept in a cookie for a day, so the account they create next (with
 * email, GitHub or Google) is let in, and they land on Create account. A wrong one goes to the usual sign-in page.
 * The redirect is relative: behind the server's proxy, the request's own address is the app's local one. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const to = (path: string) => new NextResponse(null, { status: 307, headers: { location: path } });
  if (!isAccessCode(code)) return to("/sign-in");
  const response = to("/sign-in?join=1");
  response.cookies.set(ACCESS_COOKIE, encodeURIComponent(code.trim()), {
    httpOnly: true,
    secure: request.headers.get("x-forwarded-proto") === "https" || new URL(request.url).protocol === "https:",
    sameSite: "lax", // sent with the redirect back from GitHub or Google
    path: "/",
    maxAge: 60 * 60 * 24,
  });
  return response;
}
