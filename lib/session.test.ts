import assert from "node:assert/strict";
import { test } from "node:test";

// applyAccessWindow is pure, but session.ts imports ./env, which validates at load.
process.env.APP_URL ??= "https://example.test";
process.env.SESSION_SECRET ??= "0123456789abcdef0123456789abcdef";
// shape-only placeholder: env.ts checks the two fields exist, nothing here is a credential
process.env.GOOGLE_SERVICE_ACCOUNT_JSON_B64 ??= "eyJjbGllbnRfZW1haWwiOiAibm90LWEtcmVhbC1hY2NvdW50QHRlc3QuaW52YWxpZCIsICJwcml2YXRlX2tleSI6ICJOT1QtQS1LRVktdGVzdC1wbGFjZWhvbGRlciJ9";
process.env.SHEET_ID ??= "sheet";
process.env.DRIVE_FOLDER_ID ??= "folder";
process.env.GOOGLE_OAUTH_CLIENT_ID ??= "client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET ??= "secret";
process.env.RP_ID ??= "example.test";
process.env.RP_NAME ??= "Pocket Docs";
process.env.WEBAUTHN_ORIGIN ??= "https://example.test";

const NOW = 1_700_000_000_000;

test("access window: a live full session stays full", async () => {
  const { applyAccessWindow } = await import("./session");
  const s = applyAccessWindow({ stage: "full" as const, email: "a@b.c", fullUntil: NOW + 1000 }, NOW);
  assert.equal(s.stage, "full");
});

test("access window: an expired full session decays to google_ok but keeps the email", async () => {
  const { applyAccessWindow } = await import("./session");
  const s = applyAccessWindow({ stage: "full" as const, email: "a@b.c", fullUntil: NOW - 1 }, NOW);
  assert.equal(s.stage, "google_ok", "must fall back to the in-app passkey screen");
  assert.equal(s.email, "a@b.c", "the remembered device is what keeps Google OAuth away");
});

test("access window: a full session with no fullUntil is treated as expired", async () => {
  const { applyAccessWindow } = await import("./session");
  // Cookies sealed before fullUntil existed must not grant unbounded access.
  const s = applyAccessWindow({ stage: "full" as const, email: "a@b.c" }, NOW);
  assert.equal(s.stage, "google_ok");
});

test("access window: google_ok and empty sessions are left alone", async () => {
  const { applyAccessWindow } = await import("./session");
  assert.equal(applyAccessWindow({ stage: "google_ok" as const, email: "a@b.c" }, NOW).stage, "google_ok");
  assert.equal(applyAccessWindow({} as { stage?: "google_ok" | "full" }, NOW).stage, undefined);
});

test("grantFullAccess sets a bounded window", async () => {
  const { grantFullAccess, applyAccessWindow } = await import("./session");
  const s: { stage?: "google_ok" | "full"; fullUntil?: number } = {};
  grantFullAccess(s);
  assert.equal(s.stage, "full");
  assert.ok(s.fullUntil && s.fullUntil > Date.now(), "window must be in the future");
  // and it must actually lapse
  assert.equal(applyAccessWindow({ ...s }, s.fullUntil! + 1).stage, "google_ok");
});
