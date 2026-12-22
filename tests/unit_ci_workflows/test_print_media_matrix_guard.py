# case_ids: UI-040, UI-061, UI-062, UI-063, UI-128, UI-138
"""打印**介质矩阵**守卫（issue #5651）—— 让「又一个 A4 模板」式蔓延进不来。

## 病根（实测，不是推断）

客户现行四种单据里，MIGAO 只有两种半；而销售单的介质是**三联纸**（针式点阵 + 连续纸 +
压感复写）—— 实测 `三联` / `针式` / `压感` / `连续纸` **全仓 0 命中**，即**零支持**。
介质若不显式分层，新单据只会**再抄一份 A4 模板**：抄出来的那份 `@page` 与字段映射
**没有任何东西**会拦住它漂移（纸面尺寸错 = 打废纸、字段错 = 账实不符，两者都不出声）。

## 冻结口径（四条判据，逐条可红）

| # | 判据 | 红证（怎么让它**单独**变红） |
|---|---|---|
| C1 | **登记表非空 + 路径存在 + 介质 id 在矩阵里**（路径漂移不得静默跳过） | 清空登记表 / 改坏路径 / 写一个矩阵里没有的介质 id ⇒ 红 |
| C2 | 每份受管单据的 `@page` **逐字等于**矩阵里它声明的介质（不许各写一份） | 把 `pageSize` 改一位（`A4`→`A3`）或让单据自写 `@page { size: A5 }` ⇒ 该单据红 |
| C3 | **未声明介质的可打印单据 ⇒ 红**（扫 `src/**` 的门户式单据：`createPortal` + `-print-area`） | 新增一个带 `createPortal` + `*-print-area` 的组件但不登记 ⇒ 红 |
| C4 | **待实测登记必须存在**：非 `measured` 的介质要有非空 `pendingMeasurements`（且 ≥3 条） | 删掉三联纸的 `pendingMeasurements` ⇒ 红 |
| C5 | **单份字段映射**：每张单据的列清单（有序标签串）在 `src/**` 里**恰好出现在一个文件** | 把销售单的列清单复制一份（如「A4 版」）⇒ 红 |
| C6 | 注入式红证 + **内容指纹**自证（禁 mtime / size，issue #4260） | 注入未生效 ⇒ 红（红证自己是空断言） |
| C13 | **同一份单据两种纸型**（issue #8107：水洗唛常规唛 50×140 + 专属唛 50×80）⇒ 两种 `@page` 都在射程：命名页 `printNamedPageRule` 带出来的介质必须在 `PRINT_DOCS` 登记，登记的每种纸也必须真被用到（**双向对称**） | 少登记一种（命名页用了未登记介质）/ 登记了却没人用（删命名页）/ 同一单据自写 `@page` 字面量 ⇒ 红 |
| C8 | **纸面不印工序清单**（issue #7274：用户逐字「工序细节不用在打印单上，移除掉工序相关的表格信息」） | 把工序清单（`operationsByItem` / `OPERATIONS_DOC_COLUMNS` / `processing-doc-operation`）接回任一受管打印单据 ⇒ 红 |
| C9 | **加工项绑在商品行下、一行文案、走单一构建器**（issue #7275 用户逐字「加工项表格应该用一行表达…比如改成a+b+c这样？」→ #7605 数据二态 → #7891 用户逐字「发货单的加工项需要和商品绑定…商品下面是加工项…都放在加工项那一栏里面」） | 退回表外一行（`shipment-processing-items` 锚点）/ 退回逐项两列表（`<DocTh>加工项</DocTh>`）/ 本地另拼一份文案（不 import `@/lib/processing-item-text`）/ 构建器里塞回 `×` ⇒ 红 |
| C11 | **纸面扫码码值只取服务端下发**（issue #7530）：受管打印单据里不得出现扫码短链路径段（`/o/` 作业单级 · `/s/` 部位级）—— 前端拼域名 / 路径段 = 第二份真值，而**纸上的码印出去就收不回来** | 把销售单的码值改成 `` `${base}/o/${processingOrder.short_code}` `` ⇒ 红 |
| C12 | **客户可见纸面不出现内部短码**（issue #7608）：销售单 / 报价单 / 发货单 / 加工单不得读取或渲染`short_code`（客户拿到的那张纸只印「扫码报工」+ 码值；短码归工人侧：任务卡 / 工人端输入框） | 把短码行加回销售单（读 `processingOrder.short_code`）⇒ 红 |
| C10 | **纸面不带浏览器页眉页脚**（issue #7309：用户逐字「我建议拿掉打印的页头和页脚」，附打印成品截图；**2026-10-25 收口到全矩阵**：用户逐字「我希望做到即使勾着也不要打印出页眉和页脚」） | 浏览器打印介质的上下 `@page` 边距**只要不是 0** 就红（8.7mm 是实测下限、不是容忍度）/ `contentInset` 缺失 / 单据容器不带内缩 + `box-decoration-break: clone` ⇒ 红 |

⚠️ **判据按「去注释后的代码」判定**：各单据的文件头都**用注释解释**这些坑（会写出反例），
按原文判定会把解释性注释判成违规 = 假红。故本文件自带字符串感知的注释剥离器。

⚠️ **C5 为什么用「列清单的有序标签串」而不是 grep 组件名**：介质是**参数**，同一个单据换介质
**不该**长出第二个组件；而「抄一份映射」在文本上必然留下**同一串有序列名**。判据不认文件名、
只认那串列名 ⇒ 改名绕过无效（改名后列名串照样被数到 2 个文件）。
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SRC = REPO_ROOT / "frontend" / "admin-web" / "src"
MATRIX_JSON = SRC / "lib" / "print-media.json"

#: 受管**可打印单据**登记表：（文件, 申报的介质 id / 介质 id 元组）
#: 🔴 新增任何门户式打印单据都必须在这里登记介质（C3 会扫出未登记者）——
#: 「这张单据印在什么纸上」是**必答项**，不是注释里的一句话。
#: 📌 元组形态用于「同一份单据印两种纸」（issue #8107：水洗唛常规唛 50×140 + 专属唛 50×80，
#:    靠 CSS 命名页 `@page wash-label-option` 在同一次出纸里并存）—— C2 要求
#:    **登记的每一种纸都必须真的被 @page 用到、用到的每一种纸都必须登记**（两边不对称 ⇒ 红）。
PRINT_DOCS: tuple[tuple[str, str | tuple[str, ...]], ...] = (
    ("frontend/admin-web/src/components/orders/QuotationDoc.tsx", "a4"),
    ("frontend/admin-web/src/components/orders/ProcessingDoc.tsx", "a4"),
    (
        "frontend/admin-web/src/components/production/TaskCardPrint.tsx",
        ("label-50x140", "label-50x110-option"),
    ),
)

#: **PDF 通道**的纸面单据登记表（issue #9864）：销售单自 2026-12-15 用户裁定「选选择B」起
#: 不再经 `window.print()` / `@page` 上纸（Chrome 158 起 `@page` 边距 0 压不住页眉页脚），
#: 改为「预览纸框截图 → 单页 241×140mm PDF → 新标签页打开 PDF 打印」。
#: ⇒ 它不在 `PRINT_DOCS`（那份表守 HTML 打印的 `@page` / 内缩），但**仍然是一张受管单据**：
#: C1 校验登记有效、C7/C8/C11/C12 仍扫它的纸面代码、C14 守它的纸型来源
#: （MediaBox 必须从 `printPageBoxMm` 的介质矩阵取，不许另写 241/140；`SalesDoc` 仍读矩阵取值）。
PDF_PRINT_DOCS: tuple[tuple[str, str], ...] = (
    ("frontend/admin-web/src/components/orders/SalesDoc.tsx", "continuous-241x140"),
)

#: **全部纸面单据**（HTML 打印通道 + PDF 通道）—— 「纸面上不许出现什么」的判据（C7/C8/C11）扫描面。
ALL_PAPER_DOCS: tuple[tuple[str, str | tuple[str, ...]], ...] = PRINT_DOCS + PDF_PRINT_DOCS


def _declared_media(entry: tuple[str, str | tuple[str, ...]]) -> tuple[str, ...]:
    """登记项的介质 id 元组（单张纸 = 1 元组；两种纸长 = 2 元组）。"""
    media = entry[1]
    return tuple(media) if isinstance(media, (tuple, list)) else (media,)

#: 单份字段映射：（单据名, 实现文件, 有序列清单）
#: 列清单**全仓只许出现在一个文件里** —— 介质是参数，不是复制粘贴（issue #5651 核心架构要求）。
SINGLE_PROJECTION: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "加工单",
        "frontend/admin-web/src/components/orders/ProcessingDoc.tsx",
        # issue #7901（用户 2026-10-27「面料单移除红框的行列」）+ issue #7909（同日「加工单也要移除」）：
        # 「品名」列 /「帘种」「尺寸」两列退场 ⇒ 9 列变 6 列；两型（加工单 / 面料单）同一套列；
        # issue #9986（用户 2026-12-16「加工单的加工费组合也要和报价单一样变成列展示，并加黑加粗」）：
        # 「加工费组合」由补位行改为独立列（门幅之后）⇒ 7 列；
        # issue #9988：列头改「加工项」；issue #9989（「加工单也加一个帘种 放到第一列」）：加回帘种并置首列 ⇒ 8 列
        # issue #10024（用户 2026-12-17「报价单和加工单上的数量改成用料」）：列头「数量」改「用料」
        # issue #10166（用户 2026-12-19「水洗唛上面展示的信息，在单据上也需要展示出来」）：补「尺寸」「褶法」⇒ 10 列
        ("帘种", "货号", "颜色", "门幅", "尺寸", "加工项", "褶法", "用料", "批号", "备注"),
    ),
    (
        "销售单",
        "frontend/admin-web/src/components/orders/SalesDoc.tsx",
        # issue #7530（用户 2026-10-23「销售单不要品名」）：「品名」列退场 ⇒ 9 列变 8 列；
        # issue #7625（用户 2026-10-24「给所有打印预览表格都加一列…」）：「门幅」后补「帘种」⇒ 9 列；
        # issue #9979（用户 2026-12-16「移除序号这一列，把帘种放到第一列」）：序号退场、帘种置首列 ⇒ 8 列
        # issue #10166（用户 2026-12-19）：补「尺寸」「褶法」（水洗唛同源取值口）⇒ 10 列
        ("帘种", "货号", "颜色", "门幅", "尺寸", "褶法", "数量", "单位", "单价", "金额"),
    ),
)

# ── C7 的判据面（issue #6869）─────────────────────────────────────────────────
#: 纸面「商品 SKU 身份」的**唯一读取口**（`frontend/admin-web/src/lib/order-item-sku.ts`）
ITEM_SKU_READER = "orderItemSku("
#: 纸面「物流方式」的**唯一读取口**（`frontend/admin-web/src/lib/logistics.ts`）
FREIGHT_READERS: tuple[str, ...] = ("freightText(", "logisticsTypeText(")
#: 响应里**不存在**的键（在打印单据里直接读 ⇒ 纸面那一列恒空；issue #6869 的根因）
PHANTOM_ITEM_FIELDS: tuple[str, ...] = ("item.productCode", "item.color")
#: 「这份单据印商品明细行」的形态标记（两条同时出现才算）
_ITEM_TABLE_MARKERS: tuple[str, ...] = ("items.map(", "<DocTd")

#: 门户式打印单据的形态（判据 C3 的扫描依据）：`createPortal` + `-print-area` 容器类
_PORTAL_RE = re.compile(r"createPortal\s*\(")
_PRINT_AREA_RE = re.compile(r"['\"`][a-zA-Z0-9_-]*-print-area\b")
#: `@page { size: X; margin: Y; }` 字面量（唯一合法写法 = 与矩阵逐字一致）
_PAGE_LITERAL_RE = re.compile(r"@page\s*\{\s*size:\s*([^;]+);\s*margin:\s*([^;]+);\s*\}")
#: 介质矩阵读取口调用：`printPageRule('a4')`（字面量形式 —— 单据只印一种纸）。
#: 🔴 issue #7776 的**动态纸长**写法（`printPageRuleForLength(...)`）随 issue #7816 退场
#: （用户 2026-10-26 裁定水洗唛固定 50×150）⇒ 本正则只认 `printPageRule`：有人把动态写法加回来 ⇒
#: 介质 id 解析不出来 ⇒ C2 直接红（不是静默放过）。
_PAGE_RULE_CALL_RE = re.compile(r"printPageRule\(\s*'([a-z0-9-]+)'")
#: 命名 `@page` 的写法（issue #8107）：`printNamedPageRule('<名字>', '<介质id>')` ——
#: 同一份单据印两种纸时靠它让两种纸高并存。🔴 **它带出来的介质 id 同样必须在 `PRINT_DOCS` 登记**
#: （漏登记 = 那张短纸无人负责：纸型改了没有任何东西会红）。
_NAMED_PAGE_CALL_RE = re.compile(r"printNamedPageRule\(\s*'[A-Za-z0-9_-]+'\s*,\s*'([a-z0-9-]+)'\s*\)")
#: 介质矩阵读取口调用：`printPageRule(media)`（**参数化**形式 —— 同一单据可切介质）
_PAGE_RULE_PARAM_RE = re.compile(r"printPageRule\(\s*([A-Za-z_$][\w$]*)\s*\)")
#: 剥注释时要跳过的文件（二进制 / 大文件）与扫描范围
_TS_SUFFIXES = (".ts", ".tsx")
_SKIP_DIRS = {"node_modules", ".next", "coverage", "dist", "build"}


def _read(rel: str) -> str:
    """读一个受管文件；**不存在 ⇒ 直接失败**（路径漂移不得退化成静默跳过 = 空跑通过）。"""
    path = REPO_ROOT / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} —— 路径漂移 / 文件被删 ⇒ 红（**不得**静默跳过）")
    return path.read_text(encoding="utf-8")


def _strip_comments(src: str) -> str:
    """剥掉 `//` 与 `/* */` 注释（**字符串字面量内的不剥**，含模板串）。

    各单据的文件头**用注释解释**这些坑（会写出反例式的 `@page` / 列清单），
    按原文判定会把解释性注释判成违规 —— 那是假红，会逼人删掉解释性注释。
    （与 `test_print_doc_convention_guard.py` 的同类实现各自独立：本守卫在 CI 里与它同批收集，
    共享实现会引入「谁先 import 谁生效」的隐式耦合。）
    """
    out: list[str] = []
    i, n = 0, len(src)
    quote: str | None = None
    while i < n:
        ch = src[i]
        if quote is not None:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(src[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
            i += 1
            continue
        if ch in "\"'`":
            quote = ch
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and src[i + 1] == "/":
            while i < n and src[i] != "\n":
                i += 1
            continue
        if ch == "/" and i + 1 < n and src[i + 1] == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                i += 1
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _matrix() -> dict[str, dict]:
    """介质矩阵（真值源 = `frontend/admin-web/src/lib/print-media.json`）。"""
    if not MATRIX_JSON.is_file():
        raise AssertionError(f"介质矩阵不存在：{MATRIX_JSON.relative_to(REPO_ROOT)} ⇒ 判据无从判定（红）")
    data = json.loads(MATRIX_JSON.read_text(encoding="utf-8"))
    media = data.get("media")
    if not isinstance(media, list) or not media:
        raise AssertionError("介质矩阵 `media` 为空 ⇒ 本守卫会**空跑通过**（判据必须能判红）")
    return {str(spec.get("id")): spec for spec in media}


def _src_files() -> list[Path]:
    """`src/**` 下的 TS/TSX 文件（跳过构建产物目录）。"""
    files: list[Path] = []
    for path in sorted(SRC.rglob("*")):
        if not path.is_file() or path.suffix not in _TS_SUFFIXES:
            continue
        if _SKIP_DIRS & set(path.parts):
            continue
        files.append(path)
    return files


# ── 判据本体（纯函数，便于注入式红证）─────────────────────────────────────────

def _doc_page_problems(rel: str, media_ids: tuple[str, ...], code: str, matrix: dict[str, dict]) -> list[str]:
    """C2：单据的 `@page` 必须与矩阵里它申报的介质**同源**（三种合法写法，见下）。

    写法 A `printPageRule('a4')` —— 单据只印一种纸（尺寸天然同源）；
    写法 A′ `printNamedPageRule('<名字>', '<介质id>')` —— 单据印**两种纸**（issue #8107），
           命名页的介质同样必须在登记表里；
    写法 B 自写 `@page { size: X; margin: Y; }` —— 允许，但必须与矩阵**逐字一致**
           （钉等价：防「改矩阵不跟着改」的第二份真值漂移）；
    写法 C `printPageRule(media)` —— **参数化**（同一单据可切介质，issue #5651 的架构目标）：
           此时申报的介质必须是**组件的缺省介质**（字面量出现在该文件里），介质取值域由
           `PrintMediaId` 类型收口、切换后字段映射不变由 TS 用例判（`SalesDoc.test.tsx`）。

    🔴 两种纸长的单据（`media_ids` > 1）必须**双向对称**：用到的每种纸都登记、登记的每种纸都用到
    —— 单边不对称 ⇒ 红（否则「登记了 100mm 但没人用」或「偷偷多打一张别的纸」都不会有人知道）。
    """
    problems: list[str] = []
    if isinstance(media_ids, str):  # 单张纸的单据可以直接传一个 id（红证里就是这么用的）
        media_ids = (media_ids,)
    specs: dict[str, dict] = {}
    for media_id in media_ids:
        spec = matrix.get(media_id)
        if spec is None:
            return [f"申报的介质 `{media_id}` 不在矩阵里（{sorted(matrix)}）—— 未登记的介质 = 纸型无人负责"]
        specs[media_id] = spec

    literal = _PAGE_LITERAL_RE.search(code)
    calls = _PAGE_RULE_CALL_RE.findall(code)
    named = _NAMED_PAGE_CALL_RE.findall(code)
    used = [*calls, *named]
    if used or named:
        # 写法 A / A′：由矩阵生成 ⇒ 尺寸天然同源，只校验 id 与登记表**双向**一致
        if literal is not None:
            problems.append(
                "单据同时自写 `@page { size: … }` 字面量与 `printPageRule(...)` / `printNamedPageRule(...)` "
                "—— 纸型有了两个来源（改一处另一处不会红）"
            )
        for called in used:
            if called not in specs:
                problems.append(
                    f"单据用 `printPageRule('{called}')` / `printNamedPageRule(..., '{called}')` 生成 @page，"
                    f"但登记介质 {media_ids} 里没有它（未登记的介质 = 纸型无人负责）"
                )
        for media_id in media_ids:
            if media_id not in used:
                problems.append(
                    f"登记介质 `{media_id}` 在单据里找不到对应的 @page（`printPageRule` / `printNamedPageRule`）"
                    " —— 登记与实际用法脱节（登记表会退化成一份没人校验的清单）"
                )
        return problems
    if _PAGE_RULE_PARAM_RE.search(code):
        # 写法 C：参数化 —— 申报的介质必须是缺省值（改了缺省却不改登记 ⇒ 红）
        if not any(f"'{media_id}'" in code or f'"{media_id}"' in code for media_id in media_ids):
            problems.append(
                f"单据用 `printPageRule(<变量>)` 参数化介质，但文件里找不到登记介质 {media_ids} "
                "的字面量（= 缺省介质与登记不一致）"
            )
        return problems
    if literal is None:
        problems.append(
            "找不到 `@page` 声明，也找不到 `printPageRule(...)` 调用 —— "
            "「印在什么纸上」没法判定（未声明介质 ⇒ 红）"
        )
        return problems
    if len(specs) > 1:
        return [
            f"单据登记了 {media_ids} 但没有 `printPageRule(...)` / `printNamedPageRule(...)` 调用 —— "
            "多纸型单据不许自写 `@page` 字面量（第二份纸型真值）"
        ]
    # 写法 B：自写字面量 —— 必须与矩阵逐字一致
    media_id = media_ids[0]
    spec = specs[media_id]
    want_size = str(spec.get("pageSize", "")).strip()
    want_margin = str(spec.get("pageMargin", "")).strip()
    got_size, got_margin = literal.group(1).strip(), literal.group(2).strip()
    if got_size != want_size:
        problems.append(
            f"`@page` 尺寸 `{got_size}` 与矩阵里 `{media_id}` 的 `{want_size}` 不一致"
            f"（{rel} 自写了一份纸型 ⇒ 改矩阵不会跟着改，纸面尺寸会静默错）"
        )
    if got_margin != want_margin:
        problems.append(
            f"`@page` 边距 `{got_margin}` 与矩阵里 `{media_id}` 的 `{want_margin}` 不一致"
        )
    return problems


def _pending_problems(matrix: dict[str, dict]) -> list[str]:
    """C4：非 `measured` 的介质**必须**登记待实测清单（否则「通用参数」会被读成实测值）。"""
    problems: list[str] = []
    for media_id, spec in sorted(matrix.items()):
        if str(spec.get("measurement")) == "measured":
            continue
        pending = spec.get("pendingMeasurements")
        if not isinstance(pending, list) or len(pending) < 3:
            problems.append(
                f"介质 `{media_id}` 的 measurement={spec.get('measurement')!r}，"
                f"但待实测清单只有 {len(pending) if isinstance(pending, list) else '非列表'} 条（要求 ≥3）"
                "—— 真机参数拿不到时**必须显式登记**，不许把推定值写成实测值"
            )
            continue
        for item in pending:
            if not str(item).strip():
                problems.append(f"介质 `{media_id}` 的待实测清单里有空条目")
    # 反向：标了 `measured` 却留着待实测项 ⇒ 「待实测」会退化成永久标签
    for media_id, spec in sorted(matrix.items()):
        if str(spec.get("measurement")) == "measured" and spec.get("pendingMeasurements"):
            problems.append(f"介质 `{media_id}` 标了 measured 却仍留着待实测项 ⇒ 二者必须一致")
    return problems


def _projection_hits(columns: tuple[str, ...], files: dict[str, str]) -> list[str]:
    """C5：列清单的有序标签串**出现在哪些文件**（返回值 = 文件相对路径列表）。

    匹配的是「按顺序出现的那串列名」，允许中间夹引号 / 逗号 / 空白 / 换行 ——
    与组件把它写成数组还是多行无关；**复制一份映射必然留下第二处命中**。
    """
    pattern = re.compile(
        r"['\"`]" + r"['\"`]\s*,\s*['\"`]".join(re.escape(label) for label in columns) + r"['\"`]"
    )
    hits: list[str] = []
    for rel, code in sorted(files.items()):
        if pattern.search(code):
            hits.append(rel)
    return hits


# ── C1：登记表非空 + 路径存在 + 介质 id 在矩阵里 ───────────────────────────────

def test_c1_registry_is_not_vacuous_and_points_at_real_media():
    """C1：登记表非空、每个登记路径存在、每个申报的介质 id 在矩阵里。"""
    # issue #7902：发货单整体退场 ⇒ 在册可打印单据 5 → 4（报价单 / 加工单 / 销售单 / 洗水唛）；
    # issue #9864：销售单改走 PDF 通道 ⇒ HTML 打印 4 → 3，移入 PDF_PRINT_DOCS（仍受管，见 C14）
    # 下限跟着在册集合走：再掉一份就必须在这里显式改数（而不是后台少守一份还没人知道）。
    assert len(PRINT_DOCS) >= 3, (
        f"HTML 打印通道的受管单据只剩 {len(PRINT_DOCS)} 份 ⇒ C2/C10 会空跑通过"
    )
    assert len(PDF_PRINT_DOCS) >= 1, (
        f"PDF 通道的受管单据登记被清空 ⇒ 销售单的纸型来源无人守（C14 空跑）"
    )
    matrix = _matrix()
    for entry in ALL_PAPER_DOCS:
        rel = entry[0]
        _read(rel)  # 不存在 ⇒ 抛错（不静默跳过）
        for media_id in _declared_media(entry):
            assert media_id in matrix, (
                f"`{rel}` 申报的介质 `{media_id}` 不在介质矩阵里（现有：{sorted(matrix)}）"
            )
    for name, rel, columns in SINGLE_PROJECTION:
        _read(rel)
        # 非空下限（防「列清单被清空 / 只剩一两列 ⇒ 判据空跑」）：取**现有最短**的单据列数。
        # 🔴 issue #7909（用户 2026-10-27「加工单也要移除」）把加工单从 9 列收到 6 列 ⇒ 下限随真值 7 → 6。
        # 这**不是**放宽门禁：判别力来自下面 C5 的**逐字元组**（少一列 / 换序都判红），
        # 本下限只挡「清单退化成空壳」这一种形态。
        assert len(columns) >= 6, f"{name} 的列清单短得不像一张单据（{len(columns)} 列）—— 判据会失去判别力"


# ── C2：每份受管单据的 @page 逐字等于矩阵 ──────────────────────────────────────

def test_c2_every_print_doc_page_rule_matches_the_media_matrix():
    """C2：`@page` 逐字等于矩阵里那份介质 —— 单据不许各写一份纸型。"""
    matrix = _matrix()
    offenders: list[str] = []
    for entry in PRINT_DOCS:
        rel = entry[0]
        for problem in _doc_page_problems(rel, _declared_media(entry), _strip_comments(_read(rel)), matrix):
            offenders.append(f"{rel}: {problem}")
    assert offenders == [], (
        "可打印单据的 `@page` 与**介质矩阵**不一致（issue #5651）：介质是**参数**，"
        "不是各写一份的副本 —— 单据自写纸型时，改矩阵不会跟着改（纸面尺寸错 = 打废纸）：\n  "
        + "\n  ".join(offenders)
        + "\n修法：单据改用 `printPageRule('<介质id>')`（`src/lib/print-media.ts`），"
        "或让字面量与 `src/lib/print-media.json` 逐字一致"
    )


# ── C3：未声明介质的可打印单据 ⇒ 红（防「又一个 A4 模板」）──────────────────────

def test_c3_new_portaled_print_docs_must_declare_a_media():
    """C3：扫 `src/**` 的门户式打印单据（`createPortal` + `-print-area`），逐个必须在登记表里。"""
    registered = {rel for rel, _ in PRINT_DOCS}
    unregistered: list[str] = []
    seen: list[str] = []
    for path in _src_files():
        code = _strip_comments(path.read_text(encoding="utf-8"))
        if not (_PORTAL_RE.search(code) and _PRINT_AREA_RE.search(code)):
            continue
        rel = str(path.relative_to(REPO_ROOT))
        seen.append(rel)
        if rel not in registered:
            unregistered.append(rel)
    assert unregistered == [], (
        "发现**未声明介质**的门户式打印单据（issue #5651「新增可打印单据必须声明介质」）：\n  "
        + "\n  ".join(unregistered)
        + "\n修法：在该单据里用 `printPageRule('<介质id>')` 生成 `@page`，并在 "
        "`tests/unit_ci_workflows/test_print_media_matrix_guard.py` 的 `PRINT_DOCS` 登记"
        "（介质在 `src/lib/print-media.json` 里定义）"
    )
    # issue #9864：销售单改走 PDF 通道（不再 createPortal / 上 HTML 纸）⇒ 门户式单据 4 → 3
    # （报价单 / 加工单 / 洗水码）；销售单改由 C14 守。
    assert len(seen) >= 3, (
        f"扫描只看到 {len(seen)} 份门户式单据（预期 ≥3：报价单 / 加工单 / 洗水码）"
        " ⇒ 扫描口径已失效，C3 正在**空跑通过**"
    )


# ── C4：待实测登记必须存在 ────────────────────────────────────────────────────

def test_c4_pending_field_measurements_must_be_registered():
    """C4：非 `measured` 的介质必须有非空待实测清单（且 ≥3 条）。"""
    problems = _pending_problems(_matrix())
    assert problems == [], (
        "介质矩阵里的**待实测登记**不成立（issue #5651：真机参数拿不到 ⇒ 通用参数 + **显式登记**，"
        "不许编造精确值）：\n  " + "\n  ".join(problems)
    )
    tri = _matrix().get("continuous-241x140") or {}
    assert str(tri.get("pageSize")).strip() == "241mm 140mm", (
        f"三联纸纸型被改了或该介质被删：{tri.get('pageSize')!r} ≠ 用户 2026-09-26 裁定的 `241mm 140mm`（两等分）"
    )
    assert str(tri.get("technology")) == "dot-matrix", (
        f"三联纸的打印技术被改了：{tri.get('technology')!r} ≠ `dot-matrix`（针式点阵，用户裁定）"
    )
    assert int(tri.get("carbonCopies") or 0) == 3, (
        f"三联纸的复写份数被改了：{tri.get('carbonCopies')!r} ≠ 3（三联 = 一次打印复写三份）"
    )


# ── C5：单份字段映射（介质是参数，不是副本）───────────────────────────────────

def test_c5_each_doc_has_exactly_one_field_projection():
    """C5：每张单据的列清单在 `src/**` 里**恰好出现在一个文件**（复制一份 ⇒ 红）。"""
    files = {
        str(path.relative_to(REPO_ROOT)): _strip_comments(path.read_text(encoding="utf-8"))
        for path in _src_files()
    }
    problems: list[str] = []
    for name, owner, columns in SINGLE_PROJECTION:
        hits = _projection_hits(columns, files)
        if hits != [owner]:
            problems.append(
                f"{name}的列清单（{' | '.join(columns)}）在 src 下命中 {len(hits)} 个文件：{hits}"
                f"（要求**恰好** 1 个 = `{owner}`）"
            )
    assert problems == [], (
        "同一单据出现了**第二份字段映射**（issue #5651：介质是**参数**，不是复制粘贴出来的页面）：\n  "
        + "\n  ".join(problems)
        + "\n修法：删掉副本，让另一个介质版本复用同一份映射（把介质做成 prop / 参数）"
    )


# ── C6：注入式红证 + 内容指纹自证 ─────────────────────────────────────────────

def _fingerprint(text: str) -> str:
    """内容指纹（issue #4260 红证卫生：**禁 mtime / size** —— 它们会被同秒写入骗过）。"""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def test_c6_injected_regressions_are_red():
    """C6：往副本里注入四类回归，判据必须**各自**判红；并用内容指纹自证注入生效。"""
    matrix = _matrix()

    # ── 注入 A（C2）：把单据调用的介质 id 改成矩阵里**不存在**的（写法 A 的判别面）──
    rel, media_id = "frontend/admin-web/src/components/orders/QuotationDoc.tsx", "a4"
    code = _strip_comments(_read(rel))
    assert _doc_page_problems(rel, media_id, code, matrix) == [], (
        f"`{rel}` 原文件本应干净（C2 已单独判）—— 这里先红说明判据或预期已变"
    )
    bad_id = code.replace("printPageRule('a4')", "printPageRule('a5')", 1)
    assert _fingerprint(bad_id) != _fingerprint(code), "注入 A 未生效（内容指纹相同）"
    assert _doc_page_problems(rel, media_id, bad_id, matrix), (
        "介质 id 写成矩阵外的值却**没判红** ⇒ C2 是空判据"
    )

    # ── 注入 A2（C2 的**写法 B** 分支）：合成样本，保证「字面量必须与矩阵逐字一致」这条分支
    #    不会因为树里暂时没人用写法 B 就退化成空判据（issue #5914：五份单据已全部走写法 A）──
    literal_doc = "const css = `@page { size: A4; margin: 0; }`"
    assert _doc_page_problems("(合成样本)", media_id, literal_doc, matrix) == []
    drifted = {**matrix, "a4": {**matrix["a4"], "pageSize": "A3"}}
    assert _fingerprint(json.dumps(drifted, sort_keys=True)) != _fingerprint(
        json.dumps(matrix, sort_keys=True)
    ), "注入后介质矩阵指纹未变（**禁 mtime/size**）"
    assert _doc_page_problems("(合成样本)", media_id, literal_doc, drifted), (
        "纸型漂移后判据**没判红** ⇒ C2 的写法 B 分支是空判据"
    )

    # ── 注入 B（C2）：单据不再声明任何纸型（删掉 @page 与 printPageRule 调用）──
    no_page = _PAGE_LITERAL_RE.sub("", _PAGE_RULE_CALL_RE.sub("", code))
    assert _fingerprint(no_page) != _fingerprint(code), "注入 B 未生效（内容指纹相同）"
    assert _doc_page_problems(rel, media_id, no_page, matrix), "单据不声明纸型却**没判红** ⇒ 空判据"

    # ── 注入 C（C4）：删掉三联纸的待实测登记 ──
    stripped = {
        **matrix,
        "continuous-241x140": {**matrix["continuous-241x140"], "pendingMeasurements": []},
    }
    assert _pending_problems(stripped), "删掉待实测登记后判据**没判红** ⇒ C4 是空判据"

    # ── 注入 D（C5）：把销售单的列清单**复制一份**到另一个文件（模拟「再写一个 A4 版」）──
    files = {
        str(path.relative_to(REPO_ROOT)): _strip_comments(path.read_text(encoding="utf-8"))
        for path in _src_files()
    }
    _, owner, columns = SINGLE_PROJECTION[1]
    assert _projection_hits(columns, files) == [owner], "原树本应恰好命中一处 —— 判据或预期已变"
    copied = dict(files)
    copied["frontend/admin-web/src/components/orders/SalesDocA4.tsx"] = (
        "export const COLUMNS = [" + ", ".join(f"'{c}'" for c in columns) + "]\n"
    )
    hits = _projection_hits(columns, copied)
    assert len(hits) == 2, f"复制一份字段映射后命中数应为 2（实际 {hits}）⇒ C5 是空判据"


