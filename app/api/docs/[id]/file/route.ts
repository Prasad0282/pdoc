import { NextResponse, type NextRequest } from "next/server";
import { getIndex } from "@/lib/cache";
import { getFileWebStream } from "@/lib/drive";
import { canAccessDoc } from "@/lib/authz";
import { currentUser } from "@/lib/session";
import { appendAudit } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Files are NEVER served by public Drive link — only streamed through here after an
// access check. The client can only request a doc's OWN drive_file_id, so no IDOR on raw ids.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const { id } = await params;
  const doc = (await getIndex()).find((d) => d.id === id);
  if (!doc || !canAccessDoc(user, doc) || !doc.drive_file_id) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const stream = await getFileWebStream(doc.drive_file_id);
  await appendAudit({ email: user.email, event: "download_file", detail: id });

  const mime = doc.drive_mime || "application/octet-stream";
  // Only preview image/PDF inline. Everything else (esp. uploaded .html/.svg) is forced to
  // download, and the sandbox CSP neutralizes any active content so a malicious upload can't
  // run script on our origin with the user's cookie (stored-XSS defense).
  const inlineSafe = mime.startsWith("image/") || mime === "application/pdf";
  const headers = new Headers({
    "Content-Type": mime,
    "Content-Disposition": `${inlineSafe ? "inline" : "attachment"}; filename="${encodeURIComponent(doc.title)}"`,
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  if (doc.drive_size) headers.set("Content-Length", String(doc.drive_size));
  return new Response(stream, { headers });
}
