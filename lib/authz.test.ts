import assert from "node:assert/strict";
import { test } from "node:test";
import { canAccessDoc, filterDocsForUser } from "./authz";
import type { Document, User } from "./schema";

function user(p: Partial<User>): User {
  return {
    email: "u@x.com",
    role: "user",
    display_name: "",
    access: "all",
    active: true,
    created_at: "",
    ...p,
  };
}
function doc(p: Partial<Document>): Document {
  return {
    id: "1",
    created_at: "",
    owner_email: "owner@x.com",
    folder: "",
    type: "note",
    title: "t",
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
    ...p,
  };
}

test("owner always sees their own doc, even private", () => {
  const u = user({ email: "owner@x.com" });
  assert.equal(canAccessDoc(u, doc({ owner_email: "owner@x.com", is_private: true })), true);
});

test("a non-owner user cannot see someone else's private doc", () => {
  const u = user({ email: "other@x.com", access: "all" });
  assert.equal(canAccessDoc(u, doc({ owner_email: "owner@x.com", is_private: true })), false);
});

test("admin sees others' private docs (admin operates the sheet anyway)", () => {
  const u = user({ email: "admin@x.com", role: "admin" });
  assert.equal(canAccessDoc(u, doc({ owner_email: "owner@x.com", is_private: true })), true);
});

test("scoped access: only allowed folder/type is visible", () => {
  const u = user({ email: "s@x.com", access: "bills, tax" });
  assert.equal(canAccessDoc(u, doc({ folder: "bills" })), true);
  assert.equal(canAccessDoc(u, doc({ type: "tax" })), true);
  assert.equal(canAccessDoc(u, doc({ folder: "secret", type: "note" })), false);
});

test("filterDocsForUser drops everything a scoped user can't see", () => {
  const u = user({ email: "s@x.com", access: "bills" });
  const docs = [
    doc({ id: "a", folder: "bills" }),
    doc({ id: "b", folder: "secret" }),
    doc({ id: "c", owner_email: "s@x.com", folder: "secret", is_private: true }),
  ];
  const got = filterDocsForUser(u, docs).map((d) => d.id).sort();
  assert.deepEqual(got, ["a", "c"]); // b hidden; c is their own
});