# ── C7：纸面「商品身份」与「物流方式」必须走唯一读取口（issue #6869）───────────────
#
# 病灶（用户 2026-10-14 逐字）：「缺了商品 sku 的信息」+「货运 express · 顺丰速运，
# 不要用英文，人家看不懂」。两处的根因是同一形态：**纸面各自读了一个不该读的键**——
#   ① 货号/颜色读 `item.productCode` / `item.color`，而 `OrderItemResponse` 里**没有这两个键**
#      （真字段 = `skuCode`，颜色在 `processingInfo.colorName`）⇒ 纸面那两列恒空、
#      且**没有任何东西会红**（测试夹具自己造了幽灵字段）；
#   ② 货运直接拼后端枚举 `logisticsType`（`express`）⇒ 给客户的纸上印英文内部值。
# ⇒ 判据把「读哪个口」钉死：**换一份会漂的写法**（新单据复制一段取数）当场红。

def _identity_problems(rel: str, code: str) -> list[str]:
    problems: list[str] = []
    for needle in PHANTOM_ITEM_FIELDS:
        if needle in code:
            problems.append(
                f"`{rel}` 直接读 `{needle}` —— 该键**不在** `OrderItemResponse` 里"
                f"（响应真字段是 `skuCode` / `processingInfo.colorName`）⇒ 纸面那一列恒空"
            )
    if all(marker in code for marker in _ITEM_TABLE_MARKERS) and ITEM_SKU_READER not in code:
        problems.append(
            f"`{rel}` 印商品明细行却没过唯一读取口 `{ITEM_SKU_READER}`"
            "（品名 / 货号 / 颜色 / 门幅 一律走 `lib/order-item-sku.ts`）"
        )
    return problems


