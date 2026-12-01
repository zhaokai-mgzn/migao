# case_ids: MC-009
"""Readiness 探活单元测试（app/utils/health.py + main.py /ready）

覆盖：Redis+DB 正常 → ready；DB 故障 → not_ready；Redis 池未初始化 → not_ready。
"""
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.utils import health


class TestCheckReadiness:
    async def test_ready_when_db_and_redis_ok(self):
        mock_session = MagicMock()
        mock_session.execute = AsyncMock()
        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.return_value = mock_session

        mock_client = AsyncMock()
        mock_client.ping = AsyncMock(return_value=True)

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=object()), \
             patch("app.utils.health.redis.Redis", return_value=mock_client):
            ok = await health.check_readiness()
        assert ok is True
        mock_session.execute.assert_awaited_once()

    async def test_not_ready_when_db_down(self):
        """DB 挂 ⇒ not ready。

        ⚠️ 改前这里还断言「Redis 不探测」（DB 一挂就 return）；issue #9465 起**刻意**改成两者都探 ——
        「Redis 是好的、只有 DB 挂了」与「两个都挂了」对排查是两条完全不同的线索。
        """
        mock_session = MagicMock()
        mock_session.execute = AsyncMock(side_effect=RuntimeError("db down"))
        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.return_value = mock_session

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=object()), \
             patch("app.utils.health.redis.Redis") as mock_redis:
            mock_redis.return_value.ping = AsyncMock(return_value=True)
            mock_redis.return_value.close = AsyncMock()
            ok = await health.check_readiness()
        assert ok is False
        mock_redis.assert_called_once()

    async def test_not_ready_when_redis_pool_uninitialized(self):
        mock_session = MagicMock()
        mock_session.execute = AsyncMock()
        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.return_value = mock_session

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=None):
            ok = await health.check_readiness()
        assert ok is False

    async def test_not_ready_when_redis_ping_fails(self):
        mock_session = MagicMock()
        mock_session.execute = AsyncMock()
        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.return_value = mock_session

        mock_client = MagicMock()
        mock_client.ping = AsyncMock(side_effect=ConnectionError("redis down"))

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=object()), \
             patch("app.utils.health.redis.Redis", return_value=mock_client):
            ok = await health.check_readiness()
        assert ok is False

class TestReadinessReport:
    """issue #9465：探活必须同时给出**哪一项挂了**与**为什么**（改前只有一个 bool）。"""

    async def test_gaierror_is_surfaced_verbatim(self):
        """2026-12-01 现场：DATABASE_URL 主机名解析不了 ⇒ 原因原文必须出现在读数里。"""
        import socket

        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.side_effect = socket.gaierror(-2, "Name or service not known")

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=object()), \
             patch("app.utils.health.redis.Redis") as mock_redis:
            mock_redis.return_value.ping = AsyncMock(return_value=True)
            mock_redis.return_value.close = AsyncMock()
            report = await health.check_readiness_report()

        assert report.ok is False
        assert report.db.up is False
        assert "gaierror" in report.db.detail
        assert "Name or service not known" in report.db.detail

    async def test_redis_probed_even_when_db_down(self):
        """改前 DB 一挂就直接 return ⇒ Redis 读数根本取不到；现在必须两者都有。"""
        mock_async_cm = MagicMock()
        mock_async_cm.__aenter__.side_effect = RuntimeError("db down")

        with patch("app.utils.health.AsyncSessionLocal", return_value=mock_async_cm), \
             patch("app.utils.health.redis_pool", new=object()), \
             patch("app.utils.health.redis.Redis") as mock_redis:
            mock_redis.return_value.ping = AsyncMock(return_value=True)
            mock_redis.return_value.close = AsyncMock()
            report = await health.check_readiness_report()

        assert report.db.up is False
        assert report.redis.up is True, "DB 挂了不该连带把 Redis 读数变成未知"
        mock_redis.assert_called_once()

    async def test_health_endpoint_stays_200_but_flags_degraded(self):
        """`/health` 是**存活**语义：依赖挂了仍 200，但 status=degraded + 原因必须可见。"""
        from fastapi.testclient import TestClient

        from app.main import create_app

        degraded = health.ReadinessReport(
            db=health.DependencyReading("db", False, "gaierror: Name or service not known"),
            redis=health.DependencyReading("redis", True),
        )
        with patch("app.utils.health.check_readiness_report", AsyncMock(return_value=degraded)):
            client = TestClient(create_app())
            r = client.get("/health")

        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "degraded"
        assert body["checks"]["db"]["up"] is False
        assert "gaierror" in body["checks"]["db"]["detail"]

    async def test_ready_returns_503_with_reason(self):
        """`/ready` 是**能不能接流量**的判据：挂了必须 503，并把原因带在响应体里。"""
        from fastapi.testclient import TestClient

        from app.main import create_app

        degraded = health.ReadinessReport(
            db=health.DependencyReading("db", False, "gaierror: Name or service not known"),
            redis=health.DependencyReading("redis", True),
        )
        with patch("app.utils.health.check_readiness_report", AsyncMock(return_value=degraded)):
            client = TestClient(create_app())
            r = client.get("/ready")

        assert r.status_code == 503
        body = r.json()
        assert body["status"] == "not_ready"
        assert "gaierror" in body["checks"]["db"]["detail"]
