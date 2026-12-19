# 更新日志

Claudian Plus 的发布历史，自 3.0.2 起。[Releases 页面](https://github.com/wuyifan-code/Claudian-plus/releases)为每个 tag 提供 commit 级条目；本文件保留 commit 标题装不下的细节。

[English](CHANGELOG.md) | 简体中文

3.0.2 之前的历史保留在 git tag 与 Releases 页面。

## [3.2.10] - 2026-12-19

### 新增

- **库内三文件 Agent 宪法（`Agent/SOUL.md`、`RULES.md`、`MEMORY.md`）**：新增 `ConstitutionStore`、`buildConstitutionBlock`、`correctionDetector` 与 `open-agent-constitution` 命令，覆盖全部 7 家 Provider 的投递适配（`system-prompt` / `first-turn` / `persona-config`）。
- **右侧响应式双栏布局与会话分区**：外观设置新增 `dualColumnEnabled` 实时开关（容器宽度 `>= 820px` 时会话栏停靠右侧），会话列表支持置顶、自定义分组 `group` 与本地日历时间桶折叠分区，持久化且不刷新 `updatedAt`（10 语同步）。
- **输入工具栏渐进披露与阶梯信号格思考强度**：低频控件收纳进 `SessionConfigPopover`（`+` 展开旋转动画），`InputToolbar.ts` 拆分为 `src/features/chat/ui/toolbar/*`；思考强度改为匹配模型真实档位数的实心递增信号格（满格主题色），底部工具栏控件统一 `26px` 垂直居中对齐。
- **便携编译型 Obsidian 工具 Sidecar**：新增 `scripts/build-sidecars.mjs` 与 `src/core/obsidian/sidecar/`（HTTP/stdio MCP 入口、Pi 扩展入口、工具定义与操作实现）。
- **行内编辑分段 Diff、笔记命令与状态圆点**：新增 `src/features/inline-edit/diffHunks.ts`、`src/features/notes/noteCommands.ts` 与 `src/shared/cornerDots/`。

### 变更

- **设置页清爽轻卡片风改版**：统一卡片表面、输入框与下拉框尺寸（`30px` 高并加宽最小宽度）、多行文本域通栏布局、顶部导航精简线性 `14px / 1.75px` 图标（`settingsNavIcons.ts`）、CLI 安装卡片厂商 SVG 图标（`CliInstallationCard.ts`），并将安全与权限协议卡片提示条改为无紫边通栏浅底说明带。
- **消息气泡与操作栏**：为用户消息补充适配明暗主题的柔和底色（`color-mix`），将助手消息的复制与笔记操作合并为平铺的 `.claudian-plus-text-actions-bar`（`Copy` + 原生菜单 `⋯`）。
- **上下文去重与包体瘦身**：新增 `sessionAppendixDedupe.ts` 与 `ambientDedupe.ts` 避免重复投递未变上下文；下线旧 `ObsidianMcpServer.ts`，移除未使用的 `three` / `@types/three` 依赖，并拆出 `Tab.ts` 辅助模块（`tabProviderProjection.ts`、`tabInputEvents.ts`）。
- **欢迎页与空态本地化**：完善 `BlobWelcomeView`、`SessionsView` 与 `ComposerContextTray` 的 10 语本地化与首开清单引导。

### 修复

- **跨 Provider 称呼 / 系统提示词注入加固与记忆优先**：新增共享 `buildUserPreferencesAppendix` 并明确冲突规则（`<global_memory>` / `<agent_constitution>` 优先于 `userName`）；补齐 **Antigravity**、**Kimi**（修复仅计算 `promptKey` 重启却未传入的问题）和 **DeepSeek Harness**（`dsh-persona` 前缀）的 `userName` 与 `systemPrompt` 注入；修复空 `Agent/MEMORY.md` 静默遮蔽 `~/.claudian-plus/MEMORY.md`（`shouldConstitutionShadowGlobalMemory`）；在 `ClaudianPlusSettingsStorage.ts` 为 `userName`、`systemPrompt`、`constitutionEnabled`、`constitutionFolder` 增加类型守卫。
- **去除原生按钮阴影边框**：清除 Obsidian 默认 `<button>` 阴影/浮雕对工具栏、信号格、发送与中断按钮的干扰。

## [3.2.9] - 2026-12-12

### 新增

- **笔记原文引文核验与 `@Pick` 列表筛选**：`Quote(text, cite)` 引用笔记库中的笔记时，会自动核对引文是否与笔记原文逐字一致，展示行号范围（`L12` / `L12–15`）或未匹配提示，点击可直接跳转到对应笔记行；在 `claudian-ui` 求值器新增纯函数 `@Pick(items, indexes)`，可将 `Checklist` 等勾选结果直接映射为条目列表，配合 `@Copy`、`@InsertToNote` 或 `@ToAssistant` 完成通用筛选导出（提炼自 PR #17）。
- **笔记内嵌交互组件跨重启状态恢复**：嵌入在 Markdown 笔记中的 `claudian-ui` / `openui` 围栏现支持通过 Obsidian 库级本地存储（`claudian-plus:note-ui-state:v1`，按笔记路径、围栏行号与程序哈希建键，最多保留最近修改的 64 个交互块，单块上限 16 KiB）恢复控件值。同一笔记在多个分栏打开时通过 `UiBlockOptions.stateKey` 共享实时状态，写入采用 `500 ms` 防抖并在块卸载/插件退出前刷盘，`@Reset` 与重置按钮会同步清理持久记录（PR #16）。

### 修复

- **Obsidian 社区目录自动审查阻断项**：移除 `src/core/context/types.ts` 中被禁止的 `eslint-disable-next-line obsidianmd/prefer-active-doc` 指令，保留 `'document'` 接口键名以避免规则在 TypeScript 接口签名上误报。
- 清理 `3.2.8` 审查扫描报告中的代码告警与 vendored 模块报错：`AntigravitySettingsTab` 刷新诊断前先 `await resolveCliPathForDiagnostics()`；`CodexChatRuntime.query()` 补全 `await this.cleanupActiveInputBundles()`；清理 `ClaudeObsidianMcp` 与 `CodexObsidianTools` 中的 `Promise<unknown> | unknown` 冗余联合类型；在 `DshRemoteClient`、`evaluate.ts` 与 `codexToolNormalization.ts` 中消除 `no-base-to-string` 隐患；将 `src/utils/textLayout/vendor/*.js` 恢复为纯 JS 模块并移除 `@ts-nocheck` 与外部 `unicorn/no-new-array` 禁用注释（`measurement.js` 使用 `createEl('canvas')` / `createSpan()` 与 `activeDocument`），使官方 `eslint-plugin-obsidianmd` 全库扫描保持 0 error。
- **Linux CI（`ubuntu-latest`）测试稳定性**：在 `package.json` `devDependencies` 显式补全 `jest-environment-jsdom`；在 `DshDesktopInstall.ts` 解析 `.cmd`/`.ps1` 启动器相对路径前统一归一化反斜杠；将 `syncVault.test.ts` 临时目录构建改为 `mkdtempSync` 避免同毫秒碰撞。

### 变更

- 对齐社区审查标准加固门禁：在 `eslint.config.mjs` 移除对 `vendor` 的 ESLint 忽略，将 12 条核心 `obsidianmd/*` 规则与类型检查 `no-unsafe-*` 升级为 `error`；新增 `npm run lint:review`（`scripts/check-obsidian-review.mjs`）直接运行官方 `recommendedWithLocalesEn` 检查，并在 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml` 补齐发布前全量门禁。
- 在 `README.md` 与 `README_ZH.md` 中补充了外部链接域名（`github.com`、`mp.weixin.qq.com`）的显式披露说明。

### 安全

- 通过 `package.json` `overrides` 将 `@hono/node-server` 升级至 `>=2.1.6`（实装 `2.1.11`），修复 `GHSA-jpvv-r467-5p4w` 通告。

## [3.2.8] - 2026-12-07

### 新增

- 7 个 provider 设置页（Codex、Claude、Antigravity、DeepSeek Harness、Kimi、OpenCode、Pi）统一接入 **CLI 安装状态卡片**：实时显示探测状态（检测中 / 已找到 / 未找到）、版本徽标、解析来源（自动 / 自定义）、解析后的可执行路径、行内启用开关、重新检测按钮以及可折叠路径编辑器。
- 新增 Windows 盘符与 UNC 路径识别（`isWindowsDriveOrUncPath`）及统一 CLI 路径归一化（`normalizeCliPathInput`）。
- 在 `scripts/check-architecture-boundaries.test.mjs` 中落地基于 TypeScript AST 的架构边界与重复代码门禁：零运行时循环依赖、零类型级循环依赖、跨层级单向隔离、规范 runtime guard 与核心/工具原语唯一归属校验、`features`/`shared` 禁止硬编码 provider ID，以及 `@modelcontextprotocol/sdk` 动态导入检查。

### 变更

- 聊天输入工具栏的上下文容量滑块替换为分段式胶囊单选组（`Default` 与各预设容量），支持 `Arrow` / `Home` / `End` / `Escape` 键盘导航。
- `ClaudianPlusSettings` 文案全量迁入 10 语言 i18n，并将设置页拆分为内聚的区块模块（`GeneralSettingsSection`、`AppearanceSettingsSection`、`MemorySettingsSection`、`WorkspaceAdvancedSections`、`settingsSearchCatalog`）。
- 设置页与工作区资源 UI 打磨：统一设置卡片容器、Skills 诊断区改为可折叠 `<details>` 并移至列表上方、取消实心错误底色、修复下拉框箭头内边距、分隔线与滑块刻度对齐。
- 核心与 provider 内核收敛：`main.ts` 通过启动 reconciler 钩子与具体 provider 解耦；无提示的 `ConversationRepository.create()` 改由已配置默认 provider 解析；`AgentSkillRepository` 与 `AgentSkillRegistry` 统一到 `agentSkillScanner` 内核；原生 Obsidian 工具校验与执行统一收拢到共享内核；运行时对象守卫集中至 `src/utils/guards.ts`；并合并流队列、路径、Canvas、Markdown 围栏、动画帧与 ACP 辅助实现。

### 修复

- 修复 `main.ts` 启动时 `deviceSettingsKey` 的初始化顺序：在 provider 设置迁移读取 `getHostnameKey()` 之前先行接入持久化 runtime-state 存储，避免启动阶段生成临时 UUID 导致已保存的按设备 CLI 路径丢失。
- 修复 DSH Desktop 探测（`DshDesktopInstall`）：先校验 resources 目录存在，并兼容 Electron patched ASAR 抛出的 `INVALID_PACKAGE` / `"Invalid package"` 探测异常。
- 修复 DSH 推理强度配置：按模型持久化 `preferredThinkingByModel`，并与其它 provider 的投影配置隔离。
- 修复 DSH 启动与早退回合关联：从 `DshLaunch` 中移除无效的 `{{cwd}}` 人格模板变量，并在 `DshStreamNormalizer` 中追踪 `agent/inbox/spliced`（`next-turn`）RPC ID，确保在 `user/message` 之前中止的错误仍能正确关联到对应回合。
- 修复 Skills 视图在加载共享技能时的可见性问题，并进一步收紧 UX 棘轮基线（除 `FeedbackBus` 兜底外 `notices` 159 → 126、`rawLiterals` 18 → 9、`localeText` 471 → 429）。

## [3.2.7] - 2026-11-09

### 新增

- 聊天面板有了反馈总线。失败会变成一条带级别、带原因、带下一步的条目，而不是一闪而过的提示。面板在输入框上方最多同时显示三条，头部铃铛里保留完整倒序列表；错误走 assertive 播报，其余走 polite。
- 同一个失败在去重窗口内只出现一条，并累加次数，重试风暴不会刷屏。
- 失败条目会留在产生它的那一回合下方，直到下一回合开始——"失败了但我没看到"不再发生。
- **复制诊断**输出的报告经过脱敏：绝对路径、`sk-` token、Bearer 头、具名密钥都会在进剪贴板前被抹掉。
- 头部多了一枚「窗口 chip」，从第二个窗口起出现：点开是窗口列表，每行一个关闭按钮，右键可关闭 / 关闭其他 / 重命名，底部两个动作（新建任务窗口、在此窗口开新对话）。常驻徽章行按你的要求保持移除。
- 达到窗口上限时改为弹出「先关一个，再开新的」选择器，而不是一条会消失的提示；上限本身仍可一键去设置。
- 关闭窗口会给出一条「窗口已关闭 · 对话已保存」＋**重新打开**；在当前窗口换新对话会给出**回到上一个对话**。
- 新命令 **打开活动记录**（`open-feedback-log`），默认不绑定快捷键。
- 审批轴旁边多了一条沙箱轴：权限开关上是三档选择器（只读 / 工作区 / 完全权限），每档在每个 provider 上都有实际动作，不是提示语——Codex 走 `read-only` 沙箱、Claude 进 `plan`、Pi 收窄启动工具表、Kimi 与 OpenCode 拒绝 `session/request_permission`、DSH 拒绝审批请求、Antigravity 不再可能收到 `--dangerously-skip-permissions`。
- 插件自带的聊天字号：设置 → 通用里选「跟随主题」或 13–20 px，只作用于消息内容，关掉时第三方主题一切如旧。
- provider 的 CLI 路径按大家实际的打字习惯接受：裸命令名走增强 PATH 解析，绝对路径校验存在且是文件，保存时归一化成绝对路径；每个 provider 设置页都加了**自动检测**按钮。

### 变更

- 悬停上下文圆环会展开一张容量卡：已用百分比、精确的 token 预算，以及「已用 / 剩余」的拆分。点击仍然选择容量。
- 头部 **+** 现在是"新建任务窗口"。原来的"在此窗口开新对话"移到输入区工具条，并把名字说清楚。
- chat 面 140 处 `new Notice(` 全部迁到反馈总线，聊天功能不再直接调用 `Notice`。模态框已经内联展示的错误则直接去掉重复提示，而不是迁移过去。
- 上下文圆环的用量卡与容量滑块口径一致（同一个 token 预算、同一个百分比），已用/剩余进度条的观感也拉平。
- OpenCode 模型选择器去掉了 effort 里的 `default` 档——它的含义是"无偏好"，却渲染成了一个偏好；现在无偏好落到 `high`，没有 `high` 落到最强档。`CN-Hosted` 徽章删除：DEEPSEEK / MINIMAX-CN 分组已经说明了国内托管。

### 修复

- OpenCode「可见模型 0/0」：v2 起 `opencode acp` 拒绝 `--cwd`，sidecar 启动即退出，每次会话失败都被一句笼统的「请检查 CLI 路径」挡住。该参数已移除——工作目录本来就通过 spawn 选项与 `session/new` 传递。
- OpenCode 那句费解的 "server is unavailable" 现在说明真因：一个 OpenCode 数据库只服务一个实例，第二个会话会报告锁冲突而不是谜之错误。
- 设置页过去只接受已存在的绝对路径，导致很多 CLI 根本录不进去；新的解析器接受命令名，录入有误时也会给出具体原因而不是通用提示。
- Antigravity：一个陈旧默认值会重新加回 skip-permissions，导致只读档形同虚设，已修；Pi：只读工具收窄挪进了真正执行它的 launch-spec。

## [3.2.6] - 2026-11-02

### 修复

- 3.2.5 的社区目录审查：vendored 的排版引擎不再读取 `navigator.userAgent` 判断引擎类型，改为询问 `Platform.isSafari`。Safari 保持原来的行拟合参数，其余目标保持 Chromium 那一套。
- 引擎的表情探测用 `setCssProps` 定位隐藏 span，不再直接给 `style.*` 赋值；bidi 的 lint 指令补上了 `--` 说明。社区目录把这两类问题连同上面的 navigator 用法一起记为 5 条风险，导致 3.2.5 未通过审查。
- `npm run test` 新增一项检查，保证 vendored 排版代码里没有浏览器嗅探、直接样式赋值和缺少说明的 lint 指令。

## [3.2.5] - 2026-11-01

### 新增

- 生成式界面可以渲染在 Markdown 笔记里。`claudian-ui` 或 `openui` 围栏只负责传输：笔记的后处理器把同一份字节交给聊天的块渲染器，所以内嵌布局保留全部组件。
- 内嵌块持有独立的状态存储，笔记里的控件不会进入会话状态的持久化通道；生命周期跟随 `MarkdownRenderChild`。需要聊天的动作桥接给插件，插件不可用时降级。
- 超过 200,000 字符的围栏按普通代码渲染；否则在实时预览里粘贴一兆字符会让编辑器每次按键都卡住。
- 块构建之前先预留空间，依据是排版预测而不是实测，所以真实块出现时笔记不会跳。该引擎是 vendored 的 Pretext 副本，已在 `NOTICE` 中声明。
- 聊天块工具条新增 **插入到笔记**。内嵌块自己保留原来三个按钮，因为笔记里的块无法再内嵌自己。
- `streamingPlainTextFastPath`，默认开启：未闭合的块是纯散文时，把增量追加到段落的文本节点，不再把尾巴当 Markdown 重新渲染。对「纯散文」的判定是保守的——漏判只多一次 Markdown 渲染，误判会把 Markdown 源码当文字显示出来。

### 变更

- `MessageRenderer` 把五个笔记相关的辅助方法移入 `ui/vaultUiHost.ts`，聊天内嵌与笔记内嵌共用。
- 滚动跟随改为先问渲染器这一帧是否多出了视觉行，不能移动滚动的帧不再强制读取布局。

### 修复

- `features/FeatureHost.ts` 从 `app/settings` 引入类型，违反了「features 只依赖 core 契约」的边界规则。接口移入 `core/types/runtimeState.ts`，app 侧改为 re-export；该检查自 3.2.2 起一直是红的。

## [3.2.4] - 2026-10-31

### 变更

- 对话导航轨按「一个提问一个刻度」建模，用消息 id 作键，因此上方回答还在流式增长时，刻度的位置、预览与焦点都不会丢。
- 悬停呈山峰形：命中的刻度放大到 2.6 倍，左右邻格 1.7 与 1.25 倍，其余保持 1 倍；透明度依次 1 / 0.86 / 0.72 / 0.58。只有峰顶使用正文色。
- 轨道做了虚拟化——只挂载落在视口内的刻度，一千个提问与十个提问占用同样的 DOM。
- 当前刻度改为对已测量的行位置做二分，不再逐像素扫描。
- 预览卡片同时给出提问与回答，并区分「仍在输出」和「没有文本回复」两种状态。
- 跳转遵循 `prefers-reduced-motion`。
- 移植自 ZCode 的 `ConversationTurnNavigator`（Apache-2.0），用原生 DOM 重写；署名记录在 `NOTICE`。

### 新增

- 设置 → 外观 新增左、右两个正文边距滑块，0–80 px，步长 4，拖动即时生效。两侧独立，因为导航轨会占用它所在那一侧的槽位；槽位叠加在你设定的值之上，而不是替换它。

### 性能

- 流式输出不再每帧重排整条回答。已闭合的块只渲染一次并保留 DOM，因此每 100 ms 只重画末尾未闭合的那一块，单帧成本从「整条消息」降到「一块」。
- 导航轨不再在每次流式刷新时测量所有消息；只有最后一条可能在变高。

### 修复

- 轨道刻度改用 `div role="button"`，Obsidian 主题的按钮底色不会再把每个刻度裹成胶囊；Enter 与 Space 仍然可用。
- 轨道在流式期间较慢的刷新间隔现在真正生效，不再静默回退到快档。

### 移除

- 旧的大纲提取器、其中从未被产出的类型枚举、类型筛选 chips，以及约 1500 行针对已不存在行为的测试。

## [3.2.3] - 2026-10-29

### 变更

- 推理强度的齿轮列表替换为滑块（`356494d9`）。

## [3.2.2] - 2026-10-26

### 修复

- 没有时间戳的时间线条目不再塌陷。网格轨道改由行属性驱动，而不是由「这一行恰好输出了几个单元格」决定；连接线由一个随行撑高的轨道列绘制——同一份内容此前被压进 10px 宽的列、逐字竖排、整块高 1064px，现在满宽渲染、高 161px。
- Obsidian 的元素样式不再渗进生成式 UI 组件。每条按钮与表单控件规则都做了元素限定，并对没有组件归属的属性做了复位。
- 圆角、间距、字号、控件高度各用一套标尺。标题从五档收敛为三个可见档：`md` 与 `lg` 过去渲染成 20px 和 19.8px，`2xl` 与 `3xl` 完全一致。面板嵌套面板时内层降级为浅底，不再画第二道边框。
- 组件获得 markdown 阅读样式。`MarkdownRenderer.render()` 不会加 Obsidian 的 `.markdown-rendered` 包裹层，所以组件里的代码块、表格、引用、分隔线此前没有阅读态排版；现在按类名排除组件根部，表格组件不会吃到 markdown 表格规则。
- 补齐 361–479px 这一档：三列与四列网格降为两列，表头允许折行，徽标允许换行。

### 性能

- 生产包从 3.68 MiB 降到 3.42 MiB，冷启动模块求值中位数从 286.8 ms 降到约 260–272 ms。CJK 语言包改用 UTF-8 输出而不是 `\uXXXX` 转义，构建目标提到 ES2022。

### 内部

- 引导状态与每安装实例的设备键改存插件数据文件，不再使用渲染进程存储。旧版本留下的设备键只在无歧义时采纳。
- 生产依赖漏洞归零：`@modelcontextprotocol/sdk` 1.32.2、`smol-toml` 1.9.1、`zod` 4.6.7 以及被钉死的 `hono` override 全部离开受影响区间——`npm audit --omit=dev` 已无告警。
- Promise 拒绝原因统一为 `Error`，并清掉了一处重复的 CSS 声明。

## [3.2.1] - 2026-10-25

### 修复

- 生成式界面渲染器不再直接写内联样式。静态样式走 CSS 类（`is-bordered`、`is-align-*`、`is-italic` 等），动态值（gap、padding、颜色）走 `setCssProps`，`src/features/chat/rendering/ui/components.ts` 的 `obsidianmd/no-static-styles-assignment` 全部清零。

### 内部

- 该规则在本地 CI 同步提升为 error 级。

## [3.2.0] - 2026-10-24

### 新增

- Intelligent UI。Provider 可以用 ` ```claudian-ui ` 围栏程序回复，渲染为 Obsidian 原生 DOM——绝不用 iframe、绝不用 `innerHTML`——并且在所有 Provider 的历史重放里逐字节保真。
- 一门声明式语言，54 个组件：布局、文本、数据、输入、结构、学习与 Obsidian 原生组件；24 个纯 `@函数`；8 个动作（`@Set`、`@Reset`、`@Toggle`、`@ToAssistant`、`@OpenUrl`、`@Copy`、`@OpenNote`、`@InsertToNote`），外加 `Action([...])` 多步动作。
- `Form` 把内部所有绑定字段打包成恰好一个助手回合；`Quiz` 与 `Checklist` 在本地判分、记进度，不触发模型回合。
- 定稿的界面块淡入一次，流式早期帧显示骨架，悬停工具条可复制程序、重置控件状态或放大查看。生成的界面以 `UI` 标记进入对话大纲。
- 控件状态——滑块位置、下拉选择、勾选状态——按会话持久化（单块 16 KiB、全会话 64 KiB），以消息内容为键，历史回放与重载都能找回同一份状态。
- 由你自己的按键触发的界面重建，会精确恢复焦点与光标位置。
- 所有思考与工具调用折叠为一行 `Execution details`，汇总显示工具数、名称、失败数与思考时长。

### 变更

- 记忆子系统重写为单管线 V2（dream 任务、仓库维护、claim key、导出视图），零新增依赖；注入预算改为按 token 计算。

### 修复

- DeepSeek Harness 的原生目录返回空或部分 Provider 失败时，现在报告诊断信息，而不是静默清空你已保存的模型列表。

### 内部

- `scripts/sync-dsh-profiles.mjs` 可在 DSH 的多个 profile（Desktop ⇄ web）之间同步模型 Provider 配置，绝不触碰凭证。
- `npm run build` 把构建产物直接部署到同级 vault 检出的 `.obsidian/plugins/claudian-plus/`（其他布局下自动跳过）。
- 为新增功能面，Bundle 预算提升到 3.85 MB；本版本构建实际 3.62 MiB。

## [3.1.1] - 2026-10-19

### 修复

- 在最达标签页上限时，从文件菜单、命令或快捷输入框发送到聊天，会把文字写进当前活跃的那段对话。现在会中止并说明已达上限。
- 多个 Provider 的上下文用量百分比不正确。Antigravity 的 Gemini 模型实际是 1M 窗口，却按 200K 计算；现在按模型族解析窗口，无法识别的模型 id 保持安全默认值。
- 上下文容量选择器对 Antigravity 是空操作：写入时用的是一种模型 id 拼写，读取时用的是另一种；现在两种拼写解析到同一个设置。
- 选过的容量无法撤销。指示器菜单新增 **使用提供方默认值**。
- 构建里没有 MCP SDK 时，「Obsidian tools unavailable」会逐条重试并逐条提示；现在只提示一次，且只有在你显式重载 MCP 服务时才重新尝试。
- Windows 上的本地 `!` 命令现在以隐藏方式启动，与其他所有子进程一致。
- 探测 npm 全局前缀时若遇到权限错误，异常会逃逸并中断 Claude CLI 解析流程；现在会降级为「这里没有」并继续查找。
- 连续的思考与工具调用合并为一个执行阶段，折叠时只显示一行摘要，不再一步一块。
- 注入到用户轮次里的参考材料，对 ACP 系 Provider（Kimi、OpenCode、Pi）、DeepSeek、Antigravity 与 Codex，在从历史回放时不再显示成你自己说的话。
- 除 Claude 外的所有 Provider 图标改用主题黑白，Claude 保留自己的品牌色。

### 已知问题

- #11（终端黑框）仍未关闭。3.1.0 移除了插件自身的代理探测泄漏；构建产物里可见的 `where.exe` 调用是从上游 Claude Agent SDK 内联进来的。
- 标签栏按设计保持隐藏。达到上限时新建按钮仍然可见但禁用，上限原因通过提示说明。

## [3.1.0] - 2026-10-17

### 新增

- DeepSeek Harness 接入为 Provider，直接对着官方 HTTP Remote 与 WebSocket mux 契约实现：`DshHost` 持有 `dsh serve` 进程，`DshSubprocess` 管理其 stdio，`DshNativeConnection` 直接实现 mux，`DshRemoteClient` 在其上提供类型化接口。
- 会话绑定 Harness 自己的历史，因此重载插件、切换标签页或重启进程后，都能带着完整轮次记录续接同一段对话。
- 模型列表读取原生目录，可在设置页按需刷新；推理强度按模型单独暴露。
- 每个工作空间一个进程，同一笔记库下的所有标签页共用。
- 能力边界写在明面上：图片、fork、rewind、steering、斜杠命令、共享 MCP/Skill 与后台子代理均未开放；未知的上下文容量如实报告为未知，不换算成 token 数字。

### 修复

- 深色主题下光标不反色（#9）：输入框与实时预览编辑器的 `caret-color` 继承 `--text-normal`。
- 历史记录排版错乱（#10）：从会话列表打开对话时，不再为同一 id 重复创建标签页；Antigravity 连续的多条 assistant 消息合并为同一个内容块。
- 每轮对话闪现终端黑框（#11）：探测系统代理的注册表查询加上了 `windowsHide`。
- 长会话下 Codex fork 失败：fork 改为把包含式 `lastTurnId` 检查点传给 `thread/fork`，不再走「fork 全量再回滚」——分页线程会拒绝回滚（`5ac19e8e`，由 Mofusigil 在 PR #5 定位）。

## [3.0.3] - 2026-10-04

### 修复

- 移除违规的 inline-edit 默认快捷键（`4de4eebc`）。

### 内部

- Obsidian 审阅问题、CSS 警告与记忆 V2 增强（`43f370c2`）。

## [3.0.2] - 2026-09-21

### 新增

- 智能工具聚合。连续的工具调用在流式期间展开，结束后收起为高度约 28px 的摘要条，显示调用总数（如 `13 calls`）、调用工具名称与聚合状态灯。单次调用仍是一行。
- Antigravity 系统代理穿透。`resolveSystemProxyEnvironment` 读取 Windows 注册表并向子进程注入 `HTTP_PROXY`，修复了 Clash/Mihomo TUN Fake-IP 路由下思考 4 分 30 秒后被闲置超时掐断的 `WSAECONNRESET 10054`。
- 集成原生 Antigravity SVG 图标，支持 Gemini 3.1 Pro、3.7 Flash、3.8 多模型切换与 Thinking 预算控制。
- 圆形打断按钮，28px × 28px，取代矩形 Stop 徽章：深色模式下纯白圆底内嵌深色圆角方块，浅色模式下反转；悬停 `scale(1.06)`，按压 `scale(0.94)`，提示为 `停止生成 (Esc)`。

### 修复

- 顶部 Provider 图标不再垂直漂移，也不会被窗口顶部截断。
