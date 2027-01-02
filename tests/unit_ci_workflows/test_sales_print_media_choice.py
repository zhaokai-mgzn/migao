# case_ids: UI-027, UI-062
"""销售单**纸型可选**守卫（issue #9868）—— 默认 241×140，可切 A4，切换后成为新默认。

## 用户原话（2026-12-15 11:47 +08 起）

> 现在销售单不是走A4纸打印了吧，这种应该让用户可以选择打印格式比较好，万一其他客户想打印A4纸张呢
> 搞个默认格式，然后可以切换就行了
> 切换后就变成了默认格式

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| M1 | 订单详情页级打印实例把**当前选择的** `salesMedia` 传给 `SalesDoc`（不是介质矩阵登记值），预览实例也收到同一份 | 改回传 `PRINT_TARGET_SPECS.sales.media` ⇒ 红 |
| M2 | 预览里的 `SalesDoc` **收到同一份** `media={salesMedia}`（预览与出纸同源） | 删掉 `media={salesMedia}` ⇒ 红 |
| M3 | 预览纸框 / 单据标签读数跟当前选择走（`PrintDocPreview` 的 `media` + `mediaOf`），且销售单纸型的默认值仍从矩阵取（`readSalesPrintMedia(PRINT_TARGET_SPECS.sales.media)`） | 删掉 `mediaOf` / 默认写成字面量 ⇒ 红 |
| M4 | 纸型选择器是**通用槽**：`PrintDocPreview` 只渲染调用方给的 `mediaOptions` + `onMediaChange`，不写死销售单业务；`OrderDetail` 只对 `previewTarget === 'sales'` 给选项 | 在 `PrintDocPreview` 里写死 `salesMedia` / 在订单页对所有 target 给选项 ⇒ 红 |
| M5 | 本机偏好：`sales-print-media.ts` 用 `migao.print.` 前缀、坏值回落 `fallback`、读写抛错不崩 | 去掉坏值回落 / 换掉前缀 ⇒ 红 |
| M6 | A4 的纸型尺寸仍是介质矩阵的 210×297；销售单 `@page` 经 `printPageRule(media)` 取（不写纸型字面量） | 把矩阵里 a4 写成 241×140 / SalesDoc 写死 241 ⇒ 红 |
| M7 | A4 下 `SalesDoc` 不再套连续纸的固定高度 + `overflow:hidden`（只有 `continuous` 才定高裁剪） | 把 `continuous ? … : null` 改成恒真 ⇒ 红 |

⚠️ 判据按**去注释后的代码**判定（文件头会写反例说明）。
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
from pathlib import Path

from unit_ci_workflows._source_parsing import java_code

REPO_ROOT = Path(__file__).resolve().parents[2]
ORDER_PAGE = "frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx"
PREVIEW = "frontend/admin-web/src/components/orders/PrintDocPreview.tsx"
SALES_DOC = "frontend/admin-web/src/components/orders/SalesDoc.tsx"
SALES_MEDIA_LIB = "frontend/admin-web/src/lib/sales-print-media.ts"
MATRIX = "frontend/admin-web/src/lib/print-media.json"


def _read(rel: str) -> str:
    path = REPO_ROOT / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移不得退化成静默跳过")
    return path.read_text(encoding="utf-8")


def _fingerprint(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _matrix() -> dict:
    return json.loads(_read(MATRIX))


def _media_entry(matrix: dict, media_id: str) -> dict:
    for entry in matrix["media"]:
        if entry["id"] == media_id:
            return entry
    raise AssertionError(f"介质矩阵里找不到 {media_id}")


# ── M1 + M3 + M4：订单页接线 ────────────────────────────────────────────────


def _order_page_problems(page_code: str) -> list[str]:
    problems: list[str] = []
    if "readSalesPrintMedia(PRINT_TARGET_SPECS.sales.media)" not in page_code:
        problems.append(
            "销售单纸型的默认值没有从 `PRINT_TARGET_SPECS.sales.media`（介质矩阵）取 —— "
            "默认必须是 241×140 针式连续纸"
        )
    if "saveSalesPrintMedia(" not in page_code:
        problems.append("切换纸型后没有写本机偏好（`saveSalesPrintMedia(` 不见了）—— 「切换后就变成了默认格式」落空")
    if "printTarget={printTarget}" not in page_code:
        problems.append(
            "页级 `SalesDoc` 没收到 `printTarget` —— HTML 打印隔离 / 条件化 @page 会失效（M1，issue #10567）"
        )
    # 页级打印实例 + 预览实例都要收到 `media={salesMedia}`
    if len(re.findall(r"<SalesDoc[^>]*\bmedia=\{salesMedia\}", page_code)) < 2:
        problems.append(
            "页级打印实例 / 预览里的 `SalesDoc` 没有都收到 `media={salesMedia}` —— 预览与出纸不同源（M1/M2）"
        )
    if not re.search(r"<SalesDoc[^>]*\binline\b", page_code):
        problems.append("预览里的 `SalesDoc` 没有标 `inline` —— 会 portal 到 body（M2）")
    if "media={previewTarget ? printMediaOf(previewTarget) : 'a4'}" not in page_code:
        problems.append("预览纸框的 `media` 没有走 `printMediaOf(previewTarget)`")
    if "mediaOptions={previewTarget === 'sales' ? salesMediaOptions : undefined}" not in page_code:
        problems.append("纸型选项没有限定为销售单（`previewTarget === 'sales'`）—— 其它单据会出现选择器")
    if "mediaOf={printMediaOf}" not in page_code:
        problems.append("单据标签行没有接 `mediaOf` —— 切 A4 后标签仍显示 241×140")
    if "target === 'sales' ? effectiveSalesMedia : PRINT_TARGET_SPECS[target].media" not in page_code:
        problems.append("打印流水 / 目标介质没有让销售单跟有效纸型走")
    # issue #11086：加工类型销售单只保留针式一版（A4 需求走报价单）；布料单销售单保持原选择
    if "const fabricOrder = isFabricOrder(order?.items)" not in page_code:
        problems.append("没有按 `isFabricOrder` 区分加工类型 / 布料单销售单")
    if "SALES_PRINT_MEDIA_CHOICES.filter((choice) => choice.media !== 'a4')" not in page_code:
        problems.append("加工类型销售单没有移除 A4 纸型选项")
    if (
        "effectiveSalesMedia: PrintMediaId = fabricOrder ? salesMedia : PRINT_TARGET_SPECS.sales.media"
        not in page_code
    ):
        problems.append("加工类型销售单没有被强制为针式连续纸（本机 A4 偏好会漏到加工单）")
    if "<ProcessingSalesDoc" not in page_code:
        problems.append("加工类型销售单没有走报价单版式的独立组件")
    return problems


# ── M4：通用预览层不写死销售单业务 ──────────────────────────────────────────


def _preview_problems(preview_code: str) -> list[str]:
    problems: list[str] = []
    for marker in ("mediaOptions?:", "onMediaChange?:", "mediaOf?:"):
        if marker not in preview_code:
            problems.append(f"PrintDocPreview 缺少通用纸型槽 prop：`{marker}`")
    if "role=\"radiogroup\"" not in preview_code or "data-testid=\"print-media-choice\"" not in preview_code:
        problems.append("PrintDocPreview 没有渲染可访问的纸型选择器（radiogroup + data-testid）")
    if "mediaOptions.map(" not in preview_code:
        problems.append("PrintDocPreview 没有按调用方给的 mediaOptions 渲染选项")
    if "onMediaChange(option.media)" not in preview_code:
        problems.append("PrintDocPreview 点选后没有回调 onMediaChange")
    if "printPageBoxMm(mediaOf ? mediaOf(doc) : spec.media)" not in preview_code:
        problems.append("单据标签行没有接 mediaOf（纸型读数不跟当前选择走）")
    if "salesMedia" in preview_code or "sales" in preview_code:
        problems.append(
            "PrintDocPreview 里写死了销售单业务（sales / salesMedia）—— 通用层只该渲染调用方给的选项"
        )
    return problems


# ── M7：A4 下没有连续纸的定高裁剪 ──────────────────────────────────────────


def _sales_doc_problems(sales_code: str) -> list[str]:
    problems: list[str] = []
    if "const sheetHeightMm = continuous ? printUsableHeightMm(media) : null" not in sales_code:
        problems.append(
            "SalesDoc 的固定高度不再只在连续纸时生效（`continuous ? printUsableHeightMm(media) : null`）"
            "—— A4 会被按连续纸定高裁剪（预览 / 自检看不到真实内容）"
        )
    if "sheetHeightMm !== null ? { height:" not in sales_code:
        problems.append("SalesDoc 不再按 `sheetHeightMm !== null` 条件加固定高度 / overflow:hidden")
    if "data-print-media={media}" not in sales_code:
        problems.append("SalesDoc 不再标 data-print-media={media}（纸型来源断了）")
    return problems


# ── M5：本机偏好 ───────────────────────────────────────────────────────────


def _lib_problems(lib_code: str) -> list[str]:
    problems: list[str] = []
    if "migao.print." not in lib_code:
        problems.append("本机偏好键没有沿用 `migao.print.` 前缀（与 print-printer.ts 同族）")
    if "isSalesPrintMediaId(raw) ? raw : fallback" not in lib_code:
        problems.append("读本机偏好时没有「坏值回落 fallback」")
    if lib_code.count("catch") < 2:
        problems.append("读 / 写 localStorage 没有失败守卫（隐私模式 / 配额满会崩）")
    for label in ("针式连续纸 241×140", "A4"):
        if label not in lib_code:
            problems.append(f"纸型选项缺少中文人话文案「{label}」")
    return problems


# ── M6：A4 MediaBox 来自介质矩阵的 210×297 ─────────────────────────────────


def _matrix_problems(matrix: dict, sales_code: str) -> list[str]:
    problems: list[str] = []
    a4 = _media_entry(matrix, "a4")
    if a4.get("pageBoxMm") != {"widthMm": 210, "heightMm": 297}:
        problems.append(
            f"A4 的介质矩阵尺寸不是 210×297：{a4.get('pageBoxMm')} —— "
            "打印纸型会变成别的纸（写成 241×140 ⇒ 打废纸）"
        )
    continuous = _media_entry(matrix, "continuous-241x140")
    if continuous.get("pageBoxMm") != {"widthMm": 241, "heightMm": 140}:
        problems.append(f"连续纸 241×140 的矩阵尺寸不对：{continuous.get('pageBoxMm')}")
    if "printPageRule(media)" not in sales_code:
        problems.append("SalesDoc 没有调用 printPageRule(media) —— @page 不是从介质矩阵取的")
    # 介质 id 字面量 `continuous-241x140` / `a4` 是允许的（缺省介质声明）；查的是独立 mm 数字
    without_media_id = re.sub(r"['\"]continuous-241x140['\"]", "", sales_code)
    hits = sorted(
        {m.group(0) for m in re.finditer(r"(?<![0-9.])(241|140|210|297)(?![0-9.])", without_media_id)}
    )
    if hits:
        problems.append(f"SalesDoc 出现纸型 mm 字面量 {hits} —— 纸型只许从矩阵取")
    return problems


def test_m1_m3_order_page_wires_selected_media_to_pdf_and_preview():
    page_code = java_code(_read(ORDER_PAGE))
    problems = _order_page_problems(page_code)
    assert problems == [], "销售单纸型选择的接线不合格（issue #9868）：\n  " + "\n  ".join(problems)


def test_m4_preview_slot_is_generic_not_sales_hardcoded():
    preview_code = java_code(_read(PREVIEW))
    problems = _preview_problems(preview_code)
    assert problems == [], "PrintDocPreview 的纸型槽不合格（issue #9868）：\n  " + "\n  ".join(problems)


def test_m5_local_preference_guards():
    lib_code = java_code(_read(SALES_MEDIA_LIB))
    problems = _lib_problems(lib_code)
    assert problems == [], "销售单纸型本机偏好不合格（issue #9868）：\n  " + "\n  ".join(problems)


def test_m6_page_rule_media_comes_from_matrix():
    matrix = _matrix()
    sales_code = java_code(_read(SALES_DOC))
    problems = _matrix_problems(matrix, sales_code)
    assert problems == [], "销售单纸型来源不合格（issue #9868）：\n  " + "\n  ".join(problems)


def test_m7_a4_sales_doc_has_no_continuous_fixed_height_or_clip():
    sales_code = java_code(_read(SALES_DOC))
    problems = _sales_doc_problems(sales_code)
    assert problems == [], "SalesDoc 的 A4 版面假设不合格（issue #9868）：\n  " + "\n  ".join(problems)


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每条判据都能单独判红，且原文不红。"""
    page = java_code(_read(ORDER_PAGE))
    preview = java_code(_read(PREVIEW))
    sales = java_code(_read(SALES_DOC))
    lib = java_code(_read(SALES_MEDIA_LIB))
    matrix = _matrix()

    assert _order_page_problems(page) == []
    assert _preview_problems(preview) == []
    assert _sales_doc_problems(sales) == []
    assert _lib_problems(lib) == []
    assert _matrix_problems(matrix, sales) == []

    # M1 红证：页级 SalesDoc 的 media 仍用介质矩阵登记值（不跟用户选择走）⇒ 红
    wrong_media = page.replace(
        "media={salesMedia}",
        "media={PRINT_TARGET_SPECS.sales.media}",
        1,
    )
    assert wrong_media != page, "M1 注入未生效（锚点漂移）"
    assert _order_page_problems(wrong_media), "切纸型后 SalesDoc 仍用登记值却没判红 ⇒ M1 是空判据"

    # M2 红证：预览 SalesDoc 不传 media（预览与出纸不一致）⇒ 红
    no_media = page.replace("media={salesMedia}", "", 1)
    assert no_media != page, "M2 注入未生效（锚点漂移）"
    assert _order_page_problems(no_media), "预览 SalesDoc 不传 media 却没判红 ⇒ M2 是空判据"

    # M4 红证：通用预览层写死销售单 / 订单页对所有 target 给选项 ⇒ 红
    hardcoded = preview + "\nconst business = 'salesMedia'\n"
    assert _preview_problems(hardcoded), "PrintDocPreview 写死销售单业务却没判红 ⇒ M4 是空判据"
    all_targets = page.replace(
        "mediaOptions={previewTarget === 'sales' ? salesMediaOptions : undefined}",
        "mediaOptions={SALES_PRINT_MEDIA_CHOICES}",
        1,
    )
    assert all_targets != page
    assert _order_page_problems(all_targets), "所有 target 都给纸型选项却没判红 ⇒ M4 是空判据"

    # issue #11086 红证：加工类型销售单把 A4 选项放回来 / 强制连续纸被绕过 ⇒ 红
    a4_back = page.replace(
        "SALES_PRINT_MEDIA_CHOICES.filter((choice) => choice.media !== 'a4')",
        "SALES_PRINT_MEDIA_CHOICES",
        1,
    )
    assert a4_back != page, "issue #11086 A4 移除注入未生效"
    assert _order_page_problems(a4_back), "加工类型销售单把 A4 选项放回来却没判红 ⇒ 是空判据"
    a4_leak = page.replace(
        "const effectiveSalesMedia: PrintMediaId = fabricOrder ? salesMedia : PRINT_TARGET_SPECS.sales.media",
        "const effectiveSalesMedia: PrintMediaId = salesMedia",
        1,
    )
    assert a4_leak != page, "issue #11086 连续纸强制注入未生效"
    assert _order_page_problems(a4_leak), "加工类型销售单被本机 A4 偏好穿透却没判红 ⇒ 是空判据"

    # M5 红证：去掉坏值回落 ⇒ 红
    no_fallback = lib.replace("isSalesPrintMediaId(raw) ? raw : fallback", "raw === 'a4' ? 'a4' : 'a4'", 1)
    assert no_fallback != lib, "M5 注入未生效"
    assert _lib_problems(no_fallback), "去掉坏值回落却没判红 ⇒ M5 是空判据"
    assert _lib_problems(lib) == []

    # M6 红证：A4 的矩阵尺寸写成 241×140 / SalesDoc 写死 241 ⇒ 红
    bad_matrix = copy.deepcopy(matrix)
    _media_entry(bad_matrix, "a4")["pageBoxMm"] = {"widthMm": 241, "heightMm": 140}
    assert _matrix_problems(bad_matrix, sales), "A4 写成 241×140 却没判红 ⇒ M6 是空判据"
    literal_sales = sales + "\nexport const W = 241\n"
    assert _matrix_problems(matrix, literal_sales), "SalesDoc 写死 241 却没判红 ⇒ M6 是空判据"

    # M7 红证：A4 也套连续纸定高裁剪 ⇒ 红
    always_clip = sales.replace(
        "const sheetHeightMm = continuous ? printUsableHeightMm(media) : null",
        "const sheetHeightMm = true ? printUsableHeightMm(media) : null",
        1,
    )
    assert always_clip != sales, "M7 注入未生效"
    assert _sales_doc_problems(always_clip), "A4 也定高裁剪却没判红 ⇒ M7 是空判据"
