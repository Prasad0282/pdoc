// Dev-only seed data. Dates are generated relative to "now" so the Overdue / Due soon
// states are always meaningful, whenever you reset .devdata.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { DEV_USERS } from "./devmode";
import { docToRow, userToRow, type Document } from "./schema";

const ADMIN = DEV_USERS[0]!.email;
const USER = DEV_USERS[1]!.email;

const DAY = 86400000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const day = (offsetDays: number) => iso(offsetDays).slice(0, 10);

type Seed = Partial<Document> & { title: string; type: string };

const doc = (s: Seed, createdDaysAgo: number): Document => ({
  id: randomUUID(),
  created_at: iso(-createdDaysAgo),
  owner_email: ADMIN,
  folder: "",
  content: "",
  amount: null,
  due_date: null,
  drive_file_id: null,
  drive_url: null,
  drive_mime: null,
  drive_size: null,
  starred: false,
  tags: [],
  color: "",
  done: false,
  is_private: false,
  ...s,
});

// A tiny valid PDF and a couple of SVG "scans", so file rows, thumbnails and the
// preview pane all have something real to show.
const pdf = (title: string) =>
  Buffer.from(
    `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj
4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
5 0 obj<</Length 70>>stream
BT /F1 16 Tf 24 150 Td (${title.replace(/[()\\]/g, "")}) Tj ET
endstream
endobj
trailer<</Root 1 0 R>>`,
    "utf8",
  );

// A real PNG, so thumbnails and previews exercise the same path an uploaded photo does.
// (SVG would be served under the file route's `default-src 'none'; sandbox` CSP and render
// blank — that CSP is the stored-XSS defense and is left alone.)
function png(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
    }
  }
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 2; // truecolour
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// A page-like image: tinted paper with darker "text" bands, so it is recognisable at
// thumbnail size and clearly different per document.
const scan = (hue: number, bands: number) =>
  png(240, 320, (x, y) => {
    const margin = x < 22 || x > 218 || y < 26 || y > 294;
    if (margin) return [236, 238, 242];
    const band = Math.floor((y - 50) / 24);
    const onLine = y > 50 && band >= 0 && band < bands && (y - 50) % 24 < 11 && x < 196 - (band % 4) * 34;
    const title = y >= 30 && y < 46 && x < 150;
    if (title) return hsl(hue, 0.45, 0.3);
    if (onLine) return hsl(hue, 0.18, 0.78);
    return [255, 255, 255];
  });

function hsl(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return [f(0), f(8), f(4)];
}

type Blob = { name: string; mime: string; data: Buffer };
const BLOBS: Record<string, Blob> = {
  electricity: { name: "electricity-bill.pdf", mime: "application/pdf", data: pdf("Electricity Bill - Nov") },
  rentReceipt: { name: "rent-receipt.png", mime: "image/png", data: scan(210, 9) },
  aadhaarScan: { name: "aadhaar-scan.png", mime: "image/png", data: scan(150, 6) },
  insurance: { name: "car-insurance.pdf", mime: "application/pdf", data: pdf("Car Insurance Policy") },
  schoolFee: { name: "school-fee-receipt.png", mime: "image/png", data: scan(40, 11) },
};

