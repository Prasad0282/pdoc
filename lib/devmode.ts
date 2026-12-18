// Local dev mode: swap Google Sheets/Drive for files under .devdata/ and allow
// one-tap sign-in as a seeded admin/user, so the UI can be worked on offline.
//
// SAFETY: double-gated. NODE_ENV must not be production AND DEV_LOCAL must be "true".
// `next build` sets NODE_ENV=production, so a deployed build can never turn this on,
// whatever the env vars say.
export const DEV_LOCAL =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEV_LOCAL === "true";

// The two accounts the dev login offers. Seeded into the local `users` tab.
export const DEV_USERS = [
  { email: "admin@local.test", role: "admin" as const, display_name: "Dev Admin", access: "all" },
  { email: "user@local.test", role: "user" as const, display_name: "Dev User", access: "all" },
];
