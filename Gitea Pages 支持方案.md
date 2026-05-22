# Gitea Pages 支持方案

日期：2026-05-22

## 1. 背景与目标

企业内部已经部署 Gitea 作为 Git 协作平台，希望补齐类似 GitHub Pages 的能力：员工可以把某个仓库中的静态 HTML、CSS、JavaScript、图片等内容发布成站点，供其他员工访问。

GitHub Pages 的核心模式是：从仓库中读取静态站点文件，可选经过构建流程，再发布为可访问的网站。Gitea 官方 FAQ 明确说明 Gitea 当前不内置 Pages server，并建议使用专用域名或第三方 Pages 服务，原因之一是避免 CSRF 等安全风险。因此建议把 Pages 做成独立服务，而不是直接复用 Gitea Web 域名承载静态站点。

## 2. 需求范围

### 2.1 用户能力

- 用户可以在仓库设置中开启 Pages。
- 用户可以选择发布来源：
  - 分支：例如 `main`、`master`、`gh-pages`。
  - 目录：例如 `/`、`/docs`、`/public`、`/dist`。
  - 可选：使用 Gitea Actions 产物作为发布源。
- 推送到发布来源后，站点自动更新。
- 用户可以看到发布状态、最近一次发布提交、发布时间、访问地址和失败原因。
- 用户可以关闭 Pages，关闭后站点不可访问。

### 2.2 访问模型

建议支持两种模式：

- 内部公开：登录企业账号的用户均可访问。
- 跟随仓库权限：只有对仓库有读权限的用户可以访问。

首版建议优先实现“跟随仓库权限”，因为企业场景中私有仓库和内部资料更常见。匿名公网访问可以作为后续能力单独评审。

### 2.3 URL 形式

当前 Gitea 部署域名是：

- Gitea：`https://egit.efunds.com.cn`

推荐使用独立 Pages 域名：

- 项目站点：`https://pages.egit.efunds.com.cn/{owner}/{repo}/`
- 用户或组织站点：`https://{owner}.pages.egit.efunds.com.cn/`
- 自定义域名：后续可选，需要 DNS、证书、域名归属校验和安全策略。

首版建议只做路径模式 `/{owner}/{repo}/`，减少泛域名证书、Cookie 域和反向代理复杂度。

## 3. 推荐架构

### 3.1 总体方案

采用“Gitea + Pages Publisher + Pages Server + 对象存储或文件存储”的外置架构。

```mermaid
flowchart LR
    User["用户 push 代码"] --> Gitea["Gitea 仓库"]
    Gitea --> Webhook["push webhook / Actions event"]
    Webhook --> Publisher["Pages Publisher"]
    Publisher --> Fetch["拉取仓库指定 ref/path"]
    Fetch --> Validate["校验静态文件与配额"]
    Validate --> Store["发布到存储"]
    Store --> Server["Pages Server"]
    Browser["访问者浏览器"] --> Server
    Server --> Auth["Gitea OAuth/API 权限校验"]
    Auth --> Gitea
```

### 3.2 组件职责

Gitea：

- 保存仓库、用户、组织和权限。
- 提供 webhook、API、OAuth 登录能力。
- 可通过仓库设置 UI 展示 Pages 配置和发布状态。

Pages Publisher：

- 接收 Gitea push webhook 或 Actions 发布请求。
- 根据仓库 Pages 配置拉取指定分支和目录。
- 校验文件数量、总大小、单文件大小、软链接、隐藏文件策略等。
- 写入发布存储。
- 记录发布状态。

Pages Server：

- 承载静态站点请求。
- 根据 URL 解析 owner/repo/path。
- 对私有站点进行登录和读权限校验。
- 设置安全响应头。
- 从存储读取并返回静态文件。

存储：

- 小规模可用本地文件系统或 NFS。
- 中大规模建议使用 S3/MinIO，对象路径可设计为：
  - `sites/{owner}/{repo}/{deployment_id}/...`
  - `live/{owner}/{repo} -> deployment_id`，用数据库或元数据表保存 live 指针。

## 4. 发布流程

### 4.1 分支目录发布

1. 用户在仓库 Pages 设置中选择 `branch` 和 `path`。
2. 用户 push 到对应分支。
3. Gitea 发送 webhook 给 Pages Publisher。
4. Publisher 验证 webhook 签名，确认事件来源可信。
5. Publisher 通过 Git 拉取仓库指定 commit。
6. Publisher 只复制配置目录下的静态文件。
7. Publisher 完成安全校验和配额校验。
8. Publisher 生成 deployment 记录并更新 live 指针。
9. 用户访问 `https://pages.egit.efunds.com.cn/{owner}/{repo}/`。

### 4.2 Actions 产物发布

如果企业已经启用 Gitea Actions，推荐把“需要构建”的站点交给 Actions，Pages Publisher 只接收构建后的静态产物：

```yaml
name: publish-pages

on:
  push:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm run build
      - name: publish
        run: |
          pagesctl publish --dir dist --site "$GITEA_REPOSITORY"
```

这样可以避免 Pages 服务直接执行用户仓库中的构建脚本，安全边界更清晰。

## 5. 权限与安全

### 5.1 域名隔离

不要把用户静态站点挂在 Gitea 主域名下，例如不要使用 `https://egit.efunds.com.cn/pages/...` 作为最终访问地址。静态站点包含用户可控 HTML 和 JavaScript，和 Gitea 主站同域会带来 Cookie、CSRF、XSS 横向影响风险。

