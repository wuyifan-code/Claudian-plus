# 带原文证据的课堂诊断

这是一个可选的 Claudian Plus 教学工作流示例。教师提供脱敏作答和量规，模型提出诊断与追问，本地脚本逐条检查引文，教师选定后再生成 Markdown 报告。可以将报告贴进 Obsidian，作为课堂讲评和课后复盘的底稿。

## 在 Claudian Plus 中使用

1. 从本示例复制整个 [`skill`](skill/) 目录，重命名为 `teaching-diagnosis`，保留其中的 `SKILL.md` 和 `scripts`。
   - Codex 会话放在库内 `.agents/skills/teaching-diagnosis/`，在输入框键入 `$teaching-diagnosis` 并选择技能。
   - Claude Code 会话放在库内 `.claude/skills/teaching-diagnosis/`，在输入框键入 `/teaching-diagnosis` 并选择技能。
   - 技能未出现在候选项时，可开启新会话刷新，或将 [`SKILL.md`](skill/SKILL.md) 中的任务指令与脱敏数据一起交给模型，再在终端执行相同的验证命令。其他提供商也可使用这个手动流程。
2. 新开对话，注明本次供分析的活动文件。例如「请只基于我提供的活动数据拟写诊断和追问，先给我看审核草稿」。发送前检查对话关联的笔记和数据。试用时可使用只放合成样例的独立库。调用模型时，提交的内容按所选提供商的配置处理。请先移除姓名、学号和其他可识别信息。
3. 审核量规、原句和追问是否相符，将决定保存成 `review.json`。将草稿中 `Review fingerprint` 后的值填入 `fingerprint`，把你同意采用的发现 ID 填入 `approvedFindingIds`。活动文件或诊断文件一旦改动，即使只调整排版，也需要重新生成草稿并审核。通过审核的报告输出到终端，教师可以自行贴入笔记。

## 在笔记里勾选要采纳的发现

`review-ui` 会在审核草稿末尾附加一个 `claudian-ui` 面板。下面的示例把输出保存到临时目录，不会覆盖库里的笔记。在本目录的 macOS 或 Linux 终端运行。

```sh
preview_dir=$(mktemp -d)
node skill/scripts/diagnosis.mjs review-ui fixtures/activity.json fixtures/proposals.json > "$preview_dir/Teaching Review.md"
```

把生成的 Markdown 粘贴到一篇新笔记，用启用了 Claudian Plus 的 Obsidian 在阅读视图打开。逐条核对证据后，勾选要采纳的发现，再点击面板里的 **Copy review decision**。按钮只把审核决定 JSON 放入剪贴板。将它粘贴到一个新的 `review.json`，并在运行 `approve` 时使用该文件的路径。也可以直接在终端用 `review`，自行填写审核决定。

## 用合成数据走一遍

需要 Node.js 24。在本目录打开终端后运行下面两条命令。第二条使用的是本示例随附的审核决定。因为数据是虚构的，这一步只演示流程。

```sh
node skill/scripts/diagnosis.mjs review fixtures/activity.json fixtures/proposals.json
node skill/scripts/diagnosis.mjs approve fixtures/activity.json fixtures/proposals.json fixtures/review.json
```

| 文件 | 内容 |
| --- | --- |
| [`activity.json`](fixtures/activity.json) | 活动名称、量规、各阶段脱敏作答。阶段包括 `initial`（初稿）、`revision`（修订）、`transfer`（迁移任务）。 |
| [`proposals.json`](fixtures/proposals.json) | 模型提出的诊断和追问。每条包含量规项 ID、作答 ID 和逐字引文。 |
| [`review.json`](fixtures/review.json) | 教师的审核指纹和采纳列表。列表为空时，报告中没有采纳的发现。 |

脚本只读取输入并输出 Markdown。证据引用会标出作答 ID、阶段和在该份作答文本内的行号。引文存在于原文中，只能说明这句话可以查到。证据是否支持诊断、追问是否适合学生，由教师判断。用于教学研究或比赛时，学生学习变化需要通过实际课堂实施、真实作答和一致量规来验证。

## 验证代码

从仓库根目录运行以下命令。测试使用合成作答，并调用仓库的原生界面解析器核对审核面板的输出。

```sh
node --test examples/teaching-diagnosis/tests/diagnosis.test.mjs
```
