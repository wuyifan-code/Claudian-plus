# Claudian Plus 体验打磨程序（3.2.7 → 3.2.20）

> **本目录是这十四个版本的唯一事实源。** 任何 AI 或人类接手，先读本文件，再读当前版本卡。
> 计划批准日期：2026-11-02；起始发布：3.2.6。

## 现在在哪

| 项 | 值 |
| --- | --- |
| 当前已发布 | **3.2.10**（2026-12-19；三文件宪法全 7 家投递、便携 Sidecar、工具栏渐进披露与信号格、右侧双栏与会话分区、设置页轻卡片改版、跨 Provider 称呼/提示词注入与记忆优先加固） |
| 基座收口 | **架构清创与上下文止血**（已落地：下线 `ObsidianMcpServer` 及 `.claude/mcp.json` 死端口自愈、清理 `three`/未实现 `dream` 空壳、全 7 家 Provider 会话级上下文去重、新装默认 `economy`） |
| 当前版本 | **3.2.10**（已发布；后续 UX 迭代待排期 3.2.11） |
| 状态 | 3.2.10 已完成全量门禁与发布打包 |
| 计划发布日 | 2026-12-19 |
| 下一版 | 3.2.11 |
| 总编排 | 3.2.7 – 3.2.20（含热修插队） |

## 30 秒接手（给任何 AI 平台）

