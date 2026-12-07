"""AgentState - LangGraph 图的状态模型定义（会话管理重构 P3：已精简）"""

from typing import TypedDict, Optional, Annotated

from langchain_core.messages import BaseMessage
from langgraph.graph.message import add_messages


class AgentState(TypedDict):
    """LangGraph 图的全局状态，贯穿所有节点。

    P3 精简：移除 graph 内零消费的死字段
    （recent_entities / cached_answer / intent_chain / stage / entities）。
    跨轮状态（pending_interact_skill）由 SessionStateStore 持久化，
    _build_initial_state 负责恢复。
    """

    # 对话消息列表 - 使用 LangGraph 的 add_messages reducer 自动追加
    messages: Annotated[list[BaseMessage], add_messages]

    # Agent 类型
    agent_type: str                  # "mibao" 或 "xiaobu"

    # 用户身份信息
    tenant_id: int
    user_id: int
    user_name: Optional[str]         # 用户昵称（注入到 System Prompt）
    tenant_name: Optional[str]       # 企业名称（注入到 System Prompt，对应「企业基础信息」设置）
    session_id: str
    role: str
    identity_type: str               # 调用通道（wechat_kf / wechat_mini；issue #9706 写工具准入闸）
    ai_ordering_enabled: bool        # 企业开闸（issue #9682）：C 端未开闸 ⇒ order_create 拒绝
    ai_ordering_max_amount: float    # 单笔金额上限（issue #9734）：0 = 不启用
    permissions: list[str]           # 细粒度权限码列表（与后端 @RequirePermission 同源）

    # 意图识别
    intent_result: Optional[dict]    # IntentResult 序列化
    route_decision: Optional[dict]   # RouteDecision 序列化

    # 输出
    final_answer: str                # 最终回答文本
    skill_used: str                  # 使用的 Skill 名称

    # 跨轮状态持久化
    pending_interact_skill: str      # 跨轮锁定的 Skill（如 product/order），防止 LLM 分类器误判跳走
    # 最近一张确认卡（#3557）：答卡轮判据 = 本轮输入逐字等于 last_confirm_value
    # **且** last_confirm_skill == pending_interact_skill（= 本 skill 自己发的卡）。
    # 由 _build_initial_state 从 SessionStateStore 恢复；base_skill 发卡时写入。
    last_confirm_value: str          # 最近一次确认卡的 confirmValue（答卡回传的原文）
    last_confirm_skill: str          # 下发该卡的 skill 名
    # 最近一张**任意类型**交互卡（#3557 家族扩展）：confirm 卡的答卡判据在上
    # （写操作确认门禁也依赖 last_confirm_value，语义不能混）；choice / form 卡的答卡轮
    # 此前**没有任何判据** → 「已选加工项：…」这类系统自产的答卡值被 L1 规则表当成话题
    # 切换，清锁后被甩到没有该流程工具的 skill（run 34841029062 OR-015 R4 实证：
    # 落到 product skill，零工具 + 「我承接的是商品侧的工作」）。
    # 由 _build_initial_state 恢复；base_skill 的 interact 成功分支写入。
    last_card: dict                  # 最近一张交互卡的 interactive_data（component/options/…）
    last_card_skill: str             # 下发该卡的 skill 名

    # 会话级工作记忆（焦点对象，issue #8173）：{entity, id, label, source_tool, turn, recent[]}。
    # 仅 B 端（mibao）使用：_build_initial_state 从 SessionStateStore 恢复，react_turn 的
    # 工具结果回写更新（订单号 / 客户 id / 商品 id），prepare_turn 注入 prompt；
    # C 端（xiaobu）不写、不注入（空 dict）。
    focus: dict

