import { NextResponse, type NextRequest } from "next/server";
import { DEV_LOCAL, DEV_USERS } from "@/lib/devmode";
import { getSession, grantFullAccess } from "@/lib/session";
import { appendAudit } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Local-only sign-in: skips Google + passkey and drops straight into a full session as
// one of the seeded dev accounts. Hard-gated on DEV_LOCAL, which cannot be true in a
// production build (NODE_ENV check in lib/devmode.ts).
export async function GET(req: NextRequest) {
  if (!DEV_LOCAL) return NextResponse.json({ error: "not found" }, { status: 404 });

  const as = req.nextUrl.searchParams.get("as") ?? "admin";
  const dev = DEV_USERS.find((u) => u.role === as || u.email === as);
  if (!dev) return NextResponse.json({ error: "unknown dev user" }, { status: 400 });

  const session = await getSession();
  session.email = dev.email;
  grantFullAccess(session);
  await session.save();
  await appendAudit({ email: dev.email, event: "login_google", detail: "dev-login" });

  return NextResponse.redirect(new URL("/", req.nextUrl.origin));
}
