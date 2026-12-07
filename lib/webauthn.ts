import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { env } from "./env";
import type { Credential } from "./schema";

const rpID = env.RP_ID;
const rpName = env.RP_NAME;
const origin = env.WEBAUTHN_ORIGIN;

export async function regOptions(email: string, existing: Credential[]) {
  return generateRegistrationOptions({
    rpName,
    rpID,
    userName: email,
    userID: new TextEncoder().encode(email),
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({
      id: c.credential_id,
      transports: c.transports as AuthenticatorTransportFuture[],
    })),
    // 'required' => the platform authenticator must verify the user (Face ID / Touch ID /
    // fingerprint / PIN). These are exactly our target devices, so no lockout risk.
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
}

export async function verifyReg(response: RegistrationResponseJSON, expectedChallenge: string) {
  const v = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!v.verified || !v.registrationInfo) return null;
  const c = v.registrationInfo.credential;
  return {
    credential_id: c.id,
    public_key: isoBase64URL.fromBuffer(c.publicKey),
    counter: c.counter,
    transports: (c.transports ?? []) as string[],
  };
}

export async function authOptions(creds: Credential[]) {
  return generateAuthenticationOptions({
    rpID,
    allowCredentials: creds.map((c) => ({
      id: c.credential_id,
      transports: c.transports as AuthenticatorTransportFuture[],
    })),
    userVerification: "required",
  });
}

export async function verifyAuth(
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  cred: Credential,
) {
  return verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    credential: {
      id: cred.credential_id,
      publicKey: isoBase64URL.toBuffer(cred.public_key),
      counter: cred.counter,
      transports: cred.transports as AuthenticatorTransportFuture[],
    },
  });
}
