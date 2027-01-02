# case_ids: UI-027, UI-062
"""销售单**只保留针式一版** + 布料单销售单列与报价单同源 守卫（issue #11086 / #11098）。

## 用户原话

- 2027-01-02（#11086）：「销售单 A4 版本可以移除…如果需要 A4 版本完全可直接打印报价单」
- 2027-01-02（#11098）：「布料单的销售单还有点问题，1，仍然没有移除A4版面，
  2.布料单的销售单的列可以和报价单的完全一致」

## 冻结判据（逐条可红）

| # | 判据 | 红证（怎么让它单独变红） |
|---|---|---|
| M1 | 订单详情页不再提供销售单纸型选择（无 `SALES_PRINT_MEDIA_CHOICES` / `mediaOptions` / 本机偏好读写 / `salesMedia` 状态） | 把纸型选项或本机偏好加回页面 ⇒ 红 |
| M2 | 订单页销售单介质取介质矩阵登记值（`PRINT_TARGET_SPECS[target].media`）；打印流水 `mediaId` 同源 | 改成读本机 A4 偏好 ⇒ 红 |
| M3 | 打印页 `/print/[token]` 销售单一律落 `PRINT_TARGET_SPECS.sales.media`（布料 / 加工都不再看任务里的 A4） | 恢复 `info.mediaId` 或布料例外 ⇒ 红 |
| M4 | 销售单（订单页页级 + 预览 + 打印页）都走报价单版式 `ProcessingSalesDoc`，不再挂载 `SalesDoc` | 把 `SalesDoc` 挂回销售单位 ⇒ 红 |
| M5 | 销售单纸型本机偏好模块已删除，且 `src/**` 不再引用 | 加回 `sales-print-media.ts` / 常量引用 ⇒ 红 |
| M6 | 布料单销售单列 = 布料单报价单列：两处都 import 同一份 `FABRIC_QUOTATION_COLUMN_META`（库内唯一列清单） | 任一处改回本地列清单 / 删 import ⇒ 红 |
| M7 | 布料单明细行与报价单同源（`buildQuotationDetailRows(item, { fabric })`），列头顺序 = 售卖方式/门幅货号/用料项目/用料数量/单价/小计 | 改成不带 fabric 参数 / 列头漂移 ⇒ 红 |
| M8 | `PrintDocPreview` 的纸型槽保持通用（不写死 sales），且只有多个选项才显示选择器 | 写死 sales / 恒显示 ⇒ 红 |

⚠️ 判据按**去注释后的代码**判定（文件头会写反例说明）。
"""
from __future__ import annotations

import re
from pathlib import Path

from unit_ci_workflows._source_parsing import java_code

REPO_ROOT = Path(__file__).resolve().parents[2]
SRC = REPO_ROOT / "frontend" / "admin-web" / "src"
ORDER_PAGE = "frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx"
PRINT_PAGE = "frontend/admin-web/src/app/print/[token]/page.tsx"
PREVIEW = "frontend/admin-web/src/components/orders/PrintDocPreview.tsx"
PROCESSING_SALES = "frontend/admin-web/src/components/orders/ProcessingSalesDoc.tsx"
QUOTATION = "frontend/admin-web/src/components/orders/QuotationDoc.tsx"
COLUMNS_LIB = "frontend/admin-web/src/lib/quotation-columns.ts"
SALES_MEDIA_LIB = "frontend/admin-web/src/lib/sales-print-media.ts"

FABRIC_LABELS = ["售卖方式", "门幅货号", "用料项目", "用料数量", "单价", "小计"]


def _read(rel: str) -> str:
    path = REPO_ROOT / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移不得退化成静默跳过")
    return path.read_text(encoding="utf-8")


# ── M1 + M2：订单页 ────────────────────────────────────────────────────────


