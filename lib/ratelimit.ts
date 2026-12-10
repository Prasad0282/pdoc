import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { env } from "./env";

// 10 requests / minute / key on auth endpoints. No-op (always allow) when Upstash
// isn't configured — dev stays frictionless; enable Upstash in prod to make it real.
const limiter =
  env.upstashConfigured && env.UPSTASH_REDIS_REST_URL
    ? new Ratelimit({
        redis: new Redis({
          url: env.UPSTASH_REDIS_REST_URL,
          token: env.UPSTASH_REDIS_REST_TOKEN!,
        }),
        limiter: Ratelimit.slidingWindow(10, "60 s"),
        prefix: "pd:rl",
      })
    : null;

export async function rateLimit(key: string): Promise<boolean> {
  if (!limiter) return true;
  const { success } = await limiter.limit(key);
  return success;
}

export function clientIp(req: Request): string {
  const h = (k: string) => (req.headers.get(k) ?? "").split(",")[0]!.trim();
  // Only headers our edge/platform overwrites per-request are trustworthy. The leftmost
  // x-forwarded-for value is client-controlled (Vercel/Cloudflare append the real IP after
  // it), so trusting it lets an attacker rotate it to evade per-IP rate limits. Prefer the
  // authoritative headers; x-forwarded-for is a last-resort dev fallback only.
  return (
    h("cf-connecting-ip") ||
    h("x-vercel-forwarded-for") ||
    h("x-real-ip") ||
    h("x-forwarded-for") ||
    "unknown"
  );
}
