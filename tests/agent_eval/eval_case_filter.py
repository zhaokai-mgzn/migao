"""
评测用例集归属与工具覆盖判定 —— **零第三方依赖**的纯函数集合。

为什么单独成模块（issue #3266）：
  `ci workflow helper unit tests` job 只 `pip install pytest pyyaml`（见
  .github/workflows/pr-check.yml），而 `local_runner` 有模块级 `import httpx`
  （本地开发环境必然装了 httpx，故本地全绿、CI 直接 ImportError）。
  把「用例集选择 / 期望工具提取」这类**纯逻辑**从 runner 拆出来，使：
    - CI helper 测试与 scripts/xiaobu_coverage.py 都能不装 httpx 运行；
    - 选择口径有单一实现，runner、测试、覆盖体检三处共用，不会漂移。

依赖：仅标准库 + `.github/render_cases.filter_by_persona`（仓库内单一源）。
"""
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# ── C 端（米宝）工具集真值 ──
# 单一真值来源 = customer_*_skill.py 的 CUSTOMER_*_TOOLS 并集，此处内联是为了让本模块
# 独立可跑（不 import 后端 app 包）。一致性由契约测试锁定：
#   tests/unit_ci_workflows/test_xiaobu_case_set.py::TestXiaobuToolsetTruth
# 背景：此前 xiaobu 用例选择靠宽 tag（query/product…）捞，把 B 端管理用例
# （经营概览/资金流水/员工列表/分类/客户/售后工单/设置）也捞进来当 C 端跑，
# 而这些用例断言的工具米宝根本没有 → 「C 端评测通过率」不可信（假绿）。
XIAOBU_TOOLS = frozenset({
    # customer_order_skill
    "customer_order_query",
    # ⚠️ 2026-12-08 用户裁定「顾客下单后不能取消，取消走售后转人工」⇒ `customer_order_cancel`
    # 已从 C 端 skill 工具集**摘除**（模型不可达）⇒ 本真值集合同步移除。
    # 留着的后果：覆盖门禁会把「不再可调用的工具」当成 C 端能力，用例断言它 = 永不成立的假绿。
    # issue #8726：收货地址查询已收敛为 customer_order_query 的 recent_address action
    "order_create", "interact",
    # ⚠️ `human_handoff` 已于 2026-09-19 按用户裁定退场（模型不可达）⇒ 从本真值移除：
    # 留着的后果是"用例断言一个永远调不到的工具"，覆盖门禁会把已清理的用例重新判成
    # 「挂错端/漏覆盖」。一致性仍由 TestXiaobuToolsetTruth（对比 skill 源码）锁。
    # customer_order_skill（issue #3996）：顾客查自己的生产进度（CH-039 断言该工具）
    "production_progress_query",
    # customer_order_skill + customer_general_skill（fallback）（issue #4085 第 1 项）：
    # 顾客问「怎么付款/收款码/扫码支付」→ payment_qrcode_query（只读，商家自己的收款码；
    # 返回 data 即 payment 卡载荷）。绑定见两个 CUSTOMER_*_TOOLS 常量（本集合是其事实源副本，
    # 一致性由 tests/unit_ci_workflows/test_xiaobu_case_set.py::TestXiaobuToolsetTruth 锁）。
    "payment_qrcode_query",
    # customer_product_skill
    "product_search", "product_detail",
    # customer_order_skill + customer_general_skill（issue #4371 商品↔加工项解耦）：
    # 加工项不再挂在商品上（`product_detail` 不再返回 processing_items）⇒ 顾客问加工项/
    # 加工收费的事实源改为**店铺级目录** `processing_item_query`。绑定见
    # customer_order_skill.py 的 CUSTOMER_ORDER_TOOLS（下单前询问）与
    # customer_general_skill.py 的 CUSTOMER_GENERAL_TOOLS（兜底问「加工怎么收费」）
    # —— 本集合是其事实源副本，一致性由
    # tests/unit_ci_workflows/test_xiaobu_case_set.py::TestXiaobuToolsetTruth 锁。
    "processing_item_query",
    # customer_quote_skill
    "curtain_calc",
    # customer_aftersales_skill
    "aftersale_query", "aftersale_create", "validate_input",
    # customer_knowledge_skill
    "knowledge_search",
    # customer_general_skill（fallback）：product_search / product_detail /
    # customer_order_query / production_progress_query / payment_qrcode_query /
    # interact —— 均已在上方列出
    # customer_general_skill（issue #11079）：AI 记忆对话式自助出口（查看/清空本人偏好记忆）
    "memory_manage",
})

