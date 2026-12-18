// Dev-only backing store: the Google Sheet becomes one JSON file and Drive blobs
// become files on disk, both under .devdata/ (gitignored). Only reached when
// DEV_LOCAL is on (see devmode.ts); production never loads this path.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

const ROOT = path.join(process.cwd(), ".devdata");
const SHEET = path.join(ROOT, "sheet.json");
const FILES = path.join(ROOT, "files");

type Book = Record<string, string[][]>;

// Single-process dev server: chain writes so two requests can't clobber the file.
// ponytail: rewrites the whole JSON per write — fine for a dev seed of tens of rows;
// swap for a real store if dev data ever grows past that.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

async function load(): Promise<Book> {
  if (!existsSync(SHEET)) {
    const { seedBook } = await import("./dev-seed");
    const book = await seedBook(FILES);
    await fs.mkdir(ROOT, { recursive: true });
    await fs.writeFile(SHEET, JSON.stringify(book, null, 2));
    return book;
  }
  return JSON.parse(await fs.readFile(SHEET, "utf8")) as Book;
}

async function save(book: Book): Promise<void> {
  await fs.mkdir(ROOT, { recursive: true });
  await fs.writeFile(SHEET, JSON.stringify(book, null, 2));
}

async function mutate(fn: (book: Book) => void | Promise<void>): Promise<void> {
  await serial(async () => {
    const book = await load();
    await fn(book);
    await save(book);
  });
}

export async function getTabValues(tab: string): Promise<string[][]> {
  return (await load())[tab] ?? [];
}

export async function appendRow(tab: string, row: string[]): Promise<void> {
  await mutate((book) => {
    (book[tab] ??= []).push(row);
  });
}

export async function findRowNumberByColA(tab: string, id: string): Promise<number | null> {
  const rows = await getTabValues(tab);
  const idx = rows.findIndex((r) => (r[0] ?? "") === id);
  return idx === -1 ? null : idx + 2; // +2 mirrors the Sheet's 1-based rows under a header
}

export async function updateRow(tab: string, rowNumber: number, values: string[]): Promise<void> {
  await mutate((book) => {
    const rows = (book[tab] ??= []);
    const i = rowNumber - 2;
    if (i >= 0 && i < rows.length) rows[i] = values;
  });
}

export async function deleteRow(tab: string, rowNumber: number): Promise<void> {
  await mutate((book) => {
    const rows = (book[tab] ??= []);
    const i = rowNumber - 2;
    if (i >= 0 && i < rows.length) rows.splice(i, 1);
  });
}

// ---- Drive stand-in: blobs on disk ----
type Meta = { name: string; mimeType: string; size: number };
const metaPath = (id: string) => path.join(FILES, `${id}.json`);
const blobPath = (id: string) => path.join(FILES, id);

export async function putFile(name: string, mimeType: string, data: Buffer): Promise<Meta & { id: string }> {
  const id = randomUUID();
  await fs.mkdir(FILES, { recursive: true });
  await fs.writeFile(blobPath(id), data);
  const meta: Meta = { name, mimeType, size: data.byteLength };
  await fs.writeFile(metaPath(id), JSON.stringify(meta));
  return { id, ...meta };
}

export async function fileMeta(id: string): Promise<Meta & { id: string }> {
  const meta = JSON.parse(await fs.readFile(metaPath(id), "utf8")) as Meta;
  return { id, ...meta };
}

export async function fileStream(id: string): Promise<ReadableStream> {
  const buf = await fs.readFile(blobPath(id));
  return Readable.toWeb(Readable.from(buf)) as ReadableStream;
}

export async function removeFile(id: string): Promise<void> {
  await fs.rm(blobPath(id), { force: true });
  await fs.rm(metaPath(id), { force: true });
}
