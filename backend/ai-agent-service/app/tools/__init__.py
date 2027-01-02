"""
AI 智能客服系统 - Tool 模块

Agent 可调用的工具（Tool）门面：基础设施 + 注册器 + 全部已注册的 Tool 类。
**工具清单的单一源 = `app/tools/registry.py` 的 `create_default_registry()`** ——
本文件不再维护第二份手写清单（历史上 docstring/import/`__all__` 三份清单互相漂移）。
所有 Tool 通过 HTTP API 调用 admin-api，不直接操作数据库（见 docs/TOOL_API_SPEC.md）。

知识库域：知识卡片检索（KnowledgeSearchTool）已启用——LLM WIKI 板块替代旧 RAG
（issue #3051），双端接线（生意管家 #3059 / 米宝 #3077）；KnowledgeManageTool（写侧）
不注册——知识管理在 admin-web 后台操作，不经 Agent（见 tools/registry.py）。
"""

# 基础设施
from app.tools.base import (
    BaseTool,
    ToolContext,
    ToolResult,
)

# 注册器
from app.tools.registry import (
    ToolRegistry,
    get_tool_registry,
    reset_tool_registry,
    create_default_registry,
    set_tool_context,
    get_tool_context,
)

# 具体 Tool 实现 —— 清单与顺序必须与 `create_default_registry()` 一致（漏导出是**静默**漂移，
# `from app.tools import OrderCreateTool` 才报错；不变式 = tests/test_tools_registry.py
# ::TestToolsFacadeCompleteness）。未注册的类（KnowledgeManageTool、human_handoff）
# **不进**本清单；加工单三工具按 issue #4196 恢复注册 ⇒ 一并回到本清单。
from app.tools.product_search import ProductSearchTool
from app.tools.product_detail import ProductDetailTool
# 营销海报（issue #7351）：只读工具；注册集双向核对 = tests/test_tools_registry.py
from app.tools.marketing_poster import MarketingPosterTool
# 商品图生成（issue #7541）：只读工具；注册集双向核对 = tests/test_tools_registry.py
from app.tools.product_image_generate import ProductImageGenerateTool
from app.tools.knowledge_search import KnowledgeSearchTool
from app.tools.order_query import OrderQueryTool
from app.tools.customer_order_query import CustomerOrderQueryTool
from app.tools.customer_order_cancel import CustomerOrderCancelTool
# 收货地址查询已收敛为 customer_order_query 的 recent_address（issue #8726，等价变换）
from app.tools.order_manage import OrderManageTool
from app.tools.order_create import OrderCreateTool
from app.tools.processing_order_generate import ProcessingOrderGenerateTool
from app.tools.processing_order_query import ProcessingOrderQueryTool
from app.tools.processing_order_update import ProcessingOrderUpdateTool
from app.tools.product_manage import ProductManageTool
from app.tools.inventory_manage import InventoryManageTool
from app.tools.processing_item_query import ProcessingItemQueryTool
from app.tools.customer_manage import CustomerManageTool
from app.tools.employee_manage import EmployeeManageTool
from app.tools.role_manage import RoleManageTool
from app.tools.dashboard_stats import DashboardStatsTool
# 商品归因（issue #8157）：只读、订单域（`order:list`）；注册集双向核对 = tests/test_tools_registry.py
from app.tools.sales_attribution import SalesAttributionTool
from app.tools.finance_api import FinanceApiTool
from app.tools.after_sales_manage import AfterSalesManageTool
from app.tools.aftersale_create import AftersaleCreateTool
from app.tools.aftersale_query import AftersaleQueryTool
# 转人工工具**不导出**（用户裁定 2026-09-19 退场，模型不可达；见 registry.py 注册行注释）：
# 门面清单必须与 `create_default_registry()` 一致（加工单三工具已按 #4196 恢复注册）。
# from app.tools.human_handoff import HumanHandoffTool
from app.tools.notification_manage import NotificationManageTool
from app.tools.settings_manage import SettingsManageTool
from app.tools.session_manage import SessionManageTool
from app.tools.category_manage import CategoryManageTool
from app.tools.processing_item_manage import ProcessingItemManageTool
from app.tools.product_update import ProductUpdateTool
from app.tools.product_batch_update import ProductBatchUpdateTool
from app.tools.scheduled_task_manage import ScheduledTaskManageTool
from app.tools.sku_update import SkuUpdateTool
from app.tools.interact import InteractTool
from app.tools.validate_input import ValidateInputTool
from app.tools.curtain_calc import CurtainCalcTool
from app.tools.production_progress_query import ProductionProgressQueryTool
from app.tools.piecework_query import PieceworkQueryTool
from app.tools.production_worklog_query import ProductionWorklogQueryTool
from app.tools.payment_qrcode_query import PaymentQrcodeQueryTool
from app.tools.batch_stock_query import BatchStockQueryTool
from app.tools.stock_ledger_query import StockLedgerQueryTool
from app.tools.inbound_order_query import InboundOrderQueryTool
from app.tools.operation_catalog_query import OperationCatalogQueryTool
from app.tools.briefing_query import BriefingQueryTool
from app.tools.craft_calc_config_query import CraftCalcConfigQueryTool
from app.tools.craft_calc_config_update import CraftCalcConfigUpdateTool
from app.tools.craft_config_query import CraftConfigQueryTool
from app.tools.processing_order_set_query import ProcessingOrderSetQueryTool
# Agent 深通道（issue #5368 包 2）：图 → 同页填充计划（纯本地只读；绑 B 端 product / order）
from app.tools.image_recognize import ImageRecognizeTool
# 导航类指引（issue #5989 · P1）：纯本地只读（仓内登记表 = `config/menu.ts` 的镜像 + 显式意图表）；
# 绑 B 端 general 兜底（注册集双向核对 = tests/test_tools_registry.py::TestToolsFacadeCompleteness）
from app.tools.nav_guide import NavGuideTool
# AI 记忆对话式自助出口（issue #11079）：纯本地写工具（list 只读 / clear 清空需确认）；
# 绑 C 端与 B 端 skill（注册集双向核对 = tests/test_tools_registry.py::TestToolsFacadeCompleteness）
from app.tools.memory_manage import MemoryManageTool

