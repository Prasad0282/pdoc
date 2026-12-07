import { OAuth2Client } from "google-auth-library";
import { env } from "./env";

function oauthClient(): OAuth2Client {
  return new OAuth2Client({
    clientId: env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: env.oauthRedirectUri,
  });
}

// Drive scope lets us upload files AS THE USER (owned by them → has quota), into the shared
// folder. 'offline' + 'consent' guarantee a refresh token so uploads work for the whole session.
// Note: full `drive` is a restricted scope — fine for ≤100 test users; production verification
// (or a Shared Drive + service account) would be needed to go public.
const SCOPES = ["openid", "email", "profile", "https://www.googleapis.com/auth/drive"];

export function authUrl(state: string): string {
  return oauthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
    state,
  });
}

/** Exchange the code, verify the ID token, and surface the refresh token (first consent only). */
export async function exchangeAndVerify(
  code: string,
): Promise<{ email: string; name: string; refreshToken?: string }> {
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new Error("no id_token from Google");
  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: env.GOOGLE_OAUTH_CLIENT_ID,
  });
  const p = ticket.getPayload();
  if (!p?.email) throw new Error("no email in id_token");
  if (!p.email_verified) throw new Error("google email not verified");
  return {
    email: p.email.toLowerCase(),
    name: p.name ?? "",
    refreshToken: tokens.refresh_token ?? undefined,
  };
}

/** Mint a fresh user access token from a stored refresh token (for Drive upload as the user). */
export async function userAccessToken(refreshToken: string): Promise<string> {
  const client = oauthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("could not refresh Google access token");
  return token;
}
