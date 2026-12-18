import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getIndex, invalidateIndex } from "@/lib/cache";
import { DEV_LOCAL } from "@/lib/devmode";
import { decrypt } from "@/lib/crypto";
import { uploadFileAsUser } from "@/lib/drive";
import { userAccessToken } from "@/lib/google-oauth";
import { canWriteFolderType, filterDocsForUser } from "@/lib/authz";
import { DocCreateInput, type Document } from "@/lib/schema";
import { currentUser } from "@/lib/session";
import { appendAudit, createDoc, getRefreshEnc } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ponytail: Vercel hobby caps a request body ~4.5MB. Files above this need a resumable /
// direct-to-Drive upload — out of scope now; cap here and return 413 instead of failing opaquely.
const MAX_FILE = 4 * 1024 * 1024;

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  // Hot path: cache hit + in-memory filter. No Google call.
  const docs = filterDocsForUser(user, await getIndex());
  return NextResponse.json({ docs });
}

export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const ct = req.headers.get("content-type") ?? "";
  let input: DocCreateInput;
  let file: File | null = null;

  try {
    if (ct.includes("multipart/form-data")) {
      const form = await req.formData();
      input = DocCreateInput.parse(JSON.parse(String(form.get("meta") ?? "{}")));
      const f = form.get("file");
      if (f instanceof File && f.size > 0) file = f;
    } else {
      input = DocCreateInput.parse(await req.json());
    }
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  const type = file && input.type === "note" ? "file" : input.type;
  if (!canWriteFolderType(user, input.folder, type)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let drive = { id: null as string | null, url: null as string | null, mime: null as string | null, size: null as number | null };
  if (file) {
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength > MAX_FILE) {
      return NextResponse.json({ error: "file too large (max 4MB)" }, { status: 413 });
    }
    // Upload as the user (their Drive, their quota). Requires a stored refresh token.
    const enc = DEV_LOCAL ? "" : await getRefreshEnc(user.email);
    if (!enc && !DEV_LOCAL) {
      return NextResponse.json(
        { error: "Drive not connected — sign out and sign in again to grant Drive access" },
        { status: 409 },
      );
    }
    const accessToken = DEV_LOCAL ? "" : await userAccessToken(decrypt(enc!));
    const up = await uploadFileAsUser(
      accessToken,
      file.name || input.title,
      file.type || "application/octet-stream",
      buf,
    );
    drive = {
      id: up.id,
      url: `https://drive.google.com/file/d/${up.id}/view`,
      mime: up.mimeType,
      size: up.size,
    };
  }

  const doc: Document = {
    id: randomUUID(),
    created_at: new Date().toISOString(),
    owner_email: user.email,
    folder: input.folder,
    type,
    title: input.title,
    content: input.content,
    amount: input.amount,
    due_date: input.due_date,
    drive_file_id: drive.id,
    drive_url: drive.url,
    drive_mime: drive.mime,
    drive_size: drive.size,
    starred: input.starred,
    tags: input.tags,
    color: input.color,
    done: input.done,
    is_private: input.is_private,
  };

  await createDoc(doc);
  await invalidateIndex();
  await appendAudit({ email: user.email, event: "create_doc", detail: doc.id });
  return NextResponse.json({ doc }, { status: 201 });
}