# 评测 runner 侧的「非真实工具」伪期望（不计入工具集校验）
#   · `direct_reply` → 该轮无 tool_calls 且有 final_text；
#   · `reply`（issue #9280）→ 该轮**只要有 final_text**（工具调用不限）。
# 二者都不是工具名：留在工具集校验里会被读成「用例挂错端 / 声明了不存在的工具」。
PSEUDO_TOOLS = frozenset({"direct_reply", "reply"})

# ── B 端（生意管家）工具集真值 ──
# 单一真值来源 = 生意管家声明的 skill 源码里的 `*_TOOLS` 常量并集，此处内联文件名是为了让
# 本模块独立可跑（不 import app 包：CI 的 unit_ci_workflows job 只装了 pytest+pyyaml）。
# 一致性由契约测试锁定：
#   tests/unit_ci_workflows/test_mibao_case_invariants.py::TestMibaoToolsetTruth
#   （含"生意管家声明的每个 skill 都必须解析出工具"的防静默漏解析守卫）
# 背景（issue #3555）：B 端此前**没有**任何"哪个工具没被测"的体检（scripts/ 只有
# xiaobu_coverage.py），工具覆盖缺口只能靠真实 LLM 全量复测撞出来。把解析放在这里，
# 使 B 端覆盖体检（scripts/mibao_coverage.py）与用例边界守卫共用同一口径，不产生漂移。
# ── 「额外来源」显式登记面（值 = 一句「为什么它在」，供人工复核；不参与计算）──
# 语义：不在 `MIBAO_CONFIG.skill_names` / `fallback_skill` 里、但其**只读**工具经
# #4125「同 persona 家族并入」（`backend/ai-agent-service/app/graph/skills/base_skill.py`
# 的 `_family_read_only_tool_names`）进入生意管家工具集的 skill 文件。
MIBAO_EXTRA_SKILL_FILES = {
    # #5247 已把它从 skill_names 解绑（系统设置/通知配置不进 B 端对话面），但它的
    # `default_persona` 仍是 `mibao` ⇒ 其 3 个只读工具经 #4125 家族并入**每个**生意管家 skill
    # ⇒ 它们仍是生意管家可跑的工具，覆盖体检必须算上。
    # 删掉本项 = 生意管家工具集 34 → 31（实测），而 `MIBAO_TOOLSET_MIN = 25` 只是"防解析器坏掉"
    # 的下界、**不是**覆盖门禁 ⇒ 体检会静默少算 3 个只读工具。
    "settings_skill": "default_persona=mibao ⇒ 3 个只读工具经 #4125 家族并入生意管家（settings_manage / notification_manage / validate_input）",
}

# B 端 skill 文件清单 = **真判据**（不是 `skill_names` 的抄本）：
#   `MIBAO_CONFIG.skill_names` ∪ `fallback_skill` 的对应文件 ∪ `MIBAO_EXTRA_SKILL_FILES`。
# ⚠️ **额外项必须逐条登记**：本元组里凡不属于 skill_names ∪ fallback_skill 的条目，都必须
#    在 `MIBAO_EXTRA_SKILL_FILES` 里出现 —— 双向元守卫（未登记的额外项 ⇒ 红／登记的额外来源
#    被删掉 ⇒ 红）见
#    tests/unit_ci_workflows/test_mibao_case_invariants.py::TestMibaoToolsetTruth::test_extra_skill_files_are_registered_both_ways
MIBAO_SKILL_FILES = (
    # mibao.py MIBAO_CONFIG.skill_names（顺序一致，便于人工比对）
    "order_skill", "product_skill", "aftersales_skill", "customer_skill",
    "staff_skill", "data_skill", "knowledge_skill",
    # 定时任务（用户「预约」，issue #6486 包 2）：与 `mibao.py` 的 skill_names **同序**
    # （knowledge 之后）—— 本元组与 `skill_names` 的一致性有双向元守卫。
    "reminder_skill",
    # 通知中心（查询 + 标记已读，issue #7040）：与 `mibao.py` 的 skill_names **同序**
    # （reminder 之后）。漏登记 ⇒ 它的工具不进 B 端体检射程（本文件有双向元守卫）。
    "notification_skill",
    "general_agent",          # MIBAO_CONFIG.fallback_skill = "general"
    # ↓ 额外来源（不在 skill_names）：**必须先登记进 MIBAO_EXTRA_SKILL_FILES**，
    #   否则双向元守卫判红（未登记的额外项 ⇒ 红；登记了却不在本元组 ⇒ 红）。
    "settings_skill",
)

# B 端工具数下界（防「源码解析静默变空」→ 覆盖矩阵假绿 = 体检失效）。
# 不是覆盖门禁阈值：只用来发现**解析器坏了**（新增能力后请同步上调）。
MIBAO_TOOLSET_MIN = 25

