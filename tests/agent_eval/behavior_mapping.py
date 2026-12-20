"""行为改动 diff → 评测用例映射（issue #3502：把 migao-dev-flow §13.2 映射表落成可执行代码）。

## 为什么要 diff 驱动

`migao-dev-flow` §13.2 早就规定了「改动类型 → 必跑用例」的映射表（改下单引导/加工项 →
OR-016、改售后 → AS-007、改建品 → PR-019、改交互卡 → CH-010/CH-019…），
但落地方式一直是**人工**：靠人（或 agent）记得读完 diff 再手敲
`local_runner.py case <ID>`。两个事实让它不可靠：

1. **漏跑没有信号**：§13 是铁律，却没有任何机制检查它跑没跑 —— 漏了不会有红灯，
   只有等下一轮验收/线上问题才暴露；
2. **PR 门禁太窄**：PR 上的 Agent Eval 只有 smoke 档 7 条（跨域抽样，回答的是"没崩"），
   改一行 `order_skill.py` 时可能一条订单用例都没跑到 → 行为回归要到合并之后才发现。

所以把那张表写成**纯函数**：输入改动文件列表，输出该跑的用例 ID。
口径仍来自 §13.2，不新造标准。

> ⚠️ **#4275（2026-09-21，用户裁定，承接 #4262「不要自动进行验证」）**：消费它的
> `.github/workflows/agent-behavior-eval.yml`（在每个行为 PR 上**自动贴映射评论**）已**整体删除**
> ⇒ 本模块**没有 workflow 消费方了**。调用者改为**人 / agent 按 §13.2 做零成本映射**
> —— 能力一字未减（本模块是**零依赖纯函数**，本机直接可调），删的只是"自动触发 + 自动评论"
> 这个入口（它的唯一产物是 PR 评论，绑死 PR 上下文 ⇒ 改不成有意义的手动档）。

## 契约

- `map_changed_files_to_case_ids(paths)` → 去重、按用例 ID 字典序稳定排序的列表；
- 命中多条规则取**并集**（同一文件既可能是 agent prompt 又是订单 skill）；
- 存在 AI 行为文件（`backend/ai-agent-service/app/`、`tests/agent_eval/`、`.github/cases/`）
  但无任何规则命中 → 返回 `DEFAULT_BEHAVIOR_CASES`（宁多跑几条，不漏跑）；
- 完全没有 AI 行为文件 → 返回 `[]`（非行为改动不该烧真实 LLM token）；
- **规则只锚定 agent 本体源码**（`BEHAVIOR_SOURCE_PREFIXES`）：用例/测试/文档路径
  （`tests/**`、`.github/cases/**`）永不进规则桶（阻塞），只能落兜底网（#3551 假阻塞修复）。

零第三方依赖是硬要求：原 workflow 的 map job 只装系统 python3（不 pip install），
本机手调与单测也要秒级跑完（§16.1 的 L0 静态层）。
"""
import re

# ── AI 行为域（只有这些路径的改动才可能触发行为评测）──
# 原与 `agent-behavior-eval.yml` 的 `on.pull_request.paths` 是同一口径的两种表达
# （workflow 用它做触发器过滤，这里用它决定"要不要跑/跑默认集"）；该 workflow 已于
# #4275 整体删除 ⇒ **本元组是这一口径的唯一真值**（映射的调用者按 §13.2 直接用它）。
AI_BEHAVIOR_PATH_PREFIXES = (
    "backend/ai-agent-service/app/",   # agent 本体：skills / tools / prompt / 交互卡
    "tests/agent_eval/",               # 评测基建（改了它，评测口径本身就需要复验）
    ".github/cases/",                  # 用例单一源（改用例 → 用例本身要真跑一遍）
)

# ── 规则作用域（#3551：规则只能锚定这些路径 = agent 本体源码）──
# 只有本体源码的改动才可能与用例有**因果**；用例/测试/文档路径一律走兜底网（不阻塞）。
# 详见 MAPPING_RULES 上方的「统一约定」注释与 TestRulesAnchorToSourcePaths。
BEHAVIOR_SOURCE_PREFIXES = (
    "backend/ai-agent-service/app/",
)

