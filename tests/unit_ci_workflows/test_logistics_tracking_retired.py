# case_ids: OR-005, OR-012, OR-013, OR-025, UI-040
r"""物流轨迹追踪**整条退场**的 L0 反回退判据（issue #9570，用户裁定 2026-12-04）。

## 裁定原文（本判据的唯一理由）

> 「我们要从项目整体层面移除追踪物流的功能，物流系统已经具备这个能力了，我们不需要额外提供了」

同轮确认的口径：

- 移除边界 = **全链路（B 端 + C 端）**：`logistics_track` / `customer_logistics_track`
  两个模型可达工具、`app/core/logistics_trace_cache.py` 轨迹缓存、
  `LOGISTICS_API_URL` / `LOGISTICS_APPCODE` 第三方轨迹 API 配置、`LOGISTICS_TRACK` 意图、
  会话卡 `logistics`、admin-api `GET /api/admin/logistics/track/{trackingNo}` 与
  `WaybillTrackResult` / `canTrack` / `trackQueryCode`、admin-web `LogisticsCard` 与
  订单详情轨迹时间线；
- **保留**：一键取号（`WaybillProvider` / 承运商注册表 / `/settings?domain=logistics`）、
  发货记运单号、手填运单号、物流类型/物流公司、`order_logistics` 数据面。
  **「取号 ≠ 追踪」**。

## 病根：为什么"删掉能力"必须有判据

退场的动作分散在**彼此不会自己变红**的清单里：

| 面 | 载体 | 退场后仍可被谁加回去 |
|---|---|---|
| 工具模块 | `app/tools/*.py` + `registry.py` + `tools/__init__.py` | 下一个认为"客服该能答物流"的人 |
| 意图/路由 | `app/router/intent_config.py`、`intent_classifier.py`、`rule_matcher.py`、`app/ontology/schema.yaml` | 加一个 intent 不会红，只会静默让映射多一条死键 |
| 会话卡 | `app/api/chat_outbound.py` 的 `_detect_card_type` + 前端 `CardType` | 卡型字符串两端各认一次，**拼错不报错** |
| 后端取号面 | `WaybillController` / `Carrier` / `CarrierCatalogue` | 轨迹能力位会被悄悄加回响应体 |
| 前端读面 | `types/waybill.ts` / `types/index.ts` / 订单详情 | 类型和 UI 是**软约束**，缺了不会有测试红 |
| 行为用例 | `.github/cases/*.yml` 的机器断言 | 用例会**永远无法满足**（悬空声明）或反过来把退场能力写回来 |

⇒ 本文件把「已经删掉」变成**可复算的机器事实**：谁把这些名字加回**代码 / 结构断言**，
这里就红，且红得具名（路径 + 命中串）。

## 判据纪律（本文件自己遵守）

1. **只用纯字符串判定**（`in` / 路径存在性 / YAML 结构读取），不用「引号捕获组」的正则 ——
   同目录 `test_guard_parsing_is_comment_aware.py` 的形态守卫会判红那种写法；
2. **扫描面非空自证**：每个面都先断言「参与扫描的文件数 > 阈值」，扫到空集直接红
   （空集比空集是恒等 —— 那种绿是假绿）；
3. **判别力自证**：`_scan_texts` 用一个**内存注入**的坏形态证明「命中能报出来」，
   不是对一片空语料放行；
4. **允许保留的「物流」语义**（不判红）：`logisticsType`（快递/物流专线）、
   `shippingMethod === 'logistics'`（物流发货）、`/settings?domain=logistics`（取号域）、
   `data-write-exit="logistics"`、`order_logistics` 表与「物流公司/运单号」展示。
"""

from __future__ import annotations

import json
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
AIS = REPO_ROOT / "backend" / "ai-agent-service"
ADMIN_MAIN = REPO_ROOT / "backend" / "admin-api" / "src" / "main"
WEB = REPO_ROOT / "frontend" / "admin-web"
CASES_DIR = REPO_ROOT / ".github" / "cases"

