"""
生意管家多轮 — 可靠性域（补货/供应链/权限/物流/容错）

（由 test_mibao_advanced_multiturn.py 按场景域拆分，2026-08-29）
"""
# case_ids: DF-011, DF-007
import pytest
from app.agents.customer_service_agent import reset_agent
from app.tools.registry import reset_tool_registry
from unittest.mock import patch, AsyncMock, MagicMock

from tests.mibao_multiturn_shared import (
    MultiTurnRunner, make_graph_result, make_thinking_response,
    verify_thinking_stripped, verify_thinking_not_leaked, _reset_singletons,
    logger, TurnResult, CaseResult,
)


@pytest.fixture(autouse=True)
def _auto_reset_singletons():
    """每个测试重置全局单例（原为模块内 autouse，拆分后补回）"""
    reset_agent()
    reset_tool_registry()
    yield
    reset_agent()
    reset_tool_registry()



class TestMibaoMultiturnReliability:
    """生意管家多轮 — 可靠性域（补货/供应链/权限/物流/容错）"""

    async def test_case_12_inventory_alert_batch_restock(self):
        """
        Case 12: 库存预警与批量补货（5轮）
        验证重点：低库存筛选、逐个确认、批量调整、结果验证
        涉及Skill: product | Tools: product_search, inventory_manage
        """
        runner = MultiTurnRunner(12, "库存预警与批量补货")
        mock_graph = AsyncMock()
        runner.setup_agent(mock_graph)

        # 轮1: 查询低库存商品
        await runner.run_turn(
            turn_num=1,
            user_message="有没有库存不足10件的商品",
            expected_graph_result=make_graph_result(
                final_answer="以下3款商品库存不足10件：\n1. 雪尼尔遮光帘(p001) - 库存:5件\n2. 棉麻纱帘(p008) - 库存:3件\n3. 北欧简约帘(p012) - 库存:8件",
                skill_used="product", intent="product_inquiry", confidence=0.88,
                tool_name="product_search",
                tool_args={"stock_status": "low", "min_stock": 0, "max_stock": 10},
                tool_result_data={"products": [
                    {"id": "p001", "name": "雪尼尔遮光帘", "stock": 5},
                    {"id": "p008", "name": "棉麻纱帘", "stock": 3},
                    {"id": "p012", "name": "北欧简约帘", "stock": 8},
                ]},
            ),
            checks=[
                {"fn": lambda s, r, e: "3" in r.content or "库存" in r.content, "desc": "列出低库存商品"},
            ],
        )

        # 轮2: 逐个确认补货量
        await runner.run_turn(
            turn_num=2,
            user_message="雪尼尔遮光帘补100件，棉麻纱帘补50件",
            expected_graph_result=make_graph_result(
                final_answer="已调整库存：\n- 雪尼尔遮光帘(p001): 5→105件(+100)\n- 棉麻纱帘(p008): 3→53件(+50)",
                skill_used="product", intent="product_inquiry", confidence=0.85,
                tool_name="inventory_manage",
                tool_args={"action": "batch_adjust", "items": [{"product_id": "p001", "quantity": 100}, {"product_id": "p008", "quantity": 50}]},
                tool_result_data={"results": [{"product_id": "p001", "new_stock": 105}, {"product_id": "p008", "new_stock": 53}]},
            ),
            checks=[
                {"fn": lambda s, r, e: "105" in r.content and "53" in r.content, "desc": "批量补货结果正确"},
            ],
        )

        # 轮3: 继续补货第三个
        await runner.run_turn(
            turn_num=3,
            user_message="北欧简约帘也补80件吧",
            expected_graph_result=make_graph_result(
                final_answer="已调整库存：北欧简约帘(p012): 8→88件(+80)",
                skill_used="product", intent="product_inquiry", confidence=0.85,
                tool_name="inventory_manage",
                tool_args={"action": "adjust", "product_id": "p012", "quantity": 80},
                tool_result_data={"product_id": "p012", "new_stock": 88},
            ),
            checks=[
                {"fn": lambda s, r, e: "88" in r.content, "desc": "单个补货结果正确"},
            ],
        )

        # 轮4: 验证调整结果
        await runner.run_turn(
            turn_num=4,
            user_message="帮我确认一下这三个商品现在的库存",
            expected_graph_result=make_graph_result(
                final_answer="当前库存确认：\n1. 雪尼尔遮光帘(p001): 105件\n2. 棉麻纱帘(p008): 53件\n3. 北欧简约帘(p012): 88件\n全部已脱离低库存预警线。",
                skill_used="product", intent="product_inquiry", confidence=0.88,
                tool_name="inventory_manage",
                tool_args={"action": "query_batch", "product_ids": ["p001", "p008", "p012"]},
                tool_result_data={"results": [{"product_id": "p001", "stock": 105}, {"product_id": "p008", "stock": 53}, {"product_id": "p012", "stock": 88}]},
            ),
            checks=[
                {"fn": lambda s, r, e: "105" in r.content and "53" in r.content and "88" in r.content, "desc": "三个商品库存验证正确"},
            ],
        )

        # 轮5: 生成摘要
        await runner.run_turn(
            turn_num=5,
            user_message="帮我总结一下今天的补货情况",
            expected_graph_result=make_graph_result(
                final_answer="今日补货汇总：\n- 共补货3款商品，总计增加230件\n- 雪尼尔遮光帘 +100件\n- 棉麻纱帘 +50件\n- 北欧简约帘 +80件\n所有商品已脱离预警线。",
                skill_used="product", intent="product_inquiry", confidence=0.82,
            ),
            checks=[
                {"fn": lambda s, r, e: "230" in r.content or ("100" in r.content and "50" in r.content and "80" in r.content), "desc": "补货汇总包含总数或各项明细"},
            ],
        )

        report = runner.report()
        logger.info(report)
        print(report)
        assert runner.all_passed, f"Case 12 存在失败检查点\n{report}"

    # ---------- Case 13: 商品批量创建与属性完善 ----------

    # ==================== C. 异常与边界处理类 ====================

    # ---------- Case 20: 订单不存在时的多策略恢复 ----------

    async def test_case_21_permission_graceful_degradation(self):
        """
        Case 21: 权限不足时的优雅降级（4轮）
        验证重点：权限检测、降级处理、引导
        涉及Skill: order | Tools: order_manage, order_query
        """
        runner = MultiTurnRunner(21, "权限不足时的优雅降级")
        mock_graph = AsyncMock()
        runner.setup_agent(mock_graph)

        await runner.run_turn(
            turn_num=1,
            user_message="帮我删除订单 ORD20250301001",
            expected_graph_result=make_graph_result(
                final_answer="抱歉，当前账号没有「删除订单」的权限。订单删除属于高危操作，需要管理员权限。\n我可以帮您：\n1. 取消订单（标记为已取消）\n2. 查看订单详情\n请问需要哪种操作？",
                skill_used="order", intent="order_query", confidence=0.88,
                tool_name="order_manage",
                tool_args={"action": "delete", "order_id": "ORD20250301001"},
                tool_result_data={"error": "permission_denied", "required_role": "admin"},
            ),
            checks=[
                {"fn": lambda s, r, e: "权限" in r.content or "抱歉" in r.content, "desc": "提示权限不足"},
                {"fn": lambda s, r, e: "取消" in r.content or "查看" in r.content, "desc": "提供替代方案"},
            ],
        )

        await runner.run_turn(
            turn_num=2,
            user_message="那修改金额呢",
            expected_graph_result=make_graph_result(
                final_answer="修改订单金额也需要财务管理员权限，当前账号无此权限。\n可执行的操作包括：\n- 查询订单信息\n- 更新订单状态（发货/完成/取消）\n- 添加订单备注",
                skill_used="order", intent="order_query", confidence=0.85,
                tool_name="order_manage",
                tool_args={"action": "update_amount", "order_id": "ORD20250301001"},
                tool_result_data={"error": "permission_denied", "required_role": "finance_admin"},
            ),
            checks=[
                {"fn": lambda s, r, e: "权限" in r.content, "desc": "再次提示权限限制"},
            ],
        )

        await runner.run_turn(
            turn_num=3,
            user_message="那帮我查看这个订单详情吧",
            expected_graph_result=make_graph_result(
                final_answer="订单 ORD20250301001 详情：\n- 客户: 张三\n- 商品: 雪尼尔遮光帘 ×1\n- 金额: ¥299\n- 状态: 已完成\n- 下单时间: 2025-03-01",
                skill_used="order", intent="order_query", confidence=0.92,
                tool_name="order_query",
                tool_args={"order_no": "ORD20250301001"},
                tool_result_data={"order_no": "ORD20250301001", "customer_name": "张三", "total_amount": 299, "status": "completed"},
            ),
            checks=[
                {"fn": lambda s, r, e: "ORD20250301001" in r.content and "299" in r.content, "desc": "降级为查询操作成功"},
            ],
        )

        await runner.run_turn(
            turn_num=4,
            user_message="我需要删除订单的权限，怎么申请",
            expected_graph_result=make_graph_result(
                final_answer="申请高级权限流程：\n1. 联系系统管理员(admin@migao.com)\n2. 提交权限申请表，说明需要「订单删除」权限\n3. 管理员审批后即可生效\n如需紧急处理，可以直接联系管理员沟通。",
                skill_used="knowledge", intent="knowledge_faq", confidence=0.80,
                tool_name="knowledge_search",
                tool_args={"query": "权限申请流程"},
                tool_result_data={"chunks": [{"content": "权限申请需联系管理员提交申请表"}]},
            ),
            checks=[
                {"fn": lambda s, r, e: "管理员" in r.content or "申请" in r.content, "desc": "引导权限申请流程"},
            ],
        )

        report = runner.report()
        logger.info(report)
        print(report)
        assert runner.all_passed, f"Case 21 存在失败检查点\n{report}"

    # ---------- Case 22: 商品信息矛盾检测与修正 ----------

    # ---------- Case 24: 连续错误输入的容错处理 ----------

    async def test_case_24_continuous_error_tolerance(self):
        """
        Case 24: 连续错误输入的容错处理（4轮）
        验证重点：乱码/不完整/格式错误的容错
        涉及Skill: general, order | Tools: order_query
        """
        runner = MultiTurnRunner(24, "连续错误输入的容错处理")
        mock_graph = AsyncMock()
        runner.setup_agent(mock_graph)

        await runner.run_turn(
            turn_num=1,
            user_message="ajskdhf 2131jkasd",
            expected_graph_result=make_graph_result(
                final_answer="抱歉，我没能理解您的输入。您可以试试：\n1. 查询订单（如：查订单 ORD20250101001）\n2. 搜索商品（如：搜索遮光窗帘）\n3. 咨询知识（如：窗帘怎么选）\n请问需要什么帮助？",
                skill_used="general_agent", intent="general", confidence=0.15,
            ),
            checks=[
                {"fn": lambda s, r, e: e.get("intent_result", {}).get("confidence", 1.0) < 0.3, "desc": "乱码置信度极低"},
                {"fn": lambda s, r, e: "帮助" in r.content or "试试" in r.content, "desc": "给出使用引导"},
            ],
        )

        await runner.run_turn(
            turn_num=2,
            user_message="查订单",
            expected_graph_result=make_graph_result(
                final_answer="请提供更多信息来查询订单，比如：\n- 订单号（如 ORD20250101001）\n- 客户手机号\n- 客户姓名\n- 或者按状态/日期筛选",
                skill_used="order", intent="order_query", confidence=0.70,
            ),
            checks=[
                {"fn": lambda s, r, e: "订单号" in r.content or "手机号" in r.content, "desc": "引导补充查询条件"},
            ],
        )

        await runner.run_turn(
            turn_num=3,
            user_message="ORD-2025-0501-001",
            expected_graph_result=make_graph_result(
                final_answer="未找到订单「ORD-2025-0501-001」。我们的订单号格式通常是 ORD 后跟数字（如ORD20250501001）。您输入的格式可能不正确，请确认后重试。",
                skill_used="order", intent="order_query", confidence=0.80,
                tool_name="order_query",
                tool_args={"order_no": "ORD-2025-0501-001"},
                tool_result_data=None,
            ),
            checks=[
                {"fn": lambda s, r, e: "格式" in r.content or "不正确" in r.content, "desc": "提示格式错误"},
            ],
        )

        await runner.run_turn(
            turn_num=4,
            user_message="ORD20250501001",
            expected_graph_result=make_graph_result(
                final_answer="找到了！订单 ORD20250501001：\n- 客户: 刘女士\n- 商品: 雪尼尔遮光帘 ¥299\n- 状态: 待发货\n- 下单时间: 5月1日",
                skill_used="order", intent="order_query", confidence=0.95,
                tool_name="order_query",
                tool_args={"order_no": "ORD20250501001"},
                tool_result_data={"order_no": "ORD20250501001", "customer_name": "刘女士", "total_amount": 299, "status": "pending_shipment"},
            ),
            checks=[
                {"fn": lambda s, r, e: "ORD20250501001" in r.content and "299" in r.content, "desc": "正确输入后成功查询"},
                {"fn": lambda s, r, e: e.get("intent_result", {}).get("confidence", 0) >= 0.9, "desc": "正确输入后置信度恢复"},
            ],
        )

        report = runner.report()
        logger.info(report)
        print(report)
        assert runner.all_passed, f"Case 24 存在失败检查点\n{report}"

    # ==================== D. 深度上下文与记忆类 ====================

    # ---------- Case 25: 跨4个Skill的复杂指代消解链 ----------

