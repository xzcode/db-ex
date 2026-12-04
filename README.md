# EX DB

Formerly DB EX; the repository and product name changed, while existing profiles, saved queries and backup formats remain compatible.

<img src="assets/ex-brand/icon.png" width="80" height="80" alt="EX DB logo" />

本地优先的桌面数据库工具，统一管理 **MySQL、MariaDB、MongoDB、Redis、SQLite、ClickHouse**。基于 Electron、Vue 3、TypeScript 与 Monaco，不依赖账号、云端服务或遥测。

已发布版本及最新下载以 [Releases](https://github.com/xzcode/ex-db/releases) 为准。当前代码版本为 **1.2.5**（开发候选），新增连接管理菜单、经典浅色主题和 MySQL/MariaDB → MongoDB 直接数据传输。本次更名处于开发阶段，不要求旧版本安装升级兼容验收。

v1.2.4 发行要求同提交的七组工作流、44 项必需检查，包括三平台新版构建和实际启动；仅本次品牌更名豁免旧版安装升级测试，后续版本的升级测试机制保留。范围与门槛见 [v1.2.4 发行说明](docs/RELEASE_v1.2.4.md)、[对象设计器说明](docs/OBJECT_DESIGN.md) 和 [路线图](docs/ROADMAP.md)。macOS ARM64 使用 ad-hoc 签名、未经公证；Windows x64 未商业代码签名。

v1.2.5 的范围和限制见 [发行说明](docs/RELEASE_v1.2.5.md)。当前正式版本以 Releases 为准。

## 从 DB EX 升级

EX DB 使用原有应用 ID、加密格式、连接备份格式和本地配置目录。旧版安装包、历史发行名称及 SHA-256 不变。macOS 的新版应用名称为 EX DB.app；确认新应用正常读取原有配置后，可移除旧 DB EX.app（不要删除配置目录）。Linux DEB 保留原包身份以支持系统包升级，新命令为 \`ex-db\`。

## 功能

| 模块 | 已实现能力 |
| --- | --- |
| 连接与工作区 | 保存/编辑连接、临时连接、测试连接、多会话、资源树、可调整布局、深浅主题 |
| MySQL | Monaco SQL、选中执行、参数绑定、结果分页、结构与索引查看、主键定位 CRUD、原值冲突检测、显式事务、CSV/JSON 批量导入与当前页导出 |
| MongoDB | 原生语句编辑器（受控单语句）、智能补全与美化、Canonical EJSON/BSON、集合浏览筛选、文档 CRUD、索引及语法帮助、批量单格/列修改 |
| MariaDB / SQLite | SQL 查询对象、参数绑定、主键编辑、事务、单格/列修改及引擎专属元数据 |
| ClickHouse | HTTP/HTTPS 适配器、表/视图浏览、精确类型、参数化查询、受控 DDL、批量插入和当前页导出 |
| Redis | SCAN、String/Hash/List/Set/ZSet/Stream 浏览与编辑、TTL、String CAS 更新、明确选择 Key 的批量删除、受限命令台 |
| 数据库与对象创建 | MySQL/MariaDB 实际服务器字符集和排序规则；四种表引擎可视化新建表与 DDL 预览；MongoDB 直接新建集合 |
| 原生对象设计器（v1.2.2） | 高级字段/默认值/生成列/CHECK、原生视图与程序对象、MongoDB 可视化 JSON Schema、Redis 二进制及高级成员、ClickHouse 六种 MergeTree 引擎与结构选项；统一可调整设计器 |
| 高级连接 | 直连、SOCKS5、HTTP CONNECT、SSH 密码/私钥/Agent、最多三个前置跳板、逐级指纹、SSH config 安全导入、TLS/mTLS |
| 拓扑 | MongoDB URI/副本集/原生节点发现；Redis Standalone、Sentinel、Cluster；发现的新节点沿用代理/SSH 路由 |
| 数据差异比较与增量同步 | 六引擎只读差异比较，显式选择新增/更新/删除，五引擎受保护回写，ClickHouse 审核导出；批量队列、加密配置及任务历史 |
| 结构同步与数据迁移 | 六种数据库原生迁移，普通结构同步与外键依赖排序，跨引擎字段映射、命名迁移配置、任务历史及对象级续传 |
| 流式文件导入导出 | MySQL、MariaDB、SQLite 的 CSV/JSONL/XLSX/SQL/Parquet，MongoDB 的 CSV/EJSON/XLSX/Parquet，Redis 原生 Key 存档，ClickHouse CSVWithNames/JSONEachRow/Parquet/Native；字段选择、筛选、进度与取消 |
| 查询和数据工作区 | 可调整编辑器/结果布局、SQL 脚本与多结果、查询历史、单格和批量暂存编辑、浏览配置、高级参数化条件 |
| 本地持久化 | 内置 AES-256-GCM 加密连接、查询历史和收藏；不回显已保存密码；完整连接备份导入导出 |

### v1.2.3 设计器与资源树改进

表级设置移入表选项页，字段页专注字段编辑；统一确认窗口支持滚动 SQL 预览、展开与复制，主动取消不再作为执行错误。MongoDB 仅提交实际改变的验证属性。MySQL/MariaDB 新增分类资源树、彩色 SVG 图标和普通表重命名入口；事件定义可查看，备份入口使用现有原生工具。

### 原生对象设计器与 v1.2.2（历史实现基线）

`feature/object-design-native` 的第 1–8 批实现基线 [`74685da`](https://github.com/xzcode/ex-db/commit/74685daeb119e87a66ff9da0311bf232503e9a00) 已通过 **47/47 PR 检查**：集成测试 259 项通过、1 项旧 Redis 存档测试因环境跳过；完整 UI 运行 97/97 通过；对象设计器实库矩阵 7/7 通过。M13 的一次缓存步骤超时在同提交重跑后通过，详细运行记录见 [验收证据](docs/OBJECT_DESIGN.md#acceptance-and-evidence)。这些结果属于实现基线，不代替新版本候选的验收。

除表、集合和 Key 创建/编辑外，当前分支加入 MySQL/MariaDB 高级字段及视图、触发器、函数、过程设计；SQLite 受保护的事务重建及视图/触发器；MongoDB 嵌套 Schema 规则；Redis UTF-8/Hex/Base64 精确字节和分页编辑；ClickHouse 六种 MergeTree 系列引擎、生成列、压缩编码、TTL、设置及物化操作。各设计器共用窗口缩放、主题、键盘导航和未保存修改提示。

v1.2.2 还修复 Redis 成员读取达到显示预算时的续页位置：List/Stream 按实际已显示记录推进，Hash/Set/ZSet 保留 SCAN 批次内的位置，避免未显示成员被跳过；读取预算和不完整预览的编辑保护保持不变。修复已有针对性回归和隔离 Redis 7.4.1 实测，完整发行验收仍按版本化提交执行。

未能完整表达的原生定义保持保护；SQLite 复杂依赖重建、Redis 任意二进制 Key 名称、ClickHouse 任意外部引擎及自动更换既有引擎/分区不在当前范围。历史批次的 CI 结果不代表新候选已完成验收。具体入口、原生语义、实测记录和最终验收要求见 [对象设计器说明](docs/OBJECT_DESIGN.md)。

### 写入保护

新会话默认只读。启用写入需要主进程确认，每次实际写入再确认目标连接、地址、资源与操作。取消确认不执行写入，实际执行错误仍会显示。MySQL 使用参数绑定和只读事务保护；表格修改必须携带实际主键与完整原始记录。MongoDB 使用完整原文档做原子冲突检测。数据库只读账号仍是服务端权限边界。

独立查询和传输任务可以单独取消；无法安全单独取消的会话操作可能断开当前会话。未提交的 MySQL 事务回滚；已自动提交或已发给服务器的写操作不能承诺撤销，重连后核对结果再决定是否重试。

## 开发运行

要求 Node.js **22.18+**、npm，以及相应平台的 Electron 桌面运行依赖。

```bash
git clone https://github.com/xzcode/ex-db.git
cd ex-db
npm ci
npm run dev
```

默认分支 `master` 为稳定分支；新功能在独立分支推进。

```bash
npm run typecheck       # 前后端类型检查
npm test                # 安全边界与真实协议测试；无集成环境时跳过数据库测试
npm run build           # 主进程、preload、Vue/Monaco 生产构建
npm run test:ui         # Playwright 工作区测试
npm run pack            # 本机未封装应用目录
npm run dist            # 本机安装包
```

UI 测试首次需 `npx playwright install chromium`；Linux CI 使用 `--with-deps`。`npm run dev` 会启动 Renderer 热更新；修改 main/preload 后重启开发命令。

## 数据使用范围

- **MySQL SQL**：支持单语句查询、只读多语句批处理及显式确认的读写脚本。事务通过专用按钮操作；不执行存储过程、用户/权限/服务器管理命令或可执行注释。SELECT 使用派生表分页，重复列名或不适合该包装的 SQL 会明确报错。表格 CRUD 需要主键，含二进制列的预览不提供文本编辑。导入的原子性依赖 InnoDB；触发器或外部副作用需要另行评估。
- **MongoDB**：编辑与导出使用 Canonical Extended JSON，保留 ObjectId、Int64、Decimal128、Date 等类型。禁止服务端 JavaScript、`$out`、`$merge`；Projection 查询不能直接用作整文档编辑。批量插入有明确的部分成功提示，不承诺跨文档事务。
- **Redis**：编辑六种基础数据类型；Redis 模块类型、Pub/Sub、阻塞命令、脚本/管理命令不在命令台开放范围。Cluster 的 Key 浏览按主节点选择，SCAN 不是一致性快照，COUNT 只是提示。当前分支的 Key 设计器支持 UTF-8/Hex/Base64 精确字节编辑和原值检查；不完整的成员预览不可写，Key 名称仍使用 UTF-8 导航。
- **返回量**：一般最多500行、2 MiB渲染结果；MySQL单行/Mongo单文档最多512 KiB。Redis 普通工作区 String 默认预览前64 KiB；Key 设计器可按64 KiB继续分页并在原值/总长度检查后等长修改选中页，不把预览长度作为整个 String 的上限。Redis 单次操作所有节点累计入站超过8 MiB立即断开。MySQL/Mongo的大字段仍需驱动接收当前行/文档后才能判断应用上限。
- **导入导出**：当前页导出和流式文件向导是独立入口。流式传输按批次读写并明确选择源对象及筛选条件，不隐式扫描整库，不覆盖已有文件。CSV 使用空值标记，电子表格打开原始 CSV 前请检查公式风险；类型保真优先使用 JSONL/EJSON 或支持精确类型的 Parquet。具体格式和兼容边界见 [Q1–Q5](docs/Q1_Q5_REFINEMENT.md)。
- **会话与迁移**：普通交互查询与长任务使用不同执行路径。迁移支持独立连接、明确选择的对象、按表事务或按批确认、进度和取消；复杂 DDL、任意跨引擎建表、Redis 跨引擎转换及不确定写入自动重放均不在 M12 范围内。

## 高级连接说明

完整字段与组合见 [连接指南](docs/CONNECTIONS.md)。

SSH 每一级都要提供独立核验过的 SHA-256 主机指纹，不自动信任首次出现的主机。SSH config 只解析明确的 Host 和安全选项，绝不执行 `ProxyCommand`、`Match exec` 或配置中的 shell 命令。包含这些能力的配置会跳过或给出提示。

代理与 SSH 都保留数据库目标主机名进行 TLS 校验。MySQL TLS 需要证书 DNS 身份：目标可以是 IP，但应另填证书覆盖的 DNS 名称；仅 IP SAN 的 MySQL 证书会被明确拒绝，避免驱动回退验证错误主机。MongoDB 的 `mongodb+srv` 仍需本机能够解析 DNS SRV/TXT；TCP 数据路径经过所选代理/隧道。Redis Sentinel/Cluster 发布的地址必须能被最后一级网络出口访问，且 TLS 证书需覆盖对应名称。

连接与查询记录使用程序内置密钥自动加密，无需系统钥匙串、主密码或用户输入密钥。连接列表底部可导出全部连接，单条连接也可导出；备份包含加密密码和 URI，可在另一台 EX DB 直接导入。私钥和证书文件仍需自行复制，SSH 主机指纹需重新核验。由于内置密钥随公开程序发布，备份并非对持有程序者保密的安全容器，请妥善保管。旧版系统加密数据仅在迁移时可能需要原系统授权。详见 [安全说明](SECURITY.md)。

## 验证与发行

[Verify EX DB](.github/workflows/ci.yml) 在 PR 上执行：

1. 类型检查、安全/协议测试。
2. 临时 MySQL 8.4、MongoDB 7、Redis 7 服务上的真实集成测试，包括经认证 SOCKS 路由的 SessionManager 连接、三成员 Mongo 副本集主节点切换、Redis 三主节点 Cluster 及 Sentinel 切换。
3. Playwright 工作区交互测试。
4. macOS、Windows、Linux 生成预览安装包，并启动打包后的 Electron 应用验证 sandbox、preload IPC、Monaco 与查询界面。

测试使用随机数据库名或 Redis Key 前缀并清理，仅指向本地测试服务。真实数据库测试可通过以下环境变量启用：

```bash
DB_EX_INTEGRATION=1 \
MYSQL_URL=mysql://root:dbex-test@127.0.0.1:3306 \
MONGODB_URI=mongodb://127.0.0.1:27017 \
REDIS_URL=redis://127.0.0.1:6379 \
npm run test:integration
```

拓扑测试由 CI 中的 `scripts/start-mongo-replica.sh` 与 `scripts/start-redis-topologies.sh` 初始化独立测试进程；仅 `DB_EX_TOPOLOGY=1` 时执行 `npm run test:topology`，不会使用外部业务 URI。

安装包上传成功时可在 GitHub Actions Artifacts 下载，默认未做受信任发行签名。正式发行要求对应提交的实库、升级兼容性、桌面 CI 和安装包完整性检查通过，五个安装包和三个校验文件全部上传成功。CI 的可选上传失败不等于产物可下载。

[Release candidates](.github/workflows/release.yml) 可手动生成发行候选包。选择签名时需要分别配置 `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD`、`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`；macOS 公证还需要 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。缺少凭据会失败，不会悄悄退回未签名产物。工作流不自动发布 GitHub Release。

## 文档

- [产品范围](docs/PRD.md)
- [架构](docs/ARCHITECTURE.md)
- [连接与拓扑](docs/CONNECTIONS.md)
- [路线图、已知限制与交接](docs/ROADMAP.md)
- [原生对象设计器：第 1–8 批范围与验收](docs/OBJECT_DESIGN.md)
- [v1.2.3 发行说明](docs/RELEASE_v1.2.3.md)
- [v1.2.2 发行说明](docs/RELEASE_v1.2.2.md)
- [安全约束](SECURITY.md)

## macOS installation notes

v0.5.1 macOS preview uses Ad-hoc signing (like Shell EX), but is **not notarized**. Browser downloads may still require Gatekeeper approval. See [macOS install and Gatekeeper troubleshooting](docs/MAC_INSTALL.md) before bypassing the "app is damaged" warning. Native application icons for the next build are generated reproducibly with `npm run icons` (macOS ICNS, Windows ICO and Linux PNG).

## v0.5.1 Preview

This preview consolidates MongoDB single-host auto-direct connections, authSource/TLS diagnostics and the approved app icon across native macOS, Windows and Linux packages. Published Release assets must pass native packaging and packaged-app smoke checks. See [release notes](docs/RELEASE_v0.5.1.md).

This public repository currently has no `LICENSE` file; visibility alone does not grant unrestricted redistribution rights.

## v0.5.2 Preview

Built-in encrypted storage replaces OS keyring requirements for new records. Export a single connection or all connections, including encrypted credentials, and import directly on another device. Legacy templates and readable old local configurations remain supported. See [release notes](docs/RELEASE_v0.5.2.md).

## 多语言 / Languages

- 默认跟随操作系统首选语言；支持 14 种语言及地区变体，未知语言回退英文。
- 偏好设置 → 常规中的语言选择支持跟随系统或选择简体中文、繁體中文、English、日本語、한국어、Deutsch、Français、Español、Português、Русский、Italiano、العربية、हिन्दी、Bahasa Indonesia，实时生效并记住本地选择。
- 连接设置、数据库工作区、应用生成的常用错误与操作确认提示均通过共享语言资源翻译。不会翻译数据库对象名、用户输入、查询结果或 SQL；较少使用的诊断在语言资源缺失时回退英文；未收录的驱动诊断保留原文。
- 新语言扩展规范见 [docs/I18N.md](docs/I18N.md)。

Choose System default or one of 14 supported languages from Preferences → General. Your selection is remembered locally and applies without restarting. Database data, SQL and connection names are never translated.

## v0.5.4 Preview

Database-first connection creation inspired by familiar desktop database tools. Separate MySQL, MongoDB and Redis forms, direct MongoDB URI entry, visible topology and authentication, advanced settings, and native certificate/key file selection. All 14 interface languages are retained.

The navigation pane supports right-click connection colors, nine presets, a native custom color selector, clearing colors, named groups with collapse/expand and drag-to-group. Connection colors follow active tabs and explorer headers, and color/group metadata travels with encrypted connection backups.

## v0.5.5 Preview

MongoDB results distinguish per-value BSON types (including numeric widths, explicit null and missing fields). Double-click a row to view an expandable typed document tree or raw canonical EJSON; editing remains a separate action. The `BSON type colors` control supports per-type colors, no-color, labels, reset and local preference persistence. Connection and BSON palettes share 36 presets, native color selection, hex input and 12 recent custom colors.

## v0.5.6 Preview

Removed the fixed Development / Testing / Production environment classification. Organize connections by freely named groups and custom colors. All database sessions still start read-only, and writes require explicit confirmation of the target connection and address. Previous saved profiles and backups remain readable; the obsolete environment field is ignored.

MongoDB now uses a compact, typed spreadsheet-style value grid: scalar values without canonical EJSON wrappers, per-cell backgrounds, collapsed-by-default filters, resizable columns and 200 rows per page by default (100/200/500 selectable). Array/document summaries open the typed document viewer. Raw EJSON remains available for exact viewing, editing and JSON export; CSV export is unchanged.

The MongoDB row context menu supports document viewing/editing/creation/duplication/deletion, exact value copying, full EJSON copying, field drafts for NULL/empty strings and typed value filtering. The document editor understands a non-executable BSON constructor grammar and provides local Validate and Update actions; the original EJSON editing option and write confirmation remain available.

## v0.5.7 Preview

Shared collapsible object inspector with information, DDL (MongoDB/MySQL) or read-only Redis inspection commands, and per-engine type colors. Statistics are retrieved from the connected database; DDL is copyable and exportable, not executed. MySQL uses server field packet types, MongoDB preserves per-value BSON metadata, Redis uses server key types. Palette preferences are independent per engine and saved locally.

Visual filter and sort builder for MongoDB/MySQL, compact navigation footer, bounded on-demand last-page counts, table/record/text views, and Redis cursor batch navigation. All data updates continue through explicit record review and confirmation.

## Development: SQLite and unified preferences

See [SQLite and preferences continuation](docs/SQLITE_AND_PREFERENCES.md) for the new local SQLite engine, supported operations, recovery and native tool limitations. This development work is not an independently released installer.


## v0.6.0 Preview

- Independent MariaDB adapter and settings; tested against MariaDB 10.11 and 11.4.
- Sortable object catalog, multiple object and query tabs, and server-side column sorting/filter actions.
- Named SQL and MongoDB query objects with encrypted local persistence, parameter retention, Save As, rename, copy, delete and portable import/export.
- Settings-only top toolbar and integrated macOS native window controls; Windows/Linux retain their native window chrome.
- See [v0.6.0 release notes](docs/RELEASE_v0.6.0.md) for supported features and known limitations.


## v0.7.0 Preview

- ClickHouse joins the existing five database engines, with an independent analytical adapter and typed SQL workspace.
- Unified connection/resource navigation, local engine-specific icons and a clean empty workspace; runtime window/Dock icons reuse the approved application artwork.
- Native MongoDB statement editor (a supported shell syntax subset), SQL/MongoDB formatting, contextual suggestions, and encrypted named query objects.
- Inline cell editing and current-page column assignment, staged changes, explicit save/discard, original-value conflict checks, atomic SQL batches where supported, and explicit nontransactional partial outcomes.
- MongoDB index syntax help and removal of the deprecated MapReduce entry.
- See [v0.7.0 release notes](docs/RELEASE_v0.7.0.md).

## v0.7.1 Preview candidate

- ClickHouse advanced management, MariaDB special objects, native SQL CLI, multi-window workspace recovery and the approved header logo.
- [Release notes](docs/RELEASE_v0.7.1.md) · [M11 compatibility evidence](docs/M11_COMPATIBILITY.md). Publication requires the exact master CI and native installers.
