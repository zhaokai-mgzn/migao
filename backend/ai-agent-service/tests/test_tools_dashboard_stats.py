"""DashboardStatsTool 单元测试 — 经营概览 5 类统计查询"""
# case_ids: DA-001, DA-002, DA-003, DA-005
import pytest
from unittest.mock import AsyncMock, patch

from app.tools.dashboard_stats import DashboardStatsTool
from app.tools.base import ToolContext


@pytest.fixture
def tool():
    return DashboardStatsTool()


@pytest.fixture
def customer_service_ctx():
    """商户客服岗（admin-api 角色码 `customer_service`）—— 目录里持 `dashboard:view`。

    #4106 F3：工具层细粒度门禁按 JWT `permissions` claim 判定，不再按角色名硬编码。
    """
    return ToolContext(
        tenant_id=1, user_id="cs_001", session_id="s",
        role="customer_service", permissions=["dashboard:view"],
    )


class TestDashboardDeclaration:
    """工具元数据声明 — READONLY 纯查询，持 `dashboard:view` 的商户员工可用"""

    def test_metadata(self, tool):
        assert tool.name == "dashboard_stats"
        assert tool.read_only is True
        assert tool.destructive is False
        assert tool.idempotent is True

    def test_required_permissions(self, tool):
        """看板端点的权限码 = DashboardController 类级 `@RequirePermission("dashboard:view")`。

        #4106 F3/F4：此前只写角色白名单 ⇒ 目录里同样持码的 product_manager /
        # knowledge_editor 等被工具判「权限不足」（假拒绝）。
        """
        assert tool.required_permissions == ["dashboard:view"]


class TestDashboardPermission:
    """角色权限"""

    def test_admin_allowed(self, tool, admin_tool_context):
        assert tool.check_permission(admin_tool_context) is True

    def test_customer_service_allowed(self, tool, customer_service_ctx):
        assert tool.check_permission(customer_service_ctx) is True

    def test_operator_allowed(self, tool):
        # operator 员工（admin-api 签发角色码）应能查经营概览
        op_ctx = ToolContext(
            tenant_id=1, user_id="op_001", session_id="s",
            role="operator", permissions=["dashboard:view"],
        )
        assert tool.check_permission(op_ctx) is True

    def test_role_without_the_code_is_denied(self, tool):
        """负向：真实商户角色但**不持** `dashboard:view`（自定义无码角色）⇒ 拒绝。"""
        custom_ctx = ToolContext(
            tenant_id=1, user_id="custom_001", session_id="s",
            role="poc_custom_role", permissions=["order:list"],
        )
        assert tool.check_permission(custom_ctx) is False

    def test_customer_denied(self, tool, sample_tool_context):
        assert tool.check_permission(sample_tool_context) is False

    async def test_execute_customer_denied(self, tool, sample_tool_context):
        result = await tool.execute(context=sample_tool_context, action="overview")
        assert result.success is False
        assert "权限" in result.error


class TestDashboardInvalid:
    """无效 action 拒绝"""

    async def test_invalid_action(self, tool, admin_tool_context):
        result = await tool.execute(context=admin_tool_context, action="invalid_op")
        assert result.success is False
        assert "无效的操作类型" in result.error


class TestDashboardOverview:
    """经营概览 overview — DA-001"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_overview_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"todayOrderCount": 12, "todaySalesAmount": 3456.78},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="overview")

        assert result.success is True
        assert result.data["todayOrderCount"] == 12
        assert "今日订单12单" in result.summary
        assert "销售额3456.78元" in result.summary
        mock_client.get.assert_called_once()
        assert "/api/admin/dashboard/stats" in mock_client.get.call_args[0][0]

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_overview_fallback_total(self, mock_get_client, tool, admin_tool_context):
        """data 缺 todayOrderCount/todaySalesAmount 时回退 totalOrders/totalAmount"""
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"totalOrders": 5, "totalAmount": 100},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="overview")

        assert result.success is True
        assert "今日订单5单" in result.summary
        assert "销售额100元" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_overview_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": False, "error": {"message": "上游异常"},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="overview")

        assert result.success is False
        assert "上游异常" in result.error

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_overview_list_response_defense(self, mock_get_client, tool, admin_tool_context):
        """admin-api 返回 list 时防御性包装，不崩溃"""
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=[{"a": 1}])
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="overview")

        assert result.success is False


class TestDashboardOrderTrend:
    """订单趋势 order_trend — DA-002"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_trend_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"list": [{"date": "07-01"}, {"date": "07-02"}]},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_trend", days=7)

        assert result.success is True
        assert "近7天订单趋势" in result.summary
        assert "2个数据点" in result.summary
        assert "days" in mock_client.get.call_args.kwargs["params"]

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_trend_default_days(self, mock_get_client, tool, admin_tool_context):
        """days 缺省默认 7"""
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={"success": True, "data": {"trend": []}})
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_trend")

        assert result.success is True
        assert mock_client.get.call_args.kwargs["params"]["days"] == 7

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_trend_list_response_defense(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=[1, 2, 3])
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_trend")

        assert result.success is False

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_trend_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={"success": False, "error": {"message": "失败"}})
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_trend")

        assert result.success is False


    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_trend_list_data_success(self, mock_get_client, tool, admin_tool_context):
        """真实 admin-api 返回 data 为 list（非 dict）——此前 data.get 崩溃（DA-002 根因）"""
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": [{"date": "2026-09-04", "orders": 60}, {"date": "2026-09-05", "orders": 4}],
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_trend", days=7)

        assert result.success is True
        assert "2个数据点" in result.summary


