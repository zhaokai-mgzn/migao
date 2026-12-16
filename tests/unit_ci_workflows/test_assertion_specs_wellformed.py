# case_ids: OR-012, OR-014, OR-017, OR-018, CH-010, CH-011, DF-020, OR-023, OR-024, AS-010, FN-001, OR-001, OR-002, OR-049, PR-001, PR-002, PR-021, PR-024
"""断言配置必须**形状正确**（issue #3367 断言层审计）。

## 为什么需要守卫

评测工具最危险的不是判错，而是**声称查过而其实没查**。本 session 抓到两起同族事故：

1. `amount_verify.checks` 因解析器把 flow 序列读成字符串 → 三项金额检查**全部静默跳过**、
   函数恒返回 [] → OR-014/OR-017 长期"带金额断言"却一个数都没核对；
2. `forbidden_args` / `required_args` 里「配置不完整就 `continue`」→ `fields` 写空/写错键名，
   那条**数据隔离/越权下限断言**就变 no-op，用例照样绿。

运行层已改为**失败关闭**（配错就报错）。本守卫把同一件事**左移**到 PR 阶段：
不合法配置在 CI 的零依赖 job 里就会红，不用等真实 LLM 全量跑完才发现。
"""
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))
# append（**不是** insert）：只作脚本模式的兜底解析路径，避免遮蔽同名模块（与 conftest 同款理由）。
sys.path.append(str(REPO_ROOT / "tests"))

from render_cases import load_case_dicts  # noqa: E402
from unit_ci_workflows._source_parsing import (  # noqa: E402  （#5323 收敛：唯一取值口径）
    assigned_strings,
    declared_strings,
    nested_string_members,
)

# 产出键快照（issue #3729）：生成器 / 刷新入口 / 判定口径的**唯一实现**都在这里
# （`--refresh` 刷快照、`--check` 新鲜度、`--verdicts` 逐条判定）——本文件只把它的读数变成会红的判据。
sys.path.insert(0, str(REPO_ROOT / "scripts"))
from output_keys_snapshot import (  # noqa: E402
    IMPOSSIBLE,
    LEDGER_PATH,
    PRODUCIBLE,
    UNKNOWN,
    derive,
    derive_module,
    freshness_diff,
    key_verdict,
    ledger_entries,
    load_snapshot,
    spec_key_verdicts,
)

#: 工具类名必须是**纯小写标识符**（与旧口径 `"([a-z_][a-z0-9_]*)"` 同一个过滤口径，只是不再扫原文）。
_PLAIN_NAME_RE = re.compile(r"[a-z_][a-z0-9_]*")

#: schema 里动作枚举的**结构化路径**（`parameters.properties.action.enum`）。
#: 旧口径用 `"action"\s*:\s*\{[^}]*?"enum"\s*:\s*\[([^\]]*)\]` 扫**全文原文**，注释里一句同形文本即可喂中。
_ACTION_ENUM_PATH = ("properties", "action", "enum")

CASES_DIR = REPO_ROOT / ".github" / "cases"
TOOLS_DIR = REPO_ROOT / "backend" / "ai-agent-service" / "app" / "tools"

SUPPORTED_DB_FETCH = {
    "product_by_name", "order_items", "order_phone", "after_sales_ticket", "employee",
    "processing_order",
    # 负效果断言（issue #4108）：该员工**不得存在**。被权限拒绝的写用例，其效果层真值
    # 是负向的 —— 只有读落库真身能证伪"门禁静默失效后脏数据已落库"（#3778 的反面）。
    "employee_absent",
    # 幂等（issue #4074）：同键重试**不得产生第二张单据**。两个资源面共用同一套形状约束
    # （见下方 `_IDEMPOTENT_FETCHES`）；订单/售后两条写路径在服务端也共用同一份去重实现。
    "order_by_client_request_id", "after_sales_by_client_request_id"}

#: 幂等两个 fetch 的**共用形状约束**（issue #4074）：`expect_rows` 正整数 + `expect_replayed`
#: 布尔，两个都**必填** —— 缺任一即空断言（"查了一下"而没有判据）；`expect_replayed` 更是
#: 「同键」唯一的机器证据（服务端只在**同键命中**时置 `replayed=true`）。
_IDEMPOTENT_FETCHES = {"order_by_client_request_id", "after_sales_by_client_request_id"}
SUPPORTED_POST_SESSION_FETCH = {"user_memories"}

#: `must_succeed[source]` 的词汇表（issue #4097）：**读的是哪一面**。
#:   · `sse`      = 既有 SSE 事件面（缺省；不写 `source` 时语义一字不变）
#:   · `metadata` = 落库面（`metadata.tool_results`，由读侧 `GET /api/chat/history/{sid}` 回传）
#: 取值拼错（`metdata`）/ 声明了未实现的第三面 ⇒ runner 侧 fail-closed 判「断言未评估」，
#: 故左移到 PR 阶段（本 job 零依赖、零 LLM）判红 —— 与 `output_verify`/`db_verify` 同款左移。
#: 与 runner 的 `MUST_SUCCEED_SOURCES` 的**一致性**由
#: `tests/unit_ci_workflows/test_eval_must_succeed_metadata_source.py::TestVocabularyHasSingleSource`
#: 逐值钉住（两处各写一份就会漂移：静态放行而运行期判红）。
SUPPORTED_MUST_SUCCEED_SOURCES = {"sse", "metadata"}


def _specs(case, field):
    for s in case.get(field) or []:
        yield s if isinstance(s, dict) else {"tool": s}


