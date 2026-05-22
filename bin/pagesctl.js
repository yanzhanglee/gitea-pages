#!/usr/bin/env node

const command = process.argv[2];
const args = parseArgs(process.argv.slice(3));

const server = removeTrailingSlash(args.server || process.env.EGIT_PAGES_URL || "http://127.0.0.1:8080");
const token = args.token || process.env.EGIT_PAGES_TOKEN || process.env.PAGES_ADMIN_TOKEN || "";

async function main() {
  if (!command || command === "--help" || command === "-h" || args.help || args.h) {
    printHelp();
    return;
  }

  if (command === "list") {
    const response = await request("GET", "/api/sites");
    printJson(response);
    return;
  }

  if (command === "enable") {
    const body = requireRepoArgs({
      owner: args.owner,
      repo: args.repo,
      branch: args.branch || "main",
      path: args.path || "/",
      cloneUrl: args["clone-url"] || args.cloneUrl
    });
    const response = await request("POST", "/api/sites", body);
    console.log(response.site.url);
    return;
  }

  if (command === "url") {
    const { owner, repo } = requireRepoArgs(args);
    const response = await request("GET", `/api/sites/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/url`);
    console.log(response.url);
    return;
  }

  if (command === "status") {
    const { owner, repo } = requireRepoArgs(args);
    const response = await request("GET", `/api/sites/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/status`);
    printJson(response);
    return;
  }

  if (command === "publish") {
    const { owner, repo } = requireRepoArgs(args);
    const response = await request("POST", `/api/sites/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/publish`);
    console.log(response.url);
    return;
  }

  if (command === "disable") {
    const { owner, repo } = requireRepoArgs(args);
    const response = await request("DELETE", `/api/sites/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
    printJson(response);
    return;
  }

  throw new Error(`unknown command: ${command}`);
}

async function request(method, path, body = undefined) {
  if (!token) {
    throw new Error("missing token; pass --token or set EGIT_PAGES_TOKEN");
  }
  const response = await fetch(`${server}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(payload.error || `${response.status} ${response.statusText}`);
  }
  return payload;
}

function requireRepoArgs(input) {
  if (!input.owner || !input.repo) {
    throw new Error("missing --owner or --repo");
  }
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ""));
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) {
      continue;
    }
    const key = value.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[key] = true;
    } else {
      parsed[key] = next;
      index += 1;
    }
  }
  return parsed;
}

function removeTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printHelp() {
  console.log(`pagesctl - egit Pages CLI

Usage:
  pagesctl enable  --owner <owner> --repo <repo> [--branch main] [--path /] [--clone-url <url>]
  pagesctl url     --owner <owner> --repo <repo>
  pagesctl status  --owner <owner> --repo <repo>
  pagesctl publish --owner <owner> --repo <repo>
  pagesctl disable --owner <owner> --repo <repo>
  pagesctl list

Options:
  --server <url>   egit-pages service URL, default EGIT_PAGES_URL or http://127.0.0.1:8080
  --token <token>  Gitea personal access token or admin token, default EGIT_PAGES_TOKEN or PAGES_ADMIN_TOKEN
`);
}

main().catch((error) => {
  console.error(`pagesctl: ${error.message}`);
  process.exit(1);
});
