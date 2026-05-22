export class GiteaClient {
  constructor(baseUrl) {
    this.baseUrl = String(baseUrl || "").replace(/\/+$/, "");
  }

  async currentUser(token) {
    return this.#request("/api/v1/user", token);
  }

  async repository(owner, repo, token) {
    return this.#request(`/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token);
  }

  async verifyRepoAccess(token, owner, repo, required) {
    if (!token) {
      return { ok: false, status: 401, reason: "missing_gitea_token" };
    }

    const repository = await this.repository(owner, repo, token);
    const permissions = repository.permissions || {};
    const readable = permissions.pull || permissions.push || permissions.admin || repository.private === false;
    const writable = permissions.push || permissions.admin;

    if (required === "read" && readable) {
      return { ok: true, repository, permissions };
    }
    if (required === "write" && writable) {
      return { ok: true, repository, permissions };
    }
    if (required === "admin" && permissions.admin) {
      return { ok: true, repository, permissions };
    }

    return { ok: false, status: 403, reason: "repo_permission_denied", permissions };
  }

  async #request(path, token) {
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        accept: "application/json",
        authorization: `token ${token}`
      }
    });
    const text = await response.text();
    const body = text ? parseJson(text) : {};
    if (!response.ok) {
      const error = new Error(body.message || `${response.status} ${response.statusText}`);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }
}

export function giteaErrorResponse(error) {
  if (error.status === 401 || error.status === 403 || error.status === 404) {
    return {
      status: error.status,
      body: {
        error: "gitea_access_denied",
        message: error.body?.message || error.message
      }
    };
  }
  return {
    status: 502,
    body: {
      error: "gitea_api_error",
      message: error.message
    }
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}
