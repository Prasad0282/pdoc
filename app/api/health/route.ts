import { NextResponse } from "next/server";

// Public, no Google/Redis — cheap uptime check.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ ok: true });
}
