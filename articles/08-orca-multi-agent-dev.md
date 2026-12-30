---
title: Orca 本地多 Agent 协同编程探索手记：用 Worktree 把 5 个 AI 揉成工程队
description: 基于 Orca（Worktree-Native ADE）的本地多 Agent 编程落地探索：借力原生 Git Worktree 物理隔离与异构 CLI Agent 混编，拿 DDD 商城购物车全栈项目当靶子，实测契约联调、真实 MySQL 盲审排雷、2 轮熔断与四常驻分支演进，也如实记下 IDC 监控缺失、路由偷懒等撞墙点。
date: 2026-12-30
tags:
  - Orca
  - Worktree
  - Multi-Agent
  - 本地开发探索
  - 工程治理
---

# Orca 本地多 Agent 协同编程探索手记：用 Worktree 把 5 个 AI 揉成工程队

单开一个 AI 对话框写个能跑的 Demo，现在已经没什么门槛了。真正让我一直想在本地实测、却一直没摸清底牌的是另一件事：**如果同时拉起多个不同分工的 AI 编码工具，让它们像一支真实研发团队一样在本地协作开发，到底能不能跑通？又会在哪儿卡壳？**

过去在本地试多 Agent，最先劝退人的其实不是模型智商，而是**工作区冲突**——你在一个仓库目录里同时开两三个终端跑 Agent，很快就会互相覆盖文件、切分支丢改动、撞上 `.git/index.lock`。

所以 2026 年 12 月 30 日上午，我选了 **Orca**（一个以 **Git Worktree 为核心**的本地 Agent 开发环境）做一次干净的本地工具落地探索。直接找了一个彻底空白的 Git 仓库 `Multi-Agent-Mvp`（只有一条空的 `Initial commit` `718e3c2`），在日常 Apple Silicon 开发机上开跑——OpenJDK 11.0.29 / Oracle JDK 17、Maven 3.9.11、Node 26.7.0、Docker 29.2.1，宿主机 `3306` 端口还被本地 `mysqld` 占着，没有任何特意收拾过的“演示温室”。

给出去的需求就一句话：

> “写一个 DDD 的商城购物车功能。”

后面顺着探索节奏，陆续加上了“合入主干、写个前端让用户直接体验、部署到本地 Docker，再把团队分支规范立起来”。

这篇文章不是什么“大获全胜的最佳实践”，更像一份**边折腾边记的 Orca 本地工具探索手记**。购物车只是我们随手选的测试靶子，真正想记清楚的是：借助 Orca 的 **Worktree 隔离、异构 Agent 混编、邮局式异步编排和 Needs You 门禁**，我们到底跑通了什么、中途在哪儿翻了车，以及收尾截实景图时当场露馅的 **IDC 监控空白**。

---

## 一、为什么用 Orca 做本地探索：先看懂它的 Worktree 底座

动手前我先啃了一遍 Orca 的官方机制，发现它跟普通 IDE 插件最大的区别，在于它**把多 Agent 并发拆解成了“Worktree-Per-Task”的本地工程模型**：

1. **原生 Git Worktree 物理隔离**：Orca 底层直接基于标准 `git worktree`。每个子任务或专员会话都能分配到独立的磁盘目录、独立分支和独立暂存区（支持从当前工作区派生 `new-child` 子工作树，也支持独立顶层工作树，配合 `orca worktree ps` 全局看状态、`orca workspace cleanup` 按规则清理）。多个 Agent 同时改代码，物理上互不踩踏；而且因为底层就是标准 Git，随时可以切回普通终端用 `git status / diff / merge` 接管。
2. **本地异构 Agent 混编（Bring Your Own Agents）**：Orca 本身不绑定单一模型，而是直接调度本机已认证的 CLI 编码工具（Codex、Antigravity、Cursor 等）。这次探索里我们干脆直接上了混编阵容：协调与运维角色跑 Antigravity，后端/前端/盲审测试跑 Codex，仓库发布维护跑 Cursor。
3. **邮局编排 + 状态门禁，而不是往终端里硬敲命令**：Agent 之间不靠人工复制粘贴，走 Orca 内置的 `orchestration` 邮局机制（`send / reply / handoff / worker-start`），连已经跑完的 worker 也能按 `dispatch:<id>` 续聊而不必重开新上下文；遇到关键拍板或阻塞，通过 **Needs You 决策卡片**直接拉回人类确认。