def _multi_action_actions(src: str, where: str) -> set:
    """**纯函数**：一份工具源码的动作集（唯一取值口径见 `tests/unit_ci_workflows/_source_parsing.py`）。

    `#5323` 第 2 条（本轮收口）：旧口径在**原文**上跑
    `re.search(r"VALID_ACTIONS\\s*=\\s*[\\{\\[](.*?)[\\}\\]]")` + 按引号 `findall`，
    且用 `"action"\\s*:\\s*\\{[^}]*?"enum"…` 扫**全文** ⇒ 注释或文档字符串里一句同形文本
    就能把动作集**喂大**（假绿：多 action 工具被读成别的形状 ⇒ 判据失去判别力）。
    现口径 = `ast` 读字面量声明（注释不是 AST 节点）+ 按 `parameters.properties.action.enum` 结构化下钻。
    """
    acts = set(assigned_strings(src, "VALID_ACTIONS", where))
    acts |= set(nested_string_members(src, "parameters", _ACTION_ENUM_PATH, where))
    return acts


def _multi_action_tools() -> dict:
    """从 tool 源码解析**多 action 工具** → {工具名: 动作集合}（单一源 = 工具源码）。

    为什么需要（issue #3544 实测 run 34809483940）：`output_verify` 按**工具名**取
    「首个成功调用的 payload」，而多 action 工具（如 `processing_item_manage` 的
    `list_categories` / `create_processing_item`）在同一次会话里会有多个 action 成功 →
    可能核对到**别的 action** 的 payload：字段名不撞 = **假红**（PP-006 实证），
    撞上 = **假绿**。故「多 action 工具必须显式声明 `action`」必须左移成 L0 不变式。

    判定信号（**AST 读字面量声明**，CI helper job 无 app 依赖）：
      ① `VALID_ACTIONS = {...} / [...] / (...)` 且动作数 ≥2；或
      ② schema 里 `parameters.properties.action.enum` 且 ≥2。
    """
    out = {}
    for f in sorted(TOOLS_DIR.glob("*.py")):
        src = f.read_text(encoding="utf-8")
        where = f"tools/{f.name}"
        names = [n for n in declared_strings(src, "name", where) if _PLAIN_NAME_RE.fullmatch(n)]
        if not names:
            continue
        acts = _multi_action_actions(src, where)
        if len(acts) >= 2:
            out[names[0]] = acts
    return out


