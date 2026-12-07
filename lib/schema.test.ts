import assert from "node:assert/strict";
import { test } from "node:test";
import { docToRow, rowToDoc, rowToUser, type Document } from "./schema";

const sample: Document = {
  id: "abc",
  created_at: "2026-01-01T00:00:00.000Z",
  owner_email: "a@b.com",
  folder: "bills",
  type: "file",
  title: "Electric bill",
  content: "line1\nline2",
  amount: 1234.5,
  due_date: "2026-02-01",
  drive_file_id: "fileid",
  drive_url: "https://drive/x",
  drive_mime: "application/pdf",
  drive_size: 2048,
  starred: true,
  tags: ["utility", "home"],
  color: "red",
  done: false,
  is_private: true,
};

test("docToRow -> rowToDoc round-trips", () => {
  const back = rowToDoc(docToRow(sample));
  assert.deepEqual(back, sample);
});

test("empty numerics become null, not 0/NaN", () => {
  const row = docToRow({ ...sample, amount: null, drive_size: null });
  const back = rowToDoc(row)!;
  assert.equal(back.amount, null);
  assert.equal(back.drive_size, null);
});

test("booleans parse from sheet strings", () => {
  const back = rowToDoc(docToRow({ ...sample, starred: false, is_private: false }))!;
  assert.equal(back.starred, false);
  assert.equal(back.is_private, false);
});

test("rowToUser defaults blank access to 'all' and parses active", () => {
  const u = rowToUser(["X@Y.com", "admin", "Name", "", "true", "2026-01-01"])!;
  assert.equal(u.email, "x@y.com"); // normalized
  assert.equal(u.access, "all");
  assert.equal(u.active, true);
  assert.equal(u.role, "admin");
});
