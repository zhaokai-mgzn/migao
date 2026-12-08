"""C 端取消未付款订单（issue #9693，父单 #9682）。

为什么单独成工具、不给 `customer_order_query` 加 action：查询是只读（READONLY），取消是写
（WRITE + 确认卡）；混在一个工具里会让「只读工具」在权限/审计面上变成可写，模型也更容易误调。
硬约束（缺一不可）：
- **仅本人**：先走 `/api/admin/agent/orders/mine`（后端强制按 `context.user_id` 过滤）定位订单；
- **仅未付款**：只有 `pending` 可取消；已付款/生产中/已完成 ⇒ 拒绝并引导售后；
- **幂等**：已 `cancelled` 直接返回成功，不重复 PATCH。
"""

import logging
from typing import Any, Dict, Optional

from app.tools.base import admin_api_failure, BaseTool, ToolContext, ToolResult
from app.utils.http_client import get_admin_api_client
from app.utils.log_sanitizer import LogSanitizer

logger = logging.getLogger(__name__)

#: 可取消的唯一状态（未付款）。支付/确认后一律走售后。
CANCELLABLE_STATUS = "pending"
#: 已取消（幂等成功，不重复写）。
CANCELLED_STATUS = "cancelled"
#: 一页最多 50（admin-api /mine 的上限）；未付款单是最近单，一页足够。
LOOKUP_PAGE_SIZE = 50


