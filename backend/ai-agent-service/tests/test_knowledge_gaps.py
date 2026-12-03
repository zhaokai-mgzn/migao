# case_ids: AG-016
"""知识缺口采集（issue #9523）：未命中才记 / PII 不落库 / 记录失败不影响检索。

判据：
1. 归一化：折叠空白、截断 100、纯数字与过短不记、手机号/邮箱/身份证**整条不记**；
2. 写库：`ON CONFLICT (tenant_id, query_text)` 累加 hit_count（同 query 只一行）；
3. Tool 接线：命中不记；未命中记一次（tenant/query/category 透传）；
4. 旁路：记录抛异常时检索结果**照常返回**（不得把「记缺口失败」变成「知识检索失败」）。
"""

import pytest
from unittest.mock import AsyncMock, patch

from app.knowledge import gaps
from app.tools.base import ToolContext
from app.tools.knowledge_search import KnowledgeSearchTool


class FakeDB:
    def __init__(self):
        self.calls = []
        self.commits = 0

    async def execute(self, sql, params=None):
        self.calls.append((str(sql), dict(params or {})))

    async def commit(self):
        self.commits += 1


def ctx(tenant_id: int = 1) -> ToolContext:
    return ToolContext(tenant_id=tenant_id, user_id="u1", role="customer", session_id="s1")


# ── 归一化 ────────────────────────────────────────────────────────────────


def test_normalize_collapses_and_truncates():
    assert gaps.normalize_query("  雪尼尔   会起球吗 ") == "雪尼尔 会起球吗"
    assert len(gaps.normalize_query("雪" * 300)) == gaps.MAX_QUERY_CHARS


def test_normalize_rejects_empty_short_and_non_words():
    assert gaps.normalize_query("") is None
    assert gaps.normalize_query("  ") is None
    assert gaps.normalize_query("啊") is None
    assert gaps.normalize_query("12345678") is None
    assert gaps.normalize_query("？？？") is None
    assert gaps.normalize_query(None) is None


def test_normalize_rejects_pii_entirely():
    """PII 不是打码后入库，而是**整条不记**（缺口清单不需要隐私）。"""
    assert gaps.normalize_query("我手机号13800138000 这款有货吗") is None
    assert gaps.normalize_query("邮箱 a.b@example.com 能开发票吗") is None
    assert gaps.normalize_query("身份证 110101199001011234 怎么登记") is None


# ── 写库 ──────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_record_gap_upserts_by_tenant_and_query():
    db = FakeDB()
    assert await gaps.record_gap(db, tenant_id=7, query=" 雪尼尔  起球吗 ", category="faq") is True
    assert len(db.calls) == 1
    sql, params = db.calls[0]
    assert "INSERT INTO knowledge_gaps" in sql
    assert "ON CONFLICT (tenant_id, query_text)" in sql
    assert params["tenant_id"] == 7
    assert params["query_text"] == "雪尼尔 起球吗"
    assert params["category"] == "faq"
    assert db.commits == 1


@pytest.mark.asyncio
async def test_record_gap_skips_pii_without_touching_db():
    db = FakeDB()
    assert await gaps.record_gap(db, tenant_id=7, query="电话13800138000") is False
    assert db.calls == []
    assert db.commits == 0


@pytest.mark.asyncio
async def test_record_gap_async_swallows_db_errors():
    class Boom:
        async def __aenter__(self):
            raise RuntimeError("db down")

        async def __aexit__(self, *exc):
            return False

    with patch("app.utils.database.AsyncSessionLocal", return_value=Boom()):
        assert await gaps.record_gap_async(tenant_id=1, query="雪尼尔起球吗") is False


# ── Tool 接线 ─────────────────────────────────────────────────────────────


@pytest.fixture(autouse=True)
def patch_client():
    with patch("app.tools.knowledge_search.get_admin_api_client") as mock:
        client = AsyncMock()
        mock.return_value = client
        yield client


@pytest.mark.asyncio
async def test_miss_records_one_gap_with_context(patch_client):
    patch_client.get.return_value = {"success": True, "data": []}
    with patch("app.knowledge.gaps.record_gap_async", new=AsyncMock(return_value=True)) as rec:
        result = await KnowledgeSearchTool().execute(ctx(tenant_id=9), query="雪尼尔 起球", category="faq")

    assert result.success is True and result.data["hit"] is False
    rec.assert_awaited_once()
    kwargs = rec.await_args.kwargs
    assert kwargs == {"tenant_id": 9, "query": "雪尼尔 起球", "category": "faq"}


@pytest.mark.asyncio
async def test_b_side_miss_does_not_record_gap(patch_client):
    """B 端员工自查不是顾客需求：未命中也不记缺口（issue #9563）。"""
    patch_client.get.return_value = {"success": True, "data": []}
    for role in ("admin", "operator", "customer_service"):
        with patch("app.knowledge.gaps.record_gap_async", new=AsyncMock(return_value=True)) as rec:
            result = await KnowledgeSearchTool().execute(
                ToolContext(tenant_id=9, user_id="u1", role=role, permissions=["knowledge:view"], session_id="s1"),
                query="雪尼尔 起球",
            )
        assert result.success is True and result.data["hit"] is False
        rec.assert_not_awaited()


@pytest.mark.asyncio
async def test_hit_does_not_record_gap(patch_client):
    patch_client.get.return_value = {
        "success": True,
        "data": [{"title": "雪尼尔", "answer": "起球概率较低", "category": "faq", "sourceType": "manual"}],
    }
    with patch("app.knowledge.gaps.record_gap_async", new=AsyncMock()) as rec:
        result = await KnowledgeSearchTool().execute(ctx(), query="雪尼尔")

    assert result.data["hit"] is True
    rec.assert_not_awaited()


@pytest.mark.asyncio
async def test_record_failure_never_breaks_search(patch_client):
    patch_client.get.return_value = {"success": True, "data": []}
    with patch("app.knowledge.gaps.record_gap_async", new=AsyncMock(side_effect=RuntimeError("boom"))):
        result = await KnowledgeSearchTool().execute(ctx(), query="雪尼尔")

    # 旁路失败 ⇒ 检索结果照常（hit False + 通用知识兜底提示）
    assert result.success is True
    assert result.data["hit"] is False
    assert "通用行业" in (result.message or "")
