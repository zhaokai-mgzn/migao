# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI 结构类 L0 不变式统一挂 MC-012，
#   「CI workflow 结构由 pytest 单测验证」是 misc.yml 里已登记的形态）
"""A13 守卫：`.github/assertion_taxonomy.py` 的 `WRITE_TOOLS` ⊆ **已注册工具名**（issue #4012）。

## 为什么这条必须常驻

`WRITE_TOOLS` / `WRITE_TOOL_ACTIONS` 是**判据的单一源**：`case_trust_gate.py` 用它决定
「这条用例是不是写用例 ⇒ 必须有效果层断言」。它与**后端工具注册表**是两份可以各自漂移的清单：

- 工具**下线**（例如 `human_handoff` 按用户裁定 2026-09-19 **退场**：不在
  `create_default_registry()`、不在任何 skill 工具集，工具类文件仍留在 `app/tools/`）
  → 名字**留在** `WRITE_TOOLS` 里 = **陈旧判据**；
- 工具**新增**却没人往写集合里加 → 新写工具的用例**不受效果层断言约束** = 门禁静默变空壳。

两种漂移都**不会自己变红**（`WRITE_TOOLS` 非空这条自检照样通过 —— 见该文件末尾的
`assert WRITE_TOOLS, …`）。本守卫把「集合 ⊆ 已注册工具名」补成**可失败的判据**。

## 判据为什么是**纯静态 AST**（不 import 后端 app 包）

本文件跑在 CI 的 `ci workflow helper unit tests` job 里，该 job 只 `pip install pytest pytest-xdist pyyaml`
（见 `.github/workflows/pr-check.yml`）—— **没有** pydantic/langchain 等后端依赖。
故注册表真值由 AST 从
`backend/ai-agent-service/app/tools/registry.py::create_default_registry()` 反解：

1. 取**未注释掉**的 `registry.register(<ToolClass>())` 调用 ⇒ 类名集合；
2. 取 `create_default_registry` 里每个 `from app.tools.<mod> import <ToolClass>` ⇒ 模块；
3. 读该模块的同名 `class`，取其 `name = "<tool_name>"` ⇒ 工具名。

⚠️ **注释掉的注册不算**（`# registry.register(HumanHandoffTool())`）——
AST 天然只看**活的代码**，这正是要的语义（`human_handoff` 即活例；`processing_order_*`
三件套曾在 #3917 下线期充当同一活例，已按 **#4196** 恢复注册 ⇒ 不再是该形态的实例）。

## 每条的**反例输入**（红证）

| 用例 | 反例输入（改这一处即红） |
|---|---|
| `test_write_tools_are_registered_tools` | 把已退场的 `human_handoff` 加回 `WRITE_TOOLS` |
| `test_write_tool_actions_are_registered_tools` | 把 `WRITE_TOOL_ACTIONS` 的 key 改成不存在的工具名 |
| `test_every_registered_write_tool_is_declared` | 新增一个 `read_only=False` 的工具却不动 taxonomy ⇒ 必红 |
| `test_registry_parser_matches_the_known_tool_set` | 把某个 `registry.register(...)` 注释掉 ⇒ 解析集合变化 ⇒ 与名单不符即红 |

> 第 4 条是**解析器自证**：它把「AST 解析出的工具名集合」与文件内**逐字写明**的名单比对 ——
> 解析器一旦失效（漏解析/多解析），本用例先红，避免上面三条退化成**恒真空转**。
"""

from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / ".github"))
sys.path.insert(0, str(REPO_ROOT / "tests" / "agent_eval"))

import assertion_taxonomy as tax  # noqa: E402
import eval_case_filter  # noqa: E402  （零依赖；可达面真值 = 两端 skill 工具集并集）

