# case_ids: MC-009, API-001
"""应用入口单元测试（app/main.py）

覆盖：create_app / /health / CORS / lifespan / _session_auto_close_loop。
"""
import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

from app import main as main_module


class TestCreateApp:
    def test_returns_fastapi_with_metadata(self):
        with patch("app.main.settings") as s:
            s.APP_NAME = "ai-agent-service"
            s.APP_VERSION = "1.0.0"
            s.DEBUG = True
            s.API_PREFIX = "/api"
            s.CORS_ALLOWED_ORIGINS = "http://a.com"
            app = main_module.create_app()
        assert isinstance(app, FastAPI)
        assert app.title == "ai-agent-service"
        assert app.version == "1.0.0"

    def test_cors_splits_and_appends_dev_origins(self):
        with patch("app.main.settings") as s:
            s.APP_NAME = "ai-agent-service"
            s.APP_VERSION = "1.0.0"
            s.DEBUG = True
            s.API_PREFIX = "/api"
            s.CORS_ALLOWED_ORIGINS = "http://a.com, http://b.com"
            app = main_module.create_app()
        cors = [m for m in app.user_middleware if m.cls is CORSMiddleware]
        assert len(cors) == 1
        origins = cors[0].kwargs["allow_origins"]
        assert "http://a.com" in origins
        assert "http://b.com" in origins
        assert "http://localhost:5173" in origins
        assert "http://localhost:3000" in origins

    def test_health_endpoint(self):
        with patch("app.main.settings") as s, \
             patch("app.main.init_db", new_callable=AsyncMock), \
             patch("app.main.close_db", new_callable=AsyncMock), \
             patch("app.main.init_redis", new_callable=AsyncMock), \
             patch("app.main.close_redis", new_callable=AsyncMock), \
             patch("app.main._session_auto_close_loop", new_callable=AsyncMock):
            s.APP_NAME = "ai-agent-service"
            s.APP_VERSION = "1.0.0"
            s.DEBUG = True
            s.API_PREFIX = "/api"
            s.CORS_ALLOWED_ORIGINS = "http://a.com"
            app = main_module.create_app()
            with TestClient(app) as client:
                resp = client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        # issue #9465：/health 现在**恒 200** 且带依赖读数（checks.db / checks.redis）——
        # 存活语义与就绪语义分开：容器活着就该保留，能不能接流量看 /ready。
        assert data["service"] == "ai-agent-service"
        assert data["version"] == "1.0.0"
        assert data["status"] in ("healthy", "degraded")
        assert set(data["checks"]) == {"db", "redis"}
        assert isinstance(data["checks"]["db"]["up"], bool)
        if not data["checks"]["db"]["up"]:
            # 挂了必须给原因原文（空 detail 会让下一个人只能翻日志）
            assert data["checks"]["db"]["detail"]


class TestLifespan:
    @pytest.mark.asyncio
    async def test_non_debug_init_failure_raises(self):
        with patch("app.main.settings") as s:
            s.DEBUG = False
            s.APP_NAME = "x"
            s.APP_VERSION = "1"
            with patch("app.main.init_db", new_callable=AsyncMock, side_effect=RuntimeError("db down")):
                with pytest.raises(RuntimeError):
                    async with main_module.lifespan(None):
                        pass  # no-op：init_db 失败即 raise，lifespan 体不执行

    @pytest.mark.asyncio
    async def test_debug_init_failure_swallowed(self):
        with patch("app.main.settings") as s, \
             patch("app.main.init_db", new_callable=AsyncMock, side_effect=RuntimeError("db down")), \
             patch("app.main.init_redis", new_callable=AsyncMock), \
             patch("app.main.close_redis", new_callable=AsyncMock), \
             patch("app.main.close_db", new_callable=AsyncMock), \
             patch("app.main._session_auto_close_loop", new_callable=AsyncMock):
            s.DEBUG = True
            s.APP_NAME = "x"
            s.APP_VERSION = "1"
            async with main_module.lifespan(None):
                pass  # no-op：DEBUG 吞掉 init_db 异常后进入 lifespan 体

    @pytest.mark.asyncio
    async def test_shutdown_closes_redis_and_db(self):
        mock_close_redis = AsyncMock()
        mock_close_db = AsyncMock()
        with patch("app.main.settings") as s, \
             patch("app.main.init_db", new_callable=AsyncMock), \
             patch("app.main.init_redis", new_callable=AsyncMock), \
             patch("app.main.close_redis", new=mock_close_redis), \
             patch("app.main.close_db", new=mock_close_db), \
             patch("app.main._session_auto_close_loop", new_callable=AsyncMock):
            s.DEBUG = True
            s.APP_NAME = "x"
            s.APP_VERSION = "1"
            async with main_module.lifespan(None):
                pass  # no-op：关闭逻辑（close_redis/close_db）在退出时执行
        mock_close_redis.assert_awaited_once()
        mock_close_db.assert_awaited_once()


