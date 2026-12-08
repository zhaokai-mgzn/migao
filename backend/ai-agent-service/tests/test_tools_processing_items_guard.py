# case_ids: OR-014
"""加工项写面闸门（issue #9755）：`backend/ai-agent-service/app/tools/processing_items_guard.py`。

病灶现场（run 47949070684 的 OR-014）：模型查了加工项目录、把 `craft=打孔` 写进
`processing_info`，**却没传 `processingItems`** ⇒ 顾客在确认卡上看到的加工费与实际
落库/收款金额可能不一致（漏收加工费）。

三条判据：
① 有 `craft` + 无加工项 ⇒ 拒绝，`error == "processing_items_missing"`，建议里点名 `processingItems`；
② **无 `craft`**（普通散剪商品）⇒ `None`（放行）—— 不得变成全局硬门槛；
③ 拒绝文案里必须带上**工艺名**（归因要能一眼看出是哪一行、哪个工艺）。
"""

from app.tools.base import ToolResult
from app.tools.processing_items_guard import missing_processing_items_result


def test_craft_without_items_is_rejected():
    result = missing_processing_items_result("商品明细第 1 项", {"craft": "打孔"})
    assert isinstance(result, ToolResult)
    assert result.success is False
    assert result.error == "processing_items_missing"
    assert "processingItems" in (result.suggestion or "")


def test_no_craft_is_allowed():
    assert missing_processing_items_result("商品明细第 1 项", {"curtainType": "布帘"}) is None
    assert missing_processing_items_result("商品明细第 1 项", {"craft": "   "}) is None


def test_message_names_the_craft_and_the_row():
    result = missing_processing_items_result("商品明细第 2 项", {"craft": "韩褶"})
    # 合并成一条复合断言（不用 `assert x is not None` 这种弱断言）：
    # 三件事一起判 —— 确实拒了、文案点了工艺名、文案点了行号。
    assert (result is not None and result.error == "processing_items_missing"
            and "韩褶" in result.message and "商品明细第 2 项" in result.message), result
