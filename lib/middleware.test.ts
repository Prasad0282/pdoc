import assert from "node:assert/strict";
import { test } from "node:test";

// Set BEFORE middleware is (dynamically) imported — it reads these at module load.
process.env.ENFORCE_MTLS = "true";
process.env.MTLS_VERIFIED_HEADER = "x-pocketdocs-client-verified";
process.env.EDGE_SECRET = "test-edge-secret";

const VERIFIED = { "x-pocketdocs-client-verified": "SUCCESS" };
const EDGE = { "x-edge-secret": "test-edge-secret" };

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
    headers: { "x-pocketdocs-client-verified": "nope", ...EDGE },
  });
  assert.equal(middleware(req).status, 403);
});

test("mTLS gate: verified header WITHOUT the edge secret is blocked (origin spoof)", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost:3000/api/health", {
    headers: { ...VERIFIED }, // spoofed at the public origin, no edge secret
  });
  assert.equal(middleware(req).status, 403);
});

test("mTLS gate: verified header with a WRONG edge secret is blocked", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost:3000/api/health", {
    headers: { ...VERIFIED, "x-edge-secret": "wrong" },
  });
  assert.equal(middleware(req).status, 403);
});

test("mTLS gate: passes only with BOTH the verified-cert header and the edge secret", async () => {
  const { middleware } = await import("../middleware");
  const { NextRequest } = await import("next/server");
  const req = new NextRequest("http://localhost:3000/api/health", {
    headers: { ...VERIFIED, ...EDGE },
  });
  // Public path → not blocked by mTLS (403) and reaches normal handling.
  assert.notEqual(middleware(req).status, 403);
});
