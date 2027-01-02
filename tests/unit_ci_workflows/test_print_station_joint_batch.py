# case_ids: OR-072, ST-022
"""联合打印 × 出纸位置（issue #9971 → #10157 → #10239 → #10291 改判）—— 开始后自动连续出完、按单据各自绑定出纸。

用户 2026-12-16 截图 + 原话「使用打印站的联合打印功能不能用了」；
2026-12-19（issue #10157）打印面板改成「一个出纸位置下拉 + 一个主『打印』按钮」：
- 选择器只负责选（`onChange` 回传出纸位置），发送由主「打印」按钮统一触发；
- 本机打印机由终端本机服务自动发现（不配对），远程打印站仍配对；
- 下发成功才把当前这一张记为已出纸（自动开印 / 「打印这一张」都走 `printDoc` 的返回值）。
2026-12-20（issue #10239）用户的验收口径：
- 点「开始联合打印」后按顺序自动出完所选单据，**不再手点「下一张」**；
2026-12-20（issue #10291）用户改判：
- 每张单据按**自己的绑定/选择**出纸（不同单据可以从不同打印机出纸）；
- 「上一次默认打印机」只作未绑定单据的回落，不得整批覆盖各自绑定。

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| G1 | `OrderDetail` 的 `actions` 不再以 `batch.stage !== 'running'` 当门（出纸位置入口在逐张引导中仍在） | 改回 `previewTarget && batch.stage !== 'running' ?` ⇒ 红 |
| G2 | 出纸位置跟「当前这一张」走：`stationTarget` 取 `batch.current`、选择器绑定 `printDest`、打印时 `media = printMediaOf(target)` | 把 `value={printDest}` 改回系统打印 / 去掉 `stationTarget` ⇒ 红 |
| G3 | 打印站任务 dispatched / 自动开印成功才 `batch.markFired()` 且**随即 `batch.next()` 自动进下一张**（picker 不再有 onSent/发送按钮） | 去掉 markFired+next 或去掉 `job?.status === 'dispatched'` ⇒ 红 |
| G4 | 打印站打印页的销售单一律连续纸（`PRINT_TARGET_SPECS.sales.media`，issue #11098）且不再用 `SalesDoc` | 改回任务 `info.mediaId` / 挂回 `SalesDoc` ⇒ 红 |
| G5 | 联合打印按单据各自绑定：`readStoredDestination(stationTarget, stationMedia)`（不带整批覆盖）+ `printDoc(autoPrintTarget)` + 选择时 `savePrintDestination(stationTarget, stationMedia, dest)`（#10291） | 注入 `preferLastUsed` / 按 running 覆盖成全局默认 / 去掉单据绑定落盘 ⇒ 红 |
| G6 | 联合打印界面不再有手点「下一张」按钮（`print-batch-next` / `batch.next`）（#10239） | 把 `print-batch-next` 摆回去 ⇒ 红 |
| G7 | 打印动作**单飞**（issue #10419）：`printDoc` 在途守卫 + 按钮 `printing` 在途态（连点不再排队多份） | 去掉 `printInFlight` 守卫 / 去掉 `printing={printing}` ⇒ 红 |

⚠️ 判据按**去注释后的代码**判定（注释里会写出反例，不能按原文判）。
"""
from __future__ import annotations

import re

from unit_ci_workflows._source_parsing import java_code

