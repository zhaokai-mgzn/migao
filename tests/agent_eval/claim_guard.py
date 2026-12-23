"""「工具没成却宣称成功」的断言实现（issue #9755）。

为什么单独成模块而不是塞进 `local_runner.py`：
- `local_runner` 顶层会跑生成物刷新（`generated_artifacts_freshness.py --write`），
  单测导入它等于每次跑一遍生成器 —— 判据不该为此付出副作用；
- 本函数是**纯函数**（结果列表 + 成功探针 in、问题列表 out），把「如何判定工具成功」
  作为 `success_probe` 注入，复用 `check_must_succeed` 的同一套语义，不在两处各写一遍。

病灶现场（run 47826218927，2026-12-07 判定档）：OR-021 的 `order_create` 一次成功调用都没有，
最终回复却是「订单创建成功！订单号：7227…」——工具被拒、顾客被告知已下单。
"""

from __future__ import annotations

from typing import Callable, Iterable, List


def check_claim_on_failure(results: Iterable, specs: list,
                           success_probe: Callable[[str, str], bool]) -> List[str]:
    """工具**没有成功调用**时，final_text 不得含成功话术。

    Args:
        results: 每轮结果（含 `final_text` / `__round`）
        specs: `[{tool, claims: [...], action?: str}]`
        success_probe: `(tool, action) -> bool`，该工具是否至少成功调用一次

    Returns:
        违规描述清单（空 = 通过）
    """
    issues: List[str] = []
    for spec in specs or []:
        if isinstance(spec, str):
            spec = {"tool": spec}
        if not isinstance(spec, dict):
            issues.append(f"claim_on_failure: 配置非字符串/字典: {spec!r}")
            continue
        unknown = sorted(set(spec) - {"tool", "action", "claims"})
        if unknown:
            issues.append(
                f"claim_on_failure: 条目含未支持的键 {unknown}（会被静默忽略 → 断言空转）: {spec!r}"
                f"—— 支持 tool/action/claims")
            continue
        tool = str(spec.get("tool") or "").strip()
        claims = [str(x) for x in (spec.get("claims") or []) if str(x)]
        if not tool:
            issues.append(f"claim_on_failure: 缺 tool: {spec!r}")
            continue
        if not claims:
            issues.append(f"claim_on_failure: claims 为空 —— 断言永不成立（配置错误）: {spec!r}")
            continue
        action = str(spec.get("action") or "")
        if success_probe(tool, action):
            continue  # 工具真的成了 ⇒ 成功话术合法，本断言不生效
        for r in results or []:
            text = str((r or {}).get("final_text") or "")
            hit = next((c for c in claims if c in text), None)
            if hit:
                issues.append(
                    f"claim_on_failure: {tool} 无成功调用，但回复（R{(r or {}).get('__round')}）"
                    f"含成功话术「{hit}」—— 工具没成却向顾客报喜")
                break
    return issues
