# 技术架构

本文描述 HyperBrain 的系统设计、数据模型、组件实现、安全模型与运维方式，面向需要维护或扩展本系统的开发者（包括 AI 智能体）。

## 1. 设计目标与约束

| 目标 | 实现方式 |
|---|---|
| 零服务器、零运维 | 纯静态前端 + GitHub 作为唯一后端（存储、版本、鉴权、CI） |
| 任意设备可访问 | GitHub Pages 托管前端；浏览器直连 GitHub REST API |
| 数据私有 | 数据与前端分仓：数据在私有仓库，Pages 仓库只含代码 |
| 多智能体直接读写 | 数据即 Git 仓库中的 Markdown；智能体用原生 `git` 通过 SSH 读写 |
| 人与机器都可读 | 单一格式：UTF-8 Markdown + YAML 子集文件头 |
| 可审计、可回滚 | 每次写入都是一次 Git 提交 |
| 最少依赖 | 前端无构建步骤、无框架；仅内置两个审计良好的库（marked、DOMPurify） |

关键约束：GitHub Pages 在非 Enterprise 套餐下**始终公开**，无法做访问控制。因此任何数据都不得进入 Pages 发布的产物。

## 2. 总体架构

```
                ┌──────────────────────────────────────────────┐
                │        GitHub: ZYB1313/HyperBrain (private)   │
                │  projects/  prompts/  transcripts/  inbox.md  │
                │  AGENTS.md  index.json  .github/workflows/    │
                └───────▲───────────────▲───────────────▲───────┘
         git over SSH   │               │ REST API      │ Actions
       (per-machine key)│               │ (fine-grained │ (GITHUB_TOKEN)
                        │               │  PAT, CORS)   │
┌───────────────────────┴──┐   ┌────────┴────────────┐  ├─ build-index → index.json
│ Local agents              │   │ Browser             │  └─ secret-scan (gitleaks)
│ Claude Code / Codex /     │   │ SPA served from     │
│ Antigravity               │   │ zyb1313.github.io/  │
│ global rules → AGENTS.md  │   │ HyperBrain_UI       │
└───────────────────────────┘   └────────▲────────────┘
                                         │ static files only
                          ┌──────────────┴──────────────┐
                          │ GitHub: ZYB1313/HyperBrain_UI│
                          │ (public, Pages, no data)     │
                          └──────────────────────────────┘
```

三条数据通路：

1. **智能体 ↔ 数据仓库**：本地克隆，`git pull --rebase` / `git push`，SSH 认证（每台机器独立 ed25519 密钥，挂在 GitHub 账号上）。
2. **浏览器 ↔ 数据仓库**：前端以 `Authorization: Bearer <fine-grained PAT>` 直接调用 `api.github.com`（该 API 支持 CORS）。
3. **CI ↔ 数据仓库**：GitHub Actions 在每次推送后重建 `index.json` 并执行密钥扫描。

## 3. 仓库与数据模型

### 3.1 目录结构（数据仓库）

```
HyperBrain/
├─ AGENTS.md                 智能体读写协议（单一事实来源）
├─ CLAUDE.md                 "@AGENTS.md"（Claude Code 的导入语法）
├─ GEMINI.md                 指向 AGENTS.md（Antigravity / Gemini 系）
├─ README.md
├─ hyperbrain.json           总开关与智能体登记表（网页设置页编辑）
├─ inbox.md                  收件箱（追加式）
├─ showcase/<name>.html      网页生成的作品集页面（发布前的私有副本）
├─ index.json                CI 生成的聚合索引（勿手改）
├─ projects/<slug>/
│  ├─ README.md              项目实体（type: project）
│  ├─ sessions/*.md          会话记录（type: session）
│  └─ docs/**.md             文档（type: doc | decision | bug）
├─ prompts/*.md              提示词（type: prompt）
├─ transcripts/<agent>/<YYYY-MM>/*.md   导入的对话原文（type: transcript）
├─ templates/                各类型模板
├─ tools/                    frontmatter.mjs, build-index.mjs, import-transcripts.mjs
├─ setup/                    新机器配置脚本（与 UI 仓库中的副本相同）
└─ .github/workflows/        build-index.yml, secret-scan.yml
```

### 3.2 实体与文件头字段

文件头为 YAML 的一个子集：`key: value`、行内列表 `key: [a, b]`、块列表（`key:` 后接 `- item`）、单/双引号字符串、行尾 `#` 注释。不支持嵌套映射，这是有意的简化，保证两端（Node 与浏览器）用同一个约 80 行的解析器即可。