推荐：

- Gitea：`https://egit.efunds.com.cn`
- Pages：`https://pages.egit.efunds.com.cn`

上线前需要确认 Gitea 的 Cookie Domain 配置。如果 Gitea Cookie 是 host-only，仅作用于 `egit.efunds.com.cn`，则 `pages.egit.efunds.com.cn` 不会自动收到 Gitea Cookie，隔离效果较好。如果 Cookie 被配置成 `.efunds.com.cn`，则同一父域下的多个子域都可能收到 Cookie，此时更建议使用独立的 Pages 域名，例如 `egit-pages.efunds.com.cn` 并修正 Cookie Domain，或使用企业内部单独申请的隔离域。

### 5.2 Cookie 与认证

- Pages 域名不应接收 Gitea 主站 Cookie。
- 私有 Pages 访问通过 OAuth/OIDC 登录 Pages Server，再由 Pages Server 调 Gitea API 校验仓库读权限。
- 权限结果可以短时间缓存，例如 30 到 120 秒，以降低 Gitea API 压力。

### 5.3 静态文件安全

首版建议规则：

- 禁止执行服务端代码，只提供静态文件。
- 禁止跟随指向发布目录外的软链接。
- 默认不发布 `.git`、`.gitea`、`.env`、密钥类文件。
- 限制单站点总大小、单文件大小、文件数量和发布频率。
- 响应头建议：
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Content-Security-Policy` 可配置，默认不要过严，以免破坏普通静态站点。

## 6. 数据模型建议

如果需要把 Pages 配置集成到 Gitea 数据库，可新增表：

```sql
CREATE TABLE repo_pages_config (
  id BIGINT PRIMARY KEY,
  repo_id BIGINT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  source_type VARCHAR(32) NOT NULL DEFAULT 'branch',
  source_branch VARCHAR(255),
  source_path VARCHAR(1024) NOT NULL DEFAULT '/',
  visibility VARCHAR(32) NOT NULL DEFAULT 'repo_readers',
  custom_domain VARCHAR(255),
  created_unix BIGINT NOT NULL,
  updated_unix BIGINT NOT NULL
);

CREATE TABLE repo_pages_deployment (
  id BIGINT PRIMARY KEY,
  repo_id BIGINT NOT NULL,
  commit_sha VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  storage_key VARCHAR(1024),
  error_message TEXT,
  created_unix BIGINT NOT NULL,
  completed_unix BIGINT
);
```

如果首版不改 Gitea 内核，也可以把这两张表放在 Pages 服务自己的数据库中，通过 Gitea API 读取 repo 信息。

## 7. 与 Gitea 的集成方式

### 方案 A：外置 Pages 服务，少量 Gitea 配置

优点：

- 不需要 fork 或深度修改 Gitea。
- 升级 Gitea 成本低。
- 安全边界清楚。

缺点：

- 仓库设置 UI 需要通过外链或自定义模板集成。
- 发布状态和错误信息不如原生集成顺滑。

适合首版。

### 方案 B：修改 Gitea，内置 Pages 配置和状态

优点：

- 用户体验最好。
- 可以在仓库设置、仓库首页、commit 状态中原生展示 Pages。

缺点：

- 需要维护 Gitea fork 或推动上游功能。
- 安全设计和升级兼容成本更高。

适合能力稳定后做二期。

### 方案 C：只用反向代理改写 raw 文件

优点：

- 实现最快。

缺点：

- 权限、缓存、目录索引、404、构建、发布状态都较弱。
- 难以做企业级审计和配额。

只适合临时 PoC，不建议作为长期方案。

## 8. MVP 建议

首版可以这样切：

- 独立 Pages 域名：`pages.egit.efunds.com.cn`。
- 每个仓库最多一个 Pages 站点。
- 发布源只支持 `branch + path`。
- 访问权限跟随仓库读权限。
- 不支持自定义域名。
- 不执行构建，只发布已经生成好的静态文件。
- 支持 `index.html`、自定义 `404.html`、基础 MIME 类型。
- 发布状态可通过 Pages 服务页面查看，Gitea 中先放一个仓库 webhook 和文档入口。

## 9. 后续增强

- Gitea 仓库设置页原生 Pages tab。
- Gitea Actions 官方发布动作。
- 自定义域名、自动证书和域名归属校验。
- 多环境发布：preview、staging、production。
- PR Preview：每个 pull request 自动生成预览地址。
- 发布审计和管理员停用能力。
- 站点访问日志、流量限制和容量统计。

## 10. 实施里程碑

1. PoC：外置 Pages Server 能从指定仓库分支发布并访问静态文件。
2. 权限：接入 Gitea OAuth/API，实现私有仓库读权限校验。
3. 发布链路：接入 webhook，push 自动发布，记录 deployment 状态。
4. 管理能力：提供 Pages 配置页面或 CLI。
5. 企业化：配额、审计、日志、告警、备份与回滚。
6. 原生化：评估是否修改 Gitea UI 和数据库，让体验更接近 GitHub Pages。

## 11. 推荐结论

建议从“外置 Pages 服务 + 独立 Pages 域名 + 仓库读权限校验”开始。这个方案和 Gitea 官方对 Pages 的安全建议一致，能避免把用户可控 HTML 放在 Gitea 主站同域下，同时也能满足企业内部静态站点发布的主要需求。
