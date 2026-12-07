import { sheets as sheetsApi } from "@googleapis/sheets";
import { env } from "../lib/env";
import { googleAuth } from "../lib/sheets";

async function main() {
  const client = sheetsApi({ version: "v4", auth: googleAuth() });
  const meta = await client.spreadsheets.get({
    spreadsheetId: env.SHEET_ID,
    fields: "sheets.properties.title",
  });
  const titles = (meta.data.sheets ?? []).map((s) => s.properties?.title);
  console.log("Tabs found:", JSON.stringify(titles));
  console.log("Expected   :", JSON.stringify(["documents", "users", "credentials", "audit"]));
}
main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
