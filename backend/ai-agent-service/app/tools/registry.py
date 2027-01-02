"""
AI 智能客服系统 - Tool 注册器

提供 Tool 的注册、管理和获取功能。
支持通过 contextvars 注入 ToolContext，让 LangChain Tool 能够调用实际的业务逻辑。
"""

import asyncio
import json
import time
import contextvars
from typing import Dict, List, Optional, Any, Type
from loguru import logger
from pydantic import BaseModel, Field, create_model

from app.tools.base import BaseTool, ToolContext, ToolResult, permission_denied
from app.tools.langchain_adapter import LangChainToolAdapter
from app.utils.http_client import AdminApiClient, get_admin_api_client
from app.utils.log_sanitizer import LogSanitizer

# 全局 ToolContext，用于在 LangChain Tool 执行时传递上下文
_current_tool_context: contextvars.ContextVar[Optional[ToolContext]] = contextvars.ContextVar(
    'current_tool_context', default=None
)


def set_tool_context(context: ToolContext) -> None:
    """设置当前请求的 Tool 执行上下文"""
    _current_tool_context.set(context)


def get_tool_context() -> Optional[ToolContext]:
    """获取当前请求的 Tool 执行上下文"""
    return _current_tool_context.get()


# ── 当前**执行域**：本轮模型真正能调用的工具集（issue #4017 / A5）──────────────
# 事实源只有一处：`base_skill.create_skill_registry(tool_names)` 造出的 skill 工具子集
#（同一份事实被 `get_langchain_tools()` 拿去告诉模型"你有哪些工具"）。存在理由：
# `validate_input` 的校验域是全局的（`_VALIDATION_RULES`），执行却是域相关的（skill 外工具
# 一律 `Tool not found`），两侧从不比对 ⇒ 域外目标校验返回 success=True → 落「已校验待执行」
# → 确认卡 → 点卡后 `Tool not found` → 空头承诺、订单永不落库（#3976）。
#
# 三态语义（适用域声明见 `ValidateInputTool.execute` 的域比对分支）：
#   · `frozenset[str]`：skill 回合，本轮可执行工具集；· `frozenset()`：**空域** ⇒ 任何目标都
#   不可执行 ⇒ `validate_input` fail-closed 全拒；· `None`：**无 skill 域**（`api/chat.py` /
#   `api/internal.py` 直调全局注册表、单测直调）⇒ 域即全局注册表（由已注册检查兜底）——
#   这是**可读的事实**（调用方不经 skill 回合），不是"读不到"。
# 作用域 = 当前 asyncio 任务上下文（与 `_current_tool_context` 同族）：每个 skill 回合都重新
# 登记，故同一任务里后一次执行总是看到本回合的域。
_current_tool_scope: contextvars.ContextVar[Optional[frozenset]] = contextvars.ContextVar(
    'current_tool_scope', default=None
)


def set_tool_scope(tool_names=None) -> None:
    """登记当前 skill 的可执行工具集（调用方：`base_skill.create_skill_registry`）。

    传 `None` 表示"无 skill 域"（非 skill 执行路径 / 测试隔离）。
    """
    _current_tool_scope.set(None if tool_names is None else frozenset(tool_names))


def get_tool_scope() -> Optional[frozenset]:
    """当前 skill 的可执行工具集；`None` = 无 skill 域（非 skill 回合）。"""
    return _current_tool_scope.get()


# ── 写操作审计落库（issue #4039）────────────────────────────────────────────
# 为什么走 HTTP 而不是直连 DB：本仓架构契约 = 工具层一律经 admin-api 访问数据
# （ai-agent-service 不持有 DB 凭据/租户会话上下文），审计表 audit_logs 在 admin-api 侧。
# 端点路径以**字面量**写在调用点（`tests/test_tool_payload_backend_contract.py` 的
# 「payload 调用点必须静态归属到端点」门禁要求可静态渲染，常量会让调用点脱离射程）。
# audit_logs.resource_type：把「AI 工具写操作」与人工表单审计（product/order/briefing_config 等）区分开
_WRITE_AUDIT_RESOURCE_TYPE = "agent_tool"
# 审计上报的硬上限（秒）：http_client 默认 25s ⇒ admin-api 挂住会把写路径一起拖住。
# fail-open 只有在**有界**时才有意义：宁可丢一行审计，也不能让商户等 25s 才下完单。
# ⚠️ 口径由 issue #4071 裁定为**保持有界 fail-open**（不做 fail-closed：后者会新增一条业务写
# 失败面，且与「审计是旁路」的既有口径冲突）。本常量即「有界」的可判定判据（红证见
# tests/test_write_audit_action_semantics.py）。
_WRITE_AUDIT_TIMEOUT_S = 3.0