ORDER_PAGE = "frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx"
PICKER = "frontend/admin-web/src/components/orders/PrintStationPicker.tsx"
PREVIEW = "frontend/admin-web/src/components/orders/PrintDocPreview.tsx"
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
    if not re.search(
        r"if \(ok && !cancelled\) \{\s*batch\.markFired\(\)\s*batch\.next\(\)", code
    ):
        problems.append(
            "自动开印成功后没有把当前这一张记为已出纸并自动进下一张（`batch.markFired()` + `batch.next()`，issue #10239）"
        )
    if not re.search(r"if \(ok\) \{\s*batch\.markFired\(\)\s*batch\.next\(\)", code):
        problems.append(
            "「打印这一张」重试成功后没有自动进下一张（`batch.markFired()` + `batch.next()`，issue #10239）"
        )
    if "preferLastUsed" in code:
        problems.append("联合打印不得整批统一用「上一次默认打印机」（issue #10291：按单据各自绑定）")
    if "readStoredDestination(stationTarget, stationMedia, batch.stage === 'running')" in code:
        problems.append("联合打印期间出纸位置被整批覆盖成全局默认（issue #10291）")
    if "readStoredDestination(stationTarget, stationMedia)" not in code:
        problems.append("缺少按当前单据+纸型读取绑定的出纸位置（issue #10291）")
    if "printDoc(autoPrintTarget)" not in code:
        problems.append("自动开印没有按当前单据自己的出纸位置解析（issue #10291）")
    if "printDoc(batch.current)" not in code:
        problems.append("「打印这一张」重试没有按当前单据自己的出纸位置解析（issue #10291）")
    change_block = re.search(r"const changePrintDest = useCallback\([\s\S]*?\n  \)", code)
    if not change_block or "savePrintDestination(stationTarget, stationMedia, dest)" not in change_block.group(0):
        problems.append("选中的出纸位置没有记为该单据+纸型的绑定（issue #10157 / #10291）")
    # issue #10419：0.114 实证连点 7 下 ⇒ 终端排队 7 份、纸卷打光 ⇒ 打印动作必须单飞 + 按钮有在途态
    if "if (printInFlight.current) return false" not in code:
        problems.append("打印动作缺少在途单飞守卫（issue #10419：连点会排队多份、纸卷被连续打光）")
    if "printing={printing}" not in code:
        problems.append("打印按钮没有接在途态（issue #10419：用户看不到「打印中」会继续点）")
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


def _preview_problems(code: str) -> list[str]:
    problems: list[str] = []
    if "print-batch-next" in code or "batch.next" in code:
        problems.append("联合打印界面还存在需要手点的「下一张」（issue #10239 已改为自动连续出纸）")
    if "loading={printing}" not in code:
        problems.append("打印按钮在途期间没有 loading/禁用态（issue #10419）")
    return problems


def _print_page_problems(code: str) -> list[str]:
    problems: list[str] = []
    # issue #11098：销售单只保留针式一版 —— 打印页销售单一律落连续纸，不再跟任务里的纸型
    if not re.search(r"info\.docTarget === 'sales'\s*\?\s*PRINT_TARGET_SPECS\.sales\.media", code):
        problems.append("打印站打印页销售单没有固定连续纸（`PRINT_TARGET_SPECS.sales.media`）")
    if "<SalesDoc" in code:
        problems.append("打印站打印页还在挂 SalesDoc（销售单应统一走 ProcessingSalesDoc）")
    return problems


def test_g1_g3_order_page_keeps_print_station_in_joint_print_and_marks_fired():
    problems = _order_problems(java_code(_read(ORDER_PAGE)))
    assert problems == [], "联合打印 × 出纸位置接线不合格（issue #10239）：\n  " + "\n  ".join(problems)


def test_g3_picker_is_a_pure_selector_without_send_button():
    problems = _picker_problems(java_code(_read(PICKER)))
    assert problems == [], "出纸位置选择器不合格（issue #10157）：\n  " + "\n  ".join(problems)


def test_g4_print_page_sales_doc_is_fixed_continuous():
    problems = _print_page_problems(java_code(_read(PRINT_PAGE)))
    assert problems == [], "打印站打印页纸型不合格（issue #9971）：\n  " + "\n  ".join(problems)