# ── 改动类型 → 必跑用例（逐条对应 migao-dev-flow §13.2 映射表；按声明顺序匹配，可命中多条）──
# 为什么是「文件名/路径」而不是「语义」：CI 里只能拿到 `git diff --name-only`，
# 没有 AST、也不该猜语义 —— 正则覆盖 §13.2 里列出的改动承载文件即可，
# 过细则漏（改 skills/ 别名也要跑），过宽则烧 token。
#
# ⚠️ 统一约定（#3551 追加，2026-09-14 实证的假阻塞红）：
#   **规则只锚定 agent 本体源码**（`BEHAVIOR_SOURCE_PREFIXES` 内的路径），
#   绝不允许匹配 `tests/**`、`.github/cases/**`、`docs/**` 等用例/测试/文档路径。
#   为什么：规则命中 = 阻塞型门禁，前提是「改动真的影响行为」；而按关键词匹配路径时，
#   一个**测试文件名**就能触发规则 —— 实证：新建 `tests/test_admin_api_client_kwargs_guard.py`
#   （文件名含 `guard`）让改 finance 工具的 PR 被判成"命中防御规则" → DF-011/DF-012 以阻塞强度
#   跑，与本 PR 改动无因果 → **假阻塞红**（每次都要人/agent 花时间证伪，还会诱使去修不该修的东西）。
#   假阻塞比没有门禁更糟（§16.5：规则桶阻塞的设计前提就是因果性）。
#   过滤在 `map_changed_files_with_source` 里**集中实现**（不是靠每条正则自觉）——
#   这样将来新增规则也不可能误触用例/测试路径。不变量测试见
#   `backend/ai-agent-service/tests/test_behavior_mapping.py::TestRulesAnchorToSourcePaths`。
MAPPING_RULES = [
    # 下单引导 / 加工项询问 / 金额计算 → OR-016、OR-028
    # （order_skill.py 是 Skill 本体，order_create/order_query 是下单与查单两个 Tool）
    # OR-028（#3666）：数量语义放宽为 DECIMAL(10,2) 的端到端金额回归网 ——
    #   改 order_create 的数量 schema（integer→number）必须真跑一次，否则"小数保真"只靠单测证明。
    (r"app/graph/skills/order_skill\.py|app/tools/order_create\.py|app/tools/order_query\.py",
     ["OR-016", "OR-028"]),
    # 换货 / 售后工单引导 → AS-007
    (r"aftersales|after_sales", ["AS-007"]),
    # 建品（属性 / 参数完整性）→ PR-019
    # ⚠️ 关键词收窄（#3624）：原为 `processing_item`（裸词），把**加工项目录**的
    # `app/tools/processing_item_manage.py` / `processing_item_query.py` 一并吞进商品域
    # → 改加工项写路径推出的却是建品用例（断言 `product_manage(action=create)`，
    # 与目录 CRUD 无因果），而加工项目录自己的 PP-* 用例一条没跑（#3591 收口实测）。
    # ⚠️ 2026-09-19（#4371 商品↔加工项解耦）：正则去掉 `product_processing_item_manage`
    # （该工具**已删除**——商品不再持有加工项，留着就是死锚点），锚定用例由
    # `["PR-019","PR-020"]` 收为 `["PR-019"]`（`PR-020`「建品加工项价格落库盯防」整条用例
    # 已随解耦删除：其断言对象 `processingItemConfigs.finalPrice` 不存在了）。
    # 规则桶**未放宽**：改 product_skill / product_manage 仍必跑 PR-019（建品规格落库）。
    (r"product_skill|product_manage",
     ["PR-019"]),
    # 交互卡渲染 / 前端 → CH-010、CH-019
    (r"interact\.py|interactive|card", ["CH-010", "CH-019"]),
    # 图片 / 视觉链路 → CH-021、CH-026
    (r"vision|image|图片", ["CH-021", "CH-026"]),
    # 防御 / 熔断降级 / 边界 → DF-011、DF-012
    # 两类载体都列出：① 真实承载防御逻辑的源码（否则该规则近乎空转 —— 实测全仓仅
    # `app/graph/clarify_guard.py` 命中，而熔断/降级所在的 `app/core/*` 反而落进兜底网 = 不阻塞，
    # 真信号比假阳性还弱）；② 历史关键词（guard/defense/injection）保留，防将来这些文件落地时漏掉。
    (r"clarify_guard\.py|circuit_breaker\.py|app/core/fallback\.py"
     r"|app/graph/skills/base_skill\.py|guard\.py|defense|injection|inject",
     ["DF-011", "DF-012"]),
    # agent 声明 / prompt（澄清、多轮、转人工口径）→ CH-003、CH-022
    (r"app/agents/|prompt", ["CH-003", "CH-022"]),
    # 客户档案（更新档案 / 标签 / 客户域引导词）→ CU-003、CU-004
    # §13.2 映射表原**缺客户域**（#3551 补齐）：改 `customer_manage.py` 写路径不映射任何用例 =
    # 客户域行为改动逃过映射门禁（旁路发现，与"姓名静默丢弃"同一轮修复）。
    # 承载文件 = 客户档案 Tool 本体 + 客户域 Skill/prompt/示例（相对 app/ 的路径）。
    (r"customer_(manage|skill|general_skill)|prompts/customer\.md|SKILL-customer|EXAMPLES-customer",
     ["CU-003", "CU-004"]),
    # C 端下单采集 Skill 本体（`customer_order_skill.py` 的**内联 L4 prompt**）→ OR-037 —— #4454 补齐。
    # 为什么必须补：C 端 6 个域的领域规则**大量写在内联 prompt**（不是 `prompts/{skill}.md`）——
    # 实测 `prompts/customer_order.md` **不存在** ⇒ 上方 `prompt` 关键词规则与
    # `prompts/order.md` 规则**都命不中**它 ⇒ 改 C 端下单采集口径（本单补的「术语映射」段就在
    # 这里）此前**一条 OR 用例都不跑**（§19.1「改了 X 门禁一条 X 的用例都没跑」同族）。
    # ⚠️ 本规则与上方 customer 规则是**并集**：`customer_order_skill.py` 也命中
    # `customer_(manage|skill|...)` ⇒ 会一并选中 CU-003/CU-004（那是**有意**的：该文件里
    # 内联 prompt 的下单流程与客户域共用 `customer_address_query` 预填口径）。
    (r"app/graph/skills/customer_order_skill\.py", ["OR-037"]),
    # 人事（员工 / 角色）Skill 本体 → HR-001（员工列表 → employee_manage(list)）、
    # HR-005（建角色 + 分配权限 → role_manage(create) + **确认卡轮**）—— #3624 补齐。
    # 为什么现在必须补：#3577（产品裁定「交互形态统一」）刚给 staff 绑上 `interact`
    # （写操作 confirm 卡），交互形态变了；此前改这个文件**零 HR 用例**（落兜底网 = 只报告）。
    # 为什么是这两条（读过用例真实内容）：HR-001 覆盖 employee_manage 绑定，HR-005 覆盖
    # role_manage 绑定 + validate→confirm→execute 的确认链。刻意**不**含 HR-002/HR-003
    # （employee_manage 写路径）：本地 flake 台账里它们是 `reproducible` 红（非波动），
    # 放进强信号集 = 每个改 staff 的 PR 恒红且与本 PR 无因果（假阻塞）。
    (r"app/graph/skills/staff_skill\.py", ["HR-001", "HR-005"]),
    # 系统配置（设置 / 站内通知）Skill 本体 → ST-003（改密码 → settings_manage(change_password)
    # + 确认）、ST-005（标已读 → notification_manage(mark_read)）—— #3624 补齐。
    # 两条分别覆盖该 skill 的两个需确认写工具（settings_manage / notification_manage），
    # 也就是 #3577 补绑 interact 后最需要真信号的两条写路径。
    # 🔎 **2026-10-16（issue #7048 P1 · 新增项 9）复核：本映射与新能力一致，无需改** ──
    # 上游三度改判后逐条核对（**不是照抄**）：
    #   · #5302（2026-09-25）把 `notification_manage` 收窄为只读（`mark_read` 从源码删除）
    #     ⇒ 当时本映射的 `mark_read` 口径**已不可达**（应改判而**未**改 —— 本注释即补登记）；
    #   · #7040/#7049（2026-10-16）按用户「能力边界 终版」（**变更 ✅**）把 `mark_read` /
    #     `read_all` **接回**（`notification_manage.py` 的
    #     `VALID_ACTIONS = {list, unread_count, mark_read, read_all}`、`read_only = False`）；
    #   · #7048 P1 把 `ST-005` 按新能力重锚（期望 = `notification_manage(action=mark_read)`，
    #     见 `.github/cases/settings.yml`）。
    # ⇒ 现取真值：`settings_skill.py` 仍绑定该工具（判据 = `test_mibao_b_end_readonly.py`
    #   的「变更工具必须真的可达」正向判据），`ST-005` 是它的写路径用例 ⇒ **本映射逐字仍然正确**。
    # 判据（会红）：`tests/unit_ci_workflows/test_behavior_mapping_tool_coverage.py` +
    # `test_behavior_mapping_guard_family_coverage.py`（映射 ⇄ 工具面/守卫族的类级守卫）。
    (r"app/graph/skills/settings_skill\.py", ["ST-003", "ST-005"]),
    # 数据分析（看板 / 财务 / 会话）Skill 本体 → DA-004（会话监控 → session_manage(monitor)）、
    # FN-001（登记线下收款 → finance_api(create_transaction) + 确认）—— #3624 补齐。
    # 同样按「需确认写工具」挑：data 绑的写工具是 finance_api / session_manage，各取一条；
    # 不取 DA-001~DA-003（dashboard_stats 只读，改 skill 绑定与否不由它们判定）
    # 也不取 FN-004（台账里 `reproducible` 红，同 HR-002/HR-003 的理由）。
    (r"app/graph/skills/data_skill\.py", ["DA-004", "FN-001"]),
    # 加工项目录（PP-*）→ PP-002（分类/目录查询，期望 `processing_item_query or
    # processing_item_manage`）、PP-006（计价方式 + 新增加工项，期望
    # `processing_item_query(keyword=打孔)` + `processing_item_manage(action=create_processing_item)`
    # + 确认轮）—— #3624 补齐。这是**目录 CRUD** 与商品建品（PR-019）的分界。
    # 台账提示 PP-002/PP-006 历史上 `reproducible` 红（多为 #3555/#3591 旧契约缺陷余波），
    # 已按 §14.2 记入归因队列；本门禁现为「报告制」，不会阻塞合并。
    (r"app/tools/processing_item_manage\.py|app/tools/processing_item_query\.py",
     ["PP-002", "PP-006"]),
    # 加工单域（PG-017「概念区分 / 真值路由」；PG-013/015/016 的 LLM 行为）→ 承载文件 =
    # order skill 本体 + prompts/order.md。沿革：
    #   · #3917 下线期：加工单工具从注册表与 ORDER_TOOLS 移除（工具类文件保留）⇒ 改
    #     **工具实现文件**不映射 PG-013/015/016（当时它们 skip_reason 非空、对 agent 不可跑，
    #     锚了 = 挂不可跑用例 = 假阻塞）⇒ 本域唯一的行为承载是 order skill / order prompt
    #     的概念区分口径 → PG-017。
    #   · **#4196 恢复接入后**：三条 PG 已回到可跑集（skip 清空），但**本规则集仍不加**
    #     `app/tools/processing_order_*.py` 桶 —— 这是**有意为之**（不是漏改）：该桶会进
    #     blocking 规则族 ⇒ 每次改这三个工具文件都吃一遍真实 LLM 规则桶（#3551「规则过宽
    #     ⇒ 假阻塞红」同型；本域 PG-013/015/016 还有状态机走位、成本更高）。确定性回归由
    #     L0 单测承担（`tests/test_tools_processing_order_*.py` 直测类 +
    #     `test_tools_processing_order_issue_optional_contract.py`），而**行为侧**凡改
    #     prompts/order.md（口径所在）必命中本规则 ⇒ PG-017 必跑。若后续要把工具实现文件
    #     也锚进来，须先按 §14.5 评估规则桶的成本与稳定性（当前不加）。
    # 注：order_skill.py 同时命中第一条规则（OR-016/OR-028），并集去重。
    # general.md 亦承载加工单≠加工项兜底口径（#3921，L2 落 general 时防混用）。
    (r"prompts/order\.md|prompts/general\.md|app/graph/skills/order_skill\.py", ["PG-017"]),
    # 路由层（rule_matcher.py / nodes.py）**不加**规则桶（#3725 决策闸门 + #3921 复核）：
    # 路由文件是高流量共享层，进 blocking 桶会让每个改动吃到真实 LLM 规则桶（#3551
    # 「规则过宽 ⇒ 假阻塞红」）；PG-017 首跑即 0 分，稳定性远未到校准门槛。加工单路由的
    # 确定性回归由 L0 单测承担（test_rule_matcher.py TestProcessingOrderRouting +
    # test_graph_nodes.py test_processing_order_signal_escapes_product_lock，#3921），
    # 概念区分的评测守护经 prompts 规则（本 PR 必改 prompt ⇒ 必触发 PG-017）间接生效。
    # ⚠️ 2026-09-19（#4371 商品↔加工项解耦）：原「商品侧加工项挂载 Tool」规则
    # `(r"app/tools/product_processing_item_manage\.py", ["PP-001", "PP-003"])` **整条删除** ——
    # 该工具（给**商品**增删加工项）随「商品不再持有加工项」退场，文件已删；
    # 其锚定的 PP-001/PP-003 两条用例也整条删除（它们的期望就是该工具的 `action=add`）。
    # 删除不是放宽门禁：规则指向的**承载文件与用例都已不存在**，留着只会是死锚点。
    # 加工项目录侧的行为锚点仍由下方 `processing_item_manage/query` 规则承担（PP-002/PP-006）。
    # 守卫代码的共享载体 `base_skill.py` → 转人工族 CH-013/CH-014/CH-015 —— #3624 追加。
    # 为什么：base_skill 的守卫判据（不满情绪→建议 interact 卡→用户确认后转人工；
    # 用户拒绝后本会话不再自动建议；显式「转人工」不经建议卡直接转）正是这三条用例的
    # 行为面，而此前改它只命中防御规则 DF-011/DF-012（幂等重试 #3564 收口实测）。
    # 与防御规则是**并集**（同一个文件两类守卫），不是替代。
    # ⚠️ 明确**不含** OR-016：该用例当前自相矛盾（`user_inputs[1]` 裸文本 vs `order_before`
    # 时序断言，另一包校准中），挂上去会让每个改 base_skill.py 的 PR 吃到规则命中红
    # （仓库级红，与 #3551 的 DF-011 假阻塞同型）—— 待校准合入后再补。
    # 覆盖范围**扩到搬迁家族**（issue #4049）：`execute_skill` 的 1699 行按职责搬进了
    # `app/graph/skills/execution/`，转人工守卫判据（不满情绪→建议 interact 卡→用户确认后
    # 转人工…）与写门禁链都随之搬走 ⇒ 只锚 `base_skill.py` 会让「改了守卫却一条 CH-* 都不跑」
    # （§19.1「判据自己选择沉默」）。故按**家族**锚定（扩正则，不是删规则、也不是放行）。
    (r"app/graph/skills/(?:base_skill|execution/[a-z_]+)\.py", ["CH-013", "CH-014", "CH-015"]),
    # 能力自我否定族（判据 = `capability_denial_text_hit` / `_scope_misattribution_hit` +
    # 回锁目标 derive 自注册表事实 `_flow_owner_skill`）→ OR-014 + 同类扫描出的 4 条 —— #3786 补锚。
    # 为什么必须补（实测形态 = 「修 A 却验 B」，与 #3725 / #3837 同族）：本文件里 `base_skill.py`
    # 的既有两条规则只锚了**转人工族**（CH-013/CH-014/CH-015）与**防御族**（DF-011/DF-012），
    # 而 PR #3785 改的正是这个守卫族（否定形态覆盖 + 回锁目标改为注册表事实）—— 它要恢复的行为面
    # 就是 OR-014（`order_create` 真实可达时会话自称"落单不归我管 / 不具备提交能力"
    # ⇒ `no_success(order_create)`）。修前映射实测（用同一纯函数复算）：
    # `CH-013, CH-014, CH-015, DF-011, DF-012` ⇒ **OR-014 不在集里** ——
    # 改了该守卫族的**唯一承载用例**却不会跑到它 = §13.3「修复必须重放」在**映射层**的漏洞
    # （不是"少跑几条"，是"修 A 却验 B"）。
    # 同类扫描（#3786 验收标准第 1 条要求"不要只补这一条"）——**族标记 = 两个登记处**：
    #   · `tests/unit_ci_workflows/test_denial_guard_or014_invariants.py`（L0 不变式，声明 OR-014）；
    #   · `backend/ai-agent-service/tests/test_capability_denial_guard.py`（行为面直测，
    #     声明 `OR-021, OR-022, OR-025, AS-009, CH-013, CH-014, CH-015`）。
    # 两边并集 ∩ **live 用例** = 本规则集：OR-021（缺收货信息不得自我否定）/ OR-022（新客不得拒单）/
    #   OR-025（物流正向查询）/ AS-009（售后进度正向查询）——三条都是"工具可达 + 能力不否定
    #   （权限类禁词）"的**同一判据**所判，且全在 xiaobu 腿（与 OR-014 同腿，不新起栈）。
    # ⚠️ 刻意**不含**（复核后排除，非凭猜）：
    #   · `PR-027`（设主图能力不误宣）/ `PR-026`：`skip_reason` 非空（#5247 B 端只读化）⇒ 不可跑，
    #     进规则桶就是 §19.1 的"挂不可跑用例 = 假阻塞"；
    #   · `DF-020`/`DF-021`（越权拒绝**不得被误判**为能力否定 = 同一判据的**负向边界**）：
    #     属**登记在案的边界** —— 它们由防御族规则（DF-011/DF-012，本文件里已锚 base_skill.py）
    #     覆盖同一文件面，逐条纳入需先按 §14.5 评估规则桶成本与稳定性（本单不加）。
    # ⚠️ 与转人工族、防御族是**并集**（同一文件三类守卫），不是替代；正则以 `execution/[a-z_]+`
    # 覆盖搬迁家族（#4049 实测：守卫接线搬走后只锚 `base_skill.py` 会漏跑，同转人工族）。
    # ⚠️ 仍然**不含** OR-016（该用例自相矛盾、校准中，理由见上一条）—— 本条点名的是能力自我否定族
    # 的 live 承载用例，不是"订单域用例"整体；`TestBaseSkillRules` 里两条断言分别钉住这两个方向。
    (r"app/graph/skills/(?:base_skill|execution/[a-z_]+)\.py",
     ["OR-014", "OR-021", "OR-022", "OR-025", "AS-009"]),
    # 转人工 Tool 本体 `human_handoff.py` → CH-015（显式「转人工」→ 如实告知无人工通道）
    # —— #3624 追加（写工具确认门禁包 #3606 交回）。
    # 为什么必须补：改这个文件此前落兜底网，而它"看起来命中规则"其实只是**测试文件名**
    # `*_confirm_guard.py` 撞上防御关键词 `guard` 的误报面（#3551 已集中过滤掉），
    # 真正该跑的转人工用例一条没跑。与 `base_skill.py` 的转人工族是**并集**：
    # 入口不同（Tool 本体 vs 守卫判据），故 CH-015 会同时被两条规则锚定（去重后只跑一次）。
    # ⚠️ 2026-09-19（用户裁定「不应该存在 human_handoff 这种东西，以后全是 AI 来判断」）：
    # 本条原锚 CH-008（建人工会话，客服工作台可见）/ CH-015 —— CH-008 已随工具退场标
    # **unrunnable**（断言不可满足，覆盖改指 admin-api + 工具直测单测），故从规则里移除：
    # 规则桶选中的必须是**跑得动**的用例，否则"改了文件却只选中一条不跑的用例"
    # = 门禁看起来有射程、实际零执行（§19.1）。仍锚 CH-015（live）。
    (r"app/tools/human_handoff\.py", ["CH-015"]),
    # 库存 / 「低库存」口径的承载文件 → PR-006 + PR-018（#3783 收敛包补锚）。
    # 病灶（与 #3725 的 OR-015 同族，形态=「改了 X，门禁一条 X 的用例都没跑」）：
    #   ① `MAPPING_RULES` 里**没有任何一条**锚定库存侧工具；② `DEFAULT_BEHAVIOR_CASES`
    #   也不含 PR-006/PR-018。实测（本包用同一纯函数复算 PR #3831 的变更集
    #   `inventory_manage.py` / `product_search.py` / `stock_semantics.py`）：
    #   `mapping_source=default_net`、`case_ids=AS-003,AS-007,CH-010,OR-015,OR-016,OR-017,PR-019`
    #   ⇒ 改了「低库存」口径，门禁**一条低库存用例都没跑**（兜底网只管主链路、且与改动无因果）。
    # 三个文件为什么同一条规则：`stock_semantics.py` 是**两工具共用的单点来源**
    #   （`LOW_STOCK_THRESHOLD` / `low_stock_phrase` / `low_stock_alert_threshold_schema`），
    #   改它必然同时影响两条工具路径 —— 拆成三条规则只会让「改单点来源」漏掉另一端。
    # 为什么是这两条（**读过用例真实断言**，不是按关键词猜）：
    #   · PR-006「低库存预警」= 低库存语义的**唯一**承载用例，其期望是
    #     `inventory_manage(action=low_stock_alert) or product_search(stock_status=low_stock)`
    #     —— 覆盖 `inventory_manage` 侧（#3831 的**真实行为变更**：不传 threshold 时
    #     默认 10→100 就在这条路径上）；
    #   · PR-018「查一下低库存商品的具体清单」期望 `product_search(stock_status=low_stock)`
    #     —— 显式钉住 OR 的**另一分支**。**必须**单列：PR-006 是 OR 断言，`product_search`
    #     单分支回归可被 `inventory_manage` 分支掩盖 ⇒ 只锚 PR-006 会留下一条"看着覆盖了、
    #     其实掩盖了"的假绿缝。
    # ⚠️ 为什么**不含** `PR-002`（复核后刻意排除，非凭猜）：它断言的是**另一个枚举值**
    #   `stock_status: out_of_stock`（库存≤0），`product_search.py` 的 `out_of_stock` 分支
    #   在 #3831 里**一行未改**（改动只在 `low_stock` 文案/阈值来源），且其 `data_checks`
    #   是 `data.products.length >= 0`（恒真 = 空断言）⇒ 挂上去只是给每个改库存工具的 PR
    #   多烧一条**非因果**用例（#3551「假阻塞比没有门禁更糟」的反向形态）。
    # ⚠️ 刻意**不含** `PR-004`（查库存 query）/ `PR-005`（调整库存 adjust）：它们覆盖的是
    #   `inventory_manage` 的**另外两条路径**，与本规则的声明覆盖面（低库存口径）不同面。
    #   这是**已知的、登记在案的边界**（见 `tests/unit_ci_workflows/
    #   test_behavior_mapping_tool_coverage.py` 的 `DECLARED_TOOL_FILE_COVERAGE`），
    #   不是"以为覆盖了"：改 query/adjust 路径时本规则不构成覆盖。
    # persona：PR-006 只在 mibao 可跑、PR-018 双端可跑（workflow 双端用例归 mibao 桶）⇒
    #   该规则派生出的 persona 矩阵 = `["mibao"]`，**xiaobu 腿不会被启动** —— 不存在
    #   「另一条腿必然 `exit 1`（禁止静默少跑）」的形态（不变量见上面那个 L0 文件名）。
    (r"app/tools/stock_semantics\.py|app/tools/product_search\.py"
     r"|app/tools/inventory_manage\.py",
     ["PR-006", "PR-018"]),
    # ── 算料 / 报价域（引擎本体 + C 端报价入口 skill）→ PR-013、PR-024、CH-043 —— #5034 补锚 ──
    # 病根（与 #3725 / #3783 / #3837 / #3786 **同族**，这是第四次复发）：`MAPPING_RULES` 里
    # **没有任何一条**锚定算料（`curtain_calc`）。修前实测（本包用同一纯函数复算 origin/main）：
    #   `app/tools/curtain_calc.py` / `app/graph/skills/customer_quote_skill.py` /
    #   `app/production/routing.py` → (`default_net`, DEFAULT_BEHAVIOR_CASES)，而
    #   DEFAULT_BEHAVIOR_CASES 里**算料/报价用例 = ∅**（兜底网还与改动**无因果**：
    #   只报告、连 issue 都不开）⇒ 改了算料引擎 / 口径 / 入口 skill，**一条算料用例都不跑**
    #   = §13.3「修复必须重放」在**映射层**的漏洞（"修了却没人验"）。
    #
    # 两个文件为什么同一条规则：`customer_quote_skill` **就是**提供 `curtain_calc` 的 C 端入口
    #   （PR-013 的 `persona: xiaobu` 说明即此 —— 生意管家工具集里没有该工具）⇒ 拆成两条只会让
    #   "改入口 skill"漏掉另一端。它此前连同族一起漏掉是**文件名形态**所致：
    #   `customer_(manage|skill|general_skill)` 匹配不到 `customer_quote_skill`
    #   （#4454 给 `customer_order_skill.py` 补 OR-037 时**漏掉的同族一处**，本单按"同类扫描"一并补）。
    #
    # 为什么是这三条用例（**逐条读过用例真实断言**，不是按关键词猜）：
    #   · PR-013「窗帘算料报价 - 褶皱倍数与用布量计算」（xiaobu，`skip_reason` 空）：
    #     期望 = `curtain_calc(window_width=3, window_height=2.5)`，`data_checks` =
    #     `data.fabric_meters > 0` / `data.total > 0` —— **米数与金额**的直接承载用例；
    #   · PR-024「米宝算料上限 - 定宽布买高 + 对花损耗」（xiaobu，`skip_reason` 空）：
    #     算料面**唯一**带 `output_verify` **值级**断言的用例（`fabric_meters: 10.2` /
    #     `formula_used: fixed_width` / `warning: __nonempty__`）—— 引擎算法改动若把数算错，
    #     只有它能当场变红（PR-013 只断 `> 0`，算成 1 米也绿）；
    #   · CH-043「顾客没指定门幅 ⇒ 模型把商品 SKU 门幅去重成候选集填进 curtain_calc」
    #     （xiaobu，`skip_reason` 空）：钉**引擎入参 schema / 填参**（`fabric_widths` 值级子集
    #     + `must_succeed`）—— 改 `curtain_calc` 的入参契约时它是唯一覆盖。
    # ⚠️ 刻意**不含**（复核后排除，非凭猜）：
    #   · `[backend-contract]` 的引擎覆盖登记条 CH-036（算料引擎确定性逻辑）/ CH-038（报价协商）/
    #     CH-042（门幅与加工类型自动选择）：`skip_reason` 非空 ⇒ 按调度语义进 `unrunnable`、
    #     **永远不会执行**，锚进规则桶 = 挂不可跑用例（§19.1「看着有射程、实际零执行」）；
    #     它们的确定性覆盖登记在 `traces.tests` 的单测上（`test_curtain_calc*.py`），不在本面。
    #   · `app/tools/craft_calc_config_query.py`（算料**配置**查询）：用例库零用例
    #     （`.github/eval-coverage-baseline.yml` 的存量缺口，跟踪 #3592）⇒ 锚它只能得到
    #     空射程或假阻塞；该边界与声明表一起被钉住（见 `TestCalcDomainRules` 的闸门断言）。
    # ⚠️ 三条用例同在 xiaobu 腿（单端 persona）⇒ 派生 persona 矩阵 = `["xiaobu"]`，
    #   **mibao 腿不会被启动**（#3653：persona 按命中的用例分桶派生）
    #   —— 不存在「另一条腿必然 `exit 1`（禁止静默少跑）」的形态。
    (r"app/tools/curtain_calc\.py|app/graph/skills/customer_quote_skill\.py",
     ["PR-013", "PR-024", "CH-043"]),
    # ── 算料产出的**真值源** → 生产进度 / 计件的承载用例 —— #5034 同批 ──
    # `app/production/routing.py` 是算料结果的**消费侧真值源**：`METER_KEYS` 的注释即写
    # 「主键 = **引擎真产出**」，`FOLD_KEYS` / `HOLE_KEYS` / `PANEL_KEYS` / `SET_KEYS` 逐键
    # 对应引擎产出（**米 / 折 / 孔 / 幅 / 套**），`qty_and_source()` 把 `calc_info` 换算成
    # **工序应做数量** ⇒ 改它就是改「算出来的米数怎么变成工序数量 / 单位」，行为面落在
    # 生产进度与计件问答（工序名 / 应做数量 / 单位 / 明细）。
    # 为什么是这三条（当下**唯一可跑**的承载面，逐条读过）：CH-039（米宝问生产进度，xiaobu）/
    #   CH-040（生意管家问生产进度，mibao）/ CH-041（生意管家查计件明细 = 工序/数量/金额，mibao）——
    #   `skip_reason` 全空，且分别是 `production_progress_query` / `piecework_query` 的
    #   **唯一**覆盖（覆盖门禁对"绑了却零用例"判阻塞）。
    # ⚠️ 它**不**锚 PR-013/PR-024/CH-043：那三条只看 `curtain_calc` 自身，`routing.py` 一行都
    #   不参与 ⇒ 锚上就是 #3551 实证过的「与改动无因果的红」（假阻塞）。
    #   按**因果**挑，不按"同域"挑 —— 这是本规则的**有意边界**（缩水即红，见
    #   `tests/unit_ci_workflows/test_behavior_mapping_tool_coverage.py` 的声明表）。
    # ⚠️ persona 分属两端（CH-039 → xiaobu；CH-040 / CH-041 → mibao）⇒ 两条腿各领本腿 ID，
    #   不会拿到外端 ID（#3822 的 `exit 1` 形态不成立；本断言由上面那个 L0 文件锁定）。
    # 家族补齐（#5034 同批**普查**发现，不是凭猜）：同血缘的**查询工具本体**同样零映射 ——
    #   `production_progress_query.py`（CH-039 / CH-040 的 `expectations` + `must_succeed`
    #   断言的就是它）与 `piecework_query.py`（CH-041 的**唯一**承载）⇒ 一并锚进同一用例集
    #   （改工具本体而一条本域用例都不跑 = #5034 病根的同族一处）。
    (r"app/production/routing\.py|app/tools/production_progress_query\.py"
     r"|app/tools/piecework_query\.py",
     ["CH-039", "CH-040", "CH-041"]),
]