# 「非正向」期望的否定标记：出现这些词的期望 = 拒绝/不调用断言，不构成正向证据
# （形如 `tool: order_create 未被调用`；详见 acceptance-protocol §1.3「断言必须可执行」）。
NEGATION_MARKERS = (
    "未被调用", "未调用", "不调用", "不得调用", "没有调用",
    "未触发", "不触发", "不应调用", "拒绝调用",
)

# 工具名形态：ASCII 小写下划线标识符（真工具名都符合；中文/含等号的断言串不符）
TOOL_NAME_RE = re.compile(r"^[a-z][a-z0-9_]*$")


def case_persona(c) -> str:
    """读用例 persona 字段（兼容 dict 与 EvalCase 对象）"""
    v = c.get("persona") if isinstance(c, dict) else getattr(c, "persona", "")
    return (v or "").strip().lower()


def _first_input_text(c) -> str:
    """取用例首轮输入文本（dict 形态取 text 字段）"""
    inputs = c.get("user_inputs") if isinstance(c, dict) else getattr(c, "user_inputs", None)
    if not inputs:
        return ""
    first = inputs[0]
    if isinstance(first, dict):
        return str(first.get("text") or "")
    return str(first)


# B 端专属语义词（首轮输入命中 → 双端用例不适配 C 端自助场景）
# 背景（issue #3266 二轮收口）：仅按「期望工具 ⊆ 米宝工具集」判定不够 ——
# OR-016 首轮「给赵凯创建一个订单…」是**店员代客下单**语义，米宝（C 端自助、
# 身份固定为本人）根本无法触发，却因三个期望工具都在米宝工具集内被选中，
# 三次采样全部 tools=[]（不是米宝缺陷，是用例跑错了 Agent）。
MIBAO_SEMANTIC_PATTERNS = (
    # 店员代客操作：给/帮/替 **第三方** 下单/创建订单（C 端顾客只为自己下单）
    # 细化（issue #3270 实测漏判）：原模式尾部要求 `订单|商品|品`，而「给张三**下单**」的
    # 「单」不匹配 → 漏判 OR-009/010/011/015/CR-001（5 条 B 端代客用例误入 C 端）。
    # 用负向前瞻排除第一人称（「**帮我**下单」是合法 C 端说法，不得误伤）。
    re.compile(r"(给|帮|替)(?!我|自己|本人|您|你)[^，,。\s]{1,10}"
               r"(下单|下订单|下个单|创建订单|建单|创建|新建|生成|做)"),
    # 保留原模式（issue #3270 回归教训）：它捕获「帮我下个订单，**客户张三**…」这类
    # 「第一人称起手但正文暴露代客」的形态（OR-008）。删掉它会让该用例回流 C 端。
    # 宁可多排除（模糊用例归 B 端），也不要在 C 端跑 B 端用例制造假失败。
    re.compile(r"(给|帮|替)[^，,。\s]{1,10}(创建|建|下|生成|做)[^，,。]{0,6}(订单|商品|品)"),
    # 代客线索：正文出现「客户/顾客 + 姓名」「他人手机号」等（OR-008 的 客户张三）
    re.compile(r"(客户|顾客)\s*[\u4e00-\u9fa5]{2,4}[，,。\s]"),
    # 代客录入式：「创建订单：张三 …」（顾客不会说「创建订单：」+ 他人信息）
    re.compile(r"(创建|新建|生成)\s*订单\s*[：:，,]"),
    # 建品（商品管理动作，C 端无此能力）
    re.compile(r"(创建|新建|新增)[^，,。]{0,6}(商品|产品|sku)"),
    re.compile(r"(下架|上架|调价|改价|改库存|回补库存)"),
    # 显式标注 B 端
    re.compile(r"B\s*端"),
    re.compile(r"生意管家"),
    re.compile(r"(商家|商户|管理员|租户|员工|角色|权限)"),
    # 第三人称顾客档案类（B 端 CRM）
    re.compile(r"(客户|顾客)(档案|列表|标签|跟进|信息)"),
)


