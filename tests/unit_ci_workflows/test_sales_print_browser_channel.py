# case_ids: UI-027, UI-062
"""销售单与其它单据**同一条 HTML 打印通道**守卫（issue #10567）。

## 背景

issue #9864（2026-12-15）曾把销售单改成 PDF 通道：点「打印」先截图 → 生成单页 PDF →
新标签页打开，用户还要再点一次打印。用户 2026-12-26 逐字：

> 为什么销售单打印会先弹出图中的页面，而其他单据不需要，我希望销售单和其他单据一样

⇒ issue #10567 撤掉 PDF 通道，销售单回到与报价单 / 加工单 / 水洗唛相同的
`usePrintDoc().requestPrint` → `window.print()` 通道（点打印直接弹浏览器打印框）。

## 冻结判据（每条可单独变红；见 `test_discriminating_power`）

| # | 判据 | 红证 |
|---|---|---|
| R1 | 订单详情 `printDoc` 对所有 target 走 `await requestPrint(target)`，**没有** `target === 'sales'` 特例；页面不出现 `window.open` / `printSalesPdf` / PDF 生成调用 | 把 sales 特例加回来 ⇒ 红 |
| R2 | `SalesDoc` 恢复 HTML 打印约定：`print-doc`、条件化 `@page`（`printTarget === 'sales'` + `printPageRule(media)`）、`body > *:not(.print-doc)`、`data-print-target='sales'`、portal（非 inline） | 去掉 `print-doc` / 条件化 / portal ⇒ 红 |
| R3 | PDF 通道模块 `lib/pdf-print.ts` 已删除（不再有第二套打印实现） | 文件复活 ⇒ 红 |
| R4 | 其它单据仍走 `requestPrint`（`window.print()` 唯一入口不变） | 删掉 `requestPrint(target)` ⇒ 红 |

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


def _read(rel: str) -> str:
    path = REPO_ROOT / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移不得退化成静默跳过")
    return path.read_text(encoding="utf-8")


def _fingerprint(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _print_doc_body(page_code: str) -> str:
    """取 `const printDoc = (target: PrintTarget) => { ... }` 函数体（缩进感知：收在 2 空格缩进的 `}`）。"""
    match = re.search(
        r"const printDoc\s*=\s*(?:async\s*)?\(\s*target:\s*PrintTarget[^)]*\)(?:\s*:\s*Promise<boolean>)?\s*=>\s*\{([\s\S]*?)\n  \}\n",
        page_code,
    )
    if not match:
        raise AssertionError(f"{ORDER_PAGE} 里找不到 printDoc 函数 —— 判据 fail-closed")
    return match.group(1)


def _order_routing_problems(page_code: str) -> list[str]:
    """R1 + R4：所有 target（含销售单）都走 requestPrint；没有 PDF 通道残留。"""
    problems: list[str] = []
    try:
        body = _print_doc_body(page_code)
    except AssertionError as exc:
        return [str(exc)]
    if "await requestPrint(target)" not in body:
        problems.append("printDoc 里没有 `await requestPrint(target)` —— 系统打印通道断了")
    if re.search(r"target\s*===\s*'sales'", body):
        problems.append("printDoc 里又出现了 `target === 'sales'` 特例 —— 销售单不再与其它单据同通道")
    for marker in ("printSalesPdf", "buildPdfFromPngBlob", "captureNodeToPngBlob", "window.open("):
        if marker in page_code:
            problems.append(f"订单详情页仍出现 PDF 通道痕迹 `{marker}` —— 销售单不许再开 PDF 中间页")
    return problems


def _sales_doc_problems(sales_code: str) -> list[str]:
    """R2：SalesDoc 恢复与其它单据一致的 HTML 打印隔离约定。"""
    problems: list[str] = []
    for marker in (
        "sales-print-area print-doc",
        "body > *:not(.print-doc)",
        "data-print-target",
        "createPortal(doc, document.body)",
    ):
        if marker not in sales_code:
            problems.append(f"SalesDoc 缺少 HTML 打印通道标记 `{marker}`")
    if not re.search(
        r"printTarget\s*===\s*'sales'\s*&&\s*<style>\{printPageRule\(media\)\}</style>",
        sales_code,
    ):
        problems.append(
            "SalesDoc 的 @page 没有条件化到 `printTarget === 'sales' && <style>{printPageRule(media)}</style>`"
            " —— 同页多份单据时会互相顶掉纸型（issue #5914 / #10567）"
        )
    if "display: none" not in sales_code and "display:none" not in sales_code:
        problems.append("SalesDoc 缺少屏幕态隐藏规则（打印隔离不成立）")
    return problems


def test_r1_r4_order_page_routes_sales_through_request_print():
    page_code = java_code(_read(ORDER_PAGE))
    problems = _order_routing_problems(page_code)
    assert problems == [], "销售单打印路由不合格（issue #10567）：\n  " + "\n  ".join(problems)


def test_r2_sales_doc_uses_shared_html_print_isolation():
    sales_code = java_code(_read(SALES_DOC))
    problems = _sales_doc_problems(sales_code)
    assert problems == [], "SalesDoc HTML 打印隔离不合格（issue #10567）：\n  " + "\n  ".join(problems)


def test_r3_pdf_channel_module_is_removed():
    assert not (REPO_ROOT / PDF_BUILDER).exists(), (
        f"{PDF_BUILDER} 仍存在 —— issue #10567 已撤掉 PDF 通道，不应保留第二套打印实现"
    )


def test_r4_window_print_entry_unchanged():
    lib_code = java_code(_read(PRINT_DOC_LIB))
    assert "window.print()" in lib_code, "print-doc.ts 里找不到 window.print() —— HTML 打印唯一入口不见了"


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每条判据都能单独判红，且原文不红。"""
    page = java_code(_read(ORDER_PAGE))
    sales = java_code(_read(SALES_DOC))

    assert _order_routing_problems(page) == []
    assert _sales_doc_problems(sales) == []

    # R1 红证：把 sales 特例加回 printDoc ⇒ 红
    special = page.replace(
        "await requestPrint(target)",
        "if (target === 'sales') return true\n      await requestPrint(target)",
        1,
    )
    assert special != page, "R1 注入未生效（锚点漂移）"
    assert _order_routing_problems(special), "sales 特例加回来后没判红 ⇒ R1 是空判据"

    # R1 红证：页面再出现 window.open / 截图 PDF 生成调用 ⇒ 红
    reopened = page + "\nconst x = window.open('', '_blank')\n"
    assert _fingerprint(reopened) != _fingerprint(page)
    assert _order_routing_problems(reopened), "页面复活 window.open 却没判红 ⇒ R1 是空判据"

    # R4 红证：删掉 requestPrint ⇒ 红
    no_print = page.replace("await requestPrint(target)", "await Promise.resolve()", 1)
    assert no_print != page, "R4 注入未生效"
    assert _order_routing_problems(no_print), "删掉 requestPrint 后没判红 ⇒ R4 是空判据"

    # R2 红证：去掉条件化 / 共享 print-doc ⇒ 红
    everywhere = sales.replace(
        "printTarget === 'sales' && <style>{printPageRule(media)}</style>",
        "<style>{printPageRule(media)}</style>",
        1,
    )
    assert everywhere != sales, "R2 注入未生效"
    assert _sales_doc_problems(everywhere), "去掉 @page 条件化后没判红 ⇒ R2 是空判据"
    without_marker = sales.replace("sales-print-area print-doc", "sales-print-area", 1)
    assert without_marker != sales, "R2 注入（print-doc）未生效"
    assert _sales_doc_problems(without_marker), "去掉 print-doc 后没判红 ⇒ R2 是空判据"

    assert _order_routing_problems(page) == []  # 对照：原文不红
    assert _sales_doc_problems(sales) == []
