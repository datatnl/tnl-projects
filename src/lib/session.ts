/**
 * Sign-in session. One password (APP_PASSWORD) opens the app. The cookie holds
 * an expiry time and an HMAC of it, so it can't be forged by setting a cookie
 * by hand. Uses Web Crypto so it runs in the proxy and in route handlers alike.
 */

export const COOKIE = "tnl_session";
export const SESSION_DAYS = 30;

const enc = new TextEncoder();

function secretMaterial(): string | null {
  const pw = process.env.APP_PASSWORD || "";
  if (!pw) return null;
  // Changing the password or the Productive token signs everyone out.
  return [pw, process.env.PRODUCTIVE_API_TOKEN || "", process.env.SESSION_SECRET || ""].join("\u0000");
}

async function hmacKey(): Promise<CryptoKey | null> {
  const material = secretMaterial();
  if (!material) return null;
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(material));
  return crypto.subtle.importKey("raw", digest, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sign(message: string): Promise<string | null> {
  const key = await hmacKey();
  if (!key) return null;
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function isConfigured(): boolean {
  return Boolean(process.env.APP_PASSWORD);
}

export async function createSession(): Promise<string | null> {
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  const sig = await sign(`session.${expires}`);
  return sig ? `${expires}.${sig}` : null;
}

export async function verifySession(value: string | undefined | null): Promise<boolean> {
  if (!value) return false;
  const dot = value.indexOf(".");
  if (dot < 1) return false;
  const expires = Number(value.slice(0, dot));
  const sig = value.slice(dot + 1);
  if (!Number.isFinite(expires) || expires < Date.now() || !sig) return false;
  const want = await sign(`session.${expires}`);
  return Boolean(want) && sameString(want as string, sig);
}

export async function passwordMatches(input: string): Promise<boolean> {
  const pw = process.env.APP_PASSWORD;
  if (!pw || typeof input !== "string" || !input) return false;
  // Compare HMACs, not the strings, so timing says nothing about the password.
  const [a, b] = await Promise.all([sign(`pw.${input}`), sign(`pw.${pw}`)]);
  return Boolean(a) && Boolean(b) && sameString(a as string, b as string);
}