#: 已注册但**两端都不可达**的写工具（`#5247` B 端只读化后新出现的形态）。
#:
#: 语义：`create_default_registry()` 仍注册它们（类与注册行都在、工具文件也在），但它们
#: **不在任何 skill 的 `*_TOOLS` 里** ⇒ 模型永远调不到 ⇒ taxonomy **不得**为它们表态
#: （表态 = 幽灵写工具，`test_write_tool_sets_only_name_reachable_tools` 会判红）。
#: 与 `human_handoff`（注册行被注释 ⇒ 连注册表都不在）是**两种不同**的不可达：
#: 这里是「注册着但绑不上任何 skill」。
#:
#: ⚠️ **fail-closed 登记表**：新出现一个「已注册 ∧ 不可达」的写工具而没登记在此 ⇒ 判红
#: （要么把它绑回某个 skill，要么在这里写明为什么留着它）。这条取代了旧口径下
#: 「已注册 ⇒ 必然可达」的隐含前提。
UNREACHABLE_REGISTERED_WRITE_TOOLS: dict[str, str] = {
    "order_manage": "#5247：从 B 端全部 skill 解绑（原为 B 端改状态/发货）；C 端从未绑定",
    "product_manage": "#5247：从 B 端全部 skill 解绑（原为 B 端建品/上下架/改商品）",
    # ⚠️ 2026-09-24（issue #5303，A 档可逆写补回）：`product_update` / `sku_update`
    # **已从本表移出** —— 它们被重新绑回 `product` skill ⇒ 回到**可达面**，因此必须在
    # taxonomy 表态（已在 `assertion_taxonomy.WRITE_TOOLS`，同表 `test_every_..._declared`
    # 的 `undeclared` 半边会检查）。本表是「不可达 ⇒ 登记」的 fail-closed 台账，
    # 可达了却不移出会让**双向相等**判据红 —— 这次改判正是它按设计生效的形态。
    # 🔴 issue #8618（2026-11-04）：`processing_item_manage` **已移出本台账** —— 它绑回 B 端
    # `product` skill 且删除类 action 退场（剩「增改 + 停用」= 可逆变更）⇒ 不再是「注册但不可达」。
    "processing_order_generate": "#5247：从 B 端全部 skill 解绑（原为 B 端生成加工单）",
    "processing_order_update": "#5247：从 B 端全部 skill 解绑（原为 B 端加工单状态迁移）",
}

SERVICE_ROOT = REPO_ROOT / "backend" / "ai-agent-service"
REGISTRY_PY = SERVICE_ROOT / "app" / "tools" / "registry.py"
BASE_PY = SERVICE_ROOT / "app" / "tools" / "base.py"