export async function seedBook(filesDir: string): Promise<Record<string, string[][]>> {
  await fs.mkdir(filesDir, { recursive: true });

  // Write the blobs and remember the ids so the doc rows can point at them.
  const ids: Record<string, { id: string; mime: string; size: number }> = {};
  for (const [key, b] of Object.entries(BLOBS)) {
    const id = randomUUID();
    await fs.writeFile(path.join(filesDir, id), b.data);
    await fs.writeFile(
      path.join(filesDir, `${id}.json`),
      JSON.stringify({ name: b.name, mimeType: b.mime, size: b.data.byteLength }),
    );
    ids[key] = { id, mime: b.mime, size: b.data.byteLength };
  }
  const withFile = (key: string) => ({
    drive_file_id: ids[key]!.id,
    drive_url: `/api/docs/x/file`,
    drive_mime: ids[key]!.mime,
    drive_size: ids[key]!.size,
  });

  // Folder markers: title = leaf name, folder = parent path.
  const folders: Array<[string, string]> = [
    ["Bills", ""],
    ["Utilities", "Bills"],
    ["Rent", "Bills"],
    ["IDs", ""],
    ["Taxes", ""],
    ["2025-26", "Taxes"],
    ["Vehicle", ""],
    ["Medical", ""],
    ["School", ""],
    ["Warranties", ""],
  ];

  const docs: Document[] = [
    ...folders.map(([title, folder], i) => doc({ type: "folder", title, folder }, 120 - i)),

    // --- overdue bills ---
    doc({ type: "bill", title: "Electricity bill", folder: "Bills/Utilities", amount: 2480, due_date: day(-6), content: "Consumer no. 4471 2290 11", tags: ["monthly"], ...withFile("electricity") }, 20),
    doc({ type: "bill", title: "Broadband renewal", folder: "Bills/Utilities", amount: 1180, due_date: day(-2), content: "ACT Fibernet · plan 150 Mbps", tags: ["monthly"] }, 14),

    // --- due soon ---
    doc({ type: "bill", title: "House rent", folder: "Bills/Rent", amount: 28000, due_date: day(0), content: "UPI to landlord · 9876543210@okaxis", starred: true, ...withFile("rentReceipt") }, 30),
    doc({ type: "bill", title: "Car insurance renewal", folder: "Vehicle", amount: 14300, due_date: day(2), content: "Policy 88-2231-9911, ICICI Lombard", ...withFile("insurance") }, 45),
    doc({ type: "bill", title: "Gas cylinder booking", folder: "Bills/Utilities", amount: 905, due_date: day(4) }, 9),
    doc({ type: "bill", title: "School fees — Term 2", folder: "School", amount: 42500, due_date: day(6), content: "Pay at portal, ref SCH/2026/T2", ...withFile("schoolFee") }, 25),

    // --- later ---
    doc({ type: "bill", title: "Property tax", folder: "Taxes", amount: 9600, due_date: day(26), tags: ["yearly"] }, 60),
    doc({ type: "bill", title: "Bike service", folder: "Vehicle", amount: 2200, due_date: day(41) }, 12),

    // --- paid / done ---
    doc({ type: "bill", title: "Water bill", folder: "Bills/Utilities", amount: 640, due_date: day(-14), done: true }, 40),
    doc({ type: "bill", title: "Mobile recharge", folder: "Bills/Utilities", amount: 799, due_date: day(-9), done: true, tags: ["monthly"] }, 35),

    // --- IDs / numbers (the "retrieve in seconds" core) ---
    doc({ type: "id", title: "PAN number", folder: "IDs", content: "ABCDE1234F", starred: true, is_private: true }, 300),
    doc({ type: "id", title: "Aadhaar number", folder: "IDs", content: "2345 6789 0123", starred: true, is_private: true }, 300),
    doc({ type: "id", title: "GST number", folder: "IDs", content: "29ABCDE1234F1Z5", starred: true, tags: ["business"] }, 210),
    doc({ type: "id", title: "Passport number", folder: "IDs", content: "M1234567 · expires 2029-04-11", is_private: true }, 180),
    doc({ type: "id", title: "Electricity consumer no.", folder: "Bills/Utilities", content: "4471 2290 11" }, 150),
    doc({ type: "id", title: "Bank account — salary", folder: "IDs", content: "A/c 0123 4567 8901\nIFSC HDFC0000123", is_private: true, owner_email: USER }, 140),
    doc({ type: "id", title: "Vehicle registration", folder: "Vehicle", content: "KA 05 MH 4321" }, 130),
    doc({ type: "id", title: "Blood group — family", folder: "Medical", content: "Me O+, Spouse B+, Kid O+" }, 95),
    doc({ type: "id", title: "Wifi password", folder: "", content: "ghar-ka-wifi-2026", starred: true }, 70),

    // --- files ---
    doc({ type: "file", title: "Aadhaar scan", folder: "IDs", is_private: true, ...withFile("aadhaarScan") }, 200),

    // --- notes ---
    doc({ type: "note", title: "Plumber — Ravi", folder: "", content: "98451 22110 · comes same day before 11am", starred: true }, 55),
    doc({ type: "note", title: "Kid's school bus route", folder: "School", content: "Route 7, pickup 7:20am at the park gate" }, 50),
    doc({ type: "note", title: "AC service contract", folder: "Warranties", content: "2 free services/yr until Mar 2027. Call 1800-209-0000", due_date: day(63) }, 48),
    doc({ type: "note", title: "Fridge warranty", folder: "Warranties", content: "Serial LG-998211, 4 yr comprehensive, till 2028-01-30" }, 44),
    doc({ type: "note", title: "Doctor — Dr. Meera", folder: "Medical", content: "Apollo, Mon/Wed/Fri evenings. 080-4000 1234", owner_email: USER }, 38),
    doc({ type: "note", title: "Tax CA contact", folder: "Taxes/2025-26", content: "Suresh & Co · 99000 11223 · needs Form 16 by June" }, 33),
    doc({ type: "note", title: "Locker details", folder: "", content: "Branch Jayanagar, locker 214, key with spouse", is_private: true }, 29),
    doc({ type: "note", title: "Grocery shop account", folder: "", content: "Monthly tab settled on the 1st" }, 8),
  ];

  return {
    documents: docs.map(docToRow),
    users: DEV_USERS.map((u) => userToRow({ ...u, active: true, created_at: iso(-365) })),
    credentials: [],
    audit: [],
    tokens: [],
  };
}
