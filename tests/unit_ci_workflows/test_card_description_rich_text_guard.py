# case_ids: PR-022
"""会话卡片里的**富文本描述**不得当纯文本上屏（issue #9780）—— 实例判据 + 类级元守卫。

## 病根（一类缺陷，不是一次手滑）

商品档案的 `description` 落值是 **HTML 片段**（建品页 `RichTextEditor`），
`app/tools/product_search.py` / `app/tools/product_detail.py` 按「服务端读面原样透传」把它交给卡载荷
⇒ **每一个渲染端都必须自己负责**「富文本 → 可读纯文本」。实践里没人负责：

- issue #6403 缺陷 2 只修了「图片识别结果卡」一个消费方（`frontend/admin-web/src/lib/rich-text-plain.ts`），
  会话里的商品卡**没接** ⇒ 用户 2026-12-08 在生意管家会话里看到 `<p>奶油风纯色遮光窗帘…` 原样上屏；
- 商家小程序 `frontend/bmini-app/src/components/cards/ProductCard.tsx` 更是连这把尺子都没有。

⇒ 修一处 = 没修：只要**新加一张卡**（或在另一端补一张）时把 `description` 直接插进 JSX，同一个缺陷就复发，
而没有任何东西会变红。

## 本文件守什么

- **C1 实例**：两端商品卡的描述都经 `htmlToPlainText` 转换（改前**必红**：两个文件都命中「裸 description」）；
- **C2 类级**：`components/chat/*.tsx` 与 `components/cards/*.tsx` 下**每一个**卡片组件，
  去注释后都不许把 `description` 裸插进 JSX 子节点 —— 新增卡面**自动**进射程（不需要登记）；
- **C3 判别力自证**：把裸 `{product.description}` 注入内存副本 ⇒ 必红；
  写进注释 ⇒ 不红（文件头要解释旧形态，按原文判会假红）；
  选项说明（`opt.description`，本来就不是富文本）⇒ 不红（负控：不制造假红）。

## 边界（照实登记）

- 只判**卡片组件目录**（会话里给商家看的卡）；商品详情页 / 建品表单的富文本编辑器**不在此列**
  —— 那里要的就是 HTML；
- 只判 JSX **子节点**插值形态（`> {…description…}`）；`description={...}` 这类 prop 传递不判
  （落值路径本来就得拿原始 HTML，拦它等于拦坏 #6403 的反向守卫）；
- 不改落值：工具结果 / 表单预填拿到的仍是原始 HTML（反向守卫在 `frontend/admin-web/tests/unit/lib/rich-text-plain.test.ts`）。
"""
from __future__ import annotations

import re
from pathlib import Path

from unit_ci_workflows._source_parsing import java_code  # 判据面唯一一份「引号感知」剥注释实现

REPO_ROOT = Path(__file__).resolve().parents[2]

#: 受管卡面：生意管家会话里商家真正看到的卡片（glob ⇒ 新增卡面自动进射程）
CARD_GLOBS = (
    "frontend/admin-web/src/components/chat/*.tsx",
    "frontend/bmini-app/src/components/cards/*.tsx",
)

#: 两端商品卡（实例判据落点）
WEB_PRODUCT_CARD = "frontend/admin-web/src/components/chat/ProductCard.tsx"
MINI_PRODUCT_CARD = "frontend/bmini-app/src/components/cards/ProductCard.tsx"

#: JSX **子节点**里的 description 插值（`> … {…description…}`）。
#: 只认「`>` 之后、同一层花括号」的形态：prop 传递（`description={…}`）与嵌套块不在此列。
RAW_DESCRIPTION_CHILD = re.compile(r">\s*\{([^{}]*\bdescription\b[^{}]*)\}", re.S)

#: 判「已转换」的判据：出现纯文本转换调用（两端各自的本地实现同名）
CONVERTER_CALL = re.compile(r"\b(?:htmlToPlainText|plainText)\s*\(")

#: 本来**不是富文本**的字段（选项说明 = 工具 schema 里的短标签，模型/工具直接给纯文本）——
#: 明确排除，避免把「选项说明」误判成「商品描述」（那会让守卫变成假红工厂）。
NON_RICH_TEXT_RECEIVER = re.compile(
    r"\b(?:opt|option|options|item|column|field)\.description\b"
)

#: 豁免台账：`仓库相对路径 -> 为什么该处 description 不是富文本`。
#: **当前为空** = 这一类已清零（issue #9780）；新增条目须写明字段来源，且只许缩短不许扩写。
EXEMPT: dict[str, str] = {}


def _rel(path: Path) -> str:
    return path.relative_to(REPO_ROOT).as_posix()