#: **AST 解析器自证名单** —— `create_default_registry()` 当前实际注册的工具名（逐字）。
#: 只用于锁「解析器没坏」；工具增删时**必须**同步本名单（这正是想要的摩擦：
#: 新增工具会强制有人看一眼 taxonomy 是否需要同步）。
#: 数量**刻意不写死**（易变数字写进文案必然腐烂，§19.2）：实测条数以本名单为准。
#: 本次移除 `human_handoff`（按用户裁定 2026-09-19 退场、模型不可达，注册行已注释）
#: ⇒ 解析集合少一个 ⇒ 名单同步（工具类文件仍在，正是"比注册表不比文件"的活例，
#: 与 `#3917` 的 `processing_order_*` 同款）。
# issue #8726：`customer_address_query` 已收敛为 `customer_order_query` 的 `recent_address` action
# ⇒ 工具文件已删、注册行已去、本名单必须同步少一个（这正是"比注册表不比文件"的活例）。
KNOWN_REGISTERED_TOOLS: frozenset[str] = frozenset({
    # issue #6486 包 2：定时提醒（用户「预约」）的 A 档可逆写工具
    "scheduled_task_manage",
    "after_sales_manage", "aftersale_create", "aftersale_query", "category_manage",
    "curtain_calc", "customer_manage",
    # 2026-12-08 用户裁定「顾客下单后不能取消，取消走售后转人工」⇒ 取消工具不再注册
    # （注册行已注释，见 app/tools/registry.py 的退场块）。
    "customer_order_query", "dashboard_stats", "employee_manage", "finance_api",
    "interact", "inventory_manage", "knowledge_search",
    "notification_manage", "order_create", "order_manage", "order_query", "piecework_query",
    "processing_item_manage", "processing_item_query",
    # issue #8157（P1-3 后半 归因）：独立只读工具（`order:list`），按商品聚合两等长窗口的销售额
    "sales_attribution",
    # 加工单三工具（issue #4196 恢复接入；#3917 下线期间本名单**没有**它们 ——
    # 正是「注册行被注释掉 ⇒ 解析集合少一个」这条摩擦的实例）
    "processing_order_generate", "processing_order_query", "processing_order_update",
    "product_detail", "product_manage",
    # ⚠️ 2026-09-19（#4371 商品↔加工项解耦）：`product_processing_item_manage`（给**商品**
    # 增删加工项）**已从注册表与工具文件删除** —— 商品不再持有加工项（加工项是店铺级目录）。
    # 本名单是「解析器没坏」的自证集合，工具删了就必须同步（这正是想要的摩擦）。
    "product_search", "product_update",
    # 批量更新（issue #5314 的 Agent 侧）：写工具（`read_only=False`）⇒ 进 taxonomy 的
    # `WRITE_TOOLS`（已同步，见该表 #5314 段）；可达性 = product skill 绑定。
    "product_batch_update",
    "production_progress_query", "production_worklog_query",
    "role_manage", "session_manage", "settings_manage",
    "sku_update", "validate_input",
    # 算料配置**变更**（issue #7514）：A 档可逆写（`read_only=False`），可达性 = general 兜底绑定
    # ⇒ 同步进 taxonomy 的 `WRITE_TOOLS`（见该表 #7514 段）。
    "craft_calc_config_update",
    # 收款二维码查询（issue #4085 第 1 项）：只读 ⇒ **不进** taxonomy 的 `WRITE_TOOLS`
    # （核过：那集合是「写用例必须有效果层断言」的判据源，read_only=True 的工具不该出现；
    #  本条只同步注册表真值 —— 本守卫失败信息里的「① 工具真的增删了」正是这条路径）
    "payment_qrcode_query",
    # 批次账 / 省料度量只读查询（issue #5188）：`read_only=True` ⇒ 同样**不进** taxonomy 的
    # `WRITE_TOOLS`（该集合是「写用例必须有效果层断言」的判据源）；本条只同步注册表真值。
    "batch_stock_query",
    # 营销海报（issue #7351）：只读；文案必须由商家确认（缺文案工具层 fail-closed）。
    # read_only=True ⇒ **不进** taxonomy 的 `WRITE_TOOLS`；本条只同步注册表真值。
    "marketing_poster",
    # 商品图生成（issue #7541）：只读；样图取商品主图，缺主图 / 生图不可用由工具 fail-closed。
    # read_only=True ⇒ **不进** taxonomy 的 `WRITE_TOOLS`；本条只同步注册表真值。
    "product_image_generate",
    # B 端只读化新接入的 6 个只读查询工具（issue #5247，用户裁定 2026-09-23）：
    # `stock_ledger_query`（库存台账）/ `inbound_order_query`（入库单·批次）/
    # `operation_catalog_query`（工序库·工艺路线）/ `craft_calc_config_query`（算料配置）/
    # `briefing_query`（经营日报）/ `processing_order_set_query`（加工套件·扫码循环）。
    # 均为 `read_only=True` ⇒ **不进** taxonomy 的 `WRITE_TOOLS`；本条只同步注册表真值
    # （本守卫失败信息里的「① 工具真的增删了」正是这条路径）。
    "stock_ledger_query", "inbound_order_query", "operation_catalog_query",
    "craft_calc_config_query", "briefing_query", "processing_order_set_query",
    # 工艺配置读面（issue #4923）：6 个此前零覆盖的读端点聚合，`read_only=True` ⇒
    # 同样**不进** taxonomy 的 `WRITE_TOOLS`；本条只同步注册表真值。
    "craft_config_query",
    # Agent 深通道（issue #5368 包 2）：图 → 同页填充计划。`read_only=True` ⇒ 同样**不进**
    # taxonomy 的 `WRITE_TOOLS`（该集合是「写用例必须有效果层断言」的判据源）；
    # 本条只同步注册表真值 —— 本守卫失败信息里的「① 工具真的增删了」正是这条路径。
    "image_recognize",
    # 导航类指引（issue #5989 · P1）：纯本地只读（仓内登记表 = `config/menu.ts` 的镜像 +
    # 显式登记的「意图 → 功能」表）⇒ `read_only=True`，**不进** taxonomy 的 `WRITE_TOOLS`
    # （该集合是「写用例必须有效果层断言」的判据源）；本条只同步注册表真值。
    "nav_guide",
    # AI 记忆对话式自助（issue #11079）：部分写工具（list 只读 / clear 清空）
    # ⇒ 已进 taxonomy 的 `WRITE_TOOL_ACTIONS`；可达性 = C 端 customer_order / B 端 staff 绑定。
    "memory_manage",
})