class TestAssertionSpecsWellFormed:
    def _cases(self):
        return load_case_dicts(str(CASES_DIR))

    def test_arg_assertions_have_tool_and_fields(self):
        bad = []
        for c in self._cases():
            for field in ("forbidden_args", "required_args"):
                for i, s in enumerate(_specs(c, field)):
                    tool = str(s.get("tool") or "")
                    fields = s.get("fields") or []
                    if not tool:
                        bad.append(f"{c['id']}.{field}[{i}]: 缺 tool")
                    elif not fields:
                        bad.append(
                            f"{c['id']}.{field}[{i}]: 缺/空 fields —— 运行时会失败关闭"
                            f"（该断言退化为 no-op），请补 fields")
        assert not bad, "断言配置形状不合法：\n  " + "\n  ".join(bad)

    def test_must_succeed_has_tool(self):
        bad = [f"{c['id']}.must_succeed[{i}]: 缺 tool"
               for c in self._cases() for i, s in enumerate(_specs(c, "must_succeed"))
               if not str(s.get("tool") or "")]
        assert not bad, "must_succeed 缺 tool：\n  " + "\n  ".join(bad)

    def test_must_succeed_source_is_supported(self):
        """`must_succeed[source]`（issue #4097）：读哪一面必须显式二选一。

        这一格是**新断言能力的词汇表左移**：声明了 `source: metdata` 这类拼错取值，
        运行期会 fail-closed 判「断言未评估」（用例红），但那时已经烧掉一整轮真 LLM 评测。
        在本 job（零依赖、零 LLM）判红，成本为零。
        未声明的条目**不进本判据**（缺省 `sse` = 存量语义一字不变）。
        """
        bad = []
        for c in self._cases():
            for i, s in enumerate(_specs(c, "must_succeed")):
                src = s.get("source")
                if src is None:
                    continue
                if not isinstance(src, str) or src not in SUPPORTED_MUST_SUCCEED_SOURCES:
                    bad.append(
                        f"{c['id']}.must_succeed[{i}]: 不支持的 source={src!r}"
                        f"（支持 {sorted(SUPPORTED_MUST_SUCCEED_SOURCES)}；"
                        f"缺省 sse = 存量 SSE 事件面）")
        assert not bad, "must_succeed source 不合法：\n  " + "\n  ".join(bad)

    def test_must_fail_has_tool_and_does_not_contradict(self):
        """`must_fail` 形状 + 与 `must_succeed` 互斥（同一工具既"必须成功"又"必须失败"
        = 用例永远不可能通过；issue #3544 收口批）。"""
        bad = []
        for c in self._cases():
            for i, s in enumerate(_specs(c, "must_fail")):
                tool = str(s.get("tool") or "")
                if not tool:
                    bad.append(f"{c['id']}.must_fail[{i}]: 缺 tool（运行时会失败关闭）")
            must_fail = {str(s.get("tool") or "") for s in _specs(c, "must_fail")}
            must_ok = {str(s.get("tool") or "") for s in _specs(c, "must_succeed")}
            for tool in sorted(must_fail & must_ok):
                bad.append(
                    f"{c['id']}: {tool} 同时出现在 must_fail 与 must_succeed"
                    f"—— 该用例永远不可能通过")
        assert not bad, "must_fail 配置不合法：\n  " + "\n  ".join(bad)

    def test_forbidden_tools_have_tool_and_do_not_contradict(self):
        """`forbidden_tools` 形状 + 自相矛盾检测（issue #3544 收口批）。

        ① 缺 tool 的条目运行时会失败关闭 → 左移到 PR 阶段；
        ② 同一工具既 `forbidden_tools`（全程禁用）又 `must_succeed`（必须成功）
        = 永远不可能通过的用例（配置错误）。
        """
        bad = []
        for c in self._cases():
            forbidden = set()
            for i, s in enumerate(_specs(c, "forbidden_tools")):
                tool = str(s.get("tool") or "")
                if not tool:
                    bad.append(f"{c['id']}.forbidden_tools[{i}]: 缺 tool（运行时会失败关闭）")
                    continue
                forbidden.add(tool)
            must = {str(s.get("tool") or "") for s in _specs(c, "must_succeed")}
            for tool in sorted(forbidden & must):
                bad.append(
                    f"{c['id']}: {tool} 同时出现在 forbidden_tools 与 must_succeed"
                    f"—— 该用例永远不可能通过")
        assert not bad, "forbidden_tools 配置不合法：\n  " + "\n  ".join(bad)

    def test_want_text_specs_have_text_or_any_of(self):
        """`want_text` 的 dict 形态（轮次/任一生效）必须给出 text 或 any_of（否则静默不检查）。"""
        bad = []
        for c in self._cases():
            for i, w in enumerate(c.get("want_text") or []):
                if isinstance(w, str):
                    continue
                if not isinstance(w, dict) or not (w.get("text") or w.get("any_of")):
                    bad.append(
                        f"{c['id']}.want_text[{i}]: {w!r} 既无 text 也无 any_of（会静默不检查）")
        assert not bad, "want_text 配置不合法：\n  " + "\n  ".join(bad)

    def test_forbidden_text_specs_have_text_or_any_of(self):
        """`forbidden_text` 的 dict 形态（轮次作用域 / 任一命中）必须给出 text 或 any_of。
        形态与 `want_text` 的同一格对称（issue #3833：轮次作用域是与 want_text 同构的新能力，
        空配置必须 **fail-closed**，不得静默不检查）。"""
        bad = []
        for c in self._cases():
            for i, w in enumerate(c.get("forbidden_text") or []):
                if isinstance(w, str):
                    continue
                if not isinstance(w, dict) or not (w.get("text") or w.get("any_of")):
                    bad.append(
                        f"{c['id']}.forbidden_text[{i}]: {w!r} 既无 text 也无 any_of（会静默不检查）")
        assert not bad, "forbidden_text 配置不合法：\n  " + "\n  ".join(bad)

    def test_forbidden_args_do_not_shadow_required_args(self):
        """同一工具同一字段不得既"必须"又"禁止"（自相矛盾的用例永远不可能通过）。"""
        bad = []
        for c in self._cases():
            req = {(str(s.get("tool") or ""), str(f))
                   for s in _specs(c, "required_args") for f in (s.get("fields") or [])}
            forb = {(str(s.get("tool") or ""), str(f))
                    for s in _specs(c, "forbidden_args") for f in (s.get("fields") or [])}
            for pair in sorted(req & forb):
                bad.append(f"{c['id']}: {pair[0]}.{pair[1]} 同时出现在 required_args 与 forbidden_args")
        assert not bad, "自相矛盾的断言配置：\n  " + "\n  ".join(bad)

    def test_verify_specs_supported(self):
        bad = []
        for c in self._cases():
            for i, s in enumerate(_specs(c, "db_verify")):
                fetch = s.get("fetch")
                if fetch not in SUPPORTED_DB_FETCH:
                    bad.append(f"{c['id']}.db_verify[{i}]: 不支持的 fetch={fetch!r}")
                if fetch == "product_by_name" and not s.get("name"):
                    bad.append(f"{c['id']}.db_verify[{i}]: product_by_name 缺 name")
                if fetch == "order_items" and not (s.get("expect_products") or s.get("expect_quantities")
                                                   or s.get("expect_craft") or s.get("forbid_craft")):
                    bad.append(f"{c['id']}.db_verify[{i}]: order_items 没有任何期望（空断言）")
                # 下单行要素（部位/工艺）落库值（issue #4454）：`expect_craft` / `forbid_craft`
                # 是 2026-09-19 新增的**独立期望通道** —— 不读 productName/quantity，而读明细的
                # `processing_info.craft`（顾客/商家说行话时，落库必须是**内部值**而非原话）。
                # 空数组与非列表形态都判红：前者是空断言（声称核对了却什么都没核），
                # 后者会让 runner 的 `for x in (spec.get(...) or [])` 逐**字符**迭代（静默假绿）。
                for _key in ("expect_craft", "forbid_craft"):
                    _v = s.get(_key)
                    if _v is None:
                        continue
                    if not isinstance(_v, list) or not _v:
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: {_key} 必须是非空列表"
                            f"（空/非列表 = 空断言或逐字符迭代的静默假绿）")
                if fetch == "order_phone" and not s.get("expect_phone"):
                    # 空断言 = 声称核对了落库手机号、其实没核对（issue #3386 同族风险）
                    bad.append(f"{c['id']}.db_verify[{i}]: order_phone 缺 expect_phone（空断言）")
                if fetch == "after_sales_ticket" and not s.get("expect_status"):
                    # 同族：没有期望状态 → 核对器无从判定，只会退化成"查了一下"（#3544）
                    bad.append(
                        f"{c['id']}.db_verify[{i}]: after_sales_ticket 缺 expect_status"
                        f"（空断言 —— 运行时会失败关闭）")
                if fetch == "after_sales_ticket" and not (
                        s.get("expect_fields_nonempty") or s.get("expect_close_reason_contains")):
                    # 只断言状态、不核对关闭留痕 = 「关闭」用例最关键的 closedAt/closeReason 又没人查
                    bad.append(
                        f"{c['id']}.db_verify[{i}]: after_sales_ticket 既无 expect_fields_nonempty"
                        f" 也无 expect_close_reason_contains（关闭留痕无人核对）")
                if fetch == "employee":
                    if not (s.get("id") or s.get("name")):
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: employee 缺 id/name（定位不到记录）")
                    if not isinstance(s.get("expect_fields"), dict) or not s.get("expect_fields"):
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: employee 缺/空 expect_fields"
                            f"（空断言 —— 运行时会失败关闭）")
                if fetch == "processing_order":
                    if not (s.get("checks") or s.get("keyword")):
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: processing_order 缺 checks"
                            f"（空断言 —— 运行时会失败关闭）")
                if fetch == "employee_absent":
                    # 负效果断言同样必须**能定位对象**：缺 id/name/phone ⇒ 查不到任何东西
                    # ⇒ 恒判"不存在"= 永远绿的空断言（issue #4108，与 employee 同族）。
                    if not (s.get("id") or s.get("name") or s.get("phone")):
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: employee_absent 缺 id/name/phone"
                            f"（定位不到对象 ⇒ 断言永远绿）")
                if fetch in _IDEMPOTENT_FETCHES:
                    # 幂等（issue #4074）：两个形状键都**必填**且类型必须对 —— 缺任一即
                    # 空断言/静默空转（`expect_rows` 缺失 ⇒ 核对器无从判定张数；
                    # `expect_replayed` 缺失 ⇒ 「同键」这条最关键的证据没人核）。
                    _rows = s.get("expect_rows")
                    if isinstance(_rows, bool) or not isinstance(_rows, int) or _rows < 1:
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: {fetch} 缺/非法 expect_rows（当前 "
                            f"{_rows!r}）—— 必须是 ≥1 的整数，否则核对器空转通过")
                    if not isinstance(s.get("expect_replayed"), bool):
                        bad.append(
                            f"{c['id']}.db_verify[{i}]: {fetch} 缺/非法 expect_replayed（当前 "
                            f"{s.get('expect_replayed')!r}）—— 必须是 true/false："
                            f"同键回放是「同键」唯一的机器证据")
            for i, s in enumerate(_specs(c, "post_session")):
                if s.get("fetch") not in SUPPORTED_POST_SESSION_FETCH:
                    bad.append(f"{c['id']}.post_session[{i}]: 不支持的 fetch={s.get('fetch')!r}")
            for i, s in enumerate(_specs(c, "output_verify")):
                if not str(s.get("tool") or ""):
                    bad.append(f"{c['id']}.output_verify[{i}]: 缺 tool")
                elif not isinstance(s.get("expect"), dict) or not s.get("expect"):
                    bad.append(f"{c['id']}.output_verify[{i}]: 缺/空 expect（空断言）")
                elif "last" in s and not isinstance(s.get("last"), bool):
                    # `last: true` = 核**最后一次**成功调用的产出（issue #4074，幂等重试要核
                    # 「重试那一次返回了什么」）。形态非法（如 YAML 的 `last: 是`）会被运行期
                    # 当成 False ⇒ 核到**首次**调用的 payload：红/绿都与用例本意无关。
                    bad.append(
                        f"{c['id']}.output_verify[{i}]: `last` 必须是 true/false（当前 "
                        f"{s.get('last')!r}）—— 非法形态会被当成 False，核到首次调用的产出")
            for i, s in enumerate(_specs(c, "form_prefill")):
                if not str(s.get("field") or ""):
                    bad.append(f"{c['id']}.form_prefill[{i}]: 缺 field（空断言）")
                elif (s.get("expect") is None and not s.get("expect_present")):
                    bad.append(
                        f"{c['id']}.form_prefill[{i}]: 既无 expect 也无 expect_present"
                        f"（空断言 —— 声称核对了预填值，其实没核对）")
            for i, s in enumerate(_specs(c, "forbidden_card_text")):
                # 两种写法都支持：`{text: "用量"}` 与裸字符串 `"用量"`
                # （`_specs` 会把裸字符串包成 `{"tool": ...}`，故这里也认 tool 键）
                t = str(s.get("text") or s.get("tool") or "") if isinstance(s, dict) else str(s or "")
                if not t:
                    bad.append(f"{c['id']}.forbidden_card_text[{i}]: 空配置（会静默不检查）")
            for i, s in enumerate(_specs(c, "amount_verify")):
                checks = s.get("checks")
                if checks is None:
                    continue
                if not isinstance(checks, list):
                    bad.append(f"{c['id']}.amount_verify[{i}]: checks 必须解析成列表，实际 {type(checks).__name__}")
                elif "unit_price" in checks and not s.get("product_name"):
                    bad.append(f"{c['id']}.amount_verify[{i}]: 检查 unit_price 但没有 product_name（取不到真值）")
        assert not bad, "落库/金额断言配置不合法：\n  " + "\n  ".join(bad)


