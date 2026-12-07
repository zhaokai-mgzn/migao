# case_ids: KF-019, KF-060
"""app/api/kf_reply.py 单元测试 — 微信客服 AI 回复生成（issue #9302）。

口径（用户裁定 2026-11-28：C 端「不提供 agent 形态，只提供技术能力」）：

- **只发一条最终正文**：中间过程话术（「正在查询…」「稍等」）必须被丢弃 —— 微信客服 48h 内最多 5 条、
  单条 ≤2048 字节，中间气泡既烧预算又更差；
- **单轮工具调用 ≤3**：超出 ⇒ 判不可用（admin-api 转人工）；
- **总超时 ≤8s**：超时 ⇒ 判不可用；
- **fail-closed**：内核报错 / 空正文 ⇒ `success=false`（`KF_REPLY_UNAVAILABLE`），
  admin-api 据此转人工，绝不把半句话或兜底道歉发给客户。
"""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest

from app.agents.customer_service_agent import AgentResponse
from app.graph.skills.base_skill import build_tool_context
from app.api.kf_reply import (
    ERR_REPLY_UNAVAILABLE,
    KfReplyRequest,
    _schedule_memory_extraction,
    generate_reply,
)
from app.config import settings


def _text(content: str) -> AgentResponse:
    return AgentResponse(type="text", content=content)


def _tool_call(tool: str) -> AgentResponse:
    return AgentResponse(type="tool_call", content="", tool_calls=[{"tool": tool, "tool_input": {}}])


class _FakeAgent:
    """假内核：按给定事件序列流式产出（零 LLM、零 DB）。"""

    def __init__(self, events, delay: float = 0.0):
        self._events = events
        self._delay = delay
        self.last_history = None
        self.last_context = None

    async def astream_chat(self, message, context, chat_history=None):
        self.last_history = chat_history
        self.last_context = context
        for event in self._events:
            if self._delay:
                await asyncio.sleep(self._delay)
            yield event


def _patch_agent(events, delay: float = 0.0):
    return patch("app.api.kf_reply.get_agent", return_value=_FakeAgent(events, delay))


# ============ 产文 ============


