/** @type {import('next').NextConfig} */

// ponytail: script-src 'unsafe-inline' is a known CSP ceiling — Next injects inline
// bootstrap scripts. Fine for a 3-user app behind 3 auth layers; upgrade to nonces if
// this ever faces the public internet. 'unsafe-eval' is added ONLY in dev (Next's HMR /
// react-refresh needs it); production stays eval-free.
const dev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  // 'wasm-unsafe-eval' lets the in-house scanner instantiate its self-hosted opencv.js
  // WASM (/vendor/opencv.js). WASM-only — does NOT re-enable JS eval in production.
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
  "connect-src 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  // camera=(self): the scanner uses getUserMedia on our own origin only (still blocks
  // cross-origin iframes). mic/geo/payment stay fully disabled.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