def _freight_problems(rel: str, code: str) -> list[str]:
    if "logisticsType" in code and not any(reader in code for reader in FREIGHT_READERS):
        return [
            f"`{rel}` 引用 `logisticsType` 却没走词表读取口 {list(FREIGHT_READERS)} —— "
            "纸面会把后端枚举（`express`）原样印给客户"
        ]
    return []


def test_c7_paper_identity_and_freight_go_through_the_single_reader():
    """C7：受管打印单据的「商品身份」「物流方式」必须走唯一读取口（未走 ⇒ 红）。"""
    problems: list[str] = []
    for rel, _media in ALL_PAPER_DOCS:
        code = _strip_comments(_read(rel))
        problems += _identity_problems(rel, code)
        problems += _freight_problems(rel, code)
    assert problems == [], (
        "打印单据各自读了一份会漂的取值源（issue #6869）：\n  " + "\n  ".join(problems)
    )

    # ── 判别力自证（**内存注入**，不碰真文件）：修前写法必须判红、修后写法必须判绿 ──
    before_identity = "items.map((item) => item.productCode || item.productName)"
    assert _identity_problems("(合成样本·修前)", before_identity), (
        "修前写法（读 `item.productCode`）**没判红** ⇒ C7 的幽灵字段分支是空判据"
    )
    after_identity = "const sku = orderItemSku(item); items.map(() => sku.code)"
    assert _identity_problems("(合成样本·修后)", after_identity) == [], (
        "修后写法被判红 ⇒ C7 会把合规实现喂红（假红）"
    )
    # 「印了明细行却没走读取口」这一支：两条标记同时出现才算（防只按 `items` 误判 TaskCardPrint）
    assert _identity_problems("(合成样本)", "items.map((it) => <DocTd>{it.productName}</DocTd>)"), (
        "印明细行却没过唯一读取口 **没判红** ⇒ 该分支是空判据"
    )
    assert _identity_problems("(合成样本)", "items.map((it) => it.id)") == [], (
        "不印明细行的文件被判红（如任务卡只读快照行）⇒ 该分支过宽"
    )

    before_freight = "[order.logisticsType, order.logisticsCompany].join(' · ')"
    assert _freight_problems("(合成样本·修前)", before_freight), (
        "修前写法（原样拼 `logisticsType`）**没判红** ⇒ C7 的物流分支是空判据"
    )
    after_freight = "const f = freightText(order.logisticsType, order.logisticsCompany)"
    assert _freight_problems("(合成样本·修后)", after_freight) == [], (
        "走词表的写法被判红 ⇒ C7 会把合规实现喂红（假红）"
    )



