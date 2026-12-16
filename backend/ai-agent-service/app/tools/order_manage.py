"""
AI 智能客服系统 - 订单管理 Tool

执行订单管理操作。Agent BFF: 统一走 PATCH /api/admin/agent/orders/{id}。
ID 解析、ORD-xxx→UUID 转换由 Java Agent 端点负责。
"""

from typing import Any, Dict, Optional
from loguru import logger

from app.constants.order_status import AGENT_ORDER_STATUSES
from app.tools.base import (
    admin_api_failure, BaseTool, ToolContext, ToolResult, _denial_suggestion,
)
from app.utils.http_client import get_admin_api_client


VALID_ACTIONS = {"update_status", "update_logistics", "cancel", "confirm_payment", "refund"}

#: action → **额外**需要的权限码（单点映射，与 admin-api 各端点的 `@RequirePermission` 对齐）。
#: 只登记「与其余 action 不同」的那一个：退款是财务动作，表单路径 `OrderController` 用
#: `order:refund`；生意管家的 BFF 统一 PATCH 是**类级** `order:list` ⇒ 不在工具层按 action 复检，
#: 仅持 `order:list` 的商户员工（`customer_service`/`sales`/`finance`）就能借生意管家越权退款（#4148）。
ACTION_PERMISSIONS = {"refund": "order:refund"}


