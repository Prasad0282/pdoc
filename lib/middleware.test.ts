import assert from "node:assert/strict";
import { test } from "node:test";

// Set BEFORE middleware is (dynamically) imported — it reads these at module load.
process.env.ENFORCE_MTLS = "true";
process.env.MTLS_VERIFIED_HEADER = "x-pocketdocs-client-verified";

test("mTLS gate: blocks a request with no verified-cert header", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const res = middleware(new NextRequest("http://localhost:3000/api/health"));
  assert.equal(res.status, 403);
});

test("mTLS gate: a wrong header value is still blocked", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost:3000/api/health", {
    headers: { "x-pocketdocs-client-verified": "nope" },
  });
  assert.equal(middleware(req).status, 403);
});

test("mTLS gate: passes when the verified-cert header is present", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost:3000/api/health", {
    headers: { "x-pocketdocs-client-verified": "SUCCESS" },
  });
  // Public path → not blocked by mTLS (403) and reaches normal handling.
  assert.notEqual(middleware(req).status, 403);
});