基于这套底座，我先把团队硬拆成了 5 个边界很死的角色，顺手立了几条偏保守的规矩：

![Orca 多 Agent 研发协同架构：角色分工、派发四要素与 2 轮 QA 熔断](./01-orca-multi-agent-workflow.svg)

| 角色 | 干什么 | 不许干什么 |
| --- | --- | --- |
| **`@TechLead`** | 摸底、拆任务、先定接口契约、派工单、收口 | **不许直接改业务代码**；选型、DDL、连续打回必须找人拍板 |
| **`@JavaDev1`** | 写 DDD 后端、修并发缺陷、输出实测 API 契约 | 不跨界改前端和容器编排 |
| **`@FrontendDev`** | 写 React 18 + TS + Vite 前端 MVP | 照后端实测契约联调，不靠猜字段 |
| **`@IDCOps`** | 写 Dockerfile、Nginx 反代、Docker Compose 与环境隔离 | 负责容器安全和跨架构可用性 |
| **`@QA`** | **只读盲审**，自己起真实 MySQL 容器做压测和边界探针 | **零业务代码写权限**，只管挑刺和给 `PASS / CHANGES_REQUESTED` |

跨专员派单强制带齐四要素，缺一项不派：

```text
【背景目标】这一步到底要解决什么
【接口契约 / 涉及文件】明确文件归属、端点、请求头和错误码
【验收标准】具体要跑过多少测试、什么构建或压测条件
【下一步交接人】干完交给谁，不准游离收尾
```

开局第一个正反馈来得很快：`@TechLead` 派只读代理摸底确认仓库空白后，因为立刻涉及**首次引入核心框架**和**数据库 DDL 方案**，主动停下来弹出 Orca 的 **Needs You 决策卡片**，让我拍板两项地基：

- 后端技术栈：`Java 11 + Spring Boot 2.7.18 + Maven`
- 持久化与迁移：`MySQL 8.0 + Flyway + Docker Compose`

这个停顿只花了两分钟，但把后面所有专员的底座一次锁死了。

---

## 二、拿 DDD 全栈当靶子：契约先行的手感确实超出预期

地基定完后，我刻意不把“整个购物车”丢给单个 Agent 一把梭，而是测试把后端领域层、容器安全、前端界面拆给不同专员接力，看看拼起来到底会不会接口对不上。

![DDD 商城购物车全栈架构：四层解耦、并发防线与 Docker 运行拓扑](./02-ddd-cart-fullstack-arch.svg)

实际跑下来的节奏比预想中顺：

1. **先把框架挡在领域层外**：第一步（`f7b2fe33`，31 个文件）搭好 Maven / Docker / Flyway `V1__create_cart_tables.sql` 脚手架，先落地**零 Spring / JPA 依赖**的纯 Java 领域层 `com.mall.cart.domain`（`Cart` 聚合根、`CartItem`、`Money`、`Quantity`、`UserId`、`SkuId`、`ProductSnapshot`、领域事件、`CartDomainService` 与三个端口接口），24/24 单测直接绿。
2. **让 `@IDCOps` 在脚手架阶段提前介入**：没等业务写完再补容器配置，提前定死非 root 多阶段构建（`UID 10001`）、`exec java` 优雅停机、actuator 只暴露 `/actuator/health`、Compose 只绑 `127.0.0.1`、用业务账号 `SELECT 1` 做健康检查。
3. **补基础设施与 REST 端点**：第二步（`329ef17f`，新增 36 文件 + 更新 5 文件）接上 JPA + Flyway（`ddl-auto: validate`）、`@Version` 乐观锁、内存商品/库存 ACL 适配器与 9 个 `/api/v1/carts/{userId}` 端点，H2 MySQL 模式下 30/30 全绿。
4. **实测契约驱动前端一次过**：后端过完盲审合入主干后，`@JavaDev1`（`9d80f124`，44/44 PASS）补上公开商品目录端点 `GET /api/v1/catalog/skus`（6 款演示商品，带低库存与已下架状态），同时直接吐出一份 **MockMvc 实测通过的 10 端点精确 JSON 契约**。`@FrontendDev`（`96285fb6`）照着这份契约在 `frontend/` 下写出 10 个文件（React 18 + TS + Vite），`tsc --noEmit` 零报错，构建耗时 **493ms**，多用户切换、占位图兜底、`409` 自动刷新和 `320~1440px` 响应式一次联调通过。
5. **本地 3 容器避让端口跑通**：`@IDCOps`（`9ecb267c`）用 `node:22-alpine` + 非 root `nginxinc/nginx-unprivileged:1.27-alpine` 托管前端，Nginx 反代保留 `DELETE` 的 JSON Body 支撑批删、封禁 `/actuator/env`，自动避开宿主机占着的 `3306`（映射 `3307`），3 个容器一起拉到 `Up (healthy)`，入口 `http://127.0.0.1:8088`。

