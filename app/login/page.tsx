"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

const MESSAGES: Record<string, string> = {
  state: "Your session expired. Please try again.",
  google: "Google sign-in failed. Please try again.",
  notallowed: "This Google account isn't on the allow-list. Ask the admin to add you.",
  rate: "Too many attempts. Wait a minute and retry.",
};

function Login() {
  const err = useSearchParams().get("error");
  return (
    <main className="wrap">
      <h1>Pocket Docs</h1>
      <p className="muted">Sign in with an allow-listed Google account, then unlock with your device passkey.</p>
      {err && <p className="err">{MESSAGES[err] ?? "Sign-in error."}</p>}
      <p>
        <a href="/api/auth/google">
          <button className="primary">Sign in with Google</button>
        </a>
      </p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}
