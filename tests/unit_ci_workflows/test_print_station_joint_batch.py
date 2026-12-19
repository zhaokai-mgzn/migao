# case_ids: OR-072, ST-022
"""联合打印 × 出纸位置（issue #9971 → #10157 改判）—— 逐张引导里出纸入口不许被藏掉。

用户 2026-12-16 截图 + 原话「使用打印站的联合打印功能不能用了」；
2026-12-19（issue #10157）打印面板改成「一个出纸位置下拉 + 一个主『打印』按钮」：
- 选择器只负责选（`onChange` 回传出纸位置），发送由主「打印」按钮统一触发；
- 本机打印机由终端本机服务自动发现（不配对），远程打印站仍配对；
- 下发成功才把当前这一张记为已出纸（自动开印 / 「打印这一张」都走 `printDoc` 的返回值）。

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| G1 | `OrderDetail` 的 `actions` 不再以 `batch.stage !== 'running'` 当门（出纸位置入口在逐张引导中仍在） | 改回 `previewTarget && batch.stage !== 'running' ?` ⇒ 红 |
| G2 | 出纸位置跟「当前这一张」走：`stationTarget` 取 `batch.current`、选择器绑定 `printDest`、打印时 `media = printMediaOf(target)` | 把 `value={printDest}` 改回系统打印 / 去掉 `stationTarget` ⇒ 红 |
| G3 | 打印站任务 dispatched / 自动开印成功才 `batch.markFired()`（picker 不再有 onSent/发送按钮） | 去掉 `if (ok && !cancelled) batch.markFired()` 或去掉 `job?.status === 'dispatched'` ⇒ 红 |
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
            "actions 仍按 `batch.stage !== 'running'` 门控 —— 联合打印一开始出纸入口就被卸载"
        )
    if not re.search(r"actions=\{\s*previewTarget\s*\?", code):
        problems.append("actions 不再以 `previewTarget ?` 常驻（出纸入口在联合打印逐张引导中必须还在）")
    if "batch.stage === 'running' ? batch.current : previewTarget" not in code:
        problems.append("缺少 `stationTarget`（逐张引导中出纸目标必须是 batch.current）")
    if "value={printDest}" not in code:
        problems.append("出纸位置选择器没有绑定当前单据的 printDest")
    if "localPrinters={localPrint.printers}" not in code:
        problems.append("本机打印机没有接进出纸位置选择器（终端自动发现）")
    if "const media = printMediaOf(target)" not in code:
        problems.append("打印时 mediaId 没跟当前单据 / 纸型选择走")
    if "if (job?.status === 'dispatched')" not in code:
        problems.append("打印站任务下发成功分支缺失（未 dispatched 不得当作已出纸）")
    if "if (ok && !cancelled) batch.markFired()" not in code:
        problems.append("自动开印成功后没有把当前这一张记为已出纸（`batch.markFired()`）")
    if "if (ok) batch.markFired()" not in code:
        problems.append("「打印这一张」成功后没有把当前这一张记为已出纸（`batch.markFired()`）")
    return problems


def _picker_problems(code: str) -> list[str]:
    problems: list[str] = []
    if "onChange: (dest: PrintDestination) => void" not in code:
        problems.append("PrintStationPicker 缺 `onChange`（选中的出纸位置要回传调用方落盘）")
    if "parseDestinationValue" not in code:
        problems.append("PrintStationPicker 没有把选中的值解析成出纸位置")
    if "onSent" in code:
        problems.append("PrintStationPicker 不应再有 onSent（发送由主「打印」按钮统一触发）")
    if 'data-testid="print-station-send"' in code:
        problems.append("PrintStationPicker 不应再有独立的「发送」按钮（主「打印」按钮统一触发）")
    return problems


def _print_page_problems(code: str) -> list[str]:
    # issue #10183：SalesDoc 多收了 processingOrder prop ⇒ 用「含 media={media}」的形态判，
    # 不要求它以 ` />` 收尾（否则每加一个 prop 都要改锚点）。
    if not re.search(r"<SalesDoc[^>]*\bmedia=\{media\}", code):
        return ["打印站打印页的 SalesDoc 没收到任务纸型 `media={media}`（A4 会按 241×140 版面出纸）"]
    return []


def test_g1_g3_order_page_keeps_print_station_in_joint_print_and_marks_fired():
    problems = _order_problems(java_code(_read(ORDER_PAGE)))
    assert problems == [], "联合打印 × 出纸位置接线不合格（issue #10157）：\n  " + "\n  ".join(problems)


def test_g3_picker_is_a_pure_selector_without_send_button():
    problems = _picker_problems(java_code(_read(PICKER)))
    assert problems == [], "出纸位置选择器不合格（issue #10157）：\n  " + "\n  ".join(problems)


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
    assert _order_problems(gated), "出纸入口在逐张引导中又被藏掉却没判红 ⇒ G1 是空判据"

    # G2 红证：选择器不绑定当前单据的出纸位置 ⇒ 红
    wrong_dest = order.replace("value={printDest}", "value={{ kind: 'system' }}", 1)
    assert wrong_dest != order, "G2 注入未生效（锚点漂移）"
    assert _order_problems(wrong_dest), "出纸位置不跟当前单据走却没判红 ⇒ G2 是空判据"

    # G3 红证：自动开印成功不记为已出纸 ⇒ 红
    no_fired = order.replace("if (ok && !cancelled) batch.markFired()", "if (ok) void 0", 1)
    assert no_fired != order, "G3 注入未生效（锚点漂移）"
    assert _order_problems(no_fired), "下发成功不记已出纸却没判红 ⇒ G3 是空判据"

    # G3 红证：打印站下发成功分支缺失 ⇒ 红
    no_dispatch = order.replace("if (job?.status === 'dispatched')", "if (job)", 1)
    assert no_dispatch != order, "G3 注入未生效（dispatched 锚点漂移）"
    assert _order_problems(no_dispatch), "未 dispatched 也当已出纸却没判红 ⇒ G3 是空判据"

    # picker 红证：去掉 onChange 回传 ⇒ 红
    no_change = picker.replace("onChange: (dest: PrintDestination) => void", "onChangeX: (dest: PrintDestination) => void", 1)
    assert no_change != picker, "picker 注入未生效（锚点漂移）"
    assert _picker_problems(no_change), "选择器不回传出纸位置却没判红 ⇒ 选择器判据是空判据"

    # G4 红证：打印页 SalesDoc 不传 media ⇒ 红
    no_media = page.replace(" shipments={shipments} media={media}", " shipments={shipments}", 1)
    assert no_media != page, "G4 注入未生效（锚点漂移）"
    assert _print_page_problems(no_media), "打印页 SalesDoc 不传纸型却没判红 ⇒ G4 是空判据"
