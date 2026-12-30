---
title: "PR Guard Agent（第一阶段）：用多 Agent + Orca 一天搭出代码审查系统"
summary: "记录如何用多角色 Agent 和 Orca 多 Worktree 管理，在一天内从零做出具备只读 MCP 隔离、三路并行审查和 Web 审批台的 PR 审查工具。"
category: "项目实战"
tags: [Multi-Agent, Orca, MCP, PR审查, Worktree]
updated: 2026-12-30
---

# PR Guard Agent（第一阶段）：用多 Agent + Orca 一天搭出代码审查系统

PR Guard Agent 是一个本地可运行的自动化 PR 代码审查与风险拦截工具。先跑确定性的静态检查和高风险规则，再让安全、架构、性能三个专职审查 Agent 并行分析 diff；遇到鉴权、数据库迁移、敏感配置或 `CRITICAL` 级问题时，直接挂起，等人工在 CLI 或 Web 审计台里确认后再决定是否放行。

这个项目分两个阶段来做：
- **第一阶段（本文）**：用多 Agent + Orca 把完整 MVP 和前后端审计台跑通。
- **第二阶段（计划中）**：补齐离线评测集（`evals/`）、多语言静态扫描和独立打包分发。

## 为什么用多 Agent + Orca 来做

常规写一个带工具隔离、多角色审查、状态机、CLI 和 Web 页面的项目，串行写下来很容易来回返工。这次我换了种方式，把开发过程拆成多个专职 Agent，用 **Orca** 给每个 Agent 分配独立的 Git Worktree 并行推进，早上 9 点建仓，下午 5 点前把前后端全部合入 `main`，最终跑通 **173 项自动测试**。

![多 Agent 与 Orca 多 Worktree 并行开发路线](./pr-guard-orca-collab.svg)

多 Agent 并行最怕互相改到同一个文件，或者字段名各写各的、合并时全炸。实际跑下来，靠三条土办法把冲突压到了零：

1. **先让规划 Agent 冻结契约，不急着写业务代码。** 开工前先在 `main` 上只读规划，把三件事拍板写进 `docs/architecture.md`：纯 Python `asyncio` + 本地 JSON Checkpoint（不引重型编排框架）、首期静态检查聚焦 Python `ruff --no-fix`、所有工具必须走独立 MCP `stdio` 子进程隔离。随后把 `src/schemas/` 和 `src/agents/base.py` 设为冻结区，后面的开发 Agent 只读不改。
2. **文件边界切干净，一个 Worktree 只碰自己的文件。** 静态工具、三个审查 Agent、风控门禁、Checkpoint 各自独占 1 个实现文件和 1 个测试文件。像 `pipeline.py`、`cli.py`、`mcp_server.py` 这种装配文件，留到 Wave 2 集成 Agent 统一接线。
3. **留一个独立的 QA Agent 做验收。** 集成跑通后，我没有直接收尾，而是单独开了一个 `qa-verifier` Worktree 做端到端核查，结果真揪出 3 处隐蔽问题：`PerformanceAgent` 的 JSON Schema 没透传给 HTTP 客户端、Agent 重试次数没做上限钳制、以及 CLI 指定 `--checkpoint-dir` 后打印的审批恢复命令路径不对。

中间还遇到一个真实小插曲：Wave 1 的两个工具分支先合进了 `main`，一跑测试却报缺少 `src.schemas.mcp_tools`。排查发现负责 Wave 0 基座的那个 Agent 写完代码后没来得及 `git commit`。好在 Orca 每个轮次都会自动存一份 `refs/orca/checkpoints/...` 快照，直接从 checkpoint 把那 11 个基础契约和沙箱文件无损捞了回来，合入后 62 个测试立刻全绿。

## 系统跑起来长什么样

运行态同样是多 Agent 结构，只是把安全边界放到了进程层，而不是靠提示词去“劝”模型不要乱改文件。

![运行态审查流水线与 3B 只读进程隔离](./pr-guard-runtime-flow.svg)

