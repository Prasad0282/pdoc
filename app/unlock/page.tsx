"use client";
import { useCallback, useEffect, useState } from "react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

export default function Unlock() {
  const [msg, setMsg] = useState("Checking session…");
  const [err, setErr] = useState<string | null>(null);

  const run = useCallback(async () => {
    setErr(null);
    const s = await fetch("/api/auth/session").then((r) => r.json());
    if (s.authenticated && s.stage === "full") {
      location.href = "/";
      return;
    }
    if (s.stage !== "google_ok") {
      location.href = "/login";
      return;
    }

    try {
      if (s.needsPasskey) {
        setMsg("Set up this device's passkey…");
        const opts = await fetch("/api/auth/passkey/register/options", { method: "POST" }).then((r) => r.json());
        const att = await startRegistration({ optionsJSON: opts });
        const res = await fetch("/api/auth/passkey/register/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(att),
        });
        if (!res.ok) throw new Error("Passkey registration failed");
      } else {
        setMsg("Unlock with your passkey…");
        const opts = await fetch("/api/auth/passkey/login/options", { method: "POST" }).then((r) => r.json());
        const asr = await startAuthentication({ optionsJSON: opts });
        const res = await fetch("/api/auth/passkey/login/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(asr),
        });
        if (!res.ok) throw new Error("Passkey verification failed");
      }
      location.href = "/";
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Passkey step failed");
      setMsg("");
    }
  }, []);

  useEffect(() => {
    void run();
  }, [run]);

  return (
    <main className="wrap">
      <h1>Unlock</h1>
      {msg && <p>{msg}</p>}
      {err && (
        <div>
          <p className="err">{err}</p>
          <button className="primary" onClick={() => void run()}>
            Try again
          </button>
          {/* Without this the screen is a dead end: a lost or replaced device can never
              get past the passkey prompt, and there is no route back to full sign-in. */}
          <p>
            <a href="/login">Sign in another way</a>
          </p>
        </div>
      )}
    </main>
  );
}
