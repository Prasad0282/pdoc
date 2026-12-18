import { NextResponse, type NextRequest } from "next/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { credentialsFor, invalidateCreds } from "@/lib/cache";
import { clientIp } from "@/lib/ratelimit";
import { getSession, grantFullAccess } from "@/lib/session";
import { appendAudit, saveCredential } from "@/lib/store";
import { verifyAuth } from "@/lib/webauthn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (
    session.stage !== "google_ok" ||
    !session.email ||
    session.challengeFor !== "login" ||
    !session.challenge
  ) {
    return NextResponse.json({ error: "bad stage" }, { status: 409 });
  }
  const challenge = session.challenge;
  const email = session.email;
  const ua = req.headers.get("user-agent") ?? "";

  const body = (await req.json()) as AuthenticationResponseJSON;
  session.challenge = undefined;
  session.challengeFor = undefined;

  const creds = await credentialsFor(email);
  const cred = creds.find((c) => c.credential_id === body.id);
  if (!cred) {
    await session.save();
    return NextResponse.json({ error: "unknown credential" }, { status: 400 });
  }

  const verification = await verifyAuth(body, challenge, cred).catch(() => null);
  if (!verification?.verified) {
    await session.save();
    return NextResponse.json({ error: "verification failed" }, { status: 400 });
  }

  cred.counter = verification.authenticationInfo.newCounter;
  cred.last_used_at = new Date().toISOString();
  await saveCredential(cred);
  await invalidateCreds();

  grantFullAccess(session);
  await session.save();
  await appendAudit({
    email,
    event: "login_passkey",
    ip: clientIp(req),
    user_agent: ua,
  });
  return NextResponse.json({ ok: true });
}
