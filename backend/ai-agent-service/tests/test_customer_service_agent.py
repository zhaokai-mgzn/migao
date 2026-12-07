"""
Tests for app/agents/customer_service_agent.py
Covers: AgentResponse, AgentContext, BaseAgent, get_agent, reset_agent,
         _extract_msg_content, backward compat aliases, and the async
         methods (_build_initial_state / achat / astream_chat).
"""
# case_ids: AG-001, AG-002, AG-003, AG-004, AG-005, AG-006, PR-007

import re

import pytest
from unittest.mock import AsyncMock, MagicMock, patch

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app.agents.customer_service_agent import (
    AgentResponse,
    AgentContext,
    _drop_duplicate_current_turn,
    _extract_msg_content,
    get_agent,
    reset_agent,
    CustomerServiceAgent,
    WorkAssistantAgent,
    BaseAgent,
)
from app.tools import ToolContext


class TestDropDuplicateCurrentTurn:
    """历史里已含本轮用户消息时，图入口不得再追加一次（issue #9510）。"""

    def test_drops_trailing_human_message_with_same_text(self):
        messages = [
            HumanMessage(content="上一句"),
            AIMessage(content="上一答"),
            HumanMessage(content="本轮"),
        ]
        got = _drop_duplicate_current_turn(messages, "本轮")
        assert [m.content for m in got] == ["上一句", "上一答"]

    def test_keeps_history_when_text_differs(self):
        messages = [HumanMessage(content="本轮")]
        assert _drop_duplicate_current_turn(messages, "别的话") == messages

    def test_keeps_last_assistant_turn(self):
        messages = [AIMessage(content="答")]
        assert _drop_duplicate_current_turn(messages, "答") == messages

    def test_compares_multimodal_text_segments(self):
        messages = [HumanMessage(content=[{"type": "text", "text": "本轮"}])]
        assert _drop_duplicate_current_turn(messages, "本轮") == []


class TestAgentResponse:
    def test_default_values(self):
        resp = AgentResponse(content="hello")
        assert resp.content == "hello"
        assert resp.type == "text"
        assert resp.tool_calls is None
        assert resp.metadata is None

    def test_tool_call_response(self):
        resp = AgentResponse(content="", type="tool_call",
            tool_calls=[{"tool": "search", "tool_input": {"q": "test"}}])
        assert resp.type == "tool_call"
        assert len(resp.tool_calls) == 1
        assert resp.tool_calls[0]["tool"] == "search"

    def test_error_response_with_metadata(self):
        resp = AgentResponse(content="error", type="error",
            metadata={"error": "ConnectionError"})
        assert resp.type == "error"
        assert resp.metadata["error"] == "ConnectionError"


class TestAgentContext:
    def test_default_values(self):
        ctx = AgentContext(user_id="u1", tenant_id=100, session_id="s1")
        assert ctx.role == "customer"
        assert ctx.identity_type == "wechat_mini"
        assert ctx.user_name is None

    def test_custom_values(self):
        ctx = AgentContext(user_id="u2", tenant_id=200, session_id="s2",
            role="admin", identity_type="web", user_name="TestUser")
        assert ctx.role == "admin"
        assert ctx.identity_type == "web"
        assert ctx.user_name == "TestUser"

    def test_to_dict(self):
        ctx = AgentContext(user_id="u1", tenant_id=100, session_id="s1", user_name="Alice")
        d = ctx.to_dict()
        assert d["user_id"] == "u1"
        assert d["tenant_id"] == 100
        assert d["role"] == "customer"
        assert d["user_name"] == "Alice"
        assert "identity_type" in d

    def test_to_tool_context(self):
        ctx = AgentContext(user_id="u1", tenant_id=100, session_id="s1", role="customer")
        tc = ctx.to_tool_context()
        assert isinstance(tc, ToolContext)
        assert tc.tenant_id == 100
        assert tc.user_id == "u1"


