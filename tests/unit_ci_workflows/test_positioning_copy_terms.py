# case_ids: UI-082
"""**品牌文案**守卫（三组判据同处一文件）：

① **产品定位文案**（issue #6463）：生意管家不得再被写成「电商管理系统 / 电商管理解决方案」；
② **品牌称呼**（issue #6525 / #8881 / #9121 / #9993）：旧称呼（元元 / 小布 / 米高 / 观星台 / 黄金策）不得在用户可见面回流，
   新称呼（生意管家 / 智能客服）必须在关键落点**正向存在** —— 见文末「品牌称呼」一节。
   ⚠️ 2026-12-16（issue #9993）：「黄金策」也退役，产品统一叫「生意管家」；小程序 `frontend/bmini-app`
   本轮**暂不改**（其中的「黄金策」残留不在本判据的当日扫描面内）。
   ⚠️ 沿革：「米宝」在 2026-10-08 的改名里是旧 B 端称呼（→黄金策），2026-11-10 起是**新 C 端称呼**
   （元元→米宝）；2026-11-28 起 C 端**不再有人格名**（统一称「智能客服」，用户裁定「C 端不提供 agent
   形态，只提供技术能力」）⇒ 正向锚已改为「智能客服」。旧名集合仍**不含**「米宝」：它作为
   `[米宝解读]` 协议值与前端文案仍在面外（另包承接），本文件只判「最近一次改名」的回流。
   C 端不得再自称「米宝」的**独立判据** = `tests/unit_ci_workflows/test_agent_naming_source_of_truth.py`。

── ① 的正文 ────────────────────────────────────────────────────────────────

**产品定位文案**守卫：生意管家不得再被写成「电商管理系统 / 电商管理解决方案」（issue #6463）。

用户 2026-10-07 逐字：「观星台 / 企业级AI电商管理解决方案，这里的定位已经不太对了，我们不单单管理电商了，
你想个更贴切的」⇒ 定位统一为 **企业级AI经营管理平台**。

## 为什么要有这条守卫（而不是改完 3 处就算完）

同一句定位**散落**在三个用户可见落点 + 一条断言里（本次实测：登录页副标题、首次登录改密页副标题、
`frontend/admin-web/src/app/layout.tsx` 的 `<title>`/description、`tests/unit/pages/login.test.tsx`）。
改一处漏一处**没有任何东西会红** —— 浏览器标签页写着「AI电商管理系统」、登录页写着「经营管理平台」，
两套定位同屏共存（这正是本次改动的起因形态）。

## 判据（逐条可红）

| # | 判什么 | 怎么红 |
|---|---|---|
| 1 | **代码面**零旧定位串 | 生产源码里出现 `AI电商管理系统` / `电商管理解决方案` ⇒ 具名报 `文件:行 + 原句` |
| 2 | **正向锚**：三个用户可见落点都**已**改口 | 任一处不含「经营管理平台」⇒ 红（防「删掉旧词」被当成「改完了」） |
| 3 | **注入式红证**：合成源里把旧串放进字符串 / JSX 文本 ⇒ 判红且指到行 | 判据不是空断言 |
| 4 | **注释面允许保留**（正面对照） | 注释里的沿革说明不判红 —— 否则守卫会逼人删掉历史记录 |
| 5 | 扫面为空 ⇒ 红 | 射程断了（路径写错）不比没有守卫好 |

## 边界（照实登记，不粉饰）

- 注释剥离复用**全仓唯一一份**实现 `tests/unit_ci_workflows/_source_parsing.py::java_code`
  （引号感知，issue #5323 收口）—— **不**在这里写第二把「按 `//` 截断」的尺子。
- 该走查是 **Java 口径的词法**：TS 的单引号字符串被归入 `char` 片段、模板串未单列
  （内容都**原样保留**，只有注释被抹白）。⇒ 误读的方向只能是「把注释当代码」（假红），
  不会把代码面藏起来（假绿）；本仓现状下两者都不发生（改后前 `grep` 与剥注释两条路径均为 0 命中）。
- 射程只到四个前端包的 `src`（生产源码）：文档、测试、`verify-*` 生产快照**不在面内**。
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tests"))

from unit_ci_workflows._source_parsing import java_code  # noqa: E402

#: 旧定位串（生意管家**自身**被写成电商管理系统的两种形态）
BANNED_IN_CODE_FACE = ("AI电商管理系统", "电商管理解决方案")

#: 改后的定位锚（正向：三处用户可见落点都必须含它）
REQUIRED_TAGLINE = "经营管理平台"

#: 登录页 / 改密页共用的**那一句**副标题（两页同形，抄一份改一份的形态要当场红）
SHARED_SUBTITLE = "企业级AI经营管理平台"

#: 扫面 = 四个前端包的**生产源码**（不含测试：测试里的旧词多在描述历史）
SCAN_ROOTS = (
    "frontend/admin-web/src",
    "frontend/bmini-app/src",
    "frontend/bmini-app/report-h5/src",
)
SCAN_EXTS = (".ts", ".tsx", ".js", ".jsx", ".mjs")

#: 正向锚落点（用户看得见这行字的地方）
USER_FACING_FILES = (
    "frontend/admin-web/src/app/login/page.tsx",
    "frontend/admin-web/src/app/change-password/page.tsx",
    "frontend/admin-web/src/app/layout.tsx",
)


def code_face(source: str) -> str:
    """**只保留代码面**：注释抹成空格（换行保留 ⇒ 行号不变），字符串 / JSX 文本原样留下。

    复用全仓唯一一份引号感知实现（`#5323`）；这里只是给它起一个本守卫语境的别名。
    """
    return java_code(source)


def is_comment_line(face_line: str) -> bool:
    """`code_face` 理论上已抹掉注释；但 JS 模板串会让词法器漏掉少量块注释行
    （worker-h5 的 `.mjs` 实测）⇒ 再按行首形态兜一层，避免把历史注释当成代码面。"""
    return face_line.lstrip().startswith(("//", "/*", "*", "<!--", "{/*"))


def violations_in(name: str, source: str) -> list[str]:
    """代码面里的旧定位串 ⇒ `名字:行: 原句`（原句取**原文**那一行，便于照抄去改）。"""
    face_lines = code_face(source).splitlines()
    raw_lines = source.splitlines()
    found: list[str] = []
    for index, line in enumerate(face_lines, start=1):
        if is_comment_line(line):
            continue
        if any(term in line for term in BANNED_IN_CODE_FACE):
            raw = raw_lines[index - 1].strip() if index - 1 < len(raw_lines) else ""
            found.append(f"{name}:{index}: {raw[:100]}")
    return found


def scan_repo() -> tuple[list[str], list[Path]]:
    """扫生产源码；返回（违规清单, 扫到的文件）。"""
    violations: list[str] = []
    scanned: list[Path] = []
    for root in SCAN_ROOTS:
        base = REPO_ROOT / root
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in SCAN_EXTS:
                continue
            if "node_modules" in path.parts or ".next" in path.parts:
                continue
            scanned.append(path)
            violations.extend(
                violations_in(path.relative_to(REPO_ROOT).as_posix(), path.read_text(encoding="utf-8"))
            )
    return violations, scanned


# ── 判据 ①：代码面零旧定位串 ────────────────────────────────────────────────


def test_no_stale_positioning_in_code_face():
    violations, scanned = scan_repo()
    assert scanned, "扫面为空 —— 守卫的射程断了（SCAN_ROOTS 路径写错？）"
    assert violations == [], (
        "生产源码里出现了旧定位串（用户 2026-10-07 裁定：产品定位改「企业级AI经营管理平台」）：\n  "
        + "\n  ".join(violations)
    )


# ── 判据 ②：正向锚（三处用户可见落点都已改口）──────────────────────────────


def test_user_facing_surfaces_now_use_the_new_tagline():
    for rel in USER_FACING_FILES:
        source = (REPO_ROOT / rel).read_text(encoding="utf-8")
        assert REQUIRED_TAGLINE in code_face(source), f"{rel} 的定位文案还没改成「{REQUIRED_TAGLINE}」"
    # 登录页 / 改密页的副标题是**同一句**（两页同形），抄一份改一份的形态要当场红
    login = code_face((REPO_ROOT / USER_FACING_FILES[0]).read_text(encoding="utf-8"))
    change = code_face((REPO_ROOT / USER_FACING_FILES[1]).read_text(encoding="utf-8"))
    assert SHARED_SUBTITLE in login and SHARED_SUBTITLE in change, (
        f"登录页与首次改密页的副标题必须是同一句「{SHARED_SUBTITLE}」"
    )


# ── 判据 ③④：注入式红证 + 注释面正面对照（判别力自证）──────────────────────


def test_injection_turns_red_with_attribution():
    """把旧串放进**字符串 / JSX 文本** ⇒ 必须判红，且**指到行**（可归因）。"""
    sample = "const title = '生意管家 - AI电商管理系统'\nconst ok = '企业级AI经营管理平台'\n"
    found = violations_in("sample.tsx", sample)
    assert len(found) == 1, f"注入没被判红 ⇒ 判据是空断言：{found}"
    # ⚠️ 这里**不写**「合成文件名 + 冒号 + 行号」的字面量：`sample.tsx` 是**合成**源（按定义不存在），
    #    而引用新鲜度判据（scripts/drift_audit.py 的 ref-freshness）会把那种形态当成真实引用去核。
    name, line_no, _ = found[0].split(":", 2)
    assert (name, line_no) == ("sample.tsx", "1"), f"归因不对（应指到合成源第 1 行）：{found[0]}"

    jsx = "export const C = () => (\n  <p>企业级AI电商管理解决方案</p>\n)\n"
    assert [v.split(":")[1] for v in violations_in("sample.tsx", jsx)] == ["2"], "JSX 文本没被扫到"


def test_comment_mention_is_not_a_violation():
    """注释里的沿革说明**不算违规** —— 否则守卫会逼人删掉历史记录（用户裁定的范围是用户可见面）。"""
    sample = (
        "// 2026-10-07：本页副标题原为「企业级AI电商管理解决方案」（issue #6463）\n"
        "/* 改名自 AI电商管理系统 */\n"
        "const title = '生意管家 - AI经营管理平台'\n"
    )
    assert violations_in("sample.tsx", sample) == [], "注释面被误判成违规（假红）"


def test_string_with_double_slash_is_not_eaten_as_a_comment():
    """引号感知的反向对照：URL 里的 `//` 不得把后续代码面吃掉（否则真违规会漏判 = 假绿）。"""
    sample = "const u = \"https://app.migaozn.com/s/7Q2M4K8P\"\nconst bad = \"AI电商管理系统\"\n"
    assert [v.split(":")[1] for v in violations_in("sample.ts", sample)] == ["2"], (
        "字符串里的 `//` 把后面的真违规吃掉了（复用了按 `//` 截断的旧尺子？）"
    )


# ── ② 品牌称呼（issue #6525 / #8881）：旧名不得回流 + 新名正向存在 ────────────
#
# 沿革（三次改名，旧名集合随最近一次收窄）：
#   · 2026-10-08（issue #6525）：米高→观星台 / 米宝→黄金策 / 小布→元元；
#   · 2026-11-10（issue #8881）：C 端顾客客服 **元元→米宝**（只改称呼；内部标识符
#     `xiaobu` / `persona` / `agent_type` / 文件名 / 接口参数一字未动）；
#   · 2026-11-24（issue #9121）：产品名 **观星台 / 词元观星台→生意管家**（内部标识符 /
#     域名 / 历史迁移 / 历史记录一字未动）；
#   · 2026-12-16（issue #9993）：B 端角色名 **黄金策→生意管家**（全产品只有一个名字；
#     小程序 `frontend/bmini-app` 暂缓，见 `names_for_path` 的当日豁免）。
# ⇒ 本轮旧称呼 = 元元 / 小布 / 米高 / 观星台 / 黄金策；新称呼 = 生意管家 / 智能客服。
#
# 为什么要有这条（而不是改完 321 个文件就算完）：
# 改名是**一次性的批量动作**，而「旧名回流」会以两种形态持续发生 ——
#   · 新增页面 / 新写文案的人不知道旧名已废，照抄旧稿（同 #5747「C 端 agent 名混进 B 端空态」的形态）；
#   · 一部分文件（历史迁移、归档、活环境数据名）**有意保留旧名**，于是"全仓 grep 零命中"永远不成立
#     ⇒ 必须有**面**的判据：只判**用户可见的生产源码**，且把计量义排除在外。
#
# 判据（逐条可红）：
# | # | 判什么 | 怎么红 |
# |---|---|---|
# | 1 | 四个前端包生产源码的**代码面**零旧称呼 | `元元` / `小布` / `观星台` / `黄金策` 命中即具名（`黄金策` 在小程序包当日暂缓）；`米高` 命中且**非计量义**即具名 |
# | 2 | C 端 agent 的**用户可见字符串**零旧称呼（`C_END_PROMPT_SURFACES`） | 逐文件取 Python 字符串字面量（tokenize）/ Markdown 原文，命中 `元元` / `小布` 即具名 |
# | 3 | **正向锚**：agent 定义、默认客服名、提示词与三个前端品牌工具都已是新名 | 任一锚缺失 ⇒ 红（防「删掉旧词」被当成「改完了」） |
# | 4 | **判别力自证**：字符串里的旧名判红 / 注释与计量义不假红 / 新名零命中 | 判据不是空断言，也不会被领域文案喂红 |
#
# 边界（照实登记，不粉饰）：
# - **无终端名豁免**（2026-12-16，issue #9993）：`观星台终端` 已改「生意管家终端」，
#   含「观星台」即判红（此前 #9948 的豁免随本次改名退场）。
# - **计量义豁免**：`米高` 前一个非空白字符是数字 / 小数点 /「米」时**不是品牌名**
#   （实测全仓 30 行 `2.7 米高窗` / `宽2米高2.5米` 这类算料文案）⇒ 不许把它们判红。
# - **协议标签**：`[米宝解读]` 是服务端 SSE source 的**协议值**（Python `SOURCE_INTERPRETED`
#   与 TS `PAGE_FILL_SOURCE_INTERPRETED` 同值；issue #6461 跟踪「内部标签上屏」）⇒ 它是**来源标签**，
#   不是 agent 称呼。本轮旧名集合是 `元元 / 小布 / 米高`，不会把它误判成旧名。
# - **射程**：前端四个包 `src` 的代码面 + 后端 C 端用户可见字符串清单（`C_END_PROMPT_SURFACES`）。
#   `docs/`、`tests/`、历史迁移、`acceptance/` 与**活环境数据名**（如租户名「米高测试环境」）**不在面内**
#   —— 那里的旧名是历史记录或 DB 真值，改了就是伪造证据 / 制造代码与数据不一致。
# - **内部标识符豁免**：`xiaobu` / `persona` / `agent_type` / `mibao` / `botName` / 文件名不是称呼，
#   不改（改了会破接口与数据）。本文件判的是**中文称呼字面量**，与标识符无关。

#: 旧称呼（最近一次改名后的口径）；回流 = 称呼又漂了
OLD_AGENT_NAMES = ("元元", "小布", "米高", "观星台", "黄金策")

#: 计量义的合法前导字符（`米高` 专用）
_MEASURE_PREFIX = tuple("0123456789.．０１２３４５６７８９米")

#: C 端 agent 的**用户可见字符串**面（称呼落点；新增提示词 / 默认名文件时请登记进来）
C_END_PROMPT_SURFACES = (
    "backend/ai-agent-service/app/agents/agents/xiaobu.py",
    "backend/ai-agent-service/app/agents/channel_config.py",
    "backend/ai-agent-service/app/graph/handoff_offer.py",
    "backend/ai-agent-service/app/graph/skills/capability_denial.py",
    "backend/ai-agent-service/app/graph/skills/customer_aftersales_skill.py",
    "backend/ai-agent-service/app/graph/skills/customer_general_skill.py",
    "backend/ai-agent-service/app/graph/skills/customer_knowledge_skill.py",
    "backend/ai-agent-service/app/graph/skills/customer_order_skill.py",
    "backend/ai-agent-service/app/graph/skills/customer_product_skill.py",
    "backend/ai-agent-service/app/graph/skills/customer_quote_skill.py",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_aftersales.md",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_general.md",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_knowledge.md",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_order.md",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_product.md",
    "backend/ai-agent-service/app/graph/skills/references/EXAMPLES-customer_quote.md",
)

#: 新称呼必须**正向存在**的落点（防「只删旧词就算改完」）
NEW_NAME_ANCHORS = (
    ("frontend/admin-web/src/app/(corporate)/page.tsx", ("生意管家",)),
    ("frontend/admin-web/src/app/login/page.tsx", ("生意管家",)),
    ("frontend/bmini-app/src/pages/auth/login/index.tsx", ("生意管家",)),
    # 小程序本轮暂不改（issue #9993）；其品牌工具仍是旧称呼，不在这里要求新名。
    ("backend/ai-agent-service/app/agents/naming.py", ('"display_name": "智能客服"', '"display_name": "生意管家"')),
    ("backend/ai-agent-service/app/agents/agents/xiaobu.py", ('display_name="智能客服"', 'DEFAULT_BOT_NAME = "智能客服"')),
    ("backend/ai-agent-service/app/agents/agents/mibao.py", ('display_name="生意管家"',)),
    ("backend/ai-agent-service/app/graph/skills/references/base/identity.md", ("你是\"生意管家\"",)),
    ("backend/ai-agent-service/app/agents/channel_config.py", ("bot_name: str = C_END_DISPLAY_NAME", "智能客服")),
    ("backend/ai-agent-service/app/graph/skills/customer_order_skill.py", ("你是生意管家的智能客服", "生意管家")),
    ("backend/ai-agent-service/app/graph/handoff_offer.py", ('"label": "继续咨询"',)),
    ("backend/admin-api/src/main/java/com/migao/admin/service/RegistrationService.java", ("欢迎入驻生意管家平台",)),
)


def _is_brand_occurrence(text: str, index: int, name: str) -> bool:
    """该命中是不是**品牌称呼**（而非计量义 / 现行产品名）。"""
    # 2026-12-16（issue #9993）：终端名已改「生意管家终端」⇒ 原 #9948 的「观星台终端」豁免退场。
    if name != "米高":
        return True
    j = index - 1
    while j >= 0 and text[j] in " \u3000\t":
        j -= 1
    return not (j >= 0 and text[j] in _MEASURE_PREFIX)


def old_name_violations(source: str, names: tuple[str, ...] = OLD_AGENT_NAMES) -> list[tuple[int, str, str]]:
    """代码面里的旧称呼 ⇒ `(行号, 旧名, 原句)`。"""
    face_lines = code_face(source).splitlines()
    raw_lines = source.splitlines()
    found: list[tuple[int, str, str]] = []
    for index, line in enumerate(face_lines, start=1):
        if is_comment_line(line):
            continue
        for name in names:
            pos = line.find(name)
            while pos >= 0:
                if _is_brand_occurrence(line, pos, name):
                    raw = raw_lines[index - 1].strip()[:100] if index - 1 < len(raw_lines) else ""
                    found.append((index, name, raw))
                    break
                pos = line.find(name, pos + len(name))
    return found


def _python_string_tokens(source: str):
    """Python 源码里的字符串字面量（含 docstring / f-string 前缀）⇒ `(起始行, 字面量)`。"""
    import io
    import tokenize

    try:
        tokens = tokenize.generate_tokens(io.StringIO(source).readline)
        fstring_middle = getattr(tokenize, "FSTRING_MIDDLE", -1)
        return [
            (tok.start[0], tok.string)
            for tok in tokens
            if tok.type == tokenize.STRING or tok.type == fstring_middle
        ]
    except (tokenize.TokenError, IndentationError):
        # 静态解析失败 ⇒ fail-closed：整份源码参与判定（宁可假红，不许假绿）
        return [(no, line) for no, line in enumerate(source.splitlines(), start=1)]


def surface_name_violations(rel: str, text: str) -> list[tuple[int, str]]:
    """C 端用户可见字符串里的旧称呼 ⇒ `(行号, 旧名)`。

    Python 只取字符串字面量（注释里的沿革不算）；Markdown 取全文（示例即提示词）。
    """
    literals = (
        [(no, line) for no, line in enumerate(text.splitlines(), start=1)]
        if rel.endswith(".md")
        else _python_string_tokens(text)
    )
    found: list[tuple[int, str]] = []
    for line_no, literal in literals:
        for name in ("元元", "小布", "观星台", "黄金策"):
            if name in literal:
                found.append((line_no, name))
                break
    return found


def names_for_path(rel: str) -> tuple[str, ...]:
    """按路径取当日旧称呼扫描集：小程序包本轮暂不改（issue #9993）⇒ 不判其中的「黄金策」。"""
    if rel.startswith("frontend/bmini-app/"):
        return tuple(name for name in OLD_AGENT_NAMES if name != "黄金策")
    return OLD_AGENT_NAMES