# ── `audit_logs.action` 的语义 = **动词**（issue #4071 裁定 ①）────────────────
# 现状病灶：`action` 里放**工具名** + `resource_type='agent_tool'` ⇒ **同一列两种语义**，
# 查询/报表侧必须知道「action 的含义取决于 resource_type」这条隐式规则 ——
# 正是本仓库反复批判的「同一概念两个来源」形态。
# 收敛后：`action` 只放动作（create/update/delete/toggle_status/confirm_payment…），
# 工具名另置 `audit_logs.tool_name`（迁移 V52）。
#
# 动作来源两档（**顺序固定**，不得颠倒）：
#   ① 工具调用的 `action` 参数 —— 权威（它就是本次调用的动作语义）；
#   ② 无 `action` 参数的工具 ⇒ 查下表兜底。**禁止用工具名当动词**（本条的全部分量所在）。
# 下表是**显式映射**：工具集里 read_only=False 且无 `action` 参数的工具必须逐条在此登记，
# 漏登记 ⇒ tests/test_write_audit_action_semantics.py 红（该测试按源码解析工具集，与实现单一源比对）。
_NO_ACTION_PARAM_TOOL_ACTION: Dict[str, str] = {
    # 单一动作工具（自身即「做什么」）
    "order_create": "create",
    # C 端未付款取消（issue #9693）：单一动作 = 取消，无 `action` 参数。
    "customer_order_cancel": "cancel",
    "aftersale_create": "create",
    "product_update": "update",
    "sku_update": "update",
    # 算料配置变更（issue #7514）：单一动作 = 改配置里点名的键，无 `action` 参数。
    "craft_calc_config_update": "update",
    # human_handoff 建的是**投诉工单**（description：「自动创建投诉工单 → 通知管理员」）
    # ⚠️ 该工具**已按用户裁定退场（模型不可达，见 `create_default_registry` 的注册行注释）**，
    #    但本条目**保留**：本表的判据口径是「源码里 `read_only = False` 的工具」
    #    （`tests/test_write_audit_action_semantics.py::_write_tools` 按**文件**扫，不按注册表）
    #    ⇒ 工具类文件在、映射就必须在（删掉它只会把一条判据换成另一条红）。
    #    工具类与后端能力**均属有意保留**（2026-09-26 用户裁定「保留现状，不删」，
    #    撤回了 2026-09-19 派生的「阶段二 = 完全删除」方向）⇒ 本条目**长期有效**。
    "human_handoff": "create",
    # processing_order_generate 语义是「批量生成加工单」（description【语义】），
    # 不是 create —— 与 processing_item_manage 的 create_processing_item 区分开
    "processing_order_generate": "generate",
}


# 派生不出动作时的 `action` 落库哨兵（**不是**工具名，也不是合法动词）——只为不违反 NOT NULL。
_UNMAPPED_ACTION_SENTINEL = "(unmapped)"


def derive_audit_action(tool_name: str, params: Optional[Dict[str, Any]]) -> Optional[str]:
    """派生本次写调用的**动作动词**（`audit_logs.action`，issue #4071 裁定 ①）。

    ① 工具调用的 `action` 参数优先（如 order_manage 的 confirm_payment / employee_manage 的
       toggle_status）—— 它就是动作语义本身；
    ② 无 `action` 参数的工具查 `_NO_ACTION_PARAM_TOOL_ACTION`。

    两档都取不到 ⇒ 返回 `None`（**绝不回退成工具名**：那正是本函数要消灭的形态）。
    调用方 `audit_write_tool` 对该形态打 `[AUDIT] ACTION_UNMAPPED`（可观测），
    `action` 落哨兵值以免违反 `audit_logs.action NOT NULL`；
    「哪个工具漏登记」由 `tests/test_write_audit_action_semantics.py` 在 L0 层拦下。
    """
    raw = (params or {}).get("action")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return _NO_ACTION_PARAM_TOOL_ACTION.get(tool_name)


def desensitize_params(params: Dict[str, Any]) -> Dict[str, str]:
    """参数脱敏（PII 纪律**单点实现**）：只保留字段名与类型占位，绝不带真实值。

    手机号/地址/姓名等真实值一旦进日志或 `audit_logs.action_details`，就是不可撤销的
    PII 泄露（多租户 SaaS 的合规问题）。故这里是唯一实现，调用方不得各写一份。

    ⚠️ 本函数**只管 `action_details.params`**（形状面）。**改价真值**另走独立键
    `action_details.priceChange`（见 `price_change_facts`，issue #5388）——
    不是本函数的例外，而是**另一个键**：混进来看似省事，实则让「同一键的值有时是真值、
    有时是占位」变成新的隐式规则（本仓反复批判的形态）。
    """
    return {k: f"<{type(v).__name__}>" for k, v in (params or {}).items()}


# ── 改价真值（issue #5388）：审计日志 = 改价流水源 ──────────────────────────────
# 为什么需要它：裁定 C 的判据（改价幅度 = |price - before_price| / before_price）要求审计行里
# **有这两个数**，而 `params` 按 PII 纪律只能是类型占位（上面那个函数）——
# ⇒ 真值走**独立键**，只对改价类工具发。
#
# 为什么价格/商品标识可以留真值：`desensitize_params` 防的是 **PII**（phone/address/name）；
# 价格、商品 id、颜色、门幅是**经营事实**，且工具自己本来就把改前价打进 loguru
# （`app/tools/product_update.py` 的 `logger.info(... 改前价={before_price})`）。
# 记账面同理：`audit_logs.resource_id/resource_name` 对 AI 工具调用**恒为 null**
# （`AgentAuditLogController.record` 传 null）⇒ 不留商品标识就连「哪个商品被改价」都无从取证。
#
# 🔴 登记面是**判据**（`tests/test_write_audit_persistence.py` 的元守卫，§23 G1/G2）；
# ⚠️ 射程按「**会改价的路径**」收口（issue #5411 定的，不是「声明 `price` 的工具」）：
# 本仓库为此栽过两次 —— ① `before_price` 口径漏掉 `product_manage`（#5388 修）；
# ② `price` 键口径漏掉**批量改价**（它的 schema 里没有 `price` 键，价格面在 `batch_type` /
# `field` 的 **enum 取值**里）⇒ 元守卫现在认「键 ∪ enum 取值」，并**按取数面**分类登记。
#
# 取数面 id（新面要在这里加，并同步 Java 装配层 + 元守卫的 `PRICE_EVIDENCE_SOURCES`）。
PRICE_EVIDENCE_AUDIT = "audit_price_change"
PRICE_EVIDENCE_BATCH_ITEMS = "batch_items"

