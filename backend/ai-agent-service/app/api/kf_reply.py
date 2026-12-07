"""微信客服 AI 回复生成（内部接口）—— C 端对话内核产文，不是 agent 形态。

母单 #9302（「C 端 = 智能客服，只提供技术能力」裁定 2026-11-28）缺的那一跳：

    admin-api `KfSyncWorker` → `KfDecisionService.decide` == AI_REPLY
      → 本端点（内核产一条**客户可见正文**）
      → `KfSendService.enqueueReply` 入 kf_outbox（预算 / 48h 窗口 / msgid 幂等全在那一侧）

口径（用户裁定 2026-11-28：「不提供 agent 形态，只提供技术能力」）：

- **内核不是 agent 形态**：走 `agent_type="xiaobu"` 的 C 端对话内核，工具集原样保留
  （只读：商品/价格/库存/订单/物流/算料；建单 `order_create` 是**企业开闸后的唯一写例外**，
  见 `docs/design/c-end-ai-ordering.md`）；本端点不出 persona 开场白、不发卡片、不发起转人工。
- **通道稀缺资源**（微信客服 48h 内最多 5 条、单条 ≤2048 字节）⇒ **一次入站至多 1 条回复**：
  本端点只返回**一条最终正文**，中间过程（「正在查询…」「稍等」）一律丢弃；
- **单轮工具调用 ≤3 次**（母单裁定 2026-11-28）：超出 ⇒ 判不可用（admin-api 转人工）；
- **总超时 ≤8s**：内核跑超时就判不可用，绝不把过期答案发给客户；
- **fail-closed**：内核异常 / 空正文 / 只有中间过程 ⇒ `success=false`（`KF_REPLY_UNAVAILABLE`），
  admin-api 据此**转人工** —— 宁可转人工，也不发半句话、空话或假承诺。
- **写动作默认不在本端点**（改单/退款/发券/改价）：需要写动作的诉求由判定侧转人工；
  **建单是唯一例外**（企业开闸 + 复述确认后才调 `order_create`，落 `pending`，支付即确认、可撤单）；
  **开闸闸门（F2）落地前，生产口径按默认关处理**；
  本端点只产文本，`kf_outbox` 也只收 `parts=[{type:text}]`。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, Optional

from fastapi import APIRouter, Depends
from loguru import logger
from pydantic import BaseModel, Field

from app.agents.customer_service_agent import AgentContext, get_agent
from app.api.response_models import make_response
from app.utils.auth import verify_service_token

router = APIRouter()

ERR_REPLY_UNAVAILABLE = "KF_REPLY_UNAVAILABLE"
TEXT_MAX_CHARS = 2000
#: C 端内核的 agent_type（C 端不再有 agent 形态，但内核标识沿用 "xiaobu" 以免动工具/路由口径）
CUSTOMER_AGENT_TYPE = "xiaobu"
#: 单轮工具调用上限（母单裁定 2026-11-28：预算稀缺 + 延迟敏感）
MAX_TOOL_CALLS = 3
#: 总超时（秒）——与 admin-api `wechat.kf.reply-timeout-ms` 默认 8s 同源
REPLY_TIMEOUT_SECONDS = 8.0


class KfHistoryTurn(BaseModel):
    """一条跨轮历史（admin-api 侧从 session_messages + kf_outbox 合并后传入）。

    KF 链路的历史分两处存：顾客消息进 `session_messages`，AI 回复只进 `kf_outbox`
    （admin-api 的 `KfSessionAdminService.messages` 已合并两者）⇒ 由 admin-api
    在请求里带上最近 N 轮，内核不直接跨服务读表。
    """

    role: str = Field(..., description="user / assistant")
    content: str = Field(..., max_length=TEXT_MAX_CHARS, description="该轮正文")


class KfReplyRequest(BaseModel):
    """回复生成请求（tenant_id / session_id 用于内核上下文与 trace，不参与判定）。"""

    tenant_id: Optional[int] = Field(None, description="租户 ID")
    session_id: Optional[str] = Field(None, description="会话 ID（kf_session = sessions.id）")
    external_userid: Optional[str] = Field(None, description="微信 external_userid（客户身份）")
    text: str = Field(..., max_length=TEXT_MAX_CHARS, description="客户最新一条消息")
    history: list[KfHistoryTurn] = Field(
        default_factory=list,
        description="最近 N 轮（user/assistant）；admin-api 从两处历史合并后传入",
    )
    ai_ordering_enabled: bool = Field(
        False,
        description="企业是否开闸 AI 下单（tenant_ai_configs.ai_ordering_enabled；默认关）",
    )
    ai_ordering_max_amount: float = Field(
        0,
        description="单笔金额上限（tenant_ai_configs.ai_ordering_max_amount；0 = 不启用）",
    )


def _normalize_history(history: Any, current_text: str) -> list:
    """历史归一：只留 user/assistant、去掉本轮重复、限最近 12 轮。

    本轮用户消息在 admin-api 侧已落库（`session_messages`），历史里会包含它；
    而 `astream_chat` 还会把当前消息再追加一次 ⇒ 这里必须只留一份（同 B 端
    `drop_current_user_turn` 的口径）。
    """
    turns = []
    for turn in history or []:
        if isinstance(turn, dict):
            role = str(turn.get("role") or "").strip()
            content = str(turn.get("content") or "").strip()
        else:
            role = str(getattr(turn, "role", "") or "").strip()
            content = str(getattr(turn, "content", "") or "").strip()
        if role not in ("user", "assistant") or not content:
            continue
        turns.append({"role": role, "content": content[:TEXT_MAX_CHARS]})
    if turns and turns[-1]["role"] == "user" and turns[-1]["content"].strip() == (current_text or "").strip():
        turns = turns[:-1]
    return turns[-12:]


class KfReplyResult(BaseModel):
    text: str
    tool_calls: int = 0


@dataclass(frozen=True)
class Generated:
    """一条可外发的最终答复 + 本轮工具调用次数（admin-api 据此判「数值是否真来自工具」）。"""

    text: str
    tool_calls: int


async def _stream_reply(agent, content: str, context: AgentContext,
                        chat_history: Any = None) -> tuple[Optional[str], int]:
    """消费内核流，只留**最后一条**文本（中间过程话术丢弃），并数工具调用。

    返回 (最终文本 | None, 工具调用次数)。超上限 / 内核报错 ⇒ (None, n)。
    """
    tool_calls = 0
    final_text = ""
    stream = agent.astream_chat(content, context, chat_history)
    try:
        async for resp in stream:
            kind = getattr(resp, "type", "text")
            if kind == "error":
                logger.warning(
                    "[kf-reply] 内核报错（转人工）: {}",
                    (getattr(resp, "metadata", None) or {}).get("error_type"),
                )
                return None, tool_calls
            if kind == "tool_call":
                tool_calls += 1
                if tool_calls > MAX_TOOL_CALLS:
                    logger.warning(
                        "[kf-reply] 单轮工具调用超上限（{} > {}）⇒ 转人工",
                        tool_calls, MAX_TOOL_CALLS,
                    )
                    return None, tool_calls
                continue
            if kind != "text":
                continue
            piece = (getattr(resp, "content", "") or "").strip()
            if piece:
                # 只保留最后一条：中间过程（「正在查询…」「稍等」）绝不外发（会烧掉 5 条预算且更差）
                final_text = piece
    finally:
        aclose = getattr(stream, "aclose", None)
        if aclose is not None:
            try:
                await aclose()
            except Exception:  # noqa: BLE001 — 关闭失败不重要
                pass
    return (final_text or None), tool_calls


async def generate_reply(
    tenant_id: Optional[int],
    session_id: Optional[str],
    text: str,
    external_userid: Optional[str] = None,
    history: Any = None,
    ai_ordering_enabled: bool = False,
    ai_ordering_max_amount: float = 0,
) -> Optional[Generated]:
    """内核产一条客户可见正文。异常 / 超时 / 空正文 / 超工具上限 ⇒ None（调用方转人工）。"""
    content = (text or "").strip()
    if not content:
        return None
    try:
        agent = get_agent(agent_type=CUSTOMER_AGENT_TYPE)
        # 身份：优先 external_userid（同一顾客跨会话稳定）；缺失才退回 session_id。
        # 这是 C 端长期记忆 / "我的订单" 的前提 —— 原先只传 session_id ⇒ 每段会话从零开始。
        context = AgentContext(
            user_id=external_userid or session_id or "",
            tenant_id=tenant_id or 0,
            session_id=session_id or "",
            role="customer",
            identity_type="wechat_kf",
            # issue #9682：企业开闸（tenant_ai_configs.ai_ordering_enabled）才允许 C 端建单；
            # 真值由 admin-api 读取后透传，缺省 False（默认关）。
            ai_ordering_enabled=ai_ordering_enabled,
            ai_ordering_max_amount=ai_ordering_max_amount,
        )
        chat_history = _normalize_history(history, content)
        reply, tool_calls = await asyncio.wait_for(
            _stream_reply(agent, content, context, chat_history), timeout=REPLY_TIMEOUT_SECONDS
        )
    except asyncio.TimeoutError:
        logger.warning("[kf-reply] 生成超时（>{}s）⇒ 转人工", REPLY_TIMEOUT_SECONDS)
        return None
    except Exception as e:  # noqa: BLE001 — 生成失败必须降级，不能冒泡成 500
        logger.warning("[kf-reply] 生成失败（转人工）: {}", e)
        return None
    if not reply:
        return None
    return Generated(text=reply, tool_calls=tool_calls)


def _schedule_memory_extraction(request: KfReplyRequest, assistant_reply: str):
    """KF 回复成功后 fire-and-forget 写 C 端长期记忆（issue #9675）。

    不走会话末聚合：KF 会话结束在 admin-api（`AgentSessionService.endSession` 不调
    ai-agent close），候选没有落库时机；这里直接 `extract_and_save`（按
    tenant+user+agent_type+key upsert，天然幂等）。
    无稳定身份（external_userid）时跳过 —— 按 session_id 写只会产生永远读不到的碎记忆。
    """
    external_userid = (request.external_userid or "").strip()
    if not request.tenant_id or not request.session_id or not external_userid:
        logger.debug(
            "[kf-reply] Skip memory extraction | tenant={} session={} has_external_userid={}",
            request.tenant_id, request.session_id, bool(external_userid),
        )
        return None
    try:
        from app.memory.extractor import extract_and_save
        from app.memory.extraction_tasks import register_extraction_task

        task = asyncio.create_task(extract_and_save(
            tenant_id=int(request.tenant_id),
            user_id=external_userid,
            user_message=request.text,
            assistant_reply=assistant_reply,
            session_id=request.session_id,
            agent_type=CUSTOMER_AGENT_TYPE,
        ))
        # 登记在途任务：若该会话随后走 ai-agent close，drain 能等到它收口。
        register_extraction_task(request.session_id, task)
        return task
    except Exception as e:  # noqa: BLE001 — 记忆失败不影响已产出的回复
        logger.warning("[kf-reply] Memory extraction scheduling failed: {}", e)
        return None


@router.post("/reply")
async def kf_reply_endpoint(
    request: KfReplyRequest,
    authorized: bool = Depends(verify_service_token),
):
    """微信客服回复生成（Service Token 认证，仅供 admin-api 调用）。"""
    generated = await generate_reply(
        request.tenant_id, request.session_id, request.text,
        request.external_userid, request.history, request.ai_ordering_enabled,
        request.ai_ordering_max_amount,
    )
    if generated is None:
        return make_response(
            False,
            error_code=ERR_REPLY_UNAVAILABLE,
            error_message="回复生成不可用，请转人工",
        )
    # 长期记忆写入（issue #9675）：回复已产出，抽取消失败不影响本次回复。
    _schedule_memory_extraction(request, generated.text)
    logger.info(
        "[kf-reply] tenant={} session={} len={} tool_calls={}",
        request.tenant_id, request.session_id, len(generated.text), generated.tool_calls,
    )
    return make_response(True, data={"text": generated.text, "tool_calls": generated.tool_calls})
