"""「填了工艺却漏传加工项」的写面闸门（issue #9755）。

## 为什么单独成文件

`order_create.py` 是**冻结行数**文件（`test_loc_ratchet`：2186 行，只许缩短）。
本闸门的说明/建议文案很长，塞进冻结文件会直接撞 ratchet —— 按「新增部分拆到新文件 /
下沉到复用件」的既定修法外置。

## 病灶（run 47949070684 的 OR-014 实证）

模型查了 `processing_item_query`、把 `craft=打孔` 写进 `processing_info`，
**却没传 `processingItems`** ⇒ 顾客在确认卡上看到的加工费与实际落库/收款金额可能不一致
（漏收加工费）。工具描述里早已写明「把所选写入 processingItems」与「未询问就直接建单 =
漏收加工费 = 禁止行为」，但**只靠描述**已被实测证明会漏 ⇒ 在写面 fail-fast，
模型下一轮补齐即可自愈。

## 边界

只在 `craft` 非空时拦：无工艺规格的普通商品（散剪布等）不传加工项是**合法**的，
这里不得变成全局硬门槛（否则所有普通单都被挡回）。
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from app.tools.base import ToolResult


def missing_processing_items_result(where: str, pinfo: Dict[str, Any]) -> Optional[ToolResult]:
    """`processingItems` 缺失时的拒绝结果；无 `craft` ⇒ `None`（照旧放行）。"""
    craft = str(pinfo.get("craft") or "").strip()
    if not craft:
        return None
    return ToolResult(
        success=False,
        error="processing_items_missing",
        message=(
            f"{where}填了加工工艺「{craft}」，但 processing_info.processingItems 整段缺失 —— "
            f"顾客选的加工项必须逐项写进 processingItems（quantity = 该行面料米数），"
            f"否则加工费漏收、确认卡金额与实际收款对不上。"
        ),
        suggestion=(
            "先调 processing_item_query 拿加工项目录，把顾客选中的项逐条写入 "
            "processingItems: [{id, name, unit, quantity}]（quantity = items[i].quantity），"
            "再把加工费合计写进 processingFee 并计入总额；若顾客明确不要任何加工项，"
            "请不要填 craft（只用 curtainType 表达帘种），并在回复里说明加工费为 0。"
        ),
    )
