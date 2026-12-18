import { NextResponse, type NextRequest } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { credentialsFor, invalidateCreds } from "@/lib/cache";
import { clientIp } from "@/lib/ratelimit";
import { getSession, grantFullAccess } from "@/lib/session";
import { addCredential, appendAudit } from "@/lib/store";
import { verifyReg } from "@/lib/webauthn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function deviceName(ua: string): string {
  if (/iPad/.test(ua)) return "iPad";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "device";
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (
    session.stage !== "google_ok" ||
    !session.email ||
    session.challengeFor !== "register" ||
    !session.challenge
  ) {
    return NextResponse.json({ error: "bad stage" }, { status: 409 });
  }
  const challenge = session.challenge;
  const email = session.email;
  const ua = req.headers.get("user-agent") ?? "";

  // Mirror the options-side guard (never trust the client to have honored it): a user who
  // already has a passkey cannot self-enroll another at google_ok — admin-only from here.
  if ((await credentialsFor(email)).length > 0) {
    return NextResponse.json({ error: "device already enrolled" }, { status: 409 });
  }

  const body = (await req.json()) as RegistrationResponseJSON;
  session.challenge = undefined;
  session.challengeFor = undefined;

  const result = await verifyReg(body, challenge).catch(() => null);
  if (!result) {
    await session.save();
    return NextResponse.json({ error: "verification failed" }, { status: 400 });
  }

  const now = new Date().toISOString();
  await addCredential({
    email,
    credential_id: result.credential_id,
    public_key: result.public_key,
    counter: result.counter,
    transports: result.transports,
    device_name: deviceName(ua),
    created_at: now,
    last_used_at: now,
  });
  await invalidateCreds();

  grantFullAccess(session);
  await session.save();
  await appendAudit({
    email,
    event: "register_passkey",
    detail: deviceName(ua),
    ip: clientIp(req),
    user_agent: ua,
  });
  return NextResponse.json({ ok: true });
}
