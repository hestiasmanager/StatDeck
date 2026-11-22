import { redis } from "@/lib/cache/redis";
import { db } from "@/lib/db/client";
import { projects } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { createClient } from "@supabase/supabase-js";
import type { DeckAST } from "@/lib/schemas/deck-schema";

export interface SharedDeckRecord {
  id: string;
  ast: unknown;
  format: string;
  templateId: string;
  createdAt: number;
}

function getSupabaseStorageConfig(requireServiceKey = true) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url) {
    throw new Error("Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL");
  }
  if (requireServiceKey && !serviceKey) {
    throw new Error("Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY");
  }
  const key = serviceKey || anonKey;
  if (!key) {
    throw new Error("Missing required Supabase API key: SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY");
  }

  return { url, key };
}

/**
 * Persists a presentation deck across available storage engines (Redis, Supabase Storage, and PostgreSQL).
 */
export async function saveSharedDeck(
  record: SharedDeckRecord,
  projectId?: string
): Promise<{ ok: boolean; source: string; error?: string }> {
  let isPersisted = false;
  const sources: string[] = [];
  const errors: string[] = [];

  // 1. Persist to Upstash Redis (if configured)
  try {
    const redisKey = `statdeck:share:${record.id}`;
    // 30 days TTL (2,592,000 seconds)
    await redis.set(redisKey, record, { ex: 30 * 24 * 60 * 60 });
    if (Boolean(process.env.UPSTASH_REDIS_REST_URL) && Boolean(process.env.UPSTASH_REDIS_REST_TOKEN)) {
      isPersisted = true;
      sources.push("redis");
    }
  } catch (err) {
    errors.push(`Redis: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Persist to Supabase Storage (statdeck-shares bucket)
  try {
    const { url, key } = getSupabaseStorageConfig(true);
    const sb = createClient(url, key);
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
    return { ok: true, source: sources.join("+") };
  }

  return {
    ok: false,
    source: "none",
    error: `Failed to persist shared deck: ${errors.join("; ") || "All remote storage engines failed"}`,
  };
}

/**
 * Retrieves a shared presentation by token across Redis, Supabase Storage, and PostgreSQL.
 */
export async function getSharedDeck(token: string): Promise<SharedDeckRecord | null> {
  if (!token) return null;

  // 1. Check Redis cache
  try {
    const record = await redis.get<SharedDeckRecord>(`statdeck:share:${token}`);
    if (record?.ast) {
      return record;
    }
  } catch {
    // Redis offline or missing
  }

  // 2. Check Supabase Storage (Public CDN or Client Download)
  try {
    const { url, key } = getSupabaseStorageConfig(false);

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
  } catch {
    // Supabase config not available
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