#: 退场的**模型可达工具名**（出现即回退）。
RETIRED_TOOL_NAMES = ("logistics_track", "customer_logistics_track")
#: 退场的第三方轨迹 API 配置键（Settings 里不得再有必填项）。
RETIRED_CONFIG_KEYS = ("LOGISTICS_API_URL", "LOGISTICS_APPCODE")
#: 退场的 Java 取号/轨迹面符号。
RETIRED_JAVA_SYMBOLS = ("WaybillTrackResult", "canTrack", "trackQueryCode", 'GetMapping("/track')
#: 退场的 web 轨迹面符号（`LogisticsInfo`/`logisticsType` 等**保留语义**不在此列）。
RETIRED_WEB_SYMBOLS = ("LogisticsCard", "canTrack", "trackQueryCode", "LogisticsTrack")


def _texts(paths) -> list[tuple[str, str]]:
    return [(str(p.relative_to(REPO_ROOT)), p.read_text(encoding="utf-8")) for p in paths]


def _scan_texts(texts, needles) -> list[str]:
    """在 (相对路径, 文本) 列表里找 needles；返回 `<path>::<needle>` 清单（纯字符串判定）。"""
    hits: list[str] = []
    for rel, text in texts:
        for needle in needles:
            if needle in text:
                hits.append(f"{rel}::{needle}")
    return hits


def _active_case_tool_declarations() -> list[tuple[str, object]]:
    """已退役用例（`skip_reason` 非空）不参与；返回 (case_id, 机器断言字段) 清单。"""
    out: list[tuple[str, object]] = []
    for path in sorted(CASES_DIR.glob("*.yml")):
        payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        for case in payload.get("cases") or []:
            if not isinstance(case, dict):
                continue
            if str(case.get("skip_reason") or "").strip():
                continue
            # 只取**机器可判**的断言字段：动词/工具名会被 runner 直接执行。
            machine = {
                key: case.get(key)
                for key in ("expectations", "required_args", "must_succeed",
                            "forbidden_args", "forbidden_tools", "order_before")
                if case.get(key)
            }
            # `user_inputs` 里的 `repeat_until` 也是机器断言（停条件按工具名判）。
            inputs = [t for t in (case.get("user_inputs") or [])
                      if isinstance(t, dict) and t.get("repeat_until")]
            if inputs:
                machine["repeat_until"] = inputs
            out.append((str(case.get("id")), machine))
    return out


# ── ① 模块/文件面：退场文件不得复活 ──────────────────────────────────────────

def test_retired_modules_are_gone():
    assert not (AIS / "app" / "tools" / "logistics_track.py").exists()
    assert not (AIS / "app" / "tools" / "customer_logistics_track.py").exists()
    assert not (AIS / "app" / "core" / "logistics_trace_cache.py").exists()
    assert not (ADMIN_MAIN / "java" / "com" / "migao" / "admin" / "waybill" / "WaybillTrackResult.java").exists()
    assert not (WEB / "src" / "components" / "chat" / "LogisticsCard.tsx").exists()


# ── ② ai-agent 源码面：工具名 / 配置键 / 意图不得回填 ─────────────────────────

def test_ai_agent_source_has_no_retired_symbols():
    files = sorted((AIS / "app").rglob("*.py")) + sorted((AIS / "app").rglob("*.md"))
    # 扫描面自证：空集比空集是恒等 ⇒ 阈值 + 具名
    assert len(files) > 100, f"扫描面异常小（{len(files)} 个文件）—— 判据疑似对空语料放行"
    hits = _scan_texts(_texts(files), RETIRED_TOOL_NAMES + RETIRED_CONFIG_KEYS)
    assert hits == [], "ai-agent 源码面重新出现已退场的轨迹符号：\n  " + "\n  ".join(hits)


