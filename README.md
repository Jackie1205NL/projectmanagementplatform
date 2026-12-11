# 项目管理工作台（Pharmaron Project Management Platform）

面向临床数字化团队的多项目协同管理平台，首期内置 **「PDMS试运行数据迁移项目」**（含新项目创建与老项目迁移 1月UAT 两个独立工作视图、三系统泳道流程图 + 研发准备横向泳道、排期甘特图、子任务拆分及双向关联流向配置）。

## 目录结构

```text
projectmanagementplatform/
├── netlify.toml                         # Netlify 构建、Functions 与 /api/* 路由配置
├── package.json                         # 依赖（@netlify/blobs）与本地调试脚本
├── netlify/
│   └── functions/
│       ├── _auth.mjs                    # HMAC-SHA256 鉴权与 Token 签发校验
│       ├── auth.mjs                     # POST/GET /api/auth 登录与会话校验
│       └── projects.mjs                 # GET/POST/PUT/DELETE /api/projects（Netlify Blobs 云端持久化）
└── public/
    ├── index.html                       # 通用登录页 + 项目管理工作台主页
    ├── project.html                     # 项目工作台（流程图 / 甘特图 / 可编辑工作表）
    ├── assets/
    │   ├── schema-v2.js                 # Schema v2 数据编解码、旧版 v1 升级、CSV/JSON 导出
    │   └── auth-client.js               # 云端 API 客户端（本地离线预览自动降级为浏览器缓存）
    └── data/
        ├── pdms-trial-migration.v2.json # 「PDMS试运行数据迁移项目」初始 Schema v2 数据
        └── seed-fallback.js             # 本地 file:// 离线预览兜底种子
```

## 默认通用登录账号

- **账号**：`pharmaron`
- **密码**：`123456`
- 可在 Netlify Site Settings → **Environment variables** 中随时覆盖：
  - `PMP_USERNAME`（默认 `pharmaron`）
  - `PMP_PASSWORD`（默认 `123456`）
  - `PMP_AUTH_SECRET`（建议设置任意 32 位随机字符串用于签名 Token）

## Schema v2 存储结构说明

放弃了绑定本地 JSON 文件落盘机制，改用 **Schema v2** 统一存储于 Netlify Blobs（多人实时共享，含 `revision` 乐观锁防覆盖冲突），仍完整支持随时导出 **JSON (v2)** 与 **CSV**：

- `schemaVersion`: `2`
- `project`: 项目元信息（`id`, `name`, `code`, `status`, `owner`, `targetMilestone`, `revision`, `updatedAt`, `updatedBy`）
- `workspaces`: 多视图对象（如 `new` / `old`），每个视图包含：
  - `columns`: 带稳定列 ID（`c1`, `c2`, ...）与语义类型（`priority` / `boolean_cn` / `date` / `person` / `stage` / `text`）的列定义；调整列序不再错位；
  - `tasks`: 主任务与子任务（`parentId`、`flowNodeId`、`system`、`module`、`title`、按列 ID 映射的 `fields` 对象）；
  - `relations`: 双向关联流向（`type: "sync" | "prereq"`、`fromTaskId`、`toTaskId`）。

## 部署到 Netlify

1. 将本文件夹推送至 Git 仓库（GitHub / GitLab / Bitbucket）。
2. 在 Netlify 控制台选择 **Add new site → Import an existing project** 并关联该仓库。
3. Netlify 会自动读取 `netlify.toml`（`publish = "public"`, `functions = "netlify/functions"`）并安装 `@netlify/blobs`，部署完成后即可直接通过站点域名协同访问与编辑。

## 本地调试

- 完整云端函数模拟：`npm install && npm run dev`（需安装 Netlify CLI）
- 快速静态预览：`npm run preview`（自动启用本地预览存储模式）