# ── C8：纸面**不印**工序清单（issue #7274）─────────────────────────────────────
#
# 用户 2026-10-18 逐字「工序细节不用在打印单上，移除掉工序相关的表格信息」。issue #6901 曾把
# 逐道工序（显示名 / 应做 / 状态）印进加工单纸面 ⇒ 本单整块移除。工序清单是**执行细节**：
# 车间按它干活，客户纸面不需要；纸面只留商品 + 工艺。
# 判据把「接回去」这条路径钉死：任一受管打印单据**代码**（去注释后）出现工序清单的任何一环 ⇒ 红。
# ⚠️ 判据按**去注释后的代码**判定 —— 文件头会解释这块被移除的来龙去脉（含 `operations` 之类字样），
# 按原文判会把解释性注释判成违规（假红）。

#: 「纸面接入工序清单」的形态标记（任一命中即红）：
#: ① 索引 / 状态文案读取口 ② 列清单 ③ 纸面 DOM 锚点 ④ 显示名口径（纸面专用取数）
OPERATION_PRINT_MARKERS: tuple[str, ...] = (
    "operationsByItem(",
    "OPERATIONS_DOC_COLUMNS",
    "processing-doc-operation",
    "operationDisplayName(",
)


def _operation_print_problems(rel: str, code: str) -> list[str]:
    return [
        f"`{rel}` 仍把工序清单接在纸面上（命中 `{marker}`）—— "
        "工序细节不上纸（issue #7274）；工序在屏幕加工单块 / 工人扫码面呈现"
        for marker in OPERATION_PRINT_MARKERS
        if marker in code
    ]


