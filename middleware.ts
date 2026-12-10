import { NextResponse, type NextRequest } from "next/server";

// PERFORMANCE RULE: this file does ZERO network/Google/Redis work and imports
// nothing heavy. It runs on every request — keep it pure string/cookie checks.
// (The old version's 3-4s loads came from doing real work per route; never here.)

const SESSION_COOKIE = "pd_session";

// Inlined at build time by Next. mTLS is enforced only when Cloudflare is in front.
const ENFORCE_MTLS = process.env.ENFORCE_MTLS === "true";
const MTLS_HEADER = process.env.MTLS_VERIFIED_HEADER || "x-pocketdocs-client-verified";

// Paths reachable before ANY session cookie exists. Everything else (incl. the passkey
// endpoints, which run after Google sets the google_ok cookie) requires a cookie.
const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth/google", // OAuth start + callback
  "/api/health",
];

function isPublic(path: string): boolean {
  return PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"));
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Layer 0: device gate. Cheap header presence check — the real cert verification
  // happens at the Cloudflare edge; here we only trust its verdict header.
  if (ENFORCE_MTLS && req.headers.get(MTLS_HEADER) !== "SUCCESS") {
    return new NextResponse("client certificate required", { status: 403 });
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
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|manifest.webmanifest|icon-192.png|icon-512.png|apple-touch-icon.png).*)"],
};
