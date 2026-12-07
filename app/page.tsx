"use client";
import { useCallback, useEffect, useState } from "react";

type Doc = {
  id: string;
  title: string;
  folder: string;
  type: string;
  content: string;
  tags: string[];
  starred: boolean;
  done: boolean;
  is_private: boolean;
  drive_file_id: string | null;
  drive_mime: string | null;
};

export default function Home() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [role, setRole] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");

  // form
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [content, setContent] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    const s = await fetch("/api/auth/session").then((r) => r.json());
    if (!s.authenticated) {
      location.href = s.stage === "google_ok" ? "/unlock" : "/login";
      return;
    }
    setRole(s.role);
    const r = await fetch("/api/docs");
    if (!r.ok) {
      setErr("Failed to load documents");
      setLoading(false);
      return;
    }
    setDocs((await r.json()).docs);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const meta = {
      title,
      folder,
      content,
      is_private: isPrivate,
      type: file ? "file" : "note",
    };
    let res: Response;
    if (file) {
      const fd = new FormData();
      fd.append("meta", JSON.stringify(meta));
      fd.append("file", file);
      res = await fetch("/api/docs", { method: "POST", body: fd });
    } else {
      res = await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(meta),
      });
    }
    if (!res.ok) {
      setErr((await res.json().catch(() => ({}))).error ?? "Create failed");
      return;
    }
    setTitle("");
    setFolder("");
    setContent("");
    setIsPrivate(false);
    setFile(null);
    void load();
  }

  async function toggle(d: Doc, field: "starred" | "done") {
    await fetch(`/api/docs/${d.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [field]: !d[field] }),
    });
    void load();
  }

  async function remove(d: Doc) {
    if (!confirm(`Delete "${d.title}"?`)) return;
    await fetch(`/api/docs/${d.id}`, { method: "DELETE" });
    void load();
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.href = "/login";
  }

  const shown = docs.filter((d) => {
    if (!q) return true;
    const hay = `${d.title} ${d.folder} ${d.tags.join(" ")} ${d.content}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  if (loading) return <p>Loading…</p>;

  return (
    <div>
      <div className="row">
        <h1 className="grow">Pocket Docs</h1>
        {role === "admin" && <a href="/admin">Admin</a>}
        <button onClick={logout}>Sign out</button>
      </div>

      <input className="grow" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%" }} />

      <h2>Add</h2>
      <form className="stack" onSubmit={create}>
        <input placeholder="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
        <input placeholder="Folder (optional)" value={folder} onChange={(e) => setFolder(e.target.value)} />
        <textarea placeholder="Notes / content" rows={3} value={content} onChange={(e) => setContent(e.target.value)} />
        <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <label className="row">
          <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /> Private (only me)
        </label>
        {err && <p className="err">{err}</p>}
        <button className="primary" type="submit">Save</button>
      </form>

      <h2>Documents ({shown.length})</h2>
      {shown.map((d) => (
        <div key={d.id} className="card">
          <div className="row">
            <strong className="grow">
              {d.starred ? "★ " : ""}
              {d.title}
            </strong>
            {d.is_private && <span className="muted">private</span>}
          </div>
          <div className="muted">
            {d.folder || "—"} · {d.type}
            {d.tags.length ? ` · ${d.tags.join(", ")}` : ""}
          </div>
          {d.content && <p style={{ whiteSpace: "pre-wrap" }}>{d.content}</p>}
          <div className="row">
            {d.drive_file_id && (
              <a href={`/api/docs/${d.id}/file`} target="_blank" rel="noreferrer">
                Open file
              </a>
            )}
            <button onClick={() => toggle(d, "starred")}>{d.starred ? "Unstar" : "Star"}</button>
            <button onClick={() => toggle(d, "done")}>{d.done ? "Undone" : "Done"}</button>
            <button className="danger" onClick={() => remove(d)}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  );
}
