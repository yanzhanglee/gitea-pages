# egit-pages

`egit-pages` 是一个面向企业内部 Gitea 的静态站点发布服务。用户把代码 push 到 Gitea 仓库后，这个服务可以把仓库中的静态文件目录发布为 HTML 页面，并提供 API/CLI 获取可分享的 Page URL。

- Gitea：`http://egit.efunds.com.cn` 或 `https://egit.efunds.com.cn`
- Pages：`https://pages.egit.efunds.com.cn/{owner}/{repo}/`

当前版本是 MVP，核心目标是跑通“仓库 push -> webhook -> 拉取指定分支和目录 -> 以 `index.html` 为入口访问站点 -> 通过 API/CLI 获取 Page URL”的闭环。

## 功能

- 支持 Gitea push webhook 自动发布。
- 支持 `/manage` 管理页面启用、关闭和手动发布仓库 Pages。
- 支持管理 API 创建、删除和发布仓库 Pages。
- 支持 `pagesctl` CLI 获取 Page URL、启用 Pages、查询状态和触发发布。
- 支持按 Gitea 用户仓库权限授权：普通用户只能操作自己有权限的仓库。
- 支持每个仓库配置发布分支和目录。
- 站点配置持久化到 `siteDbPath`，不需要每次改配置文件重启。
- 使用独立存储目录保存 deployment，并通过 `current.json` 指向当前线上版本。
- 发布时拒绝软链接、`.git`、`.gitea`、`.env`、私钥类文件。
- 支持 `index.html`、站点级 `404.html` 和常见 MIME 类型。
- 不执行用户仓库中的构建脚本，只发布已有静态文件。

## 快速开始

```bash
cp config.example.json config.json
npm test
npm start
```

打开管理页面：

```text
http://127.0.0.1:8080/manage
```

使用 `config.json` 里的 `adminToken` 登录后，可以填写 owner、repo、branch、发布目录，点击“启用 Pages”。启用后，该仓库后续 push 到匹配分支，会通过 Gitea webhook 自动发布并在对应 Page 生效。

普通用户更推荐使用 API 或 CLI，并传入自己的 Gitea personal access token。服务会使用该 token 到 Gitea API 校验仓库权限。

健康检查：

```bash
curl http://127.0.0.1:8080/healthz
```

查看站点配置：

```bash
curl -H "Authorization: Bearer <gitea-personal-access-token>" \
  http://127.0.0.1:8080/api/sites
```

启用仓库 Pages：

```bash
curl -X POST -H "Authorization: Bearer <gitea-personal-access-token>" \
  -H "Content-Type: application/json" \
  -d '{"owner":"demo-team","repo":"demo-site","branch":"main","path":"dist"}' \
  http://127.0.0.1:8080/api/sites
```

手动发布：

```bash
curl -X POST -H "Authorization: Bearer <gitea-personal-access-token>" \
  http://127.0.0.1:8080/api/sites/demo-team/demo-site/publish
```

访问站点：

```bash
curl http://127.0.0.1:8080/demo-team/demo-site/
```

通过 CLI 获取 Page URL：

```bash
EGIT_PAGES_URL=http://127.0.0.1:8080 \
EGIT_PAGES_TOKEN=<gitea-personal-access-token> \
npm run pagesctl -- url --owner demo-team --repo demo-site
```

## 配置

配置文件默认读取 `config.json`，也可以通过环境变量指定：

```bash
PAGES_CONFIG=/etc/egit-pages/config.json npm start
```

关键配置：

- `giteaBaseUrl`：Gitea 地址，企业环境如果只开放 HTTP，可以使用 `http://egit.efunds.com.cn`。
- `externalBaseUrl`：Pages 对外地址，建议使用 `https://pages.egit.efunds.com.cn`。
- `webhookSecret`：Gitea webhook secret。
- `adminToken`：平台管理员 token，可绕过 Gitea 权限校验，建议只给平台服务或管理后台使用。
- `giteaCloneUser`：用于 webhook 发布时拉取仓库的只读 Gitea 服务账号。
- `giteaClonePassword`：只读 Gitea 服务账号密码或 token。
- `storageDir`：发布后的静态文件存储目录。
- `workDir`：临时 clone 工作目录。
- `siteDbPath`：用户在 `/manage` 或 API 中启用的 Pages 站点配置存储位置。
- `sites`：首次启动时的种子站点列表，可为空。运行后新增和更新的站点写入 `siteDbPath`。

单个站点示例：

```json
{
  "owner": "demo-team",
  "repo": "demo-site",
  "branch": "main",
  "path": "dist",
  "visibility": "repo_readers"
}
```

发布目录可以是仓库根目录，此时访问 Page 会默认读取根目录下的 `index.html`：

```json
{
  "owner": "demo-team",
  "repo": "demo-site",
  "branch": "main",
  "path": "/"
}
```

如果仓库不能匿名 clone，可以在站点上配置 `cloneUrl`。如果 Gitea 只开放 HTTP，可以使用 HTTP clone 地址；生产环境更推荐只读 SSH deploy key：

```json
{
  "owner": "demo-team",
  "repo": "demo-site",
  "branch": "main",
  "path": "/",
  "cloneUrl": "http://egit.efunds.com.cn/demo-team/demo-site.git"
}
```