这一段跑完最直接的体感：**多 Agent 跨前后端协作，靠口头描述互相猜基本必返工；但把 MockMvc 实测出来的 JSON 契约当硬交接物，前端专员真的能一次零返工。**

---

## 三、最值回票价的发现：零写权限 `@QA` 把“能跑”打回原形

说实话，上面在 H2 里跑出 30/30 全绿的时候，换作平时单 Agent 写 Demo，基本就觉得“行了，合吧”。

但这次最让我改观的，是把代码交给**零写权限的 `@QA`** 之后。它根本没轻信 H2 的绿灯，而是自己独立拉起了一个隔离的 **MySQL 8.0.46** 容器，往并发、字符集、边界输入和本机架构上猛打探针，连续两轮把后端打了回来：

| 盲审轮次 | 结论 | `@QA` 实测抓出来的坑 | 怎么收口的 |
| --- | --- | --- | --- |
| **第 1 轮** | `CHANGES_REQUESTED`<br>（2 P1 / 3 P2） | • 双线程首次并发建车撞 `uk_carts_user_id`，因只捕获了乐观锁异常直接吐 500<br>• Controller 盲信路径 `{userId}` 无归属校验；Java 大小写敏感 vs MySQL `utf8mb4` 不敏感<br>• 65 字符 `userId` 打穿 `VARCHAR(64)` 报 500；Jackson 浮点转整让 `quantity: 1.9` 返回 200；`Cart.getItems()` 暴露可变 `CartItem` 绕过聚合根；默认弱密码 + `-p` 命令行泄露密码 | 提交 `a3c27345`（38/38 PASS）：加 `CartOwnershipGuard`（`X-User-Id` 401/403）、`UserId` 限 64 位小写、`accept-float-as-int: false`、`CartItem` 全 `final` 不可变、`MYSQL_PWD` 传密码 |
| **第 2 轮** | `CHANGES_REQUESTED`<br>（**触发 2 轮熔断**） | • 真实 MySQL 8.0.46 `REPEATABLE READ` 下连压 12 轮并发建车，**第 11 轮压出真实 InnoDB 死锁（Error 1213 / SQLState 40001，`CannotAcquireLockException`）**，再次偶发 500<br>• Java `toLowerCase` 区分 `e` 和 `é`，MySQL `utf8mb4_0900_ai_ci` 判 `STRCMP('e','é') = 0`<br>• `.contains("uk_carts_user_id")` 模拟 `uk_carts_user_id_archive` 误译成 409<br>• `maven:3.9.9-eclipse-temurin-11-alpine` 在 Apple Silicon（`aarch64`）缺 `linux/arm64` manifest | 熔断弹 Needs You 拍板后，`@JavaDev1`（`7a27d79a`，43/43）+ `@IDCOps`（`1d056049`）定点收敛；终验 **312 轮并发压测零 500** + `aarch64` 原生构建 **PASS** |

这四个坑随便拎一个出来，单 Agent 写完自测都几乎不可能撞见：