def test_old_agent_names_do_not_come_back_in_code_face():
    violations: list[str] = []
    scanned: list[Path] = []
    for root in SCAN_ROOTS:
        base = REPO_ROOT / root
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in SCAN_EXTS:
                continue
            if "node_modules" in path.parts or ".next" in path.parts:
                continue
            scanned.append(path)
            rel = path.relative_to(REPO_ROOT).as_posix()
            for line_no, name, raw in old_name_violations(path.read_text(encoding="utf-8"), names_for_path(rel)):
                violations.append(f"{rel}:{line_no}: 旧称呼「{name}」: {raw}")
    assert scanned, "扫面为空 —— 守卫的射程断了（SCAN_ROOTS 路径写错？）"
    assert violations == [], (
        "用户可见面出现**已废的**品牌称呼（issue #6525 / #8881："
        "米高→观星台 / 米宝→黄金策 / 小布→元元（2026-10-08）；元元→米宝（2026-11-10）；"
        "观星台→生意管家（2026-11-24））：\n  "
        + "\n  ".join(violations)
    )


def test_c_end_agent_old_name_is_absent_from_user_visible_strings():
    """C 端 agent 的提示词 / 默认名 / 转人工选项里不得再出现旧称呼。"""
    violations: list[str] = []
    scanned: list[str] = []
    for rel in C_END_PROMPT_SURFACES:
        path = REPO_ROOT / rel
        assert path.is_file(), f"C 端用户可见字符串面文件不存在（路径漂移？）: {rel}"
        text = path.read_text(encoding="utf-8")
        scanned.append(rel)
        for line_no, name in surface_name_violations(rel, text):
            violations.append(f"{rel}:{line_no}: 旧称呼「{name}」")
    assert scanned, "扫面为空 —— 守卫的射程断了（C_END_PROMPT_SURFACES 为空？）"
    assert violations == [], (
        "C 端 agent 的用户可见字符串里仍有旧称呼（issue #8881：元元→米宝；"
        "issue #9121：观星台→生意管家；内部标识符 xiaobu / persona / agent_type 未改）：\n  " + "\n  ".join(violations)
    )


