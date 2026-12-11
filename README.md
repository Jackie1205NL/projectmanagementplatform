# 项目管理工作台（Project Management Platform）

个人及小团队多项目规划、排期与协作管理平台，内置 **「PDMS试运行数据迁移项目」**（含新项目创建与老项目迁移 1月UAT 两个独立工作视图、三系统泳道流程图 + 研发准备横向泳道、排期甘特图、子任务拆分及双向关联流向配置）。

## 目录结构

```text
projectmanagementplatform/
├── netlify.toml                         # Netlify 构建、Functions 与 /api/* 路由配置
├── package.json                         # 依赖（@netlify/blobs）与本地调试脚本
├── netlify/
│   └── functions/
│       ├── _auth.mjs                    # HMAC-SHA256 Token 签发与校验
│       ├── _users.mjs                   # 多用户存储、scrypt 密码加盐哈希与增删改逻辑
│       ├── auth.mjs                     # POST/GET /api/auth 登录与会话校验
│       ├── users.mjs                    # GET/POST/PUT/DELETE /api/users 用户管理接口
│       └── projects.mjs                 # GET/POST/PUT/DELETE /api/projects（Netlify Blobs 云端持久化）
└── public/
    ├── index.html                       # 登录页 + 项目管理工作台主页 + 用户管理工具
    ├── project.html                     # 项目工作台（流程图 / 甘特图 / 可编辑工作表）
    ├── assets/
    │   ├── schema-v2.js                 # Schema v2 数据编解码、旧版 v1 升级、CSV/JSON 导出
    │   └── auth-client.js               # 云端 API 客户端（本地离线预览自动降级为浏览器缓存）
    └── data/
        ├── pdms-trial-migration.v2.json # 「PDMS试运行数据迁移项目」初始 Schema v2 数据
        └── seed-fallback.js             # 本地 file:// 离线预览兜底种子
```

## 默认账号与用户管理

平台首次初始化会自动创建以下 3 个账号，初始密码均为 `123456`：

| 账号 | 角色 | 权限说明 |
| --- | --- | --- |
| `admin` | 管理员 | 管理全部项目，使用右上角「用户管理」新增/删除用户、修改任意账号密码 |
| `pharmaron` | 普通成员 | 查看和编辑项目，修改自己的密码 |
| `pharmaronrpm` | 普通成员 | 查看和编辑项目，修改自己的密码 |

- 可在 Netlify Site Settings → **Environment variables** 中配置：
  - `PMP_PASSWORD`（首次初始化时的默认初始密码，默认 `123456`）
  - `PMP_AUTH_SECRET`（建议设置任意 32 位随机字符串用于签名 Token）
- 上线后请使用 `admin` 登录，并在右上角「**用户管理**」中及时修改默认密码或按需增删账号。

## Schema v2 存储结构说明

采用 **Schema v2** 统一存储于 Netlify Blobs（多人实时共享，含 `revision` 乐观锁防覆盖冲突），完整支持随时导出 **JSON (v2)** 与 **CSV**：

- `schemaVersion`: `2`
- `project`: 项目元信息（`id`, `name`, `code`, `status`, `owner`, `targetMilestone`, `revision`, `updatedAt`, `updatedBy`）
- `workspaces`: 多视图对象（如 `new` / `old`），每个视图包含：
  - `columns`: 带稳定列 ID（`c1`, `c2`, ...）与语义类型（`priority` / `boolean_cn` / `date` / `person` / `stage` / `text`）的列定义；调整列序不错位；
  - `tasks`: 主任务与子任务（`parentId`、`flowNodeId`、`system`、`module`、`title`、按列 ID 映射的 `fields` 对象）；
  - `relations`: 双向关联流向（`type: "sync" | "prereq"`、`fromTaskId`、`toTaskId`）。

## 部署到 Netlify

1. 将仓库推送至 GitHub / GitLab / Bitbucket。
2. 在 Netlify 控制台选择 **Add new site → Import an existing project** 并关联该仓库。
3. Netlify 会自动读取 `netlify.toml`（`publish = "public"`, `functions = "netlify/functions"`）并安装 `@netlify/blobs`，部署完成后即可直接访问与协同编辑。

## 本地调试

- 完整云端函数模拟：`npm install && npm run dev`（需安装 Netlify CLI）
- 快速静态预览：`npm run preview` 或 `python3 -m http.server 8888 --directory public`（自动启用本地预览存储模式）