def test_c8_paper_must_not_carry_the_operation_list():
    """C8：受管打印单据的**纸面代码**不得接入工序清单（接回 ⇒ 红）。"""
    problems: list[str] = []
    for rel, _media in ALL_PAPER_DOCS:
        problems += _operation_print_problems(rel, _strip_comments(_read(rel)))
    assert problems == [], "工序细节被接回了纸面（issue #7274）：\n  " + "\n  ".join(problems)

    # ── 判别力自证（内存注入，不碰真文件）：修前写法必须判红、修后写法必须判绿 ──
    before = "<td>{operationDisplayName(op)}</td>"
    assert _operation_print_problems("(合成样本·修前)", before), (
        "修前写法（纸面印工序显示名）**没判红** ⇒ C8 是空判据"
    )
    after = "const sku = orderItemSku(item); <DocTd>{sku.name}</DocTd>"
    assert _operation_print_problems("(合成样本·修后)", after) == [], (
        "不含工序的纸面写法被判红 ⇒ C8 会把合规实现喂红（假红）"
    )
    # 反向自证：解释性注释不得被当成违规（判据读的是去注释后的代码）
    commented = "// 纸面曾有 OPERATIONS_DOC_COLUMNS / processing-doc-operation（issue #6901）\n"
    assert _operation_print_problems("(合成样本·注释)", _strip_comments(commented)) == [], (
        "解释性注释被判红 ⇒ C8 未剥注释，会逼人删掉解释（假红）"
    )


# ── C9：加工项**绑在商品行下**、一行文案、走单一构建器（#7275 → #7605 → #7891）──
#
# 用户 2026-10-18 逐字「加工项表格应该用一行表达，这样节省空间，比如改成a+b+c这样？」（issue #7275）；
# 2026-10-24 逐字「这里的加工项应该改成A+B 然后乘以数量是否更好…」⇒ 按数据二态（issue #7605）；
# 2026-10-27 逐字「发货单的加工项需要和商品绑定，比如如果是成品帘，一览展示商品，商品下面是加工项，
# 展示内容参考水洗唛的那种格式，还有特殊选项也要放上去，都放在加工项那一栏里面」（issue #7891）
# ⇒ 形态从「表外一行」改成**商品行下方的子行**（绑商品），而**文案**仍走单一构建器
# （`frontend/admin-web/src/lib/processing-item-text.ts`，销售单 / 报价单 / 发货单三份纸共用）。
#
# 判据钉四条形态（缺一即红）：
# ① 子行锚点 `shipment-item-processing` 在（绑商品、在商品明细表内），且**旧的表外锚点**
#    `shipment-processing-items` 不在（回退成「不绑商品」⇒ 红）；
# ② 子行文案走**单一构建器** `processingPaperLine(`（组件里另拼一份 ⇒ 红）；
# ③ 构建器所在 lib 里两种形态都在（全等 ⇒ ` 各 ` / 缺值 ⇒ `formatProcessingQty(`），且**不得**出现 `×`；
# ④ 加工费合计标签仍在（`加工费合计（元）`）—— 删掉 = 实物凭证少一行金额。

#: 加工项子行的承载体（issue #7902：发货单退场后，这条不变量由**销售单**承接 ——
#: 销售单是客户随货拿到的纸，加工项必须仍挂在商品行下方，而不是退回表外一行）。
SALES_DOC = "frontend/admin-web/src/components/orders/SalesDoc.tsx"
#: 加工项文案的**单一构建器**（销售单 / 报价单 / 加工单共用；issue #7891 从 `ShipmentDoc.tsx` 上移到这里）
PROCESSING_TEXT_LIB = "frontend/admin-web/src/lib/processing-item-text.ts"
#: 商品行下方子行的锚点（`data-testid={`sales-item-processing-${idx}`}`）—— 只认前缀，容忍模板写法差异
SHIPMENT_PROCESSING_ROW_ANCHOR = "sales-item-processing"
#: 子行文案必须走构建器（在 JSX 里另拼一份 = 第二份口径）
SHIPMENT_PROCESSING_LINE_CALL = "processingPaperLine("
#: 旧形态（表外一行、不绑商品）的锚点 —— 回退到它 ⇒ 加工项又离开商品行（issue #7891）⇒ 红
SHIPMENT_PROCESSING_LEGACY_ANCHOR = 'data-testid="shipment-processing-items"'
#: 退回逐项表格的形态（表头格）
SHIPMENT_PROCESSING_TABLE_HEAD = "<DocTh>加工项</DocTh>"
SHIPMENT_PROCESSING_FEE_LABEL = "加工费合计（元）"
#: 组件必须**import** 这个模块（而不是在本地再实现一份构建器）
PROCESSING_TEXT_IMPORT = "@/lib/processing-item-text"
#: 构建器的签名 + 它内部必须有的两样（全等形态 / 缺值显式占位）
PROCESSING_TEXT_BUILDER = "export function processingItemsText("
PROCESSING_TEXT_LINE_BUILDER = "export function processingPaperLine("
PROCESSING_TEXT_UNIFORM_MARK = " 各 "
PROCESSING_TEXT_QTY_FORMATTER = "formatProcessingQty("


def _processing_items_builder_body(code: str) -> str:
    """截出 `processingItemsText()` 的函数体（找不到 ⇒ 空串；供「形态」判据读它的实现）。"""
    start = code.find(PROCESSING_TEXT_BUILDER)
    if start < 0:
        return ""
    end = code.find("\n}", start)
    return code[start:] if end < 0 else code[start:end]