class CustomerOrderCancelTool(BaseTool):
    """取消未付款订单（**已按 2026-12-08 用户裁定退场**）。

    裁定原文：「顾客下单后不能取消，如果需要取消就走售后转人工取消」。
    退场形态照 `human_handoff`（文件留、注册去、名单同步 + 类上 `deprecated = True`）：
    静态守卫据此把它排除在「已注册 / 未注册死工具」闭环之外，模型侧不可达
    （不在任何 CUSTOMER_*_TOOLS、不在 KF 写工具白名单、不进默认注册表）。
    不要移除 `deprecated` —— 那会让守卫改判成「死工具」并把本类拉回注册闭环。
    """

    name = "customer_order_cancel"
    deprecated = True

    description = (
        "【触发】顾客要取消**未付款**订单（'取消订单''不要了''退掉'）时调用。"
        "【参数】order_no 必填（ORD- 开头，来自订单回执或 customer_order_query 结果）；"
        "cancel_reason 可选（顾客说的原因，原样记录）。"
        "【硬约束】仅本人（系统强制按登录用户过滤）且仅 pending（未付款）；"
        "已付款/生产中/已完成 ⇒ 拒绝并引导售后（不得谎称已取消）。"
        "【反例】已付款/生产中不要调本工具（走售后）；不要拿非本人订单号试探（/mine 已隔离）。"
        "【标注】WRITE — 取消前必须经顾客明确确认（确认卡），确认后一次调用完成。"
    )

    # 取消是写操作：与 order_create 同款，必须经确认卡后执行。
    requires_confirmation = True
    # 重试安全：重复取消会命中「已 cancelled ⇒ 幂等成功」分支，不会二次写。
    idempotent = True
    allowed_roles = ["customer"]
    # C 端 JWT 没有 permissions claim（与 customer_order_query 同款）：不声明权限码。
    required_permissions: list[str] = []

    parameters = {
        "type": "object",
        "properties": {
            "order_no": {
                "type": "string",
                "description": "要取消的订单号（ORD- 开头；必须是当前顾客自己的订单）",
            },
            "cancel_reason": {
                "type": "string",
                "description": "取消原因（可选，原样记录到订单 cancel_reason）",
            },
        },
        "required": ["order_no"],
    }

    # 写工具（非只读）：放在 parameters 之后是有意的 —— 写工具扫描按「parameters 到下一个
    # 顶层属性赋值」截块；parameters 若在类体末尾，块会延伸到 execute 里的 PATCH body 的
    # action 字段 ⇒ 被误判成「自带 action 参数」。
    read_only = False

    async def execute(
        self,
        context: ToolContext,
        order_no: Optional[str] = None,
        cancel_reason: Optional[str] = None,
        **kwargs: Any,
    ) -> ToolResult:
        if not self.check_permission(context):
            return ToolResult(
                success=False,
                error="权限不足",
                message="该操作仅限顾客本人使用",
                suggestion="如您是商家员工，请使用商家后台的订单管理功能",
            )

        if not str(context.user_id).strip() or str(context.user_id).strip() in ("internal-service", "dev_user"):
            return ToolResult(
                success=False,
                error="缺少用户标识",
                message="无法取消订单：缺少用户身份信息",
                suggestion="请重新登录后再试",
            )

        order_no = (order_no or "").strip()
        if not order_no:
            return ToolResult(
                success=False,
                error="缺少订单号",
                message="请告诉我您要取消的订单号（ORD- 开头）",
                suggestion="先调用 customer_order_query 查到订单号后再取消",
            )

        try:
            order = await self._find_my_order(context, order_no)
        except Exception as e:
            logger.error(
                f"[customer-order-cancel] lookup failed | tenant={context.tenant_id} "
                f"user={LogSanitizer.mask_phone(context.user_id)} error={type(e).__name__}: {e}",
                exc_info=True,
            )
            return ToolResult(
                success=False,
                error="tool_execution_failed",
                message="查询订单时出错，请稍后重试",
                suggestion="请稍后重试",
            )

        if order is None:
            # 不区分「不存在」与「不是你的单」：避免跨用户试探（与 /mine 的隔离口径一致）。
            return ToolResult(
                success=False,
                error="order_not_found",
                message=f"没找到订单 {order_no}，请核对订单号",
                suggestion="先调用 customer_order_query 查看您自己的订单，再用正确订单号取消",
            )

        status = str(order.get("status") or "").strip().lower()
        if status == CANCELLED_STATUS:
            # 幂等：已经取消过 ⇒ 直接成功，不再写一次。
            return ToolResult(
                success=True,
                data={"order_no": order_no, "status": CANCELLED_STATUS, "already_cancelled": True},
                message=f"订单 {order_no} 已经是取消状态，无需重复取消",
                summary=f"订单 {order_no} 已取消",
            )
        if status != CANCELLABLE_STATUS:
            return ToolResult(
                success=False,
                error="order_not_cancellable",
                message=(
                    f"订单 {order_no} 当前状态为「{status}」，已付款/已进入生产，不能直接取消；"
                    "请在微信客服发送「人工」联系售后处理"
                ),
                suggestion="已付款订单走售后（退换/退款），不要调用取消",
            )

        try:
            response = await get_admin_api_client().patch(
                f"/api/admin/agent/orders/{order_no}",
                json_data={"action": "cancel", "cancelReason": cancel_reason or "顾客取消（AI 代操作，待付款）"},
                tenant_id=context.tenant_id,
                user_id=context.user_id,
            )
        except Exception as e:
            logger.error(
                f"[customer-order-cancel] patch failed | tenant={context.tenant_id} "
                f"user={LogSanitizer.mask_phone(context.user_id)} order={order_no} "
                f"error={type(e).__name__}: {e}",
                exc_info=True,
            )
            return ToolResult(
                success=False,
                error="tool_execution_failed",
                message="取消订单时出错，请稍后重试",
                suggestion="请稍后重试，或发送「人工」联系售后",
            )

        if not response.get("success"):
            error_info = response.get("error", {})
            error_msg = error_info.get("message", "取消失败") if isinstance(error_info, dict) else str(error_info)
            logger.info(
                f"[customer-order-cancel] rejected | tenant={context.tenant_id} order={order_no} "
                f"error={error_msg}"
            )
            return admin_api_failure(
                response,
                error=error_msg,
                message=f"订单 {order_no} 取消失败：{error_msg}",
                suggestion="如订单已付款，请走售后处理",
            )

        return ToolResult(
            success=True,
            data={"order_no": order_no, "status": CANCELLED_STATUS},
            message=f"订单 {order_no} 已取消，未付款不会产生生产",
            summary=f"已取消订单 {order_no}",
        )

    async def _find_my_order(self, context: ToolContext, order_no: str) -> Optional[Dict[str, Any]]:
        """在「我的订单」里按订单号定位（后端强制按 user_id 过滤，天然防越权）。"""
        response = await get_admin_api_client().get(
            "/api/admin/agent/orders/mine",
            params={"page": 1, "size": LOOKUP_PAGE_SIZE},
            tenant_id=context.tenant_id,
            user_id=context.user_id,
        )
        if not response.get("success"):
            return None

        items = (response.get("data") or {}).get("items") or []
        for item in items:
            if not isinstance(item, dict):
                continue
            if str(item.get("orderNo") or item.get("order_no") or "").strip() == order_no:
                return item
        return None
