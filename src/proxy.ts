import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { COOKIE, verifySession } from "@/lib/session";

/**
 * Everything is behind the sign-in, API routes included. Only the login page
 * and the login call are open. Route handlers check the session again
 * themselves, so a change to the matcher can't quietly expose them.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const signedIn = await verifySession(request.cookies.get(COOKIE)?.value);

  if (pathname === "/api/auth/login") return NextResponse.next();
  if (pathname === "/login") {
    return signedIn ? NextResponse.redirect(new URL("/", request.url)) : NextResponse.next();
  }
  if (signedIn) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "signed_out", message: "Sign in again." }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg).*)"],
};
