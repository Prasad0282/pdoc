import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { authUrl } from "@/lib/google-oauth";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Start OAuth: mint a state nonce, stash it in the session, bounce to Google.
export async function GET() {
  const session = await getSession();
  const state = randomBytes(16).toString("hex");
  session.oauthState = state;
  session.stage = undefined;
  session.email = undefined;
  await session.save();
  return NextResponse.redirect(authUrl(state));
}
