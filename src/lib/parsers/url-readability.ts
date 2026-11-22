import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export interface CleanArticleResult {
  title: string;
  byline?: string;
  excerpt?: string;
  textContent: string;
  tables: string[];
  siteName?: string;
}

export class UrlInvalidError extends Error {
  constructor(message: string = "Invalid URL format. Please provide a well-formed HTTP or HTTPS URL.") {
    super(message);
    this.name = "UrlInvalidError";
  }
}

export class UrlDomainUnreachableError extends Error {
  constructor(message: string = "Domain unreachable / DNS error: Could not resolve or reach host domain.") {
    super(message);
    this.name = "UrlDomainUnreachableError";
  }
}

export class UrlBotWallError extends Error {
  status: number;
  constructor(
    message: string = "This website blocks automated reading (403/429 anti-bot protection). Please copy and paste the article text into the Notes tab instead.",
    status: number = 403
  ) {
    super(message);
    this.name = "UrlBotWallError";
    this.status = status;
  }
}

export class UrlNotFoundError extends Error {
  constructor(message: string = "Page not found (HTTP 404): The requested URL does not exist.") {
    super(message);
    this.name = "UrlNotFoundError";
  }
}

export class UrlFetchError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "UrlFetchError";
    this.status = status;
  }
}

export function isDnsOrUnreachableError(err: unknown): boolean {
  if (!err) return false;
  const errObj = err as any;
  const msg = String(errObj.message || "").toLowerCase();
  const code = String(errObj.code || errObj.cause?.code || "");
  const syscall = String(errObj.syscall || errObj.cause?.syscall || "");

  return (
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "ECONNREFUSED" ||
    code === "ECONNRESET" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    syscall === "getaddrinfo" ||
    msg.includes("enotfound") ||
    msg.includes("getaddrinfo") ||
    msg.includes("failed to resolve") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("name or service not known") ||
    msg.includes("could not resolve host")
  );
}

/**
 * Fallback reader using r.jina.ai when Cloudflare, 403 Forbidden,
 * or 401 Unauthorized blocks direct server-side article fetching.
 */
