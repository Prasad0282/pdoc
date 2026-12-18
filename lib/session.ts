import { getIronSession, type IronSession } from "iron-session";
import { cookies } from "next/headers";
import { env } from "./env";
import { getUserByEmail } from "./cache";
import type { User } from "./schema";

// Staged session: google_ok (passed Google, awaiting passkey) -> full (passkey verified).
export type SessionData = {
  stage?: "google_ok" | "full";
  email?: string;
  /** Epoch ms when "full" decays back to "google_ok". See getSession(). */
  fullUntil?: number;
  // transient auth-ceremony state
  oauthState?: string;
  challenge?: string; // base64url WebAuthn challenge
  challengeFor?: "register" | "login";
};

const isHttps = env.APP_URL.startsWith("https://");

const options = {
  password: env.SESSION_SECRET,
  cookieName: "pd_session",
  // The COOKIE lasts DEVICE_TTL (long); ACCESS lasts SESSION_TTL (short) and is enforced
  // by fullUntil below. Both used to be one value, so when access expired the cookie went
  // with it — taking the remembered email along and forcing a full Google sign-in, which
  // throws an installed PWA out into the system browser. Keeping the cookie alive means
  // re-entry is the in-app passkey screen instead.
  ttl: env.DEVICE_TTL_SECONDS,
  cookieOptions: {
    httpOnly: true,
    secure: isHttps,
    // Lax (not Strict) so the Google OAuth top-level redirect back to us carries the
    // cookie. Lax still blocks cross-site POST/fetch, so our JSON APIs stay CSRF-safe.
    sameSite: "lax" as const,
    path: "/",
  },
};

/** Marks the session fully unlocked for one access window. Call after a passkey verify. */
export function grantFullAccess(s: SessionData) {
  s.stage = "full";
  s.fullUntil = Date.now() + env.SESSION_TTL_SECONDS * 1000;
}

/**
 * Access expired but the device is still remembered: drop to google_ok so the user lands
 * on /unlock (passkey, in-app) rather than /login (Google, which throws an installed PWA
 * out into the system browser). Pure so it can be tested without a request context.
 */
export function applyAccessWindow<T extends SessionData>(s: T, now = Date.now()): T {
  if (s.stage === "full" && (!s.fullUntil || now > s.fullUntil)) s.stage = "google_ok";
  return s;
}

export async function getSession(): Promise<IronSession<SessionData>> {
  // Not persisted here — a read must not write cookies; the next save picks it up, and
  // recomputing per request is one clock comparison.
  return applyAccessWindow(await getIronSession<SessionData>(await cookies(), options));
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
