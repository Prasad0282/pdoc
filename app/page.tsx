"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useLang } from "./i18n";
import { LangToggle } from "./LangToggle";
import { docsUnderPath, rewriteUnder, isSelfOrDescendant } from "@/lib/folders";

// Scanner pulls in opencv + jsPDF — load it only when opened, never on the fast main path.
const Scanner = dynamic(() => import("./scanner"), { ssr: false });

// ---------------------------------------------------------------- types
type Doc = {
  id: string;
  created_at: string;
  owner_email: string;
  folder: string;
  type: string;
  title: string;
  content: string;
  amount: number | null;
  due_date: string | null;
  drive_file_id: string | null;
  drive_url: string | null;
  drive_mime: string | null;
  drive_size: number | null;
  starred: boolean;
  tags: string[];
  color: string;
  done: boolean;
  is_private: boolean;
};
type Tab = "home" | "calendar" | "vault";

// ---------------------------------------------------------------- helpers
const TYPES = [
  { id: "bill", label: "Bill", emoji: "🧾" },
  { id: "file", label: "File", emoji: "📄" },
  { id: "id", label: "ID / Number", emoji: "🔖" },
  { id: "note", label: "Note", emoji: "🗒️" },
] as const;
const typeMeta = (t: string) => TYPES.find((x) => x.id === t) ?? { id: t, label: t || "Note", emoji: "🗒️" };
const FILTERS = [["all", "All"], ["bill", "Bills"], ["file", "Files"], ["id", "IDs"], ["note", "Notes"]] as const;

const fileSize = (n: number | null) =>
  n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

const money = (n: number | null) =>
  n == null
    ? ""
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: n % 1 ? 2 : 0,
      }).format(n);

const DAY = 86400000;
const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function parseDate(s: string | null): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function daysUntil(s: string | null): number | null {
  const d = parseDate(s);
  return d ? Math.round((d.getTime() - startOfToday().getTime()) / DAY) : null;
}
const fmtDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
// Added-on date + time for item rows (drops the year when it's this year).
const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};
// The calendar/day a doc belongs to: its due date, or the day it was added.
const dayKeyOf = (d: Doc) => (d.due_date || d.created_at || "").slice(0, 10);
const SORTS = [["new", "Newest"], ["old", "Oldest"], ["name", "Name"], ["due", "Due date"]] as const;
const sortDocs = (list: Doc[], by: string): Doc[] => {
  const s = list.slice();
  if (by === "old") s.sort((a, b) => a.created_at.localeCompare(b.created_at));
  else if (by === "name") s.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  else if (by === "due") s.sort((a, b) => (a.due_date || "9999-99-99").localeCompare(b.due_date || "9999-99-99"));
  else s.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return s;
};
function dueInfo(s: string | null): { label: string; cls: string; overdue: boolean } | null {
  const n = daysUntil(s);
  if (n == null) return null;
  if (n < 0) return { label: `${-n}d overdue`, cls: "due-over", overdue: true };
  if (n === 0) return { label: "Today", cls: "due-soon", overdue: false };
  if (n === 1) return { label: "Tomorrow", cls: "due-soon", overdue: false };
  if (n <= 7) return { label: `In ${n} days`, cls: "due-soon", overdue: false };
  return { label: fmtDate(parseDate(s)!), cls: "due-ok", overdue: false };
}
const byDue = (a: Doc, b: Doc) => (a.due_date ?? "").localeCompare(b.due_date ?? "");

async function copyText(text: string, toast: (m: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Couldn't copy");
  }
}
async function shareDoc(d: Doc, toast: (m: string) => void) {
  // Shares the signed-in link (auth-gated — only the allowed users can open it) or the text itself.
  const fileUrl = d.drive_file_id ? `${location.origin}/api/docs/${d.id}/file` : null;
  const payload = fileUrl
    ? { title: d.title, text: d.title, url: fileUrl }
    : { title: d.title, text: [d.title, d.content].filter(Boolean).join("\n") };
  try {
    if (navigator.share) await navigator.share(payload);
    else {
      await navigator.clipboard.writeText(fileUrl ?? payload.text);
      toast("Link copied");
    }
  } catch {
    /* user dismissed the share sheet */
  }
}

// Tap the 3-dots (or long-press / right-click) a row/tile → opens the actions sheet for that doc.
type RowActionsCtx = {
  openId: string | null;
  toggle: (id: string) => void;
};
const RowActions = createContext<RowActionsCtx | null>(null);

// Soft "recycle bin": a reserved tag marks an item as binned (no Sheet schema change).
// Binned items are filtered out of every view; restore removes the tag.
// ponytail: no auto-purge yet — a Bin view + 30-day cleanup is the follow-up.
const BIN_TAG = "__bin";
const isBinned = (d: Doc) => d.tags.includes(BIN_TAG);

// i18n: the dictionary + language hook live in ./i18n (shared with /login and /admin).
// Child components read `t` from this context; App sources it from useLang() and provides it.
const Lang = createContext<(s: string) => string>((s) => s);
const useT = () => useContext(Lang);

// ---------------------------------------------------------------- folders
// Folders are real objects stored as marker docs (type "folder"): title = leaf name,
// folder = parent path. An item's `folder` is the full "/"-joined path of its folder.
const folderPathOf = (d: Doc) => (d.folder ? `${d.folder}/${d.title}` : d.title);

type FolderNode = { path: string; name: string; folders: FolderNode[]; items: Doc[] };

function buildTree(docs: Doc[]): FolderNode {
  const paths = new Set<string>();
  const items: Doc[] = [];
  for (const d of docs) {
    if (d.type === "folder") paths.add(folderPathOf(d));
    else {
      items.push(d);
      if (d.folder) paths.add(d.folder);
    }
  }
  // make sure every ancestor path exists so nesting always renders
  for (const p of [...paths]) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) paths.add(parts.slice(0, i).join("/"));
  }
  const root: FolderNode = { path: "", name: "", folders: [], items: [] };
  const byPath = new Map<string, FolderNode>([["", root]]);
  for (const p of [...paths].sort()) {
    const parts = p.split("/");
    const node: FolderNode = { path: p, name: parts.at(-1) ?? p, folders: [], items: [] };
    byPath.set(p, node);
    (byPath.get(parts.slice(0, -1).join("/")) ?? root).folders.push(node);
  }
  for (const it of items) (byPath.get(it.folder) ?? root).items.push(it);
  return root;
}

// Every folder path that exists, for the move picker and the composer's folder list.
function allFolderPaths(docs: Doc[]): string[] {
  const paths = new Set<string>();
  for (const d of docs) {
    const p = d.type === "folder" ? folderPathOf(d) : d.folder;
    if (!p) continue;
    const parts = p.split("/");
    for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join("/"));
  }
  return [...paths].sort();
}