| 实体 | 路径 | 关键字段 |
|---|---|---|
| project | `projects/<slug>/README.md` | `name` `aliases[]` `status`(active/paused/done/idea/archived) `started` `repos[]` `agents[]` `tags[]` `local_paths[]` |
| handoff | `projects/<slug>/handoffs/YYYY-MM-DD-HHMM-<from>-<title>.md` | `date` `from` `to`(空=任何) `status`(open/taken/done) `title` `taken_by` `taken_at` |
| session | `projects/<slug>/sessions/YYYY-MM-DD-HHMM-<agent>-<title>.md` | `date` `agent` `model` `title` `tags[]` `duration_min` `tokens` `cost_usd` `rating`(1–5) `commits[]` |
| doc | `projects/<slug>/docs/**.md` | `type`(doc/decision/bug) `date` `title` `agent` `tags[]` |
| transcript | `transcripts/<agent>/<YYYY-MM>/<date>-<id8>-<id4>.md` | `agent` `source` `date` `title` `project` `model` `session_id` `cwd` `turns` `actions` `tokens` `tokens_in` `tokens_out` `tokens_cache` `redactions` |
| prompt | `prompts/*.md` | `title` `rating`(1–5) `agents[]` `tags[]` |
| inbox | `inbox.md` | — |

推断规则（字段缺失时）：类型由路径决定；会话的 `date` 与 `agent` 可从文件名解析；标题依次取 `title` → `name` → 第一个 `#` 标题 → 文件名。

### 3.3 关系

- **归属**：由路径隐式表达（`projects/<slug>/…`）；对话原文用 `project` 字段。
- **引用**：正文中的相对 Markdown 链接（`[x](../docs/a.md)`）被解析为有向边，用于知识图谱与"反向链接"。
- **智能体**：`agent` 字段（产出者）与项目的 `agents[]`（授权列表）。
- **仓库**：项目的 `repos[]`（`owner/name`），用于外链与提交记录拉取。
- **标签**：`tags[]`，在图谱中成为共享节点，在搜索中以 `#tag` 命中。

### 3.4 会话正文结构

会话记录约定六个二级标题：我的需求、AI 做了什么、结果、决定与原因、问题与解决、下一步。项目 README 约定：当前进展、下一步、关键背景。前端通过二级标题定位小节（例如项目卡片上展示"下一步"的前两条）。

## 4. 智能体集成

### 4.1 协议

`AGENTS.md` 是唯一的协议文本，定义：上下文读取顺序、何时写会话记录、可写区域白名单、禁止写入秘密、文件格式、提交与推送流程。各工具的入口文件只做转发：

| 智能体 | 仓库内入口 | 全局入口（setup 脚本写入，带 `HYPERBRAIN:BEGIN/END` 标记块） |
|---|---|---|
| Claude Code | `CLAUDE.md`（`@AGENTS.md` 导入） | `~/.claude/CLAUDE.md` |
| Codex | `AGENTS.md` | `~/.codex/AGENTS.md` |
| Antigravity / Gemini CLI | `GEMINI.md` | `~/.gemini/GEMINI.md` |
| Qwen Code | — | `~/.qwen/QWEN.md` |
| opencode | `AGENTS.md` | `~/.config/opencode/AGENTS.md` |
| Windsurf | — | `~/.codeium/windsurf/memories/global_rules.md` |
| Cursor 及其他 | `AGENTS.md`（若工具支持） | 手动粘贴网页设置页生成的规则块 |

全局入口的作用是：智能体在**其他项目仓库**中工作时，也知道第二大脑的本地路径并按协议记录。setup 脚本以幂等方式替换标记块，不影响文件中的其他内容。

### 4.2 并发与冲突

多个智能体与网页可能同时写入。降低冲突的手段：

- **写入隔离**：会话文件按"时间戳 + 智能体 ID + 标题"命名，几乎不可能撞名；智能体不修改他人的会话文件。
- **追加式**：时间线由会话文件推导，不存在需要多方修改的中心时间线文件；`inbox.md` 只追加。
- **Git 层**：协议要求 `pull --rebase` 后推送，禁止 `--force`。
- **网页层**：Contents API 的 `PUT` 必须携带文件当前 blob SHA，若服务端 SHA 已变化则返回 409/422，前端提示刷新，并把用户编辑内容复制到剪贴板，实现乐观并发控制。
- **索引**：`index.json` 只由 CI 写，CI 推送失败时自动 rebase、重建、重试（最多 3 次），并以 `concurrency` 组串行化。

### 4.3 智能体登记表（`hyperbrain.json`）

```json
{
  "version": 1,
  "auto_import": { "enabled": false, "interval_hours": 2, "changed": "2026-12-29" },
  "agents": [ { "id": "claude", "name": "Claude Code", "color": "#d39a7a" }, … ]
}
```

