<p align="center">
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" width="121" height="20"></a>
</p>

<p align="right">
  <b>简体中文</b> | <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/assets/readme-hero-zh.svg" alt="Claudian Plus — 本地优先的多 Agent Obsidian 工作台。七家编码 Agent 共用工作台，原生 DOM 生成式界面，三档沙箱权限，零遥测，以及保存在 ~/.claudian-plus/MEMORY.md、上限 200 行 / 6,000 字符的全局记忆文件。" width="100%">
</p>

<p align="center">
  <a href="https://github.com/wuyifan-code/Claudian-plus/releases"><img src="https://img.shields.io/github/v/release/wuyifan-code/Claudian-plus?display_name=tag&sort=semver&style=flat-square&color=262626" alt="最新版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT%20%7C%20AGPL--3.0-262626?style=flat-square" alt="开源协议"></a>
  <a href="https://obsidian.md/"><img src="https://img.shields.io/badge/obsidian-1.11.4%2B%20desktop-262626?style=flat-square" alt="需要 Obsidian 1.11.4 或更高版本，仅支持桌面端"></a>
  <a href="https://github.com/wuyifan-code/Claudian-plus/actions"><img src="https://img.shields.io/github/actions/workflow/status/wuyifan-code/Claudian-plus/ci.yml?branch=main&label=checks&style=flat-square&color=262626" alt="CI 状态"></a>
  <img src="https://img.shields.io/badge/telemetry-none-262626?style=flat-square" alt="无遥测">
</p>

**Claudian Plus** 把七家本地编码 Agent 装进 Obsidian 桌面端侧边栏——默认使用 **Codex**，同时支持 **Claude Code**、**Antigravity (Gemini)**、**DeepSeek Harness**、**Kimi**、**OpenCode** 与 **Pi**，共用同一套会话模型、原生交互界面渲染器与本地优先的安全边界。

