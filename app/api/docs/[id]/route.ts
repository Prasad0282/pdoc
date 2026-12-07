import { NextResponse, type NextRequest } from "next/server";
import { getIndex, invalidateIndex } from "@/lib/cache";
import { deleteFile } from "@/lib/drive";
import { canAccessDoc } from "@/lib/authz";
import { DocUpdateInput, type Document } from "@/lib/schema";
import { currentUser } from "@/lib/session";
import { appendAudit, deleteDocById, updateDocById } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function load(id: string): Promise<Document | undefined> {
  return (await getIndex()).find((d) => d.id === id);
}

// Owner or admin may modify; others get 404 (don't leak existence).
function canModify(role: string, ownerEmail: string, email: string): boolean {
  return role === "admin" || ownerEmail.trim().toLowerCase() === email;
}

export async function GET(_req: NextRequest, { params }: Params) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  const doc = await load(id);
  if (!doc || !canAccessDoc(user, doc)) return NextResponse.json({ error: "not found" }, { status: 404 });
  await appendAudit({ email: user.email, event: "view_doc", detail: id });
  return NextResponse.json({ doc });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  const doc = await load(id);
  if (!doc || !canModify(user.role, doc.owner_email, user.email)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  let patch: DocUpdateInput;
  try {
    patch = DocUpdateInput.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  // Only client-editable fields merge; server-owned fields (id, owner, drive_*) are preserved.
  const next: Document = {
    ...doc,
    folder: patch.folder ?? doc.folder,
    type: patch.type ?? doc.type,
    title: patch.title ?? doc.title,
    content: patch.content ?? doc.content,
    amount: patch.amount === undefined ? doc.amount : patch.amount,
    due_date: patch.due_date === undefined ? doc.due_date : patch.due_date,
    tags: patch.tags ?? doc.tags,
    color: patch.color ?? doc.color,
    starred: patch.starred ?? doc.starred,
    done: patch.done ?? doc.done,
    is_private: patch.is_private ?? doc.is_private,
  };

  const ok = await updateDocById(id, next);
  if (!ok) return NextResponse.json({ error: "not found" }, { status: 404 });
  await invalidateIndex();
  await appendAudit({ email: user.email, event: "update_doc", detail: id });
  return NextResponse.json({ doc: next });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  const doc = await load(id);
  if (!doc || !canModify(user.role, doc.owner_email, user.email)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if (doc.drive_file_id) {
    await deleteFile(doc.drive_file_id).catch(() => {}); // best effort; row removal is source of truth
  }
  await deleteDocById(id);
  await invalidateIndex();
  await appendAudit({ email: user.email, event: "delete_doc", detail: id });
  return NextResponse.json({ ok: true });
}
