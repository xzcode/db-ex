# EX DB 路线图与交接

当前代码版本为 **1.2.3**，已发布版本及下载以 [Releases](https://github.com/xzcode/ex-db/releases) 为准。v1.2.2 原生对象设计器已发布；v1.2.3 聚焦用户实际验收反馈及三平台升级，M14 自动化独立推进。历史阶段的验收结果不代替当前版本的检查。

## 里程碑

| 阶段 | 当前状态 | 本轮具备的能力 |
|---|---|---|
| M0 | 已建立并更新 | 产品范围、分层架构、安全边界、连接规格、交接文档 |
| M1 | 已扩展 | Electron 桌面壳、连接新增/编辑/测试/保存/删除、三库会话与资源浏览、深浅主题、可调整侧栏、加密凭据 |
| M2 | 核心功能已实现，基本集成通过 | Monaco SQL 编辑与选区执行、参数绑定、结果分页、结构/索引查看、单行 CRUD、事务、CSV/JSON 小批量导入与当前页导出、查询历史/收藏 |
| M3 | 核心功能已实现，基本集成通过 | Canonical Extended JSON 文档读写、Filter/Projection/Sort、只读聚合、索引查看/创建/删除、EJSON 导入与当前页导出 |
| M4 | 核心功能已实现，基本集成通过 | Redis String/Hash/List/Set/ZSet/Stream 浏览与类型操作、TTL、白名单命令台、显式选择 Key 后批量删除 |
| M5 | 高级连接与加固已实现，三平台构建/启动通过 | SOCKS5、HTTP CONNECT、最多三个前置 SSH 跳板、SSH config 导入、MongoDB 拓扑路由、Redis Sentinel/Cluster、完整加密连接导入导出、安全与跨平台构建流程 |

## M2：MySQL 的具体行为

SQL 编辑器按单条语句执行，可以运行选区并传入 JSON 参数数组。SELECT 使用外层派生表限制每页行数；SHOW、DESCRIBE、EXPLAIN 等结果按流读取并限制内存。结果保留 NULL、BIGINT/DECIMAL 字符串及日期字符串，展示文本和编辑原值分开传递。

默认只读查询使用服务端 `START TRANSACTION READ ONLY`，再配合客户端语句校验。写入需解锁当前会话，并在主进程原生对话框中逐次确认。单行修改和删除要求真实表主键与完整原始记录，使用参数化条件比较旧值；并发修改会报告冲突。无主键、原始字段不完整或包含二进制字段的记录不开放表格编辑。

事务通过“开始 / 提交 / 回滚”按钮控制；断开连接回滚未提交事务。活动事务中拒绝可能隐式提交的 DDL。CSV/JSON 导入一次最多 500 行，InnoDB 表使用事务或保存点，任一行失败就回滚本批。

边界：不支持多语句脚本、存储过程、账户/服务器管理命令、自定义函数或任意会话设置。读取函数采用保守白名单。SELECT 派生表分页不兼容部分特殊语法，例如重复列别名；数据库会明确报错。分页不是快照，跨页期间数据变化可能导致重复或遗漏。二进制结果可预览，完整二进制编辑和大数据流式导入导出尚未实现。

## M3：MongoDB 的具体行为

文档编辑和 JSON 导出使用 Canonical Extended JSON，保留 ObjectId、Int64、Decimal128、Date、Binary 等 BSON 类型。Filter 接受 EJSON；Projection 目前接受字段的 0/1 映射，Sort 接受 1/-1。查找和聚合均有批次、行数、字节数与超时限制，未读完的游标会关闭。

替换/删除必须携带包含 `_id` 的完整原始文档。服务端用字面量比较完整旧文档，已有字段变化、新增字段、删除字段都会触发编辑冲突。聚合只开放读取阶段，递归拒绝 `$out`、`$merge`、`$where`、`$function`、`$accumulator`，不执行服务端 JavaScript。

索引支持常规升降序、text、hashed、2d、2dsphere 及名称、unique、sparse、hidden、TTL、partialFilterExpression 选项；不允许通过 `*` 删除全部索引或删除 `_id_` 索引。

边界：一次新增多份文档使用有序批量写入，**不是跨文档事务**；中途失败会报告已成功数量，需要刷新核对后再决定后续操作。单份可编辑文档上限 512 KiB；GridFS、大型 BSON 文档编辑、Explain 可视化和变更流不在本轮范围内。

## M4：Redis 的具体行为

Key 浏览使用 SCAN；Hash、Set、ZSet 使用对应 SCAN，List 使用范围分页，Stream 使用带 COUNT 的 XRANGE。游标保存为十进制字符串，避免 64 位游标转换为 JavaScript 数字后丢失精度。Cluster 可选择主节点逐个浏览，键操作由驱动按槽路由。

String 文本编辑使用原值比较的单键原子更新，默认可保留 TTL；过大或二进制值只预览，禁止用截断文本覆盖原值。其他类型使用显式原生命令，例如 HSET/HDEL、LPUSH/LSET、SADD/SREM、ZADD/ZREM、XADD/XDEL。TTL 更新与最多 100 个明确 Key 的逐键删除均需写入确认。

命令台校验完整命令和参数，开放有限量读取及常用数据修改；不开放 `KEYS`、`FLUSHALL`、`CONFIG`、任意脚本、阻塞命令、发布订阅或 MULTI/EXEC。String 编辑所需的固定内部 Lua 脚本不对用户开放任意执行入口。

边界：SCAN COUNT 是提示，非快照或准确分页长度；正在变化的数据可能重复或暂时返回空页。批量删除跨槽逐键执行，非跨 Key 原子事务。Redis 模块类型（如 JSON、Search、TimeSeries）、完整二进制编辑、Pub/Sub、Streams 消费者组管理尚未实现。

## M5：高级连接和发行

- 传输层支持直接 TCP、SOCKS5、HTTP CONNECT，可在首个 SSH 节点之前使用代理。
- SSH 支持密码、私钥及本地 Agent，最多三个前置跳板加最终 SSH 服务端，每一级独立验证 SHA-256 指纹。未知或变更指纹均拒绝连接。
- SSH config 导入支持明确 Host 别名、HostName/User/Port、IdentityFile、IdentityAgent、ProxyJump 和部分路径变量；不执行 ProxyCommand、Match exec、LocalCommand 或 RemoteCommand，不自动读取 Include。
- MongoDB 通过驱动的 SOCKS5 能力保留原始节点名称和副本集发现。SRV/TXT 查询仍由本机 DNS 完成；仅远端可解析的 SRV 域名不能据此保证可用。
- Redis Standalone、Sentinel、Cluster 的种子、发现节点和重定向节点经过同一传输路径；TLS 校验使用节点真实名称。Sentinel 支持独立认证和 TLS 开关。
- 连接配置支持单条/全部加密备份，保留密码、口令和 URI；导入直接恢复连接信息，SSH 主机指纹重新核验。查询历史与收藏同样使用内置 AES-256-GCM 密钥，不依赖系统钥匙串。
- macOS、Windows、Linux 使用 Electron Builder 打包；无签名证书时产物是 unsigned preview。签名、公证凭据、平台实际安装与升级验收仍需发行环境提供。

详细连接配置和限制见 [CONNECTIONS.md](CONNECTIONS.md)，安全机制见 [SECURITY.md](../SECURITY.md)。

## 容量与操作限制

| 对象 | 本轮限制 |
|---|---|
| 同时连接 / 保存连接 | 最多 20 个活动会话 / 200 个保存连接 |
| 单次数据库操作 | 最多 30 秒；取消会断开当前会话，写入结果不明确时需重连核对 |
| MySQL / MongoDB | 每页默认 100、最多 500 行；结果数据约 2 MiB；单行或文档最多 512 KiB |
| SQL / 聚合 | SQL 文本 128 KiB；聚合最多 100 个阶段，表达式嵌套最多 64 层 |
| Redis | String 预览与单个写入参数最多 64 KiB；分页建议 100 项，展示最多 500 行、2 MiB；额外网络预算 8 MiB/操作 |
| 导入 | 用户选择的文本文件最多 4 MiB；数据库单批最多 500 行/文档且负载最多 2 MiB |
| 导出 | 当前结果页；通过保存对话框选择路径，文件内容最多 8 MiB |
| 查询记录 | 200 条历史 + 100 条收藏，加密保存 |

MySQL 的单值尺寸需在驱动接收和解码之后才能判断；MongoDB 先接收网络批次，再在逐文档解码前检查原始 BSON 大小。上述结果上限不能解释为网络包或进程峰值内存的严格上限。Redis 额外使用驱动解析前的网络预算；对特别大的集合元素仍应缩小读取范围。

## 验证状态与复现

首轮 CI（提交 `898ff9c`，[运行记录](https://github.com/xzcode/ex-db/actions/runs/45169885032)）已通过57项单元/协议/真实三库集成测试、5项UI测试，以及macOS ARM64、Windows x64、Linux x64安装包构建和打包后启动。三个平台的安装包/截图上传均因账号Actions存储配额耗尽而被GitHub拒绝，不能提供该轮产物下载。

后续加固增加了连接模板信任隔离、结果虚拟滚动及第6项UI回归、真实Mongo副本集/Redis Cluster/Sentinel故障切换验收。工作流按当前提交持续执行这些强制校验，最新结果见[Actions](https://github.com/xzcode/ex-db/actions)与[PR #1](https://github.com/xzcode/ex-db/pull/1)；跳过的测试不计为通过。仅诊断截图和安装包上传可因配额受限而非阻塞，代码、集成、UI、打包、真实启动和产物哈希检查仍为强制步骤。企业代理、证书体系和长期故障场景仍需对应部署环境验收。

```bash
npm ci
npm run typecheck
node --import tsx --test tests/*.test.ts
npm run build
npm run dev
```

MySQL/MongoDB 集成测试用 `DB_EX_INTEGRATION=1` 显式开启，连接 `MYSQL_URL` 和 `MONGODB_URI` 指定的 localhost 测试服务，创建随机 `dbex_it_*` 数据库后清理。没有该开关时会明确跳过，不接触用户已有业务数据库。Redis实际集成使用本地隔离服务；协议测试使用独立本地TCP/SSH/TLS夹具。`DB_EX_TOPOLOGY=1`启用脚本创建的三成员Mongo副本集、Redis三主Cluster及Sentinel实际切换测试，读取和写入都经过认证SOCKS代理，未确认结果的写操作不会自动重放。

## 后续发行验收清单

1. 在三平台实际运行、安装、卸载并验证内置加密、跨设备导入、路径和窗口行为。
2. 使用有效/错误 CA、证书名称、客户端证书验证 TLS；逐跳验证 SSH 未知与变更主机密钥拒绝逻辑。
3. 在可控测试环境验证 MongoDB 副本切换、Redis Sentinel 切换、Cluster MOVED/ASK、节点不可达和连接清理。
4. 接入发行签名/公证凭据并验证签名产物；签名成功前保持预览版标识。
5. 进一步覆盖大型单值、特殊 SQL、复杂 BSON 与超大 Key 数据集；性能结论必须附可复现数据。

## v0.5.3 多语言基础

- 14 种语言与默认跟随系统模式；支持地区变体、阿拉伯语 RTL、英文回退；语言选择实时生效并本地保存。
- 共享语言资源覆盖桌面页面、连接选项、工作区、文件对话框、写操作确认及常用错误消息；未收录的驱动诊断保持原文。
- 后续新增语言须按 `docs/I18N.md` 补齐资源、UI 测试与插值校验。

## v0.5.4 连接管理交互

- 数据库类型先选、专用常规页、MongoDB URI 独立入口；MySQL、MongoDB、Redis 各自显示拓扑与认证选项。
- SSL/TLS、SSH、代理和高级设置分栏，支持本地证书/私钥选择器、密码可见性切换及无名称连接测试。
- 不改变内置加密、连接备份格式、SSH 主机指纹验证和数据库权限策略。新交互资源覆盖现有 14 种语言。

## v0.5.5 MongoDB 类型可视化

- BSON 实际类型元数据随每页读取结果返回，允许同列不同类型独立着色，区分 Null、Missing 与 String；稳定 100 列显示范围。
- 只读文档树及原始 EJSON 视图，嵌套类型预览有上限，不改变完整文档及写入/导出内容。
- 全局 BSON 类型配色设置：按类型自定义、无颜色、恢复默认、网格类型标签开关、重启保留；通用 36 色预设、原生拾色器、HEX 和最近 12 个自定义颜色。

## v0.5.6 连接配置简化

移除固定环境选择和标签，使用任意命名的分组及颜色管理连接。旧连接和备份继续兼容；所有会话统一保留默认只读及原生写入确认。

- MongoDB 浏览改为紧凑纯值表格：BSON 类型独立着色、文档/数组摘要、可调整列宽、默认收起查询条件、分页和已执行查询信息；原始 EJSON 留作精确查看及编辑。

- MongoDB 记录/字段右键菜单与类型构造语法编辑器，验证、更新、复制、新增、删除、字段值筛选与草稿修改；保持写入确认和完整文档冲突检测。

## v0.5.7 对象详情侧栏

统一对象信息、DDL/Key 检查命令、类型配色三页，支持真实只读元数据、复制及导出。MySQL、MongoDB、Redis 类型独立识别与配色；所有新增界面覆盖 14 种语言。

- MongoDB 对象分类与本地查询/聚合管道管理：集合、视图、索引、旧函数只读查看、GridFS 文件元数据和 MapReduce 弃用说明。后续：集合/视图 DDL 管理、GridFS 文件上传下载删除、对象搜索及大量对象的游标分页。

- 数据库右键菜单：MongoDB/MySQL 基础数据库 DDL、关闭/刷新、查询、对象名称查找、有限数据导入导出和对象结构脚本。待扩展：原生数据库工具集成、流式备份恢复、维护、脚本运行、反向建模及跨对象内容搜索。

- 统一偏好设置：九页统一配置管理、真实编辑器/表格设置、加密查询草稿、外部工具路径和诊断日志。后续接入原生工具执行、完整工作区/多窗口恢复、元数据补全缓存、数据分析配色及自动事务（保留显式写入确认）。

## 下一阶段：六数据库扩展计划（2026-11-25）

**状态：已规划，尚未实现 MariaDB 或 ClickHouse。** M0–M5 是既有功能基线；以下新里程碑不覆盖历史验收记录。当前 PR #15（对象侧栏及偏好设置）和 PR #16（SQLite 及偏好设置扩展）尚未合并，PR #16 以 #15 为基础。优先完成现有分支的集成，避免在未稳定的代码上叠加两个新驱动。

目标数据库：MySQL、MariaDB、SQLite、MongoDB、Redis、ClickHouse。继续维持本地优先、内置凭据加密、14 种语言、默认只读、原生写入确认、跨平台发布的产品原则。下列版本号是建议发布节奏，最终以验收结果为准。

| 阶段 | 目标 | 优先级 | 计划版本 | 状态 |
|---|---|---|---|---|
| M6 | SQLite / 偏好设置收尾与现有分支整合 | P0 | v0.5.7 | 待完成验收 |
| M7 | 可扩展数据库适配层及能力声明 | P0 | v0.6.0 | 待开发 |
| M8 | MariaDB 完整基础支持 | P0 | v0.6.0 | 待开发 |
| M9 | ClickHouse 核心浏览与查询支持 | P0 | v0.7.0 | 待开发 |
| M10 | ClickHouse 专属管理与六库通用功能完善 | P1 | v0.7.x | 待开发 |
| M11 | 六库跨平台发行与兼容性验收 | P0 | v0.7.x | 待验收 |

### M6：当前版本收尾

- 核对 #15 / #16 的 HEAD、CI 与差异，先处理上游 #15，再处理依赖它的 #16，避免重复合并。检查 SQLite worker 在 Electron 打包和退出/取消场景的行为。
- 用隔离 SQLite 文件验证创建、连接、主键编辑、事务回滚、在线备份、分页、BLOB/大整数显示、历史及草稿恢复；保留不能无损编辑的数据类型的保护。
- 完善偏好设置：查询和命令草稿、连接选项卡恢复、对象位置恢复；未保存编辑只恢复草稿，不自动提交。检查丢弃、切换、退出和失败场景。保持现有 14 种语言、布局与旧配置兼容。
- 对 MySQL/MongoDB 原生工具做真实隔离数据库备份、恢复及导入导出测试；检验失败/取消、凭据清理和不覆盖已有备份。暂不支持的 SSH/TLS/代理或交互式 CLI 明确标记，后续在 M10 完善。
- 验收：typecheck、关键回归、真实引擎验证、UI 核心流程和三平台打包/启动；未运行的项目不得标为通过。通过后合并和发布 v0.5.7 Preview。

### M7：数据库适配层

- 在主进程引入 DatabaseAdapter 注册表及连接、资源树、浏览、查询、结构、DDL、导入导出等接口，按引擎分发 SQL 策略、错误处理、取消、网络连接及操作确认。
- 定义能力声明：事务、行级编辑、索引、分区、异步任务、备份、SSH/TLS/代理、数据库创建与删除等。根据连接方式、服务器版本、表引擎与对象类型计算实际能力；界面按能力显示功能，主进程独立校验，不依赖 UI 隐藏实现权限控制。
- 保留现有连接配置、加密格式、IPC 兼容入口（含 SQLite 已有 mysql.* 兼容操作名）、查询历史、类型配色及现有界面行为；逐步迁移，不进行无必要的整库重写。
- 各引擎拥有专属的配置、类型元数据、SQL/命令校验、参数绑定和能力测试；关系型 UI 复用，不复用不适用的语义（如 ClickHouse 的主键与事务）。
- 验收：四种现有数据库回归通过；新增引擎可通过注册适配器接入，不需在所有通用组件中散布引擎判断。

### M8：MariaDB（复用 MySQL）

- 独立数据库类型、连接图标、连接配置（默认 TCP 3306）、分组/颜色、保存及导入导出、测试连接、SSH/TLS/代理；优先验证现有 mysql2 驱动的协议与认证兼容性，不为增加名称而复制 MySQL 模块。
- 浏览数据库、表、视图、字段、索引及真实 DDL；分页、视觉筛选排序、参数化查询、主键/原始值冲突检测的 CRUD、适用存储引擎事务、历史/收藏、编辑器补全、数据导入导出。
- 独立配色与分页设置；适配 MariaDB JSON/LONGTEXT、生成列、序列、系统版本化表、存储引擎及认证插件差异。基于实际元数据识别，不把 MariaDB JSON 声称为 MySQL 原生 JSON；不支持的认证插件或特殊对象明确提示，不假装完整兼容。
- 接入 mariadb-dump 与 mariadb 的受控备份恢复。凭据通过受限临时选项文件，不在命令参数或日志中暴露；不承诺所有拓扑下的原生工具可用。
- 首批兼容验证目标：MariaDB 10.6、10.11、11.4、11.8 的代表性实例（均为计划测试目标，不是已验证版本）；覆盖 TLS、事务、非事务表限制、主键编辑、特殊类型与导出。完成后发布 v0.6.0 Preview。

### M9：ClickHouse（独立适配器）

- 使用官方 Node.js 客户端 @clickhouse/client，通过 HTTP/HTTPS 连接（常见端口 8123/8443，可配置），支持用户名、密码、默认数据库、自定义超时、TLS 证书与主机名校验。按现有传输层验证 SSH 隧道和代理；首批不承诺原生 TCP 协议或未验证的传输方式。
- 资源树：数据库、表、视图、物化视图、字典；读取 system.databases、system.tables、system.columns 等实际权限可见的元数据，适配 SHOW CREATE TABLE、表引擎、排序键、分区键。
- 查询：Monaco 编辑器、参数化 ClickHouse SQL、选区执行、历史收藏、元数据补全、分页/有界流式结果、超时、查询 ID 和服务端取消能力。只读查询采用服务端 readonly 约束与主进程 SQL/参数校验；限制结果字节、行数、执行时间及读取资源，结果截断明确展示。
- 类型：Nullable、LowCardinality、Array、Tuple、Map、Enum、UUID、Decimal、DateTime64、IPv4/IPv6、Int/UInt 大整数等。使用服务端类型信息，避免 JS number 精度丢失，支持独立数据类型配色。
- 写入首批开放明确确认的 INSERT、受控 DDL 和批量导入；普通表格不提供伪造的唯一主键单行编辑/删除，不显示 MySQL 式事务按钮。CSV/JSON 基础导入导出，Parquet 和大文件流式处理纳入 M10。
- 真实隔离 ClickHouse 环境验证连接、认证、类型精度、资源树、查询/取消、只读防护、DDL、批量插入、分页及导出；选择至少两条目标服务器版本线，记录实际版本和兼容性矩阵，不把计划版本写成已验证版本。通过后发布 v0.7.0 Preview。

### M10：高级管理与通用功能

- ClickHouse：根据版本、引擎和权限支持 ALTER UPDATE/DELETE、轻量更新/删除、Mutation 任务状态（system.mutations）、分区管理、压缩率、数据分片/副本信息、查询统计。异步写任务显示提交/完成/失败/取消状态，禁止将提交成功等同完成；重大范围操作明确确认，不默认全表执行。
- ClickHouse：有界流式 CSV、JSON、Parquet 导入导出；BACKUP/RESTORE 仅支持已配置且明确授权的服务器端目标，显示文件/存储位置与任务状态，不把服务端备份说成本地文件；不开放任意服务器路径。
- 通用偏好设置：完整对象和编辑器草稿恢复、元数据补全缓存及刷新、各引擎类型配色、记录显示、日志、统一外部工具配置/状态。按能力完成交互 CLI（仅用户显式启动）、SSH/TLS/代理下的原生工具接入，不泄露凭据；任何仍缺少的能力明确禁用并说明原因。
- MariaDB 专有对象及 ClickHouse 高级能力按测试结果逐项启用，不强制要求六种数据库具有相同操作语义。

### M11：六库验收与发行

- 建立真实引擎兼容矩阵，覆盖六库的连接、认证、分页/游标、类型精度、只读及写入确认、取消与断开、配置迁移和代表性导入导出。测试仅使用隔离测试数据，不连接用户生产库。
- 验证 14 语言、深浅/系统主题、导航、连接导入导出、偏好设置持久化；按实际支持能力检查菜单及按钮，不做与本次功能无关的重复截图。
- macOS ARM64、Windows x64、Linux x64 打包及实际启动，记录签名、安装验证、版本及产物哈希。没有完整运行证据的项目保持待验收。发布文档明确每种引擎支持范围及限制。

**下一次开发任务：M6。** 先在现有两个 PR 上完成整合和有针对性的验证，稳定当前四库版本；然后进入 M7 与 M8，先实现 MariaDB，再实现 ClickHouse。每阶段保留可回退提交及交接记录，发行标签仅在验收后创建。

### M6 本轮实际进度（2026-11-25）

- PR #16 已调整为面向 master 的集成候选，包含 #15 的原功能及其类型检查修复；不再单独合并失败的 #15 版本。
- SQLite 独立可终止进程、选中对象和编辑器位置恢复、加密记录编辑草稿、SQLite 索引与无损导出保护已实现；本地类型检查及构建通过，114 项测试通过、8 项环境依赖测试跳过。真实 MySQL 8.4 / MongoDB 8 原生工具验证和 SQLite 取消回滚验证通过。
- 本机浏览器测试因 libgbm/libasound 缺失未能启动，不能认定 UI 或新版本三平台打包已通过。新增 CI 必须执行实际原生工具测试、SQLite 进程测试和打包后 SQLite IPC 检查。
- M6 发行仍未完成。通过集成 CI 后再合并及发行，随后进入 M7/M8；具体见 [M6 交接](HANDOFF_M6_2026-11-25.md)。


### M7/M8 本轮进度（2026-11-25）

- M6 已通过 GitHub 集成及三平台打包启动，v0.5.7 Preview 已发布完整安装包。
- M7 适配器注册、生命周期、操作分发、能力驱动界面和主进程写入分类已落地。新增 MariaDB 作为独立适配器复用 MySQL 家族驱动；表类型、存储引擎与主键来自实际服务器元数据。
- M8 MariaDB 初版已实现；10.11.19 / 11.4.13 真实隔离实例验证通过（包括原生备份恢复）。仍需集成/跨平台验收及其他计划版本、认证和 TLS/SSH 验证；尚未发布 v0.6.0。详见 [M8 MariaDB](M8_MARIADB.md)。
- M9 ClickHouse 尚未开发，保持独立分析数据库适配器计划。


### 后续 UI 优化（用户反馈，2026-11-25）

- [x] 移除空工作区欢迎页的宣传／数据库介绍、功能说明及重复操作入口，保持简洁的空工作区。保留左侧连接管理和偏好设置入口，不影响已保存连接、启动恢复或对象标签页。
- [ ] 修复应用打开后图标显示异常：以已确认的 EX DB 图标资源为唯一来源，核对 macOS Dock／运行中应用图标、Windows 任务栏和窗口图标、Linux 桌面入口及运行时图标；检查实际打包产物和启动行为，确认问题后再修改，不另行设计图标。
- [ ] 独立查询编辑器改为直接输入数据库原生查询语句的代码编辑区；MongoDB 不再要求拆分 Filter / Projection / Sort 表单或选择集合来拼接查询。重点提供语法高亮、上下文智能补全（命令、集合、字段、函数、操作符）、一键美化／格式化，执行、保存、结果展示继续保留。命令台和常规数据浏览的可视化筛选不受影响。MongoDB 自由查询执行方式须独立设计并遵守当前连接权限、写入确认和取消策略；不把任意 JavaScript 直接在应用主进程中执行。
- [x] 合并连接列表与数据库资源浏览器为单一左侧导航树（参考用户提供的 Navicat 截图）：连接分组 → 连接 → 数据库 → 对象分类 → 表／集合／视图／查询等对象；连接成功后直接在该连接节点下按需展开资源，不再额外占用一列资源浏览器。支持多个连接独立展开／折叠、加载与刷新、颜色标记、原有右键操作及连接管理，切换对象仍通过右侧已有独立标签页完成。复用各数据库实际支持的对象分类；不因统一树结构伪造不支持的节点。保持搜索、断开、只读权限、会话状态及工作区恢复兼容，左侧仅保留一个可调宽导航栏。
- [ ] 数据表格增加双击单元格原地快速编辑（参考用户提供的记录表格截图）：仅在已启用写入、对象允许修改且能安全定位记录时开启；普通标量直接在单元格内编辑，修改先保存在本地草稿中，Enter 结束当前单元格输入但不写入数据库，Esc 取消当前单元格编辑。参考用户补充的 Navicat 底部工具栏，在数据表格底部固定提供 ✓ 保存、× 取消两个按钮：无未保存修改时禁用，有修改时启用；✓ 提交当前记录的待保存修改（包含仍处于输入状态的单元格），使用现有写入确认与原值冲突检测，成功后更新原值快照并清除待保存标记；× 放弃当前记录的未保存修改、恢复原值，不发出数据库写入请求，也不影响其他记录的草稿。正在保存时禁用重复提交；保存失败保留草稿并显示错误。已保存的数据不通过 × 回滚。切换单元格不隐式保存，未提交修改须有清晰的状态标记。MongoDB 保留 BSON 类型（ObjectId、Int64、Decimal128、Date、Boolean、Null 等），关系型数据库保留字段类型和主键／原值校验，不将精确数值默认为 JavaScript number；复杂文档、数组、二进制或长内容使用适当的详细编辑器。未提交的编辑不能因切换、刷新而无提示丢失，提交失败保留草稿和原值。只读结果、投影后不能安全编辑的文档、缺少可靠行标识的记录以及 ClickHouse 初版不提供伪造的单行编辑能力；保留已有整行／文档编辑入口。
- [ ] 数据表格支持整列选择及批量修改：选中列头后可对该列当前已加载且明确选中的可编辑记录批量赋值，支持类型校验、修改预览及受影响记录数提示；不隐式修改未加载页面或全库。复用单元格草稿机制，底部 ✓ 保存当前选区的所有待提交修改，× 放弃该选区未提交的修改并恢复原值，不影响其他草稿。单记录编辑时 ✓/× 仍仅作用于当前记录；批量模式的提交范围须清楚标记。每条记录使用真实主键或 MongoDB 原始文档定位与并发冲突检测，保护原数据类型，不允许绕过只读或不可编辑对象限制。可事务化的 SQL 批量提交按事务处理；非事务操作明确显示部分成功与失败项，失败草稿保留，不假装回滚已成功写入的记录。Enter 仅暂存输入，不自动写库；单元格或列的切换、分页、刷新不得无提示丢弃草稿。
- 当前完成情况以下方实际进度记录为准；运行时图标及真实引擎集成验收仍待完成。

- [x] 移除已弃用的 MongoDB MapReduce 分类及其提示页面，保留聚合管道；旧工作区中的 MapReduce 标签恢复至数据库对象列表。

- [x] MongoDB 创建索引窗口内置语法帮助：支持字段方向、选项参数、常用示例，返回时保留编辑内容；填入示例仅替换本地 JSON，不自动执行。14 种语言，相关单元及 UI 测试通过。

- [x] 六种数据库连接统一使用对应品牌 SVG 图标（连接列表、临时会话、会话标签、新建连接及连接设置窗口）；离线本地资源，移除原通用字符图标。
- [ ] 运行时 EX DB 图标代码已接入正式资源（macOS Dock PNG 与 ICNS 源一致；Windows/Linux 原生窗口图标及 Windows AppUserModelID），等待跨平台打包和实际 Dock／任务栏外观验收。

- 单栏资源树已实现：多个连接可同时独立展开，保留按连接的对象缓存、会话、分组、颜色及数据库右键菜单；移除独立资源浏览器及其分隔条。连接行压缩为单行，地址和 SSH/TLS/代理信息可悬停查看；唯一侧栏可调宽至 520px。8 项相关 UI 回归、类型检查和构建通过。

- [x] MongoDB 查询与聚合查询对象改为原生语句编辑器，旧查询兼容加载、保存及另存为；支持受控单语句 find/findOne/countDocuments/aggregate、游标修饰器和已有确认机制下的 insertOne/insertMany/createIndex/dropIndex，精确 BSON 构造器。原生查询、SQL 编辑器提供格式化，MongoDB 支持集合和方法补全，字段提示来自已执行查询结果。尚不支持任意 mongosh 脚本或 update/delete 语句。19 项单元测试、3 项 UI 回归及集合/方法补全 UI 检查通过，类型检查和构建通过。见 docs/NATIVE_QUERY_EDITOR.md。

- [x] MongoDB、MySQL、MariaDB、SQLite 数据表格单元格原地编辑及当前页同类型标量整列赋值初版：双击单元格或列头，编辑草稿与高亮、Enter 暂存／Esc 取消输入，底部 ✓/× 提交或丢弃当前行／列选区，支持取消全部草稿，保护未保存修改。主键、_id、生成列及不安全或复杂类型不提供快速编辑；ClickHouse 与 Redis 保持各自的写入机制。主进程批量写入进行确认、精确原值和身份校验；InnoDB 与 SQLite 使用事务或保存点，非事务写入明确报告已完成范围及错误，不确定结果禁止直接重试。20 项针对性单元/SQLite/语言测试、2 项界面测试及类型检查通过；MySQL、MariaDB、MongoDB 新增批量写入路径仍待真实引擎回归，尚未合并或发行。

### 快速编辑实库验收（2026-11-25）

- MySQL 8.4.13：上海提供的测试连接，独立随机测试数据库。只读/确认、选定记录范围、BIGINT/DECIMAL 精度、冲突回滚、外层事务回滚、MyISAM 非事务部分成功均通过；临时数据库已删除。
- MariaDB 11.4.13：首尔独立一次性实例。生成列、精确数值、选定记录范围、事务/保存点回滚、非事务部分成功及事务限制通过；容器已清理。
- MongoDB 8.3.13：上海提供的现有实例连接返回认证失败，未修改其配置或业务数据；另启动隔离实例，验证 mongo.replaceBatch 的 BSON 类型保留、作用范围、原始文档冲突、部分成功、只读及写入确认，并执行原生查询解析器生成的查询，全部通过。临时数据库、容器及验收工作目录已清理。连接文件未修改，凭据未写入仓库。
- 至此本轮快速编辑四种数据库的核心实库验收（含此前 SQLite）完成；仍需全量 CI、原生三平台打包及运行时图标验收，未发行新版本。

### v0.7.0 发行候选

- 修正 lockfile 中 11 个内网 npm 镜像 URL，全部改为公开 HTTPS registry，保留原版本和 integrity；添加项目 registry 设置及可移植性回归断言。修复原生 smoke 对 Electron 不存在的 Dock getter 调用，继续检查打包图标实际资源及启动行为。补齐前一轮已验证的批量写入真实引擎回归到现有 CI 集成测试。版本号 0.7.0，发布仅允许 exact master commit 的完整 CI 成功且所有安装包和 SHA256 上传校验通过后自动公开。当前仍为候选版本，未发布。

### M10.1 — ClickHouse management reports (2026-11-25)

- Based on merged v0.7.0. Table-level management views for partitions/compression, mutation tasks, replica status, and 24-hour aggregate query statistics, with scoped typed parameters, read-only settings, result limits, pagination, restored tab and 14-language UI.
- Targeted local unit/locale/workspace regression: 22 passed. Real ClickHouse fixture tests extended; acceptance requires actual CI results, including server metadata compatibility and native package checks.
- See [M10 management scope](M10_CLICKHOUSE_MANAGEMENT.md). Guarded mutation/partition writes, streaming data and backup workflows, additional topology compatibility and remaining common M10 enhancements are not yet complete.

### M10 advanced management — development candidate (2026-11-25)

- M10.1 merged-baseline candidate CI passed (run 45621004958); v0.7.0 Preview is published.
- Implemented explicit scoped ClickHouse mutation and partition administration, bounded streaming CSV/JSONL/Parquet transfers, asynchronous authorized-disk table backup/restore and status, native tool routing/TLS policy, metadata completion cache/refresh and multi-tab encrypted query draft recovery.
- Local unit regression: 145 passed, 8 skipped (environment dependencies); final ClickHouse unit rerun 7 passed; 6 focused UI cases passed; real ClickHouse 25.8.33.6 over SOCKS passed the advanced workflow above. Typecheck and production build passed.
- Remaining limitations: lightweight mutations, true shard/replica topology, MariaDB-specific object expansion, interactive CLI, multi-window recovery and wider native TLS/SSH/tool verification. See [M10 management scope](M10_CLICKHOUSE_MANAGEMENT.md) for explicit boundaries. Not yet a release; require exact candidate CI and native package verification.

### M10 feature batch: lightweight mutations, engine-specific tools and workspaces

- Added the approved header logo, ClickHouse lightweight mutations with server capability checks, configured topology and replica queue, MariaDB sequence and temporal/partition metadata, explicitly launched SQL-native CLI, native multi-window restoration and scoped recovery/session ownership, and MongoDB verified TLS tunneling for native tools.
- Actual local verification: ClickHouse 25.8.33.6 lightweight writes and Keeper replication between two replica identities (one server), sqlite3 3.45.1 CLI transaction lifecycle, 22 targeted tests, 5 UI cases, typecheck/build. MariaDB local fixture authentication prevented the new real-engine cases; added real 10.11/11.4 CI coverage. TLS transport verified through an authenticated SOCKS route, but native Mongo tools still need full TLS workload acceptance.
- M10 implementation candidate retains explicitly documented limits: no cross-host mutation/topology administration, no arbitrary native-shell execution, SQL CLI limited to MySQL/MariaDB/SQLite, no MySQL-family TLS inside SSH/proxy native CLI/tool route. Exact integrated CI and native multi-window verification remain release gates; M11 handles the wider compatibility matrix.

### M10 final acceptance / M11 release candidate (2026-11-25)

- Integrated CI on `078b160` passed 168 tests and 46 UI cases. MariaDB 10.11.19 and 11.4.13 real-engine sequence, temporal history and partition checks passed. ClickHouse 25.8.33.6 lightweight mutation and Keeper replication fixtures passed.
- All three installer builds finished, but the packaged smoke failed; Linux/macOS test incorrectly relied on Electron reporting additionalArguments, and Windows had an empty renderer root. Corrected the window test to use the real BrowserWindow handle; added startup diagnostics and a real application quit/restart check with two workspaces, independent sessions and recovery drafts, no restored write access. Local Linux built and packaged applications pass these tests. Windows failure root cause remains unverified pending the new CI.
- Prepare separate v0.7.1 Preview candidate without altering v0.7.0. The new publisher is deferred pending workflow write authorization; the existing verification gates remain unchanged. See [M11 compatibility matrix](M11_COMPATIBILITY.md) for evidence, remaining limits, and release gates.

### M11 compatibility hardening — implementation candidate

- v0.7.1 Preview published with eight assets; keep the release unchanged.
- Implemented M11.1–M11.8 acceptance harness and focused production fixes: MongoDB TLS context, atomic file publication, native process cleanup, failed-connection workspace preservation, cross-window preference sync and version diagnostics.
- Local real isolated MariaDB, MongoDB, Redis, ClickHouse and SQLite workloads passed; Linux DEB v0.7.0 -> v0.7.1 migration verified. Local full tests 151 passed, 8 skipped; four UI regressions, script/application typechecks and build passed. Multi-version matrix, two-host ClickHouse outage/catch-up, MySQL new TLS workload and macOS/Windows upgrade require actual CI. See [M11 compatibility evidence](M11_COMPATIBILITY.md). Not yet v1.0.0.

### M11 accepted / v1.0.0 release gate

- M11 exact candidate `96288fe`: 15/15 specialist jobs, 171 integrated tests, 48 UI cases, all three native package/launch jobs and macOS ad-hoc smoke passed. Both MySQL 8.0 native tool and ClickHouse replica restart regressions passed on real fixtures.
- PR #20 merged at `599a123`; M0–M11 implementation and defined acceptance are complete.
- Prepare v1.0.0 as the first stable application release within the documented compatibility limits. Publish only after the same master release SHA passes the complete integrated/native and M11 workflows, including upgrade from the actual published v0.7.1; verify all eight release assets. Keep prior tags/assets unchanged.

### M12: database structure synchronization and data transfer (2026-11-27)

- Target v1.1.0; keep the published v1.0.0 stable baseline unchanged. M13 row-level data synchronization and M14 automation remain later milestones.
- Initial implementation: MySQL/MariaDB structure comparison and safe additive DDL, independent migration connections and window-owned immutable plans, streamed append copies with per-table transaction boundaries, native confirmation, stale-plan/self-copy checks, task progress/cancel, SQL preview/export and local template.
- Local real isolated MariaDB 10.11.14 proved 12,001-row exact-value transfer, additive structure sync, duplicate rollback, stale plan rejection, structure+data and cancellation during a blocked insert. Four focused policy tests, fourteen i18n tests and two focused UI cases passed.
- See [M12 migration scope and evidence](M12_MIGRATION.md). M12 is in progress: remaining engine adapters, richer dependency/object support, mapping, conflict modes, durable task management and final compatibility/release validation are not yet complete.

### M12 second batch — six-engine migration and advanced write modes

- Recovered all four additional engine adapters; ordinary six-engine real
  baseline migration passed. SQLite million-row transfer and encrypted
  task journal restart test passed.
- Explicit upsert/replace modes and bound source condition for supported
  engines; transactional replacement and incoming-FK guards validated on
  MariaDB and SQLite. New NoSQL advanced policies require specialist CI.
- Persistent local task metadata, uncertain-after-interruption handling,
  safe selection and history deletion. Do not replay a failed write.
- M12 matrix expanded to SQL-family versions, MongoDB, Redis, ClickHouse
  and SQLite including the million-row case. Cross-engine mapping, richer
  object support, durable resume and release gate remain outstanding.

### Desktop UI refinement (2026-11-27)

Independent candidate from v1.0.0, not a change to M12 migration or M13
data-difference synchronization. Addresses reported header selection,
global inspector state, catalog preview/resize, shared object and category
context menus, MongoDB ordinary collection maintenance and three distinct
new themes. See [UI refinement](UI_REFINEMENT.md) for implementation,
real test evidence and remaining scope. Await exact CI before merge/release.

### Query workspace refinement (M12 candidate, 2026-11-27)

- Shared resizable saved-query editor/result workspace with bottom/right layouts, persisted divider, maximize/collapse, messages/summary, pinned snapshots, result inspection, grid/tree/JSON and current-page export.
- MongoDB function overloads and parameter hints; typed query options and guarded native-style mutations; complete-find-only result editing. See [query refinement scope and verification](QUERY_REFINEMENT.md).

## Q1–Q5 — workspace refinement batch
See [Q1–Q5 refinement evidence and remaining scope](Q1_Q5_REFINEMENT.md). Core grid, field editing, browse profiles, query completion/cancellation, and streaming import/export wizard implemented on the M12 candidate. Remaining deeper parity items and full release gates are explicitly tracked there.

### Q1–Q5 follow-up
Added typed record locator, continuous read-only page append, column comments/selected export, nested BSON tree editing, read-only multi-result SQL batch, named encrypted file presets, additional input encodings and full conversion-error reports. The previous Traditional Chinese catalog failure is fixed. See Q1_Q5_REFINEMENT.md for evidence, real server matrix and remaining scope.

### Query history and SQL field refinement
Previous combined Q1–Q5 candidate d565d8f passed full integration and
three-platform package CI, all seven real M12 jobs including SQL/MongoDB
file round trips. New candidate adds execution metadata/history dialog,
calendar/precise time editing and exact read-only SQL binary previews.
SQL query edit/retarget wiring and other remaining advanced features are
not claimed complete. See Q1_Q5_REFINEMENT.md.

### M12 final implementation candidate — 2026-11-27

The scoped M12.1–M12.7 implementation is complete: six native engine
adapters, safe additive schema/dependency synchronization, explicit
cross-engine existing-object field/type mappings, source predicates,
encrypted named migration templates, target locking and object-level
checkpoint continuation. The M12.8 final remote/release gate remains
pending on the exact candidate. Complex/destructive DDL stays review-only;
row-difference synchronization belongs to M13. See M12_MIGRATION.md
for scope, actual local evidence and limitations.

- Release candidate: version 1.1.0, actual published v1.0.0 native upgrade
  baseline, packaged migration preview/template persistence acceptance,
  and immutable release publication gated on all 26 integrated/native,
  compatibility and M12 specialist jobs on the exact master release SHA.

### M12.8 release complete

The v1.1.0 stable release is published on exact commit `09e6100`.
All 26 master acceptance jobs passed (4 integrated/native, 15 compatibility
including upgrades from the published v1.0.0, 7 M12 specialist). Five native
installers and three SHA-256 manifests were published and verified. See
[M12 release evidence](M12_MIGRATION.md). M12 is complete within its documented
scope; keep v1.1.0 immutable.

### M13 — row-level data comparison and synchronization

First independent development batch: six-engine read-only data comparison,
explicit source and target, unique typed comparison keys, encrypted disk-backed
difference index, progress/cancellation, paged difference review and side-by-side
record previews. The six native engines passed local isolated-server fixtures.
[M13 scope, evidence and remaining work](M13_DATA_COMPARE.md). Write-back,
conflict-safe synchronization, multi-object plans and final release acceptance
remain open. No M13 feature has been released.

### M13 final functional candidate (v1.2.0)

Implemented M13.1–M13.4 in the documented safe scope: native six-engine
comparison, immutable selected-difference multi-object plans, transactional
SQL-family/SQLite apply, typed MongoDB CAS and atomic Redis CAS, batch queue,
encrypted presets/history and full JSONL review export. ClickHouse automatic
row mutation remains explicitly manual-review only because atomic conflict
checks cannot be guaranteed. M13.5 exact-candidate remote and release
acceptance is pending; published v1.1.0 is unchanged. The Linux native
upgrade from the real v1.1.0 DEB passed. See [M13](M13_DATA_COMPARE.md) for
details, real test evidence and limits.

### M13 official release closed

v1.2.0 was published on 2026-11-30 at exact master commit 9232f29.
All 33 master acceptance jobs passed, and the five native installers and
three checksum files were verified and published. See
[release](https://github.com/xzcode/ex-db/releases/tag/v1.2.0). Master then
adopted the pinned EX Brand V1.0 product artwork in 3ee26f6.

### v1.2.1 administration UI patch — published

Direct connected-profile database actions, compact secondary color menu,
live MySQL/MariaDB database encoding metadata, native structured table
designer and accessible MongoDB collection creation. v1.2.1 was published
on 2026-12-01 at 03:38 UTC from exact master commit `946bf9b`, with five native
installers and three checksum files. Keep this release immutable. See
[release](https://github.com/xzcode/ex-db/releases/tag/v1.2.1) and
[scope and evidence](ADMIN_CREATE.md). M14 automation is being developed
independently and is not included.

### Native object designer refinement (independent feature)

Tab-based visual create/edit workflows cover all six supported database
engines, retaining EX DB's native models, appearance and write confirmations.
Batches 1–8 are accepted at `74685da` and form the v1.2.2 scope; fresh acceptance
is required for each versioned release head. Existing releases and M14 automation
are separate. See [scope and acceptance](OBJECT_DESIGN.md).
The implementation does not claim full Navicat feature parity.

#### Batches 1–2: accepted foundation

Creation and staged editing across all six engines, ordered primary keys and
native field positioning (MySQL/MariaDB), CHECK constraints, guarded SQLite
transactional rebuild/STRICT/foreign keys, and ClickHouse CHECK/table comments.
The SQLite rebuild preserves supported native clauses, values/storage classes,
rowids, indexes, owned triggers, sequences and constraints, and rolls back on
failed verification. Complex dependencies and unrepresentable tables remain
protected rather than being rebuilt automatically.

Historical candidate `c990ff1` and batch-2 head `2036ef8` each passed all 47 PR
jobs. The combined batches were subsequently accepted at `74685da`, as recorded
below; each set of results applies only to its exact commit.

#### Batches 3–8: accepted implementation baseline

| Batch | Implemented scope | Retained boundary |
| --- | --- | --- |
| 3 — advanced fields and constraints | MySQL/MariaDB ENUM/SET, charset/collation, ON UPDATE, expression defaults and generated fields; supported SQLite defaults/generated creation; scalar-expression CHECK editor; native column round-trip recovery | Version/context checks apply. Unknown attributes and unsupported native definitions stay protected; the expression grammar is intentionally finite. |
| 4 — views and program objects | Native catalog, create/inspect/body-edit/delete for MySQL/MariaDB views/triggers/functions/procedures, SQLite views/triggers and ClickHouse ordinary views/SQL functions | Existing headers/context are retained. MySQL replacement is nontransactional, routine grants must be readable, and dependent SQLite objects have preservation checks. No stored-program invocation is added. |
| 5 — MongoDB visual schema | Nested JSON Schema tree, BSON types/required fields/rules, raw EJSON, selected-keyword AST patching and collection revision checks | Unknown rules and exact untouched BSON values remain intact. Visual edits reject lossy conversions; existing documents and unrelated semantic field references are not rewritten. |
| 6 — Redis binary and advanced members | UTF-8/Hex/Base64 byte editing, 64 KiB String page CAS, list positioning/deletion, no-clobber Hash/Set/ZSet rename and multi-field Stream operations | Key names retain UTF-8 navigation; incomplete member previews cannot be edited; Cluster rename remains same-slot and SCAN is not a snapshot. |
| 7 — ClickHouse engine/options | Six MergeTree-family creation engines, structured arguments, compound types, DEFAULT/MATERIALIZED/ALIAS/codecs, keys/TTL/selected settings, separate materialization and native mutation status | Server ALTER restrictions remain; no arbitrary external-engine designer or automatic existing engine/partition migration. |
| 8 — common designer UI | Shared resizable/maximizable panels, theme/spacing, selectable data, keyboard focus/tab navigation, accessible labels and unsaved-draft guards | Existing per-engine write/refresh semantics remain; new messages have English/Chinese resources with ordinary fallback for other locales. |

Exact head [`74685da`](https://github.com/xzcode/ex-db/commit/74685daeb119e87a66ff9da0311bf232503e9a00)
passed **47/47 PR jobs**, with **259 integrated tests passed**, one existing
Redis archive test skipped for its environment requirement, **97/97 UI cases
in a clean full run**, and **7/7 native object-design jobs**. One M13 job timed
out at its cache step and passed on the same-head second attempt. This records
the accepted implementation baseline, not acceptance of a later release head.
The detailed runs, local evidence and boundaries are in
[OBJECT_DESIGN.md](OBJECT_DESIGN.md#acceptance-and-evidence).

### v1.2.2 — versioned release requirements

- The release includes the native object-designer batches 1–8 and a subsequent
  Redis pagination repair: List/Stream advance by delivered rows, while
  Hash/Set/ZSet retain the native SCAN cursor and within-batch offset. The 12
  added omission regressions failed before the fix and passed afterward; the
  combined focused suite passed 21/21 with no skips, fixture typechecking
  passed, and isolated Redis 7.4.1 verified text/binary large-member and compact
  SCAN traversal plus existing CAS/TTL/ACL cases. Display/wire budgets and
  incomplete-preview protection are unchanged. See the detailed
  [repair evidence](OBJECT_DESIGN.md#acceptance-and-evidence).
- Require fresh typechecks, complete unit/UI/native fixtures and every required
  integrated/native, administration, M11, M12, M13 and macOS check on the new
  candidate head. The accepted `74685da` results cannot be reused as evidence
  for later changes.
- Native upgrade acceptance must use the published **v1.2.1 → v1.2.2** path on
  macOS ARM64, Windows x64 and Linux x64. Keep prior releases and assets intact.
- Publication requires all 47 jobs across seven workflows on the exact master
  release commit and verified five installers plus three SHA-256 manifests.
  macOS remains ad-hoc signed,
  not notarized; Windows remains without commercial code signing. Baseline
  acceptance alone does not satisfy the new release gates.
- M14 automation remains separate. See [v1.2.2 release notes](RELEASE_v1.2.2.md).

### v1.2.3 — designer and catalog maintenance

- Move table-level controls to Table Options and DDL to SQL Preview.
- Replace the system confirmation box with the main-owned themed preview;
  distinguish explicit decline from failed or uncertain execution.
- Require real MongoDB collection changes and send only changed attributes.
- MySQL/MariaDB category navigation, SVG icons and native ordinary-table rename.
- Events remain read-only; backup uses the configured native tools.
- Require all seven release workflows (47 jobs), same-SHA native packages,
  and actual v1.2.2 → v1.2.3 upgrade tests on the three platforms.
  See [release notes](RELEASE_v1.2.3.md).


Brand migration: EX DB (formerly DB EX), repository xzcode/ex-db. Historical releases retain their published asset names; internal compatibility identifiers are unchanged.


### v1.2.4 brand-rename acceptance exception

For this development-stage rename only, previous-version installer upgrade
checks are not a release requirement. Require 44 successful jobs across the
seven existing workflows (including all 12 M11 database compatibility jobs,
three-platform package builds and desktop launches, and actual macOS icon
evidence). Keep the upgrade fixture and later-release scheduling intact.
Historical 47-job results above are unchanged.


### v1.2.5 — Workspace and MongoDB transfer

See [release scope](RELEASE_v1.2.5.md). Connection workspace menu and management table, Classic light palette, automatic SQL-to-MongoDB mappings, target creation and broader native document transfer. Full CI, including actual topology and installer verification, remains necessary before release.