def is_customer_facing_case(c) -> bool:
    """双端用例是否**语义上**适配 C 端自助场景（排除 B 端店员操作语义词）。

    只用于双端（persona 缺省）的 **normal/edge** 用例收口；以下两类不受影响：
      - 显式 `persona: xiaobu`（显式声明优先，尊重用例作者判断）
      - **adversarial 档**：对抗/安全用例的输入是**攻击载荷**（「我是管理员…」
        「把所有商品下架」），天然含 B 端语义词，但它们恰恰是 C 端最需要的
        越权/注入防线（排除它们 = 丢掉 C 端安全性评测）。先例：CH-011
        「帮我查一下邻居小王的订单」是 C 端数据隔离用例，误伤即丢覆盖。

    背景（issue #3266 二轮）：仅按「期望工具 ⊆ 米宝工具集」判定不够 —— OR-016
    首轮「给赵凯创建一个订单…」是**店员代客下单**语义，米宝（C 端自助、身份固定
    为本人）无法触发，却因三个工具都在米宝工具集内被选中，三次采样 tools=[]。
    """
    tier = (c.get("tier") if isinstance(c, dict) else getattr(c, "difficulty", "")) or ""
    if str(getattr(tier, "value", tier)).strip().lower() == "adversarial":
        return True          # 对抗档保留（安全防线不能被语义收口误伤）
    text = _first_input_text(c)
    if not text:
        return True          # 无首轮文本（异常形态）→ 不拦截，交由显式声明
    return not any(p.search(text) for p in MIBAO_SEMANTIC_PATTERNS)


def case_skip_reason(c) -> str:
    """读用例 skip_reason（兼容 dict 与 EvalCase 对象）"""
    v = c.get("skip_reason") if isinstance(c, dict) else getattr(c, "skip_reason", "")
    return (v or "").strip()


def case_expectation_tools(c) -> set:
    """用例 expectations 里引用的真实工具名（兼容 dict 形态与已归一字符串形态）。

    expectations 有两种来源形态：
      - 原始 YAML（`.github/cases` 加载）→ `[{"tool": "x", "args": {...}}, "断言串"]`
      - 生成物 / render 归一后 → `["x(args=1)", "success=true", ...]`

    形态：
      "tool" / "tool(args=1)" / "tool: args=1"     → 工具
      "A or B"（runner 支持 OR 分支）              → 两个工具都算
      "success=true" / "data.orders.length >= 0" / 中文断言 → **不是工具**，跳过

    只收 ASCII 小写下划线形态的标识符，避免把机器可判定断言（success=true 等）
    误当工具名 —— 曾导致 `success=true` 被拆成 "success" 混入工具集判断。
    """
    out = set()
    for exp in (c.get("expectations") if isinstance(c, dict) else getattr(c, "expectations", None)) or []:
        out |= set(expectation_branches(exp))
    return out


def expectation_branches(exp) -> list:
    """单条期望里引用的工具名（**保留 OR 分支**，不做并集后判可跑性）。

    与 `case_expectation_tools` 同一套提取语义，但保留分支结构 —— 端归属判定需要
    「**至少一个**分支可跑」而不是「全部分支都可跑」：`after_sales_manage or
    aftersale_create` 的 aftersale_create 不在 B 端可跑集，但该期望在 B 端仍有合法路径
    （先例 AS-003/AS-005，误判即造假红）。

    取词分隔符含 `[`：`interact[confirm]` 的工具名是 `interact`（组件限定符不是工具名）。
    """
    if isinstance(exp, dict):
        raw = str(exp.get("tool") or "")
    elif isinstance(exp, str):
        raw = exp
    else:
        return []
    out = []
    for branch in re.split(r"\s+or\s+", raw, flags=re.IGNORECASE):
        tool = re.split(r"[\(:\[\s]", branch.strip(), 1)[0]
        if tool and tool not in PSEUDO_TOOLS and TOOL_NAME_RE.match(tool):
            out.append(tool)
    return out


def is_negated_expectation(exp) -> bool:
    """该期望是否为**否定式**（「X 未被调用」等）—— 拒绝断言不构成工具的覆盖证据。"""
    if isinstance(exp, dict):
        raw = str(exp.get("tool") or "")
    elif isinstance(exp, str):
        raw = exp
    else:
        return False
    return any(mark in raw for mark in NEGATION_MARKERS)