# ──────────────────────────────────────────────────────────────────────────────
# 静态解析：注册表真值（零后端依赖）
# ──────────────────────────────────────────────────────────────────────────────


def _registered_tool_classes() -> list[str]:
    """`create_default_registry()` 里**活的** `registry.register(<Class>())` 类名（保序）。"""
    tree = ast.parse(REGISTRY_PY.read_text(encoding="utf-8"))
    classes: list[str] = []
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)):
            continue
        if node.func.attr != "register" or not node.args:
            continue
        arg = node.args[0]
        if isinstance(arg, ast.Call) and isinstance(arg.func, ast.Name):
            classes.append(arg.func.id)
    assert classes, (
        f"{REGISTRY_PY} 里解析出 0 个 `registry.register(...)` —— "
        f"注册写法变了，请同步本守卫（不得静默跳过：解析不到 ≠ 无违规）"
    )
    return classes


def _tool_module_by_class() -> dict[str, str]:
    """`{ToolClass: 'app.tools.<mod>'}`（从 registry.py 的 `from app.tools.<mod> import …` 反解）。"""
    tree = ast.parse(REGISTRY_PY.read_text(encoding="utf-8"))
    mapping: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app.tools"):
            for alias in node.names:
                mapping[alias.name] = node.module
    return mapping


def _class_attr(path: Path, class_name: str, attr: str) -> str:
    """类体里的 `attr = "<literal>"`（如 `name = "order_create"`）。"""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in tree.body:
        if not (isinstance(node, ast.ClassDef) and node.name == class_name):
            continue
        for stmt in node.body:
            if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant) \
                    and any(isinstance(t, ast.Name) and t.id == attr for t in stmt.targets):
                return stmt.value.value
    raise AssertionError(f"{path} 的 class {class_name} 里找不到 `{attr} = \"…\"`（fail-closed）")


def registered_tools() -> dict[str, bool]:
    """`{tool_name: is_write}` —— 静态反解的工具注册表（**注释掉的注册不算**）。"""
    modules = _tool_module_by_class()
    result: dict[str, bool] = {}
    for class_name in _registered_tool_classes():
        module = modules.get(class_name)
        assert module, (
            f"{class_name} 在 registry.py 里被 register，但没有对应的 "
            f"`from app.tools.<mod> import {class_name}` —— 解析链断了（fail-closed）"
        )
        path = SERVICE_ROOT / (module.replace(".", "/") + ".py")
        assert path.exists(), f"工具模块不存在：{path}"
        name = _class_attr(path, class_name, "name")
        # read_only 默认 True（`app/tools/base.py`）；类体里 `read_only = False` 即写工具
        tree = ast.parse(path.read_text(encoding="utf-8"))
        read_only = True
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and node.name == class_name:
                for stmt in node.body:
                    if isinstance(stmt, ast.Assign) and isinstance(stmt.value, ast.Constant) \
                            and any(isinstance(t, ast.Name) and t.id == "read_only"
                                    for t in stmt.targets):
                        read_only = bool(stmt.value.value)
        result[name] = not read_only
    assert len(result) == len(_registered_tool_classes()), "工具名有重复（两个类同名）—— fail-closed"
    return result


# ──────────────────────────────────────────────────────────────────────────────
# 解析器自证（防上面三条退化成恒真空转）
# ──────────────────────────────────────────────────────────────────────────────


