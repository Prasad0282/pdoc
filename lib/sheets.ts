import { sheets as sheetsApi, type sheets_v4 } from "@googleapis/sheets";
import { GoogleAuth } from "google-auth-library";
import { env } from "./env";
import { DEV_LOCAL } from "./devmode";
import * as local from "./local-store";

// Module-level singletons. On a warm serverless instance these are reused, so the
// service-account token is fetched once and cached by google-auth-library — not per request.
let _auth: GoogleAuth | null = null;
let _client: sheets_v4.Sheets | null = null;
const _sheetIdCache = new Map<string, number>();

export const SCOPES = [
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive",
];

export function googleAuth(): GoogleAuth {
  if (_auth) return _auth;
  _auth = new GoogleAuth({
    credentials: {
      client_email: env.serviceAccount.client_email,
      private_key: env.serviceAccount.private_key,
    },
    scopes: SCOPES,
  });
  return _auth;
}

function client(): sheets_v4.Sheets {
  if (_client) return _client;
  _client = sheetsApi({ version: "v4", auth: googleAuth() });
  return _client;
}

function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** All data rows of a tab (header row skipped). */
export async function getTabValues(tab: string): Promise<string[][]> {
  if (DEV_LOCAL) return local.getTabValues(tab);
  const res = await client().spreadsheets.values.get({
    spreadsheetId: env.SHEET_ID,
    range: `${tab}!A2:Z`,
  });
  return (res.data.values as string[][]) ?? [];
}

export async function appendRow(tab: string, row: string[]): Promise<void> {
  if (DEV_LOCAL) return local.appendRow(tab, row);
  await client().spreadsheets.values.append({
    spreadsheetId: env.SHEET_ID,
    range: `${tab}!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [row] },
  });
}

/** 1-based sheet row number of the first row whose column A equals `id`, else null. */
export async function findRowNumberByColA(tab: string, id: string): Promise<number | null> {
  if (DEV_LOCAL) return local.findRowNumberByColA(tab, id);
  const res = await client().spreadsheets.values.get({
    spreadsheetId: env.SHEET_ID,
    range: `${tab}!A2:A`,
  });
  const col = (res.data.values as string[][]) ?? [];
  const idx = col.findIndex((r) => (r[0] ?? "") === id);
  return idx === -1 ? null : idx + 2;
}

export async function updateRow(tab: string, rowNumber: number, values: string[]): Promise<void> {
  if (DEV_LOCAL) return local.updateRow(tab, rowNumber, values);
  const last = colLetter(values.length);
  await client().spreadsheets.values.update({
    spreadsheetId: env.SHEET_ID,
    range: `${tab}!A${rowNumber}:${last}${rowNumber}`,
    valueInputOption: "RAW",
    requestBody: { values: [values] },
  });
}

async function getSheetId(tab: string): Promise<number> {
  const cached = _sheetIdCache.get(tab);
  if (cached !== undefined) return cached;
  const meta = await client().spreadsheets.get({
    spreadsheetId: env.SHEET_ID,
    fields: "sheets.properties(sheetId,title)",
  });
  for (const s of meta.data.sheets ?? []) {
    const p = s.properties;
    if (p?.title && p.sheetId != null) _sheetIdCache.set(p.title, p.sheetId);
  }
  const id = _sheetIdCache.get(tab);
  if (id === undefined) throw new Error(`Tab not found: ${tab}`);
  return id;
}

export async function deleteRow(tab: string, rowNumber: number): Promise<void> {
  if (DEV_LOCAL) return local.deleteRow(tab, rowNumber);
  const sheetId = await getSheetId(tab);
  await client().spreadsheets.batchUpdate({
    spreadsheetId: env.SHEET_ID,
    requestBody: {
      requests: [
        {
          deleteDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: rowNumber - 1, endIndex: rowNumber },
          },
        },
      ],
    },
  });
}