class TestOutputVerifyActionScope:
    """`output_verify` 指向**多 action 工具**时必须显式声明 `action`（L0 不变式，issue #3544）。

    实证（run 34809483940，PP-006）：`processing_item_manage` 是 9 个 action 的工具，
    同一会话里 R2 的 `list_categories` 先成功 → runner 按**工具名**取到它的 payload
    `{'categories': [...]}` → 去核对 `name`/`pricingMethod` **必然假红**（真建成功的 R5
    payload 从未被核对）；反之若两个 action 的 payload 字段名相撞就会**假绿**。
    这条不变式把「必须声明作用域」左移到 PR 阶段的零成本 job，第 N 次复发不可能。
    """

    def _cases(self):
        return load_case_dicts(str(CASES_DIR))

    def test_multi_action_tools_detected(self):
        """检测器自证：已知多 action 工具必须被认出来（防解析失效 → 守卫恒真）。

        ⚠️ 2026-09-24（issue #5247，用户裁定 2026-09-23「B 端生意管家只读化」）：
        `category_manage` 已收窄为**单 action**（只剩 `tree`）⇒ 它从「必须被认出」组
        移入「不得被误判」组；「必须被认出」的名单改为**当前 B 端可达**的多 action 工具
        （含 #5247 新接入的 `inbound_order_query` / `operation_catalog_query` /
        `processing_order_set_query` —— 它们正是本守卫要保护的新断言面）。
        """
        multi = _multi_action_tools()
        assert len(multi) >= 8, f"只解析出 {len(multi)} 个多 action 工具 —— 解析疑似失效"
        for name in ("after_sales_manage", "customer_manage", "employee_manage", "role_manage",
                     "session_manage", "inventory_manage", "finance_api", "dashboard_stats",
                     "order_query", "inbound_order_query", "operation_catalog_query",
                     "processing_order_set_query", "craft_config_query",
                     # 🔴 issue #8618：`category_manage` 接回 `create` ⇒ 它**真的是**多 action
                     # （`tree` + `create`），从下面「不得误判」组移入本组（防检测器漏掉新断言面）。
                     # 判定依据仍是源码的 `action.enum` 宽度 —— 本组与反例组**互斥且都判**。
                     "category_manage"):
            assert name in multi, f"{name} 未被识别为多 action 工具（检测器漏了）"
        # 单 action 工具不得误判（防过度收紧：curtain_calc 只有算料一个入口）
        for name in ("curtain_calc",):
            assert name not in multi, f"{name} 被误判为多 action 工具"

    def test_output_verify_on_multi_action_tool_declares_action(self):
        multi = _multi_action_tools()
        bad = []
        for c in self._cases():
            for i, s in enumerate(_specs(c, "output_verify")):
                tool = str(s.get("tool") or "")
                if tool not in multi:
                    continue
                action = s.get("action")
                if not action:
                    bad.append(
                        f"{c['id']}.output_verify[{i}]: {tool} 是多 action 工具"
                        f"（{len(multi[tool])} 个动作）但未声明 action —— "
                        f"会核对到别的 action 的 payload（假红/假绿双面缺陷，issue #3544）")
                elif str(action) not in multi[tool]:
                    bad.append(
                        f"{c['id']}.output_verify[{i}]: {tool}.action={action!r} 不在该工具的动作集"
                        f"{sorted(multi[tool])}（拼写错误 → 永远取不到 payload = 假红）")
        assert not bad, "output_verify 作用域不合法：\n  " + "\n  ".join(bad)


