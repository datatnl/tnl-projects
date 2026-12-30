import { NextResponse } from "next/server";
import { COOKIE, SESSION_DAYS, createSession, isConfigured, passwordMatches } from "@/lib/session";

export async function POST(request: Request) {
  if (!isConfigured()) {
    return NextResponse.json(
      { error: "not_configured", message: "APP_PASSWORD is not set in Vercel yet." },
      { status: 503 },
    );
  }
  let password = "";
  try {
    const body = (await request.json()) as { password?: unknown };
    if (typeof body.password === "string") password = body.password;
  } catch {
    /* empty or malformed body: treated as a wrong password */
  }
  if (!(await passwordMatches(password))) {
    // Slows down guessing without a database to count attempts in.
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.json({ error: "wrong_password", message: "That password is not right." }, { status: 401 });
  }
  const session = await createSession();
  if (!session) {
    return NextResponse.json({ error: "not_configured", message: "APP_PASSWORD is not set in Vercel yet." }, { status: 503 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  return response;
}