def test_new_agent_names_are_present_at_key_surfaces():
    """正向锚：改名的**结果**真的在（只删旧词不算改完）。"""
    for rel, anchors in NEW_NAME_ANCHORS:
        path = REPO_ROOT / rel
        assert path.is_file(), f"正向锚文件不存在（路径漂移？）: {rel}"
        source = path.read_text(encoding="utf-8")
        for anchor in anchors:
            assert anchor in source, f"{rel} 缺新称呼锚「{anchor}」"


def test_agent_name_guard_discriminating_power():
    """判别力自证：会红 / 不假红 / 不误判。"""
    # ① 字符串里的旧称呼 ⇒ 判红且**指到行**
    assert old_name_violations("const a = '元元'\n") == [(1, "元元", "const a = '元元'")]
    assert old_name_violations("const p = '观星台'\n") == [(1, "观星台", "const p = '观星台'")]
    assert old_name_violations("const p = '黄金策'\n") == [(1, "黄金策", "const p = '黄金策'")]
    # ② 计量义**不得假红**（算料领域文案：「2.7 米高窗」是尺寸不是品牌）
    assert old_name_violations("const q = '2.7 米高窗报价'\n") == []
    assert old_name_violations("const q = '宽2米高2.5米'\n") == []
    # ③ 注释面豁免（历史沿革照旧保留）
    assert old_name_violations("// 2026-11-10 改名自元元\n") == []
    # ③′ 终端名「生意管家终端」不假红；旧名「观星台终端」也判红（#9948 豁免已随 #9993 退场）
    assert old_name_violations("const t = '生意管家终端'\n") == []
    assert old_name_violations("const t = '观星台终端'\n") == [(1, "观星台", "const t = '观星台终端'")]
    assert old_name_violations("const p = '黄金策'\n") == [(1, "黄金策", "const p = '黄金策'")]
    # ④ 新称呼零命中（正面对照：守卫不会被自己的新口径喂红；协议值 [米宝解读] 也不是旧称呼）
    assert old_name_violations("const b = '米宝'\nconst c = '生意管家'\n") == []
    assert old_name_violations("const SOURCE = '[米宝解读]'\n") == []
    # ⑤ C 端字符串面：字符串字面量里的旧名判红（含 docstring）；注释不假红
    assert surface_name_violations("sample.py", 'DEFAULT_BOT_NAME = "元元"\n') == [(1, "元元")]
    assert surface_name_violations("sample.py", '提示词 = """你是"元元"\n"""\n') == [(1, "元元")]
    assert surface_name_violations("sample.py", "# 2026-11-10 改名自元元\nx = '米宝'\n") == []
    assert surface_name_violations("sample.py", 'msg = f"我是元元 {name}"\n') == [(1, "元元")]
    assert surface_name_violations("sample.md", "我是元元\n") == [(1, "元元")]
    assert surface_name_violations("sample.py", 'msg = "我是黄金策"\n') == [(1, "黄金策")]


