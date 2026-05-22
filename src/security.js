import crypto from "node:crypto";
import path from "node:path";

export function safeSegment(value) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    throw new Error("path segment is empty");
  }
  return normalized.replace(/[^A-Za-z0-9_.-]/g, "_");
}

export function siteKey(owner, repo) {
  return `${String(owner).toLowerCase()}/${String(repo).toLowerCase()}`;
}

export function safeJoin(root, unsafePath) {
  const cleanPath = decodeURIComponent(String(unsafePath || ""))
    .replaceAll("\\", "/")
    .replace(/^\/+/, "");
  const resolved = path.resolve(root, cleanPath);
  const resolvedRoot = path.resolve(root);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("path escapes root");
  }
  return resolved;
}

export function timingSafeEqualString(left, right) {
  const leftBuffer = Buffer.from(left || "", "utf8");
  const rightBuffer = Buffer.from(right || "", "utf8");
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function verifyWebhookSignature(rawBody, headers, secret) {
  if (!secret) {
    return true;
  }

  const expectedSha256 = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedSha1 = crypto.createHmac("sha1", secret).update(rawBody).digest("hex");
  const accepted = [
    [headers["x-gitea-signature"], expectedSha256],
    [headers["x-hub-signature-256"]?.replace(/^sha256=/, ""), expectedSha256],
    [headers["x-hub-signature"]?.replace(/^sha1=/, ""), expectedSha1]
  ].filter(Boolean);

  return accepted.some(([signature, expected]) => signature && timingSafeEqualString(String(signature), expected));
}

export function requireBearer(req, token) {
  if (!token) {
    return false;
  }
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match && timingSafeEqualString(match[1], token)) {
    return true;
  }
  const cookieToken = readCookie(req.headers.cookie || "", "pages_admin");
  return Boolean(cookieToken && timingSafeEqualString(cookieToken, token));
}

export function getBearerToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

export function readCookie(cookieHeader, name) {
  const cookies = String(cookieHeader || "").split(/;\s*/);
  for (const cookie of cookies) {
    const index = cookie.indexOf("=");
    if (index === -1) {
      continue;
    }
    const key = cookie.slice(0, index);
    const value = cookie.slice(index + 1);
    if (key === name) {
      return decodeURIComponent(value);
    }
  }
  return "";
}