class TestExtractMsgContent:
    def test_plain_text(self):
        msg = MagicMock()
        msg.content = "hello world"
        assert _extract_msg_content(msg) == "hello world"

    def test_strips_think_tags(self):
        msg = MagicMock()
        msg.content = "<think>reasoning</think>actual response"
        assert _extract_msg_content(msg) == "actual response"

    def test_multiline_think_tag(self):
        msg = MagicMock()
        msg.content = "<think>\nline1\nline2\n</think>visible"
        assert _extract_msg_content(msg) == "visible"

    def test_no_think_tag(self):
        msg = MagicMock()
        msg.content = "normal response"
        assert _extract_msg_content(msg) == "normal response"

    def test_multimodal_content_list(self):
        msg = MagicMock()
        msg.content = [
            {"type": "text", "text": "part1"},
            {"type": "image_url", "image_url": {"url": "http://x.com/1.jpg"}},
            {"type": "text", "text": "part2"},
        ]
        assert _extract_msg_content(msg) == "part1part2"

    def test_empty_think_only(self):
        msg = MagicMock()
        msg.content = "<think>reasoning</think>"
        assert _extract_msg_content(msg) == ""


class TestConvertHistory:
    @pytest.fixture
    def agent(self):
        reset_agent()
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            cfg = MagicMock()
            cfg.get_direct_reply = MagicMock(return_value=None)
            cfg.greeting = "test"
            mock_cfg.return_value = cfg
            return BaseAgent(agent_type="xiaobu")

    def test_empty_history(self, agent):
        assert agent._convert_history(None) == []

    def test_empty_list(self, agent):
        assert agent._convert_history([]) == []

    def test_user_message(self, agent):
        from langchain_core.messages import HumanMessage
        result = agent._convert_history([{"role": "user", "content": "hello"}])
        assert len(result) == 1
        assert isinstance(result[0], HumanMessage)
        assert result[0].content == "hello"

    def test_assistant_message(self, agent):
        from langchain_core.messages import AIMessage
        result = agent._convert_history([{"role": "assistant", "content": "hi"}])
        assert len(result) == 1
        assert isinstance(result[0], AIMessage)

    def test_mixed_history(self, agent):
        result = agent._convert_history([
            {"role": "user", "content": "q1"},
            {"role": "assistant", "content": "a1"},
            {"role": "user", "content": "q2"},
        ])
        assert len(result) == 3

    def test_multimodal_message(self, agent):
        result = agent._convert_history([{
            "role": "user", "content": "img", "content_type": "mixed",
            "images": ["http://x.com/1.jpg"]}])
        assert len(result) == 1
        assert isinstance(result[0].content, list)

    def test_unknown_role_skipped(self, agent):
        assert agent._convert_history([{"role": "system", "content": "x"}]) == []


class TestGetGreeting:
    @pytest.fixture
    def agent(self):
        reset_agent()
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            cfg = MagicMock()
            cfg.get_direct_reply = MagicMock(return_value="Hello from config")
            cfg.greeting = "default greeting"
            mock_cfg.return_value = cfg
            return BaseAgent(agent_type="xiaobu")

    @pytest.mark.asyncio
    async def test_returns_direct_reply_greeting(self, agent):
        ctx = AgentContext(user_id="u1", tenant_id=1, session_id="s1")
        assert await agent.get_greeting(ctx) == "Hello from config"

    @pytest.mark.asyncio
    async def test_falls_back_to_agent_config_greeting(self, agent):
        agent._agent_config.get_direct_reply.return_value = None
        ctx = AgentContext(user_id="u1", tenant_id=1, session_id="s1")
        assert await agent.get_greeting(ctx) == "default greeting"


