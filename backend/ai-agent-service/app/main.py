"""
AI 智能客服系统 - AI Agent 服务入口

架构决策说明：
================
关于 Agent 框架的选择：
- 原计划使用 Hermes Agent（Nous Research 推出的自进化 Agent 框架）
- 经调研，Hermes Agent 目前主要通过 GitHub 源码安装，非 PyPI 标准包
- 考虑到项目稳定性和开发效率，当前采用 LangChain Agent 作为替代方案
- LangChain 提供成熟的 Tool calling、Memory 管理和 Streaming 支持
- 与 MiniMax M3（OpenAI 兼容接口）集成
- 未来如需迁移到 Hermes Agent，可基于当前 Tool 抽象层进行替换
================
"""

from contextlib import asynccontextmanager
import asyncio
import time
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from loguru import logger

from app.config import settings
from app.log_config import setup_logging
from app.api.routes import router as api_router
from app.utils.auth import verify_service_token
from app.middleware.logging_middleware import RequestLoggingMiddleware
from app.utils.database import init_db, close_db
from app.utils.redis_client import init_redis, close_redis

# 会话空闲自动关闭配置
SESSION_AUTO_CLOSE_MINUTES = 720    # 空闲超时分钟数（12 小时；用户裁定 2026-10-30，issue #8182）
SESSION_CLEANUP_INTERVAL = 300      # 后台扫描间隔（秒）
SESSION_RETENTION_DAYS = 90         # 已关闭会话保留天数
SESSION_STARTUP_GRACE_S = 600       # 启动宽限期（秒）：进程启动后 N 秒内不执行关闭扫描（issue #2915）

# 只读流式探针的时长预算（M1-b，issue #9098）：与 nginx 的 `worker_shutdown_timeout 200s`
# 和 uvicorn 的 `--timeout-graceful-shutdown 200` **同一个预算**（SSE 最长流 180s + 余量）。
# ⚠️ 三处是同一条链：探针跑得比它们长 ⇒ 读数会被它们先切断（就测不出「谁切的」）。
# 判据（会红）：tests/unit_ci_workflows/test_zero_downtime_m1_cutover.py 静态钉住这两个数。
STREAM_PROBE_MAX_SECONDS = 200
STREAM_PROBE_DEFAULT_SECONDS = 30
#: 心跳间隔（秒）。测试把它 patch 成 0（否则每个用例都要真等 N 秒）。
STREAM_PROBE_INTERVAL_SECONDS = 1.0

# >>> stream-probe（判据：tests/unit_ci_workflows/test_zero_downtime_m1_cutover.py 取这一段做静态判据）
def _probe_limit(seconds: int) -> int:
    """`seconds` 夹到 `[1, STREAM_PROBE_MAX_SECONDS]`（0 / 负数 ⇒ 1；超上限 ⇒ 上限）。"""
    return max(1, min(int(seconds), STREAM_PROBE_MAX_SECONDS))


async def _probe_events(limit: int, requested: int, is_disconnected):
    """只读心跳事件流：**只 yield**，不碰 DB / 不调 LLM / 不落库。

    · 被夹取时**先**发一条 `event: notice` 自报（不静默）；
    · 客户端断开（`is_disconnected()` 为真）⇒ 立刻结束，不把剩下的时长跑完。
    """
    if limit != requested:
        yield (
            "event: notice\n"
            f"data: seconds clamped to {limit} "
            f"(requested {requested}, allowed 1..{STREAM_PROBE_MAX_SECONDS})\n\n"
        )
    for i in range(limit):
        if await is_disconnected():
            break
        yield f"event: ping\ndata: {i}\n\n"
        await asyncio.sleep(STREAM_PROBE_INTERVAL_SECONDS)
# <<< stream-probe


