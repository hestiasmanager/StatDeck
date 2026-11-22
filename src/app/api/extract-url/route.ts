import { NextRequest, NextResponse } from "next/server";
import {
  extractCleanArticleFromUrl,
  UrlInvalidError,
  UrlDomainUnreachableError,
  UrlBotWallError,
  UrlNotFoundError,
  UrlFetchError,
  isDnsOrUnreachableError,
} from "@/lib/parsers/url-readability";
import { checkRateLimit } from "@/lib/cache/rate-limit";

const BOT_WALL_ERROR_MESSAGE =
  "This website blocks automated reading (403/429 anti-bot protection). Please copy and paste the article text into the Notes tab instead.";

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";

    const rateLimitCheck = await checkRateLimit(`rate:url:${ip}`, 20, 600000);
    if (!rateLimitCheck.success) {
      return NextResponse.json(
        { error: "Too many URL extraction requests. Please wait." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";

    if (!rawUrl) {
      return NextResponse.json(
        { error: "Invalid URL format: A URL is required (e.g. https://example.com/article)." },
        { status: 400 }
      );
    }

    // Server-side URL syntax validation first
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return NextResponse.json(
        { error: "Invalid URL format: Please enter a well-formed URL (e.g. https://example.com/article)." },
        { status: 400 }
      );
    }

    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return NextResponse.json(
        { error: "Invalid URL format: Only http:// and https:// protocols are supported." },
        { status: 400 }
      );
    }

    if (!parsedUrl.hostname || !parsedUrl.hostname.includes(".")) {
      return NextResponse.json(
        { error: "Invalid URL format: The domain name is missing or incomplete." },
        { status: 400 }
      );
    }

    const article = await extractCleanArticleFromUrl(parsedUrl.toString());

    // Check if extracted text is under 600 characters and matches anti-bot/blocking patterns
    const rawText = (article.textContent || "").trim();
    const combinedText = `${article.title || ""} ${rawText}`.trim();
    const isUnder600Chars = rawText.length < 600 || combinedText.length < 600;

    const lowerText = `${article.title || ""} ${rawText}`.toLowerCase();
    const matchesBlockedKeyword =
      lowerText.includes("access denied") ||
      lowerText.includes("403 forbidden") ||
      lowerText.includes("just a moment...") ||
      lowerText.includes("just a moment") ||
      lowerText.includes("enable javascript and cookies") ||
      lowerText.includes("attention required! | cloudflare") ||
      lowerText.includes("verify you are human") ||
      lowerText.includes("turnstile");

    if (isUnder600Chars && matchesBlockedKeyword) {
      return NextResponse.json(
        { error: BOT_WALL_ERROR_MESSAGE },
        { status: 422 }
      );
    }

    // Assemble text for LLM synthesis
    const sections: string[] = [];
    if (article.title) sections.push(`Title: ${article.title}`);
    if (article.siteName) sections.push(`Source: ${article.siteName}`);
    if (article.excerpt) sections.push(`Summary: ${article.excerpt}`);
    if (article.textContent) sections.push(`\nArticle Body:\n${article.textContent}`);
    if (article.tables.length > 0) {
      sections.push(`\nExtracted Data Tables:\n${article.tables.join("\n\n")}`);
    }

    const aggregatedContent = sections.join("\n\n");
    // Truncate to maximum 15,000 characters to prevent prompt bloat and LLM timeouts
    const cleanedContent =
      aggregatedContent.length > 15000
        ? aggregatedContent.slice(0, 15000).trim()
        : aggregatedContent;

    return NextResponse.json({
      success: true,
      title: article.title,
      siteName: article.siteName,
      cleanedContent,
    });
  } catch (err: unknown) {
    console.error("URL extraction error:", err);

    if (err instanceof UrlInvalidError) {
      return NextResponse.json(
        { error: err.message },
        { status: 400 }
      );
    }

    if (err instanceof UrlDomainUnreachableError || isDnsOrUnreachableError(err)) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Domain unreachable / DNS error: The target domain could not be resolved or reached." },
        { status: 502 }
      );
    }

    if (err instanceof UrlBotWallError) {
      return NextResponse.json(
        { error: err.message },
        { status: 422 }
      );
    }

    if (err instanceof UrlNotFoundError) {
      return NextResponse.json(
        { error: err.message },
        { status: 404 }
      );
    }

    const isHttp403Or429 =
      (err instanceof UrlFetchError && (err.status === 403 || err.status === 429 || err.status === 401)) ||
      (typeof err === "object" &&
        err !== null &&
        "status" in err &&
        ((err as { status: unknown }).status === 403 ||
          (err as { status: unknown }).status === 429 ||
          (err as { status: unknown }).status === 401)) ||
      (err instanceof Error && /HTTP\s+(401|403|429)/i.test(err.message));

    if (isHttp403Or429) {
      return NextResponse.json(
        { error: BOT_WALL_ERROR_MESSAGE },
        { status: 422 }
      );
    }

    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch and parse URL content" },
      { status: 500 }
    );
  }
}
