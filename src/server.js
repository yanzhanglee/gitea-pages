import http from "node:http";
import { sendAdminPage, sendLoginPage } from "./admin-page.js";
import { GiteaClient, giteaErrorResponse } from "./gitea-client.js";
import { logger } from "./logger.js";
import { getBearerToken, requireBearer, verifyWebhookSignature } from "./security.js";
import { sendJson, sendText, servePages } from "./static-server.js";

const MAX_BODY_BYTES = 5 * 1024 * 1024;

export function createServer(config, registry, publisher) {
  const giteaClient = new GiteaClient(config.giteaBaseUrl);
  return http.createServer(async (req, res) => {
    try {
      await route(req, res, config, registry, publisher, giteaClient);
    } catch (error) {
      logger.error("request failed", {
        method: req.method,
        url: req.url,
        error: error.stack || error.message
      });
      sendJson(res, 500, { error: "internal_server_error" });
    }
  });
}

async function route(req, res, config, registry, publisher, giteaClient) {
  const url = new URL(req.url, "http://pages.local");

  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "GET" && url.pathname === "/manage") {
    if (!requireBearer(req, config.adminToken)) {
      return sendLoginPage(res);
    }
    return sendAdminPage(res, config, registry, url.searchParams.get("message") || "");
  }

  if (req.method === "POST" && url.pathname === "/manage/login") {
    const form = await readForm(req);
    if (!config.adminToken || form.get("token") !== config.adminToken) {
      return sendLoginPage(res, "Token 不正确");
    }
    res.writeHead(303, {
      "set-cookie": `pages_admin=${encodeURIComponent(config.adminToken)}; Path=/; HttpOnly; SameSite=Lax`,
      location: "/manage"
    });
    return res.end();
  }

  if (req.method === "POST" && url.pathname === "/manage/sites") {
    if (!requireBearer(req, config.adminToken)) {
      return redirect(res, "/manage");
    }
    const form = await readForm(req);
    await registry.upsert(Object.fromEntries(form.entries()));
    return redirect(res, "/manage?message=Pages%20已启用或更新");
  }

  const managePublishMatch = url.pathname.match(/^\/manage\/sites\/([^/]+)\/([^/]+)\/publish$/);
  if (req.method === "POST" && managePublishMatch) {
    if (!requireBearer(req, config.adminToken)) {
      return redirect(res, "/manage");
    }
    const site = registry.find(decodeURIComponent(managePublishMatch[1]), decodeURIComponent(managePublishMatch[2]));
    if (!site) {
      return redirect(res, "/manage?message=站点不存在");
    }
    await publisher.publishSite(site, { trigger: "manage" });
    return redirect(res, "/manage?message=发布完成");
  }

  const manageDeleteMatch = url.pathname.match(/^\/manage\/sites\/([^/]+)\/([^/]+)\/delete$/);
  if (req.method === "POST" && manageDeleteMatch) {
    if (!requireBearer(req, config.adminToken)) {
      return redirect(res, "/manage");
    }
    await registry.delete(decodeURIComponent(manageDeleteMatch[1]), decodeURIComponent(manageDeleteMatch[2]));
    return redirect(res, "/manage?message=Pages%20已关闭");
  }

  if (req.method === "GET" && url.pathname === "/api/sites") {
    if (isAdmin(req, config)) {
      return sendJson(res, 200, {
        sites: registry.list().map((site) => presentSite(config, site, true))
      });
    }
    if (!getBearerToken(req)) {
      return sendJson(res, 401, { error: "missing_gitea_token" });
    }
    let visible;
    try {
      visible = await readableSites(req, config, registry, giteaClient);
    } catch (error) {
      const response = giteaErrorResponse(error);
      return sendJson(res, response.status, response.body);
    }
    return sendJson(res, 200, {
      sites: visible.map((site) => presentSite(config, site, false))
    });
  }

  if (req.method === "POST" && url.pathname === "/api/sites") {
    const body = await readJson(req);
    const auth = await authorizeRepo(req, config, giteaClient, body.owner, body.repo, "write");
    if (!auth.ok) {
      return sendJson(res, auth.status, { error: auth.reason });
    }
    const siteInput = auth.admin ? body : { ...body, cloneUrl: undefined };
    const site = await registry.upsert(siteInput);
    return sendJson(res, 201, {
      site: presentSite(config, site, auth.admin),
      webhook: `${config.externalBaseUrl}/webhooks/gitea`
    });
  }

  const statusMatch = url.pathname.match(/^\/api\/sites\/([^/]+)\/([^/]+)\/status$/);
  if (req.method === "GET" && statusMatch) {
    const owner = decodeURIComponent(statusMatch[1]);
    const repo = decodeURIComponent(statusMatch[2]);
    const auth = await authorizeRepo(req, config, giteaClient, owner, repo, "read");
    if (!auth.ok) {
      return sendJson(res, auth.status, { error: auth.reason });
    }
    const site = registry.find(owner, repo);
    if (!site) {
      return sendJson(res, 404, { error: "site_not_configured" });
    }
    return sendJson(res, 200, {
      site: `${site.owner}/${site.repo}`,
      current: await publisher.current(site),
      url: `${config.externalBaseUrl}/${site.owner}/${site.repo}/`
    });
  }

  const urlMatch = url.pathname.match(/^\/api\/sites\/([^/]+)\/([^/]+)\/url$/);
  if (req.method === "GET" && urlMatch) {
    const owner = decodeURIComponent(urlMatch[1]);
    const repo = decodeURIComponent(urlMatch[2]);
    const auth = await authorizeRepo(req, config, giteaClient, owner, repo, "read");
    if (!auth.ok) {
      return sendJson(res, auth.status, { error: auth.reason });
    }
    const site = registry.find(owner, repo);
    if (!site) {
      return sendJson(res, 404, { error: "site_not_configured" });
    }
    return sendJson(res, 200, {
      owner: site.owner,
      repo: site.repo,
      url: `${config.externalBaseUrl}/${site.owner}/${site.repo}/`,
      configured: true,
      published: Boolean(await publisher.current(site))
    });
  }

  const deleteMatch = url.pathname.match(/^\/api\/sites\/([^/]+)\/([^/]+)$/);
  if (req.method === "DELETE" && deleteMatch) {
    const owner = decodeURIComponent(deleteMatch[1]);
    const repo = decodeURIComponent(deleteMatch[2]);
    const auth = await authorizeRepo(req, config, giteaClient, owner, repo, "write");
    if (!auth.ok) {
      return sendJson(res, auth.status, { error: auth.reason });
    }
    const deleted = await registry.delete(owner, repo);
    return sendJson(res, deleted ? 200 : 404, { deleted });
  }

  const publishMatch = url.pathname.match(/^\/api\/sites\/([^/]+)\/([^/]+)\/publish$/);
  if (req.method === "POST" && publishMatch) {
    const owner = decodeURIComponent(publishMatch[1]);
    const repo = decodeURIComponent(publishMatch[2]);
    const auth = await authorizeRepo(req, config, giteaClient, owner, repo, "write");
    if (!auth.ok) {
      return sendJson(res, auth.status, { error: auth.reason });
    }
    const site = registry.find(owner, repo);
    if (!site) {
      return sendJson(res, 404, { error: "site_not_configured" });
    }
    const deployment = await publisher.publishSite(site, { trigger: "api" });
    return sendJson(res, 201, { deployment, url: `${config.externalBaseUrl}/${site.owner}/${site.repo}/` });
  }

  if (req.method === "POST" && url.pathname === "/webhooks/gitea") {
    return handleGiteaWebhook(req, res, config, registry, publisher);
  }

  if (req.method === "GET" || req.method === "HEAD") {
    return servePages(req, res, registry, publisher);
  }

  return sendText(res, 405, "method not allowed\n");
}