class TestGetAgent:
    def setup_method(self):
        reset_agent()

    def teardown_method(self):
        reset_agent()

    def test_get_agent_returns_instance(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            agent = get_agent(agent_type="xiaobu")
            assert agent is not None
            assert isinstance(agent, BaseAgent)
            assert agent._agent_type == "xiaobu"

    def test_same_instance_for_same_type(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            a1 = get_agent(agent_type="xiaobu")
            a2 = get_agent(agent_type="xiaobu")
            assert a1 is a2

    def test_different_types_separate(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            a1 = get_agent(agent_type="xiaobu")
            a2 = get_agent(agent_type="mibao")
            assert a1 is not a2

    def test_reset_clears_cache(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            a1 = get_agent(agent_type="xiaobu")
            reset_agent()
            a2 = get_agent(agent_type="xiaobu")
            assert a1 is not a2


class TestBackwardCompatAliases:
    def test_customer_service_agent(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            agent = CustomerServiceAgent()
            assert isinstance(agent, BaseAgent)
            assert agent._agent_type == "xiaobu"

    def test_work_assistant_agent(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            agent = WorkAssistantAgent()
            assert isinstance(agent, BaseAgent)
            assert agent._agent_type == "mibao"


# ── 异步方法覆盖（issue #2429：_build_initial_state / achat / astream_chat）──


def _bare_agent(agent_type="xiaobu"):
    """构造不带真实 graph/config 的 BaseAgent（跳过 __init__，供异步方法单测）。"""
    agent = BaseAgent.__new__(BaseAgent)
    agent._agent_type = agent_type
    return agent


class TestBaseAgentInitRegistry:
    """BaseAgent.__init__ 的 tool_registry 双分支（AG-002）。"""

    def test_init_uses_provided_registry(self):
        custom = MagicMock()
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            agent = BaseAgent(agent_type="xiaobu", tool_registry=custom)
        assert agent.tool_registry is custom

    def test_init_creates_default_registry_when_none(self):
        with patch("app.graph.builder.build_agent_graph") as mock_build, \
             patch("app.agents.agent_config.get_agent_config") as mock_cfg, \
             patch("app.agents.customer_service_agent.create_default_registry") as mock_create:
            mock_build.return_value = MagicMock()
            mock_cfg.return_value = MagicMock(get_direct_reply=lambda x: None, greeting="t")
            mock_create.return_value = MagicMock()
            agent = BaseAgent(agent_type="xiaobu")
        assert agent.tool_registry is mock_create.return_value
        mock_create.assert_called_once()


class TestBuildInitialState:
    """_build_initial_state：plan 优先 / pending_skill 回退 / SessionMemory 异常兜底（AG-003）。"""

    @staticmethod
    def _ctx():
        return AgentContext(
            user_id="u1", tenant_id=1, session_id="s1",
            role="customer", user_name="米宝",
        )

    @pytest.mark.asyncio
    async def test_plan_state_has_priority(self):
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value='{"skill_name": "customer_order"}')
            mem.get_pending_skill = AsyncMock()
            state = await agent._build_initial_state([], self._ctx())
        assert state["pending_interact_skill"] == "customer_order"
        mem.get_pending_skill.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_falls_back_to_pending_skill(self):
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="aftersales")
            state = await agent._build_initial_state([], self._ctx())
        assert state["pending_interact_skill"] == "aftersales"

    @pytest.mark.asyncio
    async def test_plan_state_empty_skill_falls_back(self):
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value='{"skill_name": ""}')
            mem.get_pending_skill = AsyncMock(return_value="order_query")
            state = await agent._build_initial_state([], self._ctx())
        assert state["pending_interact_skill"] == "order_query"

    @pytest.mark.asyncio
    async def test_session_memory_exception_degrades(self):
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mock_sm.side_effect = RuntimeError("db down")
            state = await agent._build_initial_state([], self._ctx())
        assert state["pending_interact_skill"] == ""

    @pytest.mark.asyncio
    async def test_returns_22_keys(self):
        """_build_initial_state 返回 22 个键（20 + issue #9682 的 ai_ordering_enabled + issue #9734 的 ai_ordering_max_amount）：

        `last_confirm_value` / `last_confirm_skill` —— confirm 卡答卡轮判据（#3557）；
        `last_card` / `last_card_skill` —— **任意卡型**答卡轮判据（choice / form）。
        后者是 run 34841029062 OR-015 R4 的根因缺口：加工项多选卡的答卡值
        「已选加工项：打孔 · ¥9.5/米」含 L1 商品域关键词「加工项」→ 无通用卡记录时
        答卡轮不被识别 → L1 域逃逸清锁 → 落到 product skill（无 order_create）零工具拒答。
        `pending_validated_input` —— 已校验待执行写（validate_input 落库），路由层答卡轮
        据此把确认轮迁移到写工具的归属 skill（#3976，B 端实证 sess_202d55d49a254a10）。
        `focus` —— 会话级工作记忆（焦点对象，issue #8173）；C 端（xiaobu）恒为空 dict。
        """
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm, \
                patch("app.memory.session_state_store.SessionStateStore") as mock_store:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="")
            mock_store.return_value.load = AsyncMock(return_value=None)
            state = await agent._build_initial_state(
                [HumanMessage(content="hi")], self._ctx()
            )
        assert len(state) == 22
        assert state["ai_ordering_enabled"] is True  # issue #9682：chat / 评测默认放行
        assert state["ai_ordering_max_amount"] == 0.0  # issue #9734：未开闸/未配置 = 不启用上限
        assert state["focus"] == {}
        assert state["last_confirm_value"] == ""
        assert state["last_confirm_skill"] == ""
        assert state["last_card"] == {}
        assert state["last_card_skill"] == ""
        assert state["pending_validated_input"] == {}
        assert state["messages"][0].content == "hi"
        assert state["agent_type"] == "xiaobu"
        assert state["tenant_id"] == 1
        assert state["user_id"] == "u1"
        assert state["user_name"] == "米宝"
        assert state["session_id"] == "s1"
        assert state["role"] == "customer"
        assert state["permissions"] == []
        # 死字段已移除
        assert "entities" not in state
        assert "recent_entities" not in state
        assert "cached_answer" not in state

    @pytest.mark.asyncio
    async def test_restores_last_confirm_card_state(self):
        """#3557：最近一张确认卡（confirmValue + 发卡 skill）必须恢复到初始状态。

        路由层要在**意图重判之前**判"本轮是不是点卡确认轮"，而这两个值原本只在
        写工具门禁处（base_skill）读 —— 答卡轮被路由走偏后根本到不了门禁。
        """
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm, \
                patch("app.memory.session_state_store.SessionStateStore") as mock_store:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="product")
            mock_store.return_value.load = AsyncMock(return_value={
                "pending_skill": "product",
                "last_confirm_value": "确认：商品名称=遮光窗帘；操作=下架",
                "last_confirm_skill": "product",
            })
            state = await agent._build_initial_state(
                [HumanMessage(content="确认：商品名称=遮光窗帘；操作=下架")], self._ctx()
            )
        assert state["pending_interact_skill"] == "product"
        assert state["last_confirm_value"] == "确认：商品名称=遮光窗帘；操作=下架"
        assert state["last_confirm_skill"] == "product"

    @pytest.mark.asyncio
    async def test_restores_last_card_state(self):
        """答卡轮**通用**卡记录（choice / form）必须恢复到初始状态（#3557 家族扩展）。

        缺这条恢复链 = choice 卡答卡轮无从识别 → L1 域逃逸清锁 → 会话被甩到没有该流程
        工具的 skill（run 34841029062 OR-015 R4 实测：order 流程落到 product skill，
        零工具 + 「我承接的是商品侧的工作」）。
        """
        from app.graph.nodes import _is_card_answer_round

        card = {
            "component": "choice",
            "title": "是否需要加工项？（可多选，不需要请点「不需要加工项」）",
            "options": [{"label": "打孔 · ¥9.5/米", "value": "proc_item_pi_eval_punch"}],
            "multiSelect": True,
            "multiSelectSubmitPrefix": "已选加工项：",
            "multiSelectSkipLabel": "不需要加工项",
        }
        answer = "已选加工项：打孔 · ¥9.5/米"
        agent = _bare_agent()
        with patch("app.memory.session_memory.SessionMemory") as mock_sm, \
                patch("app.memory.session_state_store.SessionStateStore") as mock_store:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="order")
            mock_store.return_value.load = AsyncMock(return_value={
                "pending_skill": "order",
                "last_card": card,
                "last_card_skill": "order",
            })
            state = await agent._build_initial_state(
                [HumanMessage(content=answer)], self._ctx()
            )
        assert state["last_card"] == card
        assert state["last_card_skill"] == "order"
        # 恢复出来的状态直接喂路由判据 → 认得出这是本 skill 那张卡的答卡
        assert _is_card_answer_round({**state, "pending_interact_skill": "order"}) is True


