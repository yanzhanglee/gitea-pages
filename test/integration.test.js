import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { Publisher } from "../src/publisher.js";
import { createServer } from "../src/server.js";
import { SiteRegistry } from "../src/site-registry.js";

const execFileAsync = promisify(execFile);

test("publishes a configured static directory and serves it", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "egit-pages-"));
  const repo = path.join(temp, "repo");
  const storageDir = path.join(temp, "storage");
  const workDir = path.join(temp, "work");

  await createGitRepo(repo);

  const site = {
    owner: "demo-team",
    repo: "demo-site",
    branch: "main",
    path: "dist",
    visibility: "repo_readers",
    cloneUrl: repo,
    key: "demo-team/demo-site"
  };
  const config = {
    listen: { host: "127.0.0.1", port: 0 },
    giteaBaseUrl: "https://egit.efunds.com.cn",
    externalBaseUrl: "https://pages.egit.efunds.com.cn",
    storageDir,
    workDir,
    webhookSecret: "",
    adminToken: "secret",
    limits: { maxFiles: 10, maxBytes: 10000, maxFileBytes: 10000 },
    sites: [site]
  };

  const registry = new SiteRegistry([site]);
  const publisher = new Publisher(config);
  await publisher.init();
  const deployment = await publisher.publishSite(site, { trigger: "test" });

  assert.equal(deployment.files, 2);
  assert.match(await fs.readFile(path.join(publisher.deploymentRoot(deployment), "index.html"), "utf8"), /Hello Pages/);

  const server = createServer(config, registry, publisher);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    const body = await httpGet(`http://127.0.0.1:${address.port}/demo-team/demo-site/`);
    assert.match(body, /Hello Pages/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("API lets users enable a repository page before webhook publishing", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "egit-pages-api-"));
  const repo = path.join(temp, "repo");
  const storageDir = path.join(temp, "storage");
  const workDir = path.join(temp, "work");
  const siteDbPath = path.join(temp, "sites.json");

  await createGitRepo(repo);

  const config = {
    listen: { host: "127.0.0.1", port: 0 },
    giteaBaseUrl: "https://egit.efunds.com.cn",
    externalBaseUrl: "https://pages.egit.efunds.com.cn",
    storageDir,
    workDir,
    siteDbPath,
    webhookSecret: "",
    adminToken: "secret",
    limits: { maxFiles: 10, maxBytes: 10000, maxFileBytes: 10000 },
    sites: []
  };

  const registry = await SiteRegistry.load(siteDbPath, []);
  const publisher = new Publisher(config);
  await publisher.init();
  const server = createServer(config, registry, publisher);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const created = await httpJson(`${baseUrl}/api/sites`, {
      method: "POST",
      token: "secret",
      body: {
        owner: "demo-team",
        repo: "demo-site",
        branch: "main",
        path: "dist",
        cloneUrl: repo
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.site.url, "https://pages.egit.efunds.com.cn/demo-team/demo-site/");

    const urlResult = await httpJson(`${baseUrl}/api/sites/demo-team/demo-site/url`, {
      method: "GET",
      token: "secret"
    });
    assert.deepEqual(urlResult.body, {
      owner: "demo-team",
      repo: "demo-site",
      url: "https://pages.egit.efunds.com.cn/demo-team/demo-site/",
      configured: true,
      published: false
    });

    const webhook = await httpJson(`${baseUrl}/webhooks/gitea`, {
      method: "POST",
      body: {
        ref: "refs/heads/main",
        repository: {
          full_name: "demo-team/demo-site",
          name: "demo-site",
          owner: { username: "demo-team" }
        }
      }
    });
    assert.equal(webhook.status, 201);

    const page = await httpGet(`${baseUrl}/demo-team/demo-site/`);
    assert.match(page, /Hello Pages/);

    const cli = await execFileAsync(
      process.execPath,
      ["bin/pagesctl.js", "url", "--server", baseUrl, "--token", "secret", "--owner", "demo-team", "--repo", "demo-site"],
      { cwd: process.cwd() }
    );
    assert.equal(cli.stdout.trim(), "https://pages.egit.efunds.com.cn/demo-team/demo-site/");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("API authorizes normal users against Gitea repository permissions", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "egit-pages-auth-"));
  const siteDbPath = path.join(temp, "sites.json");
  const gitea = await startMockGitea();

  const config = {
    listen: { host: "127.0.0.1", port: 0 },
    giteaBaseUrl: gitea.baseUrl,
    externalBaseUrl: "https://pages.egit.efunds.com.cn",
    storageDir: path.join(temp, "storage"),
    workDir: path.join(temp, "work"),
    siteDbPath,
    webhookSecret: "",
    adminToken: "admin-secret",
    limits: { maxFiles: 10, maxBytes: 10000, maxFileBytes: 10000 },
    sites: []
  };

  const registry = await SiteRegistry.load(siteDbPath, []);
  const publisher = new Publisher(config);
  await publisher.init();
  const server = createServer(config, registry, publisher);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const denied = await httpJson(`${baseUrl}/api/sites`, {
      method: "POST",
      token: "reader-token",
      body: {
        owner: "demo-team",
        repo: "demo-site",
        branch: "main",
        path: "/",
        cloneUrl: "file:///tmp/should-not-be-accepted"
      }
    });
    assert.equal(denied.status, 403);

    const created = await httpJson(`${baseUrl}/api/sites`, {
      method: "POST",
      token: "writer-token",
      body: {
        owner: "demo-team",
        repo: "demo-site",
        branch: "main",
        path: "/",
        cloneUrl: "file:///tmp/should-not-be-accepted"
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.site.cloneUrl, undefined);

    const readerUrl = await httpJson(`${baseUrl}/api/sites/demo-team/demo-site/url`, {
      method: "GET",
      token: "reader-token"
    });
    assert.equal(readerUrl.status, 200);
    assert.equal(readerUrl.body.url, "https://pages.egit.efunds.com.cn/demo-team/demo-site/");

    const deleteDenied = await httpJson(`${baseUrl}/api/sites/demo-team/demo-site`, {
      method: "DELETE",
      token: "reader-token"
    });
    assert.equal(deleteDenied.status, 403);

    const listed = await httpJson(`${baseUrl}/api/sites`, {
      method: "GET",
      token: "reader-token"
    });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.sites.length, 1);

    const invalid = await httpJson(`${baseUrl}/api/sites`, {
      method: "GET",
      token: "invalid-token"
    });
    assert.equal(invalid.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await gitea.close();
  }
});