def test_registry_parser_matches_the_known_tool_set():
    """**解析器自证**：AST 反解的工具名集合必须与本文件逐字写下的名单一致。

    解析器是前三条判据的**真相源**。它一旦失效（漏解析/多解析/写法改变），前三条会
    静默变成恒真——那正是「基于错误的真相模型写出的护栏 = 永远被豁免的空判据」（§19.1）。

    反例输入：把 `registry.register(OrderCreateTool())` 注释掉 ⇒ 解析集合少一个 ⇒ 必红。
    """
    actual = set(registered_tools())
    assert actual == set(KNOWN_REGISTERED_TOOLS), (
        f"AST 反解的工具名集合与名单不一致（差集：\n"
        f"  解析多出 = {sorted(actual - KNOWN_REGISTERED_TOOLS)}\n"
        f"  解析缺少 = {sorted(KNOWN_REGISTERED_TOOLS - actual)}\n"
        f"）\n→ 二选一：① 工具真的增删了 ⇒ 同步本文件的 `KNOWN_REGISTERED_TOOLS`"
        f"**并核对 taxonomy 是否需要同步**（这正是本守卫想要的摩擦）；"
        f"② 注册写法变了 ⇒ 修 `registered_tools()` 的解析。"
    )


# ──────────────────────────────────────────────────────────────────────────────
# A13 判据本体
# ──────────────────────────────────────────────────────────────────────────────


def _unregistered(members: set[str], registered: set[str]) -> list[str]:
    """判据内核（纯函数，供注入式红证驱动）。"""
    return sorted(members - registered)


def test_write_tools_are_registered_tools():
    """**A13 核心不变式**：`WRITE_TOOLS` ⊆ 已注册工具名。

    反例输入（红证 ⑤）：把**已退场**的 `human_handoff` 加回 `WRITE_TOOLS` ⇒ 必红。
    （该工具类文件仍在 `app/tools/human_handoff.py`，只是不再注册 ——
    所以「文件存在」不能当判据，必须比注册表。`processing_order_generate` 曾是本红证的
    实例，#4196 恢复注册后已回表内，故换 `human_handoff`。）
    """
    registered = set(registered_tools())
    assert len(registered) >= 30, f"只反解出 {len(registered)} 个工具 —— 解析疑似失效（守卫会空转）"

    stale = _unregistered(set(tax.WRITE_TOOLS), registered)
    assert not stale, (
        f"`WRITE_TOOLS` 里有 {len(stale)} 个**未注册/已下线**的工具名：{stale}\n"
        f"→ 判据会把这些工具的用例判成「写用例」（要求效果层断言），"
        f"而它们根本执行不了 ⇒ 假红；同时掩盖真正在线的写工具缺口。\n"
        f"→ 修法：从 `WRITE_TOOLS` 移除（同 `human_handoff` 退场时的处置）。"
    )


def test_write_tool_actions_are_registered_tools():
    """`WRITE_TOOL_ACTIONS` 的每个 key 也必须是已注册工具名（同 A13 的口径）。

    反例输入：把 key 改成不存在的工具名（或已下线工具）⇒ 必红。
    """
    registered = set(registered_tools())
    stale = _unregistered(set(tax.WRITE_TOOL_ACTIONS), registered)
    assert not stale, (
        f"`WRITE_TOOL_ACTIONS` 的 key 里有 {len(stale)} 个未注册/已下线工具：{stale}\n"
        f"→ 这些 action 级判据永远不会被命中（工具都调不到）。"
    )