# ── 断言词汇表审计（issue #3417 复盘）────────────────────────────────────────────
# 词汇表单一源 = 生成物 `EvalCase` 的字段（渲染器/装载器/守卫三方都以它为准）
# ⚠️ `META_FIELDS` 的语义 = 「**不是断言**的字段」（输入/元数据）——与 `UNUSED_ALLOWED`
# （"是断言但暂时没用例用"）**不同族**：`pre_turns`（issue #5482）放进这里是**定性**，
# 不是豁免：它是**轮次输入**（"同一会话里先构造 N 轮前置对话"），与 `user_inputs` 同类，
# 不参与任何断言计分。放 `UNUSED_ALLOWED` 会两头错：① 把它说成"断言"；
# ② 首个用例声明它的那一刻被 `test_allowlisted_field_is_still_unused` 判"过期豁免"。
META_FIELDS = {
    "id", "title", "skill", "difficulty", "user_inputs", "pre_turns", "expectations",
    "data_checks", "skip_reason", "legacy_id", "tags", "persona",
}

# 允许"暂时无用例使用"的断言字段 → 必须写明**为什么保留**（空理由/理由过短即红）。
# 这不是白名单豁免，而是把"实现了却没人用"变成**显式决定**。
UNUSED_ALLOWED = {
    # `must_fail` 原在此表（「零成功调用」断言，期待 OR-026 接线）。**2026-09-18 移除**：
    # 第一条消费者已落地 —— OR-030（`.github/cases/order.yml`，S2 #4073 的 B 端拒绝半）
    # 用 `must_fail: [{tool: order_create, args: {customer_phone: "05718886666"}}]` 咬住
    # 「非法号码不得落单」的参数值级不变量（值级作用域由 #3689 落地）。
    # 按本表自己的规则（`test_allowlisted_field_is_still_unused`：字段一旦被用上就必须移出）
    # 删除，不做"过期豁免"。
    "form_prefill": (
        "老客户收货信息预填的**机制级**断言（issue #3397）。目前 C 端两处覆盖都刻意走"
        "产出侧（OR-023 断言订单落库地址、CH-025 断言修改后门牌，见 #3404 复盘："
        "把用例绑死在『必须发 form 卡』上会造假红），预填的**逐字保真**另由图谱守卫"
        "`_form_prefill_fidelity_block` 结构性保证。保留该断言是为了将来需要"
        "『明确要求发 form 卡』的用例（如卡字段被改写/掩码回流）能直接用。"
    ),
}


def _assertion_vocabulary():
    """从生成物 dataclass 解析断言字段（单一源）"""
    import ast
    src = (REPO_ROOT / "tests" / "agent_eval" / "eval_cases" / "_schema.py").read_text(encoding="utf-8")
    for node in ast.parse(src).body:
        if isinstance(node, ast.ClassDef) and node.name == "EvalCase":
            return [s.target.id for s in node.body
                    if isinstance(s, ast.AnnAssign) and isinstance(s.target, ast.Name)]
    raise AssertionError("eval_cases/_schema.py 里找不到 EvalCase dataclass —— 解析失效")