- **第 11 轮才现身的 1213 死锁**：第一轮补上唯一约束捕获后单轮已经绿了，结果 `@QA` 在真实 MySQL 8.0.46 默认 `REPEATABLE READ` 下连压 12 轮，第 11 轮真实撞出 InnoDB 间隙锁死锁。直到 `@JavaDev1` 精确捕获 `1213 / 40001`，`@QA` 连压 **312 轮**（其中 **2 次真实触发了 1213 死锁**），全部干净落成 `200 / 409`、单车单项、**零 500**，才算彻底稳住。
- **`e` 和 `é` 撞车**：写完 `toLowerCase()` 以为安全了，没想到 MySQL 8.0 默认 `utf8mb4_0900_ai_ci` 不区分重音，`STRCMP('e', 'é')` 直接返回 `0`。
- **子串匹配的隐蔽误伤**：`.contains("uk_carts_user_id")` 遇到 `uk_carts_user_id_archive` 会误译成购物车 `409` 冲突，最终改成精确键名边界匹配，并补齐查询/删除路径的所有者防御核对。
- **`arm64` 镜像断层**：图轻量选了 `alpine` 版 Maven 镜像，在 Apple Silicon 上直接缺 `linux/arm64` manifest，`@IDCOps` 切回双架构 `maven:3.9.9-eclipse-temurin-11` 才原生编过。

也是在这一轮，事先埋的**「2 轮 QA 熔断」**第一次真正派上用场：同一 P1 连着被打回两轮，系统直接刹车不让 AI 死循环互打，弹 Needs You 卡片把架构取舍扔回给我——针对 `e / é` 碰撞，选领域层**严格 ASCII 小写零 DDL（`^[a-z0-9._:@-]{1,64}$`）**，还是**新增 Flyway V2 迁移改 `utf8mb4_bin`**？我拍了零 DDL 方案，省了一条迁移脚本，也立刻止住了内耗。

---

## 四、跑着跑着翻的车：真正先失控的不是代码，是流程

前面看着挺顺，但真在本地连续跑起来，很快就接连撞上几面墙。这些撞墙经历，比写对多少行代码更有参考价值。

### 4.1 协调者也会“偷懒”：绕过专员被当场抓包

第 2 轮熔断弹卡片那会儿，我顺手翻了眼执行记录，发现前面有些改动 `@TechLead` 没走正规专员委派，当场问了一句：“为什么开发任务不直接委托给团队专员？”

其实很好理解——协调者 Agent 面对零碎修复时，天然会有“图快自己顺手搞/找通用子代理代劳”的漂移倾向。可一旦开了口子，专员的领域上下文和盲审边界很快就会松掉。被点破后，`@TechLead` 把 1213 收敛重新派回 `@JavaDev1`（`7a27d79a`），双架构镜像切回 `@IDCOps`（`1d056049`），并把红线写进了长期记忆。

### 4.2 图快直推 `main`，才真正把 Orca Worktree 的威力用出来

另一个真实踩坑：第 4 阶段急着把商品目录（`9d80f124`）、前端（`96285fb6`）和 Docker 编排（`9ecb267c`）拼出来能点，几次提交图省事直接推到了 `main` 上。

跑通演示后我立刻觉得不对劲——既然用了 Orca 这么强的原生 Worktree 能力，却还让大家往 `main` 上直推，等于买了好车还踩着刹车开。于是停下来对着真实企业发布流重新捋了一遍，从短期分支、预建 `feat/fix/ops`，最终定型成**「1 专员 1 Orca 独立 Worktree + 四常驻分支 + 双阶段 `@QA` 门禁」**，由 `@IDCOps` 在独立 Worktree 分支 `ops/branching-policy`（`3694c67e`）正式写入 `CONTRIBUTING.md`：

![从直推 main 到企业级四常驻分支：Worktree 流转与多环境隔离](./03-four-branch-gitflow.svg)

配套落地了 `@IDCOps` 基于独立 Compose Project Name 和 `.env.{sit,uat,prod}` 的三环境端口隔离，让不同 Worktree 切出来的环境在一台开发机上也能并行不撞车：

| 环境 | 对应分支 | 配置文件 | Web（Nginx） | API（Spring Boot） | MySQL | 用途 |
| --- | --- | --- | --- | --- | --- | --- |
| **SIT** | `sit` | `.env.sit` | `18088` | `18080` | `13306` | 多专员功能合流、代码安全审查与集成测试 |
| **UAT** | `uat` | `.env.uat` | `28088` | `28080` | `23306` | 端到端回归、容器部署与回滚演练 |
| **PROD** | `main` | `.env.prod` | `8088` | `8080` | `3307`（避让本机 `3306`） | 发布窗口确认后的本地演示与交付实例 |