// ---------------------------------------------------------------- icons
function Icon({ name, size = 24 }: { name: string; size?: number }) {
  const p: Record<string, string> = {
    home: "M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5",
    calendar: "M7 3v3m10-3v3M4 8h16M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z",
    vault: "M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5Zm10 7h3M14 9h3M8 8.5h2.5v3H8z",
    plus: "M12 5v14M5 12h14",
    search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm10 2-4.3-4.3",
    lock: "M7 10V8a5 5 0 0 1 10 0v2m-11 0h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z",
    copy: "M9 9V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-4M4 10a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9Z",
    check: "M5 12.5 10 17l9-10",
    trash: "M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0v13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V7",
    close: "M6 6l12 12M18 6 6 18",
    file: "M13 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8l-5-5Zm0 0v5h5",
    "chevron-left": "M15 6l-6 6 6 6",
    "chevron-right": "M9 6l6 6-6 6",
    gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8-3-2 .5.8 2-1.7 1.7-2-.8-.6 2h-2.4l-.5-2-2 .8-1.7-1.7.8-2L3 12.6V10l2-.5-.8-2L5.9 5.8l2 .8.6-2h2.4l.5 2 2-.8 1.7 1.7-.8 2 2 .5V12Z",
    logout: "M15 12H4m0 0 3.5-3.5M4 12l3.5 3.5M14 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4",
    pencil: "M4 20h4l10-10-4-4L4 16v4ZM14 6l4 4",
    scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16",
    camera: "M4 8a1 1 0 0 1 1-1h2l1.2-1.6a1 1 0 0 1 .8-.4h6a1 1 0 0 1 .8.4L18 7h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8Zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
    upload: "M12 15V4m0 0-4 4m4-4 4 4M5 15v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3",
    folder: "M4 7a1 1 0 0 1 1-1h4l2 2h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7Z",
    share: "M12 15V4m0 0-3.5 3.5M12 4l3.5 3.5M6 12H5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1h-1",
    eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
    refresh: "M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5",
    sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0-5v2m0 16v2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M2 12h2m16 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
    moon: "M20 14.5A8 8 0 0 1 9.5 4 7 7 0 1 0 20 14.5Z",
    download: "M12 4v10m0 0-4-4m4 4 4-4M5 16v2a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2",
    move: "M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3",
    "chevron-r": "M9 6l6 6-6 6",
    rows: "M4 6h16M4 12h16M4 18h16",
    grid: "M4 5h6v6H4zM14 5h6v6h-6zM4 13h6v6H4zM14 13h6v6h-6z",
    filter: "M4 5h16l-6 7v5l-4 2v-7L4 5Z",
    sort: "M8 4v16m0 0-3-3m3 3 3-3M16 20V4m0 0-3 3m3-3 3 3",
    info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.3h.01M12 10.5v5.4",
    users: "M9 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM3 19.5v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1M16 5.1a2.7 2.7 0 0 1 0 5.3M17 14.2a4 4 0 0 1 4 4v1.3",
  };
  const fill: Record<string, string> = {
    "star-fill": "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z",
    dots: "M12 5a1.7 1.7 0 1 0 0 3.4A1.7 1.7 0 0 0 12 5Zm0 5.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Zm0 5.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z",
  };
  if (name in fill)
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d={fill[name]} />
      </svg>
    );
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={p[name] ?? ""} />
    </svg>
  );
}

