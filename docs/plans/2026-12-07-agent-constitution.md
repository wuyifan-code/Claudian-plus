# 设计稿：三文件宪法（SOUL / RULES / MEMORY）与零暗耗

> 日期：2026-12-07（2026-12-12 并轨更新）· 状态：**P0–P2 核心基座已落地（三文件 `ConstitutionStore` + 全 7 家 Provider 投递 + `correctionDetector` + `open-agent-constitution` 命令）；P2 每日日志与 P3 账目/周回顾 UI 待排期**
> 归属：本文档 P1–P3 作为 [`docs/ux/roadmap.md`](../ux/roadmap.md) 第三阶段子规范执行，与 [`docs/ux/contract.md`](../ux/contract.md) 共同受同一体验红线与基线门禁约束。

## 0. 一句话

用户在笔记库里维护三份 Markdown，插件把它们以**会话级冻结快照**送到 7 个 provider，并且**任何自动路径都不额外花一次模型调用**。

## 1. 原则

| # | 原则 | 判定 |
| --- | --- | --- |
| P1 | **零暗耗**：模型调用只能由用户亲手触发；花之前看得见，花之后查得到 | economy 默认；自动路径的模型调用数 = 0（单测） |
| P2 | **文件即真相**：Agent 的人格、规则、记忆都是用户能打开、能编辑的 Markdown | 设置里不再藏 prompt 字符串 |
| P3 | **一份源，多端投递**：同一份文件，由各 provider 自己的投递适配器送达 | 7 个 provider 的编码快照测试都含 SOUL |
| P4 | **注入一次，不是每轮**：稳定内容进入会话起点，不在每个用户回合重复 | 未变化回合的固定开销 ≤ 200 字符 |
| P5 | **演化须经用户**：改 SOUL / RULES 必须预览后采纳；MEMORY 可自动写但必须可撤销 | 无静默写入 |

## 2. 现状盘点（代码实测）

### 2.1 人格与指令