class TestAssertionVocabularyIsExercised:
    """断言类型不能是**死的**：实现了却没有任何用例使用 = 「声称查过而其实没查」。

    实证（issue #3417 复盘）：`form_prefill`（#3397 实现、有单测、装载器也映射）
    在 273 条用例里**零使用** —— 覆盖缺口不会报错、不会红灯，就那么静默存在。
    本守卫把这类"死断言"变成红灯（或 ALLOWLIST 里的显式决定）。
    """

    def _cases(self):
        return load_case_dicts(str(CASES_DIR))

    def test_vocabulary_is_non_trivial(self):
        vocab = [f for f in _assertion_vocabulary() if f not in META_FIELDS]
        assert len(vocab) >= 10, (
            f"只解析出 {len(vocab)} 个断言字段 —— 词汇表解析疑似失效（守卫会变成恒真断言）"
        )

    def test_every_assertion_field_is_used_or_allowlisted(self):
        cases = self._cases()
        dead = []
        for field in _assertion_vocabulary():
            if field in META_FIELDS:
                continue
            used = [c["id"] for c in cases if c.get(field) not in (None, "", [], {})]
            if used:
                continue
            if field in UNUSED_ALLOWED:
                continue
            dead.append(field)
        assert not dead, (
            "以下断言字段**没有任何用例使用**（实现了却没查过任何东西）：\n  "
            + "\n  ".join(dead)
            + "\n要么补用例真正使用它，要么加进 UNUSED_ALLOWED 并写明保留理由。"
        )

    def test_allowlist_entries_are_justified_and_alive(self):
        """ALLOWLIST 不是垃圾桶：理由必须充分，且字段必须仍然存在。"""
        vocab = set(_assertion_vocabulary())
        for field, reason in UNUSED_ALLOWED.items():
            assert field in vocab, f"UNUSED_ALLOWED 里的 {field} 已不存在于词汇表（清理掉）"
            assert field not in META_FIELDS, f"{field} 已变成元数据字段（清理 ALLOWLIST）"
            assert len(reason.strip()) >= 30, (
                f"{field} 的保留理由过短（{reason!r}）—— 允许「没用例用」必须有充分理由"
            )

    def test_allowlisted_field_is_still_unused(self):
        """反向守卫：ALLOWLIST 里的字段一旦被用例用上，就该从 ALLOWLIST 移除（防止过期豁免）。"""
        cases = self._cases()
        stale = [f for f in UNUSED_ALLOWED
                 if any(c.get(f) not in (None, "", [], {}) for c in cases)]
        assert not stale, (
            f"这些字段已有用例使用，却还挂在 UNUSED_ALLOWED 里：{stale} —— 请移除以保持豁免表真实"
        )


class TestActionSetParsingIsSyntaxBased:
    """`#5323` 第 2 条成对红证：动作集只认**代码里**的声明（且检测器仍能认出真工具）。"""

    #: 真声明（值**真**写在代码里）。
    REAL = (
        "class DemoTool(BaseTool):\n"
        '    name = "demo_tool"\n'
        "    parameters = {\n"
        '        "properties": {"action": {"enum": ["list", "detail"]}},\n'
        "    }\n"
        "\n"
        'VALID_ACTIONS = {"list", "detail"}\n'
    )

    #: 旧口径会读成声明的两个陷阱：`#` 注释行 + 模块文档字符串举例（**代码零改动**）。
    COMMENTED = (
        '# VALID_ACTIONS = {"ghost_a", "ghost_b"}  ← 留档注释（这不是声明）\n'
        '"""示例（说明文字，不是代码）：\n'
        'VALID_ACTIONS = {"ghost_a", "ghost_b"}\n'
        '    "enum": ["ghost_a", "ghost_b"]\n'
        '"""\n'
        "class DemoTool(BaseTool):\n"
        '    name = "demo_tool"\n'
        "    parameters = {\n"
        '        # "action": {"enum": ["ghost_a", "ghost_b"]},\n'
        '        "properties": {"action": {"enum": ["list", "detail"]}},\n'
        "    }\n"
        "\n"
        'VALID_ACTIONS = {"list", "detail"}\n'
    )

    def test_comment_and_docstring_are_not_declarations(self):
        """负例：注释 / 文档字符串里的同形文本 ⇒ **不得**被读成动作（修前此断言必红）。"""
        acts = _multi_action_actions(self.COMMENTED, "fixture")
        assert acts == {"list", "detail"}, f"注释 / 文档字符串被读成声明：{sorted(acts)}"
        assert not {"ghost_a", "ghost_b"} & acts, "幽灵动作被读进了动作集"

    def test_real_declarations_are_read(self):
        """正例（防修过头）：两处真声明都读到 + 改真值 ⇒ 读数跟着变（判据不是恒真）。"""
        assert _multi_action_actions(self.REAL, "fixture") == {"list", "detail"}
        mutated = self.REAL.replace('["list", "detail"]', '["list", "ghost"]')
        assert _multi_action_actions(mutated, "fixture") == {"list", "detail", "ghost"}, (
            "真声明改值后读数不跟 ⇒ 判据恒真（空断言）"
        )

    def test_tuple_and_indirect_enum_are_read(self):
        """**增强**读数（本 PR 修掉的一处漏检）：`batch_stock_query` 的声明是**元组**
        `VALID_ACTIONS = ("batches", …)` 且 schema 写 `"enum": list(VALID_ACTIONS)`
        ⇒ 旧口径两个正则都读不到（一个真·多 action 工具被漏检）；现口径读到 4 个动作。"""
        multi = _multi_action_tools()
        assert multi.get("batch_stock_query") == {
            "batches", "distribution", "saving_board", "saving_trend"}, (
            f"元组形态的 VALID_ACTIONS / 一层回指的 enum 未被读到：{multi.get('batch_stock_query')}")