只读 SSH deploy key 示例：

```json
{
  "owner": "demo-team",
  "repo": "demo-site",
  "branch": "main",
  "path": "dist",
  "cloneUrl": "ssh://git@egit.efunds.com.cn:2222/demo-team/demo-site.git"
}
```

普通用户通过 API/CLI 启用 Pages 时，服务会忽略用户传入的 `cloneUrl`。这样可以防止用户让服务去 clone 任意地址。需要特殊 `cloneUrl` 的仓库应由平台管理员在 `/manage` 或使用 `adminToken` 配置。

## 权限模型

API/CLI 支持两类 token：

- 平台管理员 token：等于 `adminToken`，拥有全部站点管理权限。
- Gitea 用户 token：用户自己的 personal access token，服务会调用 Gitea API 校验该用户对目标仓库的权限。

权限规则：

- 获取 URL、查看状态、列表查询：需要仓库读权限。
- 启用 Pages、关闭 Pages、手动发布：需要仓库写权限。
- Gitea webhook 自动发布：不使用某个用户的 token，而是使用服务端配置的 `giteaCloneUser/giteaClonePassword` 或管理员配置的 deploy key/cloneUrl 拉取仓库。

这意味着：用户即使知道 API 地址，也不能给没有写权限的仓库启用、关闭或重新发布 Pages；没有读权限的仓库也不会出现在该用户的列表中。

## API

启用仓库 Pages：

```bash
curl -X POST -H "Authorization: Bearer <gitea-personal-access-token>" \
  -H "Content-Type: application/json" \
  -d '{"owner":"demo-team","repo":"demo-site","branch":"main","path":"/"}' \
  http://127.0.0.1:8080/api/sites
```

获取某个仓库的 Page URL：

```bash
curl -H "Authorization: Bearer <gitea-personal-access-token>" \
  http://127.0.0.1:8080/api/sites/demo-team/demo-site/url
```

返回：

```json
{
  "owner": "demo-team",
  "repo": "demo-site",
  "url": "https://pages.egit.efunds.com.cn/demo-team/demo-site/",
  "configured": true,
  "published": true
}
```

## CLI

本仓库内可以直接运行：

```bash
npm run pagesctl -- list --server http://127.0.0.1:8080 --token <gitea-personal-access-token>
```

常用命令：

```bash
pagesctl enable --owner demo-team --repo demo-site --branch main --path /
pagesctl url --owner demo-team --repo demo-site
pagesctl status --owner demo-team --repo demo-site
pagesctl publish --owner demo-team --repo demo-site
pagesctl disable --owner demo-team --repo demo-site
```

CLI 默认读取：

- `EGIT_PAGES_URL`：egit-pages 服务地址。
- `EGIT_PAGES_TOKEN`：Gitea 用户 personal access token，或平台管理员 token。

## 用户启用 Pages 的流程

推荐企业内使用方式：

1. 管理员在 Gitea 配置一个全局或组织级 push webhook，统一指向 `https://pages.egit.efunds.com.cn/webhooks/gitea`。
2. 用户访问 `https://pages.egit.efunds.com.cn/manage`，启用自己的仓库 Pages。
3. 用户选择发布分支和目录，例如 `main` + `dist`。
4. 用户 push 代码到 Gitea。
5. Gitea webhook 触发 `egit-pages` 拉取仓库，发布静态目录。
6. 用户访问 `https://pages.egit.efunds.com.cn/{owner}/{repo}/` 即可看到最新页面。

如果暂时不能配置全局 webhook，也可以在单个仓库中添加 webhook。

## Gitea Webhook

在 Gitea 管理后台、组织或目标仓库中添加 webhook：

- URL：`https://pages.egit.efunds.com.cn/webhooks/gitea`
- Method：`POST`
- Content type：`application/json`
- Secret：和 `config.json` 中的 `webhookSecret` 一致
- Trigger：Push events

服务会忽略没有配置的仓库，或者 branch 不匹配的 push。

## 反向代理建议

建议把 Pages 放在独立域名，不要挂在 `https://egit.efunds.com.cn/pages/...` 下：

```nginx
server {
  listen 443 ssl;
  server_name pages.egit.efunds.com.cn;

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

上线前请确认 Gitea Cookie 没有配置成 `.efunds.com.cn` 这种父域共享 Cookie；否则用户可控静态页面可能收到不该收到的 Cookie。

## Docker 部署

```bash
cp config.example.json config.json
docker compose -f docker-compose.example.yml up -d --build
```

生产环境建议把 `PAGES_WEBHOOK_SECRET`、`PAGES_ADMIN_TOKEN`、`GITEA_CLONE_USER`、`GITEA_CLONE_PASSWORD` 放到企业密钥系统或容器平台 Secret 中，不要写入仓库。

## 当前边界

- API/CLI 已支持 Gitea personal access token 权限校验。
- `/manage` 当前仍使用 `adminToken` 登录；如果要做浏览器里的普通用户自助页面，下一步建议接入 Gitea OAuth。
- 尚未实现自定义域名。
- 尚未实现 Actions 产物上传。

企业内首版可以先放在内网和统一认证反向代理之后运行。下一步建议补上 OAuth 登录、审计日志和部署状态持久化。
