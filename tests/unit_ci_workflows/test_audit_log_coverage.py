# case_ids: API-001
"""核心链路必须带 @AuditLog（安全基线，issue #9660）。

## 口径变更（2026-12-05，用户裁定）

此前是「**全部**写端点都要标注、未标注进台账且只许缩短」——推进到 84/258 时用户明确：

> 不需要审计全部写端点，优先把**核心链路**的写纳入审计。

⇒ 判据从「全量覆盖」改为「**核心链路全覆盖**」：

| 判据 | 坏形态（⇒ 必红） |
|---|---|
| ① 核心链路清单里的端点**必须**带 `@AuditLog` | 删任一注解（例如给 `OrderController#createOrder` 去掉） |
| ② 清单里的端点必须**仍然存在**（改名 / 删方法 / 挪文件） | 把 `ship` 改名成 `shipOrder` 却不同步清单 |
| ③ 每条流程都必须**非空** + 关键流程不许整条消失 | 把「生产执行」整条从清单里去掉 |
| ④ 覆盖报告必须**与现取一致**（数字不许漂） | 补了注解却没跑 `--write`；或报告被手改 |

非核心端点（报表 / 通知 / agent 内部 / 导入导出辅助）**不**受约束 —— 这是**有意**的范围收窄，
不是遗漏；需要时把它们加进 `audit_core_chain.json` 即可，判据会自动要求补齐。

## 边界（照实登记）

- 判据只判「有没有声明」，不判 action / resourceType 取得对不对（评审口径）；
- 不覆盖 ai-agent 侧的写工具审计（另一条链路）；
- 覆盖报告是**生成物**（`python3 scripts/audit_coverage_baseline.py --write`）。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import audit_coverage_baseline as acb  # noqa: E402

CORE_CHAIN_PATH = REPO_ROOT / "tests/unit_ci_workflows/audit_core_chain.json"

# 核心链路的最小流程集合（少一条 = 有人把整条流程删了，必须显式评审）
REQUIRED_FLOWS = {
    "订单履约",
    "商品与价格",
    "客户与授信",
    "员工与权限",
    "财务",
    "生产执行",
    "发货与取号",
}


def _core_flows() -> dict[str, list[str]]:
    data = json.loads(CORE_CHAIN_PATH.read_text(encoding="utf-8"))
    return dict(data["flows"])


def test_core_chain_endpoints_are_annotated() -> None:
    endpoints = acb.scan_endpoints()
    missing, gone = [], []
    for flow, keys in _core_flows().items():
        for key in keys:
            if key not in endpoints:
                gone.append(f"{flow}: {key}")
            elif not endpoints[key]:
                missing.append(f"{flow}: {key}")

    assert not missing, (
        "核心链路端点必须带 @AuditLog（非核心端点不在本判据约束内）：\n  " + "\n  ".join(sorted(missing))
    )
    assert not gone, (
        "核心链路清单里的端点已不存在（改名 / 删方法 / 挪文件 ⇒ 清单要同步）：\n  " + "\n  ".join(sorted(gone))
    )


def test_every_flow_is_non_empty() -> None:
    empty = [flow for flow, keys in _core_flows().items() if not keys]
    assert not empty, f"这些流程在清单里是空的（整条被删？）：{empty}"


def test_required_flows_are_declared() -> None:
    declared = set(_core_flows())
    missing = sorted(REQUIRED_FLOWS - declared)
    assert not missing, f"核心流程被整条移除：{missing}（确要收窄请显式评审并改本判据）"


def test_coverage_report_matches_current_scan() -> None:
    """报告是生成物：数字漂了说明有人补了注解/加了端点却没重生成。"""
    endpoints = acb.scan_endpoints()
    current = sorted(key for key, covered in endpoints.items() if not covered)
    reported = sorted(acb.load_baseline())
    assert current == reported, (
        "覆盖报告与现取不一致 —— 跑 `python3 scripts/audit_coverage_baseline.py --write` 重生成"
        f"（现取 {len(current)} / 报告 {len(reported)}）"
    )
