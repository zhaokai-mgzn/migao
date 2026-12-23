"""
AI 智能客服系统 - 知识卡片检索 Tool（LLM WIKI 板块 P7，issue #3051）

检索本店已发布的知识卡片（knowledge_cards status=published），命中则基于卡片回答，
未命中走 LLM 通用知识兜底。检索用结构化过滤 + 关键词（无向量库），租户隔离由 admin-api 强制。
"""

from typing import Any, Dict, List, Optional
from loguru import logger

from app.tools.base import admin_api_failure, BaseTool, ToolContext, ToolResult
from app.utils.http_client import get_admin_api_client


class KnowledgeSearchTool(BaseTool):
    """知识卡片检索 Tool

    检索本店已发布的知识卡片（来源：行业模板/商品派生/会话提炼/文档提炼/人工维护）。
    """

    name = "knowledge_search"
    description = (
        "【触发】顾客问本店知识类问题（面料特性/清洗保养/尺寸测量/价格政策/售后规则/加工计价等）时调用，"
        "检索本店已发布的知识卡片。【参数】query 传顾客问题的关键词（必填）；category 可选。【行为】命中→基于卡片内容回答并注明"
        "「📖 来自本店知识库」；未命中→如实告知知识库暂无收录，可用通用行业知识谨慎回答（注明通用建议）。"
        "【来源标注边界】📖 标注仅覆盖卡片原文内容；自补的通用常识/经验性建议必须与标注段分离"
        "（置于标注之前并注明「通用参考」）；禁止把卡片未提及的内容放进来源标注范围，"
        "禁止用「我们店一般/本店经验」等措辞把通用常识伪称为本店事实。"
        "【反例】实时价格/库存/订单仍用 product_search/order_query 等工具；不得编造卡片之外的本店事实。"
        "【标注】READONLY — 放心调用，无需确认"
    )
    # 权限码（admin-api 目录）：知识卡片的**读**码 `knowledge:view`（issue #5246 按读写拆码，
    # 与 KnowledgeController 的读端点同码；写/发布/归档仍为 knowledge:manage）——
    # 此前读也要求 knowledge:manage，只想看卡片的客服/运营必须被授予写权才进得去。
    # 本工具**双端覆盖**（issue #3059 B 端启用）：xiaobu(customer) + 生意管家商户员工角色
    # （admin/operator/product_manager/knowledge_editor/customer_service 等均可能问本店知识）
    # ⇒ 声明 c_end_reachable（C 端 JWT 没有 permissions claim，C 端按角色层放行，零回归）。
    # 声明了权限码 ⇒ 不再声明 allowed_roles（第二份会漂的假门禁，#4106 F4）。
    required_permissions = ["knowledge:view"]
    c_end_reachable = True
    read_only = True   # 只读检索（BaseTool 默认值，显式声明以便权限面自检）

    parameters = {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "检索关键词（顾客问题核心词），如'雪尼尔'、'多久洗一次'、'褶皱倍数'",
            },
            "category": {
                "type": "string",
                "description": "分类筛选（可选）：faq / product / measure / aftersale / config",
                "enum": ["faq", "product", "measure", "aftersale", "config"],
            },
        },
        "required": ["query"],
    }

    async def execute(
        self,
        context: ToolContext,
        query: str,
        category: Optional[str] = None,
    ) -> ToolResult:
        """执行知识卡片检索

        Args:
            context: Tool 执行上下文
            query: 检索关键词
            category: 分类筛选（可选）
        """
        query = (query or "").strip()
        if not query:
            return ToolResult(
                success=False,
                error="缺少检索关键词",
                message="请提供检索关键词",
                suggestion="补充顾客问题的关键词后再检索",
            )
        if not self.check_permission(context):
            return ToolResult(
                success=False,
                error="权限不足",
                message="您没有权限检索本店知识",
                suggestion="请联系管理员开通知识库查看权限",
            )

        try:
            params: Dict[str, Any] = {"query": query}
            if category:
                params["category"] = category

            client = get_admin_api_client()
            response = await client.get(
                "/api/admin/knowledge/cards/search",
                params=params,
                tenant_id=context.tenant_id,
                user_id=context.user_id,
            )

            if not response.get("success"):
                error_msg = response.get("error", {}).get("message", "检索失败")
                return admin_api_failure(response,
                    error=error_msg,
                    message="知识检索失败，请稍后重试",
                    suggestion="请稍后重试；若持续失败，请改用通用行业知识谨慎回答并注明是通用建议，不要伪称本店规则",
                )

            cards = response.get("data") or []
            if not cards:
                # 知识缺口旁路（issue #9523）：未命中才记；记录失败不影响检索结果。
                # 🔴 只记**顾客侧**（issue #9563）：B 端员工自查/试验不是顾客需求，混进来会让
                # 缺口清单的「被问次数」失真。判定复用建售后工单的同一口径（ticket_source）。
                if context.ticket_source == "customer":
                    try:
                        from app.knowledge.gaps import record_gap_async
                        await record_gap_async(
                            tenant_id=context.tenant_id,
                            query=query,
                            category=category,
                        )
                    except Exception as gap_err:  # pragma: no cover - 双保险
                        logger.warning(f"[knowledge-search] gap capture skipped: {gap_err}")
                return ToolResult(
                    success=True,
                    data={"cards": [], "hit": False},
                    message="本店知识库暂无收录该内容，请用通用行业知识谨慎回答并注明通用建议，或引导转人工",
                )

            # 最多取 3 条进上下文，answer 截断防超长
            brief: List[Dict[str, Any]] = []
            for c in cards[:3]:
                answer = str(c.get("answer") or "")
                brief.append({
                    "title": c.get("title"),
                    "answer": answer[:500],
                    "category": c.get("category"),
                    "sourceType": c.get("sourceType"),
                })
            return ToolResult(
                success=True,
                data={"cards": brief, "hit": True},
                message=f"找到 {len(brief)} 条本店知识卡片，基于卡片内容回答并注明「📖 来自本店知识库」；仅卡片原文可置于 📖 标注内，自补常识须与标注分离并注明通用参考，禁止伪称本店事实",
            )
        except Exception as e:
            logger.warning(f"[knowledge-search] 检索异常: {e}")
            return ToolResult(
                success=False,
                error="知识检索暂不可用",
                message="知识检索暂不可用，请用通用行业知识谨慎回答并注明通用建议",
                suggestion="请用通用行业知识谨慎回答并明确注明「通用建议」，同时提醒用户该结论不代表本店政策",
            )
