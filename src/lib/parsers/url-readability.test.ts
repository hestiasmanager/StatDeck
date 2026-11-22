import {
  UrlInvalidError,
  UrlDomainUnreachableError,
  UrlBotWallError,
  UrlNotFoundError,
  isDnsOrUnreachableError,
} from "./url-readability";

export function testUrlErrorDistinction() {
  console.log("Running URL error distinction tests...");

  // 1. DNS / Unreachable error detection
  const dnsErrors = [
    { code: "ENOTFOUND", syscall: "getaddrinfo", message: "getaddrinfo ENOTFOUND invalid-domain-xyz.com" },
    { code: "EAI_AGAIN", message: "EAI_AGAIN dns lookup timed out" },
    { code: "ECONNREFUSED", message: "connect ECONNREFUSED 127.0.0.1:443" },
    { code: "ECONNRESET", message: "socket hang up ECONNRESET" },
    new Error("TypeError: Failed to resolve host name"),
  ];

  for (const err of dnsErrors) {
    if (!isDnsOrUnreachableError(err)) {
      throw new Error(`Expected isDnsOrUnreachableError to be true for ${JSON.stringify(err)}`);
    }
  }
  console.log("[PASS] isDnsOrUnreachableError correctly classifies DNS and connection failures.");

  // Non-DNS errors should NOT be classified as DNS
  const nonDnsErrors = [
    { message: "HTTP 403 Forbidden" },
    { message: "Access Denied" },
    { status: 403 },
    { status: 429 },
    new Error("Timeout waiting for response body"),
  ];

  for (const err of nonDnsErrors) {
    if (isDnsOrUnreachableError(err)) {
      throw new Error(`Expected isDnsOrUnreachableError to be false for non-DNS error ${JSON.stringify(err)}`);
    }
  }
  console.log("[PASS] isDnsOrUnreachableError correctly rejects HTTP and bot-wall errors.");

  // 2. Error classes instantiated with proper names
  const invalidErr = new UrlInvalidError("Malformed URL");
  if (invalidErr.name !== "UrlInvalidError") throw new Error("Invalid name for UrlInvalidError");

  const unreachableErr = new UrlDomainUnreachableError("Domain unreachable");
  if (unreachableErr.name !== "UrlDomainUnreachableError") throw new Error("Invalid name for UrlDomainUnreachableError");

  const botWallErr = new UrlBotWallError("Bot wall hit", 403);
  if (botWallErr.name !== "UrlBotWallError" || botWallErr.status !== 403) throw new Error("Invalid UrlBotWallError");

  const notFoundErr = new UrlNotFoundError("Not found");
  if (notFoundErr.name !== "UrlNotFoundError") throw new Error("Invalid UrlNotFoundError");

  console.log("[PASS] URL custom error classes instantiate properly.");
  console.log("All URL classification tests passed!");
}

if (process.argv[1]?.endsWith("url-readability.test.ts")) {
  testUrlErrorDistinction();
}