def test_intent_and_ontology_no_longer_declare_logistics():
    # 判据不 import app（unit_ci_workflows 只装 pytest+pyyaml）⇒ 读源码原文做结构断言；
    # 枚举成员名与 value 两处都点名（`LOGISTICS_TRACK = "logistics_track"` 任一回来即红）。
    enum_src = (AIS / "app" / "router" / "intent_config.py").read_text(encoding="utf-8")
    assert "LOGISTICS_TRACK" not in enum_src, "意图枚举重新出现 LOGISTICS_TRACK"
    classifier_src = (AIS / "app" / "router" / "intent_classifier.py").read_text(encoding="utf-8")
    assert "logistics_track" not in classifier_src, "分类器描述/示例重新出现 logistics_track"
    schema = (AIS / "app" / "ontology" / "schema.yaml").read_text(encoding="utf-8")
    assert "logistics_track" not in schema, "ontology schema 重新登记 logistics_track 意图"


# ── ③ 会话卡面：不得再下发 logistics 卡 ─────────────────────────────────────

def test_chat_outbound_has_no_logistics_card():
    src = (AIS / "app" / "api" / "chat_outbound.py").read_text(encoding="utf-8")
    hits = _scan_texts([("app/api/chat_outbound.py", src)], RETIRED_TOOL_NAMES)
    hits += _scan_texts(
        [("app/api/chat_outbound.py", src)], ('return "logistics"',)
    )
    assert hits == [], "会话卡面重新出现 logistics 卡映射：\n  " + "\n  ".join(hits)


# ── ④ admin-api 轨迹面：端点 / DTO / 能力位不得回填 ─────────────────────────

def test_admin_api_track_surface_is_gone():
    java_files = sorted(ADMIN_MAIN.rglob("*.java"))
    assert len(java_files) > 100, f"Java 扫描面异常小（{len(java_files)}）"
    hits = _scan_texts(_texts(java_files), RETIRED_JAVA_SYMBOLS)
    assert hits == [], "admin-api 重新出现轨迹面：\n  " + "\n  ".join(hits)


# ── ⑤ admin-web 轨迹面：卡 / 类型 / 能力位不得回填 ─────────────────────────

def test_admin_web_tracking_surface_is_gone():
    web_files = sorted((WEB / "src").rglob("*.ts")) + sorted((WEB / "src").rglob("*.tsx"))
    web_files += sorted((WEB / "tests").rglob("*.ts")) + sorted((WEB / "tests").rglob("*.tsx"))
    assert len(web_files) > 200, f"web 扫描面异常小（{len(web_files)}）"
    hits = _scan_texts(_texts(web_files), RETIRED_WEB_SYMBOLS)
    assert hits == [], "admin-web 重新出现轨迹面：\n  " + "\n  ".join(hits)
    # 卡型联合类型不得再把 'logistics' 收回（CardType 单独一行，纯字符串判定）。
    types = (WEB / "src" / "types" / "index.ts").read_text(encoding="utf-8")
    card_lines = [line for line in types.splitlines() if "export type CardType" in line]
    assert card_lines, "CardType 定义缺失（判据读错了对象）"
    assert "'logistics'" not in card_lines[0], f"CardType 重新出现 'logistics'：{card_lines[0]}"


# ── ⑥ 行为用例面：存活用例的机器断言不得指向已退场工具 ─────────────────────

def test_active_cases_cannot_declare_retired_tools():
    declarations = _active_case_tool_declarations()
    assert declarations, "用例扫描面为空（阻塞）—— 判据疑似读错了单一源"
    hits = []
    for case_id, machine in declarations:
        blob = json.dumps(machine, ensure_ascii=False, default=str)
        for name in RETIRED_TOOL_NAMES:
            if name in blob:
                hits.append(f"{case_id}::{name}")
    assert hits == [], (
        "存活用例的机器断言仍指向已退场工具（runner 会执行成悬空声明）：\n  "
        + "\n  ".join(hits)
    )


# ── ⑦ 判别力自证：判据不是「对空气放行」────────────────────────────────────

def test_scanner_can_go_red():
    bad = [("fake/tool.py", 'name = "logistics_track"')]
    assert _scan_texts(bad, RETIRED_TOOL_NAMES) == ["fake/tool.py::logistics_track"]
    clean = [("fake/keep.py", 'logisticsType = "express"')]
    assert _scan_texts(clean, RETIRED_TOOL_NAMES) == []