def _shipment_processing_line_problems(rel: str, code: str, lib_code: str) -> list[str]:
    """C9 的四条形态判据（`code` = 发货单去注释代码，`lib_code` = 单一构建器所在 lib 的去注释代码）。"""
    problems: list[str] = []
    if SHIPMENT_PROCESSING_ROW_ANCHOR not in code:
        problems.append(
            f"`{rel}` 找不到「加工项绑商品」的子行锚点 `{SHIPMENT_PROCESSING_ROW_ANCHOR}` —— "
            "加工项又离开商品行了 / 子行被删（issue #7891）"
        )
    if SHIPMENT_PROCESSING_LEGACY_ANCHOR in code:
        problems.append(
            f"`{rel}` 退回旧的表外一行（命中 `{SHIPMENT_PROCESSING_LEGACY_ANCHOR}`）—— "
            "加工项必须挂在**商品行下方**，不能是与商品无关的表外行（issue #7891）"
        )
    if SHIPMENT_PROCESSING_TABLE_HEAD in code:
        problems.append(
            f"`{rel}` 又把加工项写回表格（命中 `{SHIPMENT_PROCESSING_TABLE_HEAD}`）—— "
            "加工项必须是一行文案（issue #7275）"
        )
    if PROCESSING_TEXT_IMPORT not in code:
        problems.append(
            f"`{rel}` 没有 import `{PROCESSING_TEXT_IMPORT}` —— "
            "加工项文案必须走单一构建器（本地再实现一份 = 第二份口径；issue #7891）"
        )
    if SHIPMENT_PROCESSING_LINE_CALL not in code:
        problems.append(
            f"`{rel}` 的加工项子行没有走单一构建器 `{SHIPMENT_PROCESSING_LINE_CALL}` —— "
            "在 JSX 里另拼一份 = 第二份口径（改一处另一处静默不一致；issue #7891）"
        )
    body = _processing_items_builder_body(lib_code)
    if not body:
        problems.append(
            f"`{PROCESSING_TEXT_LIB}` 找不到构建器 `{PROCESSING_TEXT_BUILDER}` —— "
            "加工项一行文案必须由它产出（issue #7605 / #7891）"
        )
    else:
        if PROCESSING_TEXT_UNIFORM_MARK not in body:
            problems.append(
                f"`{PROCESSING_TEXT_LIB}` 的 `processingItemsText()` 里找不到全等形态 `{PROCESSING_TEXT_UNIFORM_MARK}` —— "
                "数量全等时数字只说一遍（`定型、韩褶 各 6`）是用户 2026-10-24 裁定（issue #7605）"
            )
        if PROCESSING_TEXT_QTY_FORMATTER not in body:
            problems.append(
                f"`{PROCESSING_TEXT_LIB}` 的 `processingItemsText()` 没走 `{PROCESSING_TEXT_QTY_FORMATTER}` —— "
                "数量缺值必须仍显式印 `—`（issue #7275 / #7605）"
            )
        if "×" in body:
            problems.append(
                f"`{PROCESSING_TEXT_LIB}` 的 `processingItemsText()` 里出现了 `×` —— "
                "`（A+B）×6` 有运算优先级歧义、且会诱导客户拿它去乘出加工费（issue #7605）"
            )
    if PROCESSING_TEXT_LINE_BUILDER not in lib_code:
        problems.append(
            f"`{PROCESSING_TEXT_LIB}` 找不到 `{PROCESSING_TEXT_LINE_BUILDER}` —— "
            "三份纸共用的子行文案构建器缺失（issue #7891）"
        )
    return problems


def test_c9_shipment_processing_items_bind_to_the_product_row():
    """C9：加工项**绑在商品行下**、一行、走单一构建器（退回表外一行 / 退回 `名称×数量` ⇒ 红）。"""
    rel = SALES_DOC
    code = _strip_comments(_read(rel))
    lib_code = _strip_comments(_read(PROCESSING_TEXT_LIB))
    assert _shipment_processing_line_problems(rel, code, lib_code) == [], "\n  ".join(
        _shipment_processing_line_problems(rel, code, lib_code)
    )

    #: 合成样本的 lib（= 真构建器的形态：全等 ⇒ `各 N`、缺值仍走格式化器）
    lib_sample = (
        "export function processingItemsText(items) {\n"
        "  const qty = items.map((it) => formatProcessingQty(it.quantity))\n"
        "  if (uniform) return `${names.join('、')} 各 ${qty[0]}`\n"
        "  return names.map((n, i) => `${n} ${qty[i]}`).join(' + ')\n"
        "}\n"
        "export function processingPaperLine(info) {\n"
        "  return ''\n"
        "}"
    )
    #: 合成样本的合规客户纸（子行锚点 + 构建器调用 + import）
    line = (
        "import { processingPaperLine } from '@/lib/processing-item-text'\n"
        "<tr data-testid={`sales-item-processing-${idx}`}>"
        "<td colSpan={8}>{processingPaperLine(item.processingInfo)}</td></tr>\n"
        "<div>加工费合计（元）：{formatAmount(processingFeeTotal)}</div>"
    )
    assert _shipment_processing_line_problems("(合成样本·修后)", line, lib_sample) == [], (
        "合规写法被判红 ⇒ C9 会把合规实现喂红（假红）"
    )

    # ── 判别力自证（内存注入）：每条形态各自单独判红 ──
    table = '<tr><DocTh>加工项</DocTh><DocTh align="right">数量(米)</DocTh></tr>'
    assert _shipment_processing_line_problems("(合成样本·修前表格)", table, lib_sample), (
        "退回逐项表格**没判红** ⇒ C9 是空判据"
    )
    legacy_anchor = (
        "import { processingPaperLine } from '@/lib/processing-item-text'\n"
        '<span data-testid="shipment-processing-items">{processingPaperLine(info)}</span>\n'
        "<div>加工费合计（元）</div>"
    )
    assert _shipment_processing_line_problems("(合成样本·退回表外一行)", legacy_anchor, lib_sample), (
        "退回「表外一行、不绑商品」**没判红** ⇒ C9 对 #7891 的形态没有判别力"
    )
    no_builder = (
        "import { processingPaperLine } from '@/lib/processing-item-text'\n"
        '<tr data-testid={`sales-item-processing-${idx}`}>'
        "<td>{`${item.processingInfo.processingItems[0].name}×${item.quantity}`}</td></tr>\n"
        "<div>加工费合计（元）</div>"
    )
    assert _shipment_processing_line_problems("(合成样本·名称×数量)", no_builder, lib_sample), (
        "退回 `名称×数量` 模板**没判红** ⇒ C9 对 #7605 的形态没有判别力"
    )
    no_import = line.replace("import { processingPaperLine } from '@/lib/processing-item-text'\n", "")
    assert _shipment_processing_line_problems("(合成样本·本地另拼)", no_import, lib_sample), (
        "没 import 单一构建器却判绿 ⇒ 「另拼一份」能溜进来"
    )
    # 构建器里塞回 `×` ⇒ 必须红
    lib_cross = lib_sample.replace(
        "  return names.map((n, i) => `${n} ${qty[i]}`).join(' + ')",
        "  return names.map((n, i) => `${n}×${qty[i]}`).join(' + ')",
    )
    assert _shipment_processing_line_problems("(合成样本·构建器带×)", line, lib_cross), (
        "构建器里出现 `×` **没判红** ⇒ 提公因子那类写法能溜进来"
    )
    # 构建器丢了「各」形态 ⇒ 必须红（数字只说一遍是用户裁定）
    lib_no_uniform = lib_sample.replace(" 各 ", " 每项 ")
    assert _shipment_processing_line_problems("(合成样本·丢了全等形态)", line, lib_no_uniform), (
        "构建器里找不到全等形态 ` 各 ` 却判绿 ⇒ #7605 的口径没有守卫"
    )


# ── C10：纸面不带**浏览器页眉页脚**（issue #7309）─────────────────────────────────
#
# 用户 2026-10-19 逐字「我建议拿掉打印的页头和页脚」（附打印成品截图，四样被红框圈出：
# 顶部 `2026/10/19 10:52` + `生意管家 - AI经营管理平台`，底部订单 URL + `1/1`）——
# 那四样**都不是我们画的内容**，是 **Chrome 的打印页眉页脚**，它画在 `@page` 的页边距里。
#
# 🔴 实测（不是推断）：Chromium 1243（= Chrome 14x）+ `displayHeaderFooter: true` +
# `preferCSSPageSize: true`，A4 —— `@page { margin: 8.7mm }` **不画**、`8.8mm` **画**、
# 12mm（= 改前 A4 的矩阵值）**画**、`0`（+ 容器内缩 12mm）**不画**。
# 所以「够大的页边距」是一条**未文档化**的分界；本仓的口径是让 A4 走**结构性**的那一侧
# （边距 0 ⇒ 没有可画的边距 ⇒ 必然不出），阈值只用来拦住把「够大的边距」写回来的形态。
#
# 🔴 **2026-10-25 收口**（用户逐字「我希望做到即使勾着也不要打印出页眉和页脚」）：8.7mm 是**未文档化**
# 的分界，拿比它小的边距去赌（三联纸原值 6mm）等于把纸面交给浏览器实现细节 ⇒ 现在**全矩阵一律 0**，
# 判据也随之从「≥8.7mm 才红」收紧成「**非 0 即红**」。
#
# 两条判据（缺一即红）：
# ① **矩阵侧**：浏览器打印介质的上下 `@page` 边距**必须是 0**；上下边距为 0 必须有非零
#    `contentInset`（否则内容贴到纸边、被打印机不可打区裁掉）；`contentInset` 存在 ⇒ 边距必须为 0
#    （两层内缩叠加 = 版面悄悄变窄）。
# ② **单据侧**：浏览器打印的单据必须把内缩写进容器（`printContentInsetCss(`）+ 带
#    `box-decoration-break: clone` —— 实测不 clone 时第 2 页起 `padding-top` 不重复，内容贴到纸边。

#: 浏览器**会画页眉页脚**的上下 `@page` 边距下限（mm）—— 实测读数，取在 8.7/8.8 边界的安全侧
BROWSER_CHROME_MARGIN_MM = 8.7
#: 单据容器承担版面内缩的读取口（`frontend/admin-web/src/lib/print-media.ts::printContentInsetCss`）
CONTENT_INSET_READER = "printContentInsetCss("
#: 内缩必须**逐页重复**（否则第 2 页起贴纸边）
DECORATION_CLONE = "box-decoration-break: clone"
#: 「由浏览器打印」的介质技术 —— 热敏标签走设备侧点阵通道、整幅出图（纸边就是版心），不在本判据内
BROWSER_PRINT_TECHNOLOGIES: tuple[str, ...] = ("laser-inkjet", "dot-matrix")


