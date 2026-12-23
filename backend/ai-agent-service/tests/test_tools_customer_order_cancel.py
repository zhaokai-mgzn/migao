# case_ids: CH-058
"""C 端取消未付款订单（issue #9693，父单 #9682）的可执行判据。

锁 6 条（都能红）：
1. pending + 本人 ⇒ PATCH cancel，且 body 是 `{action: cancel, cancelReason:…}`；
2. confirmed/producing ⇒ **不**调 PATCH，拒绝并引导售后；
3. 已 cancelled ⇒ 幂等成功，不重复写；
4. 订单不在「我的订单」⇒ 不区分「不存在/不是你的单」，拒绝且不写；
5. 缺 order_no / 缺真实 user_id / 非 customer ⇒ 拒绝且不调 API；
6. 工具必须 `requires_confirmation=True` 且绑定在 C 端订单 skill（否则模型永远调不到）。
"""

from unittest.mock import AsyncMock, patch

import pytest

from app.graph.skills.customer_order_skill import CUSTOMER_ORDER_TOOLS
from app.tools.base import ToolContext
from app.tools.customer_order_cancel import CustomerOrderCancelTool


def _order(order_no: str, status: str) -> dict:
    return {"id": f"uuid-{order_no}", "orderNo": order_no, "status": status}


def _client(items: list[dict]) -> AsyncMock:
    client = AsyncMock()
    client.get = AsyncMock(return_value={"success": True, "data": {"items": items}})
    client.patch = AsyncMock(return_value={"success": True})
    return client


class TestCustomerOrderCancel:

    @pytest.mark.asyncio
    async def test_pending_order_cancelled_with_reason(self, sample_tool_context):
        tool = CustomerOrderCancelTool()
        client = _client([_order("ORD-1", "pending")])
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=client):
            result = await tool.execute(sample_tool_context, order_no="ORD-1", cancel_reason="不想要了")

        assert result.success is True
        assert result.data == {"order_no": "ORD-1", "status": "cancelled"}
        # 先查「我的订单」（后端强制按 user_id 过滤），再按订单号 PATCH
        client.get.assert_awaited_once()
        assert client.get.call_args.args[0] == "/api/admin/agent/orders/mine"
        assert client.get.call_args.kwargs["user_id"] == sample_tool_context.user_id
        client.patch.assert_awaited_once()
        assert client.patch.call_args.args[0] == "/api/admin/agent/orders/ORD-1"
        assert client.patch.call_args.kwargs["json_data"] == {
            "action": "cancel",
            "cancelReason": "不想要了",
        }

    @pytest.mark.asyncio
    async def test_paid_or_producing_order_refused_without_write(self, sample_tool_context):
        tool = CustomerOrderCancelTool()
        for status in ("confirmed", "producing", "completed"):
            client = _client([_order("ORD-1", status)])
            with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=client):
                result = await tool.execute(sample_tool_context, order_no="ORD-1")
            assert result.success is False, status
            assert result.error == "order_not_cancellable", status
            assert "售后" in result.message, status
            client.patch.assert_not_called()

    @pytest.mark.asyncio
    async def test_already_cancelled_is_idempotent_success(self, sample_tool_context):
        tool = CustomerOrderCancelTool()
        client = _client([_order("ORD-1", "cancelled")])
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=client):
            result = await tool.execute(sample_tool_context, order_no="ORD-1")

        assert result.success is True
        assert result.data["already_cancelled"] is True
        client.patch.assert_not_called()

    @pytest.mark.asyncio
    async def test_order_not_in_mine_refused_without_write(self, sample_tool_context):
        tool = CustomerOrderCancelTool()
        client = _client([_order("ORD-OTHER", "pending")])
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=client):
            result = await tool.execute(sample_tool_context, order_no="ORD-1")

        assert result.success is False
        assert result.error == "order_not_found"
        client.patch.assert_not_called()

    @pytest.mark.asyncio
    async def test_missing_order_no_refused_without_api_call(self, sample_tool_context):
        tool = CustomerOrderCancelTool()
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=AsyncMock()) as mock_get:
            result = await tool.execute(sample_tool_context, order_no="  ")

        assert result.success is False
        assert result.error == "缺少订单号"
        mock_get.assert_not_called()

    @pytest.mark.asyncio
    async def test_missing_real_user_id_refused_without_api_call(self):
        tool = CustomerOrderCancelTool()
        ctx = ToolContext(tenant_id=1, user_id="internal-service", role="customer")
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=AsyncMock()) as mock_get:
            result = await tool.execute(ctx, order_no="ORD-1")

        assert result.success is False
        assert result.error == "缺少用户标识"
        mock_get.assert_not_called()

    @pytest.mark.asyncio
    async def test_non_customer_role_refused_without_api_call(self):
        tool = CustomerOrderCancelTool()
        ctx = ToolContext(tenant_id=1, user_id="emp_001", role="admin")
        with patch("app.tools.customer_order_cancel.get_admin_api_client", return_value=AsyncMock()) as mock_get:
            result = await tool.execute(ctx, order_no="ORD-1")

        assert result.success is False
        assert result.error == "权限不足"
        mock_get.assert_not_called()

    def test_requires_confirmation_and_not_bound_to_customer_order_skill(self):
        """2026-12-08 用户裁定：顾客下单后**不能取消**（取消走售后转人工）。

        判据方向**反转**（此前 #9693 要求它必须绑定）：工具类仍在注册表（B 端/历史不受影响），
        但**不得**出现在 C 端工具集 —— 模型不可达才算「从能力面消除」；只拒绝不摘绑会让模型反复去调、
        失败后还可能谎称已取消（CH-033/CH-058 实测形态）。
        """
        assert CustomerOrderCancelTool.requires_confirmation is True
        assert "customer_order_cancel" not in CUSTOMER_ORDER_TOOLS
