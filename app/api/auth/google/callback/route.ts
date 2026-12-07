import { NextResponse, type NextRequest } from "next/server";
import { getUserByEmail } from "@/lib/cache";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";
import { exchangeAndVerify } from "@/lib/google-oauth";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { getSession } from "@/lib/session";
import { appendAudit, saveRefreshEnc } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const to = (path: string) => NextResponse.redirect(new URL(path, env.APP_URL));

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const ip = clientIp(req);
  const ua = req.headers.get("user-agent") ?? "";

  const session = await getSession();
  const expected = session.oauthState;
  session.oauthState = undefined;

  if (!(await rateLimit(`oauth:${ip}`))) {
    await session.save();
    return to("/login?error=rate");
  }

  // CSRF: the state we sent must match what comes back.
  if (!code || !state || !expected || state !== expected) {
    await session.save();
    return to("/login?error=state");
  }

  let email: string;
  let refreshToken: string | undefined;
  try {
    ({ email, refreshToken } = await exchangeAndVerify(code));
  } catch {
    await session.save();
    return to("/login?error=google");
  }

  // Layer 1 allowlist: only active users in the Sheet may proceed.
  const user = await getUserByEmail(email);
  if (!user || !user.active) {
    await appendAudit({ email, event: "denied", detail: "not allowlisted", ip, user_agent: ua });
    session.destroy();
    return to("/login?error=notallowed");
  }

  // Persist the encrypted refresh token so this user can upload files to their own Drive.
  if (refreshToken) {
    await saveRefreshEnc(email, encrypt(refreshToken));
  }

  session.stage = "google_ok";
  session.email = email;
  await session.save();
  await appendAudit({ email, event: "login_google", ip, user_agent: ua });
  return to("/unlock");
}