// ---------------------------------------------------------------- shared row
function ItemRow({ d, onOpen }: { d: Doc; onOpen: (d: Doc) => void }) {
  const t = useT();
  const tm = typeMeta(d.type);
  const due = dueInfo(d.due_date);
  const sub = [t(tm.label), d.folder, fmtWhen(d.created_at)].filter(Boolean).join(" · ");
  const ra = useContext(RowActions);
  const isImg = !!d.drive_mime?.startsWith("image/") && !!d.drive_file_id;
  const [imgOk, setImgOk] = useState(true);
  const canCopy = !!d.content && !d.drive_file_id;
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const startHold = () => {
    fired.current = false;
    timer.current = window.setTimeout(() => {
      fired.current = true;
      navigator.vibrate?.(8);
      ra?.toggle(d.id);
    }, 450);
  };
  const cancelHold = () => window.clearTimeout(timer.current);
  return (
    <div className="item-wrap">
    <div
      className="item"
      role="button"
      tabIndex={0}
      onClick={() => {
        if (fired.current) {
          fired.current = false; // long-press already handled it
          return;
        }
        onOpen(d);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(d);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        ra?.toggle(d.id);
      }}
      onTouchStart={startHold}
      onTouchEnd={cancelHold}
      onTouchMove={cancelHold}
    >
      {isImg && imgOk ? (
        <img className="item-thumb" src={`/api/docs/${d.id}/file`} alt="" loading="lazy" onError={() => setImgOk(false)} />
      ) : (
        <span className="item-emoji" aria-hidden>{tm.emoji}</span>
      )}
      <span className="item-main">
        <span className="item-title">
          {d.starred && <span className="star"><Icon name="star-fill" size={14} /></span>}
          <span className="name">{d.title}</span>
          {d.is_private && <span className="lock"><Icon name="lock" size={13} /></span>}
        </span>
        {sub && <span className="item-sub">{sub}</span>}
      </span>
      <span className="item-right">
        {d.amount != null && <span className="amount">{money(d.amount)}</span>}
        {d.done ? (
          <span className="badge paid">{t(d.type === "bill" ? "Paid" : "Done")}</span>
        ) : (
          due && <span className={`badge ${due.cls}`}>{t(due.label)}</span>
        )}
      </span>
      {canCopy && (
        <button
          className={`item-copy${copied ? " ok" : ""}`}
          aria-label="Copy value"
          onClick={(e) => {
            e.stopPropagation();
            navigator.clipboard?.writeText(d.content).then(() => {
              setCopied(true);
              navigator.vibrate?.(6);
              window.setTimeout(() => setCopied(false), 1200);
            }).catch(() => {});
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={16} />
        </button>
      )}
      {ra && (
        <button
          className={`item-dots${ra.openId === d.id ? " on" : ""}`}
          aria-label="Actions"
          aria-expanded={ra.openId === d.id}
          onClick={(e) => {
            e.stopPropagation();
            ra.toggle(d.id);
          }}
        >
          <Icon name="dots" size={18} />
        </button>
      )}
    </div>
    </div>
  );
}

// ---------------------------------------------------------------- HOME
function HomeView({
  docs,
  flat,
  flatTitle,
  onOpen,
  onAdd,
}: {
  docs: Doc[];
  flat?: boolean;
  flatTitle?: string;
  onOpen: (d: Doc) => void;
  onAdd: () => void;
}) {
  const t = useT();

  if (docs.length === 0)
    return flat ? (
      <div className="empty">
        <div className="big">🔍</div>
        <h2>{flatTitle}</h2>
        <p>{t("No matches")}</p>
      </div>
    ) : (
      <div className="empty">
        <div className="big">🗂️</div>
        <h2>{t("Your pocket vault is empty")}</h2>
        <p>{t("Save a bill, a file, or an ID you need to find fast.")}</p>
        <p style={{ marginTop: "1rem" }}>
          <button className="primary" onClick={onAdd}>{t("Add your first item")}</button>
        </p>
      </div>
    );

  // A type filter is active → one flat, globally-sorted list instead of the home sections.
  if (flat) return <Section title={flatTitle ?? ""} items={docs} onOpen={onOpen} />;

  const open = docs.filter((d) => d.due_date && !d.done);
  const overdue = open.filter((d) => (daysUntil(d.due_date) ?? 0) < 0).sort(byDue);
  const soon = open
    .filter((d) => {
      const n = daysUntil(d.due_date) ?? 999;
      return n >= 0 && n <= 7;
    })
    .sort(byDue);
  const flagged = new Set([...overdue, ...soon].map((d) => d.id));
  const starred = docs.filter((d) => d.starred && !flagged.has(d.id));
  const recent = docs.filter((d) => !flagged.has(d.id) && !d.starred).slice(0, 8);

  const dueSum = [...overdue, ...soon].reduce((s, d) => s + (d.amount ?? 0), 0);

  return (
    <>
      {(overdue.length > 0 || soon.length > 0) && (
        <div className="summary">
          <div className={`stat${overdue.length ? " alert" : ""}`}>
            <div className="k">{t("Overdue")}</div>
            <div className="v">{overdue.length}</div>
          </div>
          <div className="stat">
            <div className="k">{t("Due this week")}</div>
            <div className="v">{dueSum > 0 ? money(dueSum) : soon.length + overdue.length}</div>
          </div>
        </div>
      )}

      <Section title={t("Overdue")} items={overdue} onOpen={onOpen} />
      <Section title={t("Due soon")} items={soon} onOpen={onOpen} />
      <Section title={t("Starred")} items={starred} onOpen={onOpen} />
      <Section title={t("Recent")} items={recent} onOpen={onOpen} />
    </>
  );
}

function Section({ title, items, onOpen }: { title: string; items: Doc[]; onOpen: (d: Doc) => void }) {
  if (items.length === 0) return null;
  return (
    <>
      <div className="section">
        <h2>{title}</h2>
        <span className="count">{items.length}</span>
      </div>
      <div className="list">
        {items.map((d) => (
          <ItemRow key={d.id} d={d} onOpen={onOpen} />
        ))}
      </div>
    </>
  );
}

// compact bottom-sheet picker — one option per row, current one checked (Type / Sort)
function OptionSheet({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: readonly (readonly [string, string])[];
  value: string;
  onPick: (v: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="sheet-body">
        <div className="action-list compact">
          {options.map(([id, label]) => (
            <button
              key={id}
              className="action-row"
              aria-pressed={value === id}
              onClick={() => {
                onPick(id);
                onClose();
              }}
            >
              <span style={{ flex: 1, textAlign: "left" }}>{t(label)}</span>
              {value === id && <Icon name="check" size={18} />}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- CALENDAR
function CalendarView({ items, onOpen, onMove }: { items: Doc[]; onOpen: (d: Doc) => void; onMove: (d: Doc) => void }) {
  const t = useT();
  const today = startOfToday();
  const [cur, setCur] = useState(() => ({ y: today.getFullYear(), m: today.getMonth() }));
  const [pop, setPop] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const map: Record<string, Doc[]> = {};
    for (const d of items) {
      const k = dayKeyOf(d); // due date, else the day it was added
      if (!k) continue;
      (map[k] ??= []).push(d);
    }
    return map;
  }, [items]);

  const first = new Date(cur.y, cur.m, 1).getDay();
  const days = new Date(cur.y, cur.m + 1, 0).getDate();
  const todayKey = keyOf(today.getFullYear(), today.getMonth(), today.getDate());
  const monthName = new Date(cur.y, cur.m, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  const monthTotal = items.reduce((s, d) => {
    const dt = parseDate(d.due_date);
    return dt && dt.getFullYear() === cur.y && dt.getMonth() === cur.m ? s + (d.amount ?? 0) : s;
  }, 0);

  const move = (delta: number) => {
    const d = new Date(cur.y, cur.m + delta, 1);
    setCur({ y: d.getFullYear(), m: d.getMonth() });
  };

  const popItems = pop ? (byDay[pop] ?? []).slice().sort((a, b) => Number(a.done) - Number(b.done)) : [];
  const popDate = pop ? parseDate(pop) : null;

  return (
    <>
      <div className="cal-head">
        <button className="icon-btn" onClick={() => move(-1)} aria-label="Previous month"><Icon name="chevron-left" /></button>
        <div className="m">{monthName}</div>
        <button className="icon-btn" onClick={() => move(1)} aria-label="Next month"><Icon name="chevron-right" /></button>
      </div>

      <div className="cal-dow">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="cal-grid">
        {Array.from({ length: first }).map((_, i) => (
          <span key={`e${i}`} className="cal-cell empty" />
        ))}
        {Array.from({ length: days }).map((_, i) => {
          const day = i + 1;
          const k = keyOf(cur.y, cur.m, day);
          const dayItems = byDay[k] ?? [];
          const over = dayItems.some((d) => !d.done && (daysUntil(d.due_date) ?? 0) < 0);
          return (
            <button key={k} className={`cal-cell${k === todayKey ? " today" : ""}${over ? " has-over" : ""}`} onClick={() => setPop(k)}>
              <span className="cal-num">{day}</span>
              {dayItems.length > 0 && (
                <span className="cal-marks" aria-hidden>
                  {dayItems.slice(0, 3).map((d) => (
                    <span key={d.id} className="cal-emoji">{typeMeta(d.type).emoji}</span>
                  ))}
                  {dayItems.length > 3 && <span className="cal-more">+{dayItems.length - 3}</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {monthTotal > 0 && (
        <div className="section" style={{ marginTop: "1rem" }}>
          <h2>{t("Due this month")}</h2>
          <span className="count amount">{money(monthTotal)}</span>
        </div>
      )}

      {pop && (
        <Sheet
          title={popDate ? popDate.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" }) : "Day"}
          onClose={() => setPop(null)}
        >
          <div className="sheet-body">
            {popItems.length === 0 ? (
              <p className="item-sub" style={{ whiteSpace: "normal" }}>{t("Nothing on this day.")}</p>
            ) : (
              <div className="day-list">
                {popItems.map((d) => (
                  <div className="day-row" key={d.id}>
                    <button className="day-main" onClick={() => { setPop(null); onOpen(d); }}>
                      <span className="item-emoji" aria-hidden>{typeMeta(d.type).emoji}</span>
                      <span className="day-txt">
                        <span className="day-name">{d.title}</span>
                        <span className="day-path"><Icon name="folder" size={12} /> {d.folder || t("Root")}</span>
                      </span>
                      {d.amount != null && <span className="amount">{money(d.amount)}</span>}
                    </button>
                    <button className="icon-btn" onClick={() => onMove(d)} aria-label="Move"><Icon name="move" size={20} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </>
  );
}

// ---------------------------------------------------------------- VAULT
// one tile in the Drive-style grid
function GridTile({ d, onOpen }: { d: Doc; onOpen: (d: Doc) => void }) {
  const tm = typeMeta(d.type);
  const ra = useContext(RowActions);
  const isImg = !!d.drive_mime?.startsWith("image/") && !!d.drive_file_id;
  const [imgOk, setImgOk] = useState(true);
  return (
    <div
      className="gcell"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(d)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(d); } }}
      onContextMenu={(e) => { e.preventDefault(); ra?.toggle(d.id); }}
    >
      <span className="gthumb">
        {isImg && imgOk ? (
          <img src={`/api/docs/${d.id}/file`} alt="" loading="lazy" onError={() => setImgOk(false)} />
        ) : (
          <span className="gemoji" aria-hidden>{tm.emoji}</span>
        )}
        {d.starred && <span className="gstar"><Icon name="star-fill" size={12} /></span>}
        {d.is_private && <span className="glock"><Icon name="lock" size={12} /></span>}
      </span>
      <span className="gname">{d.title}</span>
      {ra && (
        <button className={`gdots${ra.openId === d.id ? " on" : ""}`} aria-label="Actions" aria-expanded={ra.openId === d.id} onClick={(e) => { e.stopPropagation(); ra.toggle(d.id); }}>
          <Icon name="dots" size={16} />
        </button>
      )}
    </div>
  );
}

function VaultView({ docs, onOpen, onNewFolder, onFolderMenu }: { docs: Doc[]; onOpen: (d: Doc) => void; onNewFolder: () => void; onFolderMenu: (path: string) => void }) {
  const t = useT();
  const root = useMemo(() => buildTree(docs), [docs]);
  const [view, setView] = useState<"list" | "grid">("list");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [path, setPath] = useState(""); // current folder in grid view
  const toggle = (p: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  const renderNode = (node: FolderNode, depth: number): ReactNode => (
    <>
      {node.folders.map((f) => {
        const isOpen = open.has(f.path);
        const count = f.items.length + f.folders.length;
        return (
          <div key={`f:${f.path}`}>
            <div className="tree-folder-row">
              <button
                className="tree-folder"
                style={{ paddingLeft: `${depth * 1.15 + 0.35}rem` }}
                aria-expanded={isOpen}
                onClick={() => toggle(f.path)}
              >
                <span className={`tree-twist${isOpen ? " open" : ""}`} aria-hidden><Icon name="chevron-r" size={16} /></span>
                <span className="tree-fico"><Icon name="folder" size={19} /></span>
                <span className="tree-name">{f.name}</span>
                <span className="tree-count">{count || t("empty")}</span>
              </button>
              <button className="tree-fdots" aria-label="Folder actions" onClick={() => onFolderMenu(f.path)}>
                <Icon name="dots" size={18} />
              </button>
            </div>
            {isOpen && renderNode(f, depth + 1)}
          </div>
        );
      })}
      {node.items.map((d) => (
        <div key={d.id} className="tree-item" style={{ paddingLeft: `${depth * 1.15}rem` }}>
          <ItemRow d={d} onOpen={onOpen} />
        </div>
      ))}
    </>
  );

  // grid view walks to the node at `path`; falls back to root if that folder is gone
  const nodeAt = (p: string): FolderNode => {
    let n: FolderNode | undefined = root;
    for (const part of p ? p.split("/") : []) n = n?.folders.find((f) => f.name === part);
    return n ?? root;
  };
  const cur = nodeAt(path);
  const crumbs = path ? path.split("/") : [];

  const empty = root.folders.length === 0 && root.items.length === 0;
  return (
    <>
      <div className="vault-bar">
        <button className="chip" onClick={onNewFolder}><Icon name="folder" size={15} /> {t("New folder")}</button>
        <div className="lang-toggle" role="group" aria-label="View">
          <button aria-pressed={view === "list"} aria-label="List view" onClick={() => setView("list")}><Icon name="rows" size={17} /></button>
          <button aria-pressed={view === "grid"} aria-label="Grid view" onClick={() => setView("grid")}><Icon name="grid" size={16} /></button>
        </div>
      </div>
      {empty ? (
        <div className="empty">
          <div className="big">🗂️</div>
          <h2>{t("No folders yet")}</h2>
          <p>{t("Create a folder or add an item to get started.")}</p>
        </div>
      ) : view === "list" ? (
        <div className="tree">{renderNode(root, 0)}</div>
      ) : (
        <div className="gvault">
          <div className="gcrumb">
            <button onClick={() => setPath("")} aria-current={!path || undefined}>{t("Root")}</button>
            {crumbs.map((part, i) => (
              <span key={i} className="gcrumb-seg">
                <span className="gsep" aria-hidden>/</span>
                <button onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))} aria-current={i === crumbs.length - 1 || undefined}>{part}</button>
              </span>
            ))}
          </div>
          {cur.folders.length === 0 && cur.items.length === 0 ? (
            <p className="gempty">{t("empty")}</p>
          ) : (
            <div className="ggrid">
              {cur.folders.map((f) => (
                <div
                  key={`f:${f.path}`}
                  className="gcell gfolder"
                  role="button"
                  tabIndex={0}
                  onClick={() => setPath(f.path)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPath(f.path); } }}
                >
                  <span className="gthumb"><Icon name="folder" size={30} /></span>
                  <span className="gname">{f.name}</span>
                  <span className="gcount">{f.items.length + f.folders.length || t("empty")}</span>
                  <button className="gdots" aria-label="Folder actions" onClick={(e) => { e.stopPropagation(); onFolderMenu(f.path); }}>
                    <Icon name="dots" size={16} />
                  </button>
                </div>
              ))}
              {cur.items.map((d) => <GridTile key={d.id} d={d} onOpen={onOpen} />)}
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- COMPOSER (add / edit)
function Composer({
  existing,
  init,
  folders,
  onClose,
  onSaved,
}: {
  existing: Doc | null;
  init?: { file?: File; type?: string; folder?: string; title?: string };
  folders: string[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const t = useT();
  const [type, setType] = useState(
    existing?.type && existing.type !== "file" ? existing.type : existing ? "file" : init?.type ?? "bill",
  );
  const [title, setTitle] = useState(existing?.title ?? init?.title ?? "");
  const [amount, setAmount] = useState(existing?.amount != null ? String(existing.amount) : "");
  const [due, setDue] = useState(existing?.due_date?.slice(0, 10) ?? "");
  const [folder, setFolder] = useState(existing?.folder ?? init?.folder ?? "");
  const [content, setContent] = useState(existing?.content ?? "");
  const [tags, setTags] = useState(existing?.tags.join(", ") ?? "");
  const [isPrivate, setIsPrivate] = useState(existing?.is_private ?? false);
  const [starred, setStarred] = useState(existing?.starred ?? false);
  const [file, setFile] = useState<File | null>(init?.file ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const valueLabel = type === "id" ? "Value / number" : type === "bill" ? "Notes (optional)" : "Notes";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErr(null);
    const meta = {
      type,
      title: title.trim(),
      folder: folder.trim(),
      content,
      amount: amount.trim() === "" ? null : Number(amount),
      due_date: due || null,
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      is_private: isPrivate,
      starred,
    };
    if (meta.amount != null && !Number.isFinite(meta.amount)) {
      setErr("Amount must be a number.");
      setBusy(false);
      return;
    }
    try {
      let res: Response;
      if (existing) {
        res = await fetch(`/api/docs/${existing.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(meta),
        });
      } else if (file) {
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
        const msg = (await res.json().catch(() => ({})))?.error ?? "Couldn't save.";
        setErr(msg);
        setBusy(false);
        return;
      }
      onSaved(existing ? "Saved" : "Added");
    } catch {
      setErr("Network error.");
      setBusy(false);
    }
  }

  return (
    <Sheet title={existing ? t("Edit item") : t("New item")} onClose={onClose}>
      <form className="sheet-body" onSubmit={save}>
        {!existing && (
          <div className="seg" role="group" aria-label="Type">
            {TYPES.map((ty) => (
              <button key={ty.id} type="button" aria-pressed={type === ty.id} onClick={() => setType(ty.id)}>
                {ty.emoji} {t(ty.label)}
              </button>
            ))}
          </div>
        )}

        <div className="field">
          <label htmlFor="c-title">{t("Title")}</label>
          <input id="c-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("e.g. Electricity bill")} required autoFocus />
        </div>

        <div className="two-col">
          <div className="field">
            <label htmlFor="c-amt">{t("Amount (₹)")}</label>
            <input id="c-amt" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
          </div>
          <div className="field">
            <label htmlFor="c-due">{t("Due date")}</label>
            <input id="c-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
        </div>

        <div className="field">
          <label htmlFor="c-val">{t(valueLabel)}</label>
          <textarea id="c-val" value={content} onChange={(e) => setContent(e.target.value)} rows={type === "id" ? 2 : 3} placeholder={type === "id" ? t("Paste the number / ID / value") : t("Notes…")} />
        </div>

        <div className="two-col">
          <div className="field">
            <label htmlFor="c-folder">{t("Folder")}</label>
            <input id="c-folder" list="folders" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={t("Optional")} />
            <datalist id="folders">
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label htmlFor="c-tags">{t("Tags")}</label>
            <input id="c-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("comma, separated")} />
          </div>
        </div>

        {!existing && (
          <div className="field">
            <label>{t("Attach file")}</label>
            {file && <div className="item-sub" style={{ whiteSpace: "normal" }}>📎 {file.name}</div>}
            <button type="button" className="file-btn" onClick={() => fileInput.current?.click()}>
              <Icon name="upload" size={18} /> {file ? t("Choose a different file") : t("Choose a file")}
            </button>
            <input ref={fileInput} type="file" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        )}

        <label className="switch-row">
          <span>★ {t("Star")}</span>
          <input type="checkbox" checked={starred} onChange={(e) => setStarred(e.target.checked)} />
        </label>
        <label className="switch-row">
          <span>🔒 {t("Private")}</span>
          <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
        </label>

        {err && <p className="err" style={{ color: "var(--danger)" }}>{t(err)}</p>}
        <button className="primary" type="submit" disabled={busy} style={{ marginTop: "0.25rem" }}>
          {busy ? t("Saving…") : existing ? t("Save changes") : t("Add item")}
        </button>
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------- DETAIL
function Detail({
  d,
  onClose,
  onEdit,
  onPatch,
  onDelete,
  toast,
}: {
  d: Doc;
  onClose: () => void;
  onEdit: () => void;
  onPatch: (body: Partial<Doc>) => void;
  onDelete: () => void;
  toast: (m: string) => void;
}) {
  const t = useT();
  const tm = typeMeta(d.type);
  const due = dueInfo(d.due_date);
  const fileUrl = d.drive_file_id ? `${location.origin}/api/docs/${d.id}/file` : null;
  const isImage = !!d.drive_mime?.startsWith("image/") && !!fileUrl;
  const [imgOk, setImgOk] = useState(true);
  return (
    <Sheet title={`${tm.emoji} ${t(tm.label)}`} onClose={onClose}>
      <div className="sheet-body">
        <div>
          <h2 style={{ fontSize: "1.3rem" }}>{d.title}</h2>
          <div className="item-sub" style={{ whiteSpace: "normal", marginTop: 4 }}>
            {[d.folder, d.tags.join(", ")].filter(Boolean).join(" · ") || t("No folder")}
          </div>
        </div>

        {fileUrl &&
          (isImage && imgOk ? (
            <a className="preview-img" href={fileUrl} target="_blank" rel="noreferrer">
              <img src={fileUrl} alt={d.title} onError={() => setImgOk(false)} />
            </a>
          ) : (
            <a className="preview-file" href={fileUrl} target="_blank" rel="noreferrer">
              <span className="preview-fico" aria-hidden>{tm.emoji}</span>
              <span className="preview-fmeta">
                <span className="preview-fname">{d.title}</span>
                <span className="preview-fsub">
                  {[d.drive_mime, fileSize(d.drive_size)].filter(Boolean).join(" · ") || t("View")}
                </span>
              </span>
              <span className="preview-fopen" aria-hidden><Icon name="eye" size={18} /></span>
            </a>
          ))}

        {(d.amount != null || due) && (
          <div className="row" style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
            {d.amount != null && <span className="amount" style={{ fontSize: "1.5rem" }}>{money(d.amount)}</span>}
            {d.done ? (
              <span className="badge paid">{t(d.type === "bill" ? "Paid" : "Done")}</span>
            ) : (
              due && <span className={`badge ${due.cls}`}>{t(due.label)}</span>
            )}
          </div>
        )}

        {d.content && (
          <div>
            <div className="value-box">{d.content}</div>
            <div className="copybar">
              <button onClick={() => copyText(d.content, toast)}><Icon name="copy" size={18} /> {t("Copy")}</button>
            </div>
          </div>
        )}

        <button className="primary" onClick={() => shareDoc(d, toast)} style={{ width: "100%" }}>
          <Icon name="share" size={18} /> {t("Share")}
        </button>

        <div className="two-col">
          <button onClick={() => onPatch({ starred: !d.starred })}>
            <Icon name={d.starred ? "star-fill" : "close"} size={16} /> {d.starred ? t("Unstar") : t("Star")}
          </button>
          <button onClick={() => onPatch({ done: !d.done })}>
            <Icon name="check" size={16} /> {d.done ? t("Mark unpaid") : d.type === "bill" ? t("Mark paid") : t("Mark done")}
          </button>
        </div>
        <div className="two-col">
          <button onClick={onEdit}><Icon name="pencil" size={16} /> {t("Edit")}</button>
          <button className="danger" onClick={onDelete}><Icon name="trash" size={16} /> {t("Delete")}</button>
        </div>
      </div>
    </Sheet>
  );
}

// 3-dot actions — a Drive-style bottom sheet. Manage access / Rename / View info open in-sheet.
function QuickActions({
  d,
  onClose,
  onPatch,
  onMove,
  onArchive,
  toast,
}: {
  d: Doc;
  onClose: () => void;
  onPatch: (body: Partial<Doc>) => void;
  onMove: (d: Doc) => void;
  onArchive: (d: Doc) => void;
  toast: (m: string) => void;
}) {
  const t = useT();
  const tm = typeMeta(d.type);
  const [view, setView] = useState<"menu" | "access" | "rename" | "info">("menu");
  const [name, setName] = useState(d.title);
  const run = (fn: () => void | Promise<void>) => async () => {
    await fn();
    onClose();
  };
  const tags = d.tags.filter((x) => x !== BIN_TAG);
  const title =
    view === "access" ? t("Manage access")
    : view === "rename" ? t("Rename")
    : view === "info" ? t("Information")
    : `${tm.emoji} ${d.title}`;

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="sheet-body">
        {view === "menu" && (
          <div className="action-list compact">
            <button className="action-row" onClick={run(() => shareDoc(d, toast))}>
              <span className="action-ico"><Icon name="share" size={22} /></span>
              <span className="lbl grow"><span>{t("Share")}</span></span>
            </button>
            <button className="action-row" onClick={() => setView("access")}>
              <span className="action-ico"><Icon name="users" size={22} /></span>
              <span className="lbl grow"><span>{t("Manage access")}</span></span>
              <span className="action-note">{d.is_private ? t("Private") : t("Shared")}</span>
              <Icon name="chevron-right" size={16} />
            </button>
            <button className="action-row" onClick={run(() => onPatch({ starred: !d.starred }))}>
              <span className="action-ico"><Icon name="star-fill" size={22} /></span>
              <span className="lbl grow"><span>{d.starred ? t("Remove from starred") : t("Add to starred")}</span></span>
            </button>
            <button className="action-row" onClick={() => { setName(d.title); setView("rename"); }}>
              <span className="action-ico"><Icon name="pencil" size={22} /></span>
              <span className="lbl grow"><span>{t("Rename")}</span></span>
            </button>
            <button className="action-row" onClick={run(() => onMove(d))}>
              <span className="action-ico"><Icon name="move" size={22} /></span>
              <span className="lbl grow"><span>{t("Move")}</span></span>
            </button>
            <button className="action-row" onClick={() => setView("info")}>
              <span className="action-ico"><Icon name="info" size={22} /></span>
              <span className="lbl grow"><span>{t("View information")}</span></span>
              <Icon name="chevron-right" size={16} />
            </button>
            <button className="action-row" onClick={run(() => onArchive(d))}>
              <span className="action-ico danger"><Icon name="trash" size={22} /></span>
              <span className="lbl grow"><span style={{ color: "var(--danger)" }}>{t("Move to bin")}</span></span>
            </button>
          </div>
        )}

        {view === "access" && (
          <div className="action-list compact">
            <button className="action-row" aria-pressed={!d.is_private} onClick={run(() => onPatch({ is_private: false }))}>
              <span className="action-ico"><Icon name="users" size={22} /></span>
              <span className="lbl grow"><span>{t("Shared")}</span><span className="sub">{t("Everyone on the allow-list")}</span></span>
              {!d.is_private && <Icon name="check" size={18} />}
            </button>
            <button className="action-row" aria-pressed={d.is_private} onClick={run(() => onPatch({ is_private: true }))}>
              <span className="action-ico"><Icon name="lock" size={22} /></span>
              <span className="lbl grow"><span>{t("Private")}</span><span className="sub">{t("Only you can see it")}</span></span>
              {d.is_private && <Icon name="check" size={18} />}
            </button>
            <button className="sheet-back" onClick={() => setView("menu")}><Icon name="chevron-left" size={18} /> {t("Back")}</button>
          </div>
        )}

        {view === "rename" && (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = name.trim();
              if (v && v !== d.title) onPatch({ title: v });
              onClose();
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={300} aria-label={t("Name")} />
            <div className="rename-foot">
              <button type="button" className="ghost" onClick={() => setView("menu")}>{t("Cancel")}</button>
              <button type="submit" className="primary" disabled={!name.trim()} style={{ flex: 1 }}>{t("Save")}</button>
            </div>
          </form>
        )}

        {view === "info" && (
          <>
            <div className="info-list">
              <InfoRow k={t("Type")} v={t(tm.label)} />
              <InfoRow k={t("Location")} v={d.folder || t("Home")} />
              <InfoRow k={t("Added")} v={fmtWhen(d.created_at)} />
              {d.drive_size != null && <InfoRow k={t("Size")} v={fileSize(d.drive_size)} />}
              <InfoRow k={t("Owner")} v={d.owner_email} />
              <InfoRow k={t("Access")} v={d.is_private ? t("Private") : t("Shared")} />
              {tags.length > 0 && <InfoRow k={t("Tags")} v={tags.join(", ")} />}
            </div>
            <button className="sheet-back" onClick={() => setView("menu")}><Icon name="chevron-left" size={18} /> {t("Back")}</button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function InfoRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="info-row">
      <span className="info-k">{k}</span>
      <span className="info-v">{v}</span>
    </div>
  );
}

// Pick a destination folder for an item (reused by the 3-dot menu and the calendar day sheet).
function MovePicker({
  d,
  folders,
  onClose,
  onMove,
}: {
  d: Doc;
  folders: string[];
  onClose: () => void;
  onMove: (path: string) => void;
}) {
  const t = useT();
  return (
    <Sheet title={`${t("Move")} · ${d.title}`} onClose={onClose}>
      <div className="sheet-body">
        <div className="action-list compact">
          <button className="action-row" onClick={() => onMove("")} disabled={d.folder === ""}>
            <span className="action-ico"><Icon name="home" size={22} /></span>
            <span className="lbl"><span>{t("Root")}</span></span>
          </button>
          {folders.map((p) => (
            <button key={p} className="action-row" onClick={() => onMove(p)} disabled={p === d.folder}>
              <span className="action-ico"><Icon name="folder" size={22} /></span>
              <span className="lbl"><span>{p.split("/").at(-1)}</span>{p.includes("/") && <span className="sub">{p}</span>}</span>
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

// On-page "new folder" modal (replaces the browser prompt). Creates a real, possibly-nested folder.
function NewFolder({
  folders,
  initParent = "",
  onClose,
  onCreate,
}: {
  folders: string[];
  initParent?: string;
  onClose: () => void;
  onCreate: (name: string, parent: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [parent, setParent] = useState(initParent);
  return (
    <Sheet title={t("New folder")} onClose={onClose}>
      <form
        className="sheet-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onCreate(name.trim(), parent);
        }}
      >
        <div className="field">
          <label htmlFor="nf-name">{t("Folder name")}</label>
          <input id="nf-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("e.g. Taxes")} autoFocus required />
        </div>
        <div className="field">
          <label htmlFor="nf-parent">{t("Inside")}</label>
          <select id="nf-parent" value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{t("Root (top level)")}</option>
            {folders.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <button className="primary" type="submit" style={{ marginTop: "0.25rem" }}>{t("Create folder")}</button>
      </form>
    </Sheet>
  );
}

// 3-dot actions for a folder: create inside / rename / move / delete. Mirrors QuickActions.
function FolderActions({
  path,
  folders,
  onClose,
  onNewInside,
  onRename,
  onMove,
  onDelete,
}: {
  path: string;
  folders: string[];
  onClose: () => void;
  onNewInside: () => void;
  onRename: (leaf: string) => void;
  onMove: (parent: string) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const leaf = path.split("/").at(-1) ?? path;
  const parent = path.split("/").slice(0, -1).join("/");
  const [view, setView] = useState<"menu" | "rename" | "move">("menu");
  const [name, setName] = useState(leaf);
  const dests = folders.filter((p) => !isSelfOrDescendant(path, p)); // can't move into itself
  const title = view === "rename" ? t("Rename") : view === "move" ? `${t("Move")} · ${leaf}` : `📁 ${leaf}`;

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="sheet-body">
        {view === "menu" && (
          <div className="action-list compact">
            <button className="action-row" onClick={onNewInside}>
              <span className="action-ico"><Icon name="folder" size={22} /></span>
              <span className="lbl grow"><span>{t("New folder inside")}</span></span>
            </button>
            <button className="action-row" onClick={() => { setName(leaf); setView("rename"); }}>
              <span className="action-ico"><Icon name="pencil" size={22} /></span>
              <span className="lbl grow"><span>{t("Rename")}</span></span>
            </button>
            <button className="action-row" onClick={() => setView("move")}>
              <span className="action-ico"><Icon name="move" size={22} /></span>
              <span className="lbl grow"><span>{t("Move")}</span></span>
            </button>
            <button className="action-row" onClick={onDelete}>
              <span className="action-ico danger"><Icon name="trash" size={22} /></span>
              <span className="lbl grow"><span style={{ color: "var(--danger)" }}>{t("Delete folder")}</span></span>
            </button>
          </div>
        )}

        {view === "rename" && (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = name.trim();
              if (v && v !== leaf) onRename(v);
              onClose();
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={100} aria-label={t("Name")} />
            <div className="rename-foot">
              <button type="button" className="ghost" onClick={() => setView("menu")}>{t("Cancel")}</button>
              <button type="submit" className="primary" disabled={!name.trim()} style={{ flex: 1 }}>{t("Save")}</button>
            </div>
          </form>
        )}

        {view === "move" && (
          <div className="action-list compact">
            <button className="action-row" onClick={() => { onMove(""); onClose(); }} disabled={parent === ""}>
              <span className="action-ico"><Icon name="home" size={22} /></span>
              <span className="lbl"><span>{t("Root")}</span></span>
            </button>
            {dests.map((p) => (
              <button key={p} className="action-row" onClick={() => { onMove(p); onClose(); }} disabled={p === parent}>
                <span className="action-ico"><Icon name="folder" size={22} /></span>
                <span className="lbl"><span>{p.split("/").at(-1)}</span>{p.includes("/") && <span className="sub">{p}</span>}</span>
              </button>
            ))}
            <button className="sheet-back" onClick={() => setView("menu")}><Icon name="chevron-left" size={18} /> {t("Back")}</button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- sheet frame
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ y0: 0, dy: 0, active: false });

  // Esc closes, and lock the page behind the sheet so a drag/scroll moves the
  // sheet (or dismisses it) instead of scrolling the content underneath.
  // position:fixed (not just overflow:hidden) is the only lock iOS Safari respects;
  // we save/restore scrollY so there's no jump.
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    const y = window.scrollY;
    const b = document.body.style;
    const prev = { position: b.position, top: b.top, width: b.width, overflow: b.overflow };
    b.position = "fixed";
    b.top = `-${y}px`;
    b.width = "100%";
    b.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", h);
      b.position = prev.position;
      b.top = prev.top;
      b.width = prev.width;
      b.overflow = prev.overflow;
      window.scrollTo(0, y);
    };
  }, [onClose]);

  // Swipe the grip/header down to dismiss (no need to hunt for the ✕).
  const onDown = (e: React.PointerEvent) => {
    drag.current = { y0: e.clientY, dy: 0, active: true };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (sheetRef.current) sheetRef.current.style.transition = "none";
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current.active) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y0);
    if (sheetRef.current) sheetRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onUp = () => {
    if (!drag.current.active) return;
    drag.current.active = false;
    const el = sheetRef.current;
    if (!el) return;
    el.style.transition = "";
    if (drag.current.dy > 90) onClose();
    else el.style.transform = "";
  };

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-handle" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div className="sheet-grip" />
          <div className="sheet-head">
            <h2>{title}</h2>
            <button className="icon-btn" onPointerDown={(e) => e.stopPropagation()} onClick={onClose} aria-label="Close"><Icon name="close" size={22} /></button>
          </div>
        </div>
        {children}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- app
export default function App() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [sortBy, setSortBy] = useState("new");
  const [pick, setPick] = useState<"type" | "sort" | null>(null);
  const [menu, setMenu] = useState(false);
  const [addMenu, setAddMenu] = useState(false);
  const [scan, setScan] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [folderModal, setFolderModal] = useState(false);
  const [folderInitParent, setFolderInitParent] = useState("");
  const [folderMenu, setFolderMenu] = useState<string | null>(null);
  const [movePick, setMovePick] = useState<Doc | null>(null);
  const [compose, setCompose] = useState<Doc | "new" | null>(null);
  const [composeInit, setComposeInit] = useState<{ file?: File; type?: string; folder?: string; title?: string }>({});
  const [detail, setDetail] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ msg: string; fn: () => void } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);

  const { lang, t, toggle: toggleLang } = useLang();

  const showToast = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 1600);
  }, []);

  const load = useCallback(async () => {
    const s = await fetch("/api/auth/session").then((r) => r.json()).catch(() => null);
    if (!s?.authenticated) {
      location.href = s?.stage === "google_ok" ? "/unlock" : "/login";
      return;
    }
    setRole(s.role);
    setEmail(s.email ?? "");
    const r = await fetch("/api/docs");
    if (!r.ok) {
      setErr("Couldn't load your items.");
      setLoading(false);
      return;
    }
    setDocs((await r.json()).docs as Doc[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Opened from the share sheet (/api/share redirects back with ?share=…): confirm + clean the URL.
  useEffect(() => {
    const s = new URLSearchParams(location.search).get("share");
    if (!s) return;
    history.replaceState({}, "", location.pathname);
    showToast(s === "ok" ? "Added" : "Couldn't save.");
  }, [showToast]);

  const sync = useCallback(async () => {
    setSyncing(true);
    await load();
    setSyncing(false);
  }, [load]);

  useEffect(() => {
    setTheme((document.documentElement.dataset.theme as "light" | "dark") || "light");
  }, []);
  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem("theme", next);
      } catch {
        /* storage blocked (private mode) — theme still applies this session */
      }
      return next;
    });
  }, []);

  const patchDoc = useCallback(
    async (id: string, body: Partial<Doc>) => {
      setDocs((ds) => ds.map((d) => (d.id === id ? { ...d, ...body } : d)));
      setDetail((cur) => (cur && cur.id === id ? { ...cur, ...body } : cur));
      const r = await fetch(`/api/docs/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        showToast("Save failed");
        void load();
      }
    },
    [load, showToast],
  );

  const removeDoc = useCallback(
    async (d: Doc) => {
      if (!confirm(`${t("Delete")} "${d.title}"? ${t("This can't be undone.")}`)) return;
      setDocs((ds) => ds.filter((x) => x.id !== d.id));
      setDetail(null);
      showToast("Deleted");
      await fetch(`/api/docs/${d.id}`, { method: "DELETE" });
    },
    [showToast, t],
  );

  // Move to bin: tag the doc so every view hides it. Recoverable via Undo (or a Bin view, later).
  const archiveDoc = useCallback(
    (d: Doc) => {
      const without = d.tags.filter((x) => x !== BIN_TAG);
      void patchDoc(d.id, { tags: [...without, BIN_TAG] });
      setDetail(null);
      setUndo({ msg: "Moved to bin", fn: () => void patchDoc(d.id, { tags: without }) });
      window.setTimeout(() => setUndo(null), 6000);
    },
    [patchDoc],
  );

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    location.href = "/login";
  }

  const openAdd = useCallback((cfg: { file?: File; type?: string; folder?: string; title?: string }) => {
    setAddMenu(false);
    setComposeInit(cfg);
    setCompose("new");
  }, []);
  const pickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) openAdd({ file: f, type: "file" });
  };
  const createFolder = () => {
    setAddMenu(false);
    setFolderInitParent("");
    setFolderModal(true);
  };
  const createFolderDoc = useCallback(
    async (name: string, parent: string) => {
      setFolderModal(false);
      const path = parent ? `${parent}/${name}` : name;
      if (docs.some((d) => d.type === "folder" && folderPathOf(d) === path)) {
        showToast("Folder exists");
        return;
      }
      await fetch("/api/docs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "folder", title: name, folder: parent }),
      });
      showToast("Folder created");
      void load();
    },
    [docs, load, showToast],
  );
  const moveTo = useCallback(
    (path: string) => {
      if (!movePick) return;
      void patchDoc(movePick.id, { folder: path });
      setMovePick(null);
      showToast("Moved");
    },
    [movePick, patchDoc, showToast],
  );

  const live = useMemo(() => docs.filter((d) => !isBinned(d)), [docs]);
  const items = useMemo(() => live.filter((d) => d.type !== "folder"), [live]);
  const folders = useMemo(() => allFolderPaths(live), [live]);

  // Folder ops rewrite the stored path of the folder marker + every descendant via PATCH.
  // ponytail: one PATCH per affected doc (fine for a ≤5-user vault); cross-owner items a
  // non-admin can't edit will be skipped by the API — rare in a family vault.
  const relocateFolder = useCallback(
    (path: string, to: string, msg: string) => {
      if (to === path) return;
      if (live.some((d) => d.type === "folder" && folderPathOf(d) === to)) {
        showToast("Folder exists");
        return;
      }
      for (const d of docsUnderPath(live, path)) void patchDoc(d.id, rewriteUnder(d, path, to));
      showToast(msg);
    },
    [live, patchDoc, showToast],
  );
  const renameFolder = useCallback(
    (path: string, leaf: string) => relocateFolder(path, [...path.split("/").slice(0, -1), leaf].join("/"), "Renamed"),
    [relocateFolder],
  );
  const moveFolder = useCallback(
    (path: string, parent: string) => {
      if (isSelfOrDescendant(path, parent)) {
        showToast("Can't move into itself");
        return;
      }
      const leaf = path.split("/").at(-1) ?? path;
      relocateFolder(path, parent ? `${parent}/${leaf}` : leaf, "Moved");
    },
    [relocateFolder, showToast],
  );
  const deleteFolder = useCallback(
    (path: string) => {
      const under = docsUnderPath(live, path);
      const n = under.filter((d) => d.type !== "folder").length;
      if (n > 0 && !confirm(`${t("Move folder to bin?")} (${n})`)) return;
      const snap = under.map((d) => ({ id: d.id, tags: d.tags.filter((x) => x !== BIN_TAG) }));
      for (const s of snap) void patchDoc(s.id, { tags: [...s.tags, BIN_TAG] });
      setUndo({ msg: "Folder moved to bin", fn: () => { for (const s of snap) void patchDoc(s.id, { tags: s.tags }); } });
      window.setTimeout(() => setUndo(null), 6000);
    },
    [live, patchDoc, t],
  );
  const newFolderInside = useCallback((path: string) => {
    setFolderMenu(null);
    setFolderInitParent(path);
    setFolderModal(true);
  }, []);
  const quickDoc = openId ? docs.find((d) => d.id === openId) ?? null : null;
  const initial = (email || "?").trim().charAt(0).toUpperCase() || "?";
  const q = query.trim().toLowerCase();
  const byType = useCallback(
    (list: Doc[]) => (typeFilter === "all" ? list : list.filter((d) => d.type === typeFilter)),
    [typeFilter],
  );
  const shown = useMemo(() => sortDocs(byType(items), sortBy), [items, byType, sortBy]);
  const results = useMemo(() => {
    if (!q) return null;
    const hits = byType(items).filter((d) =>
      `${d.title} ${d.folder} ${d.content} ${d.tags.join(" ")} ${typeMeta(d.type).label}`.toLowerCase().includes(q),
    );
    return sortDocs(hits, sortBy);
  }, [items, q, byType, sortBy]);
  const typeLabel = FILTERS.find(([id]) => id === typeFilter)?.[1] ?? "All";

  return (
    <Lang.Provider value={t}>
    <RowActions.Provider value={{ openId, toggle: (id) => setOpenId((cur) => (cur === id ? null : id)) }}>
    <div className="app">
      <header className="app-head">
        <div className="app-head-row">
          <div className="search">
            <Icon name="search" size={18} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search your vault")}
              autoComplete="off"
              inputMode="search"
              aria-label="Search"
            />
            {query && (
              <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          <LangToggle lang={lang} onToggle={toggleLang} />
          <button
            className={`icon-btn${syncing ? " spin" : ""}`}
            onClick={sync}
            aria-label="Refresh"
            disabled={syncing}
          >
            <Icon name="refresh" size={21} />
          </button>
          <button className="avatar" onClick={() => setMenu(true)} aria-label="Account menu" aria-haspopup="menu">
            {initial}
          </button>
        </div>
      </header>

      <main className="app-body">
        {!loading && !err && (tab === "home" || results) && (
          <div className="filter-bar">
            <button className="chip" aria-pressed={typeFilter !== "all"} onClick={() => setPick("type")}>
              <Icon name="filter" size={15} /> {typeFilter === "all" ? t("Type") : t(typeLabel)}
            </button>
            <button className="chip" onClick={() => setPick("sort")}>
              <Icon name="sort" size={15} /> {t(SORTS.find(([id]) => id === sortBy)?.[1] ?? "Newest")}
            </button>
          </div>
        )}
        <div className="view" key={loading ? "load" : err ? "err" : results ? "search" : tab}>
        {loading ? (
          <div className="skeleton">
            {Array.from({ length: 6 }).map((_, i) => (
              <div className="sk-row" key={i}>
                <div className="sk-dot sk-bar" />
                <div style={{ flex: 1 }}>
                  <div className="sk-line sk-bar" style={{ width: "60%" }} />
                  <div className="sk-line sk-bar" style={{ width: "35%", marginTop: 7 }} />
                </div>
              </div>
            ))}
          </div>
        ) : err ? (
          <div className="empty">
            <div className="big">⚠️</div>
            <h2>{t(err)}</h2>
            <p><button onClick={() => { setLoading(true); void load(); }}>{t("Retry")}</button></p>
          </div>
        ) : results ? (
          results.length === 0 ? (
            <div className="empty">
              <div className="big">🔍</div>
              <h2>{t("No matches")}</h2>
              <p>“{query.trim()}”</p>
            </div>
          ) : (
            <>
              <div className="section"><h2>{t("Results")}</h2><span className="count">{results.length}</span></div>
              <div className="list">
                {results.map((d) => (
                  <ItemRow key={d.id} d={d} onOpen={setDetail} />
                ))}
              </div>
            </>
          )
        ) : tab === "home" ? (
          <HomeView docs={shown} flat={typeFilter !== "all"} flatTitle={t(typeLabel)} onOpen={setDetail} onAdd={() => setAddMenu(true)} />
        ) : tab === "calendar" ? (
          <CalendarView items={items} onOpen={setDetail} onMove={setMovePick} />
        ) : (
          <VaultView docs={live} onOpen={setDetail} onNewFolder={() => { setFolderInitParent(""); setFolderModal(true); }} onFolderMenu={setFolderMenu} />
        )}
        </div>
      </main>

      <nav className="tabbar">
        <button className="tab" aria-selected={tab === "home"} onClick={() => setTab("home")}>
          <span className="tab-ico"><Icon name="home" /></span> {t("Home")}
        </button>
        <button className="tab" aria-selected={tab === "calendar"} onClick={() => setTab("calendar")}>
          <span className="tab-ico"><Icon name="calendar" /></span> {t("Calendar")}
        </button>
        <button className="tab" aria-selected={tab === "vault"} onClick={() => setTab("vault")}>
          <span className="tab-ico"><Icon name="vault" /></span> {t("Vault")}
        </button>
      </nav>

      <input ref={fileRef} type="file" hidden onChange={pickFile} />
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={pickFile} />
      <div className="fab-stack">
        <button className="fab-mini" onClick={() => setScan(true)} aria-label="Scan document"><Icon name="scan" /></button>
        <button className="fab" onClick={() => setAddMenu(true)} aria-label="Add"><Icon name="plus" /></button>
      </div>

      {menu && (
        <>
          <div className="menu-backdrop" onClick={() => setMenu(false)} />
          <div className="menu" role="menu">
            <div className="menu-id">
              <div className="avatar lg" aria-hidden>{initial}</div>
              <div className="who">
                <div className="menu-name">{email || t("Signed in")}</div>
                <div className="menu-role">{role === "admin" ? t("Administrator") : t("Member")}</div>
              </div>
            </div>
            {role === "admin" && (
              <a className="menu-item" href="/admin" role="menuitem"><Icon name="gear" size={18} /> {t("Admin panel")}</a>
            )}
            <button className="menu-item" onClick={toggleTheme} role="menuitem">
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} /> {theme === "dark" ? t("Light mode") : t("Dark mode")}
            </button>
            <button className="menu-item" onClick={logout} role="menuitem"><Icon name="logout" size={18} /> {t("Sign out")}</button>
          </div>
        </>
      )}

      {addMenu && (
        <Sheet title={t("Add")} onClose={() => setAddMenu(false)}>
          <div className="sheet-body">
            <div className="action-list compact">
              <button className="action-row" onClick={() => { setAddMenu(false); setScan(true); }}>
                <span className="action-ico"><Icon name="scan" size={22} /></span>
                <span className="lbl"><span>{t("Scan document")}</span></span>
              </button>
              <button className="action-row" onClick={() => { setAddMenu(false); fileRef.current?.click(); }}>
                <span className="action-ico"><Icon name="upload" size={22} /></span>
                <span className="lbl"><span>{t("Upload file")}</span></span>
              </button>
              <button className="action-row" onClick={() => { setAddMenu(false); camRef.current?.click(); }}>
                <span className="action-ico"><Icon name="camera" size={22} /></span>
                <span className="lbl"><span>{t("Take photo")}</span></span>
              </button>
              <button className="action-row" onClick={createFolder}>
                <span className="action-ico"><Icon name="folder" size={22} /></span>
                <span className="lbl"><span>{t("New folder")}</span></span>
              </button>
              <button className="action-row" onClick={() => openAdd({})}>
                <span className="action-ico"><Icon name="pencil" size={22} /></span>
                <span className="lbl"><span>{t("New entry")}</span></span>
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {detail && (
        <Detail
          d={detail}
          onClose={() => setDetail(null)}
          onEdit={() => {
            const d = detail;
            setDetail(null);
            setCompose(d);
          }}
          onPatch={(body) => patchDoc(detail.id, body)}
          onDelete={() => removeDoc(detail)}
          toast={showToast}
        />
      )}

      {compose && (
        <Composer
          existing={compose === "new" ? null : compose}
          init={compose === "new" ? composeInit : undefined}
          folders={folders}
          onClose={() => { setCompose(null); setComposeInit({}); }}
          onSaved={(msg) => {
            setCompose(null);
            setComposeInit({});
            showToast(msg);
            void load();
          }}
        />
      )}

      {scan && (
        <Scanner
          onClose={() => setScan(false)}
          onDone={(file) => {
            setScan(false);
            openAdd({ file, type: "file", title: `Scan ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` });
          }}
        />
      )}

      {quickDoc && (
        <QuickActions
          d={quickDoc}
          onClose={() => setOpenId(null)}
          onPatch={(body) => patchDoc(quickDoc.id, body)}
          onMove={setMovePick}
          onArchive={archiveDoc}
          toast={showToast}
        />
      )}

      {movePick && (
        <MovePicker d={movePick} folders={folders} onClose={() => setMovePick(null)} onMove={moveTo} />
      )}

      {folderModal && (
        <NewFolder
          folders={folders}
          initParent={folderInitParent}
          onClose={() => { setFolderModal(false); setFolderInitParent(""); }}
          onCreate={createFolderDoc}
        />
      )}

      {folderMenu !== null && (
        <FolderActions
          path={folderMenu}
          folders={folders}
          onClose={() => setFolderMenu(null)}
          onNewInside={() => newFolderInside(folderMenu)}
          onRename={(leaf) => renameFolder(folderMenu, leaf)}
          onMove={(parent) => moveFolder(folderMenu, parent)}
          onDelete={() => { deleteFolder(folderMenu); setFolderMenu(null); }}
        />
      )}

      {pick === "type" && (
        <OptionSheet title={t("Type")} options={FILTERS} value={typeFilter} onPick={setTypeFilter} onClose={() => setPick(null)} />
      )}
      {pick === "sort" && (
        <OptionSheet title={t("Sort")} options={SORTS} value={sortBy} onPick={setSortBy} onClose={() => setPick(null)} />
      )}

      {undo ? (
        <div className="toast toast-undo">
          <span>{t(undo.msg)}</span>
          <button onClick={() => { undo.fn(); setUndo(null); }}>{t("Undo")}</button>
        </div>
      ) : (
        toast && <div className="toast">{t(toast)}</div>
      )}
    </div>
    </RowActions.Provider>
    </Lang.Provider>
  );
}