async function createGitRepo(repo) {
  await fs.mkdir(path.join(repo, "dist"), { recursive: true });
  await fs.writeFile(path.join(repo, "dist", "index.html"), "<h1>Hello Pages</h1>");
  await fs.writeFile(path.join(repo, "dist", "404.html"), "<h1>Missing</h1>");
  await git(["init", "-b", "main"], repo);
  await git(["config", "user.email", "pages@example.local"], repo);
  await git(["config", "user.name", "Pages Test"], repo);
  await git(["add", "."], repo);
  await git(["commit", "-m", "initial"], repo);
}

async function git(args, cwd) {
  await execFileAsync("git", args, { cwd });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    }).on("error", reject);
  });
}

function httpJson(url, options) {
  return new Promise((resolve, reject) => {
    const hasBody = options.body !== undefined;
    const body = hasBody ? Buffer.from(JSON.stringify(options.body)) : null;
    const req = http.request(
      url,
      {
        method: options.method || "GET",
        headers: {
          ...(hasBody ? { "content-type": "application/json", "content-length": body.length } : {}),
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {})
        }
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null });
        });
      }
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function startMockGitea() {
  const server = http.createServer((req, res) => {
    const token = String(req.headers.authorization || "").replace(/^token\s+/i, "");
    if (!["reader-token", "writer-token"].includes(token)) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "bad credentials" }));
      return;
    }

    if (req.url === "/api/v1/user") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ login: token === "writer-token" ? "writer" : "reader" }));
      return;
    }

    if (req.url === "/api/v1/repos/demo-team/demo-site") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          full_name: "demo-team/demo-site",
          private: true,
          permissions:
            token === "writer-token"
              ? { admin: false, push: true, pull: true }
              : { admin: false, push: false, pull: true }
        })
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}