#: 🔴 **凡会改价的路径必须在此登记**（未登记即红）：值是它「改前 / 改后」的**取数面**。
PRICE_EVIDENCE_PATHS = {
    "product_update": PRICE_EVIDENCE_AUDIT,
    "sku_update": PRICE_EVIDENCE_AUDIT,
    # 批量改价（#5411）：执行时参数只有 `batch_id` ⇒ 审计行里**没有价格可落**（`priceChange` 空）；
    # 改前/改后落在批次明细 `agent_batch_items.old_value / new_value`（迁移 V127）——
    # 那张表**不是 fail-open** 旁路：撤销依据不允许丢行 ⇒ 它比审计腿更适合当批量改价的真值源。
    "product_batch_update": PRICE_EVIDENCE_BATCH_ITEMS,
}

#: **审计腿**的改价工具（**派生**，不手抄第二份）—— `price_change_facts` 只对它们发 `priceChange`。
#: ⚠️ 判据是 **`price`**（会不会改价），**不是** `before_price`：复核实测 `product_manage`
#: 也能改 `basePrice` 却**没有** before_price 预览约束（#5303 只覆盖 product_update / sku_update）
#: ⇒ 旧前提「声明 before_price ⟺ 会改价」**已被证伪**（它会静默放行一条真实的改价路径）。
#: 批量改价**不在此列**：它没有 `price` 入参 ⇒ 混进来会让「审计里有改价真值」变成一句假话。
_PRICE_CHANGE_TOOLS = frozenset(
    name for name, source in PRICE_EVIDENCE_PATHS.items() if source == PRICE_EVIDENCE_AUDIT)

#: **显式豁免**的改价路径（例外台账，只许缩短 —— §23 G2 燃尽靶；冻结基线在元守卫里）。
#: 每条硬约束（元守卫逐条判）：① `reason` + `issue` 不许留白；② **活体**（工具侧「改前价仍不可得」
#: ／ HTTP 侧「锚点仍在且仍不写 agent_tool 审计」，过期 ⇒ 红）；
#: ③ 必须在引擎 `price_change_over.caveats` 里**被点名**（`caveat_token`，缺口不许只活在代码注释里）。
_UNTRACKED_PRICE_PATHS = {
    "product_manage": {
        "kind": "tool",
        # 也能改 basePrice（`_update_product` 里 `json_data["basePrice"] = price`），但无 before_price
        # 预览约束 ⇒ **改前价不可得** ⇒ 幅度不可判定（活体判据：schema 里的改前值词汇必须仍为空）
        "reason": "能改 basePrice，但改前价不可得（无 before_price 预览约束 ⇒ 幅度不可判定）",
        "issue": "#5388",
        "caveat_token": "product_manage",
    },
    "http:admin-web-product-edit": {
        "kind": "http",
        # 路径维度（issue #5411 判据 4）：**不经 Agent** 的改价路径 ⇒ 本项取数面结构上覆盖不到。
        # 显式登记为豁免 + 理由 + 归属面；它进了取数面（在该路径上写了 agent_tool 审计）⇒ 红。
        "reason": "后台页面直接改价（PUT /api/admin/products/{id}）不经 Agent ⇒ 不写 agent_tool 审计；"
                  "归属面 = 服务端商品编辑路径，要纳入需在那条路径上补审计",
        "issue": "#5411",
        "caveat_token": "后台页面直接改价",
        "alive_anchor": (
            "backend/admin-api/src/main/java/com/migao/admin/controller/ProductController.java",
            "public ApiResponse<ProductResponse> updateProduct("),
    },
}

#: 逐条改价的字段白名单（**加法即登记**：新增字段要在这里 + 快照契约同步）
_PRICE_CHANGE_FACT_KEYS = ("price", "before_price", "product_id", "color", "door_width")


