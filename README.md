# AI 工程学习笔记

从 Obsidian 学习笔记整理的公开阅读版，关注 Agent、RAG、大模型应用与 AI 项目工程。

适合已经了解大模型基本概念、希望建立工程知识框架的开发者。可以按下面的顺序阅读，也可以直接选择主题。

## 文章目录

| 顺序 | 文章 | 分类 | 阅读重点 |
| --- | --- | --- | --- |
| 01 | [Agent 的工作闭环与三种运行模式](articles/01-agent-patterns.md) | Agent 基础 | ReAct、计划执行、反思与终止条件 |
| 02 | [RAG 混合检索：从召回到评估](articles/02-rag-retrieval.md) | RAG | BM25、向量检索、RRF、重排与指标 |
| 03 | [LLM 应用的常见故障与处理](articles/03-llm-reliability.md) | 工程实践 | 结构化输出、超时、重试、降级与循环检测 |
| 04 | [Agent 的上下文与记忆管理](articles/04-agent-memory.md) | Agent 工程 | 短期状态、长期经验、流程与记忆路由 |
| 05 | [数字孪生与供应链 Demo](articles/05-digital-twin-supply-chain.md) | 项目实战 | 本地 Demo、实操视频、模拟终端与业务走通 |
| 06 | [SQL Genius：可治理的 AI 问数平台](articles/06-sql-genius-chatbi.md) | 项目实战 | 双路径问数、SQL 权限与执行证据 |
| 07 | [Orca 本地多 Agent 协同编程探索手记](articles/08-orca-multi-agent-dev.md) | 项目实战 | Worktree 隔离、异构 Agent 混编、QA 熔断与发布分支治理 |
| 08 | [PR Guard Agent（第一阶段）：多 Agent + Orca 单日构建 MVP](articles/07-pr-guard-agent-phase1.md) | 项目实战 | 多 Agent 协作、Orca 多 Worktree、3B 只读 MCP 与人工审批台 |

## 关于这些笔记

文章整理自个人 Obsidian 文库「Ai见闻」，合并了重复内容，修正术语并补充阅读结构。它们是学习总结；涉及具体框架 API 和版本行为时，应结合对应版本的官方文档验证。

原始网页剪藏不作全文转载；相关来源在文章末尾注明。引用材料的权利归原作者所有。本仓库暂未授予统一的开放许可，公开阅读不代表可任意转载。

整理日期：2026-12-30。