def test_g6_joint_print_ui_has_no_manual_next_button():
    problems = _preview_problems(java_code(_read(PREVIEW)))
    assert problems == [], "联合打印界面不合格（issue #10239）：\n  " + "\n  ".join(problems)


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每组坏形态都必须判红，原文不红。"""
    order = java_code(_read(ORDER_PAGE))
    picker = java_code(_read(PICKER))
    preview = java_code(_read(PREVIEW))
    page = java_code(_read(PRINT_PAGE))

    assert _order_problems(order) == []
    assert _picker_problems(picker) == []
    assert _preview_problems(preview) == []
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

    # G3 红证：自动开印成功后不自动进下一张 ⇒ 红（issue #10239）
    no_next = order.replace("batch.markFired()\n        batch.next()", "batch.markFired()", 1)
    assert no_next != order, "G3 注入未生效（markFired+next 锚点漂移）"
    assert _order_problems(no_next), "自动出纸成功后不推进下一张却没判红 ⇒ G3 是空判据"

    # G3 红证：打印站下发成功分支缺失 ⇒ 红
    no_dispatch = order.replace("if (job?.status === 'dispatched')", "if (job)", 1)
    assert no_dispatch != order, "G3 注入未生效（dispatched 锚点漂移）"
    assert _order_problems(no_dispatch), "未 dispatched 也当已出纸却没判红 ⇒ G3 是空判据"

    # G5 红证：联合打印又整批套用「上一次默认打印机」⇒ 红
    no_last = order.replace("printDoc(autoPrintTarget)", "printDoc(autoPrintTarget, { preferLastUsed: true })", 1)
    assert no_last != order, "G5 注入未生效（printDoc(autoPrintTarget) 锚点漂移）"
    assert _order_problems(no_last), "联合打印整批套上一次默认却没判红 ⇒ G5 是空判据"

    # G5 红证：联合打印期间出纸位置读取按 running 覆盖成全局默认 ⇒ 红
    no_bind = order.replace(
        "readStoredDestination(stationTarget, stationMedia)",
        "readStoredDestination(stationTarget, stationMedia, batch.stage === 'running')",
        1,
    )
    assert no_bind != order, "G5 注入未生效（readStoredDestination 锚点漂移）"
    assert _order_problems(no_bind), "联合打印绕过单据绑定却没判红 ⇒ G5 是空判据"

    # G5 红证：选中打印机不落该单据绑定 ⇒ 红
    no_save_dest = order.replace("      savePrintDestination(stationTarget, stationMedia, dest)\n", "", 1)
    assert no_save_dest != order, "G5 注入未生效（savePrintDestination 锚点漂移）"
    assert _order_problems(no_save_dest), "选中打印机不记单据绑定却没判红 ⇒ G5 是空判据"

    # picker 红证：去掉 onChange 回传 ⇒ 红
    no_change = picker.replace("onChange: (dest: PrintDestination) => void", "onChangeX: (dest: PrintDestination) => void", 1)
    assert no_change != picker, "picker 注入未生效（锚点漂移）"
    assert _picker_problems(no_change), "选择器不回传出纸位置却没判红 ⇒ 选择器判据是空判据"

    # G6 红证：把「下一张」按钮摆回去 ⇒ 红
    preview_with_next = preview + "\nconst fake = 'print-batch-next'\n"
    assert "print-batch-next" not in preview
    assert _preview_problems(preview_with_next), "联合打印界面有手点下一张却没判红 ⇒ G6 是空判据"

    # G4 红证：打印页销售单改回任务纸型 ⇒ 红
    no_force = page.replace("PRINT_TARGET_SPECS.sales.media", "(info.mediaId as PrintMediaId)", 1)
    assert no_force != page, "G4 注入未生效（锚点漂移）"
    assert _print_page_problems(no_force), "打印页销售单不强制连续纸却没判红 ⇒ G4 是空判据"

    # G7 红证（issue #10419）：去掉在途单飞守卫 / 去掉按钮在途态 ⇒ 红
    no_flight_guard = order.replace("if (printInFlight.current) return false", "if (false) return false", 1)
    assert no_flight_guard != order, "G7 注入未生效（printInFlight 守卫锚点漂移）"
    assert _order_problems(no_flight_guard), "去掉在途单飞守卫却没判红 ⇒ G7 是空判据"
    no_printing_prop = order.replace("printing={printing}", "", 1)
    assert no_printing_prop != order, "G7 注入未生效（printing={printing} 锚点漂移）"
    assert _order_problems(no_printing_prop), "打印按钮没有在途态却没判红 ⇒ G7 是空判据"
    no_loading = preview.replace("loading={printing}", "")
    assert no_loading != preview, "G7 注入未生效（loading={printing} 锚点漂移）"
    assert _preview_problems(no_loading), "预览主按钮没有 loading 空态却没判红 ⇒ G7 是空判据"