class TestGenerateReply:
    @pytest.mark.asyncio
    async def test_returns_only_final_answer(self):
        """中间过程（正在查询…）丢弃，只留最后一条正文。"""
        events = [_text("正在查询库存，请稍等"), _tool_call("customer_product_query"),
                  _text("这款雪尼尔 68 元一米")]
        with _patch_agent(events):
            generated = await generate_reply(1, "s-1", "这款多少钱", "wm-1")

        assert (generated.text if generated else "") == "这款雪尼尔 68 元一米"
        assert "正在查询" not in (generated.text if generated else "")
        assert (generated.tool_calls if generated else -1) == 1

    @pytest.mark.asyncio
    async def test_context_disables_customer_ordering(self):
        """issue #9682：微信客服通道默认关闸 ⇒ 内核上下文 ai_ordering_enabled=False。"""
        agent = _FakeAgent([_text("好的")])
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            await generate_reply(1, "s-1", "我想下单", "wm-1")
        assert agent.last_context is not None
        assert agent.last_context.ai_ordering_enabled is False

    @pytest.mark.asyncio
    async def test_context_enables_customer_ordering_when_tenant_opened(self):
        """issue #9682：企业开闸（tenant_ai_configs.ai_ordering_enabled=true）⇒ 上下文放行建单。"""
        agent = _FakeAgent([_text("好的")])
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            await generate_reply(1, "s-1", "我想下单", "wm-1", ai_ordering_enabled=True)
        assert agent.last_context is not None
        assert agent.last_context.ai_ordering_enabled is True

    @pytest.mark.asyncio
    async def test_context_carries_ordering_max_amount(self):
        """issue #9734：单笔金额上限随请求透传到内核上下文。"""
        agent = _FakeAgent([_text("好的")])
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            await generate_reply(1, "s-1", "我想下单", "wm-1",
                                 ai_ordering_enabled=True, ai_ordering_max_amount=5000)
        assert agent.last_context is not None
        assert agent.last_context.ai_ordering_max_amount == 5000

    @pytest.mark.asyncio
    async def test_three_tool_calls_allowed(self):
        events = [_tool_call("a"), _tool_call("b"), _tool_call("c"), _text("这款雪尼尔 68 元一米")]
        with _patch_agent(events):
            generated = await generate_reply(1, "s-1", "这款多少钱")

        assert (generated.tool_calls if generated else -1) == 3
        assert (generated.text if generated else "") != ""

    @pytest.mark.asyncio
    async def test_too_many_tool_calls_is_unavailable(self):
        """第 4 次工具调用 ⇒ 判不可用（admin-api 转人工），不产半成品。"""
        events = [_tool_call("a"), _tool_call("b"), _tool_call("c"), _tool_call("d"),
                  _text("这款雪尼尔 68 元一米")]
        with _patch_agent(events):
            assert await generate_reply(1, "s-1", "这款多少钱") is None

    @pytest.mark.asyncio
    async def test_kernel_error_is_unavailable(self):
        events = [AgentResponse(type="error", content="刚才这轮没成功，请您再说一次")]
        with _patch_agent(events):
            assert await generate_reply(1, "s-1", "这款多少钱") is None

    @pytest.mark.asyncio
    async def test_blank_answer_is_unavailable(self):
        with _patch_agent([_text("   ")]):
            assert await generate_reply(1, "s-1", "这款多少钱") is None

    @pytest.mark.asyncio
    async def test_timeout_is_unavailable(self):
        with patch("app.api.kf_reply.REPLY_TIMEOUT_SECONDS", 0.01):
            with _patch_agent([_text("这款雪尼尔 68 元一米")], delay=0.05):
                assert await generate_reply(1, "s-1", "这款多少钱") is None

    @pytest.mark.asyncio
    async def test_history_is_passed_and_current_turn_is_not_duplicated(self):
        agent = _FakeAgent([_text("好的")])
        history = [
            {"role": "user", "content": "刚才那单到哪了"},
            {"role": "assistant", "content": "已经发货了"},
            {"role": "user", "content": "这款多少钱"},
        ]
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            await generate_reply(1, "s-1", "这款多少钱", "wm-1", history)

        assert agent.last_history == [
            {"role": "user", "content": "刚才那单到哪了"},
            {"role": "assistant", "content": "已经发货了"},
        ]

    @pytest.mark.asyncio
    async def test_external_userid_is_the_kernel_identity(self):
        agent = _FakeAgent([_text("好的")])
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            await generate_reply(1, "s-1", "这款多少钱", "wm-1")

        assert agent.last_context.user_id == "wm-1"

    @pytest.mark.asyncio
    async def test_empty_input_skips_kernel(self):
        with patch("app.api.kf_reply.get_agent") as factory:
            assert await generate_reply(1, "s-1", "   ") is None
        factory.assert_not_called()

    @pytest.mark.asyncio
    async def test_kernel_exception_is_unavailable(self):
        broken = AsyncMock(side_effect=RuntimeError("graph boom"))
        agent = type("A", (), {"astream_chat": lambda self, m, c, h=None: broken()})()
        with patch("app.api.kf_reply.get_agent", return_value=agent):
            assert await generate_reply(1, "s-1", "这款多少钱") is None


# ============ 端点 ============


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    with patch("app.utils.database.init_db", new_callable=AsyncMock), \
         patch("app.utils.database.close_db", new_callable=AsyncMock), \
         patch("app.utils.redis_client.init_redis", new_callable=AsyncMock), \
         patch("app.utils.redis_client.close_redis", new_callable=AsyncMock):
        from app.main import create_app

        app = create_app()
        with TestClient(app) as c:
            yield c


def _post(client, payload=None, token="__default__"):
    return client.post(
        "/api/internal/kf/reply",
        headers={
            "X-Service-Token": settings.SERVICE_TOKEN if token == "__default__" else token
        },
        json=payload or {"tenant_id": 1, "session_id": "s-1", "text": "这款多少钱"},
    )


class TestReplyEndpoint:
    def test_ok_returns_one_text(self, client):
        from app.api.kf_reply import Generated

        with patch("app.api.kf_reply.generate_reply",
                   new=AsyncMock(return_value=Generated(text="这款雪尼尔 68 元一米", tool_calls=2))):
            resp = _post(client)

        assert resp.status_code == 200
        body = resp.json()
        assert body["success"] is True
        assert body["data"]["text"] == "这款雪尼尔 68 元一米"
        assert body["data"]["tool_calls"] == 2

    def test_unavailable_is_reported_not_500(self, client):
        with patch("app.api.kf_reply.generate_reply", new=AsyncMock(return_value=None)):
            resp = _post(client)

        assert resp.status_code == 200
        body = resp.json()
        assert body["success"] is False
        assert body["error"]["code"] == ERR_REPLY_UNAVAILABLE

    def test_requires_service_token(self, client):
        assert _post(client, token="wrong-token").status_code in (401, 403)