# 无规则命中时的默认集（兜底网）：§13.2 各核心域的代表用例 + 曾**不可达**的关键用例。
# 为什么给默认集而不是"不跑"：AI 行为文件（如 app/main.py、app/graph/graph.py）改了
# 却匹配不到任何规则，说明**映射表本身没覆盖到**，此时静默跳过 = 把漏测伪装成"无需测试"。
# 跑一组核心域用例至少能证明主链路没被改崩（覆盖面窄，但比零信号强）。
#
# ⚠️ 口径（issue #3725 补记）：**兜底网成员必须"可达"** —— 既在映射结果里（否则无论改什么
# 文件都选不中 = 结构性不可达），又能被 `select_cases_for_persona` 在至少一个 persona 下
# 选得中、且 `skip_reason` 为空（否则会进 workflow 的 unrunnable = 在网里也不会执行）。
# 这条不变式由 `tests/unit_ci_workflows/test_behavior_gate_reachability.py` 锁定
# （关键用例登记表 + 真实入口见证 + 注入式红证），别再让射程被无声缩小。
#
# ── 本次补充（issue #3725）：三条**修前不可达**的用例 ──
# 修前实测（origin/main @41c9a83a）：OR-015/OR-017/AS-003 **既不在 MAPPING_RULES、
# 也不在本默认集** ⇒ 无论改什么文件，门禁都选不中它们。实证危害：PR #3718（修 OR-015
# "模块越界拒绝"）的真实 LLM 迭代档选中的是 CH-003/CH-013/CH-014/CH-015/DF-011/DF-012
# —— **修 OR-015 的 PR，自己的门禁没跑 OR-015**，作者只能另写纯函数探针自证。
# 补充理由（逐条有据）：
#   · OR-015（mibao）：run 34841029062 的结论档 `completion.deterministic_failures` 含
#     `OR-015` —— 能红、且红的是真行为缺陷（高价值信号）；
#   · AS-003（双端）：同一次结论档的 `deterministic_failures` = `['AS-003','CR-001',
#     'OR-008','OR-015','PG-016','PP-007']`；
#   · OR-017（xiaobu）：OR-015/OR-016「加工项闭环」的 **C 端对位用例**（§13.2 订单域）；
#     全量 xiaobu 腿通过 ⇒ 未观测到失败，入选理由是消掉"结构性不可达"、保住 C 端对位信号。
# **只补兜底网（只报告、不阻塞）**：给 `app/graph/nodes.py` 之类路由层加**阻塞型**规则桶
# 是另一件事（须先校准稳定性）——`:55-62` 记录的 #3551「规则过宽 ⇒ 假阻塞红」教训仍在，
# 故本 PR 刻意不动规则桶（红线见测试 `TestLayeringUnchanged`）。
# 成本：命中兜底网的 PR 从 4 条 → 7 条，按 persona 分桶后实为 **mibao +2 / xiaobu +1**
# （AS-003/OR-015 归 mibao，OR-017 归 xiaobu；见 PR body 的触发频率实测）。
# 顺序：字典序（与 `map_changed_files_to_case_ids` 的"去重 + 字典序稳定排序"契约一致，
# 让 workflow 的 `case_ids` 输出可跨机器比对）。
DEFAULT_BEHAVIOR_CASES = ["AS-003", "AS-007", "CH-010", "OR-015", "OR-016", "OR-017", "PR-019"]


