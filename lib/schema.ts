import { z } from "zod";

// Product cap on active users (admin-managed allow-list). One source of truth for API + UI.
export const MAX_ACTIVE_USERS = 5;

// ---- Documents tab -------------------------------------------------------
// Column order MUST match the Google Sheet header row exactly.
export const DOC_COLUMNS = [
  "id",
  "created_at",
  "owner_email",
  "folder",
  "type",
  "title",
  "content",
  "amount",
  "due_date",
  "drive_file_id",
  "drive_url",
  "drive_mime",
  "drive_size",
  "starred",
  "tags",
  "color",
  "done",
  "is_private",
] as const;

export const Document = z.object({
  id: z.string(),
  created_at: z.string(),
  owner_email: z.string(),
  folder: z.string(),
  type: z.string(),
  title: z.string(),
  content: z.string(),
  amount: z.number().nullable(),
  due_date: z.string().nullable(),
  drive_file_id: z.string().nullable(),
  drive_url: z.string().nullable(),
  drive_mime: z.string().nullable(),
  drive_size: z.number().nullable(),
  starred: z.boolean(),
  tags: z.array(z.string()),
  color: z.string(),
  done: z.boolean(),
  is_private: z.boolean(),
});
export type Document = z.infer<typeof Document>;

// What a client may send to create. Server owns id/created_at/owner_email and
// the drive_* fields (set from an upload).
export const DocCreateInput = z.object({
  folder: z.string().max(120).default(""),
  type: z.string().max(60).default("note"),
  title: z.string().min(1).max(300),
  content: z.string().max(100_000).default(""),
  amount: z.number().finite().nullable().default(null),
  due_date: z.string().max(40).nullable().default(null),
  tags: z.array(z.string().max(60)).max(30).default([]),
  color: z.string().max(30).default(""),
  starred: z.boolean().default(false),
  done: z.boolean().default(false),
  is_private: z.boolean().default(false),
});
export type DocCreateInput = z.infer<typeof DocCreateInput>;

// Partial update — only these fields are editable by a client.
export const DocUpdateInput = DocCreateInput.partial();
export type DocUpdateInput = z.infer<typeof DocUpdateInput>;

// ---- Users tab -----------------------------------------------------------
export const USER_COLUMNS = [
  "email",
  "role",
  "display_name",
  "access",
  "active",
  "created_at",
] as const;

export const User = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "user"]),
  display_name: z.string(),
  // "all" or comma-separated folder/type tokens this user may see.
  access: z.string(),
  active: z.boolean(),
  created_at: z.string(),
});
export type User = z.infer<typeof User>;

export const UserAddInput = z.object({
  email: z.string().email(),
  role: z.enum(["admin", "user"]).default("user"),
  display_name: z.string().max(120).default(""),
  access: z.string().max(500).default("all"),
});
export type UserAddInput = z.infer<typeof UserAddInput>;

export const UserPatchInput = z.object({
  role: z.enum(["admin", "user"]).optional(),
  display_name: z.string().max(120).optional(),
  access: z.string().max(500).optional(),
  active: z.boolean().optional(),
});
export type UserPatchInput = z.infer<typeof UserPatchInput>;

// ---- Credentials tab (WebAuthn) -----------------------------------------
export const CRED_COLUMNS = [
  "email",
  "credential_id",
  "public_key",
  "counter",
  "transports",
  "device_name",
  "created_at",
  "last_used_at",
] as const;

export type Credential = {
  email: string;
  credential_id: string; // base64url
  public_key: string; // base64url
  counter: number;
  transports: string[];
  device_name: string;
  created_at: string;
  last_used_at: string;
};

// ---- Tokens tab (encrypted Google refresh tokens for user-delegated Drive upload) ----
export const TOKEN_COLUMNS = ["email", "enc_refresh", "updated_at"] as const;

// ---- Audit tab -----------------------------------------------------------
export const AUDIT_COLUMNS = ["ts", "email", "event", "detail", "ip", "user_agent"] as const;

