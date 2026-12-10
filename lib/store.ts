// Domain CRUD over the Google Sheet. NO caching here (see cache.ts) and no cycle:
// cache.ts imports this for cache-miss reads; this never imports cache.ts.
import {
  appendRow,
  deleteRow,
  findRowNumberByColA,
  getTabValues,
  updateRow,
} from "./sheets";
import {
  type AuditEvent,
  type Credential,
  credentialToRow,
  type Document,
  docToRow,
  rowToCredential,
  rowToDoc,
  rowToUser,
  type User,
  userToRow,
} from "./schema";

const TAB = {
  docs: "documents",
  users: "users",
  creds: "credentials",
  audit: "audit",
  tokens: "tokens",
} as const;

// ---- Documents ----
export async function listDocs(): Promise<Document[]> {
  const rows = await getTabValues(TAB.docs);
  return rows.map(rowToDoc).filter((d): d is Document => d !== null);
}

export async function createDoc(doc: Document): Promise<void> {
  await appendRow(TAB.docs, docToRow(doc));
}

export async function updateDocById(id: string, next: Document): Promise<boolean> {
  const row = await findRowNumberByColA(TAB.docs, id);
  if (row === null) return false;
  await updateRow(TAB.docs, row, docToRow(next));
  return true;
}

export async function deleteDocById(id: string): Promise<boolean> {
  const row = await findRowNumberByColA(TAB.docs, id);
  if (row === null) return false;
  await deleteRow(TAB.docs, row);
  return true;
}

// ---- Users ----
export async function listUsers(): Promise<User[]> {
  const rows = await getTabValues(TAB.users);
  return rows.map(rowToUser).filter((u): u is User => u !== null);
}

export async function addUser(user: User): Promise<void> {
  await appendRow(TAB.users, userToRow(user));
}

export async function updateUserByEmail(
  email: string,
  patch: (u: User) => User,
): Promise<User | null> {
  const rows = await getTabValues(TAB.users);
  const idx = rows.findIndex((r) => (r[0] ?? "").trim().toLowerCase() === email);
  if (idx === -1) return null;
  const current = rowToUser(rows[idx]!);
  if (!current) return null;
  const next = patch(current);
  await updateRow(TAB.users, idx + 2, userToRow(next));
  return next;
}

// ---- Credentials (WebAuthn) ----
export async function listCredentials(): Promise<Credential[]> {
  const rows = await getTabValues(TAB.creds);
  return rows.map(rowToCredential).filter((c): c is Credential => c !== null);
}

export async function addCredential(cred: Credential): Promise<void> {
  await appendRow(TAB.creds, credentialToRow(cred));
}

export async function saveCredential(cred: Credential): Promise<void> {
  // Update the row matching (email, credential_id); used to bump counter/last_used_at.
  const rows = await getTabValues(TAB.creds);
  const idx = rows.findIndex(
    (r) => (r[0] ?? "").trim().toLowerCase() === cred.email && (r[1] ?? "") === cred.credential_id,
  );
  if (idx === -1) return;
  await updateRow(TAB.creds, idx + 2, credentialToRow(cred));
}

export async function deleteCredential(email: string, credentialId: string): Promise<boolean> {
  const rows = await getTabValues(TAB.creds);
  const idx = rows.findIndex(
    (r) => (r[0] ?? "").trim().toLowerCase() === email && (r[1] ?? "") === credentialId,
  );
  if (idx === -1) return false;
  await deleteRow(TAB.creds, idx + 2);
  return true;
}

// ---- Tokens (encrypted Google refresh tokens) ----
export async function getRefreshEnc(email: string): Promise<string | null> {
  const rows = await getTabValues(TAB.tokens);
  const r = rows.find((row) => (row[0] ?? "").trim().toLowerCase() === email);
  return r?.[1] || null;
}

export async function saveRefreshEnc(email: string, enc: string): Promise<void> {
  const rows = await getTabValues(TAB.tokens);
  const idx = rows.findIndex((row) => (row[0] ?? "").trim().toLowerCase() === email);
  const row = [email, enc, new Date().toISOString()];
  if (idx === -1) await appendRow(TAB.tokens, row);
  else await updateRow(TAB.tokens, idx + 2, row);
}

// ---- Audit (append-only) ----
// Neutralize spreadsheet formula execution on CSV/XLSX export of attacker-controlled free
// text (e.g. a crafted User-Agent). Google Sheets stores RAW values inertly, but Excel runs
// a cell that starts with = + - @ on open. Only applied to low-trust audit fields so it never
// corrupts user document content (a note legitimately may start with "=").
const deFormula = (s: string) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);

export async function appendAudit(e: {
  email: string;
  event: AuditEvent;
  detail?: string;
  ip?: string;
  user_agent?: string;
}): Promise<void> {
  await appendRow(TAB.audit, [
    new Date().toISOString(),
    e.email,
    e.event,
    e.detail ?? "",
    deFormula(e.ip ?? ""),
    deFormula(e.user_agent ?? ""),
  ]);
}
