"""B 端口径**在线捕获**（issue #9516；总账 #9515）。

## 这一层补的是哪一截

`playbooks` 表、`draft` 闸门、prompt 出口、`ingest` 落库都在（#8175），离线抽取器也在（#8175 P1a），
但**生产链路里没有任何调用方**：商家在生意管家里说「不对，我们按整卷算」，系统什么都不发生。
本模块把「用户这句话」变成一条 P1a 形态的候选，交给既有 `ingest` 落成 `draft` 卡。

```
用户消息（mibao）
  → detect（纯正则：纠正 / 口径）
  → 去噪（剥句首「不对，」）
  → 候选 {tenant_id, session_id, turn, category, trigger_text}
  → ingest（PII / 报价 / 关键词 / 冲突 / 幂等 → 硬编码 state='draft'）
```

## 三条硬边界

1. **不自动生效**：本模块没有任何 activate 路径；`state` 只可能来自 `ingest` 的硬编码 `'draft'`。
2. **不阻塞对话**：`schedule_capture` 是 fire-and-forget；`capture_message_async` **吃掉所有异常**并留痕
   —— 捕获失败不得变成「这轮对话失败」。
3. **不猜租户**：`tenant_id` / `session_id` 全部由调用方（已认证的聊天链路）传入；跨租户候选由
   `ingest.candidate_to_card` 丢弃。

## 为什么「轮次」要查一次库

`source_turn` 是审核时定位来源的锚点（「第几轮说的」）。在线侧没有轮次变量，用
`session_messages` 里该会话的 user 消息数现取（一次索引 COUNT，且只在命中纠正时发生）。
取不到 ⇒ 不写卡（fail-closed：没有来源锚点的口径卡在审核面上是不可核对的）。
"""

from __future__ import annotations

import asyncio
from typing import Any, Dict, Optional

from loguru import logger

from app.config import settings
from app.playbook import detect, ingest

#: 可落卡的两类（`例外` 需要父卡做反例，P1 不自动配对 —— 与 `ingest.CARD_CATEGORIES` 同口径）。
CARD_CATEGORIES = ("纠正", "口径")

#: 轮次现取的 SQL（只读；按 session_id 上的既有索引）。
_USER_TURN_SQL = """
SELECT COUNT(*) AS cnt
FROM session_messages
WHERE session_id = :session_id AND role = 'user'
"""


def build_candidate(
    *, tenant_id: int, session_id: str, turn: int, text: str
) -> Optional[Dict[str, Any]]:
    """一句话 → P1a 形态候选（字段与 `scripts/distill_agent_sessions.py` 的产物逐位对齐）。

    不是信号 / 例外类 / 去噪后没有规则内容 ⇒ None（**不产卡**，而不是产一张永远不命中的卡）。
    """
    hit = detect.detect(text)
    if hit is None or hit["category"] not in CARD_CATEGORIES:
        return None
    correct = (
        detect.normalize_correction(text)
        if hit["category"] == "纠正"
        else detect.normalize_statement(text)
    )
    if not correct:
        return None
    return {
        "tenant_id": int(tenant_id),
        "session_id": str(session_id),
        "turn": int(turn),
        "category": hit["category"],
        "trigger_text": correct,
        "context_before": "",
        "confidence": hit["confidence"],
        "reason": hit["reason"],
    }


async def _user_turn(db: Any, session_id: str) -> int:
    """该会话已落库的 user 消息数（1-based 轮次）。"""
    from sqlalchemy import text

    result = await db.execute(text(_USER_TURN_SQL), {"session_id": str(session_id)})
    rows = result.fetchall()
    if not rows:
        return 0
    row = rows[0]
    mapping = getattr(row, "_mapping", None) or row
    try:
        return int(mapping["cnt"])
    except (KeyError, TypeError, ValueError):
        return int(row[0])


async def capture_message(
    db: Any, *, tenant_id: int, session_id: str, text: str
) -> Dict[str, Any]:
    """检测 + 落库（**只落 draft**）。返回可审计的读数，不抛业务异常。"""
    hit = detect.detect(text)
    if hit is None:
        return {"captured": False, "reason": "not_a_signal", "inserted": 0, "skipped": 0}
    if hit["category"] not in CARD_CATEGORIES:
        return {
            "captured": False,
            "reason": "category_not_carded",
            "category": hit["category"],
            "inserted": 0,
            "skipped": 0,
        }
    turn = await _user_turn(db, session_id)
    if turn <= 0:
        return {
            "captured": False,
            "reason": "no_source_turn",
            "category": hit["category"],
            "inserted": 0,
            "skipped": 0,
        }
    candidate = build_candidate(
        tenant_id=tenant_id, session_id=session_id, turn=turn, text=text
    )
    if candidate is None:
        return {
            "captured": False,
            "reason": "no_rule_text",
            "category": hit["category"],
            "inserted": 0,
            "skipped": 0,
        }
    result = await ingest.ingest(db, [candidate], int(tenant_id), apply=True)
    return {
        "captured": result["inserted"] > 0,
        "reason": "captured" if result["inserted"] > 0 else "ingest_skipped",
        "category": hit["category"],
        "inserted": int(result["inserted"]),
        "planned": int(result["planned"]),
        "skipped": int(result["skipped"]),
        "conflicts": int(result["conflicts"]),
    }


async def capture_message_async(*, tenant_id: int, session_id: str, text: str) -> None:
    """独立事务里捕获；**永不抛异常**（调用点在主对话链路上）。"""
    try:
        from app.utils.database import AsyncSessionLocal

        async with AsyncSessionLocal() as db:
            result = await capture_message(
                db, tenant_id=tenant_id, session_id=session_id, text=text
            )
        if result.get("captured"):
            logger.info(
                f"[playbook-capture] captured draft | tenant={tenant_id} "
                f"session={session_id} category={result.get('category')} "
                f"inserted={result.get('inserted')}"
            )
        else:
            logger.debug(
                f"[playbook-capture] skipped | tenant={tenant_id} session={session_id} "
                f"reason={result.get('reason')}"
            )
    except Exception as exc:  # noqa: BLE001 - 主流程优先：捕获失败不得冒泡
        logger.warning(
            f"[playbook-capture] failed (non-fatal) | tenant={tenant_id} "
            f"session={session_id} error={type(exc).__name__}: {exc}"
        )


def schedule_capture(
    *, tenant_id: int, session_id: str, text: str, agent_type: str
) -> bool:
    """同步闸门 + fire-and-forget。返回是否真的建了任务（测试/诊断用）。

    闸门顺序：功能开关 → 只服务 B 端（mibao）→ 是否像信号。检测是纯正则，同步做掉，
    避免给每轮对话都建一个空任务。
    """
    if not getattr(settings, "PLAYBOOK_CAPTURE_ENABLED", True):
        return False
    if agent_type != "mibao":
        return False
    if detect.detect(text) is None:
        return False
    try:
        asyncio.create_task(
            capture_message_async(tenant_id=tenant_id, session_id=session_id, text=text)
        )
        return True
    except Exception as exc:  # noqa: BLE001 - 没有事件循环 / 任务池满都不得影响对话
        logger.warning(f"[playbook-capture] scheduling failed (non-fatal): {exc}")
        return False
