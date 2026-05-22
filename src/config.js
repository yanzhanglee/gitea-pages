import fs from "node:fs/promises";
import path from "node:path";
import { siteKey } from "./security.js";

const DEFAULT_LIMITS = {
  maxFiles: 5000,
  maxBytes: 200 * 1024 * 1024,
  maxFileBytes: 25 * 1024 * 1024
};

export async function loadConfig(configPath = process.env.PAGES_CONFIG || "config.json") {
  const absolutePath = path.resolve(configPath);
  const raw = await fs.readFile(absolutePath, "utf8");
  const parsed = JSON.parse(raw);
  const baseDir = path.dirname(absolutePath);

  const config = {
    listen: {
      host: parsed.listen?.host || "0.0.0.0",
      port: Number(parsed.listen?.port || process.env.PORT || 8080)
    },
    giteaBaseUrl: removeTrailingSlash(parsed.giteaBaseUrl || "https://egit.efunds.com.cn"),
    externalBaseUrl: removeTrailingSlash(parsed.externalBaseUrl || "https://pages.egit.efunds.com.cn"),
    storageDir: resolveMaybeRelative(baseDir, parsed.storageDir || "./data/pages"),
    workDir: resolveMaybeRelative(baseDir, parsed.workDir || "./work"),
    siteDbPath: resolveMaybeRelative(baseDir, parsed.siteDbPath || "./data/sites.json"),
    webhookSecret: process.env.PAGES_WEBHOOK_SECRET || parsed.webhookSecret || "",
    adminToken: process.env.PAGES_ADMIN_TOKEN || parsed.adminToken || "",
    giteaToken: process.env.GITEA_TOKEN || parsed.giteaToken || "",
    giteaCloneUser: process.env.GITEA_CLONE_USER || parsed.giteaCloneUser || "",
    giteaClonePassword: process.env.GITEA_CLONE_PASSWORD || parsed.giteaClonePassword || parsed.giteaToken || "",
    limits: {
      ...DEFAULT_LIMITS,
      ...(parsed.limits || {})
    },
    sites: normalizeSites(parsed.sites || [])
  };

  validateConfig(config);
  return config;
}

function resolveMaybeRelative(baseDir, value) {
  return path.isAbsolute(value) ? value : path.resolve(baseDir, value);
}

function removeTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function normalizeSites(sites) {
  return sites.map(normalizeSite);
}

export function normalizeSite(site) {
  const normalized = {
    owner: String(site.owner || "").trim(),
    repo: String(site.repo || "").trim(),
    branch: String(site.branch || "main").trim(),
    path: String(site.path || "/").replace(/^\/+/, ""),
    visibility: String(site.visibility || "repo_readers"),
    cloneUrl: site.cloneUrl ? String(site.cloneUrl).trim() : undefined
  };
  normalized.key = siteKey(normalized.owner, normalized.repo);
  return normalized;
}

function validateConfig(config) {
  if (!config.listen.port || Number.isNaN(config.listen.port)) {
    throw new Error("listen.port must be a number");
  }
  if (!Array.isArray(config.sites)) {
    throw new Error("sites must be an array");
  }
  const seen = new Set();
  for (const site of config.sites) {
    if (!site.owner || !site.repo || !site.branch) {
      throw new Error("each site requires owner, repo and branch");
    }
    if (seen.has(site.key)) {
      throw new Error(`duplicate site config: ${site.owner}/${site.repo}`);
    }
    seen.add(site.key);
  }
}
