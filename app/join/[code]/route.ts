import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, isAccessCode } from "@/lib/auth";

/** A reviewer's link, /join/CODE. A right code is kept in a cookie for a day, so the account they create next (with
 * email, GitHub or Google) is let in, and they land on Create account. A wrong one goes to the usual sign-in page. */
export function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  return params.then(({ code }) => {
    if (!isAccessCode(code)) return NextResponse.redirect(new URL("/sign-in", request.url));
    const response = NextResponse.redirect(new URL("/sign-in?join=1", request.url));
    response.cookies.set(ACCESS_COOKIE, encodeURIComponent(code.trim()), {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax", // sent with the redirect back from GitHub or Google
      path: "/",
      maxAge: 60 * 60 * 24,
    });
    return response;
  });
}