def _order_page_problems(code: str) -> list[str]:
    problems: list[str] = []
    for marker, why in (
        ("SALES_PRINT_MEDIA_CHOICES", "销售单纸型选项又回到订单页"),
        ("readSalesPrintMedia", "本机销售单纸型偏好又被读取"),
        ("saveSalesPrintMedia", "本机销售单纸型偏好又被写入"),
        ("salesMedia", "销售单纸型状态又回到订单页"),
        ("mediaOptions=", "订单页又给预览传纸型选项"),
        ("onMediaChange=", "订单页又接纸型切换回调"),
        ("<SalesDoc", "订单页又把 SalesDoc 挂回销售单位"),
    ):
        if marker in code:
            problems.append(f"{why}（出现 `{marker}`）")
    if "PRINT_TARGET_SPECS[target].media" not in code:
        problems.append("订单页销售单介质没有取介质矩阵登记值（`PRINT_TARGET_SPECS[target].media`）")
    if code.count("<ProcessingSalesDoc") < 2:
        problems.append("订单页页级 / 预览销售单没有都走 ProcessingSalesDoc（报价单版式）")
    if "mediaId: printMediaOf(target)" not in code:
        problems.append("打印流水 mediaId 没有走 printMediaOf(target)（须与介质矩阵一致）")
    return problems


# ── M3 + M4：打印页 ────────────────────────────────────────────────────────


def _print_page_problems(code: str) -> list[str]:
    problems: list[str] = []
    if not re.search(
        r"info\.docTarget === 'sales'\s*\?\s*PRINT_TARGET_SPECS\.sales\.media", code
    ):
        problems.append("打印页销售单没有一律落连续纸（`PRINT_TARGET_SPECS.sales.media`）")
    if "isFabricOrder" in code or "fabricOrder" in code:
        problems.append("打印页还在按布料 / 加工区分销售单纸型（issue #11098：销售单统一仅针式）")
    if "<SalesDoc" in code:
        problems.append("打印页又挂载 SalesDoc（销售单应统一走 ProcessingSalesDoc）")
    if "<ProcessingSalesDoc" not in code:
        problems.append("打印页销售单没有走 ProcessingSalesDoc")
    return problems


# ── M5：本机偏好模块已删除 ─────────────────────────────────────────────────


_PREFERENCE_MARKERS = (
    "SALES_PRINT_MEDIA_CHOICES",
    "SALES_PRINT_MEDIA_STORAGE_KEY",
    "migao.print.sales-media",
    "readSalesPrintMedia",
    "saveSalesPrintMedia",
)


def _preference_problems(references: dict[str, str]) -> list[str]:
    problems: list[str] = []
    if (REPO_ROOT / SALES_MEDIA_LIB).exists():
        problems.append("销售单纸型本机偏好模块又回来了（`lib/sales-print-media.ts`）")
    for rel, code in sorted(references.items()):
        hits = [marker for marker in _PREFERENCE_MARKERS if marker in code]
        if hits:
            problems.append(f"{rel} 仍引用销售单纸型本机偏好：{hits}")
    return problems


def _src_references() -> dict[str, str]:
    return {
        str(path.relative_to(REPO_ROOT)): path.read_text(encoding="utf-8")
        for path in sorted(SRC.rglob("*"))
        if path.suffix in {".ts", ".tsx"} and path.is_file()
    }


# ── M6 + M7：布料单销售单列与报价单同源 ────────────────────────────────────