async function fetchJinaFallback(url: string, parsedUrl: URL): Promise<CleanArticleResult> {
  const jinaUrl = `https://r.jina.ai/${encodeURIComponent(url)}`;
  let jinaRes: Response;
  try {
    jinaRes = await fetch(jinaUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 (StatDeck Fallback Reader)",
        Accept: "text/plain,text/markdown,*/*",
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (jinaNetworkErr) {
    if (isDnsOrUnreachableError(jinaNetworkErr)) {
      throw new UrlDomainUnreachableError(
        `Domain unreachable / DNS error: Could not reach domain ${parsedUrl.hostname}.`
      );
    }
    throw jinaNetworkErr;
  }

  if (jinaRes.status === 403 || jinaRes.status === 401 || jinaRes.status === 429) {
    throw new UrlBotWallError(
      `This website blocks automated reading (${jinaRes.status} anti-bot protection). Please copy and paste the article text into the Notes tab instead.`,
      jinaRes.status
    );
  }

  if (jinaRes.status === 404) {
    throw new UrlNotFoundError(`Page not found (HTTP 404) at ${parsedUrl.hostname}.`);
  }

  if (!jinaRes.ok) {
    throw new UrlFetchError(
      `Failed to fetch URL content (HTTP ${jinaRes.status} via fallback)`,
      jinaRes.status
    );
  }

  const markdownText = await jinaRes.text();
  if (!markdownText || markdownText.trim().length < 20) {
    throw new Error("Unable to extract readable content from URL.");
  }

  // Parse Title from Jina markdown output if present (e.g. "Title: ...")
  let title = parsedUrl.hostname;
  const titleMatch = markdownText.match(/^Title:\s*(.+)$/m);
  if (titleMatch?.[1]) {
    title = titleMatch[1].trim();
  }

  // Parse Source if present
  let siteName = parsedUrl.hostname;
  const sourceMatch = markdownText.match(/^URL Source:\s*(.+)$/m);
  if (sourceMatch?.[1]) {
    try {
      siteName = new URL(sourceMatch[1].trim()).hostname;
    } catch {
      siteName = parsedUrl.hostname;
    }
  }

  // Extract clean text content, capping at 12,000 characters
  const cleanBody = markdownText
    .replace(/^Title:.*$/m, "")
    .replace(/^URL Source:.*$/m, "")
    .replace(/^Published Time:.*$/m, "")
    .replace(/^Markdown Content:\s*/m, "")
    .trim();

  const cappedContent = cleanBody.slice(0, 12000);

  return {
    title,
    siteName,
    textContent: cappedContent,
    tables: [],
  };
}

/**
 * Server-side article extraction: strips nav, headers, ads, footer,
 * extracts core text and tables, and caps at ~12,000 characters to prevent token bloat.
 * Automatically falls back to r.jina.ai on HTTP 403/401/429 blocks.
 */
export async function extractCleanArticleFromUrl(url: string): Promise<CleanArticleResult> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new UrlInvalidError("Invalid URL format. Please provide a well-formed URL (e.g. https://example.com/article).");
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new UrlInvalidError("Invalid URL format. Only HTTP and HTTPS protocols are supported.");
  }

  if (!parsedUrl.hostname || !parsedUrl.hostname.includes(".")) {
    throw new UrlInvalidError("Invalid URL format. The domain name is missing or incomplete.");
  }

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 (StatDeck Content Extractor)",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Upgrade-Insecure-Requests": "1",
      },
      signal: AbortSignal.timeout(12000),
    });
  } catch (fetchErr) {
    if (isDnsOrUnreachableError(fetchErr)) {
      throw new UrlDomainUnreachableError(
        `Domain unreachable / DNS error: Could not resolve or reach ${parsedUrl.hostname}. Please verify the domain name.`
      );
    }
    console.warn("Direct fetch error, falling back to r.jina.ai:", fetchErr);
    return fetchJinaFallback(url, parsedUrl);
  }

  // 404 Not Found
  if (response.status === 404) {
    throw new UrlNotFoundError(`Page not found (HTTP 404) at ${parsedUrl.hostname}.`);
  }

  // If Cloudflare or anti-bot blocks with 401, 403, or 429, fall back to r.jina.ai
  if (response.status === 403 || response.status === 401 || response.status === 429) {
    console.warn(`Direct fetch returned HTTP ${response.status}. Automatically falling back to r.jina.ai...`);
    try {
      return await fetchJinaFallback(url, parsedUrl);
    } catch (jinaErr) {
      if (isDnsOrUnreachableError(jinaErr)) {
        throw new UrlDomainUnreachableError(
          `Domain unreachable / DNS error: Could not resolve host ${parsedUrl.hostname}.`
        );
      }
      if (jinaErr instanceof UrlBotWallError) {
        throw jinaErr;
      }
      throw new UrlBotWallError(
        `This website blocks automated reading (${response.status} anti-bot protection). Please copy and paste the article text into the Notes tab instead.`,
        response.status
      );
    }
  }

  if (!response.ok) {
    try {
      return await fetchJinaFallback(url, parsedUrl);
    } catch (jinaErr) {
      if (isDnsOrUnreachableError(jinaErr)) {
        throw new UrlDomainUnreachableError(
          `Domain unreachable / DNS error: Could not resolve host ${parsedUrl.hostname}.`
        );
      }
      if (jinaErr instanceof UrlBotWallError) {
        throw jinaErr;
      }
      if (response.status === 404) {
        throw new UrlNotFoundError(`Page not found (HTTP 404) at ${parsedUrl.hostname}.`);
      }
      throw new UrlFetchError(
        `Failed to fetch page: HTTP ${response.status} ${response.statusText}`,
        response.status
      );
    }
  }

  const rawHtml = await response.text();
  const { document } = parseHTML(rawHtml);

  // Extract tabular tables first if present
  const extractedTables: string[] = [];
  const tableElements = document.querySelectorAll("table");
  tableElements.forEach((table, index) => {
    if (index < 4) {
      const text = table.textContent?.replace(/\s+/g, " ").trim();
      if (text && text.length > 20) {
        extractedTables.push(text.slice(0, 1500));
      }
    }
  });

  // Run Mozilla Readability
  const reader = new Readability(document as unknown as Document);
  const article = reader.parse();

  const title = article?.title || document.querySelector("title")?.textContent || parsedUrl.hostname;
  const siteName = article?.siteName || parsedUrl.hostname;
  const byline = article?.byline || undefined;
  const excerpt = article?.excerpt || undefined;

  let textContent = article?.textContent || "";
  // Strip excess whitespace and blank lines
  textContent = textContent
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n");

  // Truncate to maximum 12,000 characters (~2,500 words)
  const cappedContent = textContent.slice(0, 12000);

  return {
    title,
    byline,
    excerpt,
    textContent: cappedContent,
    tables: extractedTables,
    siteName,
  };
}
