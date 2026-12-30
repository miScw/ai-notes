---
title: "PR Guard Agent（第一阶段）：多 Agent 协作 + Orca 编排单日构建 MVP"
summary: "记录如何借助多角色 Agent 协作与 Orca 多 Worktree 隔离管理，在一天内从 0 到 1 交付具备只读 MCP 隔离、三路并行审查、人工审批挂起与 Web 审计台的自动化 PR 审查系统。"
category: "项目实战"
tags: [Multi-Agent, Orca, MCP, PR审查, Pydantic, Worktree]
updated: 2026-12-30
---

# PR Guard Agent（第一阶段）：多 Agent 协作 + Orca 编排单日构建 MVP

> 摘要：本文是 **PR Guard Agent 项目实战系列（第一阶段）**，记录如何通过 **多角色 Agent 协作 + Orca 多 Worktree 隔离管理**，在单日内（约 8 小时）从 0 到 1 交付一个本地可运行的自动化 PR 代码审查与风险拦截系统，涵盖契约冻结、多路并行开发、3B 进程级只读 MCP 隔离、LiteLLM 网关实战联调与零构建 Web 审计审批台。
>
> 适合读者：了解 Git 工作流、Python 基础与大模型应用开发，想探索多 Agent 并行工程落地方法的开发者。  
> 系列结构：
> - **第一阶段（本文）**：多 Agent + Orca 单日构建 MVP（架构契约、只读 MCP、三路并行审查、人工审批与 Web 审计台）
> - **第二阶段（规划中）**：离线黄金评测集（`evals/`）、多语言静态检查与独立打包分发
>
> 更新日期：2026-12-30

## 核心结论

- **双层多 Agent 架构是单日交付的关键**：开发态借助 **Orca 多 Worktree 隔离**让多个专职 Agent 并行编码、独立 QA 验收；运行态则通过 `SecurityAgent`、`ArchitectureAgent`、`PerformanceAgent` 三路并发审查，把单次 PR 审查耗时压缩到单路 LLM 延迟级别（实测约 4.6 秒）。
- **多 Agent 并行不冲突的前提是“契约前置 + 权限分级”**：先由规划 Agent 在只读状态下冻结 Pydantic v2 Schema、工具接口和文件禁区，再派发多路 Worker 各自独占文件开发，才能做到“合入即通过”。
- **只读安全不能靠 Prompt 约束，必须靠进程边界兜底**：将代码 diff、上下文检索和静态检查放进独立只读 MCP `stdio` 子进程（3B 隔离），并把所有仓库文本标记为不可信数据，防止 Prompt 注入越权。
- **主要代价与边界**：第一阶段优先跑通本地单机闭环，静态检查聚焦 Python（`ruff --no-fix`），非 Python 仓库自动跳过静态扫描并保留 LLM 与高风险规则审查；暂不包含分布式审批服务与自动合码权限。

## 问题背景

日常研发中，人工 Code Review 容易面临三个痛点：
1. **低级问题占精力**：风格、语法、显而易见的漏洞消耗审查者注意力，挤占了对安全、架构和性能隐患的深挖时间。
2. **高风险改动难兜底**：涉及鉴权逻辑、数据库迁移脚本、敏感配置（如 `.env*`、密钥文件）的改动一旦漏看，线上风险极高，需要强制拦截并留存人工审批凭证。
3. **直接让大模型接触仓库存在安全隐患**：如果审查 Agent 拥有本地文件写权限或随意执行仓库脚本，恶意的 PR 描述或代码注释可能触发 Prompt 注入，导致篡改分支或泄漏敏感信息。

为此，我们设计并构建了 `pr-guard-agent`：先用确定性规则与只读静态检查过滤低级问题，再由 3 个专职审查 Agent 并行分析安全、架构与性能风险，遇到 `CRITICAL` 或高风险改动自动挂起等待人工确认。

## 架构与协作机制

### 1. 开发态：多 Agent 分工 + Orca 多 Worktree 管理

要让多个开发 Agent 同时推进而不互相踩踏，我们在开工前先由 **规划 Agent（Architect）** 在 `main` 分支全程只读完成契约设计，确立了三项核心基线（`1A + 2A + 3B`）：

| 决策项 | 选型 | 落地方式 |
| --- | --- | --- |
| 编排与挂起（1A） | 纯 Python `asyncio` + 本地 JSON Checkpoint | 零重型编排框架，挂起状态原子落盘到 `.pr-guard/checkpoints/`，CLI 与 Web 共享恢复 |
| 静态检查范围（2A） | 首期聚焦 Python（`ruff --no-fix`） | 可选 `bandit` / `semgrep` 缺失时自动降级，非 Python 仓库优雅跳过静态扫描 |
| 工具隔离方式（3B） | 强制独立 MCP `stdio` 子进程 | `agents/` 与 `workflows/` 严禁直接导入本地工具实现，统一走 `ReadOnlyMcpClient` 协议 |