def is_ai_behavior_file(path: str) -> bool:
    """路径是否属于 AI 行为域（决定"要不要触发评测"，见模块 docstring 契约）。"""
    return path.startswith(AI_BEHAVIOR_PATH_PREFIXES)


def map_changed_files_to_case_ids(paths: list) -> list:
    """变更文件路径列表 → 该跑的评测用例 ID 列表（去重 + 字典序稳定排序）。

    等价于 `map_changed_files_with_source(paths)[0]`（用例集口径只有一份实现，
    见该函数）。需要知道结果**来自规则命中还是兜底网**时用那个。

    Args:
        paths: `git diff --name-only` 的输出行（仓根相对路径，如
            `backend/ai-agent-service/app/graph/skills/order_skill.py`）。
            空串/纯空白项被忽略（diff 输出常带尾随空行）。

    Returns:
        用例 ID 列表；稳定排序保证同一 diff 在任何机器/任何次数下结果一致
        （workflow 的 `case_ids` 输出与 PR 评论要可比对，不能随机序）。
        没有任何 AI 行为文件改动 → `[]`；有但无规则命中 → `DEFAULT_BEHAVIOR_CASES`。

    注意：规则**只对本体的源码路径（`BEHAVIOR_SOURCE_PREFIXES`）匹配**；
    AI 行为文件的**存在与否**只决定 "默认集 / 空" 这条分支 —— 非 AI 行为路径（如纯前端样式）
    不会单独触发评测；用例/测试/文档路径（`tests/**`、`.github/cases/**`）永不命中规则桶，
    只能落兜底网（#3551：否则一个测试文件名就能造出与改动无因果的**假阻塞红**）。
    """
    return map_changed_files_with_source(paths)[0]


