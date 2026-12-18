"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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
  { id: "id", label: "ID / Number", short: "ID", emoji: "🔖" },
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
// Full date + time — only for the "View information" sheet, where detail is the point.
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
// Compact added-on date for list rows. The clock time is never what you came for, and
// spelling it out on every row is what squeezed titles down to "Gas cylinder bo...".
const fmtAdded = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.round((startOfToday().getTime() - new Date(d).setHours(0, 0, 0, 0)) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "2-digit" }) });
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

// Copy is this app's primary action, so it gets a fallback: the async Clipboard API needs
// a permission the user (or an old WebView) can refuse, while execCommand only needs the
// tap we are already inside. ponytail: execCommand is deprecated but still the only path
// that works when the permission is denied — drop it when that stops being true.
function legacyCopy(text: string) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

async function copyText(text: string, toast: (m: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
    return true;
  } catch {
    if (legacyCopy(text)) {
      toast("Copied");
      return true;
    }
    toast("Couldn't copy");
    return false;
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
// `patch` / `archive` ride along so a row can run a swipe action without prop-drilling.
type RowActionsCtx = {
  openId: string | null;
  toggle: (id: string) => void;
  patch: (id: string, body: Partial<Doc>) => void;
  archive: (d: Doc) => void;
  toast: (m: string) => void;
};
const RowActions = createContext<RowActionsCtx | null>(null);

// Soft "recycle bin": a reserved tag marks an item as binned (no Sheet schema change).
// Binned items are filtered out of every view; restore removes the tag.
// ponytail: no auto-purge yet — a 30-day cleanup job is the follow-up.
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
    "chevron-down": "M6 9l6 6 6-6",
    "chevron-up": "M6 15l6-6 6 6",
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
    sliders: "M21 5h-7M10 5H3M21 12h-9M8 12H3M21 19h-5M12 19H3M14 3v4M8 10v4M16 17v4",
    grid: "M4 5h6v6H4zM14 5h6v6h-6zM4 13h6v6H4zM14 13h6v6h-6z",
    filter: "M4 5h16l-6 7v5l-4 2v-7L4 5Z",
    sort: "M8 4v16m0 0-3-3m3 3 3-3M16 20V4m0 0-3 3m3-3 3 3",
    info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4.3h.01M12 10.5v5.4",
    globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c-2.5 2.3-3.8 5.3-3.8 9s1.3 6.7 3.8 9c2.5-2.3 3.8-5.3 3.8-9S14.5 5.3 12 3ZM3.5 9h17m-17 6h17",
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
// Swipe a row left to reveal its two most-used actions; the 3-dots sheet still has the rest.
const SWIPE_W = 148; // px of action strip revealed
const SWIPE_SNAP = 54; // drag past this and it stays open

function ItemRow({ d, onOpen }: { d: Doc; onOpen: (d: Doc) => void }) {
  const t = useT();
  const tm = typeMeta(d.type);
  const due = dueInfo(d.due_date);
  // Folder + a bare date. The type is already the icon and the clock time is never
  // what you came for — spelling both out is what crushed titles into "Gas cylinder bo...".
  // The whole point of the app is "what's that number?" — so for a stored value, the
  // value IS the row's second line. No tap, no sheet: you read it in the list.
  const isValue = d.type === "id" && !!d.content && !d.drive_file_id;
  const valueLine = isValue ? d.content.split("\n")[0]!.trim() : "";
  const showAdded = !due && !d.done;
  const sub = [d.folder, showAdded ? fmtAdded(d.created_at) : ""].filter(Boolean).join(" · ");
  const ra = useContext(RowActions);
  const isImg = !!d.drive_mime?.startsWith("image/") && !!d.drive_file_id;
  const [imgOk, setImgOk] = useState(true);
  const canCopy = isValue;
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);

  const [dx, setDx] = useState(0);
  const [open, setOpen] = useState(false);
  // dx lives in the ref as well as in state: the touchend handler must read the latest
  // offset, not the one captured by the render its closure came from.
  const g = useRef({ x0: 0, y0: 0, axis: "" as "" | "x" | "y", base: 0, dx: 0 });

  const close = useCallback(() => {
    setOpen(false);
    setDx(0);
    g.current.dx = 0;
  }, []);

  const startHold = (e: React.TouchEvent) => {
    const tch = e.touches[0];
    const base = open ? -SWIPE_W : 0;
    g.current = { x0: tch?.clientX ?? 0, y0: tch?.clientY ?? 0, axis: "", base, dx: base };
    fired.current = false;
    timer.current = window.setTimeout(() => {
      fired.current = true;
      navigator.vibrate?.(8);
      ra?.toggle(d.id);
    }, 450);
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const tch = e.touches[0];
    if (!tch) return;
    const mx = tch.clientX - g.current.x0;
    const my = tch.clientY - g.current.y0;
    if (!g.current.axis) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      g.current.axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
      window.clearTimeout(timer.current); // any real movement cancels the long-press
    }
    if (g.current.axis !== "x") return;
    fired.current = true; // a swipe is not a tap
    // Rubber-band past the ends so it never feels stuck.
    const raw = g.current.base + mx;
    const next = raw > 0 ? raw * 0.2 : Math.max(raw, -SWIPE_W - 24);
    g.current.dx = next;
    setDx(next);
  };
  const endTouch = () => {
    window.clearTimeout(timer.current);
    if (g.current.axis === "x") {
      const shouldOpen = g.current.dx < -SWIPE_SNAP;
      setOpen(shouldOpen);
      setDx(shouldOpen ? -SWIPE_W : 0);
      g.current.dx = shouldOpen ? -SWIPE_W : 0;
    }
    g.current.axis = "";
  };

  const act = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    close();
    fn();
  };

  return (
    <div className={`item-wrap${open ? " swiped" : ""}`}>
      {ra && (
        <div className="item-actions" aria-hidden={!open}>
          <button
            className="sw-act sw-done"
            tabIndex={open ? 0 : -1}
            onClick={act(() => ra.patch(d.id, { done: !d.done }))}
          >
            <Icon name="check" size={20} />
            <span>{d.done ? t("Undo") : d.type === "bill" ? t("Paid") : t("Done")}</span>
          </button>
          <button
            className="sw-act sw-bin"
            tabIndex={open ? 0 : -1}
            onClick={act(() => ra.archive(d))}
          >
            <Icon name="trash" size={20} />
            <span>{t("Bin")}</span>
          </button>
        </div>
      )}
      <div
        className="item"
        role="button"
        tabIndex={0}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          if (fired.current) {
            fired.current = false; // long-press or swipe already handled it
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
        onTouchMove={onTouchMove}
        onTouchEnd={endTouch}
        onTouchCancel={endTouch}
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
          <span className="item-meta">
            {d.done ? (
              <span className="badge paid">{t(d.type === "bill" ? "Paid" : "Done")}</span>
            ) : (
              due && <span className={`badge ${due.cls}`}>{t(due.label)}</span>
            )}
            {isValue ? (
              <span className="item-value">{valueLine}</span>
            ) : (
              sub && <span className="item-sub">{sub}</span>
            )}
          </span>
        </span>
        {d.amount != null && (
          <span className="item-right">
            <span className="amount">{money(d.amount)}</span>
          </span>
        )}
        {canCopy && (
          <button
            className={`item-copy${copied ? " ok" : ""}`}
            aria-label="Copy value"
            onClick={async (e) => {
              e.stopPropagation();
              if (await copyText(d.content, ra?.toast ?? (() => {}))) {
                setCopied(true);
                navigator.vibrate?.(6);
                window.setTimeout(() => setCopied(false), 1200);
              }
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
  onSeeAll,
}: {
  docs: Doc[];
  flat?: boolean;
  flatTitle?: string;
  onOpen: (d: Doc) => void;
  onAdd: () => void;
  onSeeAll: () => void;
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
  const rest = docs.filter((d) => !flagged.has(d.id) && !d.starred);
  const recent = rest.slice(0, 8);

  const sum = (list: Doc[]) => list.reduce((s, d) => s + (d.amount ?? 0), 0);
  const overdueSum = sum(overdue);
  const soonSum = sum(soon);
  const plural = (n: number) => `${n} ${n === 1 ? t("item") : t("items")}`;

  return (
    <>
      {(overdue.length > 0 || soon.length > 0) && (
        <div className="summary">
          <div className={`stat${overdue.length ? " alert" : ""}`}>
            <div className="k">{t("Overdue")}</div>
            <div className="v">{overdueSum > 0 ? money(overdueSum) : overdue.length}</div>
            <div className="s">{plural(overdue.length)}</div>
          </div>
          <div className="stat">
            <div className="k">{t("Due in 7 days")}</div>
            <div className="v">{soonSum > 0 ? money(soonSum) : soon.length}</div>
            <div className="s">{plural(soon.length)}</div>
          </div>
        </div>
      )}

      <Section title={t("Overdue")} items={overdue} onOpen={onOpen} />
      <Section title={t("Due soon")} items={soon} onOpen={onOpen} />
      <Section title={t("Starred")} items={starred} onOpen={onOpen} />
      <Section
        title={t("Recent")}
        items={recent}
        onOpen={onOpen}
        action={{ label: `${t("All")} ${docs.length}`, onClick: onSeeAll }}
      />
    </>
  );
}

function Section({
  title,
  items,
  onOpen,
  action,
}: {
  title: string;
  items: Doc[];
  onOpen: (d: Doc) => void;
  action?: { label: string; onClick: () => void };
}) {
  if (items.length === 0) return null;
  return (
    <>
      <div className="section">
        <h2>{title}</h2>
        {action ? (
          <button className="section-act" onClick={action.onClick}>
            {action.label} <Icon name="chevron-right" size={14} />
          </button>
        ) : (
          <span className="count">{items.length}</span>
        )}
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

  // Everything that lands in the displayed month, in date order — the agenda under the grid.
  const monthItems = useMemo(
    () =>
      items
        .filter((d) => {
          const dt = parseDate(dayKeyOf(d));
          return !!dt && dt.getFullYear() === cur.y && dt.getMonth() === cur.m;
        })
        // settled items sink; what still needs doing stays at the top
        .sort((a, b) => Number(a.done) - Number(b.done) || dayKeyOf(a).localeCompare(dayKeyOf(b))),
    [items, cur],
  );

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
                  {dayItems.slice(0, 3).map((d) => {
                    const n = daysUntil(d.due_date);
                    const cls = d.done ? "done" : n == null ? "plain" : n < 0 ? "over" : n <= 7 ? "soon" : "later";
                    return <span key={d.id} className={`cal-dot ${cls}`} />;
                  })}
                  {dayItems.length > 3 && <span className="cal-more">+{dayItems.length - 3}</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="section" style={{ marginTop: "1.1rem" }}>
        <h2>{t("In this month")}</h2>
        {monthTotal > 0 && <span className="count amount">{money(monthTotal)}</span>}
      </div>
      {monthItems.length === 0 ? (
        <p className="gempty">{t("Nothing dated in this month.")}</p>
      ) : (
        <div className="list">
          {monthItems.map((d) => (
            <ItemRow key={d.id} d={d} onOpen={onOpen} />
          ))}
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
  // One navigation model. List view used to be an expand/collapse tree while grid view
  // drilled in with breadcrumbs — two mental models for the same folders. Both now drill
  // in; list vs grid is only how the current folder's contents are drawn.
  const [path, setPath] = useState("");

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
      ) : (
        <div className="gvault">
          <div className="gcrumb">
            <button onClick={() => setPath("")} aria-current={!path || undefined}>{t("Vault")}</button>
            {crumbs.map((part, i) => (
              <span key={i} className="gcrumb-seg">
                <span className="gsep" aria-hidden>/</span>
                <button onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))} aria-current={i === crumbs.length - 1 || undefined}>{part}</button>
              </span>
            ))}
          </div>
          {cur.folders.length === 0 && cur.items.length === 0 ? (
            <p className="gempty">{t("empty")}</p>
          ) : view === "list" ? (
            <div className="tree">
              {cur.folders.map((f) => (
                <div className="tree-folder-row" key={`f:${f.path}`}>
                  <button className="tree-folder" onClick={() => setPath(f.path)}>
                    <span className="tree-fico"><Icon name="folder" size={19} /></span>
                    <span className="tree-name">{f.name}</span>
                    <span className="tree-count">{f.items.length + f.folders.length || t("empty")}</span>
                    <span className="tree-go" aria-hidden><Icon name="chevron-right" size={16} /></span>
                  </button>
                  <button className="tree-fdots" aria-label={t("Folder actions")} onClick={() => onFolderMenu(f.path)}>
                    <Icon name="dots" size={18} />
                  </button>
                </div>
              ))}
              {cur.items.map((d) => (
                <ItemRow key={d.id} d={d} onOpen={onOpen} />
              ))}
            </div>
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
  onScan,
}: {
  existing: Doc | null;
  init?: { file?: File; type?: string; folder?: string; title?: string };
  folders: string[];
  onClose: () => void;
  onSaved: (msg: string) => void;
  onScan: () => void;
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
  const [more, setMore] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const camInput = useRef<HTMLInputElement>(null);

  // Only the fields this kind of item actually has. A note has no amount; an ID has no
  // due date. Showing all eight every time is what made adding anything feel like filing
  // a form. Folder / tags / star / private live behind "More".
  const isBill = type === "bill";
  const isId = type === "id";
  const valueLabel = isId ? "Value / number" : isBill ? "Notes (optional)" : "Notes";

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
                {ty.emoji} {t("short" in ty ? ty.short : ty.label)}
              </button>
            ))}
          </div>
        )}

        <div className="field">
          <label htmlFor="c-title">{t("Title")}</label>
          <input id="c-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("e.g. Electricity bill")} required autoFocus />
        </div>

        {isBill && (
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
        )}

        {type !== "file" && (
          <div className="field">
            <label htmlFor="c-val">{t(valueLabel)}</label>
            <textarea
              id="c-val"
              className={isId ? "mono" : undefined}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={isId ? 2 : 3}
              placeholder={isId ? t("Paste the number / ID / value") : t("Notes…")}
            />
          </div>
        )}

        {!existing && (
          <div className="field">
            <label>{t("Attach")}</label>
            {file ? (
              <div className="attached">
                <Icon name="file" size={17} />
                <span className="attached-name">{file.name}</span>
                <button type="button" className="icon-btn" aria-label={t("Remove")} onClick={() => setFile(null)}>
                  <Icon name="close" size={17} />
                </button>
              </div>
            ) : (
              <div className="capture">
                <button type="button" onClick={onScan}><Icon name="scan" size={19} /> {t("Scan")}</button>
                <button type="button" onClick={() => camInput.current?.click()}><Icon name="camera" size={19} /> {t("Photo")}</button>
                <button type="button" onClick={() => fileInput.current?.click()}><Icon name="upload" size={19} /> {t("File")}</button>
              </div>
            )}
            <input ref={fileInput} type="file" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <input ref={camInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        )}

        <button type="button" className="more-toggle" aria-expanded={more} onClick={() => setMore((v) => !v)}>
          <Icon name={more ? "chevron-up" : "chevron-down"} size={16} /> {more ? t("Fewer options") : t("More options")}
        </button>

        {more && (
          <>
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
            {!isBill && (
              <div className="field">
                <label htmlFor="c-due2">{t("Due date")}</label>
                <input id="c-due2" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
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
          </>
        )}

        {err && <p className="err" style={{ color: "var(--danger)" }}>{t(err)}</p>}
        <button className="primary" type="submit" disabled={busy} style={{ marginTop: "0.25rem" }}>
          {busy ? t("Saving…") : existing ? t("Save changes") : t("Add item")}
        </button>
      </form>
    </Sheet>
  );
}

// The ONE sheet for an item. Tapping the row and tapping the 3-dot used to open two
// different sheets that both offered Share, Star and a destructive action — one of them
// a soft bin, the other a permanent delete. Now there is a single surface: what the item
// is on top, what you can do with it underneath.
function ItemSheet({
  d,
  onClose,
  onPatch,
  onMove,
  onArchive,
  onEdit,
  onView,
  toast,
}: {
  d: Doc;
  onClose: () => void;
  onPatch: (body: Partial<Doc>) => void;
  onMove: (d: Doc) => void;
  onArchive: (d: Doc) => void;
  onEdit: (d: Doc) => void;
  onView: (d: Doc) => void;
  toast: (m: string) => void;
}) {
  const t = useT();
  const tm = typeMeta(d.type);
  const due = dueInfo(d.due_date);
  const fileUrl = d.drive_file_id ? `${location.origin}/api/docs/${d.id}/file` : null;
  const isImage = !!d.drive_mime?.startsWith("image/") && !!fileUrl;
  const [imgOk, setImgOk] = useState(true);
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
          <>
            {fileUrl &&
              (isImage && imgOk ? (
                <button className="preview-img" onClick={() => onView(d)} aria-label={t("View")}>
                  <img src={fileUrl} alt={d.title} onError={() => setImgOk(false)} />
                </button>
              ) : (
                <button className="preview-file" onClick={() => onView(d)}>
                  <span className="preview-fico" aria-hidden>{tm.emoji}</span>
                  <span className="preview-fmeta">
                    <span className="preview-fname">{d.title}</span>
                    <span className="preview-fsub">
                      {[d.drive_mime, fileSize(d.drive_size)].filter(Boolean).join(" · ") || t("View")}
                    </span>
                  </span>
                  <span className="preview-fopen" aria-hidden><Icon name="eye" size={18} /></span>
                </button>
              ))}

            {(d.amount != null || due) && (
              <div className="detail-head">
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
          </>
        )}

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
            <button className="action-row" onClick={run(() => onPatch({ done: !d.done }))}>
              <span className="action-ico"><Icon name="check" size={22} /></span>
              <span className="lbl grow"><span>{d.done ? t("Mark unpaid") : d.type === "bill" ? t("Mark paid") : t("Mark done")}</span></span>
            </button>
            <button className="action-row" onClick={() => { setName(d.title); setView("rename"); }}>
              <span className="action-ico"><Icon name="pencil" size={22} /></span>
              <span className="lbl grow"><span>{t("Rename")}</span></span>
            </button>
            <button className="action-row" onClick={run(() => onEdit(d))}>
              <span className="action-ico"><Icon name="sliders" size={22} /></span>
              <span className="lbl grow"><span>{t("Edit details")}</span></span>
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
/**
 * Browse to a destination, the way Drive does, instead of picking from a flat list.
 * The old list rendered every folder at one indentation, so "Rent" looked like a root
 * folder when it was really Bills/Rent — and three or four levels deep it was unreadable.
 * Here the breadcrumb always shows where you are, the button always names the full path
 * you are moving into, and you can walk to any depth. Used for items and for folders.
 */
function FolderPickerBody({
  start,
  folders,
  exclude,
  onPick,
}: {
  /** Where the thing being moved lives now: the browse starts here and "Move here" is off. */
  start: string;
  folders: string[];
  /** Destinations that are not allowed, e.g. a folder may not move inside itself. */
  exclude?: (path: string) => boolean;
  onPick: (path: string) => void;
}) {
  const t = useT();
  const [path, setPath] = useState(start);

  const childrenOf = (parent: string) =>
    folders.filter((p) => p.split("/").slice(0, -1).join("/") === parent && !exclude?.(p));

  const kids = childrenOf(path);
  const crumbs = path ? path.split("/") : [];
  const here = path === start;
  const blocked = exclude?.(path) ?? false;

  return (
    <>
      <div className="gcrumb pick-crumb">
        <button onClick={() => setPath("")} aria-current={!path || undefined}>{t("Vault")}</button>
        {crumbs.map((part, i) => (
          <span key={i} className="gcrumb-seg">
            <span className="gsep" aria-hidden>/</span>
            <button onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))} aria-current={i === crumbs.length - 1 || undefined}>
              {part}
            </button>
          </span>
        ))}
      </div>

      {kids.length === 0 ? (
        <p className="pick-empty">{t("No folders in here.")}</p>
      ) : (
        <div className="action-list compact">
          {kids.map((p) => (
            <button key={p} className="action-row" onClick={() => setPath(p)}>
              <span className="action-ico"><Icon name="folder" size={22} /></span>
              <span className="lbl grow"><span>{p.split("/").at(-1)}</span></span>
              {childrenOf(p).length > 0 && <span className="pick-n">{childrenOf(p).length}</span>}
              <Icon name="chevron-right" size={16} />
            </button>
          ))}
        </div>
      )}

      <button className="primary pick-go" onClick={() => onPick(path)} disabled={here || blocked}>
        {here ? `${t("Already in")} ${path || t("Vault")}` : `${t("Move to")} ${path || t("Vault")}`}
      </button>
    </>
  );
}

/**
 * Browse to a destination, the way Drive does, instead of picking from a flat list.
 * The old list rendered every folder at one indentation, so "Rent" looked like a root
 * folder when it was really Bills/Rent — and three or four levels deep it was unreadable.
 * Here the breadcrumb always shows where you are and the button always names the full
 * path you are moving into, at any depth.
 */
function FolderPicker({
  title,
  onClose,
  ...rest
}: {
  title: string;
  start: string;
  folders: string[];
  exclude?: (path: string) => boolean;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="sheet-body">
        <FolderPickerBody {...rest} />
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
          <>
            <FolderPickerBody
              start={parent}
              folders={folders}
              exclude={(p) => isSelfOrDescendant(path, p)}
              onPick={(dest) => { onMove(dest); onClose(); }}
            />
            <button className="sheet-back" onClick={() => setView("menu")}><Icon name="chevron-left" size={18} /> {t("Back")}</button>
          </>
        )}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- file viewer
// Opening a file used to be target="_blank" — it threw you out of the app into a browser
// tab you then had to find your way back from. Files now open here, over the app.
function Viewer({ d, onClose, toast }: { d: Doc; onClose: () => void; toast: (m: string) => void }) {
  const t = useT();
  const url = `/api/docs/${d.id}/file`;
  const mime = d.drive_mime ?? "";
  const isImage = mime.startsWith("image/");
  const isPdf = mime === "application/pdf";

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={d.title}>
      <header className="viewer-bar">
        <button className="icon-btn" onClick={onClose} aria-label={t("Close")}><Icon name="close" size={22} /></button>
        <span className="viewer-title">{d.title}</span>
        <button className="icon-btn" onClick={() => shareDoc(d, toast)} aria-label={t("Share")}><Icon name="share" size={20} /></button>
        <a className="icon-btn" href={url} download={d.title} aria-label={t("Download")}><Icon name="download" size={20} /></a>
      </header>
      <div className="viewer-stage">
        {isImage ? (
          <img className="viewer-img" src={url} alt={d.title} />
        ) : isPdf ? (
          <iframe className="viewer-frame" src={url} title={d.title} />
        ) : (
          <div className="viewer-none">
            <span className="viewer-none-ico" aria-hidden>{typeMeta(d.type).emoji}</span>
            <p>{t("This file type can't be previewed.")}</p>
            <a className="land-btn" href={url} download={d.title}><Icon name="download" size={18} /> {t("Download")}</a>
          </div>
        )}
      </div>
      <footer className="viewer-foot">
        {[mime, fileSize(d.drive_size)].filter(Boolean).join(" · ")}
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------- bin
// Binned items used to be reachable only through a 6-second Undo toast; after that they
// were invisible with no way back. This is that way back.
function BinView({
  docs,
  onClose,
  onRestore,
  onPurge,
  onEmpty,
}: {
  docs: Doc[];
  onClose: () => void;
  onRestore: (d: Doc) => void;
  onPurge: (d: Doc) => void;
  onEmpty: () => void;
}) {
  const t = useT();
  return (
    <Sheet title={`🗑 ${t("Bin")}`} onClose={onClose}>
      <div className="sheet-body">
        {docs.length === 0 ? (
          <p className="gempty">{t("The bin is empty.")}</p>
        ) : (
          <>
            <p className="bin-note">{t("Removed items wait here until you delete them for good.")}</p>
            <div className="list">
              {docs.map((d) => (
                <div className="bin-row" key={d.id}>
                  <span className="item-emoji" aria-hidden>{typeMeta(d.type).emoji}</span>
                  <span className="item-main">
                    <span className="item-title"><span className="name">{d.title}</span></span>
                    <span className="item-meta">
                      <span className="item-sub">{[d.folder, fmtAdded(d.created_at)].filter(Boolean).join(" · ") || t("Home")}</span>
                    </span>
                  </span>
                  <button className="chip" onClick={() => onRestore(d)}>{t("Restore")}</button>
                  <button className="icon-btn bin-del" aria-label={t("Delete for good")} onClick={() => onPurge(d)}>
                    <Icon name="trash" size={19} />
                  </button>
                </div>
              ))}
            </div>
            <button className="danger" onClick={onEmpty} style={{ marginTop: "0.4rem" }}>
              <Icon name="trash" size={16} /> {t("Empty bin")}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

// One in-app confirmation, replacing the browser confirm() dialogs that broke the
// bottom-sheet language of everything else.
type Ask = { title: string; body: string; yes: string; destructive?: boolean; onYes: () => void };

function ConfirmSheet({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const t = useT();
  return (
    <Sheet title={t(ask.title)} onClose={onClose}>
      <div className="sheet-body">
        <p className="confirm-body">{t(ask.body)}</p>
        <div className="two-col">
          <button className="ghost" onClick={onClose}>{t("Cancel")}</button>
          <button
            className={`primary${ask.destructive ? " destructive" : ""}`}
            onClick={() => {
              ask.onYes();
              onClose();
            }}
          >
            {t(ask.yes)}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- sheet frame
// One scroll lock shared by every sheet, reference-counted.
//
// Each sheet used to save/restore the body styles itself, with `onClose` in the effect's
// deps — and `onClose` is a new arrow on every render, so the effect tore down and set up
// again mid-life, saving the locked styles as the "previous" ones. Stack a confirm over a
// sheet and the page stayed position:fixed after both closed, scrolling nothing.
// Only the outermost sheet now locks, and only the last one out unlocks.
const sheetStack: symbol[] = [];
let lockY = 0;

function lockBody() {
  if (sheetStack.length > 1) return;
  lockY = window.scrollY;
  const b = document.body.style;
  // position:fixed (not just overflow:hidden) is the only lock iOS Safari respects;
  // lockY is restored on unlock so there's no jump.
  b.position = "fixed";
  b.top = `-${lockY}px`;
  b.width = "100%";
  b.overflow = "hidden";
}

function unlockBody() {
  if (sheetStack.length > 0) return;
  const b = document.body.style;
  b.position = "";
  b.top = "";
  b.width = "";
  b.overflow = "";
  window.scrollTo(0, lockY);
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ y0: 0, dy: 0, active: false });
  // Kept in a ref so the mount effect below never needs onClose in its deps.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [id] = useState(() => Symbol("sheet"));

  useEffect(() => {
    sheetStack.push(id);
    lockBody();
    // Esc closes the topmost sheet only, so a confirm over a sheet doesn't close both.
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && sheetStack.at(-1) === id) closeRef.current();
    };
    window.addEventListener("keydown", h);
    return () => {
      window.removeEventListener("keydown", h);
      const i = sheetStack.indexOf(id);
      if (i !== -1) sheetStack.splice(i, 1);
      unlockBody();
    };
  }, [id]);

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
  const [showAll, setShowAll] = useState(false); // flat "every item" list, off Home's Recent
  const [menu, setMenu] = useState(false);
  const [scan, setScan] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [folderModal, setFolderModal] = useState(false);
  const [folderInitParent, setFolderInitParent] = useState("");
  const [folderMenu, setFolderMenu] = useState<string | null>(null);
  const [movePick, setMovePick] = useState<Doc | null>(null);
  const [compose, setCompose] = useState<Doc | "new" | null>(null);
  const [composeInit, setComposeInit] = useState<{ file?: File; type?: string; folder?: string; title?: string }>({});
  const [viewing, setViewing] = useState<Doc | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ msg: string; fn: () => void } | null>(null);
  const [binOpen, setBinOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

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

  const purge = useCallback(
    async (d: Doc) => {
      setDocs((ds) => ds.filter((x) => x.id !== d.id));
      setOpenId(null);
      showToast("Deleted");
      await fetch(`/api/docs/${d.id}`, { method: "DELETE" });
    },
    [showToast],
  );

  // Move to bin: tag the doc so every view hides it. Recoverable via Undo, or from the
  // Bin in the account menu. Permanent delete lives only in the Bin — one destructive
  // path instead of the two (delete here, bin there) the old sheets each offered.
  const archiveDoc = useCallback(
    (d: Doc) => {
      const without = d.tags.filter((x) => x !== BIN_TAG);
      void patchDoc(d.id, { tags: [...without, BIN_TAG] });
      setOpenId(null);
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
    setComposeInit(cfg);
    setCompose("new");
  }, []);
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

  // Tapping a row does the thing you opened it for: a file opens the file, anything
  // else opens its detail. Managing it is still the 3-dot / swipe, as everywhere.
  const openDoc = useCallback((d: Doc) => {
    if (d.drive_file_id) setViewing(d);
    else setOpenId(d.id);
  }, []);

  const live = useMemo(() => docs.filter((d) => !isBinned(d)), [docs]);
  const binned = useMemo(() => docs.filter((d) => isBinned(d) && d.type !== "folder"), [docs]);
  const restore = useCallback(
    (d: Doc) => void patchDoc(d.id, { tags: d.tags.filter((x) => x !== BIN_TAG) }),
    [patchDoc],
  );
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
  const binFolder = useCallback(
    (path: string) => {
      const under = docsUnderPath(live, path);
      const snap = under.map((d) => ({ id: d.id, tags: d.tags.filter((x) => x !== BIN_TAG) }));
      for (const s of snap) void patchDoc(s.id, { tags: [...s.tags, BIN_TAG] });
      setUndo({ msg: "Folder moved to bin", fn: () => { for (const s of snap) void patchDoc(s.id, { tags: s.tags }); } });
      window.setTimeout(() => setUndo(null), 6000);
    },
    [live, patchDoc],
  );
  const deleteFolder = useCallback(
    (path: string) => {
      const n = docsUnderPath(live, path).filter((d) => d.type !== "folder").length;
      if (n === 0) {
        binFolder(path);
        return;
      }
      setAsk({
        title: "Move folder to bin?",
        body: `“${path.split("/").at(-1)}” and the ${n} item${n === 1 ? "" : "s"} inside it go to the bin. You can restore them from there.`,
        yes: "Move to bin",
        destructive: true,
        onYes: () => binFolder(path),
      });
    },
    [live, binFolder],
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
    const words = q.split(/\s+/).filter(Boolean);
    const hits = byType(items).filter((d) => {
      const hay = `${d.title} ${d.folder} ${d.content} ${d.tags.join(" ")} ${typeMeta(d.type).label}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    return sortDocs(hits, sortBy);
  }, [items, q, byType, sortBy]);
  const typeLabel = FILTERS.find(([id]) => id === typeFilter)?.[1] ?? "All";

  return (
    <Lang.Provider value={t}>
    <RowActions.Provider
      value={{
        openId,
        toast: showToast,
        toggle: (id) => setOpenId((cur) => (cur === id ? null : id)),
        patch: (id, body) => void patchDoc(id, body),
        archive: archiveDoc,
      }}
    >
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
            {showAll && (
              <button className="chip" aria-pressed onClick={() => setShowAll(false)}>
                {t("All items")} <Icon name="close" size={14} />
              </button>
            )}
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
                  <ItemRow key={d.id} d={d} onOpen={openDoc} />
                ))}
              </div>
            </>
          )
        ) : tab === "home" ? (
          <HomeView
            docs={shown}
            flat={typeFilter !== "all" || showAll}
            flatTitle={typeFilter !== "all" ? t(typeLabel) : t("All items")}
            onOpen={openDoc}
            onAdd={() => openAdd({})}
            onSeeAll={() => setShowAll(true)}
          />
        ) : tab === "calendar" ? (
          <CalendarView items={items} onOpen={openDoc} onMove={setMovePick} />
        ) : (
          <VaultView docs={live} onOpen={openDoc} onNewFolder={() => { setFolderInitParent(""); setFolderModal(true); }} onFolderMenu={setFolderMenu} />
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

      <div className="fab-stack">
        <button className="fab" onClick={() => openAdd({})} aria-label={t("Add item")}><Icon name="plus" /></button>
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
            <button className="menu-item" onClick={() => { setMenu(false); setBinOpen(true); }} role="menuitem">
              <Icon name="trash" size={18} /> {t("Bin")}
              {binned.length > 0 && <span className="menu-badge">{binned.length}</span>}
            </button>
            {role === "admin" && (
              <a className="menu-item" href="/admin" role="menuitem"><Icon name="gear" size={18} /> {t("Admin panel")}</a>
            )}
            <div className="menu-item menu-lang">
              <span className="menu-lang-lbl"><Icon name="globe" size={18} /> {t("Language")}</span>
              <LangToggle lang={lang} onToggle={toggleLang} />
            </div>
            <button className="menu-item" onClick={toggleTheme} role="menuitem">
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} /> {theme === "dark" ? t("Light mode") : t("Dark mode")}
            </button>
            <button className="menu-item" onClick={logout} role="menuitem"><Icon name="logout" size={18} /> {t("Sign out")}</button>
          </div>
        </>
      )}

      {compose && (
        <Composer
          existing={compose === "new" ? null : compose}
          init={compose === "new" ? composeInit : undefined}
          folders={folders}
          onClose={() => { setCompose(null); setComposeInit({}); }}
          onScan={() => { setCompose(null); setScan(true); }}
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
        <ItemSheet
          d={quickDoc}
          onClose={() => setOpenId(null)}
          onPatch={(body) => patchDoc(quickDoc.id, body)}
          onMove={setMovePick}
          onArchive={archiveDoc}
          onEdit={(d) => { setOpenId(null); setCompose(d); }}
          onView={(d) => { setOpenId(null); setViewing(d); }}
          toast={showToast}
        />
      )}

      {movePick && (
        <FolderPicker
          title={`${t("Move")} · ${movePick.title}`}
          start={movePick.folder}
          folders={folders}
          onClose={() => setMovePick(null)}
          onPick={moveTo}
        />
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

      {viewing && <Viewer d={viewing} onClose={() => setViewing(null)} toast={showToast} />}

      {binOpen && (
        <BinView
          docs={binned}
          onClose={() => setBinOpen(false)}
          onRestore={(d) => { restore(d); showToast("Restored"); }}
          onPurge={(d) =>
            setAsk({
              title: "Delete for good?",
              body: `“${d.title}” will be removed permanently. This can't be undone.`,
              yes: "Delete",
              destructive: true,
              onYes: () => void purge(d),
            })
          }
          onEmpty={() =>
            setAsk({
              title: "Empty the bin?",
              body: `${binned.length} item${binned.length === 1 ? "" : "s"} will be deleted permanently. This can't be undone.`,
              yes: "Empty bin",
              destructive: true,
              onYes: () => { for (const d of binned) void purge(d); },
            })
          }
        />
      )}

      {ask && <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />}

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
