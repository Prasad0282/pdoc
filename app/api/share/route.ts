import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { invalidateIndex } from "@/lib/cache";
import { decrypt } from "@/lib/crypto";
import { uploadFileAsUser } from "@/lib/drive";
import { userAccessToken } from "@/lib/google-oauth";
import { canWriteFolderType } from "@/lib/authz";
import { type Document } from "@/lib/schema";
import { currentUser } from "@/lib/session";
import { appendAudit, createDoc, getRefreshEnc } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Web Share Target: the installed PWA receives a shared file / text / url here (POST multipart)
// and saves it into the vault at root, then bounces the user to the app. Mirrors POST /api/docs.
const MAX_FILE = 4 * 1024 * 1024;
const home = (req: NextRequest, q = "") => NextResponse.redirect(new URL(`/${q}`, req.url), 303);

export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url), 303);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return home(req, "?share=error");
  }

  const title = String(form.get("title") ?? "").trim();
  const text = String(form.get("text") ?? "").trim();
  const url = String(form.get("url") ?? "").trim();
  const shared = form.get("file");
  const file = shared instanceof File && shared.size > 0 ? shared : null;

  const type = file ? "file" : "note";
  if (!canWriteFolderType(user, "", type)) return home(req, "?share=forbidden");

  let drive = { id: null as string | null, url: null as string | null, mime: null as string | null, size: null as number | null };
  if (file) {
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength > MAX_FILE) return home(req, "?share=toobig");
    const enc = await getRefreshEnc(user.email);
    if (!enc) return home(req, "?share=nodrive");
    const accessToken = await userAccessToken(decrypt(enc));
    const up = await uploadFileAsUser(accessToken, file.name || title || "Shared file", file.type || "application/octet-stream", buf);
    drive = { id: up.id, url: `https://drive.google.com/file/d/${up.id}/view`, mime: up.mimeType, size: up.size };
  }

  const doc: Document = {
    id: randomUUID(),
    created_at: new Date().toISOString(),
    owner_email: user.email,
    folder: "",
    type,
    title: (title || file?.name || text.split("\n")[0] || "Shared").slice(0, 200),
    content: file ? "" : [text, url].filter(Boolean).join("\n"),
    amount: null,
    due_date: null,
    drive_file_id: drive.id,
    drive_url: drive.url,
    drive_mime: drive.mime,
    drive_size: drive.size,
    starred: false,
    tags: [],
    color: "",
    done: false,
    is_private: false,
  };

  // Nothing to save (empty share) → just open the app.
  if (!file && !doc.content) return home(req);

  await createDoc(doc);
  await invalidateIndex();
  await appendAudit({ email: user.email, event: "create_doc", detail: `share:${doc.id}` });
  return home(req, "?share=ok");
}