1. 读 [`contract.md`](contract.md)——10 条红线，任何改动都不能破。
2. 打开当前版本卡 [`releases/3.2.10.md`](releases/3.2.10.md)——任务、验收、交付物。（已发版本 [`releases/3.2.9.md`](releases/3.2.9.md)、[`releases/3.2.8.md`](releases/3.2.8.md)、[`releases/3.2.7.md`](releases/3.2.7.md) 留作追溯。）
3. 按下面的[工作流](#工作流)执行：先写会红的测试或 checklist，再实现，再真机验收。
4. 完成一项就在版本卡勾一项；发版后更新[状态表](#现在在哪)、[`baseline.md`](baseline.md)、[`roadmap.md`](roadmap.md) 的状态列。
5. 不在本目录写实现细节；实现进代码、测试与 CHANGELOG。

> 换平台时，把这句话发给新的 AI 即可：
> 「读 `docs/ux/README.md`，按当前版本卡执行；先读 `docs/ux/contract.md`，再读 `docs/ux/roadmap.md` 里该版本的详案。」

## 文件地图

| 文件 | 作用 | 更新时机 |
| --- | --- | --- |
| [`roadmap.md`](roadmap.md) | 14 个版本的主题、排期、每版详案与状态 | 每版开始/结束时 |
| [`contract.md`](contract.md) | 10 条体验契约与判定方式 | 只在全体同意时改 |
| [`baseline.md`](baseline.md) | 实测基线、复测命令、ratchet 初始名单 | 每版发布后 |
| [`releases/3.2.10.md`](releases/3.2.10.md) | 当前版本执行卡（DoR/任务/验收/交付/发布记录） | 执行期间持续 |
| [`releases/3.2.9.md`](releases/3.2.9.md) | 上一版执行卡（社区审查合规热修，留作追溯） | 只读 |
| [`releases/3.2.8.md`](releases/3.2.8.md) | 历史版本执行卡（已完成，留作追溯） | 只读 |
| [`releases/3.2.7.md`](releases/3.2.7.md) | 历史版本执行卡（已完成，留作追溯） | 只读 |
| [`releases/_template.md`](releases/_template.md) | 新版本卡的模板 | 需要时复制 |
| [`backlog.md`](backlog.md) | 版本范围外冒出来的条目 | 随时 |
| [`../plans/2026-11-02-ux-polish-roadmap.md`](../plans/2026-11-02-ux-polish-roadmap.md) | 计划起点的时间点记录（指向本目录） | 不再更新 |

## 工作流

### 版本号

- 主线 3.2.7 → 3.2.20 共 14 个 patch；不切 3.3/4.0，不声明兼容性变化。
- 回归热修优先并入下一版；必须插队时占用下一个号，后续整体顺延。
- 每个 patch 的 CHANGELOG 仍写 `Added / Changed / Fixed`，中英双语同步。

### DoR（开始一个版本前）

- [ ] 版本卡里的验收已写成一条会红的测试，或一条 smoke checklist。
- [ ] 范围只含一个主题；范围外条目已进 `backlog.md`。
- [ ] 若有 schema/存储变更，兼容策略已写进版本卡（旧版本忽略未知字段、不回写会话元数据）。

### DoD（一个版本完成前）

- [ ] 红测试 → 最小实现 → 重构（TDD，遵循根目录 `AGENTS.md`）。
- [ ] `npm run typecheck && npm run lint && npm run test && npm run build` 全绿。
- [ ] `npm run test:architecture`、`npm run check:performance`、review-compliance 全绿。
- [ ] 真机走查：320 / 420 / 620px × 明暗主题，截图归档 `docs/smoke-results/<version>/`。
- [ ] 更新 `docs/smoke-checklist.md` 对应节并勾选。
- [ ] `CHANGELOG.md` + `CHANGELOG_ZH.md`；行为变化时同步 `README.md` + `README_ZH.md`。
- [ ] `npm version <x.y.z>` → `npm run build` → 同步到本地 vault → 重载 Obsidian 验收。
- [ ] 更新 `baseline.md` 数字与本文件状态表。

### 发布清单

```text
npm run typecheck && npm run lint && npm run test && npm run build
npm run test:architecture && npm run check:performance
npm version <version> --no-git-tag-version   # 或按仓库现有流程
node scripts/sync-vault.js
```

然后在 Obsidian 里重载插件，按版本卡的验收清单逐条勾选。

## 维护规则

1. **一版一主题。** 范围外的发现进 `backlog.md`，不夹带。
2. **基线只减不增。** `baseline.md` 里的计数是上限，不是参考值。
3. **不写实现细节。** 本目录只描述"做什么、怎么验收"；"怎么做"属于代码与测试。
4. **状态必须真实。** 未开始就写未开始；跳过就写跳过并说明原因。
5. **契约优先。** 如果某个需求与 `contract.md` 冲突，先改契约（需明确记录），再改实现。

## 决策记录

| 日期 | 决策 | 说明 |
| --- | --- | --- |
| 2026-11-02 | 版本号从 3.3.x 改为 3.2.7 起 | 用户拍板：这是 3.2 线的持续打磨，按补丁号发。 |
| 2026-11-02 | 只补外壳，不加功能面 | 7 个 provider / 54 个 GenUI 组件的表面已够，短板在反馈、导航、上手、文案、尺度。 |
| 2026-11-02 | 计划批准，先落文档与基线 | 3.2.7 代码从下一个工作轮开始。 |
| 2026-11-06 | **3.1.1「隐藏常驻标签条」继续有效** | 第一次修复试图把徽章行加回来，被用户当场否掉：他要的是"能切换、能关闭"的能力，不是那排常驻徽章。最终改为头部 chip + popover，标签条保持永久隐藏。 |
| 2026-11-06 | 标签可达并入 3.2.7，而非等到 3.2.8 | 是回归不是新功能，用户已在日常使用中受伤；3.2.8 只补键盘与计数。 |
| 2026-11-06 | 反馈总线按 `level` + `kind` 两轴建模 | level 管配色与播报礼貌级别，kind 管"必须带什么动作"，由单测约束对应关系。 |
| 2026-11-06 | 140 处 Notice 迁移与窗口修复同版交付 | 用户明确「不是说那 140 个地方就不修了，而是这两个问题要一起并入」。 |
| 2026-12-07 | 3.2.8 发布架构治理、CLI 状态卡与设置打磨；「首开与标签」顺延至 3.2.9 | 先把 12-01~12-03 的 22 个提交打包发版并清理分离 worktree；原 3.2.8 计划卡整体顺延至 `3.2.9.md`。 |
| 2026-12-11 | 3.2.9 合并 PR #16（笔记内嵌控件重启恢复）并全量对齐社区审查错误门禁；「首开与标签」顺延至 3.2.10 | 修复 `3.2.8` 社区目录阻断项、`vendor/*.js` 与 `eslint.config.mjs` 规则级别偏差、Linux CI 失败及 `@hono/node-server` 通告；合并 PR #16 并补防抖与刷盘；原 `3.2.9.md` 顺延至 `3.2.10.md`。 |
| 2026-12-12 | 3.2.9 剪枝并通用化 PR #17 为笔记原文引文核验与 `@Pick` 筛选能力后重发 | 去掉 PR #17 课堂专用目录与手动脚本流程，提炼出库级 `Quote` 原文核验行号跳转与 `@Pick(items, indexes)` 通用能力并合入 `3.2.9`。 |

## 总目标（一句话）

> 新人不看文档能发出第一句有用的话；任何一次失败都能在面板里看到原因、下一步和重试；用户的工作（草稿、位置、状态）不会丢。