class TestOutputKeysAreProducible:
    """`output_verify.expect` 的键名必须是该工具**真能产出**的键（issue #3729 的 L0 键名校验）。

    **为什么需要**：断言里写错字段名（PP-007 曾写 `price`，工具给出的却是另一套键）时，
    这条断言**永远不可能满足** —— 一种「恒红」的配置错误，而 PR 阶段此前没有任何零 LLM 的
    判据能发现它：工具源码里没有产出 schema 的机器可读形态（`data=<变量>` /
    `**response.get("data")` 是工具里的常态 ⇒ 扫「字面 `data=` 键」连正确答案都表达不出来）。

    **单一源** = `tests/agent_eval/output_keys_snapshot.json`（**生成物，禁手改**；由
    `scripts/output_keys_snapshot.py --refresh` 从工具源码推导）。三态判定：

    | 判定 | 含义 | 本守卫 |
    |---|---|---|
    | `producible` | 快照里有这个键 | 绿 |
    | `impossible` | 快照说该工具（该 action）产出形状是**静态**的，且没有此键 | **红** |
    | `unknown` | 形状不定（后端透传 / 条件出键 / 工具不在快照里） | **红，除非登记** |

    **fail-closed 但不说谎**：`unknown` 一律判红，除非在
    `tests/agent_eval/output_keys_unknown_ledger.json` 里逐条登记并写明「这个键由谁产出、
    为什么快照看不见它」（未登记即红 = 不许静默放行；登记条目必须活着 = 台账只许缩短）。
    """

    def _cases(self):
        return load_case_dicts(str(CASES_DIR))

    def test_snapshot_is_fresh(self):
        """新鲜度守卫：工具产出键变了而快照没刷 ⇒ 红（L0 会开始拿**假快照**判案）。

        机制 = **重算比对**（不是比哈希、不是比时间戳）：把当前工具源码重新推导一遍，与提交的
        快照逐字段比。于是「改了工具产出键忘了刷快照」与「生成器语义变了忘了刷快照」被同一条
        判据抓住 —— 这正是快照不腐烂的**唯一**保证。
        """
        diff = freshness_diff(load_snapshot(), derive())
        assert not diff, (
            "产出键快照与工具源码推导不一致（工具产出键改了却没刷快照）：\n  "
            + "\n  ".join(diff)
            + "\n修法：python3 scripts/output_keys_snapshot.py --refresh，把刷新后的快照一起提交"
        )

    def test_snapshot_is_not_vacuous(self):
        """防「守卫恒真」：快照必须真的覆盖工具面（解析失效 ⇒ 键集塌成空 ⇒ 声明什么都能过）。"""
        tools = ((load_snapshot() or {}).get("tools") or {})
        assert len(tools) >= 40, f"快照只覆盖 {len(tools)} 个工具 —— 生成器疑似失效"
        total = sum(len(t["keys"]) for t in tools.values())
        assert total >= 150, f"快照产出键总数只有 {total} —— 解析疑似塌成空集"

    def test_output_verify_tools_are_covered(self):
        """`output_verify` 引用的工具必须在快照里（否则判定只能退化成 unknown = 覆盖缺口）。"""
        tools = ((load_snapshot() or {}).get("tools") or {})
        missing = sorted({r["tool"] for r in spec_key_verdicts(self._cases(), load_snapshot())
                          if r["tool"] not in tools})
        assert not missing, (
            f"以下工具被 output_verify 引用但不在产出键快照里：{missing}"
            " —— 先修生成器的覆盖面（而不是把判定登记成 unknown）")

    def test_declared_expect_keys_are_producible_or_registered(self):
        """L0 判红：静态不可能 ⇒ 红；形状不定且未登记 ⇒ 红（两条都给出可行动的出口）。"""
        ledger = ledger_entries()
        bad = []
        for r in spec_key_verdicts(self._cases(), load_snapshot()):
            if r["status"] == PRODUCIBLE:
                continue
            where = f"{r['case']}.output_verify[{r['tool']}].expect.{r['key']}"
            if r["status"] == IMPOSSIBLE:
                bad.append(f"{where}：该工具产不出这个键（{r['detail']}）—— 断言恒不满足（恒红）")
            elif r["ledger_id"] not in ledger:
                bad.append(
                    f"{where}：快照判不了（{r['detail']}）且未登记 —— 未登记即红："
                    f"要么改成真键名，要么在 {LEDGER_PATH.name} 登记并写明理由")
        assert not bad, "output_verify 声明的产出键不合法：\n  " + "\n  ".join(bad)

    def test_unknown_ledger_entries_are_alive(self):
        """台账纪律：条目一旦不再对应「形状不定」的声明键即红（过期豁免只许缩短）。"""
        rows = spec_key_verdicts(self._cases(), load_snapshot())
        live = {r["ledger_id"] for r in rows if r["status"] == UNKNOWN}
        dead = sorted(set(ledger_entries()) - live)
        assert not dead, (
            "以下台账条目已不再对应任何「形状不定」的声明键（过期豁免，必须删掉）：\n  "
            + "\n  ".join(dead))

    def test_repo_anchor_shapes_are_resolved(self):
        """锚点：**旧口径读不出**的真形态必须在快照里读出来（否则 L0 就是一条空判据）。

        三条都取自本仓真实工具（不是合成 fixture）：`curtain_calc` 的 `data=<变量>` 经
        `build_quote` 返回、`order_create` 从响应体里**读过** `replayed`、`sku_update` 的
        字面 dict —— 它们正是 #3729 记录的「扫字面 data= 键」误判的那几类。
        """
        tools = ((load_snapshot() or {}).get("tools") or {})
        assert tools, "快照里一个工具都没有 —— 先跑 --refresh"
        curtain = tools.get("curtain_calc") or {}
        assert "fabric_meters" in (curtain.get("keys") or []), (
            "`data=<变量>`（经本模块函数返回的 dict）没被推导出来")
        assert "fabric_meters" not in (curtain.get("literal_keys") or []), (
            "旧口径（只读 data= 字面键）本该看不到它 —— 现在看到了说明两种视图塌成了一种")
        assert "replayed" in ((tools.get("order_create") or {}).get("keys") or []), (
            "工具从响应体读过的键没被算作「它能产出」")
        assert "new_price" in ((tools.get("sku_update") or {}).get("literal_keys") or []), (
            "字面 dict 形态的键没被读到")