async function handleGiteaWebhook(req, res, config, registry, publisher) {
  const rawBody = await readBody(req);
  if (!verifyWebhookSignature(rawBody, req.headers, config.webhookSecret)) {
    return sendJson(res, 401, { error: "invalid_signature" });
  }

  const event = req.headers["x-gitea-event"] || req.headers["x-github-event"];
  if (event && event !== "push") {
    return sendJson(res, 202, { ignored: true, reason: "event_not_supported", event });
  }

  const payload = JSON.parse(rawBody.toString("utf8"));
  const repoFullName = payload.repository?.full_name || "";
  const [ownerFromFullName, repoFromFullName] = repoFullName.split("/");
  const owner = payload.repository?.owner?.username || payload.repository?.owner?.login || ownerFromFullName;
  const repo = payload.repository?.name || repoFromFullName;
  const branch = String(payload.ref || "").replace(/^refs\/heads\//, "");

  if (!owner || !repo || !branch) {
    return sendJson(res, 400, { error: "invalid_push_payload" });
  }

  const site = registry.matchPush(owner, repo, branch);
  if (!site) {
    return sendJson(res, 202, {
      ignored: true,
      reason: "site_or_branch_not_configured",
      owner,
      repo,
      branch
    });
  }

  const deployment = await publisher.publishSite(site, {
    trigger: "webhook",
    commit: payload.after
  });
  return sendJson(res, 201, {
    deployment,
    url: `${config.externalBaseUrl}/${site.owner}/${site.repo}/`
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy(new Error("request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

async function readJson(req) {
  const body = await readBody(req);
  if (!body.length) {
    return {};
  }
  return JSON.parse(body.toString("utf8"));
}

async function readForm(req) {
  const body = await readBody(req);
  return new URLSearchParams(body.toString("utf8"));
}

function redirect(res, location) {
  res.writeHead(303, { location });
  res.end();
}

function presentSite(config, site, includeCloneUrl = false) {
  const output = {
    owner: site.owner,
    repo: site.repo,
    branch: site.branch,
    path: site.path,
    visibility: site.visibility,
    url: `${config.externalBaseUrl}/${site.owner}/${site.repo}/`
  };
  if (includeCloneUrl) {
    output.cloneUrl = site.cloneUrl;
  }
  return output;
}

function isAdmin(req, config) {
  return requireBearer(req, config.adminToken);
}

async function authorizeRepo(req, config, giteaClient, owner, repo, required) {
  if (isAdmin(req, config)) {
    return { ok: true, admin: true };
  }
  if (!owner || !repo) {
    return { ok: false, status: 400, reason: "owner_and_repo_required" };
  }
  try {
    return await giteaClient.verifyRepoAccess(getBearerToken(req), owner, repo, required);
  } catch (error) {
    const response = giteaErrorResponse(error);
    return { ok: false, status: response.status, reason: response.body.error };
  }
}

async function readableSites(req, config, registry, giteaClient) {
  const token = getBearerToken(req);
  await giteaClient.currentUser(token);
  const visible = [];
  for (const site of registry.list()) {
    try {
      const auth = await giteaClient.verifyRepoAccess(token, site.owner, site.repo, "read");
      if (auth.ok) {
        visible.push(site);
      }
    } catch (error) {
      if (![401, 403, 404].includes(error.status)) {
        throw error;
      }
    }
  }
  return visible;
}
