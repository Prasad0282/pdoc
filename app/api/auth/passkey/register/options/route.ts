import { NextResponse } from "next/server";
import { credentialsFor } from "@/lib/cache";
import { rateLimit } from "@/lib/ratelimit";
import { getSession } from "@/lib/session";
import { regOptions } from "@/lib/webauthn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const session = await getSession();
  if (session.stage !== "google_ok" || !session.email) {
    return NextResponse.json({ error: "bad stage" }, { status: 409 });
  }
  if (!(await rateLimit(`pk:${session.email}`))) {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  const existing = await credentialsFor(session.email);
  // A second factor you can self-enroll at the google_ok stage is no second factor: anyone
  // past Google OAuth could add their own device and reach "full". Once a user has a passkey,
  // enrolling a NEW device must go through an admin (synced platform passkeys already cover
  // same-ecosystem devices without re-enrollment). First-ever enrollment stays Google-gated.
  if (existing.length > 0) {
    return NextResponse.json({ error: "device already enrolled" }, { status: 409 });
  }
  const options = await regOptions(session.email, existing);
  session.challenge = options.challenge;
  session.challengeFor = "register";
  await session.save();
  return NextResponse.json(options);
}
