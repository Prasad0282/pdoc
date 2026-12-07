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
  const options = await regOptions(session.email, existing);
  session.challenge = options.challenge;
  session.challengeFor = "register";
  await session.save();
  return NextResponse.json(options);
}
