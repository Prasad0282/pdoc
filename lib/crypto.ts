import crypto from "node:crypto";
import { env } from "./env";

// AES-256-GCM for encrypting user refresh tokens at rest (they live in the tokens tab,
// which the 3 users can open — so the plaintext must never be there). Key is derived from
// SESSION_SECRET, which only the server holds. Rotating SESSION_SECRET invalidates stored
// tokens (users just re-login) — acceptable.
const key = crypto.createHash("sha256").update(`${env.SESSION_SECRET}:tok`).digest();

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  const tag = c.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString("base64");
}

export function decrypt(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}
