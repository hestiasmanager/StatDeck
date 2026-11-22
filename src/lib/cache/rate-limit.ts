import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

type Unit = "ms" | "s" | "m" | "h" | "d";
type Duration = `${number} ${Unit}` | `${number}${Unit}`;

function formatWindow(windowMs: number): Duration {
  if (windowMs % 3600000 === 0 && windowMs >= 3600000) {
    return `${windowMs / 3600000} h`;
  }
  if (windowMs % 60000 === 0 && windowMs >= 60000) {
    return `${windowMs / 60000} m`;
  }
  if (windowMs % 1000 === 0 && windowMs >= 1000) {
    return `${windowMs / 1000} s`;
  }
  return `${windowMs} ms`;
}

const hasRedisEnv =
  Boolean(process.env.UPSTASH_REDIS_REST_URL) &&
  Boolean(process.env.UPSTASH_REDIS_REST_TOKEN);

// Module-level Redis singleton
const redisClient = hasRedisEnv
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    })
  : null;

// Module-level Ratelimit instance cache per (limit, windowMs) configuration
const ratelimitInstances = new Map<string, Ratelimit>();

function getRatelimit(limit: number, windowMs: number): Ratelimit | null {
  if (!redisClient) return null;
  const key = `${limit}:${windowMs}`;
  let instance = ratelimitInstances.get(key);
  if (!instance) {
    instance = new Ratelimit({
      redis: redisClient,
      limiter: Ratelimit.slidingWindow(limit, formatWindow(windowMs)),
      analytics: true,
      prefix: "statdeck:ratelimit",
    });
    ratelimitInstances.set(key, instance);
  }
  return instance;
}

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

export async function checkRateLimit(
  identifier: string,
  limit: number = 10,
  windowMs: number = 600000 // 10 minutes default
): Promise<{ success: boolean; limit: number; remaining: number; reset: number }> {
  const ratelimit = getRatelimit(limit, windowMs);
  if (ratelimit) {
    try {
      const result = await ratelimit.limit(identifier);
      return {
        success: result.success,
        limit: result.limit,
        remaining: result.remaining,
        reset: result.reset,
      };
    } catch (err) {
      console.warn("Upstash ratelimit error, falling back to memory:", err);
    }
  }

  // In-memory sliding window fallback
  const now = Date.now();
  const bucket = memoryBuckets.get(identifier);

  if (!bucket || now > bucket.resetAt) {
    memoryBuckets.set(identifier, {
      count: 1,
      resetAt: now + windowMs,
    });
    return {
      success: true,
      limit,
      remaining: limit - 1,
      reset: now + windowMs,
    };
  }

  if (bucket.count >= limit) {
    return {
      success: false,
      limit,
      remaining: 0,
      reset: bucket.resetAt,
    };
  }

  bucket.count += 1;
  return {
    success: true,
    limit,
    remaining: limit - bucket.count,
    reset: bucket.resetAt,
  };
}