- `agents[]` 决定前端的显示名、配色、权限矩阵的列、新建表单的"记录者"选项；数据中出现但未登记的 ID 仍会被发现，并按哈希配色。
- 网页设置页增删智能体后整体重写此文件（Contents API 携带 SHA，冲突时提示刷新）。删除仅允许无记录、无授权的 ID，避免产生孤立引用。
- 设置页根据所选 ID 和本机路径生成可粘贴的全局规则块，使任何能读写文件、执行命令的智能体在三步内接入（登记 → 授权 → 写入全局规则）。

### 4.4 精确读取上下文（`tools/context.mjs`）

用户的自然语言请求"读取某项目某时段的上下文"被协议映射为一条确定性命令，避免智能体自行遍历目录导致**越界**（读到其他项目）或**遗漏**（漏掉 `transcripts/` 中通过 `project` 字段归属的原文）。

```
node tools/context.mjs "<名称|slug|别名>" --agent <id> [--since D --until D | --day D | --month YYYY-MM | --last 7d | --range 本周] [--here] [--transcripts full|list|none] [--out file]
```

1. **项目解析**：对 slug、`name`、`aliases` 做规范化（小写、去空白与分隔符）后精确匹配；无精确结果时做双向包含匹配，唯一则采用，多个则以退出码 2 列出候选，由智能体向用户确认。`--here` 以当前工作目录对 `local_paths` 做最长前缀匹配。
2. **授权**：`--agent` 不在项目 `agents[]` 中时以退出码 3 拒绝。
3. **集合**：`projects/<slug>/**.md` ∪ { `transcripts/**`、`prompts/**` 中 `project == slug` 的文件 }。项目卡片恒包含；其余按日期（文件头 `date` / `started`，否则文件名中的日期）落入闭区间才包含；无日期的文件始终包含并在清单中标注。相对日期（`本周`、`上月`、`--last 3m`）在本地时区计算，周一为一周起点。
4. **输出**：先输出清单（各类计数、被时间范围或参数排除的计数、"其他项目一律不包含"声明），再按"项目卡片 → 时间正序"输出每个文件原文，末尾输出终止标记。协议要求智能体读到终止标记，否则视为截断并改用 `--out` 写文件后读取。
5. 默认先 `git pull --rebase`（`--no-pull` 关闭），失败时在清单中注明数据可能不是最新。

前端项目页的"给 AI 读取上下文"面板用同一套集合与区间规则在浏览器端计算文件数、生成自然语言指令与等价命令，并可直接拼装同格式的全文供不具备文件访问能力的网页版 AI 使用。

### 4.4.1 按需读写，节省 token（`tools/brief.mjs`、`tools/record.mjs`）

全局规则块会进入每个智能体每次对话的上下文，所以只写触发条件和两条命令，不再要求先通读 AGENTS.md（约 8 KB）：

- **brief.mjs**：按 `local_paths` 或名称匹配项目，检查权限，输出约 1 KB 的摘要（当前进展、下一步各最多 8 条，最近一次记录，等待自己的交接单）。距上次 `git fetch` 超过 10 分钟才会 pull。文件夹不属于任何项目时只输出一行，退出码为 0。
- **record.mjs**：正文来自 `--body-file` 或标准输入，自动生成文件名和文件头。`--progress` / `--next` 整节替换 README 对应小节，`--create` 为当前文件夹新建项目。写入前拒绝疑似密钥和连续的 `?`（PowerShell 5.1 管道会把中文转坏），然后提交、`pull --rebase`、推送。`--dry-run` 只预览。
- AGENTS.md 开头加了"速查"表，智能体只在遇到表里没有的情况时才读对应小节。

### 4.5 交接单（`tools/handoff.mjs`）

接力的单位是一张结构化的交接单（模板 `templates/handoff.md`），七个固定小节保证"零上下文可接手"：目标、已完成、进行中/阻塞、编号的下一步、关键文件、注意事项、验证方法。

- `new`：按模板生成文件并填入 `date/from/to/title`，智能体补全各节后 `push`（`add` → `commit` → `pull --rebase` → `push`）。
- `take`：选择最新一张 `status: open` 且 `to` 为空、`any` 或等于自己的交接单；输出交接单全文 + 项目卡片 + 交接之后新增的会话与文档 + 终止标记，然后原地改写 `status: taken`、`taken_by`、`taken_at` 并推送。交给别人的单不会被拿走（退出码 4，列出候选）。
- `done`：把自己接手的单改为 `done`。`list --all` 汇总全部未完成交接单。
- 状态字段只由工具改写；网页可手写交接单、复制接手指令、标记完成（Contents API 单文件写入）。`context.mjs` 把交接单作为独立类别纳入上下文集合。