def test_every_registered_write_tool_is_declared():
    """**反方向守卫**：已注册的写工具必须**显式表态** —— 在 `WRITE_TOOLS` 或 `WRITE_TOOL_ACTIONS`。

    这一条挡的是**新增写工具悄悄绕过效果层断言**（`#3778`「调用了 ≠ 成了」那类假绿）。
    与 `tests/test_write_tool_confirm_gate_invariant.py` 的「写工具必须显式表态」同族：
    那边管确认门禁，这边管**判据归属**。

    ⚠️ 2026-09-24（issue #5247，用户裁定 2026-09-23「B 端生意管家只读化」）：判定面从「已注册」
    **收紧为「已注册 ∧ 两端可达」** —— 旧口径隐含「已注册 ⇒ 必然可达」，而 #5247 之后
    7 个写工具**仍注册**（类与注册行都在）却**绑不上任何 skill**（模型永远调不到）：
    要求它们表态 = 幽灵写工具（`test_write_tool_sets_only_name_reachable_tools` 会判红）。
    收紧不是放宽：不可达的那些必须**逐条登记**在 `UNREACHABLE_REGISTERED_WRITE_TOOLS`
    （带理由），集合**双向相等**比对 ⇒ 新出现一个「已注册 ∧ 不可达」的写工具照样判红。

    ⚠️ 2026-09-24 **第二次改判（issue #5303，A 档可逆写补回）**：`product_update` /
    `sku_update` 重新绑回 `product` skill ⇒ 登记表**缩短**为 5 条（判据一字未动，是
    **双向相等**这条设计让"回到可达面"必须显式改判 —— 这正是它该有的摩擦）。

    反例输入：① 新增一个 `read_only = False` 且**绑得上 skill** 的工具而不动 taxonomy ⇒ 必红；
    ② 把某个已解绑工具**重新绑回**任一 skill（变成可达）却仍不在 taxonomy 表态 ⇒ 必红；
    ③ 新增一个注册但不绑任何 skill 的写工具（不在登记表里）⇒ 必红。
    """
    registered = registered_tools()
    write_tools = {n for n, is_write in registered.items() if is_write}
    reachable = set(eval_case_filter.mibao_real_toolset()) | set(eval_case_filter.XIAOBU_TOOLS)
    assert len(reachable) >= 30, f"可达面只解析出 {len(reachable)} 个 —— 判据疑似空转"

    unreachable = sorted(write_tools - reachable)
    assert unreachable == sorted(UNREACHABLE_REGISTERED_WRITE_TOOLS), (
        f"「已注册但两端不可达」的写工具集合与登记表**不等**：\n"
        f"  实测 = {unreachable}\n  登记 = {sorted(UNREACHABLE_REGISTERED_WRITE_TOOLS)}\n"
        f"→ 新出现的：要么把它绑回某个 skill（回到可达面，必须同时在 taxonomy 表态），"
        f"要么在 `UNREACHABLE_REGISTERED_WRITE_TOOLS` 写明为什么留着一个调不到的工具。"
    )

    declared = set(tax.WRITE_TOOLS) | set(tax.WRITE_TOOL_ACTIONS)
    undeclared = sorted((write_tools & reachable) - declared)
    assert not undeclared, (
        f"以下**已注册且可达的写工具**没在 taxonomy 里表态（既不在 `WRITE_TOOLS`，"
        f"也不是 `WRITE_TOOL_ACTIONS` 的 key）：{undeclared}\n"
        f"→ 它们的用例不会被要求效果层断言 = 门禁静默变空壳（#3778 的形态）。\n"
        f"→ 修法：按「整工具即写」还是「仅部分 action 是写」归入对应集合。"
    )


@pytest.mark.parametrize(
    "fabricated",
    [
        {"order_create", "ghost_tool_zzz"},                       # 不存在的名字
        {"order_create", "human_handoff"},                        # **真实存在但已退场**（用户裁定 2026-09-19）
        {"aftersale_create", "knowledge_manage"},                 # RAG 禁用、未注册
    ],
)
def test_unregistered_detector_fires_on_known_shapes(fabricated):
    """**注入式红证**：判据内核对三种真实形状必须报出（防恒真）。

    第三种 `knowledge_manage` 是 `# [RAG 禁用]` 的活例（工具类仍在，注册被注释掉）——
    证明判据比的是**注册表**而不是「文件是否存在」。
    """
    reported = _unregistered(fabricated, set(registered_tools()))
    assert reported, f"判据对明显违规的输入没有报出：{fabricated}"
    assert "order_create" not in reported, (
        f"判据误伤**已注册**工具（负例失败）：{reported} —— 它只该报未注册的名字"
    )