整个审查分三步：
- **先过滤**：`get_pr_diff` 拿到变更，Python 文件跑 `ruff --no-fix`，同时用正则规则扫一遍鉴权、数据库迁移、`.env` / 密钥类敏感路径。空变更或纯文档变更直接跳过大模型。
- **再并行审**：`SecurityAgent`、`ArchitectureAgent`、`PerformanceAgent` 通过 `asyncio.gather` 同时跑。它们不能直接读盘或调 `subprocess`，要查上下文必须通过 `ReadOnlyMcpClient` 去请求独立的只读 MCP `stdio` 子进程；所有路径都会过一遍 `_sandbox.py` 校验，屏蔽符号链接逃逸和 `.env` / `.pem` / `.key` / `.git`。
- **最后汇总和挂起**：合并所有结果并去重排序。存在 `HIGH` 直接拦截（退出码 `1`）；命中 `CRITICAL` 或高风险规则就返回退出码 `2`，把完整报告原子写进 `.pr-guard/checkpoints/`，等人工处理。

如果某个 Agent 超时、接口报错或者返回的 JSON 过不了 Pydantic 校验（最多重试 1 次），工作流不会整条崩溃，而是把该节点标成 `DEGRADED` 记在 `TraceSummary` 里，把其余正常节点和静态检查结果照常输出。

## 真实仓库联调与踩过的坑

代码写完后，我拿自己平时维护的一个真实 Java / GitLab 业务仓库，连上本地 LiteLLM 网关直接跑了一轮端到端联调：

- 审查最近 5 次业务提交，三个审查 Agent 各自耗时在 4.3 到 4.4 秒之间，整条流水线总耗时 **4.59 秒**，确认并行确实生效，没有节点降级。因为变更的是 Java 文件，`ruff` 自动跳过，不影响三个 LLM 节点给出结论。
- 又在临时仓库里专门塞了 N+1 查库、`async` 函数里调同步 `time.sleep` / `urllib`、循环里用 `list` 做 `O(N²)` 去重三个反例，验证了 `PerformanceAgent` 能准确指出行号和修复建议并把合并拦下来。

联调时踩了三个很实在的坑，顺手记下来：

| 现象 | 原因 | 处理方式 |
| --- | --- | --- |
| 第一次审业务仓库报 `NOT_FOUND` | 仓库默认分支是 `master` 而不是 `main` | 改传 `--base-ref HEAD~5 --head-ref HEAD` 或 `origin/master` |
| 三个 Agent 全部降级 | CLI 不会自动加载 `.env`，加上模型名末尾误粘了个中文引号 `”` | 外置 `~/.config/pr-guard.env`（`chmod 600`），运行前 `source` 加载并用 `load_config()` 检查 |
| 网关 60ms 直接返回 `HTTP 403` | 把 LiteLLM 的 **Key 别名** 填成了模型名 | 先请求 `/v1/models` 确认 Key 实际有权限的模型 ID |

## 零构建的前后端审计台

最后花了不到一小时，用两个并行 Agent 补了一套本地 Web 审计和审批界面：后端基于 Python 标准库 `ThreadingHTTPServer`，前端是纯静态 HTML / CSS / JS，不需要装 Node 或做打包。一条命令就能同时拉起前后端：

```bash
# 加载 LLM 配置（支持 OpenAI / DeepSeek / LiteLLM 等兼容接口）
set -a && source ~/.config/pr-guard.env && set +a

# 1) 对任意本地 Git / GitLab 仓库跑审查
python3 -m src.cli review \
  --repo /path/to/target-repo \
  --base-ref HEAD~5 --head-ref HEAD \
  --checkpoint-dir "$HOME/.pr-guard/target-repo"

# 2) 启动 Web 审计台查看报告与审批（http://127.0.0.1:8765）
python3 -m src.web.server --repo "$HOME/.pr-guard/target-repo" --port 8765
```

这里有一个很明确的边界：在页面上点“批准通过”，只会把本地 Checkpoint 从 `PENDING` 推进到终态 `COMPLETED`，记下审批人、时间和意见并重新计算 `block_merge`（如果报告里还有未解决的 `HIGH` 级问题，依然不会放行）。它**不会**自动执行 `git merge` 或去远端平台合代码，整个工具始终保持只读。

## 当前覆盖与第二阶段计划

第一阶段合入 `main` 后，核心运行时只依赖 `pydantic>=2.10`，全量回归 **173 项测试通过**（约 5.7 秒），`ruff check --no-fix` 零告警。

第二阶段打算补齐三块：
1. 在预留的 `evals/` 目录建立一批带真实缺陷和误报陷阱的样本，持续量化审查的召回率和误报率。
2. 补全 `pyproject.toml` 的打包和命令行入口配置，做成可直接全局安装的独立工具。
3. 补上 Java / TypeScript / Go 的只读静态扫描，以及按需接入原生 GitLab MR API。

---

[返回文章目录](../README.md)
