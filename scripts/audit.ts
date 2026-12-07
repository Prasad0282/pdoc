import { getTabValues } from "../lib/sheets";
import { listCredentials } from "../lib/store";

async function main() {
  const rows = await getTabValues("audit");
  console.log(`audit rows: ${rows.length}`);
  for (const r of rows.slice(-12)) {
    console.log(`  ${(r[0] ?? "").slice(11, 19)}  ${(r[2] ?? "").padEnd(16)} ${r[1] ?? ""}  ${r[3] ?? ""}`);
  }
  const creds = await listCredentials();
  console.log(`\ncredentials: ${creds.length}`);
  for (const c of creds) console.log(`  ${c.email}  device=${c.device_name}  used=${c.last_used_at.slice(0, 19)}`);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