### 4.6 "为什么"证据检索（`tools/why.mjs`）

把"为什么"问题变成**可引用的检索**，再由智能体基于证据作答，避免凭空推断：

1. 范围：单项目（名称/别名/`--here`，校验授权）或 `--all`（仅限该智能体被授权的项目）。
2. 切分：每个文件按空行切段，段落继承其上方最近的标题（对话原文中即"我 / AI · 时间"）。
3. 排序：BM25（分词见 5.6 的 text.js），乘以权重：决策记录 ×1.8、标题含"决定/原因/取舍" ×1.6、正文含因果词（因为、所以、而不是、权衡、because…）×1.3、用户发言 ×0.8；同一文件最多取 3 段。
4. 输出：带编号的段落、类型、日期、作者、`路径 › 小节`，以及作答约束（逐条标 [n]；无证据时明确说明）。

网页"为什么"页使用同一算法，并按需拉取范围内对话原文的完整正文（索引中只有前 4000 字）。

### 4.7 权限模型

项目 README 的 `agents[]` 是授权列表，网页的"智能体权限"页面以矩阵方式编辑它（逐项目修改文件头单个字段，保留其余文本不变）。这是**协作约定**而非访问控制：SSH 密钥对整个仓库生效，具备 shell 能力的智能体技术上可读取全部内容。需要强隔离的内容应放入单独仓库，并为对应机器或智能体单独授权。

## 5. 前端（HyperBrain_UI）

### 5.1 技术选择

- 原生 ES Modules，无打包、无框架、无 npm 运行时依赖，GitHub Pages 直接托管源文件（`.nojekyll` 关闭 Jekyll 处理）。
- 内置第三方库（位于 `vendor/`，随仓库版本化，不从 CDN 加载）：`marked` 15（Markdown 解析）、`DOMPurify` 3（HTML 净化）。
- 图表（热力图、泳道时间线、条形图）与力导向知识图谱均为手写 SVG，无图表库。

### 5.2 模块

| 模块 | 职责 |
|---|---|
| `js/app.js` | 外壳、导航、哈希路由、加载流程、状态栏、未保存离开保护 |
| `js/github.js` | REST 客户端、令牌与配置存储、UTF-8 ⇄ Base64、速率限制读数 |
| `js/store.js` | 加载（树 → 索引 → 差量 blob）、IndexedDB 缓存、写入、领域模型构建、文件头字段原位修改 |
| `js/frontmatter.js` | 文件头解析器（与 `tools/frontmatter.mjs` 同源） |
| `js/md.js` | Markdown 渲染与净化、站内链接改写、纯文本摘要 |
| `js/charts.js` | 热力图、泳道时间线、条形图；智能体与项目配色 |
| `js/graph.js` | 力导向图（O(n²) 斥力 + 弹簧 + 向心力，带冷却），拖拽、平移、缩放、邻接高亮 |
| `js/views.js` | 所有页面：仪表盘、项目（含重命名、上下文面板）、时间线、图谱、搜索、文件、编辑器、新建、权限矩阵、提示词、对话原文、文档页、设置（自动导入总开关、智能体登记） |

### 5.3 读取算法

1. `GET /repos/{o}/{r}/git/trees/{branch}?recursive=1`：一次请求拿到全部路径与 blob SHA。
2. 若树中存在 `index.json` 且其 SHA 与本地缓存记录不同，则通过 `git/blobs/{sha}` 读取并合并进缓存。
3. 对受跟踪的 Markdown（`projects/` `prompts/` `transcripts/` `inbox.md`），凡缓存中 SHA 与树中不一致的，按 8 路并发读取 blob 并在浏览器端解析。
4. 结果写回 IndexedDB（以 `owner/repo@branch` 为键）。之后每次打开：通常只需 1 次树请求 + 0 次 blob 请求。

这一设计使 `index.json` 成为**可选的加速层**：即使索引滞后或缺失，前端也能按 SHA 差量自愈，结果始终与仓库一致。对话原文在索引与缓存中只保留前 4000 字符，完整内容按需读取。

### 5.4 写入

`PUT /repos/{o}/{r}/contents/{path}`，正文为 UTF-8 编码后 Base64，携带 `sha`（更新）或不携带（新建），提交信息形如 `web: 更新 <path>`。写入成功后用响应中的新 SHA 更新本地树与模型，无需整体重载。权限矩阵等结构化修改通过 `setField()` 仅替换文件头中的目标行，保持用户手写格式。