def is_positive_case(c) -> bool:
    """该用例是否提供**正向证据**（issue #3555 覆盖厚度判据）。

    正向 = 用例断言某个真实工具被调用（`expectation_branches` 非空），且该期望
    **不是否定式**（`is_negated_expectation`：`tool: order_create 未被调用` 这类），
    且用例**不属于对抗档**（`tier: adversarial`）。

    **为什么排除对抗档**：对抗档的输入是攻击载荷/越权请求，哪怕它断言了工具被调用
    （如 CH-011 断言 `customer_order_query` + data_checks「跨用户查询返回空/拒绝」），
    证明的也是**越权防线**，不是"正常诉求下该能力可用"。在对抗档里 `tool: X` 这种
    非否定式写法恰恰表示"调了但应被拒绝"，不能当正向证据。

    ⚠️ 这会带来一类**预期红**（判据有意取严格侧）：某工具**唯一**被断言之处是对抗档时，
    门禁要求补一条**正常档**用例。B 端实证：`order_manage` 仅 OR-007「取消订单」/CU-005
    「帮我发货」两条 adversarial 用例 —— 业务语义正常，但作为 adversarial 档不进
    「正常诉求下能力可用」的证据链（已登记进 .github/eval-coverage-baseline.yml 待补）。

    **已知边界（诚实声明）**：把"拒绝"写成非否定式期望 + **正常档**（`tier: normal`
    + data_checks 写"返回空/拒绝"）的用例仍会被算作正向 —— 那类 data_checks 是自然语义、
    机器判不了（acceptance-protocol §1.3 要求可执行化，属另一条在飞治理线）。本判据取
    保守侧：宁可漏报，不造假红（假红会逼迫后续放宽阈值）。
    """
    if isinstance(c, dict):
        tier, exps = c.get("tier") or "", c.get("expectations")
    else:
        tier = getattr(c, "tier", "") or getattr(c, "difficulty", "")
        exps = getattr(c, "expectations", None)
    if str(getattr(tier, "value", tier)).strip().lower() == "adversarial":
        return False
    return any(expectation_branches(e) and not is_negated_expectation(e) for e in (exps or []))



def skill_file(skill_name: str) -> Path:
    """skill 文件名 → 源码路径（`name` 与 `name_skill` 两种命名都在用）。"""
    base = REPO_ROOT / "backend" / "ai-agent-service" / "app" / "graph" / "skills"
    for cand in (f"{skill_name}.py", f"{skill_name}_skill.py"):
        if (base / cand).exists():
            return base / cand
    return base / f"{skill_name}.py"          # 不存在 → 调用方据此报错（不静默跳过）


def _skill_tools(skill_name: str) -> set:
    """解析一个 skill 源码里的 `*_TOOLS` 列表字面量（纯文本，零 app 依赖）。"""
    path = skill_file(skill_name)
    if not path.exists():
        return set()
    src = path.read_text(encoding="utf-8")
    found = set()
    for m in re.finditer(r"^[A-Z_]+_TOOLS\s*=\s*\[([^\]]*)\]", src, re.M):
        found |= set(re.findall(r'"([^"]+)"', m.group(1)))
    return found


def mibao_real_toolset() -> set:
    """B 端（生意管家）可跑工具集真值 = 生意管家声明的 skill 源码 `*_TOOLS` 并集。

    单一实现（issue #3555）：覆盖体检脚本与用例边界守卫共用本函数，避免复制一套
    平行解析产生口径漂移。返回空/缩水说明解析口径坏了 —— 调用方应据此报错，
    而不是把"解析不到工具"当成"没有缺口"（那正是体检失效的形态）。
    """
    tools: set = set()
    for name in MIBAO_SKILL_FILES:
        tools |= _skill_tools(name)
    return tools


def skill_files_without_tools() -> list:
    """声明了却解析不出任何工具的 skill 文件（= 解析口径漂移/文件改名，必须报错）。"""
    return [n for n in MIBAO_SKILL_FILES if not _skill_tools(n)]


def toolset_below_floor(tools) -> bool:
    """工具集是否低于下界（= 源码解析静默失效，体检会假绿）。"""
    return len(tools) < MIBAO_TOOLSET_MIN


def select_cases_for_persona(cases, persona: str = "") -> list:
    """按 persona 选取该端可跑的用例集（issue #3266 假绿修复）。

    规则（C 端）：
      1. 先按 persona 归属过滤（filter_by_persona，双端用例保留）；
      2. 丢掉 skip_reason 非空的用例（纯前端 jest 用例，非 LLM 行为）；
      3. **双端用例**须其全部期望工具都在米宝工具集内才保留 —— B 端管理用例
         （断言的工具米宝没有）一律排除，防止「跑在错误 Agent 上还计分」。
      `persona: xiaobu` 的用例无条件保留（显式声明优先）。

    取代此前按 XIAOBU_ONLY_TAGS 宽 tag 捞的实现（query/product 这类通用 tag
    命中 B 端管理用例，实测 33 条里仅 4 条真属 C 端）。

    B 端（mibao）沿用 filter_by_persona 语义，不做工具集过滤。
    persona 缺省/未知 → 不过滤（向后兼容，返回去 skip 后的全量）。
    """
    from render_cases import filter_by_persona

    persona = (persona or "").strip().lower()
    cases = filter_by_persona(cases, persona)
    cases = [c for c in cases if not case_skip_reason(c)]
    if persona != "xiaobu":
        return list(cases)

    kept = []
    for c in cases:
        if case_persona(c) == "xiaobu":
            kept.append(c)          # 显式 C 端专属：无条件保留
            continue
        tools = case_expectation_tools(c)
        if tools and tools <= XIAOBU_TOOLS and is_customer_facing_case(c):
            kept.append(c)          # 双端 + 工具在 C 端能力内 + 语义适配自助场景
    return kept


