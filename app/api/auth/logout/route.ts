import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/ratelimit";
import { getSession } from "@/lib/session";
import { appendAudit } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = await getSession();
  const email = session.email ?? "";
  session.destroy();
  if (email) {
    await appendAudit({
      email,
      event: "logout",
      ip: clientIp(req),
      user_agent: req.headers.get("user-agent") ?? "",
    });
  }
  return NextResponse.json({ ok: true });
}
