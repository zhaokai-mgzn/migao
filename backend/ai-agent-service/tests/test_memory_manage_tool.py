# case_ids: CH-059, HR-015
"""AI 记忆的对话式自助出口（issue #11079）—— memory_manage 工具。

背景：客户侧「生产设置 → AI 记忆」管理页被撤掉（用户裁定：记忆默认生效，不要让客户去操作/查看）。
个保法的查询权 / 删除权出口改为对话式：用户在对话里说「查看我的记忆 / 清空我的记忆」时，
由 memory_manage 工具在执行上下文身份（tenant_id + user_id + 当前端）内完成。

本文件锁定四类不变式：
1. **身份绑定**：只读写当前租户 + 本人 + 当前端（C 端 role∈CUSTOMER_ONLY_ROLES → xiaobu，
   B 端 → mibao），不存在跨租户/跨用户/跨端入口；
2. **动作面**：list 只读（免确认）、clear 清空（需确认门禁）；
3. **失败不谎报**：读/删失败返回 success=False（「清空 0 条」不可被读成成功）；
4. **可达性**：两端 skill 绑定 memory_manage，C 端评测工具集真值同步。
"""
from unittest.mock import AsyncMock, patch

import pytest

from app.tools.base import CUSTOMER_ONLY_ROLES, ToolContext
from app.tools.memory_manage import MemoryManageTool, VALID_ACTIONS
from app.tools.registry import get_tool_registry


def _ctx(role: str = "customer", tenant_id: int = 1, user_id: str = "u1") -> ToolContext:
    return ToolContext(tenant_id=tenant_id, user_id=user_id, role=role)


class TestMemoryToolFlags:
    def test_registered(self):
        tool = get_tool_registry().get_tool("memory_manage")
        assert isinstance(tool, MemoryManageTool), (
            "memory_manage 未注册 ⇒ 模型不可达，对话式出口不存在"
        )

    def test_action_surface(self):
        assert set(VALID_ACTIONS) == {"list", "clear"}
        tool = MemoryManageTool()
        enum = tool.parameters["properties"]["action"]["enum"]
        assert set(enum) == set(VALID_ACTIONS)

    def test_list_is_readonly_action_and_clear_requires_confirmation(self):
        tool = MemoryManageTool()
        assert tool.read_only is False, "工具含 clear 写动作 ⇒ 不能整工具标只读（否则 KF 写闸/审计会漏）"
        assert "list" in tool.read_only_actions
        assert "clear" not in tool.read_only_actions
        assert tool.requires_confirmation is True, "清空记忆属不可逆删除 ⇒ 必须走确认门禁"

    def test_both_ends_allowed(self):
        tool = MemoryManageTool()
        assert "*" in tool.allowed_roles, "双端（C 端顾客 + B 端员工）都要能自助查看/清空"
        assert tool.required_permissions == [], "纯本工具自身数据，无 admin-api 权限码可对账"


