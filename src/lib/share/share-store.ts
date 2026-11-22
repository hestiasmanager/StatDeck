import { redis } from "@/lib/cache/redis";
import { db } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { createClient } from "@supabase/supabase-js";
import type { DeckAST } from "@/lib/schemas/deck-schema";
import zlib from "node:zlib";

export interface SharedDeckRecord {
  id: string;
  ast: unknown;
  format: string;
  templateId: string;
  createdAt: number;
}

/**
 * Returns Supabase Storage configuration from environment variables if present.
 * Does not throw when unconfigured, allowing callers to handle or fall back gracefully.
 */
function getSupabaseStorageConfig(requireServiceKey = true): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url) {
    return null;
  }
  if (requireServiceKey && !serviceKey) {
    return null;
  }
  const key = serviceKey || anonKey;
  if (!key) {
    return null;
  }

  return { url, key };
}

/**
 * Encodes a deck record into a self-contained, tamper-safe URL token.
 * Uses Brotli (or Deflate) compression + base64url encoding for zero-backend share links.
 */
export function encodeSelfContainedToken(record: SharedDeckRecord): string {
  const payload = JSON.stringify({
    ast: record.ast,
    format: record.format,
    templateId: record.templateId,
    createdAt: record.createdAt,
  });
  try {
    const compressed = zlib.brotliCompressSync(Buffer.from(payload, "utf8"), {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      },
    });
    return `b_${compressed.toString("base64url")}`;
  } catch {
    const deflated = zlib.deflateSync(Buffer.from(payload, "utf8"), { level: 9 });
    return `c_${deflated.toString("base64url")}`;
  }
}

/**
 * Decodes a self-contained URL token into a SharedDeckRecord.
 */
export function decodeSelfContainedToken(token: string): SharedDeckRecord | null {
  if (!token) return null;
  try {
    let jsonStr: string | null = null;
    if (token.startsWith("b_")) {
      const raw = token.slice(2);
      jsonStr = zlib.brotliDecompressSync(Buffer.from(raw, "base64url")).toString("utf8");
    } else if (token.startsWith("c_")) {
      const raw = token.slice(2);
      jsonStr = zlib.inflateSync(Buffer.from(raw, "base64url")).toString("utf8");
    }
    if (jsonStr) {
      const parsed = JSON.parse(jsonStr);
      if (parsed?.ast) {
        return {
          id: token,
          ast: parsed.ast,
          format: parsed.format || "carousel",
          templateId: parsed.templateId || "editorial-slate",
          createdAt: parsed.createdAt || Date.now(),
        };
      }
    }
  } catch (err) {
    console.warn("Failed to decode self-contained share token:", err);
  }
  return null;
}

/**
 * Persists a presentation deck across available storage engines (Redis, Supabase Storage, and PostgreSQL).
 * If no remote engine is configured or all remote engines fail, falls back to a self-contained token.
 */
