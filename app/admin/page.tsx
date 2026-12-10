"use client";
import { useCallback, useEffect, useState } from "react";
import { useLang } from "../i18n";
import { LangToggle } from "../LangToggle";
import { MAX_ACTIVE_USERS } from "@/lib/schema";

type User = { email: string; role: string; display_name: string; access: string; active: boolean };
type Cred = { email: string; credential_id: string; device_name: string; last_used_at: string };
type AuditRow = { ts: string; email: string; event: string; detail: string };

function Icon({ name, size = 22 }: { name: string; size?: number }) {
  const p: Record<string, string> = {
    back: "M15 6l-6 6 6 6",
    users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm13 8v-1a4 4 0 0 0-3-3.9M16 4.1a4 4 0 0 1 0 7.8",
    key: "M14 7a4 4 0 1 1-3.9 5H7v2H5v2H2v-3l5.1-5.1A4 4 0 0 1 14 7Zm1.5 2.5h.01",
    activity: "M3 12h4l3 8 4-16 3 8h4",
    plus: "M12 5v14M5 12h14",
    shield: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z",
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={p[name] ?? ""} />
    </svg>
  );
}

function SectionHead({ icon, title, right }: { icon: string; title: string; right?: React.ReactNode }) {
  return (
    <div className="section">
      <span style={{ color: "var(--ink-3)", display: "grid", placeItems: "center" }}><Icon name={icon} size={16} /></span>
      <h2>{title}</h2>
      {right}
    </div>
  );
}