class TestAchat:
    """achat 非流式：happy path + 异常兜底（AG-004）。"""

    @staticmethod
    def _ctx():
        return AgentContext(user_id="u1", tenant_id=1, session_id="s1")

    def _agent(self, result=None, exc=None):
        agent = _bare_agent()
        agent.graph = MagicMock()
        agent.graph.ainvoke = AsyncMock(side_effect=exc) if exc else AsyncMock(return_value=result or {})
        return agent

    @pytest.mark.asyncio
    async def test_returns_final_answer_as_text(self):
        agent = self._agent({"final_answer": "你好，我是米宝"})
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="")
            resp = await agent.achat("你好", self._ctx())
        assert resp.type == "text"
        assert resp.content == "你好，我是米宝"
        agent.graph.ainvoke.assert_awaited_once()

    @pytest.mark.asyncio
    async def test_exception_returns_error_fallback(self):
        agent = self._agent(exc=RuntimeError("boom"))
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="")
            resp = await agent.achat("你好", self._ctx())
        assert resp.type == "error"
        assert "稍后重试" in resp.content
        assert resp.metadata["error"] == "boom"


class TestAstreamChat:
    """astream_chat 流式事件序列：tool_call / tool_result / text / error（AG-005）。"""

    @staticmethod
    def _ctx():
        return AgentContext(user_id="u1", tenant_id=1, session_id="s1")

    def _agent(self, stream_nodes):
        agent = _bare_agent()
        agent.graph = MagicMock()

        async def _stream(*args, **kwargs):
            for node in stream_nodes:
                yield node

        agent.graph.astream = _stream
        return agent

    async def _collect(self, agent, message="查订单"):
        out = []
        with patch("app.memory.session_memory.SessionMemory") as mock_sm:
            mem = mock_sm.return_value
            mem.get_plan_state = AsyncMock(return_value=None)
            mem.get_pending_skill = AsyncMock(return_value="")
            async for resp in agent.astream_chat(message, self._ctx()):
                out.append(resp)
        return out

    @pytest.mark.asyncio
    async def test_tool_call_with_text_before(self):
        ai = AIMessage(
            content="让我查一下",
            tool_calls=[{"name": "order_query", "args": {"q": "订单"}, "id": "call_1"}],
        )
        agent = self._agent([{"skill": {"messages": [ai]}}])
        out = await self._collect(agent)
        types = [r.type for r in out]
        assert "text" in types
        assert "tool_call" in types
        text = next(r for r in out if r.type == "text")
        assert text.content == "让我查一下"
        tc = next(r for r in out if r.type == "tool_call")
        assert tc.tool_calls[0]["tool"] == "order_query"

    @pytest.mark.asyncio
    async def test_tool_result_json_parsed(self):
        tm = ToolMessage(content='{"data": [1, 2]}', name="order_query", tool_call_id="c1")
        agent = self._agent([{"skill": {"messages": [tm]}}])
        out = await self._collect(agent)
        tr = next(r for r in out if r.type == "tool_result")
        assert tr.tool_calls[0]["tool"] == "order_query"
        assert tr.tool_calls[0]["result"] == {"data": [1, 2]}

    @pytest.mark.asyncio
    async def test_tool_result_degraded_on_bad_json(self):
        tm = ToolMessage(content="not-json{{{", name="order_query", tool_call_id="c1")
        agent = self._agent([{"skill": {"messages": [tm]}}])
        out = await self._collect(agent)
        tr = next(r for r in out if r.type == "tool_result")
        assert tr.tool_calls[0]["result"] == {"data": "not-json{{{"}

    @pytest.mark.asyncio
    async def test_final_answer_yields_text(self):
        agent = self._agent([{"skill": {"final_answer": "这是最终答案"}}])
        out = await self._collect(agent)
        texts = [r for r in out if r.type == "text"]
        assert texts[-1].content == "这是最终答案"

    @pytest.mark.asyncio
    async def test_non_dict_node_output_skipped(self):
        agent = self._agent([
            {"skill": "not-a-dict"},
            {"other": {"final_answer": "ok"}},
        ])
        out = await self._collect(agent)
        texts = [r for r in out if r.type == "text"]
        assert texts[-1].content == "ok"

    @pytest.mark.asyncio
    async def test_exception_yields_error(self):
        agent = _bare_agent()
        agent.graph = MagicMock()
        agent.graph.astream = MagicMock(side_effect=RuntimeError("stream boom"))
        out = await self._collect(agent)
        assert out[-1].type == "error"
        # issue #3810：用户可见文本**不得**含异常类名/内部消息（英文技术术语禁上屏），
        # 但也不得退化成"无信息量通用句"——必须让顾客知道"这轮没成功、可以重试"。
        assert "RuntimeError" not in out[-1].content
        assert "stream boom" not in out[-1].content
        assert not re.search(r"[A-Za-z]", out[-1].content), (
            "SSE 错误话术出现英文/技术术语：%r" % out[-1].content
        )
        assert "没成功" in out[-1].content and "再说一次" in out[-1].content
        # 归因改走服务端：类型与 traceback 留在 metadata（前端只渲染 content）
        assert out[-1].metadata["error_type"] == "RuntimeError"
        assert "Traceback" in out[-1].metadata["traceback"]


class TestResetAgentExcept:
    """reset_agent 清缓存异常被忽略（AG-006）。"""

    def test_reset_ignores_cache_reset_errors(self):
        reset_agent()
        with patch("app.graph.nodes.reset_agent_intents_cache", side_effect=AttributeError("no cache")):
            reset_agent()  # 不应抛异常