class TestOutputKeyDerivationIsPinned:
    """生成器口径的**合成源码**自证（不借真工具证明自己）。

    没有这一层，生成器退化（返回空集 / 认错搜索域 / 把失败出口当产出）时，
    `TestOutputKeysAreProducible` 只会**看起来更绿**（键少了 ⇒ 判红变少），没有任何东西会红。
    """

    #: 覆盖全部口径分支的最小源码：字面 dict / 响应体透传 / 本地函数返回 / 同名变量跨方法隔离 /
    #: 失败出口 / 多 action 归属。
    FIXTURE = (
        "from app.tools.base import BaseTool, ToolResult\n"
        "\n"
        "def _helper(x):\n"
        '    return {"helper_key": x}\n'
        "\n"
        "class DemoTool(BaseTool):\n"
        '    name = "demo_tool"\n'
        '    VALID_ACTIONS = {"list", "passthrough", "helper", "scope_a", "scope_b"}\n'
        "\n"
        "    async def execute(self, context, action, **kwargs):\n"
        '        if action == "list":\n'
        "            return await self._list(context)\n"
        '        elif action == "passthrough":\n'
        "            return await self._passthrough(context)\n"
        '        elif action == "helper":\n'
        "            return await self._helper_action(context)\n"
        '        elif action == "scope_a":\n'
        "            return await self._scope_a(context)\n"
        '        elif action == "scope_b":\n'
        "            return await self._scope_b(context)\n"
        "\n"
        "    async def _list(self, context):\n"
        "        rows = []\n"
        '        return ToolResult(success=True, data={"items": rows, "total": len(rows)})\n'
        "\n"
        "    async def _passthrough(self, context):\n"
        '        body = context.client.get("payload", {})\n'
        '        name = body.get("name")\n'
        "        return ToolResult(success=True, data=body, summary=str(name))\n"
        "\n"
        "    async def _helper_action(self, context):\n"
        "        return ToolResult(success=True, data=_helper(1))\n"
        "\n"
        "    async def _scope_a(self, context):\n"
        '        payload = {"a_key": 1}\n'
        "        return ToolResult(success=True, data=payload)\n"
        "\n"
        "    async def _scope_b(self, context):\n"
        '        payload = {"b_key": 1}\n'
        "        return ToolResult(success=True, data=payload)\n"
        "\n"
        "    async def _failed(self, context):\n"
        '        return ToolResult(success=False, message="boom", data={"ghost": 1})\n'
    )

    def _entry(self):
        return derive_module(self.FIXTURE)["demo_tool"]

    def test_per_action_keys_are_attributed(self):
        acts = self._entry()["actions"]
        assert acts["list"] == {"keys": ["items", "total"], "dynamic": False}, (
            f"字面 dict 形态没被读全：{acts['list']}")
        assert acts["helper"] == {"keys": ["helper_key"], "dynamic": False}, (
            f"本地函数返回的 dict 没被展开：{acts['helper']}")
        assert set(acts["passthrough"]["keys"]) == {"name"}, (
            f"响应体透传时「读过的键」没被算作产出：{acts['passthrough']}")
        assert acts["passthrough"]["dynamic"] is True, "响应体透传未被标成形状不定"

    def test_search_scope_is_per_method(self):
        """`Name` 回指的搜索域必须是**本方法**：同名局部变量跨方法串 ⇒ 过度认领（假绿）。"""
        acts = self._entry()["actions"]
        assert acts["scope_a"] == {"keys": ["a_key"], "dynamic": False}, (
            f"搜索域串到别的方法了：{acts['scope_a']}")
        assert acts["scope_b"] == {"keys": ["b_key"], "dynamic": False}, (
            f"搜索域串到别的方法了：{acts['scope_b']}")

    def test_failure_exit_is_not_a_produced_key(self):
        entry = self._entry()
        assert "ghost" not in entry["keys"], "失败出口（success=False）的 data 被当成了产出键"

    def test_literal_view_is_the_narrow_one(self):
        """旧口径视图（`literal_keys`）必须**更窄** —— 它是 before/after 对比的基线，不是产出面。"""
        entry = self._entry()
        assert entry["literal_keys"] == ["items", "total"], (
            f"旧口径视图应只剩字面 dict 的键：{entry['literal_keys']}")
        assert set(entry["keys"]) > set(entry["literal_keys"]), (
            "两种视图塌成一种 ⇒ #3729 的 before/after 对比失去意义")

    def test_key_verdict_is_three_state(self):
        entry = self._entry()
        assert key_verdict(entry, "list", "items") == (PRODUCIBLE, "")
        assert key_verdict(entry, "list", "nope")[0] == IMPOSSIBLE
        assert key_verdict(entry, "passthrough", "whatever")[0] == UNKNOWN
        assert key_verdict(entry, "list", "items.0.name") == (PRODUCIBLE, ""), (
            "点号路径（嵌套产出）应只看首段")
        assert key_verdict(entry, "ghost_action", "items")[0] == UNKNOWN, (
            "归属不出来的 action ⇒ 只能判形状不定，不许冒充静态判定")
