import { NextResponse, type NextRequest } from "next/server";
import { getUsers, invalidateUsers } from "@/lib/cache";
import { UserPatchInput } from "@/lib/schema";
import { requireAdmin } from "@/lib/session";
import { appendAudit, updateUserByEmail } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH edits role/access/active/display_name. Deactivating (active:false) is how a user
// is "removed" — it kills their access immediately (currentUser re-checks active each request).
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ email: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const email = decodeURIComponent((await params).email).trim().toLowerCase();
  let patch;
  try {
    patch = UserPatchInput.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  // Lockout guards: don't let an admin disable/demote themselves or the last admin.
  const users = await getUsers();
  const admins = users.filter((u) => u.role === "admin" && u.active);
  const isLastAdmin = admins.length <= 1 && admins[0]?.email === email;
  if (email === admin.email && (patch.active === false || patch.role === "user")) {
    return NextResponse.json({ error: "cannot demote/disable yourself" }, { status: 409 });
  }
  if (isLastAdmin && (patch.active === false || patch.role === "user")) {
    return NextResponse.json({ error: "cannot remove the last admin" }, { status: 409 });
  }

  const updated = await updateUserByEmail(email, (u) => ({
    ...u,
    role: patch.role ?? u.role,
    display_name: patch.display_name ?? u.display_name,
    access: patch.access ?? u.access,
    active: patch.active ?? u.active,
  }));
  if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });

  await invalidateUsers();
  await appendAudit({ email: admin.email, event: "patch_user", detail: email });
  return NextResponse.json({ user: updated });
}
