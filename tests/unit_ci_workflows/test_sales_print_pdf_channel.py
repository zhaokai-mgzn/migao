# case_ids: UI-027, UI-062
"""销售单 **PDF 通道**守卫（issue #9864）—— 让「销售单又绕回 window.print / @page」进不来。

## 病根（用户 2026-12-15 10:53 +08 在本会话裁定，逐字）

> 选选择B，另外，格式不对指的是销售单不是打印A4，而是那种两联针式打印机

两条事实：
1. Chrome 158 起 `@page { margin: 0 }` **压不住页眉页脚**（CDP `Page.printToPDF` 实测：
   `displayHeaderFooter: true` + `preferCSSPageSize: true` 下仍画日期 / 标题 / URL / 页码，
   且盖在内容上层）；
2. 网页打印会被 Chrome 按 A4 排版 —— 不是客户的 241×140mm 两联针式连续纸。

⇒ 销售单改走 **PDF 通道**：抓预览纸框 `[data-print-paper]` → 单页 241×140mm PDF → 新标签页打开
PDF，用 Chrome 的 PDF 预览打印（打印 PDF 时 `headerFooter` 默认 false、纸张尺寸来自 PDF）。
其它单据（报价单 / 加工单 / 水洗唛）**不动**，仍在既有 HTML 打印通道。

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| R1 | 订单详情 `printDoc`：`target === 'sales'` 分支走 `printSalesPdf()` 并**提前 return**，不落到 `requestPrint`（= 不调 `window.print`） | 把分支改回 `requestPrint(target)` ⇒ 红 |
| R2 | `printSalesPdf`：点击同步阶段先 `window.open('', '_blank')`（弹窗拦截），再异步抓 `[data-print-paper]` → `captureNodeToPngBlob` → `buildPdfFromPngBlob(..., PRINT_TARGET_SPECS.sales.media)`；拦不到 ⇒ `downloadBlob` 降级（不许静默失败） | 删掉 `window.open` / 把纸型写死非矩阵值 / 删掉降级下载 ⇒ 红 |
| R3 | 销售单不再有 HTML 打印死代码：`SalesDoc` 不得出现 `createPortal` / `printTarget` / `@page` / `@media print` / `data-print-target`；仍保留 `data-print-media={media}` 与 `printUsableHeightMm(`（纸面尺寸仍读矩阵） | 把 `@page` / `printPageRule` 加回 SalesDoc ⇒ 红 |
| R4 | PDF 生成器 `lib/pdf-print.ts` 的纸型从矩阵取（`printPageBoxMm(` 存在、无 `241` / `140` mm 字面量） | 删掉 `printPageBoxMm` 调用 / 写死 241 ⇒ 红 |
| R5 | 其它 target 仍走 `requestPrint`（`window.print` 唯一入口不变） | 删掉 `requestPrint(target)` ⇒ 红 |

⚠️ 判据按**去注释后的代码**判定（文件头会写反例说明）。
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path

from unit_ci_workflows._source_parsing import java_code

REPO_ROOT = Path(__file__).resolve().parents[2]
ORDER_PAGE = "frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx"
SALES_DOC = "frontend/admin-web/src/components/orders/SalesDoc.tsx"
PDF_BUILDER = "frontend/admin-web/src/lib/pdf-print.ts"
PRINT_DOC_LIB = "frontend/admin-web/src/lib/print-doc.ts"

_PAGE_MM_LITERAL_RE = re.compile(r"(?<![0-9.])(241|140)(?![0-9.])")


def _read(rel: str) -> str:
    path = REPO_ROOT / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移不得退化成静默跳过")
    return path.read_text(encoding="utf-8")


def _fingerprint(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _print_doc_body(page_code: str) -> str:
    """取 `const printDoc = (target: PrintTarget[, options]) => { ... }` 函数体（缩进感知：收在 2 空格缩进的 `}`）。

    issue #10239 起 `printDoc` 多了可选的 `options?: { preferLastUsed?: boolean }`（联合打印整批用上次默认打印机），
    签名不再只有 `(target: PrintTarget)` 一个参数 ⇒ 这里按「首个参数 target + 可选后续参数」判，不再锚死单参形态。
    """
    match = re.search(
        r"const printDoc\s*=\s*(?:async\s*)?\(\s*target:\s*PrintTarget[^)]*\)(?:\s*:\s*Promise<boolean>)?\s*=>\s*\{([\s\S]*?)\n  \}\n",
        page_code,
    )
    if not match:
        raise AssertionError(f"{ORDER_PAGE} 里找不到 printDoc 函数 —— 判据 fail-closed")
    return match.group(1)


def _sales_route_problems(page_code: str) -> list[str]:
    """R1 + R5：`printDoc` 对 sales 走 PDF（提前 return），其它 target 仍走 requestPrint。"""
    problems: list[str] = []
    try:
        body = _print_doc_body(page_code)
    except AssertionError as exc:
        return [str(exc)]
    branch = re.search(r"if\s*\(\s*target\s*===\s*'sales'\s*\)\s*\{([\s\S]*?)\}", body)
    if not branch:
        problems.append("printDoc 里找不到 `if (target === 'sales') { … }` 分支 —— 销售单会落回 window.print/HTML 打印")
        return problems
    block = branch.group(1)
    if "printSalesPdf(" not in block:
        problems.append("sales 分支没有调用 printSalesPdf() —— 销售单没有走 PDF 通道")
    if not re.search(r"\breturn\b", block):
        problems.append("sales 分支没有提前 return —— 会继续落到 requestPrint（= window.print）")
    if "requestPrint(" in block:
        problems.append("sales 分支里出现 requestPrint —— 销售单不许再走 window.print")
    if "requestPrint(" not in body:
        problems.append("printDoc 里没有 requestPrint(target) —— 其它单据的 HTML 打印通道断了")
    elif body.index("requestPrint(") < branch.start():
        problems.append("requestPrint 出现在 sales 分支之前 —— 销售单会先被送去 window.print")
    return problems


def _pdf_route_problems(page_code: str) -> list[str]:
    """R2：同步开窗 → 抓预览纸框 → 单页 PDF；被拦截 ⇒ 下载降级。"""
    problems: list[str] = []
    if "window.open('', '_blank')" not in page_code:
        problems.append("没有在点击同步阶段 `window.open('', '_blank')` 先拿窗口 —— 异步后开窗会被弹窗拦截")
    if "[data-print-paper]" not in page_code:
        problems.append("没有抓预览纸框 `[data-print-paper]` —— PDF 必须来自同一个 SalesDoc 实例")
    if "captureNodeToPngBlob(" not in page_code:
        problems.append("没有调用 captureNodeToPngBlob —— 预览纸框没截成图")
    if "buildPdfFromPngBlob(" not in page_code:
        problems.append("没有调用 buildPdfFromPngBlob —— 没生成 PDF")
    if "readSalesPrintMedia(PRINT_TARGET_SPECS.sales.media)" not in page_code:
        problems.append(
            "销售单纸型的默认值没有从 `PRINT_TARGET_SPECS.sales.media`（介质矩阵）取 —— "
            "issue #9868 起默认仍是矩阵登记的 241×140，用户切换只是覆盖默认"
        )
    if not re.search(r"buildPdfFromPngBlob\(\s*png\s*,\s*salesMedia\s*\)", page_code):
        problems.append(
            "PDF 纸型没有跟用户选择的销售单纸型走（应为 `buildPdfFromPngBlob(png, salesMedia)`）—— "
            "issue #9868：切了 A4 却仍出 241×140 的 PDF"
        )
    if "downloadBlob(" not in page_code:
        problems.append("弹窗被拦时没有下载降级（downloadBlob）—— 会静默失败")
    if "toast.warning(" not in page_code and "toast.info(" not in page_code:
        problems.append("PDF 通道没有给用户指引提示（toast）")
    open_index = page_code.find("window.open(")
    capture_index = page_code.find("captureNodeToPngBlob(")
    if open_index >= 0 and capture_index >= 0 and open_index > capture_index:
        problems.append("window.open 在截图之后才调用 —— 异步开窗会被弹窗拦截")
    return problems


def _sales_doc_dead_code_problems(sales_code: str) -> list[str]:
    """R3：SalesDoc 不再保留 HTML 打印死代码，且纸面尺寸仍读矩阵。"""
    problems: list[str] = []
    for marker in ("createPortal", "printTarget", "printPageRule", "data-print-target", "print-doc"):
        if marker in sales_code:
            problems.append(f"SalesDoc 仍出现 HTML 打印痕迹 `{marker}`（issue #9864 起只走 PDF 通道）")
    if "@page" in sales_code:
        problems.append("SalesDoc 仍出现 @page（销售单不再经 HTML 打印）")
    if "@media print" in sales_code:
        problems.append("SalesDoc 仍出现 @media print（销售单不再经 HTML 打印）")
    if "data-print-media={media}" not in sales_code:
        problems.append("SalesDoc 不再标 data-print-media={media}（纸型来源断了）")
    if "printUsableHeightMm(" not in sales_code:
        problems.append("SalesDoc 不再从介质矩阵取单联可用高度")
    return problems


def _builder_problems(builder_code: str) -> list[str]:
    """R4：PDF 生成器的 MediaBox 来自介质矩阵，不写 241/140 字面量。"""
    problems: list[str] = []
    if "printPageBoxMm(" not in builder_code:
        problems.append("pdf-print.ts 没有调用 printPageBoxMm —— PDF 纸型不是从介质矩阵取的")
    hits = sorted({m.group(0) for m in _PAGE_MM_LITERAL_RE.finditer(builder_code)})
    if hits:
        problems.append(f"pdf-print.ts 出现纸型 mm 字面量 {hits} —— 纸型只许从 print-media.json 取")
    return problems


def test_r1_r5_order_page_routes_sales_to_pdf_and_others_to_print():
    page_code = java_code(_read(ORDER_PAGE))
    problems = _sales_route_problems(page_code)
    assert problems == [], "销售单打印路由不合格（issue #9864）：\n  " + "\n  ".join(problems)


def test_r2_pdf_route_opens_window_synchronously_and_falls_back():
    page_code = java_code(_read(ORDER_PAGE))
    problems = _pdf_route_problems(page_code)
    assert problems == [], "销售单 PDF 路由不合格（issue #9864）：\n  " + "\n  ".join(problems)


def test_r3_sales_doc_has_no_html_print_dead_code():
    sales_code = java_code(_read(SALES_DOC))
    problems = _sales_doc_dead_code_problems(sales_code)
    assert problems == [], "SalesDoc 残留 HTML 打印死代码（issue #9864）：\n  " + "\n  ".join(problems)


def test_r4_pdf_builder_page_size_comes_from_media_matrix():
    builder_code = java_code(_read(PDF_BUILDER))
    problems = _builder_problems(builder_code)
    assert problems == [], "PDF 生成器的纸型来源不合格（issue #9864）：\n  " + "\n  ".join(problems)


def test_r5_other_docs_still_use_the_single_window_print_entry():
    """其它单据仍走 usePrintDoc 的唯一入口（`window.print()` 全仓只出现在 print-doc.ts）。"""
    lib_code = java_code(_read(PRINT_DOC_LIB))
    assert "window.print()" in lib_code, "print-doc.ts 里找不到 window.print() —— HTML 打印唯一入口不见了"
    page_code = java_code(_read(ORDER_PAGE))
    assert "requestPrint(target)" in page_code, "其它单据的 requestPrint 接线被删了"


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每条判据都能单独判红，且原文不红。"""
    page = java_code(_read(ORDER_PAGE))
    sales = java_code(_read(SALES_DOC))
    builder = java_code(_read(PDF_BUILDER))

    # R1 红证：sales 分支改回 requestPrint（= 走回 window.print）
    back_to_print = page.replace("printSalesPdf()", "requestPrint(target)", 1)
    assert back_to_print != page, "R1 注入未生效（锚点漂移）"
    assert _sales_route_problems(back_to_print), "sales 改回 requestPrint 却没判红 ⇒ R1 是空判据"
    assert _sales_route_problems(page) == []  # 对照：原文不红

    # R2 红证：删掉同步开窗 / 删掉降级下载 / 纸型写死非矩阵值
    no_open = page.replace("window.open('', '_blank')", "openLater()", 1)
    assert no_open != page, "R2 注入（window.open）未生效"
    assert _pdf_route_problems(no_open), "删掉同步开窗却没判红 ⇒ R2 是空判据"
    no_fallback = page.replace("downloadBlob(pdf, fileName)", "void 0", 1)
    assert no_fallback != page, "R2 注入（downloadBlob）未生效"
    assert _pdf_route_problems(no_fallback), "删掉弹窗拦截降级却没判红 ⇒ R2 是空判据"
    # issue #9868：切了纸型却仍把介质矩阵登记值（241×140）传给 PDF ⇒ 红
    wrong_media = page.replace(
        "buildPdfFromPngBlob(png, salesMedia)",
        "buildPdfFromPngBlob(png, PRINT_TARGET_SPECS.sales.media)",
        1,
    )
    assert wrong_media != page, "R2 注入（介质）未生效"
    assert _pdf_route_problems(wrong_media), "PDF 纸型不跟用户选择走却没判红 ⇒ R2 是空判据"
    assert _pdf_route_problems(page) == []  # 对照

    # R3 红证：把 @page / printPageRule 加回 SalesDoc
    revived = sales + "\nexport const rule = printPageRule('continuous-241x140')\n"
    assert _fingerprint(revived) != _fingerprint(sales), "R3 注入未生效"
    assert _sales_doc_dead_code_problems(revived), "SalesDoc 加回 @page 却没判红 ⇒ R3 是空判据"
    assert _sales_doc_dead_code_problems(sales) == []  # 对照

    # R4 红证：删掉 printPageBoxMm 调用 / 写死 241
    no_reader = builder.replace("printPageBoxMm(", "boxFromNowhere(")
    assert no_reader != builder, "R4 注入未生效"
    assert _builder_problems(no_reader), "删掉 printPageBoxMm 却没判红 ⇒ R4 是空判据"
    literal = builder + "\nexport const PAGE_WIDTH_MM = 241\n"
    assert _builder_problems(literal), "写死 241mm 字面量却没判红 ⇒ R4 是空判据"
    assert _builder_problems(builder) == []  # 对照
