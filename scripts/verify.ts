// Read-only probe of the service-account -> Sheet/Drive data plane.
// Prints COUNTS and structural checks only — never titles, content, keys, or other data.
import { getFileMeta } from "../lib/drive";
import { getTabValues } from "../lib/sheets";
import { listCredentials, listDocs, listUsers } from "../lib/store";

async function main() {
  const users = await listUsers();
  const admins = users.filter((u) => u.role === "admin" && u.active);
  console.log(`users tab        : ${users.length} parsed · active admins: ${admins.length}`);
  if (admins.length === 0) console.log("  ⚠ no active admin — add one bootstrap admin row");

  const docs = await listDocs();
  const withFiles = docs.filter((d) => d.drive_file_id).length;
  console.log(`documents tab    : ${docs.length} parsed · ${withFiles} reference a Drive file`);

  const creds = await listCredentials();
  console.log(`credentials tab  : ${creds.length} parsed`);

  const audit = await getTabValues("audit");
  console.log(`audit tab        : reachable · ${audit.length} rows`);

  if (withFiles) {
    const d = docs.find((x) => x.drive_file_id)!;
    const meta = await getFileMeta(d.drive_file_id!);
    console.log(`drive file probe : OK (mime=${meta.mimeType}, size=${meta.size} bytes)`);
  } else {
    console.log("drive file probe : skipped (no files referenced yet)");
  }

  console.log("\n✅ SERVICE ACCOUNT → SHEET/DRIVE: OK");
}

main().catch((e) => {
  console.error("\n❌ FAILED:", e?.message ?? e);
  process.exit(1);
});