def map_changed_files_with_source(paths: list) -> tuple:
    """同 `map_changed_files_to_case_ids`，但额外给出结果**来源**（门禁分层用）。

    Returns:
        `(case_ids, source)`，`source` ∈：
          - `"rules"`：命中 MAPPING_RULES —— 改动确实落在该行为域，失败是**真信号**；
          - `"default_net"`：无规则命中、走 `DEFAULT_BEHAVIOR_CASES` 兜底网；
          - `"none"`：没有 AI 行为文件改动（不触发评测）。

    ★ 为什么要区分来源（issue #3502 门禁分层，2026-09-14 dogfooding 首跑实证）：
      规则命中的用例与"本 PR 改了什么"有**因果**（改 order_skill.py → OR-016 红 = 真回归），
      失败必须拦合并；而兜底网是"映射表没覆盖到"时的**网**，与本 PR 改动**无因果** ——
      实证：只改 `tests/agent_eval/behavior_mapping.py`（评测基建）就被兜底网里的
      CH-010（米宝下单表单化交互）判红，属无因果阻塞。故 workflow 对两者分层：
      `rules` → 阻塞；`default_net` → 只报告（PR 评论显式标注）。
      兜底网本身**不取消**：无规则命中时静默跳过才是更坏的选择（把漏测伪装成"无需测试"）。
    """
    changed = [p.strip() for p in paths if p and p.strip()]

    if not any(is_ai_behavior_file(p) for p in changed):
        return [], "none"  # 非行为改动：不触发评测（省真实 LLM 成本）

    # ★ 规则作用域：只有 agent 本体源码才可能"与本 PR 改动有因果"。
    #   用例/测试/文档路径（tests/**、.github/cases/**）在此被排除 → 永远不会进规则桶（阻塞），
    #   只能落兜底网（不阻塞）。#3551 实证：测试文件名含 `guard` 曾让 DF-011/DF-012 假阻塞。
    rule_scope = [p for p in changed if p.startswith(BEHAVIOR_SOURCE_PREFIXES)]

    matched: set = set()
    for pattern, case_ids in MAPPING_RULES:
        rx = re.compile(pattern)
        if any(rx.search(p) for p in rule_scope):
            matched.update(case_ids)  # 并集：一个文件可能同时命中多条规则

    if not matched:
        return list(DEFAULT_BEHAVIOR_CASES), "default_net"

    return sorted(matched), "rules"
