# case_ids: CH-024, MC-014, MC-404
"""用户长期记忆注入测试（issue #2815 / #9675）

覆盖 base_skill 的记忆注入接线：
- xiaobu（C 端）注入 xiaobu 记忆
- mibao（B 端）注入 mibao 记忆，且只读自己的 agent_type（issue #9675）
- 未知 agent_type / 无记忆 / 异常时不注入且不破坏主流程
"""
import pytest
from unittest.mock import AsyncMock, MagicMock, patch

from langchain_core.messages import HumanMessage

from app.graph.skills.base_skill import _inject_user_memories


def _make_state(agent_type: str, tenant_id: int = 1, user_id: str = "u1") -> dict:
    return {
        "agent_type": agent_type,
        "tenant_id": tenant_id,
        "user_id": user_id,
        "session_id": "s1",
        "messages": [HumanMessage(content="你好")],
    }


class TestInjectUserMemories:
    @pytest.mark.asyncio
    async def test_xiaobu_injects_memories(self):
        """xiaobu + 有记忆 → 消毒后的记忆块前置注入 system prompt"""
        base_prompt = "你是米宝，生意管家的智能客服。"
        with patch(
            "app.graph.skills.base_skill.UserMemoryManager"
        ) as mock_cls:
            mgr = mock_cls.return_value
            mgr.format_for_prompt = AsyncMock(
                return_value="<user_memories>\n  <preferences>\n    奶油风\n  </preferences>\n</user_memories>"
            )
            result = await _inject_user_memories(
                base_prompt, _make_state("xiaobu")
            )

        assert "<user_memories>" in result
        assert "奶油风" in result
        assert result.startswith("<user_memories>")
        mock_cls.return_value.format_for_prompt.assert_awaited_once_with(
            1, "u1", agent_type="xiaobu"
        )

    @pytest.mark.asyncio
    async def test_mibao_injects_own_memories_with_boundary(self):
        """mibao（B 端）注入 mibao 记忆，并带「仅个性化参考」边界说明（issue #9675）"""
        base_prompt = "你是生意管家，商家后台助手。"
        with patch(
            "app.graph.skills.base_skill.UserMemoryManager"
        ) as mock_cls:
            mgr = mock_cls.return_value
            mgr.format_for_prompt = AsyncMock(
                return_value="<user_memories>\n  <preferences>\n    默认 1 号仓\n  </preferences>\n</user_memories>"
            )
            result = await _inject_user_memories(
                base_prompt, _make_state("mibao")
            )

        assert "<user_memories>" in result
        assert "仅作个性化参考" in result
        assert result.endswith(base_prompt)
        mock_cls.return_value.format_for_prompt.assert_awaited_once_with(
            1, "u1", agent_type="mibao"
        )

    @pytest.mark.asyncio
    async def test_unknown_agent_type_does_not_inject(self):
        base_prompt = "通用助手。"
        with patch(
            "app.graph.skills.base_skill.UserMemoryManager"
        ) as mock_cls:
            result = await _inject_user_memories(
                base_prompt, _make_state("unknown")
            )

        assert result == base_prompt
        mock_cls.assert_not_called()

    @pytest.mark.asyncio
    async def test_no_memories_no_inject(self):
        """xiaobu 但无记忆 → 原样返回"""
        base_prompt = "你是米宝。"
        with patch(
            "app.graph.skills.base_skill.UserMemoryManager"
        ) as mock_cls:
            mock_cls.return_value.format_for_prompt = AsyncMock(return_value="")
            result = await _inject_user_memories(
                base_prompt, _make_state("xiaobu")
            )

        assert result == base_prompt

    @pytest.mark.asyncio
    async def test_exception_does_not_break(self):
        """DB/提取异常 → 不注入且不抛（fire-and-forget 语义）"""
        base_prompt = "你是米宝。"
        with patch(
            "app.graph.skills.base_skill.UserMemoryManager"
        ) as mock_cls:
            mock_cls.return_value.format_for_prompt = AsyncMock(
                side_effect=RuntimeError("db down")
            )
            result = await _inject_user_memories(
                base_prompt, _make_state("xiaobu")
            )

        assert result == base_prompt
