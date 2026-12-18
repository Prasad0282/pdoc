import { NextResponse, type NextRequest } from "next/server";

// PERFORMANCE RULE: this file does ZERO network/Google/Redis work and imports
// nothing heavy. It runs on every request — keep it pure string/cookie checks.
// (The old version's 3-4s loads came from doing real work per route; never here.)

const SESSION_COOKIE = "pd_session";

// Inlined at build time by Next. mTLS is enforced only when Cloudflare is in front.
const ENFORCE_MTLS = process.env.ENFORCE_MTLS === "true";
const MTLS_HEADER = process.env.MTLS_VERIFIED_HEADER || "x-pocketdocs-client-verified";
// Secret that ONLY our Cloudflare edge injects (and strips from inbound requests). Proves a
// request actually transited the edge — the cert-verdict header alone is spoofable because
// the origin (*.vercel.app) is publicly reachable. REQUIRED whenever ENFORCE_MTLS is on.
const EDGE_SECRET = process.env.EDGE_SECRET || "";
const EDGE_SECRET_HEADER = "x-edge-secret";

// Constant-time compare so the edge secret isn't recoverable via response timing.
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Paths reachable before ANY session cookie exists. Everything else (incl. the passkey
// endpoints, which run after Google sets the google_ok cookie) requires a cookie.
const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth/google", // OAuth start + callback
  "/api/health",
  // Local dev sign-in. Inlined at build time; `next build` sets NODE_ENV=production,
  // so a deployed bundle never contains this entry.
  ...(process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEV_LOCAL === "true"
    ? ["/api/auth/dev"]
    : []),
];

function isPublic(path: string): boolean {
  return PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"));
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Layer 0: device gate. Real cert verification happens at the Cloudflare edge; here we
  // require BOTH its verdict header AND the edge secret. Fail closed: if EDGE_SECRET isn't
  // configured, enforcement blocks everything rather than trusting a spoofable header.
  if (ENFORCE_MTLS) {
    const certOk = req.headers.get(MTLS_HEADER) === "SUCCESS";
    const edgeOk = EDGE_SECRET !== "" && safeEqual(req.headers.get(EDGE_SECRET_HEADER) ?? "", EDGE_SECRET);
    if (!certOk || !edgeOk) {
      return new NextResponse("client certificate required", { status: 403 });
    }
  }

  if (isPublic(pathname)) return NextResponse.next();

  // Session presence only (no decryption here). Full validation is in route handlers.
  const hasSession = req.cookies.has(SESSION_COOKIE);
  if (hasSession) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  // Skip static assets entirely so navigation/asset loads never pay middleware cost.
  // Matched by extension, not by filename: the old hardcoded list silently sent every
  // newly added icon through the auth gate, so logged-out browsers got a 307 to /login
  // instead of a favicon. Stored documents are served from /api/docs/<id>/file, which has
  // no extension, so nothing private is exempted here.
  matcher: [
    "/((?!_next/static|_next/image|robots.txt|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|txt|xml|webmanifest)$).*)",
  ],
};