def _card_sources() -> dict[str, str]:
    """受管卡面的源码（键 = 仓库相对路径）。空集 ⇒ 判红（不许空跑通过）。"""
    files = sorted({p for pattern in CARD_GLOBS for p in REPO_ROOT.glob(pattern)})
    assert files, (
        f"卡面清单塌成 0 个（glob = {CARD_GLOBS}）⇒ 判据在空集上跑 = 空跑通过；"
        "主目录 / 文件命名变了吗？"
    )
    return {_rel(p): p.read_text(encoding="utf-8") for p in files}


def raw_description_offenders(sources: dict[str, str]) -> list[str]:
    """**纯函数**：返回「把富文本描述裸插进 JSX 子节点」的违规说明（判据与红证共用同一把尺子）。

    @param sources 键 = 仓库相对路径，值 = 源码原文
    @return 违规说明；空列表 = 合规
    """
    problems: list[str] = []
    for rel, source in sorted(sources.items()):
        code = java_code(source)  # 注释不算：文件头要能解释旧形态
        for match in RAW_DESCRIPTION_CHILD.finditer(code):
            expression = match.group(1).strip()
            if NON_RICH_TEXT_RECEIVER.search(expression):
                continue  # 选项说明等：本来就不是富文本
            if CONVERTER_CALL.search(expression):
                continue  # 已转换
            if rel in EXEMPT:
                continue  # 已登记（理由见台账）
            line = code[: match.start()].count("\n") + 1
            problems.append(
                f"{rel}:{line} 把 description 裸插进 JSX：{{ {expression} }} —— "
                "商品描述落值是 HTML（建品页富文本区），必须经 htmlToPlainText(...) 转换后再摆给商家看"
                "（issue #9780 / #6403 缺陷 2）"
            )
    return problems


# ── C1：实例 —— 两端商品卡都转成可读纯文本 ─────────────────────────────────────


def test_c1_both_product_cards_convert_description_to_plain_text():
    """C1：两端商品卡都调用了纯文本转换，且不再有裸插值的 description。"""
    sources = _card_sources()
    for rel in (WEB_PRODUCT_CARD, MINI_PRODUCT_CARD):
        assert rel in sources, (
            f"受管卡面里找不到 {rel} ⇒ 路径漂移不得退化成静默跳过"
            "（那会让本守卫空跑通过）"
        )
        assert CONVERTER_CALL.search(java_code(sources[rel])), (
            f"{rel} 里没有纯文本转换调用（htmlToPlainText）⇒ 商品描述会把 <p> 标签原样上屏"
            "（用户 2026-12-08 实测，issue #9780）"
        )

    problems = raw_description_offenders(sources)
    assert problems == [], "\n  ".join(problems)


# ── C2：类级 —— 每一张卡面同尺判定（新增卡面自动进射程）─────────────────────────


def test_c2_every_card_component_renders_description_as_plain_text():
    """C2：`components/chat/*.tsx` + `components/cards/*.tsx` 每一份都不得裸插 description。"""
    problems = raw_description_offenders(_card_sources())
    assert problems == [], (
        "这些卡面把富文本描述当纯文本上屏了（同一类缺陷换个卡面也必须红，"
        "不许只修商品卡这一处）：\n  " + "\n  ".join(problems)
    )


def test_c3_injected_raw_interpolation_turns_red():
    """C3 判别力自证：注入裸插值 ⇒ 红；注释里提及 / 选项说明 ⇒ 不红（不是空断言）。"""
    sources = _card_sources()
    assert raw_description_offenders(sources) == [], "基线必须绿（否则分不清是注入还是存量）"

    base = sources[WEB_PRODUCT_CARD]

    # ① 注入裸 `{product.description}` 子节点 ⇒ 必红
    broken = dict(sources)
    broken[WEB_PRODUCT_CARD] = base + "\nconst leak = <p>{product.description}</p>\n"
    hits = raw_description_offenders(broken)
    assert any(WEB_PRODUCT_CARD in hit for hit in hits), (
        "注入裸 description 插值后没判红 ⇒ 本守卫是空断言"
    )

    # ② 负控：只在**注释**里提及旧形态 ⇒ 不红（文件头必须能讲清这个坑）
    commented = dict(sources)
    commented[WEB_PRODUCT_CARD] = base + "\n// 旧形态：<p>{product.description}</p>\n"
    assert raw_description_offenders(commented) == [], (
        "只在注释里提及旧形态就判红 —— 假红（沿革本来就要写「旧样子」）"
    )

    # ③ 负控：选项说明（`opt.description`）本来就不是富文本 ⇒ 不红
    option_label = dict(sources)
    option_label[WEB_PRODUCT_CARD] = base + "\nconst label = <span>{opt.description}</span>\n"
    assert raw_description_offenders(option_label) == [], (
        "把选项说明误判成富文本描述 —— 守卫会变成假红工厂"
    )