class TestMemoryExtractionScheduling:
    """KF 回复成功后写入 C 端长期记忆（issue #9675）。"""

    @pytest.mark.asyncio
    async def test_success_schedules_extract_and_save(self):
        req = KfReplyRequest(
            tenant_id=1, session_id="s-1", external_userid="wm-1",
            text="我喜欢奶油风窗帘，以后都按这个风格推荐",
        )
        with patch(
            "app.memory.extractor.extract_and_save",
            new_callable=AsyncMock,
            return_value=1,
        ) as mock_save:
            task = _schedule_memory_extraction(req, "好的，已记下您的偏好。")
            result = await task

        assert result == 1
        mock_save.assert_awaited_once_with(
            tenant_id=1,
            user_id="wm-1",
            user_message="我喜欢奶油风窗帘，以后都按这个风格推荐",
            assistant_reply="好的，已记下您的偏好。",
            session_id="s-1",
            agent_type="xiaobu",
        )

    def test_missing_external_userid_skips(self):
        req = KfReplyRequest(tenant_id=1, session_id="s-1", text="我喜欢奶油风")
        with patch("app.memory.extractor.extract_and_save") as mock_save:
            assert _schedule_memory_extraction(req, "好的") is None
        mock_save.assert_not_called()

    def test_missing_tenant_or_session_skips(self):
        for req in (
            KfReplyRequest(session_id="s-1", external_userid="wm-1", text="x"),
            KfReplyRequest(tenant_id=1, external_userid="wm-1", text="x"),
        ):
            with patch("app.memory.extractor.extract_and_save") as mock_save:
                assert _schedule_memory_extraction(req, "好的") is None
            mock_save.assert_not_called()

    @pytest.mark.asyncio
    async def test_endpoint_schedules_after_success(self):
        from app.api.kf_reply import Generated, kf_reply_endpoint

        req = KfReplyRequest(
            tenant_id=1, session_id="s-1", external_userid="wm-1", text="x",
        )
        with patch(
            "app.api.kf_reply.generate_reply",
            new=AsyncMock(return_value=Generated(text="好的", tool_calls=0)),
        ), patch("app.api.kf_reply._schedule_memory_extraction") as mock_sched:
            resp = await kf_reply_endpoint(req, authorized=True)

        assert resp["success"] is True
        mock_sched.assert_called_once_with(req, "好的")

    @pytest.mark.asyncio
    async def test_endpoint_does_not_schedule_on_failure(self):
        from app.api.kf_reply import kf_reply_endpoint

        req = KfReplyRequest(
            tenant_id=1, session_id="s-1", external_userid="wm-1", text="x",
        )
        with patch(
            "app.api.kf_reply.generate_reply", new=AsyncMock(return_value=None)
        ), patch("app.api.kf_reply._schedule_memory_extraction") as mock_sched:
            resp = await kf_reply_endpoint(req, authorized=True)

        assert resp["success"] is False
        mock_sched.assert_not_called()


class TestKfReplyRequestContract:
    """跨端契约：Java `KfReplyClient` 发的 `history` / `external_userid` 必须被 Pydantic 收下。"""

    def test_accepts_history_and_external_userid(self):
        from app.api.kf_reply import KfReplyRequest

        req = KfReplyRequest(
            tenant_id=1,
            session_id="s-1",
            text="这款多少钱",
            external_userid="wm-1",
            history=[
                {"role": "user", "content": "刚才那单到哪了"},
                {"role": "assistant", "content": "已经发货了"},
            ],
        )
        assert req.external_userid == "wm-1"
        assert [t.role for t in req.history] == ["user", "assistant"]


def test_tool_context_propagates_ordering_gate():
    """issue #9682：AgentState → ToolContext 必须带上开闸位（否则工具层永远默认 True）。"""
    ctx = build_tool_context({
        "tenant_id": 1,
        "user_id": 1,
        "session_id": "s",
        "role": "customer",
        "identity_type": "wechat_kf",
        "ai_ordering_enabled": False,
        "ai_ordering_max_amount": 5000,
        "permissions": [],
    })
    assert ctx.ai_ordering_enabled is False
    assert ctx.ai_ordering_max_amount == 5000