- 身份写死在 [mainAgent.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/core/prompt/mainAgent.ts#L44-L52)（"You are **Claudian Plus**…"），用户看不到。
- 用户的自定义部分是 `settings.systemPrompt` 一个字符串；`#` 指令模式会经辅助模型改写后追加进去（[InputController.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/features/chat/controllers/InputController.ts#L1508-L1534)）。
- `buildSystemPrompt()` 只覆盖 5 个 provider：

| Provider | 系统 prompt 通道 | 是否收到 `systemPrompt` |
| --- | --- | --- |
| Claude | SDK `systemPrompt`（[ClaudeQueryOptionsBuilder.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/claude/runtime/ClaudeQueryOptionsBuilder.ts#L298-L304)） | ✓ |
| Codex | `buildSystemPrompt` → 线程指令（[CodexChatRuntime.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/codex/runtime/CodexChatRuntime.ts#L375)） | ✓ |
| OpenCode | `.claudian-plus/opencode/` 下的托管 system prompt 文件 | ✓ |
| Pi | 启动参数 system prompt（[PiChatRuntime.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/pi/runtime/PiChatRuntime.ts#L281)） | ✓ |
| Kimi | `customPrompt` 进 prompt 设置（具体通道待核实） | ✓（待核实） |
| Antigravity | **无**系统通道，每回合尾部追加 `ANTIGRAVITY_SYSTEM_GUIDANCE` | ✗ |
| DSH | `dsh-persona` 固定前缀 "You are a coding agent powered by {{model}}"（[DshLaunch.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/dsh/runtime/DshLaunch.ts#L173-L176)） | ✗ |

**结论**：同一个用户，换到 Antigravity 或 DSH 就"换了一个人"。

### 2.2 记忆

- 文件在 `~/.claudian-plus/MEMORY.md`（用户主目录，**不在笔记库**），上限 200 行 / 6,000 字符（[GlobalMemoryStore.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/core/memory/GlobalMemoryStore.ts#L8-L11)）。
- **每个用户回合**都把"记忆写法说明（约 1.7k 字符）+ 记忆全文"包在 `<system_context>` 里前置到用户消息（`prependSystemContext`），7 个 provider 全部如此：Codex [L567](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/codex/runtime/CodexChatRuntime.ts#L567)、Claude [L1393](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/providers/claude/runtime/ClaudeChatRuntime.ts#L1393-L1396)、ACP / DSH / Antigravity 同理。
  - 对于把用户回合留在历史里的 provider，N 轮会话里会累积 N 份副本。
  - [injectedContext.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/core/prompt/injectedContext.ts#L4-L9) 头部注释说"Claude 和 Codex 放在系统 prompt"，与代码不符，已过时。
- 写入走模型回答末尾的 `claudian-memory` 围栏（**已经是搭便车，不额外调用**），自动应用并给"撤销"（[InputController.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/features/chat/controllers/InputController.ts#L697-L753)）。
- README §04 描述的"满 3 轮开门、辅助查询蒸馏、待审清单、每小时合并"与代码不符，需要重写。

### 2.3 后台与上下文开销

- 真正接入后台闸门的自动任务只有 `auto-title`；`auto-micro-dream` / `auto-dream` 只在类型里声明，未实现（[AuxiliaryRequestPolicy.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/core/auxiliary/AuxiliaryRequestPolicy.ts#L18)）。
- 新装默认 `standard` + 每日上限 `null`（无限），AI 标题默认开。
- 环境上下文默认开，每回合最多 32,000 字符的聚焦内容（[ambientFormatter.ts](file:///d:/Vaults/Creative%20Vault/.dev/claudian-enhanced/src/core/context/ambientFormatter.ts#L63-L76)），无"未变化不重发"判断。

### 2.4 每回合固定开销（上限估算）

| 项 | 上限 |
| --- | --- |
| 记忆写法说明 | ≈ 1,700 字符 |
| 记忆全文 | 6,000 字符 |
| 环境上下文 | 32,000 字符 |
| **合计** | **≈ 39,700 字符 / 回合**，与用户这一回合说了什么无关 |

## 3. 三个文件

### 3.1 位置

默认放在笔记库可见目录 `Agent/`（可在设置里改）。不放在 `.claudian-plus/`：Obsidian 文件列表隐藏点目录，用户看不到就违背 P2。

```text
Agent/
  SOUL.md      # 我是谁、怎么说话、底线、关于你
  RULES.md     # 这个库的规矩
  MEMORY.md    # 长期记住的偏好与事实
  日志/         # 本地生成的每日日志（不注入 prompt）
    2026-12-07.md
```

### 3.2 定义与预算

| 文件 | 写什么 | 不写什么 | 预算（默认） | 谁能改 |
| --- | --- | --- | --- | --- |
| `SOUL.md` | 身份、语气、价值与底线、**关于用户**（并入 WorkBuddy 的 `USER.md`） | 具体任务规则 | 2,000 字符 | 只有用户；Agent 只能提案 |
| `RULES.md` | 目录结构、命名、frontmatter、链接风格、"改笔记前先…"类流程规则 | 个人偏好 | 4,000 字符 | 只有用户；Agent 只能提案 |
| `MEMORY.md` | 跨会话仍有用的偏好、纠正、事实 | 一次性进度、能从笔记直接读到的内容 | 6,000 字符 / 200 行（沿用） | Agent 可写，可撤销 |

不再加 `USER.md` / `IDENTITY.md` / `TOOLS.md`：每多一个文件，每个会话就多一笔固定 token 税。

### 3.3 超预算

截断 + 在 `<agent_constitution>` 标签上写 `truncated="true"` + 反馈总线提示一次（同一文件 24 小时内不重复）。不静默丢弃。

## 4. 投递：会话级冻结快照

### 4.1 规则

1. **会话起点**：读取三文件，算出 `constitutionHash`，组装成 `<agent_constitution>` 块，进入该 provider 的**稳定通道**。记忆写法说明也随之只出现一次。
2. `computeSystemPromptKey()` 纳入 `constitutionHash`，让稳定前缀可被 provider 的 prompt 缓存命中（效果因 provider 而异）。
3. **会话中途文件变了**：不重启会话（重启会重发全部历史）；只在下一回合附一次增量 `<system_context>`（例如"MEMORY 新增：…"），之后不再附。新会话拿到新快照。
4. **环境上下文去重**：每个会话记住上次发出的内容哈希；未变化时只发 `<active_document path="…" unchanged="true"/>`。

### 4.2 各 provider 的投递适配器

投递方式写进各 provider 的 `capabilities.ts`，由 provider 目录自己实现，feature 层不判断 provider id：

```ts
type ConstitutionDelivery =
  | 'system-prompt'   // 进入会话级系统 prompt
  | 'first-turn'      // CLI 自己持有历史：只在会话首回合注入一次
  | 'persona-config'; // 写进 provider 的人格/指令配置
```

| Provider | 投递方式 | 说明 |
| --- | --- | --- |
| Claude / Codex / OpenCode / Pi | `system-prompt` | 已有通道，替换 `customPrompt` 与每回合记忆注入 |
| Kimi | `system-prompt`（待核实） | 先实测 ACP 会话建立时的 prompt 通道 |
| Antigravity | `first-turn` | 后续回合走 `--conversation <id>` 由服务端持有历史，首回合注入即可常驻 |
| DSH | `persona-config` | SOUL 写进 `dsh-persona.prefix`；RULES 走 `dsh-agent-instructions`（它读哪个文件名待实测） |

> 按根目录 `AGENTS.md` 的约定：provider 行为不确定时先看真实运行输出，探针脚本放 `.context/`。

### 4.3 暂不做：编译到原生指令文件

把 RULES 写进笔记库根目录的 `AGENTS.md` / `CLAUDE.md` 会碰到用户手写的同名文件，而且 Claude（`settingSources` 含 `project`）和 Codex 已经会读这些文件，再注入一次就重复计费了。v1 只通过上表的通道投递；原生文件编译放到 P3，并且必须使用托管块 `<!-- claudian-plus:begin/end -->`，默认关闭。

## 5. 演化：零额外调用

| 机制 | 触发 | 花费 | 落点 |
| --- | --- | --- | --- |
| 记忆围栏 `claudian-memory` | 模型在正常回答末尾顺带输出（沿用） | 只有几十个输出 token，不新开请求 | `MEMORY.md`，自动应用 + 撤销 |
| 纠正识别 | 本地规则匹配用户消息：`以后/今后/记住/别再/不要再/每次都/always/never/from now on/stop` 等 | **0** | 输入框上方建议条："写进 RULES / SOUL / MEMORY？"，预填用户原话 |
| "让模型改写成规则" | 用户在建议条上点击 | 一次请求，点之前显示预估 | 修改预览（diff）→ 采纳 |
| `#` 指令模式 | 用户触发（沿用） | 一次请求（沿用） | 改为写入 `SOUL.md` / `RULES.md`，不再写 `settings.systemPrompt` |
| 每日日志 | 回合完成时本地追加，800ms 防抖 | **0** | `Agent/日志/YYYY-MM-DD.md` |
| 周回顾 | 用户点按钮，先显示"预计 ≈ N token，用 X" | 一次请求 | 对 MEMORY / RULES 的修改预览 |

### 5.1 每日日志格式（纯本地拼装）

数据来自 `ConversationMeta`（标题、provider、模型、消息数、`lastResponseAt`）与本回合的工具调用（写过哪些文件、失败几次）：

```markdown
## 21:40 · [[会话标题]] · Codex / gpt-5
- 改动：[[Projects/A]]、[[Inbox/剪藏-xx]]
- 工具 6 次，失败 1 次
```

日志**不进 prompt**。它的作用是给用户回看，以及让周回顾有现成的输入。

## 6. 账目

- **v1（本地估算）**：用"CJK 按 1 字≈1 token、其余按 4 字符≈1 token"估算；在设置页和上下文环的悬浮卡里列出"SOUL / RULES / MEMORY / 环境上下文 各 ≈ N token"。
- **v2**：provider 返回 `UsageInfo` 时（含 Claude 的 `cacheReadInputTokens`），改用真实值，并区分"缓存命中"和"新计费"。

## 7. 迁移

1. **首次启动新版本**：创建 `Agent/`；`SOUL.md` 由模板生成，模板就是现在 `mainAgent.ts` 里的身份段（本地化），用户已有的 `settings.systemPrompt` 追加为 `## 自定义指令`。
2. `MEMORY.md`：从 `~/.claudian-plus/MEMORY.md` **复制**，原文件保留不删。
3. `settings.systemPrompt`：保留字段，写入 `constitutionMigratedAt` 后不再读取；设置页改为"打开 SOUL.md"按钮。
4. **默认值**：新装改为 `economy`；老用户不静默改，在面板内显示一次横幅，一键切换。
5. 文档：重写 README §04（中英同步），修正 `injectedContext.ts` 的过时注释。

## 8. 架构落点

| 位置 | 内容 |
| --- | --- |
| `src/core/constitution/ConstitutionStore.ts` | 读写三文件、预算、截断、哈希、快照 |
| `src/core/constitution/buildConstitutionBlock.ts` | 纯函数：快照 → `<agent_constitution>` 文本 |
| `src/core/constitution/correctionDetector.ts` | 纯函数：用户消息 → 候选规则（多语言规则表） |
| `src/core/constitution/dailyLog.ts` | 纯函数：回合元数据 → 日志段落 |
| `src/core/context/ambientDedupe.ts` | 会话级哈希去重 |
| `src/providers/*/capabilities.ts` | 新增 `constitutionDelivery` |
| `src/providers/*/runtime/` | 各自实现投递；删除每回合 `getMemoryInjectionText()` 前置 |
| `tests/unit/core/constitution/**` | 镜像测试；每个 provider 的编码器加快照断言 |

反馈一律走 `feedbackBus`；文案一律走 i18n key。

## 9. 待拍板

| # | 问题 | 选项 | 建议 |
| --- | --- | --- | --- |
| 1 | 文件夹 | 可见 `Agent/` / 隐藏 `.claudian-plus/agent/` / 自定义 | 可见 `Agent/`，可改 |
| 2 | 作用域 | 每个库一套 / 跨库共享一套 / SOUL 跨库 + RULES、MEMORY 每库 | SOUL 跨库，RULES 与 MEMORY 每库 |
| 3 | 记忆写入 | 自动 + 撤销（现状） / 先审后写 | 保持自动 + 撤销 |
| 4 | 新装默认 economy | 是 / 首启让用户选 | 是 |
| 5 | 每日日志默认 | 开 / 关 | 关（零 token，但会往库里写文件） |
| 6 | 文件名 | `RULES.md` / `WORKSPACE.md` / 其他 | `RULES.md` |

## 10. 分阶段

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| **P0 止血** | ① 环境上下文去重 ② 记忆说明与全文改为会话起点注入一次 ③ 新装默认 economy | **已落地**：未变化回合固定开销 ≤ 200 字符；economy 下自动模型调用 = 0 |
| **P1 三文件** | `ConstitutionStore` + `open-agent-constitution` 迁移 + 5 个 `system-prompt` / `first-turn` provider 的投递 | **已落地**：快照测试覆盖 Claude / Codex / OpenCode / Pi / Kimi |
| **P2 补齐** | Antigravity / DSH 投递；`correctionDetector` 纠正识别；每日日志 | **部分落地**：全 7 家 Provider（含 Antigravity `first-turn` 与 DSH `persona-config`）+ `correctionDetector` 已落地；每日日志待排期 |
| **P3 账目与回顾** | 账目 UI；周回顾按钮；可选原生文件编译 | 待排期（三阶段后续迭代） |

P0 不依赖第 9 节的任何决定，可以立刻开工。