基于冻结契约，仓库文件按修改权限划分为三层：
- **一级禁区（Frozen）**：`docs/architecture.md`、`AGENTS.md`、`pyproject.toml`、`src/schemas/*`、`src/agents/base.py`。定稿后 Worker 不得私自修改，缺字段须走最小变更提案。
- **二级受控区（Integrator-Only）**：`src/tools/{_sandbox,mcp_server,mcp_client}.py`、`src/workflows/pipeline.py`、`src/config.py`、`src/cli.py`，由集成阶段统一接线。
- **并行安全区（Worker 独占）**：每个工具、每个专职 Agent、风控门禁、Checkpoint 各自独占 1 个实现文件 + 1 个对应单测文件。

随后借助 **Orca** 为每个角色创建独立 Git Worktree，按波次并行推进：

```text
Wave 0（基座冻结）
  └── 规划 Agent 冻结契约 → Bootstrap 落盘 schemas + base + _sandbox

Wave 1（多 Worktree 并行冲刺）
  ├── 工具组：feat/tool-git-context、feat/tool-static-linter
  ├── 审查组：wt-agent-security、wt-agent-architecture、wt-agent-performance
  └── 编排组：wt-workflow-risk-gate、wt-workflow-checkpoint

Wave 2（集成 + 独立 QA 验收）
  ├── wt-wave2-integration（MCP stdio 隔离 + pipeline + CLI + E2E）
  └── qa-verifier（独立验收，修复 Schema 透传、重试钳制与 CLI 提示缺陷）

扩展波次（前后端双路并行）
  ├── backend-audit-api（零依赖标准库 HTTP 审计与审批 API）
  └── frontend-audit-ui（零构建原生静态看板）
```

> **Orca Checkpoint 的真实兜底价值**：在 Wave 1 工具分支率先合入 `main` 后，测试发现缺失 Wave 0 基座模块——原因是基座 Worker 写完代码后尚未执行 `git commit`。借助 Orca 为每个会话轮次自动保存的 `refs/orca/checkpoints/...` 快照，我们无损找回了全部 11 个契约与沙箱文件并补提合入，零返工恢复了进度。

### 2. 运行态：分层架构与审批状态机

系统采用严格的单向无环分层（`schemas` ← `tools` ← `agents` ← `workflows` ← `cli / web`）：

```text
CLI / Git Hook / CI
        │
        ▼
  INITIALIZED ──► 启动单个只读 MCP stdio 子进程（Semaphore 限流并发）
        │
        ▼
  PRECHECK ─────► get_pr_diff + run_static_linter(--no-fix) + 高风险规则匹配
        │           ├── diff/MCP 失败 ──► FAILED (decision=ERROR, exit 1)
        │           └── 空/纯文档变更 ──► 跳过 LLM 直接进入 AGGREGATING
        ▼
  AGENT_REVIEW ─► asyncio.gather 三路并行：
        │           • SecurityAgent（注入 / 鉴权绕过 / 密钥泄露）
        │           • ArchitectureAgent（分层破坏 / 循环依赖 / 契约漂移）
        │           • PerformanceAgent（N+1 查询 / 阻塞 I/O / 内存热点）
        ▼
  AGGREGATING ──► 合并静态+规则+Agent结果 → 去重排序 → Pydantic 不变式校验
        │
        ├── 无 CRITICAL/HIGH ──► APPROVE (block_merge=false, exit 0)
        ├── 存在 HIGH ─────────► REQUEST_CHANGES (block_merge=true, exit 1)
        └── 存在 CRITICAL / 高风险规则 ──► BLOCK_PENDING_APPROVAL (exit 2)
                                              │
                                              ▼ 原子落盘 Checkpoint
                                       人工 CLI / Web 审批 (approve / reject)
                                              │
                                              ▼ 锁定终态、不可二次篡改
                                          COMPLETED
```

核心数据契约（`src/schemas/review.py`）使用 Pydantic v2 `ConfigDict(extra="forbid")` 强约束以下不变式：
- `ReviewIssue` 必须携带仓库相对路径、行号范围、`evidence`（可核查证据或缺失说明）与修复建议；
- `severity == CRITICAL` 时必须强制 `requires_human_approval = True`；
- `decision != APPROVE` 时必须强制 `block_merge = True`；
- 单个 Agent 超时、网络异常或输出 Schema 校验失败（最多重试 1 次）时，仅将该节点记为 `DEGRADED` 写入 `TraceSummary`，不丢失其余 Agent 与确定性检查结果。

## 工程实践与边界

### 1. 交付结果与测试覆盖（Python 3.12+，零重型框架依赖）

第一阶段最终合入 `main` 时，核心运行时仅依赖 `pydantic>=2.10,<3`（OpenAI 兼容 LLM 客户端、MCP JSON-RPC 2.0 `stdio` 通信、HTTP 审计服务均基于 Python 标准库实现）：
- **自动化测试**：**173/173 全绿**（约 5.7 秒），覆盖 Schema 不变式、沙箱路径防逃逸、3 个只读工具、3 个专职 Agent、风控门禁、原子 Checkpoint、3B 静态导入红线、真实 MCP `stdio` 子进程 E2E 以及前后端 API/静态资源测试。
- **静态检查**：`ruff check --no-fix` 0 告警。