async def _session_auto_close_loop():
    """后台循环：定期扫描并关闭空闲会话 + 每日清理过期已关闭会话（经 SessionService）

    启动宽限期（issue #2915）：进程刚启动（部署/重启）时不立即扫描关闭——
    避免部署过渡期把积压/时间戳未修正的会话一次性批量误杀（线上 89 会话
    在 #2904 部署后首次扫描被一批关闭的教训）。
    """
    from datetime import datetime, timezone
    from app.memory.session_service import SessionService

    session_service = SessionService()
    last_cleanup_date = None
    started_at = time.monotonic()

    while True:
        try:
            await asyncio.sleep(SESSION_CLEANUP_INTERVAL)

            if time.monotonic() - started_at < SESSION_STARTUP_GRACE_S:
                continue

            # 1. 关闭空闲会话（active → closed/expired 语义由状态机约束）
            count = await session_service.expire_idle(
                idle_minutes=SESSION_AUTO_CLOSE_MINUTES
            )
            if count > 0:
                logger.info(
                    f"[auto-close] Background task closed {count} idle sessions "
                    f"(idle > {SESSION_AUTO_CLOSE_MINUTES}min)"
                )

            # 2. 每天清理一次过期已关闭会话
            today = datetime.now(timezone.utc).date()
            if last_cleanup_date != today:
                deleted = await session_service.purge(
                    older_than_days=SESSION_RETENTION_DAYS
                )
                if deleted > 0:
                    logger.info(
                        f"[auto-cleanup] Removed {deleted} expired closed sessions "
                        f"(older than {SESSION_RETENTION_DAYS}d)"
                    )
                last_cleanup_date = today

        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning(f"[auto-close] Background scan error (non-fatal): {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """应用生命周期管理"""
    # 启动时执行
    logger.info(f"Starting {settings.APP_NAME} v{settings.APP_VERSION}")
    logger.info(f"Environment: {'development' if settings.DEBUG else 'production'}")

    # 初始化数据库连接
    try:
        await init_db()
        logger.info("Database connection initialized")
    except Exception as e:
        logger.error(f"Failed to initialize database: {e}")
        if not settings.DEBUG:
            raise

    # 初始化 Redis 连接
    try:
        await init_redis()
        logger.info("Redis connection initialized")
    except Exception as e:
        logger.error(f"Failed to initialize Redis: {e}")
        if not settings.DEBUG:
            raise

    # Agent 采用懒加载策略，首次请求时初始化
    logger.info("AI Agent Service started successfully")

    # 启动后台会话自动关闭任务
    cleanup_task = asyncio.create_task(_session_auto_close_loop())

    yield

    # 停止后台任务
    cleanup_task.cancel()
    try:
        await cleanup_task
    except asyncio.CancelledError:
        pass

    # 关闭时执行
    logger.info("Shutting down AI Agent Service")

    # 关闭 Redis 连接
    try:
        await close_redis()
        logger.info("Redis connection closed")
    except Exception as e:
        logger.error(f"Error closing Redis connection: {e}")

    # 关闭数据库连接
    try:
        await close_db()
        logger.info("Database connection closed")
    except Exception as e:
        logger.error(f"Error closing database connection: {e}")


def create_app() -> FastAPI:
    """创建 FastAPI 应用实例"""

    # 初始化日志系统
    setup_logging(debug=settings.DEBUG)

    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description="AI 智能客服系统 - AI Agent 服务",
        lifespan=lifespan,
    )

    # CORS 中间件
    cors_origins = [o.strip() for o in settings.CORS_ALLOWED_ORIGINS.split(",") if o.strip()]
    if settings.DEBUG:
        dev_origins = [
            "http://localhost:3000",
            "http://localhost:3001",
            "http://127.0.0.1:3000",
            "http://127.0.0.1:3001",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
        for origin in dev_origins:
            if origin not in cors_origins:
                cors_origins.append(origin)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "HEAD"],
        # ⚠️ 逐项白名单，与 admin-api `SecurityConfig.setAllowedHeaders` 同口径（issue #6479）：
        # 两个 H5 端（bmini `utils/request.ts`、mini-app `utils/request.ts`）**每个**请求都带
        # `X-Client-Type`，缺它 ⇒ 跨域形态下 `/api/chat/**` 与 `/api/chat/quick-actions` 等
        # 全部请求被预检拦掉（本地联调实测 `net::ERR_FAILED`）。
        # 判据 = tests/unit_ci_workflows/test_cors_custom_headers_contract.py（漏一个当场具名红）。
        allow_headers=[
            "Authorization", "Content-Type", "X-Request-ID", "X-Tenant-ID", "Accept", "Origin",
            "X-Client-Type", "X-Client-Request-Id", "X-Worker-Session-Id",
        ],
    )
    logger.info(f"CORS allowed origins: {cors_origins}")

    # 请求追踪中间件（在 CORS 之后添加，先于 CORS 执行）
    app.add_middleware(RequestLoggingMiddleware)

    # 注册路由
    app.include_router(api_router, prefix=settings.API_PREFIX)

    # 生图失败（503）：响应体 `{"code", "detail"}` 并存（issue #7552）。
    # 为什么不直接 raise HTTPException：默认处理器只透传 detail，会把机器可读失败码丢掉，
    # admin-api 就只能从中文 detail 里拆字符串猜成因（「模型不支持」被劝「稍后重试」）。
    from app.api.internal import ImageGenerationFailure

    @app.exception_handler(ImageGenerationFailure)
    async def _image_generation_failure(request, exc: ImageGenerationFailure):
        from fastapi.responses import JSONResponse
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "detail": exc.detail},
        )

    # issue #9447（临时诊断，定位完回退）：未处理异常原先一律回裸 `Internal Server Error`，
    # 线上根本看不出成因（2026-12-01 建会话 500 连查两轮只能靠猜：DB 权限？RLS？约束？）。
    # 这里把**异常类名 + 首 300 字**带回响应体 —— 一次调用就能定性，而不是再猜一轮。
    # 放在 main.py 而不是各端点：一个出口、覆盖全部路由，且不动已冻结的大文件（loc 棘轮）。
    @app.exception_handler(Exception)
    async def _unhandled_exception(request, exc: Exception):
        from fastapi.responses import JSONResponse
        return JSONResponse(
            status_code=500,
            content={"detail": f"{type(exc).__name__}: {str(exc)[:300]}"},
        )

    # 健康检查（**存活 + 依赖读数**，issue #9465）
    #
    # ⚠️ 本端点**恒 200**（存活语义）：容器活着就该被保留，依赖挂了不等于进程该被重启。
    #    2026-12-01 的教训不在状态码，而在**信息**：`DATABASE_URL` 主机名解析不了（gaierror）、
    #    业务全挂，而旧版 `/health` 只回 status=healthy ⇒ 部署绿、容器绿、只有顾客发现 AI 不说话。
    #    故这里把每个依赖的读数（up/down + **原因原文**）一并回出：`status` 为 degraded 即可报警。
    #    判「能不能接流量」用 `/ready`（它才返回 503）；两者口径刻意分开（同 `/internal/llm-health`）。
    @app.get("/health")
    async def health_check():
        from app.utils.health import check_readiness_report
        report = await check_readiness_report()
        return {
            "status": "healthy" if report.ok else "degraded",
            "service": settings.APP_NAME,
            "version": settings.APP_VERSION,
            "checks": report.as_dict(),
        }

    # Readiness：探活 Redis + DB（供 compose healthcheck / 编排使用，fail-closed）
    @app.get("/ready")
    async def ready_check():
        from fastapi.responses import JSONResponse
        from app.utils.health import check_readiness_report
        report = await check_readiness_report()
        if not report.ok:
            # 503 必须带上**哪一项**挂了与**为什么**（改前只有一句 not_ready ⇒ 翻日志才知道是 gaierror）
            return JSONResponse(
                status_code=503,
                content={"status": "not_ready", "service": settings.APP_NAME,
                         "checks": report.as_dict()},
            )
        # 200 的响应体**保持原样**（`{status, service}`）：探针只需要活着/没活着，
        # 读数放在 503 上（「为什么没准备好」才需要细节），免得监控/告警规则跟着变。
        return {"status": "ready", "service": settings.APP_NAME}

    # LLM 主凭据探针（issue #8084）：**服务活着 ≠ AI 可用**。
    #
    # 改前：主凭据被供应商拒绝（401 `AuthenticationError`）时全部 AI 面（生意管家 / 米宝 / 意图分类 /
    # 会话标题 / 视觉）只看得到一句通用兜底话术，而 `/ready` 只探 DB+Redis ⇒ 200 全绿、
    # 容器 healthy、`docker ps` 一路绿 ⇒ 靠人肉发现（2026-10-29 15:29 线上事故）。
    #
    # ⚠️ 刻意**不**并进 `/ready`（口径选择，理由同步写进 PR body）：
    #   `/ready` 是 compose healthcheck 的**唯一**判据，把供应商侧状态塞进去 ⇒ 容器 unhealthy
    #   ⇒ 重启 churn（本仓已被这类形态咬过）。本端点独立存在：探针可以红，容器不必重启。
    #   只裁**确定性**类（401 / 402；见 app/utils/llm_health.py 的边界）—— 超时 / 5xx / 429
    #   不会让 `ok` 变 false，所以供应商抖动不会把探针打成 flapping。
    #
    # 响应 = `{ok, last_error_class, last_ok_at, cached_at}`；
    # `ok=false` ⇒ 503（消费方按状态码就能判，不必解析业务字段）。
    # 与 `/ready` 同信任边界（不鉴权）：响应里**没有**密钥材料，只有状态码/类名与时间戳；
    # 真实调用受 60s 缓存限制 ⇒ 成本上限 = 1 次 / 分钟 / 进程。
    @app.get("/internal/llm-health")
    async def llm_health_check():
        from fastapi.responses import JSONResponse
        from app.utils.llm_health import llm_health_snapshot

        snapshot = await llm_health_snapshot()
        return JSONResponse(
            status_code=200 if snapshot["ok"] else 503,
            content=snapshot,
        )

    # ── 只读流式探针（M1-b / issue #9098）──────────────────────────────────────
    # 用途：给「发布期切 upstream / 重建容器时，**正在生成的 SSE 流会不会被切断**」一个
    # **可重复、零写**的读数面。M1-b 原来只有静态配置判据（`--timeout-graceful-shutdown`），
    # 因为真正会写库的 `/api/chat/send` 不能拿来当探针（要鉴权 + 落库）。
    #
    # 为什么只读安全（三条硬约束，判据逐条钉住）：
    #   ① 只 yield `event: ping`（每秒一条）：**不碰 DB / 不调 LLM / 不建会话 / 不落历史**；
    #   ② 鉴权沿用内部服务 token（`X-Service-Token`，`Depends(verify_service_token)`）：
    #      缺 / 错 ⇒ **401**，不许匿名可达（与 `/internal/tools/execute` 同一份实现）；
    #   ③ 时长夹在 [1, 200]（= 上面那条三处同源的预算）；**被夹时先发一条 `event: notice` 说明**，
    #      不静默（否则调用方会以为自己的入参生效了）。
    # 判据（会红）：backend/ai-agent-service/tests/test_stream_probe.py（行为：401 / 夹取 / 事件流）
    #   + tests/unit_ci_workflows/test_zero_downtime_m1_cutover.py（静态：handler 内不许出现写库/LLM 符号，
    #   且必须挂 `Depends(verify_service_token)`、不许绕开夹取）。
    @app.get("/internal/stream-probe")
    async def internal_stream_probe(
        request: Request,
        seconds: int = STREAM_PROBE_DEFAULT_SECONDS,
        authorized: bool = Depends(verify_service_token),
    ):
        from fastapi.responses import StreamingResponse

        return StreamingResponse(
            _probe_events(_probe_limit(seconds), seconds, request.is_disconnected),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # 构建身份探针（issue #8203；审计 P1-01：改前 `ai-api.migaozn.com/api/version|/version|/build-info`
    # **全 404** ⇒ ai-agent 线上「跑的是哪个 commit」不可判定、发布漂移不可发现）。
    #
    # 与 admin-api `GET /api/version` **同口径**（三个字段：app / sha / builtAt），
    # 值全部来自**构建期注入**（`Settings.MIGAO_BUILD_SHA` / `MIGAO_BUILT_AT` ← Dockerfile 的
    # `ARG`+`ENV` ← `deploy.sh` 的 `--build-arg`）。
    #
    # 三态语义（消费方必须照此判，「取不到」不得当「一致」）：
    #   · sha 非空且与期望一致 ⇒ 线上就是这次构建；
    #   · sha 非空但不一致     ⇒ 判红（这正是本端点存在的理由）；
    #   · sha 为空             ⇒ **探不到**（老镜像 / 非部署形态启动），不得判绿也不得判红。
    #
    # ⚠️ 挂在**两个路径**上有意：`/version`（本服务原有 `/health` `/ready` 的邻居，直连容器/回环用）
    #   与 `/api/version`（与 admin-api **同名**，运维/探针只有一条命名口径）。
    @app.get("/version")
    @app.get("/api/version")
    async def version_probe():
        return {
            "app": settings.APP_NAME,
            "sha": (settings.MIGAO_BUILD_SHA or "").strip(),
            "builtAt": (settings.MIGAO_BUILT_AT or "").strip(),
        }

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=settings.DEBUG,
        log_level="info",
    )