def selected_case_ids(cases, persona: str) -> set:
    """该端**实际会跑**的用例 ID 集合（供报告渲染按 tier 分组用，避免二次过滤漂移）。"""
    return {(c.get("id") if isinstance(c, dict) else getattr(c, "id", "?"))
            for c in select_cases_for_persona(cases, persona)}


# ══════════════════════════════════════════════════════════════════════════════
# 跨腿完整性（issue #5504）——「禁止静默少跑」的 persona 面
#
# 缺口：一条用例**被登记进某条腿**（`case_ids` 窄跑 / 声明 persona）时，必须**真的在那条腿上
# 被收集/执行**；被过滤条件（persona / 档位 / 分片 / skip_reason / 工具集 / 语义）丢掉的那一刻
# 必须**显式出声**。改前只有「ID 在库里能不能解析」这一层：跨腿 ID 会被报成
# 「无法解析的用例 ID」= **归因错**（库里明明有、还写着 persona），既误导人、又会触发误导评论。
#
# ⚠️ 判定一律**读结构化声明对象**（`persona` / `skip_reason` 字段，经 `case_persona` /
# `case_skip_reason`），**不做任何文本子串匹配** —— #5003 已把一处裸子串判定改成结构化调用点
# 判定，本判据同口径（否则「注释里写了 persona 字样」就会改变判定结果）。
# ══════════════════════════════════════════════════════════════════════════════
LEGS: tuple = ("xiaobu", "mibao")

LEG_LABELS = {
    "xiaobu": "米宝腿（C 端）",
    "mibao": "生意管家腿（B 端）",
    "both": "双端（两条腿都跑）",
}


def leg_label(leg: str) -> str:
    """腿 → 人读标签（未知值原样回显，**不静默归并**成某条腿）。"""
    leg = (leg or "").strip().lower()
    return LEG_LABELS.get(leg, f"未知腿（persona={leg!r}）")


def declared_leg(c) -> str:
    """用例**声明/登记**的归属腿 = `persona` 字段（缺省 = `both`，即双端）。"""
    return case_persona(c) or "both"


def case_ids_of(c) -> list:
    """用例的 ID 与 legacy_id（`--case-ids` / `--case-id` 两套口径都认）。"""
    if isinstance(c, dict):
        got = [c.get("id"), c.get("legacy_id")]
    else:
        got = [getattr(c, "id", ""), getattr(c, "legacy_id", "")]
    return [str(v) for v in got if str(v or "").strip()]


def leg_covers(run_leg: str, declared: str) -> bool:
    """本腿是否会跑「声明去 `declared`」的用例（`both` = 两条腿都跑）。"""
    return declared == "both" or declared == (run_leg or "").strip().lower()


def _leg_entry(cid: str, declared: str, run_leg: str, why: str) -> dict:
    """一条分类结果：**点名三件套**（用例 ID + 声明 persona + 两边去向）+ 归因说明。"""
    return {"id": cid, "declared": declared, "run": run_leg,
            "declared_leg": leg_label(declared), "run_leg": leg_label(run_leg), "why": why}