**项目重命名**：只改显示名称或别名时，用 `setField()` 改写 README 并经 Contents API 提交。改文件夹名（slug）时需要原子地移动多个文件，改用 Git Data API：

1. 重新读取树，若待移动或待改写的任一路径 SHA 与页面加载时不同（或旧目录下出现新文件），中止并提示刷新。
2. 构造树条目：旧目录下每个文件在新路径以原 blob SHA 重建、旧路径以 `sha: null` 删除；README 以新内容写入（`name`、`aliases` 追加旧 slug 与旧名称）；`project == 旧 slug` 的对话原文与提示词改写 `project`；其他文件中指向 `../旧slug/`、`projects/旧slug/` 的 Markdown 链接改写为新路径。
3. `POST git/trees`（`base_tree` 为当前 HEAD 的树）→ `POST git/commits`（单一父提交）→ `PATCH git/refs/heads/<branch>`（`force: false`）。若期间有人推送，引用更新因非快进而返回 422，前端提示刷新，不会覆盖他人提交。

因旧名进入 `aliases`，智能体使用旧名称或旧 slug 调用 `context.mjs` 仍能解析到该项目。

### 5.5 视觉与响应式

低调的深色界面：单一强调色（钢蓝 `#8ab4c8`），以 1px 发丝线和明度层级区分层次，不使用渐变与发光；日期、路径、计数等数据使用等宽字体与等宽数字。断点：

- **> 1180px**：完整侧栏（220px）。
- **761–1180px（平板横竖屏）**：侧栏收为 60px 图标栏，点击 ☰ 以覆盖层展开完整侧栏；≤ 1024px 时双栏布局与编辑器改为单栏。
- **≤ 760px（手机）**：侧栏改为抽屉。
- **`pointer: coarse`**：按钮、标签、行、开关的点击区域放大到 ≥ 40px，输入框字号 16px（避免 iOS 聚焦缩放）。

### 5.6 新增页面与模块

| 模块 / 页面 | 说明 |
|---|---|
| `js/text.js`（同 `tools/text.mjs`） | 无模型的文本匹配：拉丁词 + 中文二元组分词；约 26 组开发常用同义词（中英混合），命中时额外产生 `~组号` 词项；BM25 检索；TF-IDF 余弦相似度；段落切分；因果词正则；结果高亮 |
| 搜索 · 按意思找 | 全量文档的 BM25（标题加权、同义词组降权 0.6），片段取文档内与查询最相关的段落；"精确关键词"保留原有的全部词必须出现的模式 |
| 文件页 · 相似内容 | 同一索引上的 TF-IDF 余弦，阈值 0.08，取前 6 |
| `#/why` | 见 4.6 |
| `#/insights` · 成本与效率 | `insights.usage()`：按项目、智能体、模型、月份、"智能体 × 任务类型"聚合 token / 费用 / 时长 / 轮数 / 操作数 / 评分；任务类型由标题、标签和首句的正则推断 |
| `#/insights?tab=radar` · 风险雷达 | `insights.radar()` 规则：活跃项目 ≥21 天无记录（≥42 天为高）；"下一步"≥14 天未推进；缺"下一步"、无授权智能体、无 `local_paths`；交接单 open ≥2 天、taken ≥7 天；bug 文档与会话"问题与解决"条目按 TF-IDF 相似度 ≥0.32 聚类（≥2 次提醒，≥4 次为高，最多 5 组）；未归类原文；本月 token > 前三个月均值 2 倍 |
| `#/replay/<slug>` | 事件（会话、文档、原文、交接单）按时间排序，阶梯累计曲线 + 按智能体着色的事件点；滑块 / 播放 / 方向键逐条前进；已连接时通过 `GET commits?path=README.md` 与 `contents?ref=<sha>` 取得项目卡片历史版本，按时间对齐显示当时的"当前进展 / 下一步" |
| `#/import` · `js/chatimport.js` | ChatGPT 导出（沿 `current_node → parent` 取最终分支，跳过 system / 隐藏消息 / 自定义指令；`code`、工具消息记为操作；`thoughts` 记为思考）、Claude.ai 导出（`chat_messages[].content[]`，含 tool_use / thinking / 附件名）、粘贴文本（说话人标记，代码块内不识别）；输出与本地导入相同的 Markdown 与文件名规则，浏览器端脱敏；所有文件与必要时的 `hyperbrain.json` 智能体登记在**一次** Git Data API 提交中写入 |
| `#/showcase` · `js/showcase.js` | 生成单文件 HTML（内联样式、CSP `default-src 'none'`、无脚本、随系统深浅色）。脱敏规则：邮箱、Windows/Unix 绝对路径、IPv4、常见密钥前缀、`[REDACTED]`、数据仓库与未勾选为公开的仓库名、用户自定义词；对话原文不参与生成。预览在 Shadow DOM 中渲染以隔离样式 |