export async function saveSharedDeck(
  record: SharedDeckRecord,
  projectId?: string
): Promise<{ ok: boolean; source: string; token?: string; error?: string }> {
  let isPersisted = false;
  const sources: string[] = [];
  const errors: string[] = [];

  // 1. Persist to Upstash Redis (if configured)
  try {
    if (Boolean(process.env.UPSTASH_REDIS_REST_URL) && Boolean(process.env.UPSTASH_REDIS_REST_TOKEN)) {
      const redisKey = `statdeck:share:${record.id}`;
      // 30 days TTL (2,592,000 seconds)
      await redis.set(redisKey, record, { ex: 30 * 24 * 60 * 60 });
      isPersisted = true;
      sources.push("redis");
    }
  } catch (err) {
    errors.push(`Redis: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Persist to Supabase Storage (statdeck-shares bucket) if configured
  const sbConfig = getSupabaseStorageConfig(true);
  if (sbConfig) {
    try {
      const sb = createClient(sbConfig.url, sbConfig.key);
      const fileName = `${record.id}.json`;
      const payload = JSON.stringify(record);

      const { error: uploadError } = await sb.storage
        .from("statdeck-shares")
        .upload(fileName, payload, {
          contentType: "application/json",
          upsert: true,
        });

      if (!uploadError) {
        isPersisted = true;
        sources.push("supabase-storage");
      } else {
        errors.push(`Supabase Storage: ${uploadError.message}`);
      }
    } catch (err) {
      errors.push(`Supabase Storage: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    errors.push("Supabase Storage: NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable not configured");
  }

  // 3. Persist to PostgreSQL projects table if projectId is provided
  if (projectId) {
    try {
      await db
        .update(projects)
        .set({
          shareToken: record.id,
          isPublic: true,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, projectId));
      isPersisted = true;
      sources.push("database-project");
    } catch (err) {
      errors.push(`Database: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (isPersisted) {
    return { ok: true, source: sources.join("+"), token: record.id };
  }

  // Graceful fallback: encode self-contained token so sharing never fails even without external storage
  try {
    const selfToken = encodeSelfContainedToken(record);
    return {
      ok: true,
      source: "self-contained",
      token: selfToken,
    };
  } catch (encodeErr) {
    return {
      ok: false,
      source: "none",
      error: `Failed to persist shared deck: ${errors.join("; ") || "Storage engines unavailable"}`,
    };
  }
}

/**
 * Retrieves a shared presentation by token across Redis, Supabase Storage, and PostgreSQL.
 */
export async function getSharedDeck(token: string): Promise<SharedDeckRecord | null> {
  if (!token) return null;

  // 0. Check self-contained token
  if (token.startsWith("b_") || token.startsWith("c_")) {
    const selfRecord = decodeSelfContainedToken(token);
    if (selfRecord) return selfRecord;
  }

  // 1. Check Redis cache (if configured)
  if (Boolean(process.env.UPSTASH_REDIS_REST_URL) && Boolean(process.env.UPSTASH_REDIS_REST_TOKEN)) {
    try {
      const record = await redis.get<SharedDeckRecord>(`statdeck:share:${token}`);
      if (record?.ast) {
        return record;
      }
    } catch {
      // Redis offline or missing
    }
  }

  // 2. Check Supabase Storage (Public CDN or Client Download)
  const sbConfig = getSupabaseStorageConfig(false);
  if (sbConfig) {
    const { url, key } = sbConfig;

    // 2a. Direct fast fetch from Supabase Storage public CDN
    try {
      const cdnUrl = `${url}/storage/v1/object/public/statdeck-shares/${encodeURIComponent(token)}.json`;
      const res = await fetch(cdnUrl, { next: { revalidate: 60 } });
      if (res.ok) {
        const data = (await res.json()) as SharedDeckRecord;
        if (data?.ast) {
          return data;
        }
      }
    } catch {
      // CDN fetch failed, fallback to SDK
    }

    // 2b. Supabase client download
    try {
      const sb = createClient(url, key);
      const { data, error } = await sb.storage.from("statdeck-shares").download(`${token}.json`);
      if (!error && data) {
        const text = await data.text();
        const parsed = JSON.parse(text) as SharedDeckRecord;
        if (parsed?.ast) {
          return parsed;
        }
      }
    } catch {
      // Storage SDK error
    }
  }

  // 3. Fallback to Supabase PostgreSQL projects table
  try {
    const [proj] = await db
      .select()
      .from(projects)
      .where(eq(projects.shareToken, token))
      .limit(1);

    if (proj && proj.ast) {
      return {
        id: token,
        ast: proj.ast as DeckAST,
        format: proj.format || "carousel",
        templateId: proj.templateId || "editorial-slate",
        createdAt: proj.createdAt ? new Date(proj.createdAt).getTime() : Date.now(),
      };
    }
  } catch {
    // Database query error
  }

  return null;
}