> **最新版本（`3.2.9`）**：消除 `3.2.8` Obsidian 社区目录自动审核阻断项与相关代码告警（并补齐官方 `recommendedWithLocalesEn` 同等级全库门禁与发版闸门），新增笔记内嵌交互控件跨重启本地状态恢复、笔记引文逐字核验与行号跳转以及 `@Pick` 清单筛选能力，修复 Linux CI 测试失败（`jest-environment-jsdom` 依赖、POSIX 下 `.cmd` 路径解析及 `syncVault` 临时目录隔离）并升级 `@hono/node-server`（`>=2.1.6`）；继承 `3.2.8` 全部七家 CLI 状态卡、分段容量控制、10 语设置重构与零循环 AST 架构门禁。[更新日志](CHANGELOG_ZH.md) · [全部版本](https://github.com/wuyifan-code/Claudian-plus/releases)

---

## 3 分钟快速上手

1. **安装插件**（需要 Obsidian **1.11.4+**，仅支持桌面端）：
   - 从[最新版本](https://github.com/wuyifan-code/Claudian-plus/releases/latest)下载 `main.js`、`manifest.json` 与 `styles.css`。
   - 将三个文件放入 `<你的笔记库>/.obsidian/plugins/claudian-plus/`。
   - 在 Obsidian 中打开 **设置 → 第三方插件**，刷新列表并启用 **Claudian Plus**。
2. **检测或指定一个 CLI 引擎**：
   - 打开 **设置 → Claudian Plus**，切换至任意 Provider 标签页（**Codex** 与 **Claude Code** 默认启用，其余五家按需开启）。
   - 每张安装状态卡片会自动探测本机环境（检测中 / 已找到 / 未找到），展示版本号与来源（自动 / 自定义）；可直接输入命令名（如 `codex`、`claude`）或绝对路径，并一键点击 **自动检测**。
3. **选择沙箱档位并发出第一句**：
   - 打开侧边栏工作台，在输入工具栏确认 **沙箱权限**（只读 / 工作区 / 完全权限），用 `@note` 或 `@folder` 引用笔记即可开始对话。

<details>
<summary>从源码构建（Node.js 24）</summary>

需要 **Node.js 24**（`>=24 <25`）以及至少一个受支持的 Agent CLI：[Codex](https://github.com/openai/codex)、[Claude Code](https://claude.ai/claude-code)、[Antigravity](https://github.com/google/antigravity)、[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)、[Kimi](https://github.com/MoonshotAI/kimi-cli)、[OpenCode](https://opencode.ai/) 或 [Pi](https://github.com/badlogic/pi-mono)。

```bash
git clone https://github.com/wuyifan-code/Claudian-plus.git && cd Claudian-plus
npm ci && npm run typecheck && npm run build
```

在 `.env.local` 中配置 `OBSIDIAN_VAULT`（或将仓库放在 `<笔记库>/.dev/claudian-enhanced`），`npm run build` 会自动将 `main.js`、`styles.css` 与 `manifest.json` 同步到 `.obsidian/plugins/claudian-plus/`。

</details>

---

## 01 / 架构与多引擎工作台

<p align="center">
  <img src="docs/assets/architecture-diagram-zh.svg" alt="三层单向依赖与 AST 架构门禁：笔记库与界面层将上下文与原生生成式组件输入给 Provider 中立内核（全局 MEMORY.md、会话与反馈总线、工具与三档沙箱内核），再分发给 Codex、Claude Code、Antigravity、DeepSeek Harness、Kimi、OpenCode 与 Pi。" width="100%">
</p>

| 你的关注点 | 常见 AI 插件 | Claudian Plus |
| :--- | :--- | :--- |
| **引擎绑定** | 绑定单一厂商或 API 代理 | 7 家本地 CLI / SDK / ACP / RPC 引擎共用一套会话模型 |
| **权限与沙箱** | 只有简单的自动放行开关 | 三档沙箱（只读 / 工作区 / 完全权限）在各 Provider 上真实生效 |
| **失败可见性** | 转瞬即逝的提示条 | 失败条目挂在回合下方 + 头部活动抽屉 + 一键重试 + 脱敏诊断 |
| **交互输出** | 纯文本或高开销 iframe | 54 个 Obsidian 原生 DOM 组件，聊天与 Markdown 笔记共用 |
| **数据主权** | 会话被索引到云端 | 配置、会话与 `MEMORY.md` 全部留在本地文件里 |

### 支持的 7 家 Provider

各家能力通过 `ProviderCapabilities` 显式声明并在界面中如实表达——核心层与界面层从不隐式假设所有引擎能力对等。

| Provider | 默认状态 | 传输协议 | 关键能力 |
| :--- | :--- | :--- | :--- |
| **Codex CLI** | 默认启用 | `codex app-server` | 默认模型 `gpt-5.6-sol`，支持 Windows 原生/WSL 切换、计划模式、分支、回合插话、共享 Skills、图片 |
| **Claude Code** | 默认启用 | Claude Agent SDK | 思维链折叠、计划模式、回退、分支、原生斜杠命令、MCP 工具、图片 |
| **Antigravity (Gemini)** | 手动开启 | `agy` CLI / ACP | 自动发现模型目录（`agy models` / `agy acp`）、按模型控制推理深度 |
| **DeepSeek Harness** | 手动开启 | HTTP Remote + WebSocket mux | 支持 npm CLI（需 PATH 上有 Node.js）与 Desktop Electron 运行时、原生目录、按模型推理强度、原生历史（[详细说明](src/providers/dsh/README.md)） |
| **Kimi** | 手动开启 | ACP | 模型与命令自动发现、按工具审批、MCP 工具、图片附件 |
| **OpenCode** | 手动开启 | ACP（隔离 sidecar） | 计划模式、命令发现、共享 Skills、图片附件 |
| **Pi** | 手动开启 | RPC（内嵌 TypeBox） | 除 Node 内置模块外零外部依赖、分支、回合插话、共享 Skills、图片 |

---

## 02 / 原生生成式界面（`claudian-ui`）

Agent 可以用 ` ```claudian-ui `（或 `openui`）围栏输出交互界面，直接渲染为 **Obsidian 原生 DOM**——不用 `iframe`、不用 `innerHTML`，颜色仅允许主题 token 或十六进制色值，并在七家 Provider 上逐字节重放保真。

- **7 大类 54 个组件**：布局（`Col`、`Row`、`Box`、`Grid`、`Card`、`Divider`、`Spacer`）、文本与公式（`Title`、`Text`、`Caption`、`Badge`、`Code`、`Quote`、`List`、`ListItem`、`Link`、`Icon`、`Markdown`、`Math`、`Progress`）、数据展示（`Table`、`Chart`、`Sparkline`、`Diagram`）、交互输入（`Button`、`Input`、`Slider`、`Select`、`Checkbox`、`SegmentedControl`、`ChoiceCards`、`RadioGroup`、`Switch`、`TextArea`、`NumberStepper`、`DatePicker`、`IconButton`、`Pressable`、`Form`）、结构组织（`Tabs`、`Accordion`、`Steps`、`Timeline`、`Callout`、`Stat`、`Reveal`）、学习卡片（`Flashcard`、`Quiz`、`Checklist`）以及 Obsidian 原生组件（`NoteLink`、`NoteCard`、`Mermaid`、`Image`、`Tag`）。
- **本地求值与动作**：内置 **25 个纯 `@函数`**（外加 `@Each`）与 **8 个动作**（`@Set`、`@Reset`、`@Toggle`、`@ToAssistant`、`@OpenUrl`、`@Copy`、`@OpenNote`、`@InsertToNote`）。`Quote(text, cite)` 在引用库内笔记时自动逐字核验并点击跳转至原文行号；`@Pick` 可配合 `Checklist` 提取勾选项用于复制、插入笔记或继续对话。`Form` 一次提交所有绑定字段；`Quiz` 与 `Checklist` 完全在本地判分、记进度，不消耗模型回合。
- **状态跨重载持久化**：滑块位置、下拉选择与勾选状态随会话保存，扛过重启与历史回放（单块上限 **16 KiB**，单会话上限 **64 KiB**）。
- **可嵌入 Markdown 笔记**：在聊天界面点击 **插入到笔记**（或在笔记内直接编写不超过 **200,000** 字符的 `claudian-ui` / `openui` 围栏）。在同一设备重启 Obsidian 后，只要笔记路径、围栏位置和程序内容仍然匹配，内嵌块就会恢复已保存的控件值。Obsidian 在库的本地存储中保留最近修改的 64 个交互块，每块上限 16 KiB。挂载前通过内嵌的 [Pretext](NOTICE) 排版预测预留高度，避免跳动。`@InsertToNote` 默认关闭，开启后每次写入仍需预览确认。

---

## 03 / 可靠性、多窗口与长会话体验

- **窗口与对话彻底解耦**：打开第二个任务窗口后，头部出现 **窗口 chip 与弹层**——可一键切换、逐个关闭、右键关闭其他/重命名；关闭窗口后对话仍保留，支持一键重开；到达窗口上限时弹出「先关一个再建」选择器，不再静默丢弃请求。
- **零静默失败与活动抽屉**：出错后条目直接固定在产生该错误的回合下方直到下一轮开始，同时汇入头部铃铛 **活动记录**（`打开活动记录`），自带 5 秒去重合并（`×N`）、下一步按钮（**重试** / **打开设置**）以及脱敏的 **复制诊断**（自动擦除绝对路径、`sk-` 密钥、Bearer 头与具名密码）。
- **面向千轮长会话的细节优化**：
  - 虚拟化提问导航轨：按消息 id 建键，流式期间位置不漂移（悬停山峰放大 `2.6×` / `1.7×` / `1.25×`）。
  - 连续思考与工具调用自动折叠为单行 `Execution details`。
  - 已闭合块 DOM 缓存 + `streamingPlainTextFastPath`，纯散文流式输出时直接追加文本节点，不再每帧重解析整段 Markdown。
  - 输入区配备分段式 **上下文容量** 胶囊栏 + 悬停容量分布卡、插件自管消息字号（跟随主题或 `13–20 px`），以及左右独立的正文边距滑块（`0–80 px`）。

---

## 04 / 全局记忆、笔记库上下文与 Canvas

- **纯文本全局记忆（`~/.claudian-plus/MEMORY.md`）**：直接保存在用户主目录的纯 Markdown 文件（修改前自动备份 `.bak`），默认上限 **200 行**（可在 **设置 → 记忆** 中调至 `50–400` 行）与 **6,000 字符**。
- **零额外模型调用的搭便车写入**：模型在正常回答末尾通过 `claudian-memory` 围栏输出结构化指令（`add` / `replace` / `remove`），由本地代码应用并附带即时 **撤销**；你随时可以在 **设置 → 记忆** 中查看、直接编辑或清空。
- **笔记库与 Canvas 深度集成**：
  - 支持 `@note` / `@folder` 引用、文件拖拽进入上下文托盘，以及当前活动笔记的环境感知（默认上限 `32,000` 字符，可按笔记切换模式）。
  - 内置当前笔记总结、标签推荐、主题 MOC 生成与选区就地改写（`Inline edit with AI`）。
  - 右键 Obsidian Canvas 节点可分析选中节点、展开大纲、推荐关联/邻近笔记，并支持一键撤销最近一次 Canvas 写入。

---

## 05 / 隐私、存储结构与内置命令

### 本地存储布局

```text
<你的笔记库>/
├── .claudian-plus/
│   ├── claudian-plus-settings.json    # 共享设置与各 Provider 配置
│   ├── sessions/*.meta.json           # 会话元数据与生成式组件持久化状态
│   └── archived-legacy/               # 从旧版 .claudian / .claude 复制迁移后的只读归档
└── .obsidian/plugins/claudian-plus/   # main.js、manifest.json、styles.css、data.json

~/.claudian-plus/
├── MEMORY.md                          # 跨笔记库全局记忆（默认上限 200 行 / 6,000 字符）
└── MEMORY.md.bak                      # 每次改写前的自动备份
```

- **零遥测**：`src/` 下没有任何埋点或上报代码；离开本机的数据仅经由你主动配置的 Agent CLI 发出。
- **外部域名与链接说明**：插件自身不会在后台向第三方站点发起 HTTP 请求；设置页中的说明与项目链接（`github.com`、`mp.weixin.qq.com`）仅在你主动点击时在浏览器中打开。
- **无损迁移与合并写盘**：旧版 `.claudian/` 与 `.claude/` 数据采用复制迁移并归档到 `.claudian-plus/archived-legacy/`；Provider 配置写入采用合并更新，不会覆盖你原有的工具配置。

### Obsidian 内置命令

全部 13 条命令默认均不绑定快捷键，避免与你现有的 Obsidian 快捷键冲突：

| 命令 | 作用 |
| :--- | :--- |
| `Open chat view` | 打开或聚焦 Claudian Plus 侧边栏工作台 |
| `Open activity log` | 打开面板内的反馈与诊断记录抽屉 |
| `New tab` | 新建一个任务窗口 |
| `New session (in current tab)` | 在当前任务窗口中开始一段新对话 |
| `Close current tab` | 关闭当前任务窗口（对话数据保留） |
| `Quick agent input` | 取当前编辑器选区快速发起指令 |
| `Inline edit with AI` | 在编辑器内就地改写选中文本 |
| `Summarize current note` | 为当前活动笔记生成结构化摘要 |
| `Suggest tags for current note` | 根据当前笔记内容推荐标签 |
| `Create MOC for topic` | 为指定主题生成内容地图（MOC）笔记 |
| `Undo last canvas write` | 撤销最近一次获批的 Canvas 写入 |
| `Check provider CLI health` | 检查已启用 Provider CLI 的可用性与诊断状态 |
| `Copy startup diagnostics` | 复制启动阶段耗时统计，便于排查性能或提 Issue |

---

## 06 / 开发、上游致谢与社区

```bash
npm run dev                  # 构建 CSS + 启动 esbuild 监听
npm run typecheck            # TypeScript 严格类型检查
npm run lint                 # ESLint 检查（Obsidian + TypeScript 规则）
npm run test                 # 450 个 Jest 测试套件 + 架构/发版/合规门禁
npm run test:architecture    # TypeScript AST 导入图与零循环依赖守卫
npm run check:performance    # 产物体积上限与冷启动求值耗时检测
```

### 上游项目与社区贡献者

Claudian Plus 基于以下两个开源项目继续演化：

| 上游项目 | 作者 | 协议 | 贡献 |
| :--- | :--- | :--- | :--- |
| **[Claudian](https://github.com/YishenTu/claudian)** | [Yishen Tu](https://github.com/YishenTu) | MIT | Obsidian Agent 工作台、Provider 抽象、会话系统基础 |
| **[Codian](https://github.com/BCS1037/codian)** | [BCS1037 / BCS](https://github.com/BCS1037) | AGPL-3.0 | Live Composer、文件浏览器动作、Skills 管理、Provider 设置 |

*原创及继承自 Claudian 的代码遵循 **MIT**；继承自 Codian 的代码保留 **AGPL-3.0** 义务。完整文件归属见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。*

| 贡献者 | 提交位置 | 贡献 |
| :--- | :--- | :--- |
| **[Mofusigil](https://github.com/Mofusigil)** | [PR #5](https://github.com/wuyifan-code/Claudian-plus/pull/5) | 定位 Codex fork 在分页线程上因 `thread/rollback` 失败的根因，并对照 `thread_processor.rs` 验证包含式 `lastTurnId` 边界（落地于 `3.1.0` `5ac19e8e`） |
| **[miemiecaigou](https://github.com/miemiecaigou)** | [#9](https://github.com/wuyifan-code/Claudian-plus/issues/9)–[#13](https://github.com/wuyifan-code/Claudian-plus/issues/13) | 定位光标颜色特异性冲突、历史排版错乱的重复标签与分块成因、冷启动控制台闪窗及 Antigravity 上下文窗口归一化路径 |

> **在递归中遇见更深的自己** (Discovering a deeper self within recursion)

- **问题反馈与建议：** [GitHub Issues](https://github.com/wuyifan-code/Claudian-plus/issues)
- **微信公众号：** 「递归识海」 · [关注递归识海](https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA)
