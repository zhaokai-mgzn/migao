"""知识缺口旁路记录（issue #9523，总账 #9515 P1）。

## 这一层补的是哪一截

C 端 `knowledge_search` 未命中时，AI 用通用知识兜底 / 转人工 —— 但**「顾客问了什么、我们没答上」**
没有落点，商家补卡只能靠猜。本模块把「未命中的 query」按租户累加进 `knowledge_gaps`：

```
knowledge_search（未命中）
  → normalize_query（折叠空白 / 截断 / 拒绝 PII）
  → INSERT ... ON CONFLICT (tenant_id, query_text) DO UPDATE hit_count+1
  → 商家在知识页「知识缺口」按被问次数补卡
```

## 三条硬边界

1. **旁路**：记录失败**绝不**影响检索结果（吞异常 + 留日志）；
2. **不存 PII**：手机号 / 邮箱 / 身份证形态**整条不记**（顾客原话可能带隐私）；
3. **不猜租户**：`tenant_id` 由调用方（已认证的 Tool 上下文）传入。

## 为什么不记录「命中」

命中的问题说明知识库已经能答 —— 记录它只会把清单淹掉；清单要的是**缺口**，不是搜索日志。
"""

from __future__ import annotations

import re
from typing import Any, Optional

from loguru import logger

#: 单条 query 上限（与 `knowledge_gaps.query_text VARCHAR(100)` 对齐）。
MAX_QUERY_CHARS = 100
#: 少于两个字的不算问题（「啊」「1」）。
MIN_QUERY_CHARS = 2

_PHONE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_ID_CARD = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")
_HAS_WORD = re.compile(r"[A-Za-z\u4e00-\u9fa5]")

_UPSERT_SQL = """
INSERT INTO knowledge_gaps (
    tenant_id, query_text, category, hit_count, status, first_seen_at, last_seen_at
) VALUES (
    :tenant_id, :query_text, :category, 1, 'open', NOW(), NOW()
)
ON CONFLICT (tenant_id, query_text) DO UPDATE
SET hit_count = knowledge_gaps.hit_count + 1,
    last_seen_at = NOW(),
    category = COALESCE(EXCLUDED.category, knowledge_gaps.category)
"""


def normalize_query(text: Any) -> Optional[str]:
    """→ 可入库的 query；不可入库（空 / 太短 / 无文字 / 含 PII）⇒ None。"""
    if not isinstance(text, str):
        return None
    query = re.sub(r"\s+", " ", text).strip()[:MAX_QUERY_CHARS]
    if len(query) < MIN_QUERY_CHARS:
        return None
    if not _HAS_WORD.search(query):
        return None
    if _PHONE.search(query) or _EMAIL.search(query) or _ID_CARD.search(query):
        return None
    return query


async def record_gap(
    db: Any, *, tenant_id: int, query: Any, category: Optional[str] = None
) -> bool:
    """写一条缺口（幂等：同 query 累加）。返回是否真的写了。"""
    normalized = normalize_query(query)
    if normalized is None:
        return False
    from sqlalchemy import text

    category_value = (category or "").strip()[:32] or None
    await db.execute(
        text(_UPSERT_SQL),
        {"tenant_id": int(tenant_id), "query_text": normalized, "category": category_value},
    )
    await db.commit()
    return True


async def record_gap_async(
    *, tenant_id: int, query: Any, category: Optional[str] = None
) -> bool:
    """独立事务里记录；**永不抛异常**（调用点在 Tool 执行路径上）。"""
    if normalize_query(query) is None:
        return False
    try:
        from app.utils.database import AsyncSessionLocal

        async with AsyncSessionLocal() as db:
            return await record_gap(db, tenant_id=tenant_id, query=query, category=category)
    except Exception as exc:  # noqa: BLE001 - 旁路：缺口记录失败不得影响检索
        logger.warning(
            f"[knowledge-gap] record failed (non-fatal) | tenant={tenant_id} "
            f"error={type(exc).__name__}: {exc}"
        )
        return False
