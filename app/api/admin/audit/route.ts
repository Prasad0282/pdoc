import { NextResponse } from "next/server";
import { AUDIT_COLUMNS } from "@/lib/schema";
import { requireAdmin } from "@/lib/session";
import { getTabValues } from "@/lib/sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Most-recent 200 audit events. Not cached — admin-only and infrequent.
export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const rows = await getTabValues("audit");
  const events = rows
    .map((r) => Object.fromEntries(AUDIT_COLUMNS.map((c, i) => [c, r[i] ?? ""])))
    .slice(-200)
    .reverse();
  return NextResponse.json({ events });
}
