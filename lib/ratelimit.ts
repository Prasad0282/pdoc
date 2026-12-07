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
  const xff = req.headers.get("x-forwarded-for");
  return (xff?.split(",")[0] ?? "").trim() || "unknown";
}
