// The performance layer. Hot paths (doc list, session user lookup, credential lookup)
// read from here, NOT from Google. A normal request = decrypt cookie + one cache hit.
// Upstash Redis when configured (shared across serverless instances); in-memory Map
// fallback otherwise (per-instance — fine for dev / single warm instance).
import { Redis } from "@upstash/redis";
import { env } from "./env";
import type { Credential, Document, User } from "./schema";
import * as store from "./store";

const redis =
  env.upstashConfigured && env.UPSTASH_REDIS_REST_URL
    ? new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN! })
    : null;

const mem = new Map<string, { v: unknown; exp: number }>();

async function cget<T>(key: string): Promise<T | null> {
  if (redis) return (await redis.get<T>(key)) ?? null;
  const e = mem.get(key);
  if (!e) return null;
  if (Date.now() > e.exp) {
    mem.delete(key);
    return null;
  }
  return e.v as T;
}
async function cset<T>(key: string, val: T, ttlSec: number): Promise<void> {
  if (redis) {
    await redis.set(key, val as object, { ex: ttlSec });
    return;
  }
  mem.set(key, { v: val, exp: Date.now() + ttlSec * 1000 });
}
async function cdel(key: string): Promise<void> {
  if (redis) await redis.del(key);
  else mem.delete(key);
}

const K = { index: "pd:index:v1", users: "pd:users:v1", creds: "pd:creds:v1" };
const TTL = { index: 300, users: 60, creds: 60 };

// Single-flight guard so a cold instance reading the Sheet does it once, not N times.
const inflight = new Map<string, Promise<unknown>>();
async function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p as Promise<T>;
}

export async function getIndex(): Promise<Document[]> {
  const hit = await cget<Document[]>(K.index);
  if (hit) return hit;
  return once(K.index, async () => {
    const docs = await store.listDocs();
    await cset(K.index, docs, TTL.index);
    return docs;
  });
}

export async function getUsers(): Promise<User[]> {
  const hit = await cget<User[]>(K.users);
  if (hit) return hit;
  return once(K.users, async () => {
    const users = await store.listUsers();
    await cset(K.users, users, TTL.users);
    return users;
  });
}

export async function getCredentials(): Promise<Credential[]> {
  const hit = await cget<Credential[]>(K.creds);
  if (hit) return hit;
  return once(K.creds, async () => {
    const creds = await store.listCredentials();
    await cset(K.creds, creds, TTL.creds);
    return creds;
  });
}

export async function getUserByEmail(email: string): Promise<User | null> {
  const e = email.trim().toLowerCase();
  return (await getUsers()).find((u) => u.email === e) ?? null;
}

export async function credentialsFor(email: string): Promise<Credential[]> {
  const e = email.trim().toLowerCase();
  return (await getCredentials()).filter((c) => c.email === e);
}

export const invalidateIndex = () => cdel(K.index);
export const invalidateUsers = () => cdel(K.users);
export const invalidateCreds = () => cdel(K.creds);
