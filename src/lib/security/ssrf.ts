/**
 * SSRF (Server-Side Request Forgery) Protection Validator
 *
 * Enforces:
 * 1. Only http: and https: protocols.
 * 2. Blocks localhost and loopback (127.0.0.0/8, ::1, [::1]).
 * 3. Blocks private IP ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7).
 * 4. Blocks link-local & cloud metadata IPs (169.254.0.0/16 including 169.254.169.254, fe80::/10).
 * 5. Blocks cloud provider metadata domains (metadata.google.internal, instance-data, .internal, .local, .lan).
 */

export interface SsrfValidationResult {
  valid: boolean;
  error?: string;
  parsedUrl?: URL;
}

export function validateSsrfSafeUrl(rawUrl: string): SsrfValidationResult {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, error: "A valid URL string is required." };
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Invalid URL format: Unable to parse URL." };
  }

  // 1. Protocol check: only http: and https: allowed
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      error: `Forbidden protocol '${parsed.protocol}'. Only http:// and https:// are supported.`,
    };
  }

  // 2. Normalize hostname (strip IPv6 brackets if any)
  let host = parsed.hostname.toLowerCase().trim();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1).toLowerCase().trim();
  }
  // Strip trailing dot if present
  if (host.endsWith(".")) {
    host = host.slice(0, -1);
  }

  if (!host) {
    return { valid: false, error: "Invalid URL: Hostname is empty." };
  }

  // 3. Block localhost and internal names
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home") ||
    host.endsWith(".corp") ||
    host === "metadata.google.internal" ||
    host === "instance-data"
  ) {
    return {
      valid: false,
      error: `Access to local/internal host '${host}' is blocked for security.`,
    };
  }

  // 4. Check for IPv6 addresses
  // Loopback
  if (host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "::") {
    return { valid: false, error: "Access to IPv6 loopback addresses is blocked." };
  }
  // IPv6 Link-local: fe80::/10 (fe8, fe9, fea, feb)
  if (/^fe[89ab][0-9a-f]?::/i.test(host) || host.startsWith("fe80:")) {
    return { valid: false, error: "Access to IPv6 link-local addresses is blocked." };
  }
  // IPv6 Unique Local (ULA): fc00::/7 (fc, fd)
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) {
    return { valid: false, error: "Access to IPv6 private ULA addresses is blocked." };
  }
  // IPv4-mapped IPv6: ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (host.startsWith("::ffff:") || host.startsWith("0:0:0:0:0:ffff:")) {
    const v4Part = host.replace(/^.*ffff:/i, "");
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4Part)) {
      host = v4Part; // Fall through to IPv4 check
    } else {
      return { valid: false, error: "Access to IPv4-mapped IPv6 addresses is blocked." };
    }
  }

  // 5. Check for IPv4 addresses
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = host.match(ipv4Regex);
  if (match) {
    const o1 = parseInt(match[1], 10);
    const o2 = parseInt(match[2], 10);
    const o3 = parseInt(match[3], 10);
    const o4 = parseInt(match[4], 10);

    if (o1 > 255 || o2 > 255 || o3 > 255 || o4 > 255) {
      return { valid: false, error: "Invalid IPv4 address." };
    }

    // 0.0.0.0/8
    if (o1 === 0) {
      return { valid: false, error: "Access to 0.0.0.0/8 addresses is blocked." };
    }
    // 127.0.0.0/8 (Loopback)
    if (o1 === 127) {
      return { valid: false, error: "Access to loopback IP addresses (127.x.x.x) is blocked." };
    }
    // 10.0.0.0/8 (Private Class A)
    if (o1 === 10) {
      return { valid: false, error: "Access to private IP addresses (10.x.x.x) is blocked." };
    }
    // 172.16.0.0/12 (Private Class B: 172.16.x.x - 172.31.x.x)
    if (o1 === 172 && o2 >= 16 && o2 <= 31) {
      return { valid: false, error: "Access to private IP addresses (172.16.x.x - 172.31.x.x) is blocked." };
    }
    // 192.168.0.0/16 (Private Class C)
    if (o1 === 192 && o2 === 168) {
      return { valid: false, error: "Access to private IP addresses (192.168.x.x) is blocked." };
    }
    // 169.254.0.0/16 (Link-local & AWS/GCP/Azure Cloud Metadata 169.254.169.254)
    if (o1 === 169 && o2 === 254) {
      return { valid: false, error: "Access to link-local and cloud metadata IP addresses (169.254.x.x) is blocked." };
    }
    // 100.64.0.0/10 (Carrier-Grade NAT)
    if (o1 === 100 && o2 >= 64 && o2 <= 127) {
      return { valid: false, error: "Access to shared/carrier-grade NAT IP addresses is blocked." };
    }
    // 224.0.0.0/4 (Multicast)
    if (o1 >= 224 && o1 <= 239) {
      return { valid: false, error: "Access to multicast IP addresses is blocked." };
    }
    // 240.0.0.0/4 (Reserved)
    if (o1 >= 240) {
      return { valid: false, error: "Access to reserved IP addresses is blocked." };
    }
  }

  // 6. Hostname must contain at least one dot
  if (!host.includes(".")) {
    return {
      valid: false,
      error: "Invalid URL: Domain name is missing a top-level domain.",
    };
  }

  return { valid: true, parsedUrl: parsed };
}
