# 评测环境分工与门禁（eval-environments）

> **一句话**：评测只在**标准考场**（CI 独立栈）下结论；云测试环境负责部署验证与冒烟；
> 生产上线前必须过"发布门禁"。三层分工写死，避免"在哪个环境上跑、跑什么档位"靠口口相传。
> 维护：#3483（评测体系根本解）；相关：#3506（本文档）、#3504（PR 门禁）、#3503（部署后回归）。

## 一、三层环境（现状：前两层已落地，生产待部署）

| 层 | 状态 | 定位 | 评测角色 |
|---|---|---|---|
| **① 独立栈（CI docker 标准考场）** | ✅ 已落地（C 端 + B 端 persona=mibao） | 每次 `down -v` 从零重建、跑完即弃、与云环境物理隔离 | **normal / adversarial 全量回归的主战场**；迭代档（case_ids/fast）；任何"下结论"的评测都在这里 |
| **② 云测试环境（SWAS）** | ✅ 已落地（当前**唯一**部署目标） | 合并 main 自动部署（deploy-ai-agent-service / admin-api / frontend） | **冒烟 + 真实存量数据验证**；PR 门禁 smoke 当前打这里（B 端生意管家） |
| **③ 生产** | ❌ 未部署（`deploy-prod` 为规划项） | 未来正式生产 | **发布门禁 + 运行期冒烟**（见第三节） |

**为什么独立栈是"标准考场"**：数据干净（无同名商品/存量订单污染）→ 失败可归因到能力而非环境；
无部署窗口干扰；可注入快模型与并发（当前 `deepseek-flash` + `EVAL_CONCURRENCY=6`）。
代价：起栈固定成本 ~2-3 min（#3426 GHCR 预构建镜像在压）、干净栈需 seed 补齐业务数据（T3.2 `mibao_eval_seed.sql`）。

### 1.1 种子口径：单一实现 + 每个 persona 一套栈（#3563，2026-09-14 固化）

「标准考场」的前提是**同一个 persona 在任一 workflow 上拿到同一份数据栈**。此前三个
评测 workflow 各写一份种子规则、且互不相等（`xiaobu-acceptance`/`post-deploy-eval`
只在 `persona=mibao` 时叠 B 端种子，**已删除的** `agent-behavior-eval`（#4275）**无条件**叠加），后果是
**同一用例结论相反**：CH-010 在 `agent-behavior-eval` 上 0%（栈里 `products=4`，
B 端 `prod_eval_2699` 因 `created_at` 更新而排在首条 → 用例的「第一款」指到了 B 端商品）、
在 `xiaobu-acceptance` 上 100%（`products=3`，首条是 C 端「北欧风窗帘」）。

**口径（单一真值 = `scripts/eval_stack_seed.sh`，**所有起栈的**评测 workflow 都调用它；
#4275 后这类 workflow 恰为两个，由 `test_eval_stack_seed_parity.py` 的**双向相等**判据钉住）**：

| persona | 栈内种子 | 为什么 |
|---|---|---|
| `xiaobu` | **仅** C 端 `xiaobu_eval_seed.sql` | 叠加 B 端会改 `created_at` 排序 → 商品列表（`ORDER BY created_at DESC`）首条漂到 B 端 → C 端选品/「第一款」链路假失败 |
| `mibao` | C 端 `xiaobu_eval_seed.sql` + B 端 `mibao_eval_seed.sql` | B 端点名数据缺失（2699 商品/ERP 加工项目录 16 项/客户张三/员工王五）会被误判成能力回归（#3496/#3511） |

两条纪律：
1. **一个栈只服务一个 persona**：`post-deploy-eval` 默认用 persona matrix（每条腿 = 独立 runner +
   独立栈 + 独立新库 + 该 persona 的种子，#3515）；dispatch 可选 `persona=mibao` / `xiaobu`
   收成单腿（#7340：B 端只跑 mibao，不连带 C 端），但**单腿只允许 `purpose=debug`**，判定用途
   仍必须 `persona=both`；`xiaobu-acceptance` 吃**单值** persona 输入（一次 run 一套栈）。⚠️ 原第三个载体
   `agent-behavior-eval`（persona matrix）已随该 workflow 在 **#4275** 整体删除；**载体少了、判据没少** ——
   仍由 `test_eval_stack_seed_parity.py` 逐项钉住（含「一个栈只服务一个 persona」）；
2. **能 L0 拦的不许流到 L2+**：口径漂移由
   `tests/unit_ci_workflows/test_eval_stack_seed_parity.py` 秒级静态锁拦
   （workflow 只许调单一源、xiaobu 栈不许含 B 端、同栈不许混 persona、
   评测旋钮/节流值三路同值），**零 LLM**。

同族 workflow 的旋钮（`EVAL_ROUND_SLEEP` / `EVAL_CASE_SLEEP` / `EVAL_CONCURRENCY` /
`AGENT_EVAL_TRACE_ALL` / `AGENT_EVAL_FLAKE_LOG`）也由同一组静态锁逐项钉住 ——
`AGENT_EVAL_FLAKE_LOG` 曾真实漏设（`post-deploy-eval` 上传了永不存在的
`agent-eval-flakes.json`；**已删除的** `agent-behavior-eval`（#4275）则既不落盘也不上传）。


## 二、各层用例档位（档位纪律见 migao-dev-flow §16）

