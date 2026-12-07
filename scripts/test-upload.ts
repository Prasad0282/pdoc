// End-to-end test of the user-delegated Drive upload path + service-account read-back.
// Usage: test-upload <email>
import { drive as driveApi } from "@googleapis/drive";
import { OAuth2Client } from "google-auth-library";
import { decrypt } from "../lib/crypto";
import { getFileMeta, getFileWebStream, uploadFileAsUser } from "../lib/drive";
import { userAccessToken } from "../lib/google-oauth";
import { getRefreshEnc } from "../lib/store";

async function main() {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  const enc = await getRefreshEnc(email);
  if (!enc) {
    console.error("no refresh token stored for", email);
    process.exit(1);
  }
  const at = await userAccessToken(decrypt(enc));
  console.log("1. minted user access token from encrypted refresh token: OK");

  const data = Buffer.from(`pocket docs test ${new Date().toISOString()}`, "utf8");
  const up = await uploadFileAsUser(at, "pocketdocs-test.txt", "text/plain", data);
  console.log(`2. uploaded AS USER to Drive: id=${up.id} mime=${up.mimeType} size=${up.size}`);

  const meta = await getFileMeta(up.id);
  console.log(`3. SERVICE ACCOUNT read-back: name=${meta.name} size=${meta.size}`);

  const stream = await getFileWebStream(up.id);
  const reader = stream.getReader();
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
  }
  console.log(`4. SERVICE ACCOUNT streamed file: ${bytes} bytes`);

  // cleanup: delete as the owner (user token)
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: at });
  await driveApi({ version: "v3", auth }).files.delete({ fileId: up.id, supportsAllDrives: true });
  console.log("5. cleanup: test file deleted");

  console.log("\n✅ USER-DELEGATED UPLOAD → SERVICE-ACCOUNT STREAM: OK");
}

main().catch((e) => {
  console.error("\n❌ FAILED:", e?.message ?? e);
  process.exit(1);
});