export default function Admin() {
  const { lang, t, toggle } = useLang();
  const [users, setUsers] = useState<User[]>([]);
  const [creds, setCreds] = useState<Cred[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const [email, setEmail] = useState("");
  const [access, setAccess] = useState("all");
  const [role, setRole] = useState("user");

  const load = useCallback(async () => {
    const s = await fetch("/api/auth/session").then((r) => r.json());
    if (!s.authenticated) {
      location.href = s.stage === "google_ok" ? "/unlock" : "/login";
      return;
    }
    if (s.role !== "admin") {
      location.href = "/";
      return;
    }
    const [u, c, a] = await Promise.all([
      fetch("/api/admin/users").then((r) => r.json()),
      fetch("/api/admin/credentials").then((r) => r.json()),
      fetch("/api/admin/audit").then((r) => r.json()),
    ]);
    setUsers(u.users ?? []);
    setCreds(c.credentials ?? []);
    setAudit(a.events ?? []);
    setReady(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addUser(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, role, access }),
    });
    setBusy(false);
    if (!res.ok) {
      setErr((await res.json().catch(() => ({}))).error ?? "Add failed");
      return;
    }
    setEmail("");
    setAccess("all");
    setRole("user");
    void load();
  }

  async function patch(u: User, body: Partial<User>) {
    await fetch(`/api/admin/users/${encodeURIComponent(u.email)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    void load();
  }

  async function revoke(c: Cred) {
    if (!confirm(`${t("Revoke passkey")}: "${c.device_name}" — ${c.email}? ${t("That device will have to register again.")}`)) return;
    await fetch("/api/admin/credentials", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: c.email, credential_id: c.credential_id }),
    });
    void load();
  }

  const activeCount = users.filter((u) => u.active).length;
  const full = activeCount >= MAX_ACTIVE_USERS;

  return (
    <div className="app">
      <header className="app-head">
        <div className="admin-head">
          <a href="/" className="icon-btn" aria-label="Back to documents"><Icon name="back" /></a>
          <h1>{t("Admin")}</h1>
          <LangToggle lang={lang} onToggle={toggle} />
          <span className="role-pill"><Icon name="shield" size={13} /> {t("Admin")}</span>
        </div>
      </header>

      <main className="app-body">
        {!ready ? (
          <p className="item-sub" style={{ padding: "1rem 0.25rem" }}>{t("Loading…")}</p>
        ) : (
          <>
            <SectionHead icon="users" title={t("Access")} right={<span className={`count-pill${full ? " full" : ""}`}>{activeCount} / {MAX_ACTIVE_USERS} {t("active")}</span>} />
            <p className="item-sub" style={{ whiteSpace: "normal", margin: "0 0.25rem 0.6rem" }}>
              {t("Only people added here can sign in. Each needs a Google account on the allow-list and a registered passkey.")}
            </p>

            {users.map((u) => (
              <div key={u.email} className="panel u-card">
                <div className="u-top">
                  <span className="u-email" style={{ flex: 1 }}>{u.email}</span>
                  <span className={`role-pill${u.role === "admin" ? "" : " user"}`}>{t(u.role)}</span>
                  <span className={`state-pill ${u.active ? "on" : "off"}`}>{u.active ? t("Active") : t("Disabled")}</span>
                </div>
                <div className="u-access">{t("Access")}: {u.access || "all"}</div>
                <div className="u-actions">
                  <button onClick={() => patch(u, { active: !u.active })} disabled={!u.active && full}>
                    {u.active ? t("Disable") : t("Enable")}
                  </button>
                  <button onClick={() => patch(u, { role: u.role === "admin" ? "user" : "admin" })}>
                    {u.role === "admin" ? t("Make user") : t("Make admin")}
                  </button>
                </div>
              </div>
            ))}

            <div className="panel">
              <form className="sheet-body" style={{ padding: 0, gap: "0.7rem" }} onSubmit={addUser}>
                <div className="field">
                  <label htmlFor="a-email">{t("Add a person")}</label>
                  <input id="a-email" type="email" placeholder="email@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={full} />
                </div>
                <div className="two-col">
                  <div className="field">
                    <label htmlFor="a-role">{t("Role")}</label>
                    <select id="a-role" value={role} onChange={(e) => setRole(e.target.value)} disabled={full}>
                      <option value="user">{t("User")}</option>
                      <option value="admin">{t("Admin")}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="a-access">{t("Access")}</label>
                    <select id="a-access" value={access} onChange={(e) => setAccess(e.target.value)} disabled={full}>
                      <option value="all">{t("All items")}</option>
                      <option value="bill">{t("Bills only")}</option>
                      <option value="file">{t("Files only")}</option>
                      <option value="id">{t("IDs & numbers")}</option>
                      <option value="note">{t("Notes only")}</option>
                    </select>
                  </div>
                </div>
                {full && <p className="item-sub" style={{ whiteSpace: "normal" }}>{t("All seats are in use — disable one before adding another.")}</p>}
                {err && <p className="err" style={{ color: "var(--danger)" }}>{t(err)}</p>}
                <button className="primary" type="submit" disabled={busy || full}>
                  <Icon name="plus" size={18} /> {busy ? t("Adding…") : t("Add user")}
                </button>
              </form>
            </div>

            <SectionHead icon="key" title={t("Registered passkeys")} right={<span className="count">{creds.length}</span>} />
            {creds.length === 0 ? (
              <p className="item-sub" style={{ padding: "0.25rem" }}>{t("No passkeys registered yet.")}</p>
            ) : (
              creds.map((c) => (
                <div key={c.credential_id} className="panel u-card">
                  <div className="u-top">
                    <span className="u-email" style={{ flex: 1 }}>{c.email}</span>
                    <span className="role-pill user">{c.device_name || t("device")}</span>
                  </div>
                  <div className="u-access">{t("Last used")} {c.last_used_at ? c.last_used_at.slice(0, 10) : "—"}</div>
                  <div className="u-actions">
                    <button className="danger" onClick={() => revoke(c)} style={{ border: "1px solid var(--line-2)" }}>{t("Revoke passkey")}</button>
                  </div>
                </div>
              ))
            )}

            <SectionHead icon="activity" title={t("Recent activity")} />
            {audit.length === 0 ? (
              <p className="item-sub" style={{ padding: "0.25rem" }}>{t("Nothing logged yet.")}</p>
            ) : (
              <div className="panel log">
                {audit.map((a, i) => (
                  <div key={i} className="log-row">
                    <span className="t">{a.ts?.slice(0, 16).replace("T", " ")}</span>
                    <span><span className="e">{a.event}</span> · {a.email}{a.detail ? ` · ${a.detail}` : ""}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