def _fabric_column_problems(
    lib_code: str, quotation_code: str, sales_code: str
) -> list[str]:
    problems: list[str] = []
    if "export const FABRIC_QUOTATION_COLUMN_META" not in lib_code:
        problems.append("`lib/quotation-columns.ts` 没有导出 FABRIC_QUOTATION_COLUMN_META（唯一列清单）")
    match = re.search(
        r"FABRIC_QUOTATION_COLUMN_META[^=]*=\s*\[(.*?)\]\s*(?:\n|$)", lib_code, re.S
    )
    labels = re.findall(r"label:\s*'([^']+)'", match.group(1)) if match else []
    if labels != FABRIC_LABELS:
        problems.append(f"布料单列头不是 {'/'.join(FABRIC_LABELS)}：{labels}")
    definitions = sum(
        1
        for path in SRC.rglob("*.ts")
        if path.is_file()
        and re.search(r"FABRIC_QUOTATION_COLUMN_META\s*(?::[^=\n]+)?=\s*\[", path.read_text(encoding="utf-8"))
    )
    definitions += sum(
        1
        for path in SRC.rglob("*.tsx")
        if path.is_file()
        and re.search(r"FABRIC_QUOTATION_COLUMN_META\s*(?::[^=\n]+)?=\s*\[", path.read_text(encoding="utf-8"))
    )
    if definitions != 1:
        problems.append(f"布料单列清单在 src/** 里定义了 {definitions} 份（应为 1 份）")
    for name, code in (("布料单报价单", quotation_code), ("布料单销售单", sales_code)):
        if not re.search(
            r"fabric\s*\?\s*FABRIC_QUOTATION_COLUMN_META\s*:\s*QUOTATION_COLUMN_META", code
        ):
            problems.append(
                f"{name} 没有与报价单共用布料列清单（缺 `fabric ? FABRIC_QUOTATION_COLUMN_META : QUOTATION_COLUMN_META`）"
            )
    if "buildQuotationDetailRows(item, { fabric })" not in sales_code:
        problems.append("布料单销售单明细行没有走报价单同源构建器（`buildQuotationDetailRows(item, { fabric })`）")
    return problems


# ── M8：预览层纸型槽保持通用 ───────────────────────────────────────────────


def _preview_problems(preview_code: str) -> list[str]:
    problems: list[str] = []
    for marker in ("mediaOptions?:", "onMediaChange?:", "mediaOf?:"):
        if marker not in preview_code:
            problems.append(f"PrintDocPreview 缺少通用纸型槽 prop：`{marker}`")
    if "mediaOptions.length > 1" not in preview_code:
        problems.append("PrintDocPreview 对单个选项也显示纸型选择器（应只在 >1 时才出现）")
    if "mediaOptions.map(" not in preview_code:
        problems.append("PrintDocPreview 没有按调用方给的 mediaOptions 渲染选项")
    if "salesMedia" in preview_code:
        problems.append("PrintDocPreview 里写死了销售单业务（salesMedia）—— 通用层只该渲染调用方给的选项")
    return problems


# ── 用例 ───────────────────────────────────────────────────────────────────


def test_order_page_has_no_sales_media_choice():
    problems = _order_page_problems(java_code(_read(ORDER_PAGE)))
    assert problems == [], "订单页销售单纸型不合格（issue #11086 / #11098）：\n  " + "\n  ".join(problems)


def test_print_page_forces_continuous_sales_media():
    problems = _print_page_problems(java_code(_read(PRINT_PAGE)))
    assert problems == [], "打印页销售单纸型不合格（issue #11086 / #11098）：\n  " + "\n  ".join(problems)


def test_sales_media_preference_module_removed():
    refs = _src_references()
    problems = _preference_problems(refs)
    assert problems == [], "销售单纸型本机偏好未清干净（issue #11098）：\n  " + "\n  ".join(problems)


def test_fabric_sales_columns_match_fabric_quotation():
    problems = _fabric_column_problems(
        java_code(_read(COLUMNS_LIB)),
        java_code(_read(QUOTATION)),
        java_code(_read(PROCESSING_SALES)),
    )
    assert problems == [], "布料单销售单列与报价单不同源（issue #11098）：\n  " + "\n  ".join(problems)


def test_preview_media_slot_is_generic():
    problems = _preview_problems(java_code(_read(PREVIEW)))
    assert problems == [], "PrintDocPreview 的纸型槽不合格：\n  " + "\n  ".join(problems)


