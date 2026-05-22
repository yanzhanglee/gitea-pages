import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { safeJoin } from "./security.js";

const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".htm", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".txt", "text/plain; charset=utf-8"],
  [".xml", "application/xml; charset=utf-8"],
  [".pdf", "application/pdf"],
  [".wasm", "application/wasm"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"]
]);

export async function servePages(req, res, registry, publisher) {
  const url = new URL(req.url, "http://pages.local");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length < 2) {
    return sendText(res, 404, "site not found\n");
  }

  const [owner, repo, ...rest] = parts;
  const site = registry.find(owner, repo);
  if (!site) {
    return sendText(res, 404, "site not configured\n");
  }

  const current = await publisher.current(site);
  if (!current) {
    return sendText(res, 404, "site has not been published\n");
  }

  const root = publisher.deploymentRoot(current);
  const requestPath = rest.join("/") || "index.html";
  let filePath;
  try {
    filePath = safeJoin(root, requestPath);
  } catch {
    return sendText(res, 400, "bad path\n");
  }

  const result = await resolveStaticPath(root, filePath, requestPath);
  if (!result) {
    return serveSite404(req, res, root);
  }

  const headers = securityHeaders();
  headers["content-type"] = MIME_TYPES.get(path.extname(result.filePath).toLowerCase()) || "application/octet-stream";
  headers["cache-control"] = result.cacheable ? "public, max-age=300" : "no-cache";
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(result.filePath).pipe(res);
}

async function resolveStaticPath(root, filePath, requestPath) {
  try {
    const stat = await fsp.stat(filePath);
    if (stat.isDirectory()) {
      const indexPath = path.join(filePath, "index.html");
      const indexStat = await fsp.stat(indexPath);
      if (!indexStat.isFile()) {
        return null;
      }
      return { filePath: indexPath, cacheable: false };
    }
    if (stat.isFile()) {
      return { filePath, cacheable: !requestPath.endsWith(".html") };
    }
    return null;
  } catch (error) {
    if (error.code === "ENOENT") {
      const htmlFallback = await tryFile(path.join(root, `${requestPath.replace(/^\/+/, "")}.html`));
      return htmlFallback ? { filePath: htmlFallback, cacheable: false } : null;
    }
    throw error;
  }
}

async function serveSite404(req, res, root) {
  const site404 = await tryFile(path.join(root, "404.html"));
  if (site404) {
    res.writeHead(404, {
      ...securityHeaders(),
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache"
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(site404).pipe(res);
    return;
  }
  return sendText(res, 404, "not found\n");
}

async function tryFile(filePath) {
  try {
    const stat = await fsp.stat(filePath);
    return stat.isFile() ? filePath : null;
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export function securityHeaders() {
  return {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "SAMEORIGIN"
  };
}

export function sendJson(res, status, body) {
  res.writeHead(status, {
    ...securityHeaders(),
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-cache"
  });
  res.end(`${JSON.stringify(body, null, 2)}\n`);
}

export function sendText(res, status, body) {
  res.writeHead(status, {
    ...securityHeaders(),
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-cache"
  });
  res.end(body);
}