### 4.3 本地运行的现实摩擦：权限刹车与 Codex 额度触顶

还有两个在本地天天会碰到的现实情况：
- **新 Bot 默认只读**：刚建的专员默认不给外部写权限，第一次动真格会被拦下来等人放行。多一步确认虽然略显繁琐，但确实是防失控 Bot 乱改远端的必要刹车。
- **Codex 额度触顶**：高强度连派几轮后，Codex 专员中途触及额度上限。好在 Orca 是异构编排，且代码都在独立 Worktree、契约都落了文档，直接切 Antigravity 角色补位，基本没掉链子。

---

## 五、写稿时当场露馅的缺口：离真正“可托管”还差哪几块拼图？

本来写到这里，打算去 `http://127.0.0.1:8088` 截一张全栈跑起来的实景图插进文章。结果页面一打开，右侧购物车就死死卡在「正在加载购物车...」。

顺手敲了条 `docker ps` 一看，当场破防：
- `mall-cart-web`：`Up 3 hours (healthy)`，`/api/v1/catalog/skus` 走内存适配器依然返回 200；
- `mall-cart-mysql`：**根本没在运行**；
- `mall-cart-service`：**挂在 `Up 3 hours (unhealthy)` 整整三个小时**，`/api/v1/carts/*` 全部超时返回 `504 Gateway Time-out`。

最扎心的是——**整整三个小时里，没有任何一条告警，也没有任何一个 Agent 发现服务其实已经不可用了。**

这个意外插曲，比任何复盘都更真实地标出了目前这次探索的水位，也把下一阶段必须补齐的缺口摊在了台面上：

1. **IDC 还没上监控、告警与巡检**：今天的 `@IDCOps` 只干完了“Day 1（安全地把容器起起来、把端口隔离开）”，完全还没进入“Day 2（容器存活探测、`/actuator/health` 定时巡检、异常告警与根因排查）”。发现这个缺口后，我立刻把问题转给 `@TechLead` 派 `@IDCOps` 排查——很快定位出根因是 `mall-cart-mysql` 在 `12:08:28` 收到外部显式停服信号并因 `StopTimeout=1` 触发 `SIGKILL`（`ExitCode=137`，非 OOM），拖垮了 HikariCP 30 秒探活超时。3 容器恢复健康后，`@IDCOps` 已在独立分支 `ops/container-health-monitoring`（`9592279e`）补上 `ops/monitor/check-health.sh` 巡检脚本，下一步就等挂上定时任务把告警闭环真正跑起来。

![恢复 3 容器健康后的本地全栈运行实景（127.0.0.1:8088）](./04-cart-mvp-live.png)
2. **四常驻分支 + Orca Worktree 还没经历多需求并发实战**：`CONTRIBUTING.md` 和三环境端口表刚立好，还没真同时塞进三四个并行需求，走完几轮 `develop -> 独立 Worktree -> sit -> uat -> Squash Merge develop -> main` 的完整冲突解决与回滚演练。
3. **跨 Agent 路由纪律仍需人工抽检**：协调者偷懒绕过专员的事已经撞过一次，靠长期记忆能压一阵，但还需要更硬的流程约束。
4. **QA 回归门禁还是手动触发**：312 轮并发压测和 8088 全栈回归目前靠显式派单触发，还没接成 `sit / uat` 合入后的自动化门禁。

---

## 下一站继续探什么

一上午在本地拿 Orca 实测下来——从空提交 `718e3c2` 走到 44/44 后端测试、312 轮真实 MySQL 并发压测零 500、493ms React 构建、异构 Agent 混编与四常驻分支落盘——我对本地多 Agent 协同编程的判断比早上实在得多：

**借助 Orca 的原生 Worktree 隔离、邮局编排和 Needs You 门禁，把“研发交付”这条线跑成一支有纪律的工程队，现在已经完全可行；前提是你肯把领域隔离、实测契约、零写权限盲审和 2 轮熔断这些笨功夫真正装进去。**

但从“能写、能起服”跨到“敢长期托管运转”，还差最后半截拼图：**把 IDC 的监控告警补上，再把多需求并发丢进 Orca Worktree + 四常驻分支轨道里真刀真枪跑几轮发布。** 补完这几块，再来记下一篇实测。
