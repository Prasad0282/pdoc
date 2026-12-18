import { z } from "zod";

// Validated once at module load. Throwing here fails fast with a clear message
// instead of mysterious runtime errors deep in a Google call.
const schema = z.object({
  APP_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be >= 32 chars"),
  // How long a passkey unlock grants access before the app asks for the biometric again.
  SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(259200), // 3 days
  // How long the cookie itself lives, i.e. how long this device stays remembered. Only
  // this cookie keeps re-entry on the in-app passkey screen; once it is gone the only way
  // back is Google OAuth, which leaves an installed PWA for the system browser.
  DEVICE_TTL_SECONDS: z.coerce.number().int().positive().default(2592000), // 30 days

  GOOGLE_SERVICE_ACCOUNT_JSON_B64: z.string().min(1),
  SHEET_ID: z.string().min(1),
  DRIVE_FOLDER_ID: z.string().min(1),

  GOOGLE_OAUTH_CLIENT_ID: z.string().min(1),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().min(1),

  RP_ID: z.string().min(1),
  RP_NAME: z.string().min(1),
  WEBAUTHN_ORIGIN: z.string().url(),

  UPSTASH_REDIS_REST_URL: z.string().url().optional().or(z.literal("")),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().or(z.literal("")),

  ENFORCE_MTLS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  MTLS_VERIFIED_HEADER: z.string().default("x-pocketdocs-client-verified"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(
    "Invalid environment:\n" +
      parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n"),
  );
}

const raw = parsed.data;

function serviceAccount(): { client_email: string; private_key: string } {
  const json = JSON.parse(
    Buffer.from(raw.GOOGLE_SERVICE_ACCOUNT_JSON_B64, "base64").toString("utf8"),
  );
  if (!json.client_email || !json.private_key) {
    throw new Error("Service account JSON missing client_email/private_key");
  }
  return { client_email: json.client_email, private_key: json.private_key };
}

export const env = {
  ...raw,
  serviceAccount: serviceAccount(),
  oauthRedirectUri: `${raw.APP_URL}/api/auth/google/callback`,
  upstashConfigured: Boolean(raw.UPSTASH_REDIS_REST_URL && raw.UPSTASH_REDIS_REST_TOKEN),
};

export const ADMIN_OAUTH_REDIRECT = env.oauthRedirectUri;
