import { securityHeaders } from "./static-server.js";

export function sendAdminPage(res, config, registry, message = "") {
  const rows = registry
    .list()
    .map(
      (site) => `
        <tr>
          <td>${escapeHtml(site.owner)}/${escapeHtml(site.repo)}</td>
          <td>${escapeHtml(site.branch)}</td>
          <td>${escapeHtml(site.path || "/")}</td>
          <td><a href="${escapeHtml(`${config.externalBaseUrl}/${site.owner}/${site.repo}/`)}" target="_blank">打开</a></td>
          <td>
            <form method="post" action="/manage/sites/${encodeURIComponent(site.owner)}/${encodeURIComponent(site.repo)}/publish">
              <button type="submit">立即发布</button>
            </form>
            <form method="post" action="/manage/sites/${encodeURIComponent(site.owner)}/${encodeURIComponent(site.repo)}/delete">
              <button class="danger" type="submit">关闭</button>
            </form>
          </td>
        </tr>`
    )
    .join("");

  sendHtml(
    res,
    `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>egit Pages 管理</title>
  <style>
    :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    body { margin: 0; background: #f6f8fa; color: #1f2328; }
    main { max-width: 1120px; margin: 0 auto; padding: 32px 20px; }
    h1 { margin: 0 0 20px; font-size: 28px; }
    h2 { margin: 0 0 16px; font-size: 20px; }
    section { background: #fff; border: 1px solid #d8dee4; border-radius: 8px; padding: 20px; margin: 16px 0; }
    form.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    label { display: grid; gap: 6px; font-weight: 600; font-size: 14px; }
    input, select { box-sizing: border-box; width: 100%; padding: 10px 12px; border: 1px solid #d0d7de; border-radius: 6px; font: inherit; }
    button { border: 1px solid #1f883d; border-radius: 6px; background: #1f883d; color: white; padding: 8px 12px; font: inherit; cursor: pointer; }
    button.danger { border-color: #cf222e; background: #cf222e; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border-bottom: 1px solid #d8dee4; padding: 10px; text-align: left; vertical-align: middle; }
    td form { display: inline-block; margin-right: 8px; }
    .message { background: #ddf4ff; border-color: #54aeef; }
    .full { grid-column: 1 / -1; }
    @media (max-width: 720px) { form.grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
<main>
  <h1>egit Pages 管理</h1>
  ${message ? `<section class="message">${escapeHtml(message)}</section>` : ""}
  <section>
    <h2>启用或更新仓库 Pages</h2>
    <form class="grid" method="post" action="/manage/sites">
      <label>Owner / 组织或用户
        <input name="owner" placeholder="demo-team" required>
      </label>
      <label>Repo / 仓库
        <input name="repo" placeholder="demo-site" required>
      </label>
      <label>分支
        <input name="branch" value="main" required>
      </label>
      <label>发布目录
        <input name="path" value="dist" required>
      </label>
      <label class="full">Clone URL，可选；私有仓库建议填只读 SSH deploy key 地址
        <input name="cloneUrl" placeholder="ssh://git@egit.efunds.com.cn:2222/demo-team/demo-site.git">
      </label>
      <div class="full">
        <button type="submit">启用 Pages</button>
      </div>
    </form>
  </section>
  <section>
    <h2>已启用仓库</h2>
    <table>
      <thead><tr><th>仓库</th><th>分支</th><th>目录</th><th>Page</th><th>操作</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">暂无仓库启用 Pages</td></tr>`}</tbody>
    </table>
  </section>
</main>
</body>
</html>`
  );
}

export function sendLoginPage(res, message = "") {
  sendHtml(
    res,
    `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>egit Pages 登录</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f8fa; color: #1f2328; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    form { width: min(420px, calc(100vw - 40px)); background: white; border: 1px solid #d8dee4; border-radius: 8px; padding: 24px; }
    h1 { margin: 0 0 18px; font-size: 24px; }
    label { display: grid; gap: 8px; font-weight: 600; }
    input { box-sizing: border-box; width: 100%; padding: 10px 12px; border: 1px solid #d0d7de; border-radius: 6px; font: inherit; }
    button { margin-top: 16px; width: 100%; border: 1px solid #1f883d; border-radius: 6px; background: #1f883d; color: white; padding: 10px 12px; font: inherit; cursor: pointer; }
    p { color: #57606a; }
  </style>
</head>
<body>
  <form method="post" action="/manage/login">
    <h1>egit Pages 管理</h1>
    ${message ? `<p>${escapeHtml(message)}</p>` : ""}
    <label>Admin Token
      <input name="token" type="password" autofocus required>
    </label>
    <button type="submit">登录</button>
  </form>
</body>
</html>`
  );
}

function sendHtml(res, html) {
  res.writeHead(200, {
    ...securityHeaders(),
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache"
  });
  res.end(html);
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