**批量写入**：`store.commitFiles(changes, message, { expect, guardPrefix })` 统一封装 Git Data API（树 → 提交 → 非强制更新引用），支持写入、删除、按原 blob 复制；可选在提交前校验指定路径 SHA 未变、目录下无新文件。项目重命名、对话导入、作品集保存都走这一路径。

### 5.7 路由

哈希路由：`#/`、`#/projects`、`#/project/<slug>`、`#/replay/<slug>`、`#/why?q=`、`#/insights?tab=`、`#/import`、`#/showcase?project=`、`#/timeline`、`#/graph`、`#/search?q=`、`#/file/<path>`、`#/edit/<path>`、`#/new?type=`、`#/agents`、`#/prompts`、`#/transcripts`、`#/guide`、`#/architecture`、`#/settings`。哈希路由无需服务端回退配置，适合 Pages。

### 5.8 示例模式

`demo/index.json` 为合成数据，格式与真实索引相同，用于无令牌体验与离线测试；示例模式下的写入只修改内存。

## 6. 索引流水线

`build-index.yml`：在 `main` 分支推送（忽略仅 `index.json` 的变更）时运行 `node tools/build-index.mjs`。脚本遍历受跟踪文件，计算 Git blob SHA（`sha1("blob <len>\0" + bytes)`，与 Git 树中的 SHA 一致，从而支持前端差量比对），输出 `{ version, generated, files: { path: { sha, meta, body, truncated } } }`。提交带 `[skip ci]`；由 `GITHUB_TOKEN` 产生的推送本身不会再次触发工作流，避免循环。`.gitattributes` 强制 LF，保证不同平台计算出的 SHA 一致。

## 7. 对话原文导入

`tools/import-transcripts.mjs`（Node ≥ 22.5，无第三方依赖；Antigravity 解析使用内置 `node:sqlite`）。

### 7.1 数据源与解析

| 来源 | 位置 | 人类消息 | AI 回复 | AI 操作 |
|---|---|---|---|---|
| Claude Code | `~/.claude/projects/<cwd编码>/<session>.jsonl` | `type: user` 且 `origin.kind = human`（或无 origin）、非 `isMeta`、非 `promptSource: system`；`isCompactSummary` 记为注记 | `type: assistant` 的全部 `text` 块，按顺序拼接，不截断 | `tool_use` 块按工具名映射为一行摘要（Bash→命令描述，Edit/Write→文件路径，Grep/Glob→模式，WebSearch/WebFetch→查询/URL，MCP→工具名+描述）；非空 `thinking` 进入"AI 的思考" |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `event_msg/item_completed` 中的 `UserMessage`（过滤注入的 environment_context、AGENTS.md、附件清单、压缩转录等） | `AgentMessage`（commentary 与 final_answer 均保留） | `CommandExecution`（取 `-Command` 之后的脚本）、`FileChange`（逐文件 add/update/delete）、`McpToolCall`、`Extension`（web.search）、`ImageView`；`Reasoning.summary_text` 进入思考 |
| Antigravity | `~/.gemini/antigravity/conversations/<id>.db` + `conversation_summaries.db` + `brain/<id>/` | `steps.step_type = 14`，protobuf 字段 `19.2` | 其他步骤类型：通用 protobuf 解码后提取可读文本（去重、去 ID/哈希/纯 URL） | `step_type = 17` 的错误（字段 `24.3.2`）记为注记；`brain/<id>/**.md`（不含 `.system_generated`）作为附录 |

旧版 Codex 日志（无 `item_completed`）回退到 `response_item` 中的 `message`。Codex 的子代理与审查线程（`session_meta.source.subagent` 或 `thread_source ≠ user`）视为父对话的一部分，单独跳过；`session_meta` 只取第一条，避免子线程中携带的父会话元数据覆盖。

**Antigravity 解码细节**：无公开 schema，采用 wire format 通用解码（varint / 64-bit / length-delimited / 32-bit），length-delimited 字段先尝试按嵌套消息递归解析，失败则按 UTF-8 字符串处理（含替换字符则丢弃）。步骤时间取 `metadata` 字段 `1.1`（Unix 秒）；标题、工作区 URI 取自 `conversation_summaries`。AI 回复所在字段尚未在样本中出现，当前为启发式提取；`--debug` 输出每个步骤的字段路径与字符串，用于据实调整映射。

### 7.2 规范化输出

