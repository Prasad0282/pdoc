// One-time: create the 4 app tabs with correct headers. Additive & idempotent —
// leaves Sheet1 and any existing data alone; re-writing identical header rows is a no-op.
import { sheets as sheetsApi } from "@googleapis/sheets";
import { env } from "../lib/env";
import { googleAuth } from "../lib/sheets";
import { AUDIT_COLUMNS, CRED_COLUMNS, DOC_COLUMNS, TOKEN_COLUMNS, USER_COLUMNS } from "../lib/schema";

const TABS: Record<string, readonly string[]> = {
  documents: DOC_COLUMNS,
  users: USER_COLUMNS,
  credentials: CRED_COLUMNS,
  audit: AUDIT_COLUMNS,
  tokens: TOKEN_COLUMNS,
};

async function main() {
  const client = sheetsApi({ version: "v4", auth: googleAuth() });
  const meta = await client.spreadsheets.get({
    spreadsheetId: env.SHEET_ID,
    fields: "sheets.properties.title",
  });
  const existing = new Set((meta.data.sheets ?? []).map((s) => s.properties?.title));
  const toAdd = Object.keys(TABS).filter((t) => !existing.has(t));

  if (toAdd.length) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: env.SHEET_ID,
      requestBody: { requests: toAdd.map((title) => ({ addSheet: { properties: { title } } })) },
    });
    console.log("created tabs:", toAdd.join(", "));
  } else {
    console.log("all tabs already exist");
  }

  for (const [tab, cols] of Object.entries(TABS)) {
    await client.spreadsheets.values.update({
      spreadsheetId: env.SHEET_ID,
      range: `${tab}!A1`,
      valueInputOption: "RAW",
      requestBody: { values: [cols as string[]] },
    });
  }
  console.log("headers written:", Object.keys(TABS).join(", "));
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  process.exit(1);
});
