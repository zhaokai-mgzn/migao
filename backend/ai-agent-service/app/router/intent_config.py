"""
意图配置 - 定义意图类型、结果数据类、路由决策
"""

from enum import Enum
from dataclasses import dataclass, field
from typing import Optional


class IntentType(str, Enum):
    """意图类型枚举

    按领域分组，与 INTENT_DOMAINS 配合使用。
    新增意图时请归入对应的领域分组。
    """
    # ── 公共（所有 Agent 共享）──
    GREETING = "greeting"
    FAREWELL = "farewell"
    CAPABILITIES = "capabilities"
    GENERAL = "general"
    # ── 订单域 (order) ──
    ORDER_QUERY = "order_query"
    ORDER_CREATE = "order_create"
    # 加工单域（issue #4196 恢复接入；#3917 曾下线、#4027 曾把这三个意图从 skill 声明里移除）。
    # 归订单域：route_key 全是 order，由订单 skill 承载（`get_intent_to_route_map` 的事实源）。
    PROCESSING_ORDER_GENERATE = "processing_order_generate"
    PROCESSING_ORDER_QUERY = "processing_order_query"
    PROCESSING_ORDER_UPDATE = "processing_order_update"
    AFTER_SALES = "after_sales"
    AFTER_SALES_CREATE = "after_sales_create"
    COMPLAINT = "complaint"
    # ── 商品域 (product) ──
    PRODUCT_INQUIRY = "product_inquiry"
    QUOTE = "quote"  # 窗帘算料报价（C 端米宝）
    CATEGORY_MANAGE = "category_manage"
    PROCESSING_MANAGE = "processing_manage"
    # ── 客户关系域 (crm) ──
    CUSTOMER_MANAGE = "customer_manage"
    CUSTOMER_QUERY = "customer_query"
    # ── 人事域 (hr) ──
    EMPLOYEE_MANAGE = "employee_manage"
    STAFF_MANAGE = "staff_manage"
    ROLE_MANAGE = "role_manage"
    PERMISSION_MANAGE = "permission_manage"
    # ── 系统配置域 (settings) ──
    SYSTEM_SETTINGS = "system_settings"
    AI_CONFIG = "ai_config"
    NOTIFICATION = "notification"
    # ── 数据分析域 (analytics) ──
    DASHBOARD = "dashboard"
    STATISTICS = "statistics"
    DATA_REPORT = "data_report"
    FINANCE = "finance"
    SESSION_MANAGE = "session_manage"
    # ── 知识库域 (knowledge) ──
    KNOWLEDGE_FAQ = "knowledge_faq"
    KNOWLEDGE_MANAGE = "knowledge_manage"
    # ── 定时提醒域 (assistant, issue #6486 包 2) ──
    SCHEDULED_TASK_MANAGE = "scheduled_task_manage"
    # ── AI 记忆自助（assistant，issue #11079）──
    MEMORY_MANAGE = "memory_manage"
    # ── 未来扩展域（示例）──
    # SUPPLIER_QUERY = "supplier_query"       # 供应链域
    # PURCHASE_ORDER = "purchase_order"        # 供应链域
    # PRODUCTION_SCHEDULE = "production_schedule"  # 生产域


# 意图→领域分组映射
# 用于意图命名空间化：Agent 只关注自己领域的意图子集
INTENT_DOMAINS: dict[str, set[str]] = {
    "common": {"greeting", "farewell", "capabilities", "general"},
    "order": {"order_query", "order_create", "after_sales", "after_sales_create", "complaint",
              # 加工单域（issue #4196 恢复接入）：route_key=order ⇒ 必须归本域，
              # 否则 `get_intents_by_domains({"order"})` 拿不到它们（域内漏登记 = 分类器不展示）。
              "processing_order_generate", "processing_order_query", "processing_order_update"},
    "product": {"product_inquiry", "quote", "category_manage", "processing_manage"},
    "crm": {"customer_manage", "customer_query"},
    "hr": {"employee_manage", "staff_manage", "role_manage", "permission_manage"},
    "settings": {"system_settings", "ai_config", "notification"},
    "analytics": {"dashboard", "statistics", "data_report", "finance", "session_manage"},
    "knowledge": {"knowledge_faq", "knowledge_manage"},
    # 定时提醒域（issue #6486 包 2）：新域而非塞进既有域 —— 语义上是「助手级」跨域能力。
    "assistant": {"scheduled_task_manage", "memory_manage"},
    # 未来扩展：
    # "supply_chain": {"supplier_query", "purchase_order", ...},
    # "production": {"production_schedule", "material_requisition", ...},
}