def _margin_mm(value: object) -> float | None:
    """`12mm` / `0` / `6mm` ⇒ mm；其它单位 ⇒ `None`（**不猜**，由调用方判红）。"""
    text = str(value or "").strip()
    if text == "0":
        return 0.0
    hit = re.fullmatch(r"([0-9.]+)mm", text)
    return float(hit.group(1)) if hit else None


def _browser_chrome_problems(
    matrix: dict[str, dict],
    docs: dict[str, str] | None = None,
) -> list[str]:
    """C10 的判定本体（纯函数：注入式红证用；`docs` = 文件相对路径 ⇒ 去注释后的源码）。"""
    problems: list[str] = []

    for media_id, spec in sorted(matrix.items()):
        parts = [_margin_mm(p) for p in str(spec.get("pageMargin", "")).split()]
        if not parts or parts[0] is None:
            problems.append(
                f"介质 `{media_id}` 的 pageMargin=`{spec.get('pageMargin')}` 解析不出 mm —— "
                "判不了会不会画出浏览器页眉页脚（**不得**静默跳过）"
            )
            continue
        vertical = parts[0]
        inset = spec.get("contentInset")
        if str(spec.get("technology")) not in BROWSER_PRINT_TECHNOLOGIES:
            continue
        if vertical != 0:
            problems.append(
                f"介质 `{media_id}` 的上下页边距是 {vertical}mm（不是 0）⇒ "
                "浏览器会把页眉页脚（日期 / 标题 / URL / 页码）画在这段边距里；"
                f"实测下限虽在 {BROWSER_CHROME_MARGIN_MM}mm，但那是**未文档化**的分界、不作为容忍度；"
                "浏览器打印的纸应把 `@page` 边距写 0、版面内缩改由 `contentInset` + 单据容器 padding 承担"
                "（issue #7309 → 2026-10-25 全矩阵收口）"
            )
        if vertical == 0 and not inset:
            problems.append(
                f"介质 `{media_id}` 的上下页边距是 0 却没有登记 `contentInset` ⇒ 内容贴到纸边"
                "（打印机不可打区会裁掉首末行）；登记版面内缩（issue #7309）"
            )
        if inset and vertical != 0:
            problems.append(
                f"介质 `{media_id}` 同时有 contentInset=`{inset}` 与非零 @page 边距 "
                f"`{spec.get('pageMargin')}` ⇒ 两层内缩会叠加（版面悄悄变窄；issue #7309）"
            )

    if docs is not None:
        for entry in PRINT_DOCS:
            rel = entry[0]
            spec = matrix.get(_declared_media(entry)[0]) or {}
            if str(spec.get("technology")) not in BROWSER_PRINT_TECHNOLOGIES:
                continue
            code = docs.get(rel)
            if code is None:
                problems.append(f"受管单据 `{rel}` 没有参与 C10 判定（**不得**静默跳过）")
                continue
            if CONTENT_INSET_READER not in code:
                problems.append(
                    f"`{rel}` 的打印样式没有承担版面内缩（找不到 `{CONTENT_INSET_READER}`）—— "
                    "`@page` 边距为 0 后，内缩必须在单据容器上（issue #7309）"
                )
            if DECORATION_CLONE not in code:
                problems.append(
                    f"`{rel}` 的打印样式缺少 `{DECORATION_CLONE}` —— 第 2 页起内缩不重复，"
                    "内容会贴到纸边（issue #7309）"
                )
    return problems


def test_c10_browser_chrome_stays_off_the_paper():
    """C10：纸面不带浏览器页眉页脚（矩阵侧结构性 + 单据侧接线），并自证判别力。"""
    matrix = _matrix()
    docs = {rel: _strip_comments(_read(rel)) for rel, _media in PRINT_DOCS}
    problems = _browser_chrome_problems(matrix, docs)
    assert problems == [], "纸面会带回浏览器页眉页脚（issue #7309）：\n  " + "\n  ".join(problems)

    # 反空跑：矩阵侧至少有一份「浏览器打印」的介质被真的判过
    browser_media = [
        spec for spec in matrix.values() if str(spec.get("technology")) in BROWSER_PRINT_TECHNOLOGIES
    ]
    assert len(browser_media) >= 2, (
        f"浏览器打印的介质只剩 {len(browser_media)} 份 ⇒ C10 的矩阵侧接近空跑"
    )

    # ── 判别力自证（内存注入，不碰真文件）──
    before = dict(matrix["a4"])
    before["pageMargin"] = "12mm"
    before.pop("contentInset", None)
    assert _browser_chrome_problems({"a4": before}) != [], (
        "把 A4 的边距改回 12mm（= 修前形态）**没判红** ⇒ C10 是空判据"
    )
    no_inset = dict(before)
    no_inset["pageMargin"] = "0"
    assert _browser_chrome_problems({"a4": no_inset}) != [], (
        "边距 0 但没有登记内缩（内容贴纸边）**没判红** ⇒ C10 漏了「纸边不可打」那一半"
    )
    doubled = dict(matrix["a4"])
    doubled["pageMargin"] = "12mm"
    assert _browser_chrome_problems({"a4": doubled}) != [], (
        "内缩与 @page 边距叠加（双重内缩）**没判红** ⇒ C10 漏了版面变窄那一半"
    )
    # 🔴 2026-10-25 收紧后的**新**判别力：8.7mm 以下的「小边距」同样必红
    #    （改前 6mm 是放过的 —— 那正是「三联纸仍带着边距」活下来的口子）
    small = dict(matrix["continuous-241x140"])
    small["pageMargin"] = "6mm 12mm"
    small.pop("contentInset", None)
    assert _browser_chrome_problems({"continuous-241x140": small}) != [], (
        "把三联纸的边距写回 6mm 12mm（= 改前形态）**没判红** ⇒ C10 仍在拿 8.7mm 当容忍度"
    )
    thermal = {"id": "t", "technology": "thermal-transfer", "pageMargin": "0"}
    assert _browser_chrome_problems({"t": thermal}) == [], (
        "热敏标签（设备侧整幅出图、纸边即版心）被判红 ⇒ C10 会喂红合规实现（假红）"
    )
    # 单据侧：抹掉容器内缩 / clone ⇒ 必红（用真文件源码做内存变异）
    clean = {"a4": dict(matrix["a4"])}
    target = PRINT_DOCS[1][0]  # 报价单（A4）
    assert _browser_chrome_problems(clean, docs) == [], (
        "合规单据被 C10 判红 ⇒ 判据与实现不同口径（假红）"
    )
    stripped_source = docs[target].replace(CONTENT_INSET_READER, "").replace(DECORATION_CLONE, "")
    assert stripped_source != docs[target], "找不到注入点 ⇒ 本红证会**空跑**"
    stripped_docs = {**docs, target: stripped_source}
    assert _browser_chrome_problems(clean, stripped_docs) != [], (
        "抹掉容器内缩 / clone **没判红** ⇒ 单据侧判据是空断言"
    )

# ── C11：纸面扫码入口的码值只取服务端下发（issue #7530）──────────────────────────

#: 扫码稳定短链的**路径段**（服务端装配：`{base}/o/{短码}` = 作业单级、`{base}/s/{短码}` = 部位级）。
#: 🔴 判定只认「路径段字面量」而不是「有没有 app.migaozn.com」：域名来自配置（`scan_url` 已由服务端
#: 装配好），**拼路径段**才是「前端自己造码值」的那一步。
_SHORT_LINK_SEGMENTS: tuple[str, ...] = ("/o/", "/s/")


def _short_link_segments(code: str) -> list[str]:
    """C11 判据本体：代码（已剥注释）里出现的扫码短链路径段。"""
    return [seg for seg in _SHORT_LINK_SEGMENTS if seg in code]


def test_c11_print_docs_never_assemble_scan_short_links():
    """C11：受管打印单据**不得**自己拼扫码短链（码值只许逐字取服务端下发的 `scan_url`）。

    病（issue #7530）：销售单左上角的作业单扫码报工码，码值必须逐字取 `processingOrder.scan_url`
    —— 那是服务端装配的稳定短链（`{base}/o/{短码}` ⇒ 302 到工人报工页）。单据里自己拼域名 /
    路径段 = **第二份真值**：换域名或换路径段时纸面与读面会静默不一致，而**纸上的码印出去就收不回来**。

    红证 = 内存注入（不写盘）：拼路径段的样本必须被判红，逐字取 `scan_url` 的样本必须判绿。
    """
    problems: list[str] = []
    for rel, _media in ALL_PAPER_DOCS:
        hits = _short_link_segments(_strip_comments(_read(rel)))
        if hits:
            problems.append(
                f"{rel} 出现扫码短链路径段 {hits} —— 纸面码值必须逐字取服务端下发的 `scan_url`"
                "（单据自己拼域名 / 路径段 = 第二份真值）"
            )
    assert problems == [], "\n".join(problems)

    # 判别力自证（内存注入）：两类样本必须**一红一绿**，否则本判据是空断言
    assert _short_link_segments("const v = `${base}/o/${po.short_code}`") == ["/o/"]
    assert _short_link_segments("const v = `${base}/s/${part_short_code}`") == ["/s/"]
    assert _short_link_segments("const v = processingOrder.scan_url") == []


# ── C12：客户可见纸面不得出现内部短码（issue #7608）──────────────────────────────

