"""Readiness 探活 — Redis + DB 可用性检查（供 compose healthcheck / 编排使用，fail-closed）

改前（issue #9465 现场）：本模块只返回一个 bool，**失败原因被吞掉** ——
2026-12-01 ai-agent 容器 `/health` 200、`/api/version` 200，而 `DATABASE_URL` 的主机名根本解析不了
（`gaierror: [Errno -2] Name or service not known`）⇒ 业务全挂，读数全绿，只能靠顾客报「AI 不说话」发现。

改后：每个依赖各给一条**读数**（up/down + 原因原文），DB 与 Redis **互相独立**探测
（改前 DB 一挂就直接 return，Redis 的读数根本取不到）。原因串会原样出现在 `/health` 与 `/ready` 里 ——
「不可用」和「为什么不可用」必须在同一个响应里，否则下一个人还得从头猜一遍。
"""
import asyncio
from dataclasses import dataclass

import redis.asyncio as redis
from loguru import logger
from sqlalchemy import text

from app.utils.database import AsyncSessionLocal
from app.utils.redis_client import redis_pool

#: 单个依赖的探测上界：健康检查不能被慢依赖拖死（DB 挂住时 `/health` 仍要秒回）
PROBE_TIMEOUT_SECONDS = 3.0


@dataclass(frozen=True)
class DependencyReading:
    """一个依赖的读数：`up` + 失败时的**原因原文**（不猜语义，原样带出）。"""

    name: str
    up: bool
    detail: str = ""

    def as_dict(self) -> dict:
        return {"up": self.up, "detail": self.detail}


@dataclass(frozen=True)
class ReadinessReport:
    db: DependencyReading
    redis: DependencyReading

    @property
    def ok(self) -> bool:
        return self.db.up and self.redis.up

    def as_dict(self) -> dict:
        return {"db": self.db.as_dict(), "redis": self.redis.as_dict()}


def _reason(exc: BaseException) -> str:
    """异常 → 一行可行动的原因：`gaierror: Name or service not known`（类名 + 原文，截断）。"""
    return f"{type(exc).__name__}: {str(exc)[:200]}"


async def _probe_db() -> DependencyReading:
    try:
        async with AsyncSessionLocal() as session:
            await asyncio.wait_for(session.execute(text("SELECT 1")), timeout=PROBE_TIMEOUT_SECONDS)
        return DependencyReading("db", True)
    except Exception as e:  # noqa: BLE001 —— 探活永远不抛，抛了健康检查自己就挂了
        logger.warning(f"[ready] db probe failed: {_reason(e)}")
        return DependencyReading("db", False, _reason(e))


async def _probe_redis() -> DependencyReading:
    if redis_pool is None:
        return DependencyReading("redis", False, "redis pool not initialized")
    try:
        client = redis.Redis(connection_pool=redis_pool)
        try:
            await asyncio.wait_for(client.ping(), timeout=PROBE_TIMEOUT_SECONDS)
        finally:
            await client.close()
        return DependencyReading("redis", True)
    except Exception as e:  # noqa: BLE001
        logger.warning(f"[ready] redis probe failed: {_reason(e)}")
        return DependencyReading("redis", False, _reason(e))


async def check_readiness_report() -> ReadinessReport:
    """并行探测 DB 与 Redis，各自给读数（互不短路）。不抛异常。"""
    db, rds = await asyncio.gather(_probe_db(), _probe_redis())
    return ReadinessReport(db=db, redis=rds)


async def check_readiness() -> bool:
    """探活 DB 与 Redis。全部可用返回 True，否则 False（不抛异常）。

    ⚠️ 保留 bool 形态是为了不破坏既有调用方；需要**原因**的调用方用 `check_readiness_report()`。
    """
    return (await check_readiness_report()).ok
