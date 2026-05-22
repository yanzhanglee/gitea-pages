import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { logger } from "./logger.js";
import { safeJoin, safeSegment } from "./security.js";

const execFileAsync = promisify(execFile);

const DENIED_NAMES = new Set([".git", ".gitea", ".env", ".ssh"]);
const DENIED_SUFFIXES = [".pem", ".key", ".p12", ".pfx"];

export class Publisher {
  constructor(config) {
    this.config = config;
  }

  async init() {
    await fs.mkdir(this.config.storageDir, { recursive: true });
    await fs.mkdir(this.config.workDir, { recursive: true });
  }

  async publishSite(site, options = {}) {
    const startedAt = new Date();
    const deploymentId = `${formatDeploymentTime(startedAt)}-${shortId()}`;
    const siteStorageDir = this.#siteStorageDir(site);
    const deploymentsDir = path.join(siteStorageDir, "deployments");
    const targetDir = path.join(deploymentsDir, deploymentId);
    const tempRoot = await fs.mkdtemp(path.join(this.config.workDir, "publish-"));
    const repoDir = path.join(tempRoot, "repo");

    logger.info("publish started", {
      site: `${site.owner}/${site.repo}`,
      branch: site.branch,
      sourcePath: site.path || ".",
      deploymentId
    });

    try {
      await fs.mkdir(deploymentsDir, { recursive: true });
      await this.#clone(site, repoDir);
      const commit = (await this.#git(["rev-parse", "HEAD"], repoDir)).trim();
      const sourceDir = safeJoin(repoDir, site.path || ".");
      const sourceStat = await fs.stat(sourceDir);
      if (!sourceStat.isDirectory()) {
        throw new Error(`source path is not a directory: ${site.path || "/"}`);
      }

      await fs.mkdir(targetDir, { recursive: true });
      const stats = await copyStaticTree(sourceDir, targetDir, this.config.limits);
      const metadata = {
        site: `${site.owner}/${site.repo}`,
        branch: site.branch,
        sourcePath: site.path || "/",
        commit,
        deploymentId,
        storageKey: this.#deploymentStorageKey(site, deploymentId),
        trigger: options.trigger || "manual",
        files: stats.files,
        bytes: stats.bytes,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString()
      };
      await fs.writeFile(path.join(targetDir, "_pages_metadata.json"), JSON.stringify(metadata, null, 2));
      await this.#writeCurrent(siteStorageDir, metadata);
      logger.info("publish completed", {
        site: `${site.owner}/${site.repo}`,
        deploymentId,
        commit,
        files: stats.files,
        bytes: stats.bytes
      });
      return metadata;
    } catch (error) {
      await fs.rm(targetDir, { recursive: true, force: true });
      logger.error("publish failed", {
        site: `${site.owner}/${site.repo}`,
        deploymentId,
        error: error.message
      });
      throw error;
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  }

  async current(site) {
    const currentPath = path.join(this.#siteStorageDir(site), "current.json");
    try {
      return JSON.parse(await fs.readFile(currentPath, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  deploymentRoot(metadata) {
    return path.resolve(this.config.storageDir, metadata.storageKey);
  }

  async #clone(site, repoDir) {
    const cloneUrl = this.#cloneUrl(site);
    await this.#git(["clone", "--depth", "1", "--branch", site.branch, "--single-branch", cloneUrl, repoDir]);
  }

  #cloneUrl(site) {
    const cloneUrl =
      site.cloneUrl || `${this.config.giteaBaseUrl}/${encodeURIComponent(site.owner)}/${encodeURIComponent(site.repo)}.git`;
    return withHttpCloneCredentials(cloneUrl, this.config.giteaCloneUser, this.config.giteaClonePassword);
  }

  async #git(args, cwd = this.config.workDir) {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0"
      },
      maxBuffer: 20 * 1024 * 1024
    });
    if (stderr.trim()) {
      logger.info("git stderr", { message: stderr.trim().slice(0, 2000) });
    }
    return stdout;
  }

  #siteStorageDir(site) {
    return path.join(this.config.storageDir, "sites", safeSegment(site.owner), safeSegment(site.repo));
  }

  #deploymentStorageKey(site, deploymentId) {
    return path.join("sites", safeSegment(site.owner), safeSegment(site.repo), "deployments", deploymentId);
  }

  async #writeCurrent(siteStorageDir, metadata) {
    const target = path.join(siteStorageDir, "current.json");
    const temp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(metadata, null, 2));
    await fs.rename(temp, target);
  }
}

export async function copyStaticTree(sourceDir, targetDir, limits) {
  const stats = { files: 0, bytes: 0 };

  async function walk(source, target) {
    const entries = await fs.readdir(source, { withFileTypes: true });
    await fs.mkdir(target, { recursive: true });

    for (const entry of entries) {
      if (isDeniedName(entry.name)) {
        continue;
      }

      const sourcePath = path.join(source, entry.name);
      const targetPath = path.join(target, entry.name);
      const lstat = await fs.lstat(sourcePath);
      if (lstat.isSymbolicLink()) {
        throw new Error(`symbolic links are not allowed: ${path.relative(sourceDir, sourcePath)}`);
      }
      if (entry.isDirectory()) {
        await walk(sourcePath, targetPath);
      } else if (entry.isFile()) {
        if (lstat.size > limits.maxFileBytes) {
          throw new Error(`file exceeds maxFileBytes: ${path.relative(sourceDir, sourcePath)}`);
        }
        stats.files += 1;
        stats.bytes += lstat.size;
        if (stats.files > limits.maxFiles) {
          throw new Error(`site exceeds maxFiles: ${limits.maxFiles}`);
        }
        if (stats.bytes > limits.maxBytes) {
          throw new Error(`site exceeds maxBytes: ${limits.maxBytes}`);
        }
        await fs.copyFile(sourcePath, targetPath);
      }
    }
  }

  await walk(sourceDir, targetDir);
  return stats;
}

function isDeniedName(name) {
  const lower = name.toLowerCase();
  return DENIED_NAMES.has(lower) || DENIED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function formatDeploymentTime(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "Z");
}

function shortId() {
  return Math.random().toString(36).slice(2, 10);
}

function withHttpCloneCredentials(cloneUrl, username, password) {
  if (!username || !password || !/^https?:\/\//i.test(cloneUrl)) {
    return cloneUrl;
  }
  const url = new URL(cloneUrl);
  url.username = username;
  url.password = password;
  return url.toString();
}