class TestDashboardOrderStatusListData:
    """order_status/recent_orders/active_sessions 返回 list data 时不再崩溃（Round 34）"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_status_list_data_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": [{"status": "pending", "count": 5}, {"status": "completed", "count": 10}],
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_status")

        assert result.success is True
        assert "2种状态" in result.summary



    """订单状态分布 order_status"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_status_dict(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"distribution": {"已完成": 5, "生产中": 2}},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_status")

        assert result.success is True
        assert "已完成:5" in result.summary
        assert "生产中:2" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_status_list(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"items": [{"status": "已完成"}, {"status": "生产中"}]},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_status")

        assert result.success is True
        assert "2种状态" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_status_scalar(self, mock_get_client, tool, admin_tool_context):
        """distribution 为非 dict/list 标量时走「已获取」兜底"""
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"distribution": "已完成"},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_status")

        assert result.success is True
        assert "已获取" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_order_status_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={"success": False, "error": {"message": "失败"}})
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="order_status")

        assert result.success is False


class TestDashboardRecentOrders:
    """最近订单 recent_orders — DA-003"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_recent_orders_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"list": [{"id": "o1"}, {"id": "o2"}]},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="recent_orders", limit=5)

        assert result.success is True
        assert "最近2条订单" in result.summary
        assert mock_client.get.call_args.kwargs["params"]["limit"] == 5

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_recent_orders_records(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True, "data": {"records": [{"id": "o1"}]},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="recent_orders")

        assert result.success is True
        assert "最近1条订单" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_recent_orders_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={"success": False, "error": {"message": "失败"}})
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="recent_orders")

        assert result.success is False


class TestDashboardActiveSessions:
    """活跃会话 active_sessions"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_active_sessions_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={
            "success": True,
            "data": {"sessions": [{"id": "s1"}, {"id": "s2"}, {"id": "s3"}]},
        })
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="active_sessions", limit=5)

        assert result.success is True
        assert "当前3个活跃会话" in result.summary

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_active_sessions_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value={"success": False, "error": {"message": "失败"}})
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="active_sessions")

        assert result.success is False


class TestDashboardProductRanking:
    """商品销量排行 product_ranking — DA-005（POC 问数增强 E 项）

    生意管家答「这个月哪个商品卖得最好」：转发 admin-api /api/admin/dashboard/product-ranking
    （按 productId 聚合销量/金额，period=day 近7天 / month 近30天）。
    """

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_product_ranking_success(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(
            return_value={
                "success": True,
                "data": [
                    {
                        "rank": 1,
                        "productId": "p1",
                        "productName": "星空全遮光窗帘",
                        "salesQty": 20,
                        "salesAmount": 2000,
                        "qtyDisplay": "20 米",
                        "amountDisplay": "¥2,000",
                        "dailyChange": 0.5,
                    },
                    {
                        "rank": 2,
                        "productId": "p2",
                        "productName": "云朵半遮光窗帘",
                        "salesQty": 10,
                        "salesAmount": 700,
                        "qtyDisplay": "10 米",
                        "amountDisplay": "¥700",
                        "dailyChange": -0.1,
                    },
                ],
            }
        )
        mock_get_client.return_value = mock_client

        result = await tool.execute(
            context=admin_tool_context, action="product_ranking", period="month", limit=5
        )

        assert result.success is True
        # 转发端点与参数正确
        args, kwargs = mock_client.get.await_args
        assert "/api/admin/dashboard/product-ranking" in args[0]
        assert kwargs["params"] == {"period": "month", "limit": 5}
        # 摘要含榜首商品
        assert "星空全遮光窗帘" in result.summary
        # data 为 dict 契约（list 被包裹为 items）
        assert result.data["items"][0]["productName"] == "星空全遮光窗帘"

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_product_ranking_failure(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(
            return_value={"success": False, "error": {"message": "查询失败"}}
        )
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="product_ranking")

        assert result.success is False


class TestDashboardException:
    """execute 异常 → tool_execution_failed 泛化"""

    @patch("app.tools.dashboard_stats.get_admin_api_client")
    async def test_execute_exception(self, mock_get_client, tool, admin_tool_context):
        mock_client = AsyncMock()
        mock_client.get = AsyncMock(side_effect=RuntimeError("boom"))
        mock_get_client.return_value = mock_client

        result = await tool.execute(context=admin_tool_context, action="overview")

        assert result.success is False
        assert result.error == "tool_execution_failed"
