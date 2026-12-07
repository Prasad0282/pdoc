"use client";
import { useCallback, useEffect, useState } from "react";

type User = { email: string; role: string; display_name: string; access: string; active: boolean };
type Cred = { email: string; credential_id: string; device_name: string; last_used_at: string };
type AuditRow = { ts: string; email: string; event: string; detail: string };

export default function Admin() {
  const [users, setUsers] = useState<User[]>([]);
  const [creds, setCreds] = useState<Cred[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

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
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, role, access }),
    });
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
    if (!confirm(`Revoke ${c.device_name} passkey for ${c.email}?`)) return;
    await fetch("/api/admin/credentials", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: c.email, credential_id: c.credential_id }),
    });
    void load();
  }

  if (!ready) return <p>Loading…</p>;

  return (
    <div>
      <div className="row">
        <h1 className="grow">Admin</h1>
        <a href="/">← Documents</a>
      </div>

      <h2>Add user (max 3 active)</h2>
      <form className="stack" onSubmit={addUser}>
        <input type="email" placeholder="email@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="access: all, or folders/types comma-separated" value={access} onChange={(e) => setAccess(e.target.value)} />
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="user">user</option>
          <option value="admin">admin</option>
        </select>
        {err && <p className="err">{err}</p>}
        <button className="primary" type="submit">Add</button>
      </form>

      <h2>Users</h2>
      {users.map((u) => (
        <div key={u.email} className="card">
          <div className="row">
            <strong className="grow">{u.email}</strong>
            <span className="muted">{u.role}</span>
            <span className="muted">{u.active ? "active" : "disabled"}</span>
          </div>
          <div className="muted">access: {u.access}</div>
          <div className="row">
            <button onClick={() => patch(u, { active: !u.active })}>{u.active ? "Disable" : "Enable"}</button>
            <button onClick={() => patch(u, { role: u.role === "admin" ? "user" : "admin" })}>
              Make {u.role === "admin" ? "user" : "admin"}
            </button>
          </div>
        </div>
      ))}

      <h2>Registered passkeys</h2>
      {creds.length === 0 && <p className="muted">None yet.</p>}
      {creds.map((c) => (
        <div key={c.credential_id} className="card row">
          <span className="grow">
            {c.email} · {c.device_name} <span className="muted">(last used {c.last_used_at?.slice(0, 10)})</span>
          </span>
          <button className="danger" onClick={() => revoke(c)}>Revoke</button>
        </div>
      ))}

      <h2>Recent activity</h2>
      {audit.map((a, i) => (
        <div key={i} className="muted">
          {a.ts?.slice(0, 19).replace("T", " ")} · {a.email} · <strong>{a.event}</strong> {a.detail}
        </div>
      ))}
    </div>
  );
}
