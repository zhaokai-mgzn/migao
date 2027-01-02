"""AI 记忆的对话式自助出口（issue #11079，纯本地 + 本人数据）。

## 为什么有这把工具

客户侧「生产设置 → AI 记忆」管理页已撤掉（用户裁定：长期记忆是默认能力，不要客户去页面
操作/查看）。个保法的查询权 / 删除权出口改为对话式：用户说「你记得我什么 / 清空我的记忆」，
由本工具在当前会话身份内完成。

## 安全边界（全部由执行上下文决定，模型参数改不了）

- **只碰当前租户 + 当前用户 + 当前端**：tenant_id / user_id 取自 `ToolContext`（服务端
  会话身份，不是工具参数）；agent_type 由 role 推导（C 端 role ∈ CUSTOMER_ONLY_ROLES →
  `xiaobu`，B 端员工 → `mibao`），与注入/写入的 agent_type 分流口径同一份。
- **清空必须确认**：`read_only=False` + `requires_confirmation=True`，`clear` 走
  `base_skill._requires_confirmation` 的确认门禁（`list` 在 `read_only_actions` 里免确认）。
- **失败不谎报**：读/删失败返回 `success=False`（「清空 0 条」不可被读成成功）。
- **纯本地**：直接调用 `UserMemoryManager`（记忆在本服务自己的库里），无 admin-api 调用点
  ⇒ 在 `tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `LOCAL_ONLY_TOOLS` 登记。

## 可达性

路由意图 `memory_manage` → `customer_order`（C 端）/ `staff`（B 端），工具只绑这两个
目的地 skill（不绑全量：需确认写工具要求每个绑定它的 skill 都绑 `interact`；C 端也不能绑
兜底 `customer_general` —— 需确认写工具会要求兜底进 CREATION_SKILL_NAMES，把用户锁在兜底里）。
"""

from typing import Dict

from loguru import logger

from app.memory.user_memory import UserMemoryManager
from app.tools.base import CUSTOMER_ONLY_ROLES, BaseTool, ToolContext, ToolResult

#: `action` 的两条分支（schema enum 由它派生 —— 见 test_tool_schema_contract_invariants）
VALID_ACTIONS = ("list", "clear")

#: 只读 action —— 免确认拦截（`base_skill._requires_confirmation` 直接读这个字段）
READ_ONLY_ACTIONS = frozenset({"list"})

#: 受控词表 key → 中文标签（与前端既有 `KEY_LABELS` 同源；键名不直接上屏）。
#: 未收录的 key 显示「偏好项」（词表受控，出现新 key 应补收录）。
KEY_LABELS: Dict[str, str] = {
    "curtain_style": "窗帘风格",
    "curtain_color": "颜色偏好",
    "shade_requirement": "遮光需求",
    "window_size": "常用尺寸",
    "curtain_length": "窗帘长度",
    "budget_range": "预算区间",
    "install_method": "安装方式",
    "processing_style": "加工偏好",
    "purchase_unit": "购买单位",
    "repurchase_intent": "复购意向",
    "fabric_preference": "面料偏好",
    "room_type": "房间类型",
    "frequent_function": "常用功能",
    "preferred_workflow": "操作顺序",
    "default_warehouse": "默认仓库",
    "processing_preference": "加工偏好",
    "shipping_preference": "发货偏好",
    "report_preference": "报表偏好",
    "staff_assignment_preference": "派工偏好",
    "product_category_focus": "经营品类",
    "notification_preference": "提醒偏好",
    "work_schedule": "工作时间",
}