# ── ②b B 端 prompt / 称呼面：黄金策 / 观星台不得回流（issue #9993）─────────────

AI_AGENT_APP = REPO_ROOT / "backend" / "ai-agent-service" / "app"
B_END_TEXT_SUFFIXES = {".py", ".md", ".yaml", ".yml", ".json"}


def test_backend_agent_app_has_no_retired_brand_name():
    """B 端提示词 / 欢迎语 / 权限展示名等现行后端面不得再出现「黄金策」「观星台」。"""
    hits: list[str] = []
    scanned = 0
    for path in sorted(AI_AGENT_APP.rglob("*")):
        if not path.is_file() or path.suffix not in B_END_TEXT_SUFFIXES:
            continue
        scanned += 1
        rel = path.relative_to(REPO_ROOT).as_posix()
        for no, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if "黄金策" in line or "观星台" in line:
                hits.append(f"{rel}:{no}: {line.strip()[:120]}")
    assert scanned >= 50, f"后端 B 端扫描面只有 {scanned} 个文件 —— 路径写错或扫描空转"
    assert hits == [], "后端现行文案仍有退役品牌名（产品统一称「生意管家」）：\n  " + "\n  ".join(hits)


# ── ③ 文档定位（issue #8857）：README / wiki / 模块 README 不得再自称旧系统名 ──────
#
# 病根：定位在**代码面**已有守卫（①），但读的人第一眼看的 README / wiki 首页不在任何判据面内
# ⇒ 改完代码，文档仍写着已废的系统名，且没有任何东西会红（本单的起因即此）。
#
# 判据：
# | # | 判什么 | 怎么红 |
# |---|---|---|
# | 1 | 登记面上零旧系统名 | `AIKF` / `AI 智能客服系统` / `AI智能客服系统` 命中即具名 `文件:行 + 原句` |
# | 2 | 正向锚 | 每个登记文件必须含「生意管家」；产品定位页还必须含「布艺」+「AI 经营平台」 |
# | 3 | 判别力自证 | 旧标题判红且指到行；「7×24 智能客服」这类**能力名**不假红；扫面为空即红 |
#
# 边界：只判**产品定位面**（README / wiki 定位页 / 模块 README / AGENTS / CONTRIBUTING）。
# 历史文档（CHANGELOG / design / 验收记录）里的旧名是**历史证据**，不在面内 —— 改了就是伪造证据。