| 触发 | 环境 | 档位 | 说明 |
|---|---|---|---|
| PR（AI 行为文件改动，**仅 app/** 源文件） | **不起栈、零真实 LLM** | **只做映射**（diff → §13.2 用例集；**不产生任何评测结论**） | ★ 2026-09-17 用户裁定 2′/4′（承载 issue #4034）：**PR 层真实 LLM 停跑**（原 #3653 的「映射用例 fast 迭代档」**已删除**，不是加 `if` 关掉）。`agent-behavior-eval.yml` 只留零 LLM 的 map job：给出「改动波及哪些用例 + 各自 persona/档位」并打印**可复制**的派发命令；要跑这些用例 ⇒ 手动派发单一入口（`post-deploy-eval`，`purpose=debug`，**不构成判定结论**）。**代价已知并接受**：PR 阶段不再有 LLM 行为信号 |
| 手动 `workflow_dispatch`（部署后复核/里程碑/回滚复验） | 独立栈 | **normal 全量**（mibao + xiaobu）或手动选档（smoke/adversarial/case_ids 定点） | #3925 起：部署后自动触发（workflow_run）**已移除**（真实 LLM 成本治理，用户裁定）；需要时手动派发，判定口径（completion_verdict）不变 |
| ~~每周一（schedule cron `0 3 * * 1`）~~ | — | — | ★ **已删除，改仅手动**（#4974，2026-09-21 用户裁定「完全停止真实 LLM 评测定时任务，改为只能人工手动跑」）：#4262 收敛后的最后 1 条自动档（原 3 条：本档每 3 天 + 两条每周 adversarial）随之清零 ⇒ 全仓自动真实 LLM 触发 = **0 条**；宽度覆盖改由「人显式派发」承担 |
| ~~每周六（adversarial）~~ | — | — | ★ **已改仅手动**（#4262）：`xiaobu-acceptance.yml` / `agent-eval-adversarial.yml` 的 `schedule` 已删除，需要对抗覆盖时 `workflow_dispatch` 手动派发 |
| 里程碑 / 下结论前 | 独立栈 | **结论档**：全量 + 验收剧本 + 双 AI 交叉验证（GLM-5.3-Flash 复核）+ `completion_verdict` | 见 acceptance-protocol v1.3 §1.6/§1.7 |

**完成判定**（T2，#3487）：`completion_verdict` = 必须处理的失败 0（除 `llm-noise` 外的一切
score<1，含 `unstable`）+ 关键旅程全过 + **仅 `llm-noise`** 台账放行。
完成 ≠ 全量 100% 绿（追 LLM 方差边际收益为负）。

## 三、生产上线门禁（#3503 预演 → 未来生产发布）

生产层尚未部署，门禁定义现在固化，避免上线时裸奔：

1. **发布门禁（生产部署前必过）**：独立栈 normal 全量（B/C 双 persona）+ `completion_verdict` ✅
   + 结论档双裁判（主判 + GLM-5.3-Flash 复核）无未裁定分歧；
2. **运行期**：生产只放 smoke 冒烟 + 抽样复核 + 波动台账，**不做全量**（全量留在标准考场，
   避免污染生产数据、避免长链路成本）；
3. **回归触发**：生产发布前后由**人显式派发**全量回归（#3925 起：云测试环境部署后自动触发已移除，改手动 workflow_dispatch；生产门禁沿用同一机制，目标改为生产）。

### 3.1 已落地的自动门禁（2026-09-14，含 blocking 属性）

| 触发 | 门禁 | 属性 | 实现 |
|---|---|---|---|
| PR（任意） | 三模块单测 / QA Growth Gate / ci-helper / gitleaks / Danger Scan | ★ **required（硬拦合并）** | pr-check 等 |
| PR（AI 行为文件，**仅 app/**） | ~~映射用例 fast 迭代档~~ —— **已停跑**（裁定 2′/4′，issue #4034）；其后的**零 LLM 映射评论**也在 **#4275** 随 `agent-behavior-eval.yml` 整体删除 ⇒ PR 上**不再有任何自动行为信号** | —（连评测都不跑；现在连信号也没有） | 无 workflow 载体：映射能力保留在 `tests/agent_eval/behavior_mapping.py`（零依赖纯函数），由**本机**按 §13.2 调用 |
| PR（AI 行为文件） | ~~C 端 smoke + B 端云冒烟~~ —— **已移除**（#3653）：C 端 smoke 降为按需 `workflow_dispatch`（xiaobu-acceptance 不再 pull_request 触发）；B 端云冒烟从 pr-check 移除（评的是已部署 main，与本 PR 无因果） | — | — |
| 手动 `workflow_dispatch`（部署后复核/里程碑/回滚复验） | **双 persona 矩阵行为回归**（各自独立栈/全新库）→ 档位 = 手动选（normal 全量 / smoke / adversarial / case_ids 定点）→ completion_verdict 判定 → 失败去重建 issue | 按需手动 | `post-deploy-eval.yml`（#3503/#3515/#3654/#3925） |
| ~~**每周一**（schedule cron `0 3 * * 1`）~~ | ~~双 persona 矩阵 **normal 全量**（各自独立栈/全新库）→ completion_verdict 判定 → 失败去重建 issue~~ | ★ **已删除**（#4974）：全仓自动 LLM 档 = **0 条**；宽度覆盖改由人显式派发承担 | `post-deploy-eval.yml`（#3654/#3925；#4262 由每 3 天收紧为每周；**#4974 删除定时**） |
| ~~每周六~~ | ~~adversarial 档~~ | — | ★ **已改仅手动**（#4262）：两条每周 adversarial 定时删除（`xiaobu-acceptance.yml` / `agent-eval-adversarial.yml`），需要时手动派发 |
| 里程碑 / 下结论 | 结论档（全量 + 验收剧本 + 双裁判 + completion_verdict） | **结论前置（必过）** | 协议 v1.3 §1.6/§1.7 |

> **⚠️ 最容易误读**：required 只有确定性层那 9 项——LLM 行为层**有意不进 required**
> （真实 LLM 方差会卡死合并流水线；job 名随 persona 参数化也不适合）。
> ⇒ 「C 端 smoke 红 ≠ 不能合并」，它是强信号；硬拦截由确定性层 + **手动全量**回归承担（#4974 起无自动档）。

### 3.2 决策记录：行为映射门禁**不纳入** required checks

- **决策**（2026-09-14，用户确认"遵循建议"）：`行为映射用例评测`（`agent-behavior-eval`）
  与 C 端 smoke 一样**保持信息性**，**不**加入分支保护 required_status_checks；
  ⚠️ **#4275（2026-09-21）**：该 workflow 已**整体删除** ⇒ 本条成为**历史决策**。
  它的结论仍成立且已不可逆：分支保护里**从来没有**以它命名的 required 项
  （故删除不会留下永久 pending 的 required check —— 这一点原 PR #4288 已核过）；
- **理由**：① 真实 LLM 方差（unstable/llm-noise）会随机卡死**无关** PR 的合并流水线；
  ② job/check 名随 persona 参数化，做 required 不稳定；③ 现有 required 9 项已覆盖确定性层，
  部署后全量（post-deploy-eval）承担真拦截；
- **它的实际拦截力**：规则命中用例失败 → **workflow 内红 + PR 评论**（强信号，人工/AI 据此决定）；
  兜底默认集失败 → 只报告（标"无因果"）。**不要**把这条当成"可以忽略红灯"的理由——
  规则命中红 = 改动真的影响了行为，必须先看产物再决定；
- **翻案成本**：若将来要纳入 required，需先解决"方差卡合并"（例如只对确定性失败 required、
  或把该 job 拆成"确定性部分 required + LLM 部分信息性"），**禁止裸加 required**。

### 3.3 仓库级评测槽位 `eval-stack-global`（#3587）：排队，不 cancel

**问题**：每个评测 workflow 各自一条排队队列 → 多个 workflow / 多个 PR 同时**并发建栈**互抢
runner 与 Docker Hub 出口，栈启动从 3.4min 被抬到 12min，评测轮次从 8min 被抬到 12min、
确定性失败从 9 条涨到 13 条（#3417 实测；`eval-pipeline-performance.md` §2.2）。
排队不只是慢 —— **它让结论变不准**（并发制造假失败）。

**做法**：让所有**会起独立栈**的评测 workflow 共用同一个 concurrency group
（`eval-stack-global`）。GitHub 的语义是「同 group 至多 1 个 running，其余 queued」，
group 名不带 workflow 前缀即**跨 workflow 生效**。

| workflow | 现状 | 落地改法（精确到行） | 预期效果 |
|---|---|---|---|
| `post-deploy-eval.yml` | ✅ **已改**（#3587） | 文件级新增 `concurrency: { group: eval-stack-global, cancel-in-progress: false }` | 部署后全量回归全局串行，不再与其它评测抢栈 |
| `agent-behavior-eval.yml` | 🗑️ **已删除**（#4275，2026-09-21；此前 #4034 已退出槽位） | 该 workflow 已按用户裁定**整体删除**（承接 #4262；它的唯一产物是 PR 评论、绑死 PR 上下文）⇒ 不在 workflow 集合里 ⇒ 既不占槽位、也不再产出映射信号 | 槽位持有者由**三处收敛为两处**；「谁真起栈谁进」由 `test_eval_stack_seed_parity.py` 的**双向相等**判据钉住（凡起栈必登记） |
| `xiaobu-acceptance.yml` | ✅ **已落**（2026-09-25 复核：`jobs.xiaobu-acceptance.concurrency = {group: eval-stack-global, cancel-in-progress: false}` 已在文件里；核实命令 `python3 -c "import yaml;d=yaml.safe_load(open('.github/workflows/xiaobu-acceptance.yml'));print(d['jobs']['xiaobu-acceptance'].get('concurrency'))"`） | 文件级 `concurrency`（`on:` 下那段）**保持不变**；在 **`jobs.xiaobu-acceptance:` 下、`timeout-minutes` 之后**新增 job 级 `concurrency: { group: eval-stack-global, cancel-in-progress: false }`（**用锚点定位，不写行号** —— 活跃编辑文件的裸行号几分钟就会失效，本仓已因此返工过） | PR 级取消语义**完全保留**（新 push 仍能立刻杀掉排队中的旧 run —— 它还没起栈，杀掉最省）；真正起栈的 job 进入全局槽位，**同一时刻仓库内只有一套评测栈在构建** |

> ⚠️ **共享云端前置（#7340）**：`agent-eval.yml` 打已部署环境，库里的评测租户必须是
> **seed 租户 1**（`tests/agent_eval/fixtures/*_eval_seed.sql`）；`config.py` /
> `local_runner.py` / `agent-eval.yml` 三处 `EVAL_TENANT_ID` 同值 1，且共享云
> `deploy/swas/docker-compose.yml` 的 `environment` 显式覆盖为 1（防止 `.env.ai-agent`
> 残留旧值）。库重建后若没 seed，建会话会在 `sessions_tenant_id_fkey` 上 500（不是用例行为红）。
> ℹ️ **`agent-eval.yml` 有意**不在**本表（#4821 裁定，见 §3.9）**：它**不打独立栈**（打的是
> **已部署**的云测试环境，是该环境上唯一的 normal 全量入口）⇒ 按「谁真起栈谁进槽位」，
> 它**不应**占用 `eval-stack-global`；同时它**有意保持严格串行**（共享环境不可安全并发）。

**为什么 xiaobu 的改法与其他两个不同（关键取舍，别抄错）**：
`xiaobu-acceptance.yml` 的文件级 `cancel-in-progress: true` 是**PR 迭代**的必需品
（同一个 PR 连推 3 次，前两次的栈构建与 token 全废）。若把文件级 group 换成共享槽位并
`cancel-in-progress: false`，新 push 就必须**排在**旧 run 后面 —— 那既丢了 PR 迭代性，
又让旧 run 有机会跑完整套栈，是最坏组合。
故 xiaobu 用 **job 级** group：PR 级"取消旧的排队 run"（便宜、正确）+ job 级"全局串行建栈"
（消除互抢）。两层语义各司其职，**不做二选一**。

**注意事项**：
1. **不要为了"更快"把 `cancel-in-progress` 改成 true**（对 post-deploy-eval）——
   取消在跑的长评测会让门禁永远跑不完（活锁）+ 结论档永久丢失（#3526 决策，勿翻案）；
2. **共享槽位的代价是排队**：并发建栈消失后，同时提交的多条评测会串行。
   这正是 #3587 要的（少付一份栈构建 + 少一份假失败），但它**不缩短单次评测** ——
   单次提速仍靠 `case_ids` 收窄 + `fast`（评测档）+ GHCR 预构建镜像（栈固定成本，
   见 `eval-pipeline-performance.md` §2.7）；
3. 新增**会起独立栈**的评测 workflow 时，一并加入 `eval-stack-global`
   （不起栈的纯计算 job/workflow 不必加入）；
4. group 名是**契约**：改名等于把队列拆散，改名必须同步改所有 workflow + 本文档
   （守卫：`tests/unit_ci_workflows/test_post_deploy_eval_supersede.py::TestGlobalEvalSlot`）。

**落地细节（#3563，与本文档其余部分一致）**：PR 触发的两条评测走**两层** group ——
文件级管「同 PR 新 push 取消被取代的 run」（PR 迭代必需，**别丢**），job 级才是共享槽位。
（**已删除的**）`agent-behavior-eval` 曾是 persona matrix（两条腿 = 两套独立栈），其 job 级 group
带 `-${{ matrix.persona }}` 后缀：不带后缀时，新 run 的 mibao 腿会把旧 run 的 **pending xiaobu 腿**
挤掉 → 丢掉一整个 persona 的结论。⚠️ **#4275 后该载体不存在**，同一条 premise 现由
`post-deploy-eval` 的 matrix 承担（判据 = `test_eval_stack_seed_parity.py` 的
`test_multi_persona_run_holds_the_slot_for_the_whole_run`）。
**诚实边界**：该槽位保的是「**最新的评测 run 会跑**」，不是「每个 PR 都拿到行为信号」——
突发期被取代的 pending run 会 `cancelled`（信息性检查，不阻塞合并；行为信号由部署后全量轮承担）。
要「每 PR 都有信号」必须分离 runner 池（超出仓库范围，本轮不选）。

**派发侧守卫 + 取消/空跑口径（#3761/#3770，2026-09-15 起已落码，不靠文档约定）**：
上面那条 concurrency 只保证「排队不互杀**建栈**」，**治不了派发侧并发**——实测一个窗口
**10 个 run 被 `cancelled`**：7 个死在 pending（0 建栈成本）、2 个已进 `Start local stack` ~1.6min 才被杀
（**栈付过费、零结论**）、3 个还被记成「部署后回归失败」的**假评论**（落进 issue #3534）。
故口径落在**派发侧**，四条都在代码里：

1. **派发前查槽位**：`.github/scripts/eval_slot_status.sh`（零成本只读 `gh run list`）——
   `0` 槽位空闲可派 / **`2` 被占用 ⇒ 不要派发**（`🚫 槽位被占用（N 个 run 在跑/排队）—— **不要派发**`）/
   `3` 无法判定（gh 不可用/未登录）⇒ **不谎报「空闲」**；
2. **`cancelled` 不是结果，也不再是失败**（#3761）：判定步骤补 `!cancelled()`、建 issue 条件去掉
   `|| cancelled`、新增「被取消记录 / 被取消留档」步骤（`::warning::` + step summary 抬头
   「本 run 被取消（未评测，不构成结论）」）。它与 §3.5 的**抑制**是**同族不同源**：
   抑制发生在花钱之前（秒级比对、0 token），取消发生在建栈之后（钱已烧）——共同点是**零结论**：
   都不得读成「跑了没过 / 过了」，也都不判 failure、不建 issue；
3. **结论复用（ledger）**：判定结论按 summary 的 **`run_key`** =
   `(sha, tier, case_ids=空, 用例库 tree hash, 跑批策略版本)` 复用 —— 同 SHA 已有两个 persona
   都 `completion.ok=true` 的**全库** run ⇒ **不重复跑**（派发前守卫 `.github/scripts/eval_dispatch_guard.sh`
   命中即给出可引用的 run id）。⚠️ 这里的「全库」= **该档**全库（`normal` 档**不含** smoke/adversarial，
   三档互斥），**不等于「覆盖全部用例」** —— 判定用途的 normal 跑只代表 NORMAL 档的结论。键**缺一不可**是刻意的：旧 run 无 `run_key` / artifact 缺失 ⇒
   **不命中，宁可多跑**；判定用途被收窄（`case_ids` 非空 + `PURPOSE=determination`）⇒ **拒绝派发**；
4. **空跑守卫**：**评测相关路径**（runner / 用例库 / ai-agent 行为源 / 评测 workflow）变更集为空 ⇒ 不派发，
   打印 **`⏭️ 评测相关代码无变更 ⇒ 未跑（引用 <run_id>）`** —— **「没跑」必须长得像「没跑」**
   （同族：`verify-all.sh` 的「⚠️ 无变更或无法对比 origin/main，跳过」）。

口径全文（含理由与 run 级实证）见 `migao-dev-flow` §16.6 ⑥ 与 §16.7（派发前 / 派发后 / 禁空跑）；
档位纪律表仍在本文 §二，**条数与成员仍以单一事实源为准**（见 §3.6 的说明）。

### 3.4 决策记录：规则命中**不再阻塞**，降为「报告 + PR 评论 + 自动开 issue」（2026-09-14 用户确认）

> ⚠️ **本节已部分失效（2026-09-17，裁定 2′/4′，承载 issue #4034）**：PR 层真实 LLM **停跑**
> ⇒ 「评测步骤恒 `exit 0`」「规则命中失败自动开 issue」「结果评论」这些**落点本身都不再产生**
> （评测 job 已整体删除）。本节保留为**沿革**：它解释了"为什么当初就不该把 PR 层 LLM 当门禁"，
> 正是后来"干脆停跑"的依据。**现行口径**：PR 上只剩零 LLM 的**映射信号**（含派发命令）；
> 判定走单一入口 `post-deploy-eval`；LLM 红例的持久承接改为
> **`.github/llm-finding-ledger.json` 台账 + `llm_sink_check.py` 机械检查**（见 §3.7）。

- ⚠️ **本条已失去载体（#4275，2026-09-21）**：下面这条 2026-09-14 的决策记录所描述的
  「PR 评论 + 自动开 issue + 评测步骤恒 exit 0」链路**全部随 `agent-behavior-eval.yml`
  的整体删除而消失**（用户裁定，承接 #4262）。**照实保留**为决策沿革：它解释了"当初为什么
  允许恒 exit 0"，也是现行口径「**PR 层不许再出现任何 LLM 结论**」的来由；判据现挂在本机
  映射（§13.2 + `behavior_mapping.py`）与手动派发上。
- **决策**（2026-09-14，用户裁定原话"按建议来"）：`agent-behavior-eval` 的**规则命中**用例
  失败时，workflow **不再变红**（评测步骤恒 `exit 0`），门禁语义从「规则桶阻塞 / 兜底网信息性」
  降为「**均为信息性**」，但**高可见**（**该载体已删除，见上**）：
  1. **PR 评论**（每个 persona 一条，marker 带 persona）：明确写「命中的规则 = 哪个文件 → 哪条
     规则 → 哪些用例」+「执行计划」+「结果」，并**显式标注这是强信号、必须人工/AI 判断，只是不拦合并**；
  2. **自动开 issue**（去重守卫照 `post-deploy-eval.yml` 范式）：标题含**用例 ID + PR 号**，
     body 带映射来源（命中规则明细）+ 失败要点 + 门禁语义说明；同标题 open issue 存在则追加评论；
  3. 两者都**区分规则命中与兜底网**（兜底网失败只报告，**不开 issue**）。
- **理由**：
  ① 它产出过**假阻塞红** —— 规则按路径**正则**匹配，存在误命中风险（实测形态：测试文件名含
     `guard` 就命中 `(guard|defense|injection)` 规则 → 把一个改 finance 工具的 PR 判成命中
     防御规则、跑 DF-011/DF-012；该误命中的**修正**由另一个包改
     `tests/agent_eval/behavior_mapping.py` 承担，与本文档的门禁语义是两件事）；
  ② PR 层 LLM 评测**不构成合并门禁**（§16.5：LLM 行为层有意不进 required），
     阻塞只带来「必须先证伪才能继续」的摩擦；
  ③ 真拦截由**确定性 required 层**（9 项）+ **手动全量**（post-deploy-eval，双 persona）
     承担 —— 少一层 PR 层阻塞不会让真回归漏网（#4974 起连兜底 cron 也已删除）。
- **不弱化信号的落点（历史）**：step summary（`## 🧪 行为映射用例评测结果`）+ `::warning::` +
  PR 评论 + **自动开 issue**；issue 是这条"强信号"的持久承接，不会随 PR 关闭而消失。
- **同源决策记录待同步**：`migao-dev-flow` 技能文件 §16.5 另有一份决策记录，
  由另一包（K）在改 —— 本决策在**技能文件侧**的同步待该包合并后进行。


### 3.5 抑制「已被取代的 run」（#3587）：门禁不因抑制而消失

`post-deploy-eval.yml` 在**任何真实成本之前**比对「本次被评 SHA」与「远端 main HEAD」：
不等即说明这份镜像已被更新的 commit 覆盖，**跳过评测**并打印链接链
（被评 SHA 的 commit → 取代它的 main commit → 取代它的 run 列表），
**不计 failure、不建 issue**。

- **它不违反"不 cancel-in-progress"那条决策**：抑制不是取消 —— 取消发生在长评测跑了一半
  （钱和时间已烧掉、且没有任何结论）；抑制发生在花钱之前（秒级比对、0 token、0 栈构建），
  且结论由**取代它的那次 run** 承担并有链接可追。「某次部署时行为到底怎样」仍可回答 ——
  答的是"这个 **main 状态**"而不是"这个已被覆盖的 commit"；
- **fail-open**：`git ls-remote` 失败 / 取值不可得 / 手动 `workflow_dispatch` → **一律照常评测**。
  判定逻辑本身绝不能成为"漏评"的来源；
- **手动逃生口（#3709 更正，以实现为准）**：`workflow_dispatch` **默认免抑制**（人显式要求
  「我就要这一条」，回滚复验/补跑）；要恢复"被取代即抑制"必须**显式传 `force_eval=false`**。
  ⚠️ 旧文本写的是「`force_eval=true` 才强制评测」—— 与实现不符（此前 dispatch 走的是 deploy
  判据，默认被静默抑制），实测 run 34841093824 整体 `success` 而**每个评测步骤 `skipped`、
  artifact 为 0**（一条用例都没跑）。引用本条前先核实现，别照抄。
- **#3709 追加：未评测必须显眼**。被抑制时 workflow 打 `::warning::` annotation，并把
  step summary 抬头写成「本 run 未评测（不构成结论）」—— 让"绿"不再等于"评测通过"。
  ⚠️ 抑制**依旧不是 failure**（不刷红、不建 issue）：要的是**可见**，不是变红。
- **#3654 追加**：`MODE=schedule`（定时全量；#4262 起为**每周一**档；**#4974 起该定时已删除**，
  接线保留为恢复定时的前置条件）走**方向相反**的判据 —— 本次 schedule 的
  SHA 与**上一次 schedule 全量**的 SHA 比对，相等 = main 未动 → 抑制（同一状态已有结论，
  重跑是纯浪费）；不等 → 跑。查询失败/取值为空一律 fail-open。两种模式共同点：只有
  `skip` 会抑制、一切异常照常跑、skip 不计 failure 且留链接链。

### 3.6 决策记录：部署后评测改**手动触发** + 每 3 天全量（#3925，2026-09-15 用户裁定）

> ⚠️ **本节的「每 3 天」已被 #4262 收紧为「每周一」**（2026-09-18，见 §3.8），
> **随后又被 #4974 整体删除**（2026-09-21，见 §3.10：`post-deploy-eval` 改**仅手动**）——
> 下面的决策原文按当时口径保留（**不要照抄"每 3 天"，也不要照抄"每周一"**）；现行 = **无任何 cron**。

- **决策**（2026-09-15，用户裁定，方向已定）：`post-deploy-eval.yml` 的**部署后自动触发
  （workflow_run）移除**，全量回归改**手动 workflow_dispatch**；每 3 天 schedule 全量保留。
  - 背景：部署后评测（即使 #3654 已收窄为 diff 定向）仍是真实 LLM 成本主因（近 2.5h
    ≈ ¥135-295）+ 挤占全局评测槽位（eval-stack-global），且每次部署都自动跑是
    "无人在场也要付钱"（自动跑的实际结论没人盯，#3925 用户裁定：手动的"跑一次算一次"
    更诚实）。
  1. **手动 `workflow_dispatch`**：部署后复核 / 里程碑 / 回滚复验 / 随机抽查——人显式
     触发，档位任选（normal 全量 / smoke / adversarial / case_ids 定点复验）；
     dispatch 默认**免抑制**（#3709：人显式要求 = 我就要这一条）；显式
     `force_eval=false` 逃生口保留（回到"被取代即抑制"判据）。
  2. **每 3 天 schedule cron**（`0 3 */3 * *`，03:00 UTC 低流量时刻）：tier 恒
     normal、双 persona 全量，承担**宽度覆盖**（手动档"没人记得跑"的长期漂移兜底）；
     main 自上次全量未动 → 抑制不白跑（`eval_supersede.sh` MODE=schedule）。
  3. **删除 diff 定向选择器**（`eval_targeted_cases.py` + 其测试）：无 workflow_run
     触发方后无存在意义（YAGNI；手动定点复验用 inputs.case_ids，定时档恒全量）。
  4. 判定口径不变（completion_verdict + 失败建 issue）：手动与定时两档一致。
- **理由**：
  ① 近 2.5 小时 CI 真实 LLM 成本 ≈ ¥135-295；单次 persona 全量 ≈ ¥15-20
     （B 端 ~47 条 / C 端 ~35 条真实往返）；
  ② 部署后自动评测的**收益递减**：每次部署都跑（即使定向），而大多数部署只改个别域，
     且自动跑的结论无人即时消费（部署不因它阻塞）——成本照付、结论滞后；
  ③ 手动触发把"何时付真实 LLM 成本"交还给人：需要结论才付钱（#3925），
     与 milestone 结论档（§1.6/§1.7）同构。
- **persona 维度**：matrix 双 persona（mibao/xiaobu）各自独立栈 + 全新库（#3515 隔离
  语义不变）；手动 case_ids 定点时按本端可执行集过滤（复用 `select_cases_for_persona`，
  与 local_runner 同口径）。
- **成本模型**：手动档"按需付费"（跑一次全量 ¥15-20/persona）+ 每 3 天全量 ¥15-20/次
  （≈ 每周 2.3 次全量）——按 20 次合并/周估算 ≈ 2.3×¥36 ≈ **¥83/周**（对比原每次部署
  双 persona 全量 ≈ ¥360/周，省 ~77%；#3925 起自动触发已移除，成本进一步下降）。
- **守卫**：`tests/unit_ci_workflows/test_post_deploy_eval_supersede.py`（dispatch 默认
  免抑制 / force_eval=false 逃生口 / schedule 判据 / 槽位 / 审计链；#3925 更新为
  MODE=dispatch 语义）；`test_workflow_issue_permissions.py`（issues: write 权限）。

### 3.7 决策记录：关闭 PR 层真实 LLM + 建立「LLM 发现 → 确定性下沉」（#4034，2026-09-17 用户裁定 2′/4′）

- **决策**（用户裁定，见 #4009「裁定补充（第二轮）」）：
  1. **PR 层真实 LLM 停跑**（`agent-behavior-eval.yml` 的 `pull_request` 下不再执行 LLM 步骤；
     评测 job **整体删除**，零 LLM 的**映射 job 保留** —— ⚠️ **#4275 进一步把该 workflow 文件
     也整体删除**（用户裁定，承接 #4262）：PR 层连映射信号也不再有，映射能力就地保留在
     `tests/agent_eval/behavior_mapping.py`，由本机按 §13.2 调用）；
  2. **真实 LLM 评测收敛到一个入口**：判定用途只走 `post-deploy-eval.yml`（#3769 已落码的
     `purpose`/`case_ids` 守卫）；其它 LLM workflow **只保留手动**，
     **PR / 合并 / 迭代 / 定时一律不触发**（合并/部署触发早由 #3925 移除，现由 L0 锁防加回）；
     ★ ~~**既有定时档全部保留**（3 天 normal / 每周 adversarial ×2）——「收敛」不是删定时档；~~
     ⚠️ **本句已被 #4262 改判**（2026-09-18，见 §3.8）：自动 LLM 触发由 **3 条 → 1 条** ——
     「收敛」这次**确实包含删定时档**（两条每周 adversarial 定时删除，只留 `post-deploy-eval` 每周一）；
     ⚠️ **随后又被 #4974 收到底**（2026-09-21，见 §3.10）：最后 1 条也删除 ⇒ 自动触发 = **0 条**，
     评测**只能人工手动跑**。
  3. **LLM 负责发现（低频、非自动），确定性层负责拦截（每 PR、免费）**。
- **代价（用户已知并接受，别试图补回来）**：PR 阶段**不再有 LLM 行为信号**；
  **#4275 之后连非 LLM 的映射信号也没有**（PR 上不再有任何自动行为信号）。
- **下游机制**：LLM 红例必须**下沉**为 ≥1 条确定性断言，否则不算闭环；台账
  `.github/llm-finding-ledger.json` + 机械检查 `.github/llm_sink_check.py`
  （`--selftest | --issue N | --all`，退出码 0/1/3）+ CI job `LLM Sink Ledger`（纯静态零 LLM）；
  **用法、判据与"未机械化"的如实登记**见 `docs/testing/llm-finding-sinking.md`。
- **守卫（机械判据，不是散文）**：
  `tests/unit_ci_workflows/test_behavior_eval_pr_thin.py`（PR 路径零 LLM + 自动 LLM 触发白名单 +
  映射信号必须存活 + 反假绿 + 判据自身红证）、
  `tests/unit_ci_workflows/test_llm_finding_sink.py`（台账退化守卫 + 注入式变异红证）。
  ⚠️ 两者都跑在 PR 的静态 job 里（`ci workflow helper unit tests` / `LLM Sink Ledger`），
  **不是独立 required check** —— 别读成"有硬门禁"。

### 3.8 决策记录：评测自动触发 **3 条 → 1 条** + 禁 agent 自动派发（#4262，2026-09-18 用户裁定）

- **触发背景（实测，非推断）**：用户反馈「没在用官网 key 编码，但 9/17 约 ¥30+、9/18 约 ¥65
  仍在花」。排查确认**费用主体是 CI 真实 LLM 评测**，且消耗**不是定时档，而是 agent 自动派发**：
  - 9/17 CST **2 次**、9/18 CST **8 次** `post-deploy-eval` 全量，**全是 `workflow_dispatch`**
    （actor = 仓库账号），来源 = DSH 编码会话里反复执行的
    `gh workflow run post-deploy-eval.yml -f tier=normal -f purpose=determination`；
  - 单次全量 = mibao 84-90 条 + xiaobu 36-39 条 ≈ **122-126 场**真实多轮 LLM 会话
    （run artifact `eval-key.executed_count` / `run_key.executed_count` 实测）；
    两天累计 **9/17 = 244 场、9/18 = 961 场**；
  - 打的是官网 key：`PRIMARY_API_KEY: secrets.DEEPSEEK_API_KEY` + `PRIMARY_MODEL: deepseek-flash`，
    base_url 回落 `api.deepseek.com`（`VISION_BASE_URL` 默认值）。
- **用户裁定**：「**不要自动进行验证，都是重复的验证，白白消耗成本**」「**手动集中跑一次即可**」
  「兜底定时**改成每周自动跑一次**」；选项 = 全砍 3 条 LLM 定时 + `verify-trigger` 自动验收
  + 禁 agent 自动派发。
- **落地（before → after）**：

  | 项 | before | after |
  |---|---|---|
  | `post-deploy-eval.yml` | `schedule: 0 3 */3 * *`（每 3 天） | `schedule: 0 3 * * 1`（**每周一** 11:00 CST）—— ⚠️ 该条已由 **#4974** 删除（见 §3.10） |
  | `xiaobu-acceptance.yml` | `schedule: 0 19 * * 5`（每周六 adversarial） | **删除**（仅手动） |
  | `agent-eval-adversarial.yml` | `schedule: 0 19 * * 5`（每周六 adversarial） | **删除**（仅手动） |
  | `verify-trigger.yml` | `schedule: */30` + `pull_request_target` + `pull_request` | **全部删除**（仅手动对账） |
  | 自动真实 LLM 触发总数 | **3** | **1**（⚠️ **#4974 起 = 0**，见 §3.10） |
  | agent 侧「改动后自动跑评测」 | 预设指令要求**自动跑、不等用户要求** | **默认不跑**；仅用户显式要求时一次集中跑 |

- **代价（用户已知并接受）**：① 周期性宽度覆盖只剩每周 1 条；② 合并 PR 不再自动入
  `ai-verify/*` 验收队列（验收改人工集中发起）；③ 对抗档不再自动跑（需要时手动派发）。
- **不变量（没被砍）**：`workflow_dispatch` 手动入口全部保留（评测仍可执行）；
  两条 adversarial workflow **没有被删**，只是不再由 cron 付费。
- **守卫（机械判据，均有红证）**：
  `tests/unit_ci_workflows/test_behavior_eval_pr_thin.py`（白名单 = 1 条 +
  「其余 LLM workflow 自动触发必须为空」+「数量恰好 1」+「cron 必须周级」；⚠️ **#4974 后该组
  断言已改为「白名单 = 空集」+「数量恰好 0」+「不得再有 schedule」+「接线必须存活」，见 §3.10**）、
  `test_verify_trigger_chain.py`（`test_is_manual_only_after_4262`）、
  `test_xiaobu_adversarial.py`（`test_workflow_is_manual_only` + **保留** #3367 档位特判守卫）。
- **未实装 / 边界（照实登记，§19.1）**：
  ① 「agent 不再自动派发」**只有指令约束（提示词 + 技能口径），没有机械锁** ——
     静态锁只能拦 workflow 的 `on:` 触发面，拦不住 agent 主动 `gh workflow run`；
  ② `verify-trigger` 停用是为**去重复验证**（它只贴标记/打标签，本身不烧 LLM）；
  ③ `#3608` 的教训**保留**：将来若要恢复自动验收，必须用对 `GITHUB_TOKEN` 抑制免疫的
     触发源（`pull_request_target: [opened, reopened]`），否则 bot 合并 100% 不触发。

### 3.9 决策记录：`agent-eval` **保持「打已部署环境 + 严格串行」**（#4821 核清后的结论，2026-09-21）

> **一句话**：#4821 的假设「耗时严格串行 ⇒ 唯一杠杆是并发 ⇒ 前置 = 隔离栈」**前半成立、后半被推翻** ——
> 本入口的耗时**不是可白省的钱，而是一层覆盖面的价格**：`agent-eval.yml` 是**唯一**跑在
> 「**部署出去的那一份**」上的 normal 全量入口。故**不改环境语义、不开并发**；要不要为了省钱
> 砍掉/搬走这一层，属**覆盖面变更** ⇒ 开成业务裁定项（关联 issue #4824），**本单不裁定**。

- **① 病灶与串行机制（实测，非推断）**：本 workflow 的 normal 档打**已部署**云测试环境
  （`ai-api.migaozn.com` / `api.migaozn.com`）且**未设 `EVAL_CONCURRENCY`** ⇒ runner 的
  `--concurrency`（`tests/agent_eval/local_runner.py`）缺省回落 1 = **严格串行**。既有 run
  `34800764957` 的逐条 `⏱ <ID> start=` 时间戳：70 条首尾相接 **2873s**，而该 job 墙钟 2891s
  ⇒ **99.4% 的墙钟就是用例执行，零重叠、零空转**（issue 引用的 2882s 同源）。
  ⇒ 「没有无谓等待可省」成立，**但**「唯一杠杆是并发」这句只在**隔离栈**上成立（见 ②）。
- **② premise 修正：「并发 6 省 83%」不成立**。那个 LPT 估算**没把隔离串行算进去**。
  用同一 run 的逐条耗时代入本仓 `serialize_seconds`（含隔离语义）：可比子集（当 run 实测 ∩
  当前用例库 = 63 条）实测串行 **2873s** → 并发 6 下界 **1215s（≈58%）**。
  下界 = `max(并行道/k, 最长单条, 串行道Σ)`，而"会写共享资源"的用例（命名空间撞车 +
  `id_reuse`/`update`/`full_lifecycle` + 声明 `pre_clean`，可比子集里 20 条）**必须独占、互不重叠**，
  其耗时合计 **1215s ≈ 42% 墙钟** ⇒ **这一块与并发度无关**；并发 >8 之后并行道已短于串行道 ⇒ 再加无用。
  ⚠️ 该读数是**推演**（既有 run 逐条耗时 + 本仓代价模型），**不是实测**；且历史耗时来自
  2026-09-14 的 70 条，而当前 mibao normal 已是 83 条（20 条无历史耗时）⇒ 偏差方向为**低估**。
  - **复算口径（命令自证，别写死数字；也防"重算一遍得出不同结论"）**：权威分母取 runner 自身汇总行
    `❌ N/M 个用例未通过` 的 **M**（该 run = `10/70`）；等价地数
    `gh run view 34800764957 --log | grep -oE "⏱ [A-Za-z]+-[0-9]+ start="` ⇒ **70**（`✅/❌/⚠️` 集亦 70，
    60✅+8❌+2⚠️，未通过 10 = 8+2 自洽）。再代入 `serialize_seconds`（63 条可比子集 = 70 − 7 条已删/改名，k=6）
    ⇒ 串行道 **1215s**、wall **1215s** ⇒ 相对 2873s 省 **58%**、串行占比 **42%**（逐项可复现）。
    🔴 **陷阱（实测踩过）**：用 `[A-Z]{2}-\d+` 这类**两位前缀**正则数 `⏱ start=` 会**漏掉 3 字母前缀用例**
    （本库存在 `API-010`）⇒ 得 **69**，并据此误判「70 是 off-by-one」而"订正"成 69/62 条/1230s/57%
    —— 那个订正**本身才是错的**，已回退（见 PR #4849 第二轮复核记录）。**数条数一律用 `[A-Za-z]+-\d+`。**
- **③ 🔴 为什么本入口**不能**改成隔离栈（覆盖面论点，本单的实质结论）**：
  同族另两个评测入口（`post-deploy-eval.yml` / `xiaobu-acceptance.yml`）的评测步骤
  **都打本地临时栈**（`http://localhost:8001` + `Start local stack` 起 compose）⇒
  「**部署出去的那一份**」的 normal 全量**只有 `agent-eval.yml` 在跑**（已部署环境的
  *健康*冒烟另有 `smoke-test.yml`：它由 deploy-* 以 `workflow_call` 调用、打 `$AI_AGENT_URL/health`，
  但那**不是**行为回归）。
  把它改成隔离栈 ⇒ **既丢掉这一层、又变成 `post-deploy-eval` mibao 腿的同构副本**
  （同档、同一用例源、同 persona、同临时栈）= **净减一层覆盖面 + 重复付费** ✗。
  ⇒ 维护者裁定（2026-09-21）：**不改环境语义**；「是否砍/搬这一层」→ **业务裁定**（关联 #4824）。
- **④ 为什么共享环境上不能开并发**：normal 档含建品/下单/改客户等**写用例**，并发写同一套共享
  dev 库会互相污染（假失败）并加速污染 dev 库。**假失败的实际后果已查实**：本 workflow 的失败
  步骤会按同标题去重守卫建 `[Agent Eval] 生意管家冒烟评测失败 — <date>` issue，而
  `flaky-triage.yml` 的 `workflow_run.workflows` 白名单（`PR Check` / `Mini-App CI` /
  `AI Agent Service Unit Tests` / `Bmini-App CI`）**不含**本 workflow ⇒ 假失败**不会被自动重跑
  兜住**，直接落进 issue 台账、被读成真失败。
  ⇒ 本入口**保持严格串行**（`EVAL_CONCURRENCY` 有意不设）。
- **⑤ 登记但**不实现**的下一步假设：降本的正解可能是「换时机」而非「换环境」**。
  #4262 的逐字裁定是「**不要自动进行验证，都是重复的验证，白白消耗成本**」
  「**手动集中跑一次即可**」⇒ 与「把本入口改为**按需/集中触发**」同向，且这条
  **不缩减"跑什么、判什么"，只改"何时跑"** ⇒ 代价与收益都比"换环境"小得多。
  ⚠️ **本单不动触发面**（仍仅 `workflow_dispatch`），仅登记该假设供裁定。
- **⑥ 未真跑 / 边界（照实登记，§19.1）**：**并发下的"假失败 0"读数本单未实测**（成本纪律 #4262
  禁止自动派发真实 LLM 评测）⇒ 本单只给零成本结构性证明与 ② 的推演，**不得**读成"已验证"；
  起栈固定成本与 LLM 调用成本本单**未做任何优化**。
- **⑦ 守卫（均有注入式红证）**：`tests/unit_ci_workflows/test_agent_eval_deployed_env_lock.py`
  —— 锁 ① 打已部署环境（不许悄悄改成本地栈）② 覆盖面不收窄 ③ 共享环境不开并发
  ④ 栈机件 ⇔ 家族登记（不许"半改造"）⑤ 非内置 secrets 引用只增不免审
  ⑥ 仍仅手动触发 ⑦ 本结论留痕 ⑧ 分道不丢用例 ⑨ runner 缺省并发仍回落 1。

#### 3.9.1 若将来要启用隔离模式：一次集中实测怎么做（**当前未实测，勿读成结论**）

```bash
# 前提：#4262 成本纪律 —— 只在"需要读数"时手动集中跑一次，不自动派发；两条腿各一次。
# ① 对照腿（串行基线）：把并发压到 1
gh workflow run <isolated-mode-workflow>.yml -f concurrency=1 -f persona=mibao
# ② 实验腿（并发 6）：同 SHA、同用例集、同 persona，只有并发度不同
gh workflow run <isolated-mode-workflow>.yml -f concurrency=6 -f persona=mibao
# ③ 读数（**只看这三个字段 + 用例结论集合**）：
#    · artifact「eval-summary-<persona>.json」的 run_key.executed_count（条数必须相同）
#    · 同文件的 completion.ok / failed 用例 ID 集合（两次的**失败集合**必须一致）
#    · job 墙钟（gh api .../actions/runs/<run>/jobs 的 completed_at - started_at）
# ④ 离线复算（零成本，可随时重放）：用实验腿日志的逐条 `⏱ <ID> start=` 耗时代入
#    tests/agent_eval/local_runner.py 的 serialize_seconds，与实测墙钟比对；
#    两者背离 ⇒ 说明串行道被并行道压住的程度与模型假设不同，先查这个再谈提速。
```

#### 3.9.2 分诊：并发假失败 vs **隔离不足**（否则会把隔离缺陷当业务缺陷修）

按顺序四步，**每一步都有可执行判据**（零 LLM 的部分先用起来）：

1. **先判"是否同一用例在串行下也红"**：取该失败用例 ID，用 `-f case_ids=<ID>` 在**串行**
   （`concurrency=1`）下复验。串行仍红 ⇒ **不是并发问题**，走业务/用例资产归因，**停止**本分诊。
2. **再判"是否撞上了没被声明覆盖的共享资源"**：看失败用例与**同时段**其他用例是否写了同一个
   全局命名空间（员工姓名 / 客户手机号 / 商品名 / 分类名 / 加工项名）。判据形态 = 该用例的
   `namespaces` 声明是否与写方的声明**有交集**；**无交集却被改写** ⇒ 属于
   `tests/unit_ci_workflows/test_eval_product_name_pollution.py` 记的"**单一声明者 = 零隔离**"形态
   ⇒ **隔离不足**，治法是把**写方**改成不写共享名（不是调小并发）。
3. **看 summary 的桶，不要只看红**：`precondition_not_applied(declared:…)` 族 ⇒ 前置没被应用，
   **该用例红/绿不可归因于 agent**（`case_asset_failures` 桶）；`blocked` 与 `failed` 是两件事
   （见 §16.7 的两组阻塞条目口径）。把它们算成"业务缺陷"是本条要防的误判。
   🔵 **`env_missing`（issue #9280）= 环境前置缺失**：用例在 `.github/cases/*.yml` 里**显式声明**
   `requires_env`（当前唯一登记值 `IMAGE_GEN_API_KEY` ⟶ 工具码 `IMAGE_GEN_UNAVAILABLE`
   = 未配置 Key / 开关关闭），且 `must_succeed` 只因该前置的已知环境码失败、**没有别的失败**
   ⇒ 该用例**本轮未验证**：既不是产品缺陷、也不是用例缺陷（别去查 agent 行为，去配凭证）。
   ⚠️ 它是**非阻塞**键（不要求谁改代码），但**必须**出现在 `completion.reason`（`ok=true` 时也写
   「环境前置缺失 N 条…未验证」）与 closeout 的桶分解里，逐条状态是「环境缺失（未验证）」——
   「非阻塞」不等于「可以静默消失」；**没声明 `requires_env` 的用例不享受该归类**（照旧判红）。
4. **最后才谈波动**：同一用例在同并发度下**重跑**从红转绿、且首跑指纹在**跨 run 台账**
   （`AGENT_EVAL_FLAKE_LOG` artifact）里**复发** ⇒ 按波动处理；**只出现一次**才可暂判 `llm-noise`。
   ⚠️ 「重试到过」**不许**用来掩盖隔离缺陷 —— 第 2 步一旦命中，必须先修写方。




### 3.10 决策记录：**自动真实 LLM 触发清零**（#4974，2026-09-21 用户裁定）

> **一句话**：用户裁定「**完全停止真实 LLM 评测定时任务，改为只能人工手动跑**」⇒
> 删除 `post-deploy-eval.yml` 的最后一条 cron（`0 3 * * 1`，每周一）——
> 全仓自动真实 LLM 触发由 **1 条 → 0 条**，评测**只能由人显式派发**。

- **被删对象（先核清，再删）**：`post-deploy-eval.yml` 的 `schedule: 0 3 * * 1`
  （双 persona normal 全量，单次 ≈ mibao 84-90 + xiaobu 36-39 ≈ **122-126 场**真实多轮会话，
  按 run artifact `run_key.executed_count` 实测）。它是 #4262 收敛后**唯一**还在由 cron 付费的评测。
- **落地（before → after）**：

  | 项 | before（#4262 后） | after（#4974） |
  |---|---|---|
  | `post-deploy-eval.yml` | `schedule: 0 3 * * 1`（每周一 11:00 CST） | **删除**（`on:` 只剩 `workflow_dispatch`） |
  | 自动真实 LLM 触发总数 | **1** | **0** |
  | 宽度覆盖（长期漂移兜底） | 由 cron 承担 | **由人显式派发承担**（没人派发 = 没有周期信号，代价已知并接受） |

- **不变量（没被砍）**：① `workflow_dispatch` 手动入口全部保留（评测仍可执行）；
  ② 判定口径（`completion_verdict` + 失败去重建 issue）一字未改；
  ③ `schedule` 的**接线**（`if:` 事件分支 / 抑制判据 `MODE=schedule` / 档位回落）
  **有意保留在原地** = 将来恢复定时的**前置条件**（同 #3367 的档位特判范式）。
- **守卫（机械判据，均有红证）**：`tests/unit_ci_workflows/test_behavior_eval_pr_thin.py`
  —— 白名单由「1 条周级 cron」改为**空集** + 「任何真实 LLM workflow 自动触发必须为空」
  + 「数量恰好 0」+「`post-deploy-eval` 不得再有 `schedule`」
  +「`schedule` 接线必须存活（恢复定时的前置条件）」+「注入 `schedule` 必红」；
  `test_xiaobu_adversarial.py` / `test_agent_eval_deployed_env_lock.py` 的「仅手动」判据口径同步
  （判据本身**未放宽**，只是口径文字从"1 条"改为"0 条"）。
- **未实装 / 边界（照实登记，§19.1）**：① agent 侧"不自动派发"仍**只有指令约束**
  （提示词 + 技能口径），**没有机械锁** —— 静态锁拦不住 agent 主动 `gh workflow run`；
  ② 非 LLM 的定时任务（`fixture-record` 月度重录 / `drift-audit` 每日静态审计 / `deploy-*`
  部署对账）**不在本单范围、未动**。


## 四、与生意管家研发模式的衔接

- 档位纪律 / 全量降频 / 完成定义 / **门禁矩阵（含量化 blocking 属性）**：`migao-dev-flow` §16（§16.5）；
- **并行修复原则（发现即并行，合并串行）**：仓库 `AGENTS.md` 铁律 6 + `migao-dev-flow` §17；
- **用例编写陷阱**（卡回放/答卡/自包含化 7 条实证坑）：`migao-dev-flow` §13.5；
- 结论档协议（L1/L2/UA + 双裁判 + 证据链）：`migao-acceptance` + `docs/testing/acceptance-protocol.md` v1.3；
- 提交前/迭代中体检：§13（行为改动映射用例）、§13.3（bug 沉淀有效性验证）；
- 三把工具（verify-all / check-ui-regression / contract-check）保证"不崩、契约对"，
  本文档与 §16/§17 保证"评测在正确的环境、用正确的档位、以可判定的标准下结论，且修复并行不串行"。
