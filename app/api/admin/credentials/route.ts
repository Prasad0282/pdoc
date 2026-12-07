import { NextResponse, type NextRequest } from "next/server";
import { getCredentials, invalidateCreds } from "@/lib/cache";
import { requireAdmin } from "@/lib/session";
import { appendAudit, deleteCredential } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// List registered passkeys (public keys stripped from the payload).
export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const creds = (await getCredentials()).map((c) => ({
    email: c.email,
    credential_id: c.credential_id,
    device_name: c.device_name,
    created_at: c.created_at,
    last_used_at: c.last_used_at,
  }));
  return NextResponse.json({ credentials: creds });
}

// Revoke a device's passkey.
export async function DELETE(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { email, credential_id } = (await req.json().catch(() => ({}))) as {
    email?: string;
    credential_id?: string;
  };
  if (!email || !credential_id) {
    return NextResponse.json({ error: "email and credential_id required" }, { status: 400 });
  }
  const ok = await deleteCredential(email.trim().toLowerCase(), credential_id);
  if (!ok) return NextResponse.json({ error: "not found" }, { status: 404 });
  await invalidateCreds();
  await appendAudit({ email: admin.email, event: "revoke_credential", detail: `${email}` });
  return NextResponse.json({ ok: true });
}