class MemoryManageTool(BaseTool):
    """查看 / 清空当前用户自己的 AI 偏好记忆（纯本地）"""

    name = "memory_manage"
    description = (
        "【触发】用户要查看或清空 **AI 记住的关于我自己的偏好/长期记忆** 时调用："
        "『你记得我什么』『查看我的记忆』→ action=list；"
        "『忘掉/清空我的全部记忆（偏好）』→ action=clear。"
        "【参数】action：list=查看我保存的记忆（默认）/ clear=清空我保存的全部记忆。"
        "【确认】clear 属不可逆操作：必须先向用户说明会清空全部记忆并得到明确同意，"
        "系统还会要求确认卡（`interact(component=confirm)`）后才执行。"
        "【范围】只作用于当前用户本人、当前端的记忆；不涉他人、不跨租户。"
        "【反例】用户只是表达新偏好（如『我喜欢奶油风』）时不要调用本工具 —— 系统会自动记录。"
    )

    # 双端可用（C 端顾客 + B 端员工），数据范围由 ToolContext 身份决定
    allowed_roles = ["*"]
    # 纯本地：无 admin-api 调用点 ⇒ 没有可对账的权限码（不另立第二份授权表）
    required_permissions = []
    # 含 clear 写动作；list 是只读 action（免确认）
    read_only = False
    read_only_actions = READ_ONLY_ACTIONS
    requires_confirmation = True
    # 查看/清空均幂等（同样参数重复调用结果一致：清空两次仍是「没有记忆」）⇒ 可安全重试
    idempotent = True

    parameters = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "description": "list=查看我保存的记忆（默认）/ clear=清空我保存的全部记忆（需确认）",
                "enum": list(VALID_ACTIONS),
            },
        },
        "required": ["action"],
    }

    @staticmethod
    def _agent_type(context: ToolContext) -> str:
        """当前端（与写入/注入的 agent_type 分流同一口径：C 端 role → xiaobu，其余 → mibao）。"""
        return "xiaobu" if context.role in CUSTOMER_ONLY_ROLES else "mibao"

    async def execute(self, context: ToolContext, action: str = "list", **kwargs) -> ToolResult:
        if action not in VALID_ACTIONS:
            return ToolResult(
                success=False,
                error="invalid_action",
                message=f"不支持的操作：{action}",
                suggestion="action 只能是 list（查看）或 clear（清空）",
            )

        manager = UserMemoryManager()
        agent_type = self._agent_type(context)

        if action == "list":
            try:
                memories = await manager.get_all_memories(
                    context.tenant_id, context.user_id,
                    agent_type=agent_type, raise_on_error=True,
                )
            except Exception as e:  # noqa: BLE001 — 读失败必须显式失败，不得画成空态
                logger.warning(
                    "[memory-manage] list failed | tenant=%s user=%s agent=%s error=%s",
                    context.tenant_id, context.user_id, agent_type, e,
                )
                return ToolResult(
                    success=False,
                    error="memory_query_failed",
                    message="读取记忆失败，请稍后再试",
                    suggestion="如实告知用户暂时查不到记忆，不要编造「没有记忆」",
                )
            items = [
                {
                    "key": m.get("key", ""),
                    "label": KEY_LABELS.get(m.get("key", ""), "偏好项"),
                    "value": m.get("value", ""),
                }
                for m in memories
            ]
            if not items:
                summary = "你目前没有保存任何偏好记忆。"
            else:
                summary = "你目前保存了 %d 条记忆：%s" % (
                    len(items),
                    "；".join(f"{i['label']}：{i['value']}" for i in items),
                )
            return ToolResult(
                success=True,
                data={"count": len(items), "memories": items},
                message=summary,
                summary=summary,
            )

        # action == "clear"
        try:
            deleted = await manager.delete_all(
                context.tenant_id, context.user_id,
                agent_type=agent_type, raise_on_error=True,
            )
        except Exception as e:  # noqa: BLE001 — 删除失败不得报「已清空 0 条」
            logger.warning(
                "[memory-manage] clear failed | tenant=%s user=%s agent=%s error=%s",
                context.tenant_id, context.user_id, agent_type, e,
            )
            return ToolResult(
                success=False,
                error="memory_clear_failed",
                message="清空记忆失败，请稍后再试",
                suggestion="如实告知用户没有清空成功，不要声称已清空",
            )
        summary = f"已清空 {deleted} 条记忆。"
        return ToolResult(
            success=True,
            data={"deleted": deleted},
            message=summary,
            summary=summary,
        )