#: **客户可见**单据（客户 / 收货方拿到的那几张纸）：内部短码不上这些面。
#: ⚠️ `TaskCardPrint` 是**工人标签**，它照旧必须印 `part_short_code`（§11.7 第一兜底）
#: ⇒ 本判据**故意**不覆盖它；分母写死四条（不是空集 —— 空集比空集是恒等，那种绿是假绿）。
CUSTOMER_DOCS: tuple[str, ...] = (
    # 发货单自 issue #7902 起整体退场（纸统一在销售订单详情的打印层出）—— 分母只剩客户拿到的三张
    "frontend/admin-web/src/components/orders/QuotationDoc.tsx",
    "frontend/admin-web/src/components/orders/ProcessingDoc.tsx",
    "frontend/admin-web/src/components/orders/SalesDoc.tsx",
)


def _internal_short_code_refs(code: str) -> list[str]:
    """C12 判据本体：代码（已剥注释）里对内部短码的引用。"""
    return [name for name in ("short_code", "shortCode") if name in code]


def test_c12_customer_visible_docs_never_print_internal_short_code():
    """C12：客户可见单据**不得**读取 / 渲染内部短码（issue #7608）。

    病（issue #7608）：销售单是**随货给客户**的那张，印出 8 位作业单短码 = 把内部标识摆到
    客户眼前（§31 P3「不摆内部标识」）。用户 2026-10-24 逐字「不要在产品上体现短码了，
    工人端还有输入短码的地方」⇒ 销售单纸面只留「扫码报工」标签，短码留在**工人侧**
    （任务卡的 `part_short_code` / 工人端「输码」输入框 / 纸面本来就印的「单号」）。

    红证 = 内存注入（不写盘）：读 `short_code` / `shortCode` 的样本必须判红，只读 `scan_url` 的判绿。
    """
    problems: list[str] = []
    for rel in CUSTOMER_DOCS:
        hits = _internal_short_code_refs(_strip_comments(_read(rel)))
        if hits:
            problems.append(
                f"{rel} 引用了内部短码 {hits} —— 客户可见纸面只许印「扫码报工」+ 码值，"
                "短码归工人侧（任务卡 / 工人端输入框，issue #7608）"
            )
    assert problems == [], "\n".join(problems)

    # 判别力自证（内存注入）：一红一绿，否则本判据是空断言
    assert _internal_short_code_refs("const c = processingOrder.short_code") == ["short_code"]
    assert _internal_short_code_refs("const c = po.shortCode ?? ''") == ["shortCode"]
    assert _internal_short_code_refs("const v = processingOrder.scan_url") == []


# ── C13：同一份单据两种纸型，两种 @page 都在射程（issue #8107）────────────────

def test_c13_two_papers_of_one_doc_are_both_in_scope():
    """C13：水洗唛的文档级 `@page`（50×140）与命名页 `@page wash-label-option`（50×110）都在射程。"""
    matrix = _matrix()
    rel = "frontend/admin-web/src/components/production/TaskCardPrint.tsx"
    code = _strip_comments(_read(rel))
    declared = next(_declared_media(entry) for entry in PRINT_DOCS if entry[0] == rel)
    assert declared == ("label-50x140", "label-50x110-option"), (
        f"水洗唛必须登记**两种纸**（常规唛 50×140 + 专属唛 50×110），现登记 {declared}"
    )

    # 反空跑锚点：两种 @page 真的都在文件里（文档级 + 命名页）
    assert _PAGE_RULE_CALL_RE.findall(code) == ["label-50x140"], "文档级 @page 不在射程"
    assert _NAMED_PAGE_CALL_RE.findall(code) == ["label-50x110-option"], "命名页 @page 不在射程"
    assert _doc_page_problems(rel, declared, code, matrix) == []

    # ① 删掉命名页 ⇒ 「登记了 label-50x110-option 却没人用」⇒ 红
    without_named = _NAMED_PAGE_CALL_RE.sub("", code)
    assert _fingerprint(without_named) != _fingerprint(code), "注入 ① 未生效"
    assert _doc_page_problems(rel, declared, without_named, matrix), (
        "删掉命名页后登记表里的 label-50x110-option 无人使用却没判红 ⇒ 登记表变成没人校验的清单"
    )

    # ② 少登记一种纸（登记表退回单张）⇒ 命名页用了未登记介质 ⇒ 红
    assert _doc_page_problems(rel, "label-50x140", code, matrix), (
        "命名页用了未登记的介质却没判红 ⇒ 那张短纸的纸型无人负责"
    )

    # ③ 多登记一种没用到的纸 ⇒ 红（双向对称：登记表不许长出一条没人用的条目）
    assert _doc_page_problems(rel, (*declared, "label-50x80"), code, matrix), (
        "多登记一种没被任何 @page 用到的纸却没判红 ⇒ 双向对称失效"
    )

    # ④ 同页两种纸的分页语义在**同一份样式集**里（不是两个组件）：命名页名要与容器 `page:` 对得上
    #    这一半由几何守卫 G8/G9 判（`tests/unit_ci_workflows/test_wash_label_geometry_guard.py`）——
    #    这里只钉「纸型登记面」，两处各自可红、互不替代。
    assert ".task-card-label--option" in code


# ── C14：PDF 通道的纸型只从介质矩阵来（issue #9864）─────────────────────────────

#: PDF 生成器（唯一把截图装进单页 PDF 的模块）
PDF_BUILDER = "frontend/admin-web/src/lib/pdf-print.ts"

#: 纸型 mm 字面量（241 / 140 这类数）—— PDF 通道只许从 `print-media.json` 取，不许另写一份
_PDF_PAGE_MM_LITERAL_RE = re.compile(r"(?<![0-9.])(241|140)(?![0-9.])")


def _pdf_page_size_problems(sales_code: str, builder_code: str) -> list[str]:
    """C14 判定本体（纯函数，注入式红证用）：PDF 通道的单据纸型必须来自介质矩阵。"""
    problems: list[str] = []
    if "printPageBoxMm(" not in builder_code:
        problems.append(
            f"`{PDF_BUILDER}` 没有调用 `printPageBoxMm(...)` —— PDF 的 MediaBox 必须从介质矩阵取"
            "（user 2026-12-15 裁定「选选择B」：销售单必须打 241×140 两联纸，不许退回 A4）"
        )
    for hit in sorted({m.group(0) for m in _PDF_PAGE_MM_LITERAL_RE.finditer(builder_code)}):
        problems.append(
            f"`{PDF_BUILDER}` 出现纸型 mm 字面量 `{hit}` —— 尺寸只许从 `lib/print-media.json` 取"
            "（写死一份 = 第二份真值，改矩阵时不会跟着变）"
        )
    if "data-print-media={media}" not in sales_code:
        problems.append("SalesDoc 不再标 `data-print-media={media}`（预览 / PDF 的纸型来源断了）")
    if "printUsableHeightMm(" not in sales_code:
        problems.append("SalesDoc 不再从介质矩阵取单联可用高度（`printUsableHeightMm` 不见了）")
    if re.search(r"@page\s*\{", sales_code) or "printPageRule(" in sales_code:
        problems.append(
            "SalesDoc 又出现了 `@page` / `printPageRule` —— 销售单自 issue #9864 起经 PDF 通道，"
            "不再走 HTML 打印（Chrome 158 的页眉页脚 / A4 回归正是它要消掉的）"
        )
    return problems


def test_c14_pdf_print_doc_page_size_comes_from_the_media_matrix():
    """C14：销售单 PDF 通道的纸型只从介质矩阵取（MediaBox 换算唯一来源），不再走 @page。"""
    assert len(PDF_PRINT_DOCS) == 1, (
        f"PDF 通道登记表应恰有 1 份（销售单），实测 {PDF_PRINT_DOCS}"
    )
    sales_rel, media_id = PDF_PRINT_DOCS[0]
    assert media_id == "continuous-241x140", (
        f"销售单的介质被改成 `{media_id}` —— 用户 2026-09-26 / 2026-12-15 裁定是 241×140 两联针式纸"
    )
    sales = _strip_comments(_read(sales_rel))
    builder = _strip_comments(_read(PDF_BUILDER))
    problems = _pdf_page_size_problems(sales, builder)
    assert problems == [], "销售单 PDF 通道的纸型来源不合格（issue #9864）：\n  " + "\n  ".join(problems)

    # ── 判别力自证（内存注入）──
    # ① PDF 生成器不再调 printPageBoxMm（纸型改用别处的数）⇒ 红
    no_reader = builder.replace("printPageBoxMm(", "boxFromNowhere(")
    assert no_reader != builder, "找不到 `printPageBoxMm(` 注入点 ⇒ 红证会空跑"
    assert _pdf_page_size_problems(sales, no_reader), "删掉 printPageBoxMm 调用却没判红 ⇒ C14 是空判据"

    # ② 在生成器里写死 241 / 140 字面量（第二份真值）⇒ 红
    literal = builder + "\nexport const PAGE_WIDTH_MM = 241\n"
    assert _pdf_page_size_problems(sales, literal), "写死 241mm 字面量却没判红 ⇒ C14 是空判据"

    # ③ SalesDoc 把 @page / printPageRule 加回来（退回 HTML 打印通道）⇒ 红
    back_to_html = sales + "\nexport const rule = printPageRule('continuous-241x140')\n"
    assert _pdf_page_size_problems(back_to_html, builder), (
        "SalesDoc 加回 printPageRule 却没判红 ⇒ HTML 打印死代码会悄悄复活"
    )
    assert _fingerprint(back_to_html) != _fingerprint(sales), "注入 ③ 未生效（内容指纹相同）"