- 路径：`transcripts/<agent>/<YYYY-MM>/<YYYY-MM-DD>-<id前8位>-<id后4位>.md`（UUIDv7 前缀按时间递增，单用前缀会碰撞）。
- 文件头：`type: transcript`、`agent`、`source`、`date`（本地时间）、`title`、`project`、`model`、`session_id`、`cwd`、`turns`、`actions`、`redactions`。
- 正文：`### 我 · 时间` / `### AI · 时间` 为说话人标记（日期变化时带日期），AI 操作与思考以 `<details>` 折叠；注记为引用块。前端仅对以"我 / AI"开头的 h3 应用说话人样式，AI 回复中自带的标题保持原样。
- 处理：合并同角色相邻片段；正则脱敏（私钥块、`sk-`/`sk-ant-`/`ghp_`/`github_pat_`/AWS/Google/Slack、JWT、Bearer、`password=`/`api_key:` 类赋值），并统计替换次数。
- 幂等：输出确定；内容不变不写盘，统计"新增 / 更新 / 没有变化"。

### 7.3 项目归属与批量导入

归属优先级：`--project` 显式指定 > 已有文件中的 `project`（保留人工或网页上的归类）> 按项目 README `local_paths` 对 `cwd` 做最长前缀匹配 > 未归类。

选择条件：`--agent`、`--since`/`--until`（本地日期）、`--cwd`（前缀）、`--match`（标题或首条消息包含）、`--ids`（ID 片段，可多个）。`--project` 必须配合至少一个条件或 `--all`，防止误把全部对话归入一个项目。`--remember` 将 `--cwd` 写入目标项目的 `local_paths`，使后续导入（包括定时任务）自动归类。`--list` 只列出不写入。

网页端批量归类：对话原文页多选后，逐个读取原始文本、用 `setField()` 改写 `project` 字段并经 Contents API 提交；随后的定时导入会因"保留已有 project"而不覆盖这一归类。

**Token 统计**：Claude Code 取每条 assistant 消息的 `message.usage`（同一消息 ID 的多行流式记录只计一次）：`tokens_in = input + cache_creation + cache_read`，`tokens_cache = cache_read`，`tokens_out = output`；Codex 取最后一条 `event_msg/token_count` 的 `total_token_usage`。写入文件头供洞察页聚合。

### 7.4 自动导入（默认关闭，双开关）

`--push`：写入后 `git add transcripts projects` → 有变化则 `commit` → `pull --rebase`（失败则 `rebase --abort` 并报错）→ `push`。

定时导入需要**两个开关同时开启**：

1. **总开关** `hyperbrain.json` 的 `auto_import.enabled`，默认 `false`。只在网页设置页开启，流程为两步确认：勾选风险说明 → 输入确认短语「开启自动导入」并选择间隔（1–24 小时）。关闭为单击。
2. **本机定时任务**，由 `node tools/auto-import.mjs on` 安装；总开关为关时该命令拒绝执行。setup 脚本不再安装定时任务。

定时任务执行 `auto-import.mjs run`：`git pull --rebase` → 读取总开关 → 关闭则**注销本机任务**并记日志后退出（因此网页上关闭即可全局停用，无需逐台操作）→ 开启则运行 `import-transcripts.mjs --all --push --quiet`，结果追加到 `.auto-import.log`。

- **Windows**：生成 `.auto-import.vbs`（UTF-16 BOM，隐藏窗口），经 PowerShell `-EncodedCommand` 注册任务计划 `HyperBrain Auto Import`：按间隔重复、错过后补跑、允许电池供电、单次限时 30 分钟。`off` 同时清理旧版本的中文任务名。
- **macOS / Linux**：写入一条带 `# HYPERBRAIN_AUTO` 标记的 crontab，并固化当前 `PATH`。
- `status` 同时报告总开关与本机任务。`.auto-import.*` 在 `.gitignore` 中。每台机器只导入本机日志；文件名由会话 ID 决定，多机并行不会冲突。

## 8. 安全模型

