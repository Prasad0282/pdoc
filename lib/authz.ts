import type { Document, User } from "./schema";

// Server-side access rules. Called on EVERY read/stream — the client is never trusted
// to filter. If this logic is wrong, documents leak, so it has a unit self-check
// (authz.test.ts).
function accessTokens(user: User): "all" | Set<string> {
  const a = user.access.trim().toLowerCase();
  if (a === "all" || a === "") return "all";
  return new Set(a.split(",").map((s) => s.trim()).filter(Boolean));
}

export function canAccessDoc(user: User, doc: Document): boolean {
  const owner = doc.owner_email.trim().toLowerCase();
  if (owner === user.email) return true;
  // Admin operates the Sheet directly anyway; app-level hiding from admin would be theater.
  if (user.role === "admin") return true;
  if (doc.is_private) return false; // private => owner/admin only
  const tokens = accessTokens(user);
  if (tokens === "all") return true;
  return tokens.has(doc.folder.trim().toLowerCase()) || tokens.has(doc.type.trim().toLowerCase());
}

export function filterDocsForUser(user: User, docs: Document[]): Document[] {
  return docs.filter((d) => canAccessDoc(user, d));
}

// Can this user create a doc with this folder/type? (write-side ACL — mirror of read)
export function canWriteFolderType(user: User, folder: string, type: string): boolean {
  if (user.role === "admin") return true;
  const tokens = accessTokens(user);
  if (tokens === "all") return true;
  // A user with scoped access may only file into folders/types they can see.
  const f = folder.trim().toLowerCase();
  const t = type.trim().toLowerCase();
  return (f === "" || tokens.has(f)) && (t === "" || tokens.has(t) || t === "note");
}
