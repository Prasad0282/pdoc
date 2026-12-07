import { NextResponse } from "next/server";
import { credentialsFor, getUserByEmail } from "@/lib/cache";
import { getSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Drives the client auth flow. Cheap: session cookie + cache hits only.
export async function GET() {
  const session = await getSession();
  if (!session.email) return NextResponse.json({ authenticated: false });

  if (session.stage === "full") {
    const u = await getUserByEmail(session.email);
    if (!u || !u.active) {
      session.destroy();
      return NextResponse.json({ authenticated: false });
    }
    return NextResponse.json({
      authenticated: true,
      stage: "full",
      email: u.email,
      role: u.role,
      display_name: u.display_name,
    });
  }

  // google_ok: tell the client whether to register a new passkey or verify an existing one.
  const creds = await credentialsFor(session.email);
  return NextResponse.json({
    authenticated: false,
    stage: "google_ok",
    email: session.email,
    needsPasskey: creds.length === 0,
  });
}