def price_change_facts(tool_name: str, params: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """改价类工具的**价格事实**（→ `audit_logs.action_details.priceChange`）；非改价工具 ⇒ `None`。

    只取白名单里的键，且**丢弃 `None`**（没传的字段不出现在取证材料里 —— 与 `params` 的
    「键在值在」不同：那里键名本身就是脱敏后的形状证据）。
    """
    if tool_name not in _PRICE_CHANGE_TOOLS:
        return None
    source = params or {}
    facts = {key: source[key] for key in _PRICE_CHANGE_FACT_KEYS
             if key in source and source[key] is not None}
    return facts or None


async def audit_write_tool(
    tool_name: str,
    context: ToolContext,
    params: Dict[str, Any],
    success: bool,
    duration_ms: float,
) -> bool:
    """把一次写工具调用落进 admin-api 的 audit_logs（成功/失败/异常都必须留痕）。

    Args:
        tool_name: 工具名 → `audit_logs.tool_name`（**不再**进 `action`，issue #4071 裁定 ①）
        context: 执行上下文；`tenant_id`/`user_id` 经请求头透传（**不放 body**：
            服务端以认证上下文为准，body 无从伪造身份）
        params: **原始**参数 —— 本函数内部脱敏，调用方无从漏脱敏；
            同时是动作派生的输入（`params["action"]` 优先，见 `derive_audit_action`）
        success: 执行是否成功（`success=false` 同样落库：尝试过但失败也要可追溯）
        duration_ms: 耗时（毫秒）

    Returns:
        bool: 是否落库成功。False ⇒ 已打 `[AUDIT] PERSIST_FAILED` 警告（可观测），
        但**不阻断**业务写操作 —— 审计不是业务护栏，端点故障时宁可丢审计行也不能让
        商户下不了单。口径由 issue #4071 裁定为**有界 fail-open**（3s 硬上限，
        `_WRITE_AUDIT_TIMEOUT_S`），**不做 fail-closed**。
    """
    action = derive_audit_action(tool_name, params)
    if action is None:
        # 不猜、不用工具名兜底：显式留痕 + 落哨兵，让「漏登记」自己现形
        action = _UNMAPPED_ACTION_SENTINEL
        logger.warning(
            f"[AUDIT] ACTION_UNMAPPED tool={tool_name} —— 该工具无 `action` 参数且未登记"
            f" `_NO_ACTION_PARAM_TOOL_ACTION`；action 落哨兵 {_UNMAPPED_ACTION_SENTINEL}。"
            f"修复：在 registry._NO_ACTION_PARAM_TOOL_ACTION 补该工具的动词"
        )
    try:
        client = get_admin_api_client()
        action_details: Dict[str, Any] = {
            # ⚠️ 重复 `action` 是**有意**的：`action` 列在迁移 V52 里被回填为
            # 「动词」，而回填只能从 `action_details->>'action'` 派生 ——
            # 新行带上它，回填规则才对**新行**同样成立（否则 V52 的注释
            # 「新写入方已直接写 action」与回填语句的射程不一致）。
            # 唯一事实源仍是 `derive_audit_action` 的返回值（上方 action 变量）。
            "action": action,
            "params": desensitize_params(params),
            "success": success,
            "durationMs": round(duration_ms, 1),
            "role": context.role,
            "sessionId": context.session_id,
        }
        # 改价类工具另发**价格事实**（issue #5388）：真值只走这个独立键，`params` 的形状面
        # 一字不动 ⇒ 既有 PII 判据（只记类型占位）与「改价幅度可判定」同时成立。
        _price_facts = price_change_facts(tool_name, params)
        if _price_facts:
            action_details["priceChange"] = _price_facts
        resp = await asyncio.wait_for(
            client.post(
                "/api/admin/agent/audit-logs",
                json_data={
                    "action": action,
                    "toolName": tool_name,
                    "resourceType": _WRITE_AUDIT_RESOURCE_TYPE,
                    "actionDetails": action_details,
                },
                tenant_id=context.tenant_id,
                user_id=context.user_id,
            ),
            timeout=_WRITE_AUDIT_TIMEOUT_S,
        )
        if not (isinstance(resp, dict) and resp.get("success") is True):
            raise RuntimeError(f"audit endpoint rejected: {resp}")
        return True
    except Exception as e:
        # ⚠️ 本 except 自身绝不能再抛（fail-open 的最后一道）：`context` 可能是 None
        # （既有单测 `_execute_tool_safe(tool, args, None, state)` 就是这种形态），
        # 直接取属性会让「审计失败」升级成「工具执行失败」。
        logger.warning(
            f"[AUDIT] PERSIST_FAILED tool={tool_name} "
            f"tenant={getattr(context, 'tenant_id', None)} "
            f"user={getattr(context, 'user_id', None)} error={type(e).__name__}: {e} | "
            f"suggestion=检查 admin-api 存活与 POST /api/admin/agent/audit-logs 的 Service Token/租户上下文"
        )
        return False


class ToolRegistry:
    """Tool 注册器
    
    管理所有可用的 Tool，提供注册、获取和 LangChain 兼容接口。
    
    使用示例：
        registry = ToolRegistry()
        registry.register(ProductSearchTool())
        
        # 获取 Tool
        tool = registry.get_tool("product_search")
        
        # 获取所有 Tool
        tools = registry.get_all_tools()
        
        # 获取 LangChain 兼容格式
        langchain_tools = registry.get_langchain_tools()
    """
    
    def __init__(self):
        """初始化 Tool 注册器"""
        self._tools: Dict[str, BaseTool] = {}
        self._admin_api_client: Optional[AdminApiClient] = None
    
    def register(self, tool: BaseTool) -> "ToolRegistry":
        """注册 Tool
        
        Args:
            tool: Tool 实例
            
        Returns:
            ToolRegistry: 支持链式调用
            
        Raises:
            ValueError: 如果 Tool 名称已存在
        """
        if tool.name in self._tools:
            logger.warning(f"Tool '{tool.name}' already registered, overwriting")
        
        self._tools[tool.name] = tool
        logger.info(f"Tool registered: {tool.name}")
        return self
    
    def unregister(self, name: str) -> bool:
        """注销 Tool
        
        Args:
            name: Tool 名称
            
        Returns:
            bool: 是否成功注销
        """
        if name in self._tools:
            del self._tools[name]
            logger.info(f"Tool unregistered: {name}")
            return True
        return False
    
    def get_tool(self, name: str) -> Optional[BaseTool]:
        """获取 Tool
        
        Args:
            name: Tool 名称
            
        Returns:
            Optional[BaseTool]: Tool 实例或 None
        """
        return self._tools.get(name)
    
    def get_all_tools(self) -> List[BaseTool]:
        """获取所有已注册的 Tool
        
        Returns:
            List[BaseTool]: Tool 列表
        """
        return list(self._tools.values())
    
    def get_tool_names(self) -> List[str]:
        """获取所有 Tool 名称
        
        Returns:
            List[str]: Tool 名称列表
        """
        return list(self._tools.keys())
    
    def has_tool(self, name: str) -> bool:
        """检查 Tool 是否存在
        
        Args:
            name: Tool 名称
            
        Returns:
            bool: 是否存在
        """
        return name in self._tools
    
    def get_schemas(self) -> List[Dict[str, Any]]:
        """获取所有 Tool 的 JSON Schema
        
        Returns:
            List[Dict]: OpenAI function schema 列表
        """
        return [tool.get_schema() for tool in self._tools.values()]
    
    def get_tools_description(self) -> str:
        """获取 Tool 描述文本
        
        用于生成系统提示词中的 Tool 说明。
        
        Returns:
            str: Tool 描述文本
        """
        if not self._tools:
            return "暂无可用工具"
        
        descriptions = []
        for name, tool in self._tools.items():
            descriptions.append(f"- {name}: {tool.description}")
        
        return "\n".join(descriptions)
    
    def get_langchain_tools(self) -> List[Any]:
        """获取 LangChain 兼容的 Tool 列表
        
        每个 LangChain Tool 通过 contextvars 获取 ToolContext，
        实际调用对应 BaseTool 的 execute 方法。
        
        Returns:
            List: LangChain Tool 列表
        """
        langchain_tools = []
        for tool in self._tools.values():
            lc_tool = LangChainToolAdapter.create_langchain_tool(
                tool=tool,
                get_context_func=get_tool_context,
            )
            langchain_tools.append(lc_tool)
        
        return langchain_tools
    
    @staticmethod
    def _build_args_schema(tool: BaseTool) -> Optional[Type[BaseModel]]:
        """从 Tool 的 parameters JSON Schema 动态生成 Pydantic 模型

        **实现单点来源**（issue #4080）：生成逻辑在 `app.tools.base.build_args_schema()`，
        本方法只做转接（此处曾是三份副本之一）。

        Args:
            tool: 原始 Tool

        Returns:
            Optional[Type[BaseModel]]: Pydantic 模型类，用作 args_schema
        """
        from app.tools.base import build_args_schema
        return build_args_schema(tool.name, tool.parameters)

    def _create_langchain_tool(self, tool: BaseTool) -> Any:
        """创建 LangChain Tool（已废弃，使用 LangChainToolAdapter）
        
        Args:
            tool: 原始 Tool
            
        Returns:
            StructuredTool: LangChain Tool
        """
        return LangChainToolAdapter.create_langchain_tool(
            tool=tool,
            get_context_func=get_tool_context,
        )
    
    async def execute_tool(
        self,
        name: str,
        context: ToolContext,
        **kwargs,
    ) -> ToolResult:
        """执行指定 Tool
        
        Args:
            name: Tool 名称
            context: Tool 执行上下文
            **kwargs: Tool 参数
            
        Returns:
            ToolResult: 执行结果
            
        Raises:
            ValueError: 如果 Tool 不存在
        """
        tool = self.get_tool(name)
        if not tool:
            logger.warning(f"[tool-registry] Tool not found: {name}")
            return ToolResult(
                success=False,
                error=f"Tool '{name}' not found",
                message=f"未知工具：{name}",
                suggestion="该工具名不在可用工具列表中，请从当前技能可用的工具里重新选择，不要臆造工具名",
            )
        
        # 权限检查 —— 拒绝走**共享构造点**（issue #4147 G2）：改前这里不带 `error_code`
        # ⇒ `_self_correct_retry` 的非重试闸门读不到码，幂等工具被拿去做参数改写重放。
        # 文案逐字保留（`.github/cases/registry.yml` 登记了「权限不足→Permission denied」）。
        if not tool.check_permission(context):
            logger.info(f"[tool-registry] Permission denied: {name} | tenant={context.tenant_id} role={context.role if hasattr(context, 'role') else 'unknown'}")
            return permission_denied(
                error="Permission denied",
                message="您没有权限使用该功能",
                suggestion="当前账号无该工具权限，请改用只读查询或请用户联系管理员开通权限",
            )
        
        # 入参契约校验（issue #4080 T2）：判据本体在 `BaseTool.validate_args`（单一来源），
        # 此处是**第二个共享消费点**（与 `base_skill._execute_tool_safe` 同一条）。
        # 只认 `ToolResult` 实例（MagicMock 替身会自动变出 Mock ⇒ 不得当成契约失败而误拦）
        _contract_failure = tool.validate_args(kwargs)
        if isinstance(_contract_failure, ToolResult):
            return _contract_failure

        # 写操作审计日志：记录所有非只读操作的用户/参数/结果
        # 参数脱敏：仅记录结构化字段名，不记录值（避免 phone/address/name 等 PII 入日志）
        is_write = not tool.read_only
        if is_write:
            safe_params = desensitize_params(kwargs)
            logger.info(
                f"[AUDIT] WRITE tool={name} "
                f"tenant={context.tenant_id} user={context.user_id} "
                f"role={context.role} session={context.session_id} "
                f"params={json.dumps(safe_params, ensure_ascii=False)}"
            )

        start = time.time()
        try:
            logger.info(f"[tool-registry] Executing: {name} | tenant={context.tenant_id}")
            result = await tool.execute(context, **kwargs)
            duration_ms = (time.time() - start) * 1000
            status = "OK" if result.success else "FAIL"
            if is_write:
                logger.info(
                    f"[AUDIT] WRITE_RESULT tool={name} "
                    f"tenant={context.tenant_id} user={context.user_id} "
                    f"success={result.success} duration={duration_ms:.1f}ms"
                )
                # 落库（issue #4039）：此前审计只进 loguru ⇒ audit_logs 0 行、写操作不可追溯
                await audit_write_tool(name, context, kwargs, result.success, duration_ms)
            else:
                logger.info(f"[tool-registry] Completed: {name} | success={result.success} duration={duration_ms:.1f}ms | tenant={context.tenant_id}")
            return result
        except Exception as e:
            # 记录详细错误信息到日志（包含租户上下文便于排查）
            logger.error(
                f"[tool-registry] Failed: {name} | tenant={context.tenant_id} error={type(e).__name__}: {e}",
                exc_info=True,
            )
            if is_write:
                # 异常路径同样留痕（否则「尝试过但失败」不可追溯）
                await audit_write_tool(name, context, kwargs, False, (time.time() - start) * 1000)
            # 返回泛化错误，不暴露内部细节
            return ToolResult(
                success=False,
                error="tool_execution_failed",
                message="工具执行失败，请稍后重试",
                suggestion="请稍后重试；若持续失败，请改用其它可用工具完成用户诉求，必要时转人工",
            )
    
    def clear(self):
        """清空所有 Tool"""
        self._tools.clear()
        logger.info("Tool registry cleared")
    
    def __len__(self) -> int:
        """返回 Tool 数量"""
        return len(self._tools)
    
    def __contains__(self, name: str) -> bool:
        """检查是否包含指定 Tool"""
        return name in self._tools
    
    def __repr__(self) -> str:
        return f"ToolRegistry(tools={list(self._tools.keys())})"


# 全局注册器实例
_registry_instance: Optional[ToolRegistry] = None


def get_tool_registry() -> ToolRegistry:
    """获取全局 ToolRegistry 实例（单例模式）
    
    Returns:
        ToolRegistry: Tool 注册器实例（包含默认 Tools）
    """
    global _registry_instance
    if _registry_instance is None:
        _registry_instance = create_default_registry()
    return _registry_instance


def reset_tool_registry():
    """重置全局注册器实例（用于测试）"""
    global _registry_instance
    _registry_instance = None


def create_default_registry() -> ToolRegistry:
    """创建并注册所有默认 Tool
    
    注册以下 Tool：
    - product_search: 商品搜索
    - product_detail: 商品详情
    - knowledge_search: 知识卡片检索（本店已发布知识，LLM WIKI）
    - order_query: 订单查询
    - order_manage: 订单管理
    - order_create: 订单创建
    - product_manage: 商品管理
    - inventory_manage: 库存管理
    - processing_item_query: 加工项查询
    - customer_manage: 客户管理
    - employee_manage: 员工管理
    - role_manage: 角色管理
    - dashboard_stats: 经营数据看板
    - sales_attribution: 商品归因（按商品聚合两窗口销售额，给涨跌 Top N）
    - after_sales_manage: 售后管理
    - knowledge_manage: 知识库管理
    - notification_manage: 通知管理
    - settings_manage: 系统设置
    - session_manage: 客服会话管理
    - category_manage: 商品分类管理
    - processing_item_manage: 加工项管理
    - production_progress_query: 生产进度查询（双端只读，issue #3996；按 persona 绑定见 skills/*_TOOLS）
    - piecework_query: 计件查询（仅 B 端，issue #3996；不对顾客开放）
    - production_worklog_query: 加工单过程明细查询（仅 B 端，issue #4201；工序实例 + 报工明细）
    
    Returns:
        ToolRegistry: 配置好的注册器
    """
    from app.tools.product_search import ProductSearchTool
    from app.tools.product_detail import ProductDetailTool
    # 营销海报（issue #7351）：商品事实 + 操作员确认的文案 → 海报卡载荷（纯只读）
    from app.tools.marketing_poster import MarketingPosterTool
    # 商品图生成（issue #7541）：样图（商品主图）→ 图生图 → 商品图卡载荷（纯只读，不落库）
    from app.tools.product_image_generate import ProductImageGenerateTool
    from app.tools.knowledge_search import KnowledgeSearchTool
    from app.tools.order_query import OrderQueryTool
    from app.tools.customer_order_query import CustomerOrderQueryTool
    # 取消未付款订单工具**不注册**（2026-12-08 用户裁定：「顾客下单后不能取消，如果需要取消
    # 就走售后转人工取消」）—— 工具类文件保留（直测类单测仍跑），但默认注册表不含它
    # ⇒ 任何 persona 的 `get_schema()` 都拿不到它 ⇒ 模型不可达。
    # 处置形态照 human_handoff 退场（文件留、注册去、名单同步）。
    # 反回退判据：backend/ai-agent-service/tests/test_c_end_no_self_cancel.py
    # from app.tools.customer_order_cancel import CustomerOrderCancelTool
    # 收货地址查询已收敛为 CustomerOrderQueryTool 的 recent_address action（issue #8726）：
    # 同一端点 /agent/orders/mine + 同角色 + 同强制用户过滤 ⇒ 不保留第二个工具名。
    from app.tools.order_manage import OrderManageTool
    from app.tools.order_create import OrderCreateTool
    # 加工单工具**恢复注册**（issue #4196：用户裁定反转 #3917 的「暂不接入」决策）。
    # #3917 下线期间本处三行 import 以注释留恢复路径，现按该路径恢复；
    # 概念区分口径不退场（见 order_skill.py 与 prompts/order.md 的防混淆守则）：
    # 仍**不得**用加工项查询/目录冒充加工单、不得编造加工单数据。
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
    # 商品归因（issue #8157）：只读；权限码 = 订单列表读面 `order:list`（与端点同码）。
    # 可达性由 persona 的 skill 工具集决定（生意管家 order；C 端一律不绑）。
    from app.tools.sales_attribution import SalesAttributionTool
    from app.tools.finance_api import FinanceApiTool
    from app.tools.after_sales_manage import AfterSalesManageTool
    from app.tools.aftersale_create import AftersaleCreateTool
    from app.tools.aftersale_query import AftersaleQueryTool
    # 转人工工具**不注册**（用户裁定 2026-09-19：「不应该存在 human_handoff 这种东西，
    # 以后全是 AI 来判断」）—— 工具类文件保留（兼容存量数据 + 直测类单测仍跑），
    # 但**默认注册表不含它** ⇒ 任何 persona 的 `get_schema()` 都拿不到它 ⇒ 模型不可达。
    # 处置形态参照 issue #3917 当年对 `processing_order_*` 的处理（文件留、注册去、
    # 名单同步）——注：加工单已按 issue #4196 恢复注册，本行只借其**处置形态**，不指现状。
    # 反回退判据：tests/unit_ci_workflows/test_human_handoff_retired.py
    # from app.tools.human_handoff import HumanHandoffTool
    # [RAG 禁用] from app.tools.knowledge_manage import KnowledgeManageTool
    from app.tools.notification_manage import NotificationManageTool
    from app.tools.settings_manage import SettingsManageTool
    from app.tools.session_manage import SessionManageTool
    from app.tools.category_manage import CategoryManageTool
    from app.tools.processing_item_manage import ProcessingItemManageTool
    from app.tools.product_update import ProductUpdateTool
    from app.tools.product_batch_update import ProductBatchUpdateTool
    from app.tools.scheduled_task_manage import ScheduledTaskManageTool
    from app.tools.sku_update import SkuUpdateTool
    from app.tools.interact import InteractTool  # noqa: F401 保留以备将来使用
    from app.tools.validate_input import ValidateInputTool
    from app.tools.curtain_calc import CurtainCalcTool
    from app.tools.production_progress_query import ProductionProgressQueryTool
    from app.tools.piecework_query import PieceworkQueryTool
    from app.tools.production_worklog_query import ProductionWorklogQueryTool
    from app.tools.payment_qrcode_query import PaymentQrcodeQueryTool
    from app.tools.batch_stock_query import BatchStockQueryTool
    # B 端只读模块覆盖（issue #5247）：库存台账 / 入库单·批次 / 工序库·路线 / 经营日报 / 算料配置。
    # 五个都是**纯只读**工具（`read_only=True`），端点与权限码逐条写在各文件头部注释里。
    from app.tools.stock_ledger_query import StockLedgerQueryTool
    from app.tools.inbound_order_query import InboundOrderQueryTool
    from app.tools.operation_catalog_query import OperationCatalogQueryTool
    from app.tools.briefing_query import BriefingQueryTool
    from app.tools.craft_calc_config_query import CraftCalcConfigQueryTool
    # 算料配置**写面**（issue #7514，用户 2026-10-23 裁定「生意管家要能支持算料配置的创建和变更」）：
    # A 档可逆写（改单键/多键 + 逐键前后对照）—— `read_only=False` + `requires_confirmation=True`。
    from app.tools.craft_calc_config_update import CraftCalcConfigUpdateTool
    from app.tools.processing_order_set_query import ProcessingOrderSetQueryTool
    # 工艺配置读面缺口/异常/卡点/加工费组合（issue #4923）：6 个此前零覆盖的**只读**端点。
    from app.tools.craft_config_query import CraftConfigQueryTool
    # Agent 深通道（issue #5368 包 2）：图 → **同页填充计划**（填哪几格 + 候选 + 解读）。
    # 纯本地（只调 vision + 纯函数，**无任何 admin-api 调用点**）+ 只读 ⇒ 登记在
    # tests/unit_ci_workflows/test_agent_permission_parity.py 的 `LOCAL_ONLY_TOOLS`（判据 1）。
    from app.tools.image_recognize import ImageRecognizeTool
    # 导航类指引（issue #5989 · P1）：**纯本地**只读 —— 答案来自仓内登记表
    # `app/context/menu_navigator.py`（`config/menu.ts` 的镜像 + 显式登记的意图表），
    # **没有任何 admin-api 调用点** ⇒ 登记进 test_agent_permission_parity 的 `LOCAL_ONLY_TOOLS`。
    # 可达性由 persona 的 skill 工具集决定（生意管家 general；C 端一律不绑 ⇒ 米宝零改动）。
    from app.tools.nav_guide import NavGuideTool
    # AI 记忆对话式自助出口（issue #11079）：**纯本地**写工具（list 只读 / clear 清空需确认），
    # 只碰当前用户本人 + 当前端记忆 ⇒ 登记在 test_agent_permission_parity 的 LOCAL_ONLY_TOOLS。
    from app.tools.memory_manage import MemoryManageTool

    registry = ToolRegistry()
    
    # 注册所有 Tool
    registry.register(ProductSearchTool())
    registry.register(ProductDetailTool())
    # 营销海报（issue #7351）：只读、仅 B 端；可达性由 persona 的 skill 工具集决定
    # （生意管家 product / general；C 端一律不绑）。
    registry.register(MarketingPosterTool())
    # 商品图生成（issue #7541）：只读、仅 B 端；可达性由 persona 的 skill 工具集决定
    # （生意管家 product / general；C 端一律不绑）。
    registry.register(ProductImageGenerateTool())
    registry.register(KnowledgeSearchTool())
    registry.register(OrderQueryTool())
    registry.register(CustomerOrderQueryTool())
    registry.register(OrderManageTool())
    registry.register(OrderCreateTool())
    # 加工单工具恢复注册（issue #4196，见上方 import 注释）
    registry.register(ProcessingOrderGenerateTool())
    registry.register(ProcessingOrderQueryTool())
    registry.register(ProcessingOrderUpdateTool())
    registry.register(ProductManageTool())
    registry.register(InventoryManageTool())
    registry.register(ProcessingItemQueryTool())
    # 新增12个管理类 Tool
    registry.register(CustomerManageTool())
    registry.register(EmployeeManageTool())
    registry.register(RoleManageTool())
    registry.register(DashboardStatsTool())
    registry.register(SalesAttributionTool())
    registry.register(FinanceApiTool())
    registry.register(AfterSalesManageTool())
    registry.register(AftersaleCreateTool())
    registry.register(AftersaleQueryTool())
    # 转人工工具不注册（用户裁定 2026-09-19，见上方 import 注释）：
    # registry.register(HumanHandoffTool())
    # [RAG 禁用] registry.register(KnowledgeManageTool())
    registry.register(NotificationManageTool())
    registry.register(SettingsManageTool())
    registry.register(SessionManageTool())
    registry.register(CategoryManageTool())
    registry.register(ProcessingItemManageTool())
    registry.register(ProductUpdateTool())
    # 批量更新（issue #5314 的 Agent 侧）：批量改价 / 批量库存调整 + 撤销，走冻结契约的
    # `/api/admin/agent/batches` 四个端点。注册表只决定「工具存在」；可达性由 persona 的
    # skill 工具集决定（生意管家 product；C 端一律不绑 —— 批量写是商户员工能力）。
    registry.register(ProductBatchUpdateTool())
    # 定时任务（用户「预约」，issue #6486 包 2）：A 档可逆写第 4 条，绑在 reminder skill。
    registry.register(ScheduledTaskManageTool())
    registry.register(SkuUpdateTool())
    # interact 工具重新启用：支持交互式组件（interactive component support）
    registry.register(InteractTool())
    registry.register(ValidateInputTool())
    registry.register(CurtainCalcTool())
    # 生产进度 / 计件（issue #3996，M4-I）：消费 M4-G-2 冻结契约端点。
    # 注册表只决定「工具存在」；可达性由 persona 的 skill 工具集决定
    # （生产进度：米宝 customer_order + 生意管家 order；计件：仅生意管家 order/staff，不对顾客开放）。
    registry.register(ProductionProgressQueryTool())
    registry.register(PieceworkQueryTool())
    # 加工单过程明细（issue #4201）：工序实例（做到哪一步）+ 报工明细（谁报的/合格-返工-报废）
    # + 数量与计件合计。只读、仅 B 端（报工人与计件金额是车间/工资面）——
    # 可达性由 persona 的 skill 工具集决定（生意管家 order/general）。
    registry.register(ProductionWorklogQueryTool())
    # 收款二维码查询（issue #4085 第 1 项，M3-F-3/#3990 的发射点）：只读、C 端专属
    # （allowed_roles=["customer"]），可达性仍由 persona 的 skill 工具集决定
    # （米宝 customer_order；商家设置端走 SettingsController，不经 Agent）。
    registry.register(PaymentQrcodeQueryTool())
    # 批次账 / 省料度量只读查询（issue #5188；数据面 #5145 / #5158 / #5159）：四个端点
    # 全部挂 `@RequirePermission("product:list")` ⇒ 工具声明同一码（不加角色白名单）。
    # 只读、仅 B 端（批次成本与省料金额是内部口径）；可达性由 persona 的 skill 工具集决定
    # （生意管家 general / product）。
    registry.register(BatchStockQueryTool())
    # B 端只读模块覆盖（issue #5247）：同样只决定「工具存在」，可达性由 persona 的 skill 工具集
    # 决定（生意管家 product / data / order；C 端一律不绑）。
    registry.register(StockLedgerQueryTool())
    registry.register(InboundOrderQueryTool())
    registry.register(OperationCatalogQueryTool())
    registry.register(BriefingQueryTool())
    registry.register(CraftCalcConfigQueryTool())
    # 算料配置写面（issue #7514）：只绑 `general`（A 档补回域由
    # tests/unit_ci_workflows/test_mibao_b_end_readonly.py 的 A_TIER_SKILLS 机械钉住）。
    registry.register(CraftCalcConfigUpdateTool())
    registry.register(ProcessingOrderSetQueryTool())
    registry.register(CraftConfigQueryTool())

    # Agent 深通道（issue #5368 包 2）：可达性由 persona 的 skill 工具集决定
    # （生意管家 product / order 各绑一条；C 端一律不绑 ⇒ 米宝零改动）。
    registry.register(ImageRecognizeTool())

    # 导航类指引（issue #5989 · P1）：纯本地只读；可达性由 persona 的 skill 工具集决定
    # （生意管家 general 兜底 —— 「这个功能在哪一页」没有专属意图，分类器可能落 general）。
    registry.register(NavGuideTool())

    # AI 记忆对话式自助出口（issue #11079）：可达性由 persona 的 skill 工具集决定
    # （路由目的地 skill 绑定：C 端 customer_general / B 端 staff；数据范围由 ToolContext 身份决定）。
    registry.register(MemoryManageTool())

    logger.info(f"Default registry created with {len(registry)} tools")
    return registry