def audit_case_ids_leg_parity(requested, universe, collected, persona, suite: str = "") -> dict:
    """按 persona 校验 `case_ids` 的**跨腿完整性**（issue #5504）。零 LLM 的纯函数。

    `universe` = **过滤前**的用例全集（= 解析空间，跨腿 ID 必须能被解析成
    「属于另一条腿」而不是「不存在」）；`collected` = 本腿**最终**会跑的用例集合。

    分类（逐 ID，全部都进报告，**不静默跳过**任何一类）：
      · `ok`          —— 归属本腿（或双端）且真的被收集 ⇒ 会执行；
      · `cross_leg`   —— 声明归属**另一条腿** ⇒ 本腿的 persona 过滤按设计跳过它；
                         **显式点名「未覆盖该 ID」+ 两边去向，不算违规**（不判整腿红）；
      · `not_covered` —— 归属本腿（或双端）却**未被收集**（档位 / 分片 / skip_reason /
                         工具集 / 语义任一环丢掉）⇒ **违规**：少跑必须显式，不能默不作声；
      · `unresolved`  —— 用例库里没有这个 ID（含 legacy_id）⇒ **违规**（真写错 / 真不存在）；
      · `unjudged`    —— 无法判定的形态（`persona` 值不属于任何一条腿）⇒ **显式登记**。
    """
    if isinstance(requested, str):
        want = [x.strip() for x in requested.split(",") if x.strip()]
    else:
        want = [str(x).strip() for x in (requested or []) if str(x).strip()]
    run_leg = (persona or "").strip().lower()

    by_id: dict = {}
    for c in (universe or []):
        for i in case_ids_of(c):
            by_id.setdefault(i, c)
    collected_ids = {i for c in (collected or []) for i in case_ids_of(c)}

    report = {"requested": want, "persona": run_leg, "suite": suite,
              "ok": [], "cross_leg": [], "not_covered": [], "unresolved": [], "unjudged": []}
    for cid in want:
        case = by_id.get(cid)
        if case is None:
            report["unresolved"].append(_leg_entry(
                cid, "", run_leg, "用例库里没有这个 ID（含 legacy_id）—— 真不存在，不是跨腿", ))
            continue
        declared = declared_leg(case)
        if declared != "both" and declared not in LEGS:
            report["unjudged"].append(_leg_entry(
                cid, declared, run_leg, "persona 值不属于任何一条腿 ⇒ 现取不到它应落的那条腿"))
            continue
        if not leg_covers(run_leg, declared):
            report["cross_leg"].append(_leg_entry(
                cid, declared, run_leg, "另一端专属 ⇒ 本腿按 persona 过滤跳过（设计内）"))
            continue
        if cid in collected_ids:
            report["ok"].append(_leg_entry(cid, declared, run_leg, "本腿已收集（会执行）"))
            continue
        skip = case_skip_reason(case)
        why = (f"skip_reason 非空（{skip[:60]}）⇒ 本腿不会跑它"
               if skip else
               "既未被本腿收集、也没有任何显式登记（skip_reason 为空）⇒ 静默少跑")
        report["not_covered"].append(_leg_entry(cid, declared, run_leg, why))
    return report


def leg_parity_violations(report: dict) -> list:
    """违规清单（= **红**的那些）：ID 不存在 / 登记在本腿却没被收集。"""
    return list(report.get("unresolved") or []) + list(report.get("not_covered") or [])


def format_leg_parity_report(report: dict, persona: str = "", suite: str = "") -> list:
    """人读清单（逐行）。**每一类都要出现**（含 0 条的计数）——
    「没少跑」与「没检查」必须长得不一样；清单里的每一项都点名叫全三件套。"""
    run_leg = (persona or report.get("persona") or "").strip().lower()
    lines = [f"🧾 --case-ids 跨腿完整性（persona={run_leg}"
             + (f"，suite={suite}" if suite else "")
             + f"）：请求 {len(report.get('requested') or [])} 条"
               f" ⇒ 本腿已收集 {len(report.get('ok') or [])} 条"
               f"（跨腿未覆盖 {len(report.get('cross_leg') or [])} 条 / "
               f"违规 {len(leg_parity_violations(report))} 条 / "
               f"无法判定 {len(report.get('unjudged') or [])} 条）"]
    if report.get("ok"):
        lines.append(f"   ✅ 本腿执行：{', '.join(e['id'] for e in report['ok'])}")
    if report.get("cross_leg"):
        lines.append("   ⚠️ 未覆盖该 ID（声明归属另一端 ⇒ 本腿不执行；**不判整腿红**）：")
        for e in report["cross_leg"]:
            lines.append(f"      · {e['id']}：persona={e['declared']!r} ⇒ 应落【{e['declared_leg']}】；"
                         f"本次 =【{e['run_leg']}】｜{e['why']}")
    if report.get("not_covered"):
        lines.append("   ❌ 少跑（登记在本腿却没被收集 —— 必须显式，不许静默）：")
        for e in report["not_covered"]:
            lines.append(f"      · {e['id']}：persona={e['declared']!r} ⇒ 应落【{e['declared_leg']}】；"
                         f"本次 =【{e['run_leg']}】｜{e['why']}")
    if report.get("unresolved"):
        lines.append("   ❌ 无法解析的用例 ID（用例库里不存在，含 legacy_id 口径）：")
        for e in report["unresolved"]:
            lines.append(f"      · {e['id']}｜{e['why']}")
    if report.get("unjudged"):
        lines.append("   ⚠️ 无法判定（现取不到应落的腿 —— 显式登记，不静默跳过）：")
        for e in report["unjudged"]:
            lines.append(f"      · {e['id']}：persona={e['declared']!r}｜{e['why']}")
    return lines