export type AuditEvent =
  | "login_google"
  | "login_passkey"
  | "register_passkey"
  | "logout"
  | "view_doc"
  | "download_file"
  | "create_doc"
  | "update_doc"
  | "delete_doc"
  | "add_user"
  | "patch_user"
  | "revoke_credential"
  | "denied";

// ---- Row <-> object mapping ---------------------------------------------
const b = (v: unknown) => String(v).toLowerCase() === "true" || String(v) === "1";
const numOrNull = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function rowToDoc(row: string[]): Document | null {
  const r = Object.fromEntries(DOC_COLUMNS.map((c, i) => [c, row[i] ?? ""]));
  const parsed = Document.safeParse({
    id: r.id,
    created_at: r.created_at,
    owner_email: r.owner_email,
    folder: r.folder,
    type: r.type,
    title: r.title,
    content: r.content,
    amount: numOrNull(r.amount),
    due_date: r.due_date ? r.due_date : null,
    drive_file_id: r.drive_file_id ? r.drive_file_id : null,
    drive_url: r.drive_url ? r.drive_url : null,
    drive_mime: r.drive_mime ? r.drive_mime : null,
    drive_size: numOrNull(r.drive_size),
    starred: b(r.starred),
    tags: r.tags ? r.tags.split(",").map((t) => t.trim()).filter(Boolean) : [],
    color: r.color,
    done: b(r.done),
    is_private: b(r.is_private),
  });
  return parsed.success ? parsed.data : null;
}

export function docToRow(d: Document): string[] {
  const map: Record<(typeof DOC_COLUMNS)[number], string> = {
    id: d.id,
    created_at: d.created_at,
    owner_email: d.owner_email,
    folder: d.folder,
    type: d.type,
    title: d.title,
    content: d.content,
    amount: d.amount == null ? "" : String(d.amount),
    due_date: d.due_date ?? "",
    drive_file_id: d.drive_file_id ?? "",
    drive_url: d.drive_url ?? "",
    drive_mime: d.drive_mime ?? "",
    drive_size: d.drive_size == null ? "" : String(d.drive_size),
    starred: String(d.starred),
    tags: d.tags.join(","),
    color: d.color,
    done: String(d.done),
    is_private: String(d.is_private),
  };
  return DOC_COLUMNS.map((c) => map[c]);
}

export function rowToUser(row: string[]): User | null {
  const r = Object.fromEntries(USER_COLUMNS.map((c, i) => [c, row[i] ?? ""]));
  const parsed = User.safeParse({
    email: String(r.email).trim().toLowerCase(),
    role: r.role === "admin" ? "admin" : "user",
    display_name: r.display_name,
    access: r.access || "all",
    active: b(r.active),
    created_at: r.created_at,
  });
  return parsed.success ? parsed.data : null;
}

export function userToRow(u: User): string[] {
  const map: Record<(typeof USER_COLUMNS)[number], string> = {
    email: u.email,
    role: u.role,
    display_name: u.display_name,
    access: u.access,
    active: String(u.active),
    created_at: u.created_at,
  };
  return USER_COLUMNS.map((c) => map[c]);
}

export function rowToCredential(row: string[]): Credential | null {
  const r = Object.fromEntries(CRED_COLUMNS.map((c, i) => [c, row[i] ?? ""]));
  if (!r.email || !r.credential_id || !r.public_key) return null;
  return {
    email: String(r.email).trim().toLowerCase(),
    credential_id: r.credential_id,
    public_key: r.public_key,
    counter: Number(r.counter || "0") || 0,
    transports: r.transports ? r.transports.split(",").map((t) => t.trim()).filter(Boolean) : [],
    device_name: r.device_name ?? "",
    created_at: r.created_at ?? "",
    last_used_at: r.last_used_at ?? "",
  };
}

export function credentialToRow(c: Credential): string[] {
  const map: Record<(typeof CRED_COLUMNS)[number], string> = {
    email: c.email,
    credential_id: c.credential_id,
    public_key: c.public_key,
    counter: String(c.counter),
    transports: c.transports.join(","),
    device_name: c.device_name,
    created_at: c.created_at,
    last_used_at: c.last_used_at,
  };
  return CRED_COLUMNS.map((c2) => map[c2]);
}
