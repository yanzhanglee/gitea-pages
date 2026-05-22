import fs from "node:fs/promises";
import path from "node:path";
import { normalizeSite } from "./config.js";
import { siteKey } from "./security.js";

export class SiteRegistry {
  constructor(sites, dbPath = null) {
    this.dbPath = dbPath;
    const normalizedSites = sites.map(normalizeSite);
    this.sites = new Map(normalizedSites.map((site) => [site.key, site]));
  }

  static async load(dbPath, seedSites = []) {
    try {
      const parsed = JSON.parse(await fs.readFile(dbPath, "utf8"));
      return new SiteRegistry((parsed.sites || []).map(normalizeSite), dbPath);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      const registry = new SiteRegistry(seedSites.map(normalizeSite), dbPath);
      await registry.save();
      return registry;
    }
  }

  list() {
    return [...this.sites.values()].sort((a, b) => `${a.owner}/${a.repo}`.localeCompare(`${b.owner}/${b.repo}`));
  }

  find(owner, repo) {
    return this.sites.get(siteKey(owner, repo));
  }

  matchPush(owner, repo, branch) {
    const site = this.find(owner, repo);
    if (!site) {
      return null;
    }
    return site.branch === branch ? site : null;
  }

  async upsert(siteInput) {
    const site = normalizeSite(siteInput);
    validateSite(site);
    this.sites.set(site.key, site);
    await this.save();
    return site;
  }

  async delete(owner, repo) {
    const deleted = this.sites.delete(siteKey(owner, repo));
    if (deleted) {
      await this.save();
    }
    return deleted;
  }

  async save() {
    if (!this.dbPath) {
      return;
    }
    await fs.mkdir(path.dirname(this.dbPath), { recursive: true });
    const target = this.dbPath;
    const temp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify({ sites: this.list() }, null, 2));
    await fs.rename(temp, target);
  }
}

function validateSite(site) {
  if (!site.owner || !site.repo || !site.branch) {
    throw new Error("owner, repo and branch are required");
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(site.owner)) {
    throw new Error("owner contains unsupported characters");
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(site.repo)) {
    throw new Error("repo contains unsupported characters");
  }
  if (site.path.includes("..")) {
    throw new Error("path must not contain ..");
  }
}