def get_intents_by_domains(domains: set[str]) -> set[str]:
    """获取指定领域集合的所有意图

    Args:
        domains: 领域名称集合，如 {"order", "product", "common"}

    Returns:
        set[str]: 意图值集合
    """
    intents: set[str] = set()
    for domain in domains:
        domain_intents = INTENT_DOMAINS.get(domain)
        if domain_intents:
            intents.update(domain_intents)
    return intents


@dataclass
class IntentResult:
    """意图识别结果"""
    intent: IntentType
    confidence: float
    source: str  # "rule" / "classifier" / "default"
    matched_keywords: list = field(default_factory=list)
    # 低置信度被重写成 general 兜底时，**保留**分类器原本猜的那个方向（issue #5329）。
    # 它就是要拿去当「我理解你想看 X，是这个吗」的材料：改前这个猜测被直接丢弃，
    # 用户只拿到一句开放式反问。默认空串 ⇒ 其余所有构造点逐字不变。
    guessed_intent: str = ""


@dataclass
class RouteDecision:
    """路由决策结果"""
    intent_result: IntentResult
    action: str  # "direct_reply" / "route_with_hint" / "full_agent" / "handoff_offer"
    direct_reply: Optional[str] = None
    tool_hint: Optional[str] = None


# 意图 → 推荐 Tool 映射
INTENT_TOOL_MAP: dict[IntentType, list[str]] = {
    IntentType.ORDER_QUERY: ["order_query"],
    IntentType.ORDER_CREATE: ["order_create"],
    # 加工单域（issue #4196 恢复接入）—— 推荐 Tool 与 order_skill.ORDER_TOOLS 同名（单一真相源）
    IntentType.PROCESSING_ORDER_QUERY: ["processing_order_query"],
    IntentType.PROCESSING_ORDER_GENERATE: ["processing_order_generate"],
    IntentType.PROCESSING_ORDER_UPDATE: ["processing_order_update"],
    IntentType.PRODUCT_INQUIRY: ["product_search", "product_detail"],
    IntentType.QUOTE: ["curtain_calc", "product_detail"],
    IntentType.AFTER_SALES: ["order_query", "after_sales_manage"],
    IntentType.KNOWLEDGE_FAQ: ["knowledge_search"],
    IntentType.SCHEDULED_TASK_MANAGE: ["scheduled_task_manage"],
    # AI 记忆对话式自助出口（issue #11079）：查看/清空本人偏好记忆
    IntentType.MEMORY_MANAGE: ["memory_manage"],
    IntentType.GREETING: [],
    IntentType.FAREWELL: [],
    IntentType.CAPABILITIES: [],
    # ⚠️ COMPLAINT **不再**推荐 `human_handoff`（用户裁定 2026-09-19：该工具已退场、
    # 模型不可达，见 app/tools/registry.py 的注册行注释）—— 指向一个拿不到的工具名
    # 就是「给模型一个按不动的出口」。投诉意图改由兜底/售后 skill 自行受理
    # （C 端走 aftersale_create 投诉工单；route action 仍可落到 handoff_offer 建议卡 ——
    #  该确定性节点**长期保留**：2026-09-26 用户裁定「保留现状，不删」撤回了
    #  2026-09-19 派生的「阶段二 = 完全删除」方向）。
    IntentType.COMPLAINT: [],
    IntentType.GENERAL: [],
    # 商家后台管理类意图
    IntentType.CUSTOMER_MANAGE: ["customer_manage"],
    IntentType.CUSTOMER_QUERY: ["customer_manage"],
    IntentType.EMPLOYEE_MANAGE: ["employee_manage"],
    IntentType.STAFF_MANAGE: ["employee_manage", "role_manage"],
    IntentType.ROLE_MANAGE: ["role_manage"],
    IntentType.PERMISSION_MANAGE: ["role_manage"],
    IntentType.SYSTEM_SETTINGS: ["settings_manage"],
    IntentType.AI_CONFIG: ["settings_manage"],
    IntentType.NOTIFICATION: ["notification_manage"],
    IntentType.DASHBOARD: ["dashboard_stats"],
    IntentType.STATISTICS: ["dashboard_stats"],
    IntentType.DATA_REPORT: ["dashboard_stats"],
    IntentType.FINANCE: ["finance_api"],
    IntentType.SESSION_MANAGE: ["session_manage"],
    IntentType.AFTER_SALES_CREATE: ["after_sales_manage"],
    IntentType.KNOWLEDGE_MANAGE: ["knowledge_manage"],
    IntentType.CATEGORY_MANAGE: ["category_manage"],
    IntentType.PROCESSING_MANAGE: ["processing_item_manage"],
}