class TestList:
    @pytest.mark.asyncio
    async def test_list_scopes_to_current_user_and_xiaobu(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            mock_cls.return_value.get_all_memories = AsyncMock(return_value=[
                {"id": "m1", "key": "curtain_style", "value": "奶油风", "type": "preference"},
                {"id": "m2", "key": "shade_requirement", "value": "全遮光", "type": "preference"},
            ])
            res = await MemoryManageTool().execute(_ctx("customer"), action="list")

        assert res.success is True
        assert res.data["count"] == 2
        assert {m["value"] for m in res.data["memories"]} == {"奶油风", "全遮光"}
        # 只查本人 + 当前端；tenant_id 来自服务端上下文（不是模型参数）
        mock_cls.return_value.get_all_memories.assert_awaited_once_with(
            1, "u1", agent_type="xiaobu", raise_on_error=True
        )
        assert "奶油风" in res.summary
        assert "curtain_style" not in res.summary, "键名不得直接上屏（翻译成中文标签）"

    @pytest.mark.asyncio
    async def test_list_scopes_to_mibao_for_staff_role(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            mock_cls.return_value.get_all_memories = AsyncMock(return_value=[])
            res = await MemoryManageTool().execute(_ctx("admin"), action="list")

        assert res.success is True
        assert res.data["count"] == 0
        assert "没有" in res.summary or "暂无" in res.summary
        mock_cls.return_value.get_all_memories.assert_awaited_once_with(
            1, "u1", agent_type="mibao", raise_on_error=True
        )

    @pytest.mark.asyncio
    async def test_list_failure_is_not_reported_as_empty(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            mock_cls.return_value.get_all_memories = AsyncMock(side_effect=RuntimeError("db down"))
            res = await MemoryManageTool().execute(_ctx(), action="list")

        assert res.success is False
        assert res.error == "memory_query_failed"
        assert "失败" in res.message


class TestClear:
    @pytest.mark.asyncio
    async def test_clear_scopes_to_current_user_and_agent_type(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            mock_cls.return_value.delete_all = AsyncMock(return_value=3)
            res = await MemoryManageTool().execute(_ctx(), action="clear")

        assert res.success is True
        assert res.data["deleted"] == 3
        mock_cls.return_value.delete_all.assert_awaited_once_with(
            1, "u1", agent_type="xiaobu", raise_on_error=True
        )
        assert "3" in res.summary

    @pytest.mark.asyncio
    async def test_clear_failure_is_not_reported_as_success_zero(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            mock_cls.return_value.delete_all = AsyncMock(side_effect=RuntimeError("db down"))
            res = await MemoryManageTool().execute(_ctx(), action="clear")

        assert res.success is False
        assert res.error == "memory_clear_failed"
        assert "已清空" not in res.message

    @pytest.mark.asyncio
    async def test_invalid_action_rejected_without_touching_memory(self):
        with patch("app.tools.memory_manage.UserMemoryManager") as mock_cls:
            res = await MemoryManageTool().execute(_ctx(), action="delete_everything")

        assert res.success is False
        assert res.error == "invalid_action"
        assert not mock_cls.return_value.get_all_memories.called
        assert not mock_cls.return_value.delete_all.called


class TestBindings:
    def test_bound_to_canonical_destination_skills(self):
        """路由目的地 skill 必须绑 memory_manage（C 端写流程 customer_order / B 端 staff）。"""
        from app.graph.skills.skill_registry import get_skill_registry

        registry = get_skill_registry()
        for skill_name in ("customer_order", "staff"):
            skill = registry.get(skill_name)
            assert "memory_manage" in getattr(skill, "tool_names", ()), (
                f"{skill_name} 未绑 memory_manage ⇒ 对话里说「清空我的记忆」不可达"
            )
        # 兜底 customer_general 不得绑定（需确认写工具会要求兜底进 CREATION_SKILL_NAMES）
        general = registry.get("customer_general")
        assert "memory_manage" not in getattr(general, "tool_names", ())

    def test_intent_routes_to_bound_skills(self):
        """路由意图必须落到绑了 memory_manage 的 skill（C 端 customer_order；B 端 staff）。"""
        from app.agents.agents.mibao import MIBAO_CONFIG
        from app.agents.agents.xiaobu import XIAOBU_CONFIG
        from app.graph.skills.skill_registry import get_skill_registry

        registry = get_skill_registry()
        xiaobu_map = registry.get_skill_route_map(
            XIAOBU_CONFIG.skill_names, XIAOBU_CONFIG.fallback_skill)
        rk = registry.get_intent_to_route_map("xiaobu")["memory_manage"]
        assert xiaobu_map.get(rk) == "customer_order_skill"

        mibao_map = registry.get_skill_route_map(
            MIBAO_CONFIG.skill_names, MIBAO_CONFIG.fallback_skill)
        rk_b = registry.get_intent_to_route_map("mibao")["memory_manage"]
        assert mibao_map.get(rk_b) == "staff_skill"

    def test_customer_roles_map_to_xiaobu(self):
        assert "customer" in CUSTOMER_ONLY_ROLES