def test_discriminating_power():
    """注入式红证（内存变异，不写盘）：每条判据都能单独判红，且原文不红。"""
    page = java_code(_read(ORDER_PAGE))
    print_page = java_code(_read(PRINT_PAGE))
    preview = java_code(_read(PREVIEW))
    lib = java_code(_read(COLUMNS_LIB))
    quotation = java_code(_read(QUOTATION))
    sales = java_code(_read(PROCESSING_SALES))
    refs = _src_references()

    assert _order_page_problems(page) == []
    assert _print_page_problems(print_page) == []
    assert _preview_problems(preview) == []
    assert _preference_problems(refs) == []
    assert _fabric_column_problems(lib, quotation, sales) == []

    # M1/M2 红证：纸型选项回到订单页 / 介质改读本机偏好 ⇒ 红
    with_choices = page + "\nconst x = SALES_PRINT_MEDIA_CHOICES\n"
    assert _order_page_problems(with_choices), "纸型选项加回订单页却没判红 ⇒ M1 是空判据"
    local_pref = page.replace("PRINT_TARGET_SPECS[target].media", "salesMedia", 1)
    assert local_pref != page, "M2 注入未生效（锚点漂移）"
    assert _order_page_problems(local_pref), "订单页改读本机偏好却没判红 ⇒ M2 是空判据"
    no_preview_sales = page.replace("<ProcessingSalesDoc", "<span", 1)
    assert _order_page_problems(no_preview_sales), "销售单不挂 ProcessingSalesDoc 却没判红 ⇒ M4 是空判据"

    # M3 红证：打印页恢复布料例外 / 不看矩阵 ⇒ 红
    fabric_exception = print_page + "\nconst fabricOrder = isFabricOrder([])\n"
    assert _print_page_problems(fabric_exception), "打印页恢复布料例外却没判红 ⇒ M3 是空判据"
    task_media = print_page.replace("PRINT_TARGET_SPECS.sales.media", "info.mediaId", 1)
    assert task_media != print_page, "M3 注入未生效（锚点漂移）"
    assert _print_page_problems(task_media), "打印页改回任务纸型却没判红 ⇒ M3 是空判据"

    # M5 红证：src 再引用本机偏好 ⇒ 红
    leaked = dict(refs)
    leaked["frontend/admin-web/src/app/x.tsx"] = "export const k = 'migao.print.sales-media'\n"
    assert _preference_problems(leaked), "重新引用销售单纸型偏好却没判红 ⇒ M5 是空判据"

    # M6/M7 红证：列头漂移 / 销售单改回本地列清单 / 不带 fabric 明细行 ⇒ 红
    bad_labels = lib.replace("label: '售卖方式'", "label: '方式'", 1)
    assert _fabric_column_problems(bad_labels, quotation, sales), "列头漂移却没判红 ⇒ M6 是空判据"
    local_columns = sales.replace(
        "fabric ? FABRIC_QUOTATION_COLUMN_META : QUOTATION_COLUMN_META",
        "fabric ? LOCAL_FABRIC_COLUMNS : QUOTATION_COLUMN_META",
        1,
    )
    assert local_columns != sales, "M6 注入未生效（锚点漂移）"
    assert _fabric_column_problems(lib, quotation, local_columns), "销售单改回本地列清单却没判红 ⇒ M6 是空判据"
    no_fabric_rows = sales.replace("buildQuotationDetailRows(item, { fabric })", "buildQuotationDetailRows(item)")
    assert no_fabric_rows != sales, "M7 注入未生效（锚点漂移）"
    assert _fabric_column_problems(lib, quotation, no_fabric_rows), "明细行不带 fabric 却没判红 ⇒ M7 是空判据"

    # M8 红证：预览层写死销售单 / 单选项也显示选择器 ⇒ 红
    hardcoded = preview + "\nconst business = 'salesMedia'\n"
    assert _preview_problems(hardcoded), "预览层写死销售单业务却没判红 ⇒ M8 是空判据"
    always_shown = preview.replace("mediaOptions.length > 1", "mediaOptions.length > 0")
    assert _preview_problems(always_shown), "单选项也显示选择器却没判红 ⇒ M8 是空判据"
