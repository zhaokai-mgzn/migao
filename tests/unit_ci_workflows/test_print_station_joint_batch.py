# case_ids: OR-072, ST-022
"""联合打印 × 打印站（issue #9971）—— 逐张引导里打印站入口不许再被一并藏掉。

用户 2026-12-16 截图 + 原话「使用打印站的联合打印功能不能用了」：
打印预览点「联合打印」进入逐张引导后，页脚的打印站下拉与「发送」消失（`actions` 的
`batch.stage !== 'running'` 条件把两个通道一起藏了）；销售单发送时 `mediaId` 也不跟纸型选择，
打印站打印页的 `SalesDoc` 更没收到任务纸型。

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| G1 | `OrderDetail` 的 `actions` 不再以 `batch.stage !== 'running'` 当门（打印站入口在逐张引导中仍在） | 改回 `previewTarget && batch.stage !== 'running' ?` ⇒ 红 |
| G2 | 打印站通道的目标位 / 纸型跟「当前这一张」走：`docTarget={stationTarget ?? previewTarget}` + `mediaId={printMediaOf(stationTarget ?? previewTarget)}`，且 `stationTarget` 取 `batch.current` | 改回 `PRINT_TARGET_SPECS[previewTarget].media` / 去掉 `stationTarget` ⇒ 红 |
| G3 | 打印站下发成功要回调 `onSent`（`OrderDetail` 据此 `batch.markFired()`），picker 只在 dispatched 时调 | 去掉 `onSent?.(job)` / 去掉 `markFired()` ⇒ 红 |
| G4 | 打印站打印页的 `SalesDoc` 收任务纸型 `media={media}` | 去掉 `media={media}` ⇒ 红 |

⚠️ 判据按**去注释后的代码**判定（注释里会写出反例，不能按原文判）。
"""
from __future__ import annotations

import re

from unit_ci_workflows._source_parsing import java_code

ORDER_PAGE = "frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx"
PICKER = "frontend/admin-web/src/components/orders/PrintStationPicker.tsx"
PRINT_PAGE = "frontend/admin-web/src/app/print/[token]/page.tsx"


def _read(rel: str) -> str:
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移不得退化成静默跳过")
    return path.read_text(encoding="utf-8")


def _order_problems(code: str) -> list[str]:
    problems: list[str] = []
    if re.search(r"previewTarget\s*&&\s*batch\.stage\s*!==\s*['\"]running['\"]", code):
        problems.append(
            "actions 仍按 `batch.stage !== 'running'` 门控 —— 联合打印一开始打印站入口就被卸载"
        )
    if not re.search(r"actions=\{\s*previewTarget\s*\?", code):
        problems.append("actions 不再以 `previewTarget ?` 常驻（打印站入口在联合打印逐张引导中必须还在）")
    if "batch.stage === 'running' ? batch.current : previewTarget" not in code:
        problems.append("缺少 `stationTarget`（逐张引导中打印站的目标位必须是 batch.current）")
    if "docTarget={stationTarget ?? previewTarget}" not in code:
        problems.append("打印站 docTarget 没有跟当前这一张走")
    if "mediaId={printMediaOf(stationTarget ?? previewTarget)}" not in code:
        problems.append(
            "打印站 mediaId 没跟纸型选择走（应为 `printMediaOf(stationTarget ?? previewTarget)`）"
        )
    if "if (batch.stage === 'running') batch.markFired()" not in code:
        problems.append("打印站下发成功没有把当前这一张记为已出纸（`batch.markFired()`）")
    return problems


def _picker_problems(code: str) -> list[str]:
    problems: list[str] = []
    if "onSent?: (job: PrintStationJobView) => void" not in code:
        problems.append("PrintStationPicker 缺 `onSent` 回调 prop")
    if "onSent?.(job)" not in code:
        problems.append("PrintStationPicker 下发成功后没有回调 `onSent`（联合打印据此记已出纸）")
    return problems


def _print_page_problems(code: str) -> list[str]:
    if "<SalesDoc order={order} shipments={shipments} media={media} />" not in code:
        return ["打印站打印页的 SalesDoc 没收到任务纸型 `media={media}`（A4 会按 241×140 版面出纸）"]
    return []


def test_g1_g3_order_page_keeps_print_station_in_joint_print_and_marks_fired():
    problems = _order_problems(java_code(_read(ORDER_PAGE)))
    assert problems == [], "联合打印 × 打印站接线不合格（issue #9971）：\n  " + "\n  ".join(problems)


def test_g3_picker_reports_dispatched_job_via_on_sent():
    problems = _picker_problems(java_code(_read(PICKER)))
    assert problems == [], "打印站下发成功回调不合格（issue #9971）：\n  " + "\n  ".join(problems)


def test_g4_print_page_sales_doc_receives_task_media():
    problems = _print_page_problems(java_code(_read(PRINT_PAGE)))
    assert problems == [], "打印站打印页纸型不合格（issue #9971）：\n  " + "\n  ".join(problems)


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每组坏形态都必须判红，原文不红。"""
    order = java_code(_read(ORDER_PAGE))
    picker = java_code(_read(PICKER))
    page = java_code(_read(PRINT_PAGE))

    assert _order_problems(order) == []
    assert _picker_problems(picker) == []
    assert _print_page_problems(page) == []

    # G1 红证：把 actions 的门改回 batch.stage !== 'running' ⇒ 红
    gated = order.replace(
        "actions={\n          previewTarget ? (",
        "actions={\n          previewTarget && batch.stage !== 'running' ? (",
        1,
    )
    assert gated != order, "G1 注入未生效（锚点漂移）"
    assert _order_problems(gated), "打印站入口在逐张引导中又被藏掉却没判红 ⇒ G1 是空判据"

    # G2 红证：打印站 mediaId 改回介质矩阵登记值 ⇒ 红
    wrong_media = order.replace(
        "mediaId={printMediaOf(stationTarget ?? previewTarget)}",
        "mediaId={PRINT_TARGET_SPECS[previewTarget].media}",
        1,
    )
    assert wrong_media != order, "G2 注入未生效（锚点漂移）"
    assert _order_problems(wrong_media), "打印站纸型不跟选择走却没判红 ⇒ G2 是空判据"

    # G3 红证：去掉 picker 的成功回调 ⇒ 红
    no_callback = picker.replace("        onSent?.(job)\n", "", 1)
    assert no_callback != picker, "G3 注入未生效（锚点漂移）"
    assert _picker_problems(no_callback), "打印站下发成功不回调却没判红 ⇒ G3 是空判据"

    # G4 红证：打印页 SalesDoc 不传 media ⇒ 红
    no_media = page.replace(" shipments={shipments} media={media}", " shipments={shipments}", 1)
    assert no_media != page, "G4 注入未生效（锚点漂移）"
    assert _print_page_problems(no_media), "打印页 SalesDoc 不传纸型却没判红 ⇒ G4 是空判据"