#: 旧系统名（本仓已不再用它作为产品定位）
OLD_SYSTEM_NAMES = ("AIKF", "AI 智能客服系统", "AI智能客服系统")

#: 定位面登记表：文件 ⇒ 必须正向存在的锚
DOC_POSITIONING_FILES: dict[str, tuple[str, ...]] = {
    "README.md": ("生意管家", "布艺", "AI 经营平台"),
    "AGENTS.md": ("生意管家", "布艺"),
    "CONTRIBUTING.md": ("生意管家", "布艺"),
    "SECURITY.md": ("生意管家", "布艺", "AI 经营平台"),
    "backend/admin-api/README.md": ("生意管家", "布艺", "AI 经营平台"),
    "backend/ai-agent-service/README.md": ("生意管家", "布艺", "AI 经营平台"),
    "frontend/admin-web/README.md": ("生意管家", "布艺", "AI 经营平台"),
    "frontend/bmini-app/README.md": ("生意管家", "布艺", "AI 经营平台"),
}


def doc_positioning_violations(rel: str, text: str) -> list[str]:
    """定位面里的旧系统名 ⇒ `文件:行: 原句`（每行只报首个命中，避免同一句刷屏）。"""
    found: list[str] = []
    for no, line in enumerate(text.splitlines(), start=1):
        for term in OLD_SYSTEM_NAMES:
            if term in line:
                found.append(f"{rel}:{no}: 旧系统名「{term}」: {line.strip()[:120]}")
                break
    return found