# 未绑定任何 skill（capability_boundary 的 write-boundary 保留清单）：模型不可达，
# 不要据此认为 B/C 端能办；如要恢复绑定，先过 capability_boundary 的探针与用例。
class OrderManageTool(BaseTool):
    """订单管理 Tool"""

    name = "order_manage"
    description = (
        "【触发】用户说'取消订单''退款''修改订单''标记发货''更新物流''确认支付'时调用。"
        "【参数】需要 action + order_id（订单 ID 或订单号 ORD-xxx）。"
        "update_logistics 必填 logistics_company + tracking_number；"
        "物流类型 logistics_type 可选 —— 用户明说「发物流 / 走专线」才传 logistics、明说「发快递」才传 express，"
        "没说就不传（不传 = 服务端保留原值，不要猜）。"
        "cancel/refund 是破坏性操作，必须二次确认。"
        "【反例】仅查看订单用 order_query。创建新订单用 order_create。"
        "【标注】WRITE|DESTRUCTIVE — 取消/退款前必须二次确认"
    )

    # 权限码（admin-api 目录）：issue #5246 起 `AgentOrderController.PATCH /{id}` 走**写码**
    # `order:update`（此前挂在读码 `order:list` 上 —— 只读持有者因此拿到写能力）；
    # **退款仍是 `order:refund`**，由 execute 里的 `ACTION_PERMISSIONS` 复检（同 `OrderController`）。
    required_permissions = ["order:update"]
    read_only = False
    destructive = True
    idempotent = False

    parameters = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["update_status", "update_logistics", "cancel", "confirm_payment", "refund"],
                "description": "操作类型。update_status(改状态)/update_logistics(发货填运单)/cancel(取消)/confirm_payment(确认支付)/refund(退款)",
            },
            "order_id": {
                "type": "string",
                "description": "订单 ID 或订单号（ORD-xxx）。支持 UUID / 订单号，服务端自动解析",
            },
            "status": {
                "type": "string",
                "enum": list(AGENT_ORDER_STATUSES),
                "description": "新状态（update_status 时必填）",
            },
            "logistics_company": {"type": "string", "description": "快递公司（update_logistics 时必填）"},
            "tracking_number": {"type": "string", "description": "运单号（update_logistics 时必填）"},
            # 物流类型（issue #8080）：与物流公司 / 运单号**并列的独立维度**（「发快递」还是「走物流专线」）。
            # 枚举只给两个登记值；**缺省不传** —— 写面语义是「显式才覆盖」，猜一个值就会把客户已记录的
            # 「物流专线」静默改成快递（这正是 #8070 之前商家行内发货的老毛病）。
            "logistics_type": {
                "type": "string",
                "enum": ["express", "logistics"],
                "description": (
                    "物流类型（update_logistics 时可选）：用户说「发物流 / 走专线」⇒ logistics（物流专线）；"
                    "说「发快递」⇒ express（快递）；**没说就不传**（不传 = 服务端保留原值，绝不猜）"
                ),
            },
            "cancel_reason": {"type": "string", "description": "取消原因（cancel 时可选）"},
            "refund_amount": {"type": "number", "description": "退款金额（refund 时可选）"},
            "refund_reason": {"type": "string", "description": "退款原因（refund 时可选）"},
        },
        "required": ["action", "order_id"],
    }

    async def execute(
        self,
        context: ToolContext,
        action: str,
        order_id: str,
        status: Optional[str] = None,
        logistics_company: Optional[str] = None,
        tracking_number: Optional[str] = None,
        logistics_type: Optional[str] = None,
        cancel_reason: Optional[str] = None,
        refund_amount: Optional[float] = None,
        refund_reason: Optional[str] = None,
    ) -> ToolResult:
        if not self.check_permission(context):
            return ToolResult(success=False,
                error="权限不足",
                message="您没有权限执行订单管理操作",
                suggestion="请改用只读查询（order_query）向用户提供订单信息；如需改单请先确认当前账号权限",
            )

        # 细粒度复检（与 employee_manage 同款两段式：粗筛 + action 级细粒度）——
        # 粗筛看**写码 `order:update`**（issue #5246 从读码拆出），而**退款**要 order:refund。
        # 缺省值必须跟粗筛码一致：写死 `order:list` 会让「只持读码」的岗位重新满足 action 级
        # 复检（拆码白拆）。建议文案复用 base 的权限拒绝措辞（单一来源：说清缺哪个码 +
        # 不要重试 + 管理后台开通路径），不另写一套话术。
        required = ACTION_PERMISSIONS.get(action, self.required_permissions[0])
        if "*" not in (context.permissions or []) and required not in (context.permissions or []):
            return ToolResult(success=False,
                error="权限不足",
                message=f"您没有权限执行该订单操作（缺少权限：{required}）",
                suggestion=_denial_suggestion(required),
                error_code="PERMISSION_DENIED",
            )

        if action not in VALID_ACTIONS:
            return ToolResult(
                success=False, error=f"无效的操作类型: {action}",
                message=f"不支持的操作类型，可选：{', '.join(VALID_ACTIONS)}",
                suggestion=f"请从 {', '.join(sorted(VALID_ACTIONS))} 中选择一个",
            )

        if not order_id:
            return ToolResult(
                success=False, error="缺少订单 ID",
                message="请提供订单 ID 或订单号（ORD-xxx）",
                suggestion="请先从订单列表或查询结果中获取订单号，格式如 ORD-20260718-0001",
            )

        try:
            return await self._execute_action(context, action, order_id, status,
                logistics_company, tracking_number, cancel_reason, refund_amount, refund_reason,
                logistics_type)
        except Exception as e:
            logger.error(f"Order manage error: action={action}, order_id={order_id}, error={e}", exc_info=True)
            return ToolResult(
                success=False, error="tool_execution_failed",
                message="订单操作失败，请稍后重试",
                suggestion="请稍后重试，如持续失败请联系技术支持",
            )

    async def _execute_action(self, context, action, order_id, status,
                               logistics_company, tracking_number, cancel_reason,
                               refund_amount, refund_reason, logistics_type=None) -> ToolResult:
        """统一通过 Agent PATCH 端点执行所有操作。ID 解析由 Java 负责。"""
        json_data: Dict[str, Any] = {"action": action}

        if action == "update_status":
            if not status:
                return ToolResult(success=False,
                    error="缺少状态参数",
                    message="更新状态时必须提供新状态（status）",
                    suggestion="缺少目标状态 status，请向用户确认要改成哪个状态后重试",
                )
            json_data["status"] = status
        elif action == "update_logistics":
            if not logistics_company:
                return ToolResult(success=False,
                    error="缺少快递公司",
                    message="请提供快递公司",
                    suggestion="缺少快递公司 logistics_company，请向用户询问快递公司名称后重试",
                )
            if not tracking_number:
                return ToolResult(success=False,
                    error="缺少运单号",
                    message="请提供运单号",
                    suggestion="缺少运单号 tracking_number，请向用户询问运单号后重试",
                )
            json_data["logisticsCompany"] = logistics_company
            json_data["trackingNumber"] = tracking_number
            # 物流类型（issue #8080）：**显式才传该键**。admin-api 的 `OrderLogisticsWriter` 口径是
            # 「新建写入、更新仅在显式非空时覆盖」⇒ 省略键 = 不动原值；这里若补一个 "express" 兜底，
            # 只改运单号就会把「物流专线」静默改成快递。
            if logistics_type:
                json_data["logisticsType"] = logistics_type
        elif action == "cancel":
            if cancel_reason:
                json_data["cancelReason"] = cancel_reason
        elif action == "refund":
            if refund_amount is not None:
                json_data["refundAmount"] = refund_amount
            if refund_reason:
                json_data["refundReason"] = refund_reason

        logger.info(f"[order_manage] Agent PATCH: id={order_id}, action={action}")
        client = get_admin_api_client()
        response = await client.patch(f"/api/admin/agent/orders/{order_id}",
            json_data=json_data, tenant_id=context.tenant_id, user_id=context.user_id)

        if not response.get("success"):
            error_info = response.get("error", {})
            error_msg = error_info.get("message", "操作失败") if isinstance(error_info, dict) else str(error_info)
            return admin_api_failure(response,
                error=error_msg,
                message=f"订单操作失败：{error_msg}",
                suggestion="请确认订单号/UUID 正确，或刷新订单列表获取最新的订单信息",
            )

        order_data = response.get("data", {})
        action_labels = {
            "update_status": f"订单状态已更新为「{status}」",
            "update_logistics": f"物流信息已更新：{logistics_company} {tracking_number}",
            "cancel": "订单已取消" + (f"，原因：{cancel_reason}" if cancel_reason else ""),
            "confirm_payment": "订单已确认支付",
            "refund": "订单退款已发起" + (f"，退款金额：{refund_amount}" if refund_amount is not None else ""),
        }

        logger.info(f"[order_manage] Agent {action} done: id={order_id}")
        return ToolResult(
            success=True,
            data={"order_id": order_id, "action": action, "result": order_data},
            message=action_labels.get(action, f"订单{action}操作成功"),
        )