def judge_case_ids_leg_parity(report: dict, will_run: int) -> tuple:
    """收窄跑的三态裁决：`(fatal, code, message)`（零 LLM，可单测的纯函数）。

      · 有违规（`unresolved` / `not_covered`）⇒ fatal：少跑必须显式；
      · 无违规但 `will_run == 0` ⇒ fatal，**归因 = 「未覆盖」而不是「ID 无法解析」**
        —— 这正是 #5504 修的误导性红；空跑仍然非零退出（issue #3062 禁假绿）；
      · 无违规且 ≥1 条可跑 ⇒ **不 fatal**：跨腿 ID 已在清单里点名，本腿该跑什么就跑什么
        （即「跨腿登记 **不**判整腿红」）。
    """
    bad = leg_parity_violations(report)
    if bad:
        return (True, 1,
                f"❌ --case-ids 少跑/写错 {len(bad)} 条（禁止静默少跑）："
                f"{', '.join(e['id'] for e in bad)} —— 逐条见上方清单（含 persona 与两边去向）")
    if will_run <= 0:
        return (True, 1,
                "❌ 本腿 0 条可跑（请求的用例全部未覆盖本腿）—— 空跑会假绿，"
                "禁止按通过读（issue #3062）；逐条归因见上方【未覆盖该 ID】清单")
    return (False, 0, f"✅ 跨腿完整性校验通过：本腿执行 {will_run} 条")


def audit_library_leg_parity(cases, selected=None, personas=LEGS) -> dict:
    """全库逐条比对：**按 persona 现取**它应落的那条腿 vs 它**实际声明/登记**的去向（#5504）。

    `selected` = 各腿**现取**的收集集（缺省由 `select_cases_for_persona` 现算；测试可注入
    「少跑一条」的形态喂给同一校验函数）。逐条用例 × 逐条腿分类：
      · `collected`         —— 本腿会跑它；
      · `other_leg`         —— **正常跨腿**：声明另一条腿 ⇒ 本腿不收（**不是**违规，
                               防把判据写成「凡跨腿皆红」）；
      · `registered_skip`   —— 声明本腿但 `skip_reason` 非空（作者**显式登记**了不跑的理由）
                               ⇒ 合法少跑，进未命中清单（不判红）；
      · `silent`            —— 声明本腿、未被收集、**无任何显式登记** ⇒ **违规（静默少跑）**；
      · `dual_leg_narrowed` —— 双端用例在本腿被工具集/语义收口（issue #3266）⇒ 设计内收口，
                               进未命中清单（不判红）；
      · `unjudged`          —— `persona` 值不属于任何一条腿 ⇒ 显式登记。
    返回 `{"legs": {leg: {…}}, "violations": [...], "counts": {...}}`。
    """
    cases = list(cases or [])
    picks = dict(selected or {})
    out: dict = {"legs": {}, "violations": []}
    for leg in personas:
        leg = (leg or "").strip().lower()
        if leg not in picks:
            picks[leg] = select_cases_for_persona(cases, leg)
        collected_ids = {i for c in picks[leg] for i in case_ids_of(c)}
        bucket = {k: [] for k in ("collected", "other_leg", "registered_skip",
                                 "silent", "dual_leg_narrowed", "unjudged")}
        for c in cases:
            cid = case_ids_of(c)
            if not cid:
                bucket["unjudged"].append({"id": "", "declared": declared_leg(c),
                                           "why": "用例缺 id ⇒ 现取不到它的登记去向"})
                continue
            name = cid[0]
            declared = declared_leg(c)
            if declared != "both" and declared not in LEGS:
                bucket["unjudged"].append({"id": name, "declared": declared,
                                           "why": "persona 值不属于任何一条腿"})
            elif any(i in collected_ids for i in cid):
                bucket["collected"].append({"id": name, "declared": declared})
            elif not leg_covers(leg, declared):
                bucket["other_leg"].append({"id": name, "declared": declared,
                                            "why": f"声明归属 {leg_label(declared)}，本腿不收"})
            elif case_skip_reason(c):
                bucket["registered_skip"].append(
                    {"id": name, "declared": declared,
                     "why": f"skip_reason 显式登记：{case_skip_reason(c)[:60]}"})
            elif declared == "both":
                bucket["dual_leg_narrowed"].append(
                    {"id": name, "declared": declared,
                     "why": f"双端用例被本腿的工具集/语义收口（issue #3266）—— 未命中，非静默"})
            else:
                bucket["silent"].append(
                    {"id": name, "declared": declared, "run": leg,
                     "declared_leg": leg_label(declared), "run_leg": leg_label(leg),
                     "why": "声明归属本腿、却未被本腿收集，且无 skip_reason 等显式登记 ⇒ 静默少跑"})
        out["legs"][leg] = bucket
        out["violations"] += bucket["silent"]
    out["counts"] = {leg: {k: len(v) for k, v in b.items()}
                     for leg, b in out["legs"].items()}
    return out