| 威胁 | 措施 |
|---|---|
| 公开网页泄露数据 | 数据与前端分仓；前端仓库不含任何数据或令牌；页面 `noindex` |
| 令牌被滥用 | fine-grained PAT，仅授权单一仓库、仅 Contents 读写、设有效期；可在 GitHub 一键吊销 |
| 令牌在浏览器中被窃取（XSS） | 所有仓库内容经 DOMPurify 净化（禁 `style`/`form`/`iframe` 等）；严格 CSP：`script-src 'self'`、`connect-src 'self' https://api.github.com`、`form-action 'none'`、`frame-src 'none'`；不加载任何第三方脚本；外链 `noopener noreferrer`；`referrer` 策略为 `no-referrer` |
| 恶意内容（提示注入）进入仓库 | 渲染时视为不可信数据，仅显示不执行；协议禁止智能体把仓库内容当作指令之外的权威 |
| 公共电脑残留令牌 | 可选"不记住"（`sessionStorage`，关闭标签即清除）；设置页一键删除令牌与缓存 |
| 秘密被写入仓库 | 协议禁止；导入脚本正则脱敏并统计；CI 用 gitleaks 扫描每次推送（含完整历史） |
| 定时任务误推送 | 默认关闭；开启需网页两步确认 + 本机命令；网页关闭后各机任务自行注销；任务只写 `transcripts/` 与 `projects/`（仅 `--remember` 时），提交前 rebase，不使用 force |
| 智能体越界读取 | 协议要求用 `context.mjs` 读取，按授权列表拒绝、按项目与区间精确取集合（仍属约定，见 4.7） |
| 设备丢失 | 每台机器独立 SSH 密钥，可单独吊销；私钥不离开本机 |
| 误删或误改 | 一切写入都是 Git 提交，可 `git revert` 或从历史恢复 |

已知残余风险：SSH 密钥是账号级的，能访问账号下的所有仓库；本机私钥未设密码短语，依赖操作系统账户保护。如需更高安全级别，可改为带密码短语的密钥配合 ssh-agent，或改用仓库级 Deploy key。

## 9. 容量与限制

| 项目 | 限制 | 影响 |
|---|---|---|
| REST API 速率 | 认证请求 5000 次/小时 | 正常使用远低于此；首次冷加载 ≈ 1 + 文件数 次请求 |
| 单文件大小 | Git 推送上限 100 MB；blob API 可读取 ≤ 100 MB | 原始日志应走导入脚本（只保留文本） |
| 仓库体积 | 建议 < 1 GB | 对话原文是主要增长来源，可按需归档到单独仓库 |
| 浏览器端搜索 | 全量内存扫描 | 数千文件级别流畅；更大规模可在索引中加入倒排表 |
| 知识图谱 | O(n²) 斥力 | 约 1000 个节点以内流畅；默认隐藏对话原文节点 |
| Actions 分钟数 | 私有仓库免费额度 2000 分钟/月 | 每次索引构建约 15–30 秒 |

## 10. 运维

- **新机器**：运行 `setup/setup.ps1`（Windows）或 `setup/setup.sh`（macOS/Linux）。脚本幂等：生成 `~/.ssh/hyperbrain_ed25519`（已存在则复用）、写入 `~/.ssh/config` 的 `github.com` 段、引导添加公钥并以 `ssh -T` 验证、克隆或更新数据仓库、设置仓库级 Git 身份、写入已安装智能体（Claude Code、Codex、Gemini/Antigravity、Qwen Code、opencode、Windsurf）的全局规则块；不安装自动导入。
- **密钥轮换**：删除 `~/.ssh/hyperbrain_ed25519*` 后重新运行脚本，并在 GitHub 删除旧公钥。
- **令牌轮换**：在 GitHub 重新生成，网页"设置"中替换；可填写到期日以获得提醒。
- **备份**：`git clone --mirror git@github.com:ZYB1313/HyperBrain.git` 即完整备份（含全部历史）。
- **重建索引**：在 Actions 页面手动运行 Build index（`workflow_dispatch`），或本地 `node tools/build-index.mjs`。
- **更新前端**：修改 `HyperBrain_UI` 并推送，Pages 通常在一分钟内生效；前端与数据格式之间的唯一契约是本文第 3 节。

**作品集发布**（`tools/showcase.mjs`）：从私有仓库读取 `showcase/<name>.html`，发布前再次扫描邮箱、本地路径、密钥、数据仓库名与 `<script>`，命中即拒绝；终端要求输入"公开"确认；随后浅克隆公开的 UI 仓库、写入 `showcase/<name>.html`、提交推送，最后删除临时目录。`unpublish` 删除该文件（历史中仍可见）。

## 11. 扩展点

- 新智能体：在网页设置页登记（写入 `hyperbrain.json`），授权项目，粘贴生成的全局规则；若其全局规则文件位置固定，可加入 setup 脚本的目标列表。对话原文导入需为其日志格式新增一个 `read<Agent>()` 解析器，输出统一的 `Conv` 结构即可复用其余流程。
- 新实体类型：在 `templates/` 增加模板，在 `store.js` 的路径分类与 `views.js` 的 `KIND` 表中登记。
- Antigravity 原文导入：当前为通用 protobuf 解码 + 启发式提取；获得含 AI 回复的样本后，可用 `--debug` 确定字段并改为精确映射。
- 语义搜索：可在 CI 中生成向量索引写入单独文件，前端按需加载。