### 2. 真实业务仓库与 LiteLLM 网关实战联调

完成主干合入后，我们直接接入了公司内部的真实 **Java / GitLab 业务仓库** 和 **LiteLLM Proxy** 网关进行端到端验证：
- **三路并发实测**：审查最近 5 次业务提交，3 个专职 Agent 各自耗时约 4.3–4.4 秒，整条流水线总耗时仅 **4.59 秒**，`degraded_nodes: []`（零降级），Java 文件自动跳过 Python `ruff` 扫描并顺利输出结构化报告。
- **性能反例验证**：在临时仓库构造 N+1 查库、`async` 协程同步阻塞 I/O 与 `O(N²)` 列表查重，验证了 `PerformanceAgent` 的自动定位与 `REQUEST_CHANGES` 拦截。
- **零构建 Web 审计台**：一行命令即可同时拉起后端 HTTP API 与前端静态看板，查看结构化问题证据、Trace 耗时与 Token 消耗，并直接点击 **Approve / Reject** 完成人工审批留痕：

```bash
# 1. 加载外置 LLM 配置（支持 OpenAI / DeepSeek / LiteLLM 等 OpenAI 兼容接口）
set -a && source ~/.config/pr-guard.env && set +a

# 2. 对任意本地 Git / GitLab / GitHub 仓库发起只读审查
python3 -m src.cli review \
  --repo /path/to/target-repo \
  --base-ref HEAD~5 --head-ref HEAD \
  --checkpoint-dir "$HOME/.pr-guard/target-repo"

# 3. 启动前后端一体化 Web 审计与审批台（默认 http://127.0.0.1:8765）
python3 -m src.web.server --repo "$HOME/.pr-guard/target-repo" --port 8765
```

### 3. 实战踩坑复盘

| 问题现象 | 根因定位 | 解决与规避方式 |
| --- | --- | --- |
| 工具分支合入后 `pytest` 报缺模块 | Wave 0 Worker 未执行 `git commit` | 通过 Orca 自动 Checkpoint 无损找回全部文件并补提合入 |
| 跨仓库首次审查报 `NOT_FOUND` | 目标企业仓库默认分支为 `master` 而非 `main` | 使用实际存在的 `base_ref`（如 `origin/master` 或 `HEAD~N`） |
| 3 个 Agent 全部优雅降级 | CLI 不自动读取 `.env` + 模型名末尾误带中文引号 `”` | 外置 `chmod 600` 配置文件，使用 `set -a && source` 加载并校验 `load_config()` |
| LiteLLM 返回 `HTTP 403` | 把 LiteLLM 的 **Key Alias** 误填成了 `PR_GUARD_LLM_MODEL` | 先请求 `/v1/models` 确认 Key 允许的真实模型 ID |

### 4. 当前边界与第二阶段预告

- **只读边界**：点击 Web 页面的“批准通过”或执行 CLI `approve`，只会将本地 Checkpoint 推进到 `COMPLETED` 并更新门禁决策（`block_merge`），**不会**自动执行 `git merge` / `git push` 或调用远端平台合并 PR；若报告中仍有未解决的 `HIGH` 级别缺陷，即便人工批准了高风险挂起项，决策仍保持 `REQUEST_CHANGES`。
- **第二阶段规划（待续）**：
  1. 建设 `evals/` 黄金评测集与离线打分脚本，量化多 Agent 审查的漏洞召回率与误报率；
  2. 完善 `pyproject.toml` 打包配置与 `[project.scripts]`，支持 `pipx` / `uv tool install` 全局分发；
  3. 扩展多语言静态扫描（Java / TypeScript / Go）与原生 GitLab MR API 拉取能力。

## 复习问题

1. 为什么多 Agent 并行开发前必须先冻结 `src/schemas/` 与接口协议，而不是边写边对齐？
2. 相比“在 Prompt 里告诉模型不要修改文件”，3B 独立只读 MCP `stdio` 子进程隔离多提供了哪些确定性保障？
3. 当单个专职审查 Agent 超时或返回非法 JSON 时，工作流为什么选择局部降级（`DEGRADED`）而不是直接让整次审查崩溃？
4. 为什么人工批准了 `CRITICAL` 高风险挂起项后，系统仍要检查是否存在剩余 `HIGH` 问题才决定是否解除 `block_merge`？

## 来源与延伸阅读

- 整理依据：`pr-guard-agent` 第一阶段架构契约、开发提交记录与多 Agent 联调复盘笔记。
- 相关笔记：[Agent 的工作闭环与三种运行模式](./01-agent-patterns.md)、[LLM 应用的常见故障与处理](./03-llm-reliability.md)。

---

[返回文章目录](../README.md)
