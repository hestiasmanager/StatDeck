import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { DeckSchema, normalizeExtractionDeck, type DeckAST } from "@/lib/schemas/deck-schema";
import { saveSharedDeck, getSharedDeck, SharedDeckRecord } from "@/lib/share/share-store";
import { checkRateLimit } from "@/lib/cache/rate-limit";

export type { SharedDeckRecord };

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";

    const rateLimitCheck = await checkRateLimit(`rate:share:${ip}`, 30, 600000);
    if (!rateLimitCheck.success) {
      return NextResponse.json(
        {
          error: "Rate limit exceeded. Please wait a few minutes before creating more share links.",
          reset: rateLimitCheck.reset,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil((rateLimitCheck.reset - Date.now()) / 1000)),
          },
        }
      );
    }

    const body = await req.json();
    const { ast, format = "carousel", templateId, projectId } = body;

    if (!ast) {
      return NextResponse.json(
        { error: "Missing AST in request body." },
        { status: 400 }
      );
    }

    // Validate AST schema
    let resolvedAst: DeckAST;
    const parseResult = DeckSchema.safeParse(ast);
    if (!parseResult.success) {
      const issueDetails = parseResult.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      console.error("[/api/share] Invalid Deck AST:", issueDetails, parseResult.error.format());

      // Attempt resilient fallback normalization
      let fallbackData: DeckAST | null = null;
      try {
        const normalized = normalizeExtractionDeck(ast, format, templateId);
        const secondParse = DeckSchema.safeParse(normalized);
        if (secondParse.success) {
          fallbackData = secondParse.data;
        }
      } catch (normErr) {
        console.warn("[/api/share] Normalization fallback attempt failed:", normErr);
      }

      if (!fallbackData) {
        return NextResponse.json(
          {
            error: `Invalid Deck AST: ${issueDetails}`,
            details: issueDetails,
            issues: parseResult.error.format(),
          },
          { status: 422 }
        );
      }

      resolvedAst = fallbackData;
    } else {
      resolvedAst = parseResult.data;
    }

    // Generate unique 10-char token
    const token = crypto.randomBytes(6).toString("base64url").slice(0, 10);
    const resolvedTemplateId = templateId || resolvedAst.templateId || "editorial-slate";

    const record: SharedDeckRecord = {
      id: token,
      ast: resolvedAst,
      format: format || resolvedAst.format || "carousel",
      templateId: resolvedTemplateId,
      createdAt: Date.now(),
    };

    // Await and persist to Redis and/or Supabase
    const persistResult = await saveSharedDeck(record, projectId);
    if (!persistResult.ok) {
      return NextResponse.json(
        { error: persistResult.error || "Failed to persist share link to storage." },
        { status: 500 }
      );
    }

    const hostHeader =
      req.headers.get("x-forwarded-host") ||
      req.headers.get("host") ||
      (process.env.NEXT_PUBLIC_APP_URL
        ? process.env.NEXT_PUBLIC_APP_URL.replace(/^https?:\/\//, "")
        : "stat-deck.vercel.app");

    const protocol = hostHeader.includes("localhost") ? "http" : "https";
    const finalToken = persistResult.token || token;
    const shareUrl = `${protocol}://${hostHeader}/s/${finalToken}`;

    return NextResponse.json({
      ok: true,
      token: finalToken,
      shareUrl,
      source: persistResult.source,
    });
  } catch (err) {
    console.error("Error creating share link:", err);
    return NextResponse.json(
      { error: "Failed to create share link." },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";

    const rateLimitCheck = await checkRateLimit(`rate:share:get:${ip}`, 100, 60000);
    if (!rateLimitCheck.success) {
      return NextResponse.json(
        { error: "Too many share fetch requests. Please slow down." },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token");

    if (!token) {
      return NextResponse.json({ error: "Missing token parameter." }, { status: 400 });
    }

    const record = await getSharedDeck(token);

    if (!record) {
      return NextResponse.json(
        { error: "Presentation not found or expired." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, data: record });
  } catch (err) {
    console.error("Error retrieving shared deck:", err);
    return NextResponse.json(
      { error: "Failed to retrieve shared deck." },
      { status: 500 }
    );
  }
}