class TestSessionAutoCloseLoop:
    def _mock_session_service(self, idle_side_effect=None):
        mock_svc = MagicMock()
        mock_svc.expire_idle = AsyncMock(side_effect=idle_side_effect or [0])
        mock_svc.purge = AsyncMock(return_value=0)
        return mock_svc

    @pytest.mark.asyncio
    async def test_cancelled_error_reraises(self):
        mock_svc = self._mock_session_service()
        with patch("app.memory.session_service.SessionService", return_value=mock_svc), \
             patch("app.main.asyncio.sleep", new_callable=AsyncMock, side_effect=asyncio.CancelledError()):
            with pytest.raises(asyncio.CancelledError):
                await main_module._session_auto_close_loop()

    @pytest.mark.asyncio
    async def test_scans_idle_sessions_and_daily_cleanup(self):
        mock_svc = self._mock_session_service()
        mono, _ = self._monotonic_clock(3600.0)  # 已过启动宽限期（issue #2915）
        with patch("app.memory.session_service.SessionService", return_value=mock_svc), \
             patch("app.main.asyncio.sleep", new_callable=AsyncMock, side_effect=[None, asyncio.CancelledError()]), \
             patch("app.main.time.monotonic", side_effect=mono):
            with pytest.raises(asyncio.CancelledError):
                await main_module._session_auto_close_loop()
        mock_svc.expire_idle.assert_awaited_once_with(idle_minutes=720)
        mock_svc.purge.assert_awaited_once_with(older_than_days=90)

    @pytest.mark.asyncio
    async def test_nonfatal_exception_continues_loop(self):
        mock_svc = self._mock_session_service(idle_side_effect=RuntimeError("scan error"))
        mono, _ = self._monotonic_clock(3600.0)  # 已过启动宽限期（issue #2915）
        with patch("app.memory.session_service.SessionService", return_value=mock_svc), \
             patch("app.main.asyncio.sleep", new_callable=AsyncMock, side_effect=[None, asyncio.CancelledError()]), \
             patch("app.main.time.monotonic", side_effect=mono):
            with pytest.raises(asyncio.CancelledError):
                await main_module._session_auto_close_loop()
        # 第一次 expire_idle 抛异常被吞（非致命），循环继续到第二次 sleep 后 CancelledError 重抛
        mock_svc.expire_idle.assert_awaited_once_with(idle_minutes=720)
        mock_svc.purge.assert_not_awaited()

    # ── issue #2915：启动宽限期，防部署/重启后首次扫描批量误杀 ──

    @staticmethod
    def _monotonic_clock(elapsed_seconds: float):
        """monotonic mock：第一次调用记录启动时刻 0，第二次返回 elapsed_seconds（已运行时长）"""
        clock = {"n": 0}

        def _monotonic():
            clock["n"] += 1
            return 0.0 if clock["n"] == 1 else elapsed_seconds

        return _monotonic, clock

    @pytest.mark.asyncio
    async def test_startup_grace_skips_scan_within_grace(self):
        """启动宽限期（SESSION_STARTUP_GRACE_S）内不执行关闭扫描（issue #2915）"""
        mock_svc = self._mock_session_service()
        mono, _ = self._monotonic_clock(100.0)  # 启动 100s（< 默认 600s 宽限）
        with patch("app.memory.session_service.SessionService", return_value=mock_svc), \
             patch("app.main.asyncio.sleep", new_callable=AsyncMock, side_effect=[None, asyncio.CancelledError()]), \
             patch("app.main.time.monotonic", side_effect=mono):
            with pytest.raises(asyncio.CancelledError):
                await main_module._session_auto_close_loop()
        mock_svc.expire_idle.assert_not_awaited()
        mock_svc.purge.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_scan_runs_after_startup_grace(self):
        """宽限期过后正常执行关闭扫描（既有行为保持）"""
        mock_svc = self._mock_session_service()
        mono, _ = self._monotonic_clock(3600.0)  # 启动 3600s（> 宽限）
        with patch("app.memory.session_service.SessionService", return_value=mock_svc), \
             patch("app.main.asyncio.sleep", new_callable=AsyncMock, side_effect=[None, asyncio.CancelledError()]), \
             patch("app.main.time.monotonic", side_effect=mono):
            with pytest.raises(asyncio.CancelledError):
                await main_module._session_auto_close_loop()
        mock_svc.expire_idle.assert_awaited_once()
        mock_svc.purge.assert_awaited_once()
