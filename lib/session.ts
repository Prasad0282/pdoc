import { getIronSession, type IronSession } from "iron-session";
import { cookies } from "next/headers";
import { env } from "./env";
import { getUserByEmail } from "./cache";
import type { User } from "./schema";

// Staged session: google_ok (passed Google, awaiting passkey) -> full (passkey verified).
export type SessionData = {
  stage?: "google_ok" | "full";
  email?: string;
  // transient auth-ceremony state
  oauthState?: string;
  challenge?: string; // base64url WebAuthn challenge
  challengeFor?: "register" | "login";
};

const isHttps = env.APP_URL.startsWith("https://");

const options = {
  password: env.SESSION_SECRET,
  cookieName: "pd_session",
  ttl: env.SESSION_TTL_SECONDS,
  cookieOptions: {
    httpOnly: true,
    secure: isHttps,
    // Lax (not Strict) so the Google OAuth top-level redirect back to us carries the
    // cookie. Lax still blocks cross-site POST/fetch, so our JSON APIs stay CSRF-safe.
    sameSite: "lax" as const,
    path: "/",
  },
};

export async function getSession(): Promise<IronSession<SessionData>> {
  return getIronSession<SessionData>(await cookies(), options);
}

/**
 * The authenticated user, or null. Re-reads role/active from cache on EVERY call,
 * so revoking a user (users.active=false) or changing their role takes effect at once —
 * not just when the cookie TTL expires. Cache hit, so still fast.
 */
export async function currentUser(): Promise<User | null> {
  const s = await getSession();
  if (s.stage !== "full" || !s.email) return null;
  const u = await getUserByEmail(s.email);
  if (!u || !u.active) return null;
  return u;
}

export async function requireAdmin(): Promise<User | null> {
  const u = await currentUser();
  return u && u.role === "admin" ? u : null;
}