def test_readme_and_wiki_no_longer_use_the_old_system_name():
    violations: list[str] = []
    scanned: list[str] = []
    for rel, anchors in DOC_POSITIONING_FILES.items():
        path = REPO_ROOT / rel
        assert path.is_file(), f"定位面文件不存在（路径漂移？）: {rel}"
        text = path.read_text(encoding="utf-8")
        scanned.append(rel)
        violations.extend(doc_positioning_violations(rel, text))
        for anchor in anchors:
            assert anchor in text, f"{rel} 缺产品定位锚「{anchor}」"
    assert scanned, "扫面为空 —— 守卫的射程断了（登记表为空？）"
    assert violations == [], (
        "产品定位面仍在用**已废的**系统名（issue #8857：README/wiki 从「AI 智能客服系统」"
        "改为「生意管家 — 布艺行业 AI 经营平台」）：\n  " + "\n  ".join(violations)
    )


def test_doc_positioning_guard_discriminating_power():
    """判别力自证：旧系统名会红 / 能力名不假红 / 无空格形态也红。"""
    old = doc_positioning_violations("sample.md", "# AI 智能客服系统（AIKF）\n")
    assert len(old) == 1, f"旧标题没被判红 ⇒ 判据是空断言：{old}"
    assert old[0].startswith("sample.md:"), f"归因不对（应指到合成源）：{old[0]}"
    assert "AIKF" in old[0]
    # 新文案 + 能力名（智能客服作为客户服务域的一项能力）**不得假红**
    benign = (
        "# 生意管家 — 布艺行业 AI 经营平台\n\n"
        "顾客侧由米宝提供 7×24 智能客服；智能客服是客户服务能力域的一项能力。\n"
    )
    assert doc_positioning_violations("sample.md", benign) == [], "能力名被误判成旧系统名（假红）"
    # 无空格形态同样是旧系统名
    assert len(doc_positioning_violations("sample.md", "# AI智能客服系统\n")) == 1