__all__ = [
    # 基础设施 + 注册器
    "BaseTool", "ToolContext", "ToolResult",
    "ToolRegistry", "get_tool_registry", "reset_tool_registry",
    "create_default_registry", "set_tool_context", "get_tool_context",
    # Tool 实现（= create_default_registry() 注册的全部类）
    "ProductSearchTool", "ProductDetailTool", "MarketingPosterTool",
    "ProductImageGenerateTool", "KnowledgeSearchTool", "OrderQueryTool",
    "CustomerOrderQueryTool", "CustomerOrderCancelTool", "OrderManageTool",
    "OrderCreateTool", "ProductManageTool", "InventoryManageTool",
    "ProcessingOrderGenerateTool", "ProcessingOrderQueryTool",
    "ProcessingOrderUpdateTool",
    "ProcessingItemQueryTool", "CustomerManageTool", "EmployeeManageTool",
    "RoleManageTool", "DashboardStatsTool", "SalesAttributionTool", "FinanceApiTool",
    "AfterSalesManageTool", "AftersaleCreateTool", "AftersaleQueryTool",
    "NotificationManageTool", "SettingsManageTool",
    "SessionManageTool", "CategoryManageTool", "ProcessingItemManageTool",
    "ProductUpdateTool", "SkuUpdateTool",
    # 批量更新（issue #5314 的 Agent 侧）：批量改价 / 批量库存调整 + 撤销；
    # 与逐条写同码（product:create），登记形态与其余写工具一致（注册集双向核对 =
    # tests/test_tools_registry.py::TestToolsFacadeCompleteness）
    "ProductBatchUpdateTool",
    "ScheduledTaskManageTool",
    "InteractTool", "ValidateInputTool", "CurtainCalcTool",
    "ProductionProgressQueryTool", "PieceworkQueryTool",
    "ProductionWorklogQueryTool",
    "PaymentQrcodeQueryTool",
    "BatchStockQueryTool",
    # B 端只读模块覆盖（issue #5247）：6 个新只读工具类（必须与 registry 注册集逐一对应 ——
    # tests/test_tools_registry.py::TestToolsFacadeCompleteness 会双向核对）
    "StockLedgerQueryTool", "InboundOrderQueryTool", "OperationCatalogQueryTool",
    "BriefingQueryTool", "CraftCalcConfigQueryTool", "CraftCalcConfigUpdateTool",
    "ProcessingOrderSetQueryTool",
    # 工艺配置读面聚合（issue #4923）：6 个零覆盖读端点（注册集双向核对同上）
    "CraftConfigQueryTool",
    # Agent 深通道（issue #5368 包 2）：同页填充计划的构造者（注册集双向核对同上）
    "ImageRecognizeTool",
    # 导航类指引（issue #5989 · P1）：纯本地只读的「功能 ⇄ 页面 ⇄ 权限」指引（注册集双向核对同上）
    "NavGuideTool",
    # AI 记忆对话式自助出口（issue #11079）：查看 / 清空「我的记忆」（注册集双向核对同上）
    "MemoryManageTool",
]
