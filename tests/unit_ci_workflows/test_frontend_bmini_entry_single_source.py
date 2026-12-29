# case_ids: MC-012, UI-064
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI/流程结构类 L0 不变式统一挂 MC-012；
#   UI-064 = 本单新增的「手机端入口二维码」用例，见 .github/cases/ui.yml。）
r"""「手机端入口」二维码的**单一真值**与**缺配置不画假码**常驻判据（issue #5668）。

## 为什么要有这条判据（不是纸上规范）

二维码的内容 = **B 端 h5 的地址**。这个地址一旦在源码里被抄成第二份，就会出现
「改了发布落位、二维码还指着旧地址」这种**没有任何东西会红**的形态（用户扫了打不开）。
同族反面教材在案：`craft-display` 的三份副本（issue #4393）。
对称地，**缺配置时画一个假码**比不画更坏：用户扫出白屏/别的站点，而页面上一切看起来正常
（同族判据：洗水码「缺码不画假码」）。

## 判据（每条都能单独变红）

1. **前端源码里没有硬编码域名**（`app.migaozn.com` 一族）：未登记即红（`ALLOWED_DOMAIN_SITES`
   是**空**字典 —— 今天没有任何合法例外；将来真有例外必须登记并写理由）。
2. **地址只有一个读取点**：`NEXT_PUBLIC_BMINI_H5_URL` 只允许在
   `frontend/admin-web/src/lib/bmini-h5-url.ts` 里读；组件必须经 `getBminiH5Url()` 取，
   不许自己读 `process.env`（否则又是"多处取值 ⇒ 换一处忘一处"）。
3. **二维码内容取自该单一值**：`value={entryUrl}`，而 `entryUrl = buildMobileEntryUrl(bminiH5Url, ticket)`
   —— 拼 `?qr=` 这件事只许发生在 `URL_HELPER`（issue #7825 扫码即登录）；组件里**不许**自己拼 query、
   不许写死域名（否则「换一处忘一处」从地址扩散到地址+query）。
4. **缺配置不画假码**（结构层）：`{bminiH5Url ? (…) : (…)}` 的**真分支**里才有 `QRCodeSVG`
   （真分支内部另有「取票中 / 就绪 / 失败」嵌套三元 —— 解析用括号配平，不假设无嵌套），
   假分支渲染「未配置」且**一个 svg 都没有**。行为层的孪生判据在
   `frontend/admin-web/tests/unit/components/MobileEntry.test.tsx`（UI-064 的 5 格）。
5. **发布链在案**（否则功能在线上静默缺失）：`Dockerfile` 的 `ARG`+`ENV`、
   `deploy-frontend.yml` 的 `--build-arg`、`.env.example` 的说明三者都在；
   任一环缺失 ⇒ 镜像里没有这个值 ⇒ 顶栏永远显示「未配置」（而没人会发现）。
6. **设置页不得再有入口块**（issue #7212；用户 2026-10-18 逐字「这块直接移除吧，已经迁移到
   右上角了」）：设置页**任何形态**的手机端入口 / 二维码痕迹都判红 —— 扫码入口只在顶栏，
   两个入口 = 入口分裂，二维码会被渲染第二处。

## 边界（照实登记）

- 判据读的是**源码文本/结构**，不是运行结果 —— 行为层由 vitest（UI-064）承担；
  两边**判定口径有意一致**（都不许画假码），但本文件证明不了渲染行为，反之亦然。
- `NEXT_PUBLIC_*` 的构建期替换语义（Next 把 `process.env.NEXT_PUBLIC_X` 文本替换成字面量）
  不在判据面内：它由"值确实出现在构建产物里"这条**运行期**事实承担（CI 的 admin-web 腿 + 浏览器）。
"""
from __future__ import annotations

import copy
import re
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
ADMIN_WEB_SRC = REPO_ROOT / "frontend" / "admin-web" / "src"
SETTINGS_PAGE = ADMIN_WEB_SRC / "app" / "(dashboard)" / "settings" / "page.tsx"
#: 手机端入口的**唯一渲染处**（issue #7198 / #7212）：全站只有顶栏入口，设置页没有入口块。
#: 判据 3/4 的三元（`{bminiH5Url ? (…) : (…)}`）随落位从设置页搬到这里 —— **判据只搬位置、不放宽**。
MOBILE_ENTRY = ADMIN_WEB_SRC / "components" / "layout" / "MobileEntry.tsx"
HEADER = ADMIN_WEB_SRC / "components" / "layout" / "Header.tsx"
URL_HELPER = ADMIN_WEB_SRC / "lib" / "bmini-h5-url.ts"
ENV_EXAMPLE = REPO_ROOT / "frontend" / "admin-web" / ".env.example"
DOCKERFILE = REPO_ROOT / "frontend" / "admin-web" / "Dockerfile"
DEPLOY_FRONTEND = REPO_ROOT / ".github" / "workflows" / "deploy-frontend.yml"

# 注入走共用原语（issue #7017）：`str.replace` 0 命中时**静默返回原串** ⇒ 把「锚点漂移」误报成
# 「判据没牙」。`inject()` 0 命中抛 AnchorDrift（报文含语料名 + 锚点前 60 字），不唯一抛 AmbiguousAnchor。
sys.path.append(str(REPO_ROOT / "tests"))
from unit_ci_workflows.injection import inject  # noqa: E402

ENV_VAR = "NEXT_PUBLIC_BMINI_H5_URL"
#: 唯一允许读该环境变量的文件（仓库相对路径）—— 单一真值的落点
SOLE_READER = "frontend/admin-web/src/lib/bmini-h5-url.ts"
#: 前端源码里的硬编码域名：**未登记即红**。
#: 🔴 登记=豁免，因此**必须写理由**，且条目必须**活着** —— 由
#: `test_domain_exemptions_are_alive_and_justified` 判（文件不存在 / 理由太短 / 文件里已经
#: 不再出现域名 ⇒ 红）。没有这条，豁免台账只会越积越长，最后变成一份自我复制的历史文档。
ALLOWED_DOMAIN_SITES: dict[str, str] = {
    "frontend/bmini-app/src/utils/inbound/truth.ts": (
        "入库标签二维码的 **origin 缺省值**（#5052 P3；#8942；设计 §7.1）：这个域名是**印在纸上的契约**的"
        "缺省形态，刻意**不跟随** admin-web 的 `NEXT_PUBLIC_BMINI_H5_URL` 部署配置"
        "（按运行时/发布配置漂移 ⇒ 已打印的码悄悄失效，必须是一次有意的、带迁移的决策）。"
        "#8942 起它是**构建期**可覆盖的缺省值（`TARO_APP_PUBLIC_APP_ORIGIN`；生产传实际落地面域名，"
        "不传则逐字回落到这里）—— 仍然不随运行时漂移。"
        "⚠️ 它 ≠ 手机端入口地址：那条真值仍然只读 `frontend/admin-web/src/lib/bmini-h5-url.ts`；"
        "取值形态与「缺省逐字不变」由 frontend/bmini-app/tests/inbound-label-origin-env.test.ts 的 O1~O4 钉住。"
    ),
}
DOMAIN_RE = re.compile(r"\bapp\.migaozn\.com\b")

#: 前端源码面（`src/**` + bmini 的构建配置）—— 测试夹具与 e2e 脚本不在面内（它们不是用户可达配置）
SOURCE_FACES = (
    REPO_ROOT / "frontend" / "admin-web" / "src",
    REPO_ROOT / "frontend" / "bmini-app" / "src",
    REPO_ROOT / "frontend" / "bmini-app" / "config",
)


def _read(path: Path):
    return path.read_text(encoding="utf-8") if path.exists() else None


def _source_files() -> list[Path]:
    out: list[Path] = []
    for face in SOURCE_FACES:
        if face.is_dir():
            out.extend(sorted(p for p in face.rglob("*") if p.is_file() and p.suffix in {".ts", ".tsx", ".js", ".jsx"}))
    return out


def _rel(path: Path) -> str:
    try:
        return str(path.relative_to(REPO_ROOT))
    except ValueError:  # 变异样本可能在 tmp 里
        return path.name


def _strip_comments(text: str) -> str:
    """把**注释**内容抹成空格（保留行结构），字符串字面量原样保留。

    为什么必须做这一步（本仓踩过多次的同族坑）：判据按文本匹配 ⇒ **注释里的域名也算命中**
    ⇒ 判据会被自己的文档喂红（`migao-dev-flow` §23.4 T2）。而"源码里不得硬编码域名"要管的是
    **代码路径**（字符串/JSX 属性），不是散文。
    ⚠️ 不能简单地按 `//` 切：`'https://app.migaozn.com/b/'` 里也有 `//` ⇒ 那样会把**真命中**
    也切掉（假绿）。故这里带字符串状态机：注释内的内容抹掉，字符串内的内容保留。
    """
    out = []
    i, n = 0, len(text)
    state = "code"  # code | line_comment | block_comment | ' | " | `
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state == "code":
            if ch == "/" and nxt == "/":
                state = "line_comment"
                out.append("  ")
                i += 2
                continue
            if ch == "/" and nxt == "*":
                state = "block_comment"
                out.append("  ")
                i += 2
                continue
            if ch in "'\"`":
                state = ch
            out.append(ch)
        elif state == "line_comment":
            if ch == "\n":
                state = "code"
                out.append(ch)
            else:
                out.append(" ")
        elif state == "block_comment":
            if ch == "*" and nxt == "/":
                state = "code"
                out.append("  ")
                i += 2
                continue
            out.append("\n" if ch == "\n" else " ")
        else:  # 字符串内
            if ch == "\\":
                out.append(ch)
                if nxt:
                    out.append(nxt)
                i += 2
                continue
            if ch == state:
                state = "code"
            out.append(ch)
        i += 1
    return "".join(out)


def _safe_read(path: Path) -> str | None:
    """读文件；**扫描期间已消失** ⇒ `None`（跳过，不判红）。

    🔴 为什么必须有这一层（2026-10-26 post-merge 实测，issue #7831）：
    `tests/unit_ci_workflows/test_growth_gate_verdict_loud.py` 会把**探针文件**
    直接写进真树（`frontend/admin-web/src/lib/zzz-verdict-loud-probe-N.ts`）再删掉；
    本守卫的语料是「真树的 `src/**`」⇒ 在 xdist 并行下，**列目录拿到它、读它时它已被删**
    ⇒ `FileNotFoundError` ⇒ 判据以「异常」而非「违规」判红（main 侧守护腿实测 1 failed）。
    ⇒ 判据只该对**稳定存在的文件**下判断：读不到就当它不属于本次语料。
    """
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except (FileNotFoundError, NotADirectoryError, IsADirectoryError):
        return None


def _hardcoded_domain_sites(files=None) -> list[str]:
    """前端**代码**里出现硬编码 `app.migaozn.com` 的位置（仓库相对路径:行号；注释不算）。"""
    files = _source_files() if files is None else files
    hits = []
    for path in files:
        rel = _rel(path)
        if rel in ALLOWED_DOMAIN_SITES:
            continue
        raw = _safe_read(path)
        if raw is None:
            continue
        text = _strip_comments(raw)
        for i, line in enumerate(text.splitlines(), 1):
            if DOMAIN_RE.search(line):
                hits.append(f"{rel}:{i}: {line.strip()[:120]}")
    return hits


def _env_var_readers(files=None) -> list[str]:
    """真读 `process.env.NEXT_PUBLIC_BMINI_H5_URL` 的文件（**注释不算、JSX 文案不算**）。"""
    files = files if files is not None else sorted(ADMIN_WEB_SRC.rglob("*"))
    needle = f"process.env.{ENV_VAR}"
    hits = []
    for path in files:
        if not path.is_file() or path.suffix not in {".ts", ".tsx"}:
            continue
        rel = _rel(path)
        if rel == SOLE_READER:
            continue
        raw = _safe_read(path)
        if raw is None:
            continue
        if needle in _strip_comments(raw):
            hits.append(rel)
    return hits


def _entry_branches(src: str) -> dict:
    """切出「手机端入口」卡片里那个三元的两个分支（结构层判据 3/4 的判据对象）。

    ⚠️ 不能用「非贪婪正则找第一处 `) : (`」：issue #7834 起有值分支里**嵌了一个三元**
    （取票中 / 就绪 / 失败三态）⇒ 正则会停在**内层**三元的 `: ` 上，把有值分支切成半截
    （实测判据输出「有值分支里没有 QRCodeSVG」—— 那是**解析器**坏了，不是代码坏了）。
    这里改成**括号配平**扫描：从 `{bminiH5Url ?` 起走到 depth 0 的 `:` 即为两分支分界。
    """
    m = re.search(r"\{bminiH5Url \? ", src)
    if not m:
        return {}
    i = m.end()
    depth = 0
    start_yes = i
    colon = -1
    while i < len(src):
        ch = src[i]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                break
            depth -= 1
        elif ch == ":" and depth == 0:
            colon = i
            break
        i += 1
    if colon == -1:
        return {}

    j = colon + 1
    depth = 0
    end = -1
    while j < len(src):
        ch = src[j]
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            if depth == 0:
                end = j
                break
            depth -= 1
        j += 1
    if end == -1:
        return {}
    return {"yes": src[start_yes:colon], "no": src[colon + 1:end]}



def _inject_secret_ref(workflow: str) -> str:
    r"""在部署调用行**之后**追加一行未登记的 `secrets.<公开地址>` 引用，并**断言变异真生效**。

    🔴 为什么不再用「逐字替换 `            admin-web\n`」那种锚（issue #6611 实测踩到）：
    该锚**只在服务键独占一行**时命中；`deploy-frontend.yml` 的调用改成
    `admin-web "$BUILD_SHA" "$BUILT_AT"`（构建身份过参数面）之后，那个逐字串不再存在
    ⇒ `str.replace` **什么都没做**、变异静默变成空操作 ⇒ 测试报「变异**没有被判红**」，
    而真实原因是**变异没注入**（两种原因的处置完全不同：改判据 vs 改锚）。
    ⇒ 两件事一起做：① 锚改成**按行匹配**（`^\s*admin-web(?:\s|$)`，服务键在行首/参数尾都命中）；
    ② **变异没生效即当场报错**（fail-closed）—— 这正是本仓「空捕获/空跑判绿 = 假绿」的同族纪律。
    """
    lines = workflow.split("\n")
    for i, line in enumerate(lines):
        if re.match(r"^\s*admin-web(?:\s|$)", line):
            lines.insert(i + 1, f"            # 变异注入：{ENV_VAR}=${{{{ secrets.{ENV_VAR} }}}}")
            break
    else:
        raise AssertionError(
            "找不到 `deploy-frontend.yml` 的部署调用行（`admin-web` 服务键）⇒ 变异锚点已漂移，"
            "本条红证会退化成**空跑**（不许静默）"
        )
    mutated = "\n".join(lines)
    assert mutated != workflow, "变异注入是空操作 ⇒ 本条红证不成立（fail-closed）"
    assert f"secrets.{ENV_VAR}" in mutated, "注入的未登记 secrets 引用没进变异体（fail-closed）"
    return mutated

def _problems(page_src=None, entry_src=None, header_src=None, helper_src=None, dockerfile=None, workflow=None, env_example=None, files=None) -> list:
    page_src = _read(SETTINGS_PAGE) if page_src is None else page_src
    entry_src = _read(MOBILE_ENTRY) if entry_src is None else entry_src
    header_src = _read(HEADER) if header_src is None else header_src
    helper_src = _read(URL_HELPER) if helper_src is None else helper_src
    dockerfile = _read(DOCKERFILE) if dockerfile is None else dockerfile
    workflow = _read(DEPLOY_FRONTEND) if workflow is None else workflow
    env_example = _read(ENV_EXAMPLE) if env_example is None else env_example
    problems: list = []

    if page_src is None:
        problems.append("frontend/admin-web/src/app/(dashboard)/settings/page.tsx 缺失")
    else:
        # 🔴 issue #7212（用户 2026-10-18 逐字「这块直接移除吧，已经迁移到右上角了」）：
        # 扫码入口**只在顶栏**。设置页任何形态的入口块复活都判红 —— 包括「换回共享组件」那种
        # 看起来更"整齐"的复活（两个入口 = 入口分裂，且二维码会被渲染第二处）。
        # 注释抹掉再判：散文里提到组件名不算实现（同 `_hardcoded_domain_sites` 的口径）。
        page_code = _strip_comments(page_src)
        for marker, why in (
            ('data-testid="bmini-h5-entry"', "入口块（bmini-h5-entry）"),
            ("<MobileEntryInline", "共享入口组件（<MobileEntryInline />）"),
            ("getBminiH5Url", "地址读取（getBminiH5Url）"),
            ("QRCodeSVG", "二维码渲染（QRCodeSVG）"),
            ("qrcode.react", "二维码依赖（qrcode.react）"),
        ):
            if marker in page_code:
                problems.append(
                    f"设置页不得再渲染手机端入口 —— 发现 {why}；扫码入口只在顶栏（issue #7212）"
                )
    if entry_src is None:
        problems.append(
            "frontend/admin-web/src/components/layout/MobileEntry.tsx 缺失 —— 手机端入口没有唯一渲染处"
        )
    if header_src is None:
        problems.append("frontend/admin-web/src/components/layout/Header.tsx 缺失")
    elif "<MobileEntryHeader" not in header_src:
        problems.append(
            "顶栏必须挂手机端入口（`<MobileEntryHeader />`）—— 否则「任何页面一键弹码」不成立（issue #7198 的主入口）"
        )
    if helper_src is None:
        problems.append(f"{SOLE_READER} 缺失 —— 地址没有单一读取点")
    elif ENV_VAR not in helper_src:
        problems.append(f"{SOLE_READER} 必须读 `{ENV_VAR}`（单一真值）")

    for hit in _hardcoded_domain_sites(files):
        problems.append(f"前端源码里出现硬编码域名（未登记即红）：{hit}")
    for rel in _env_var_readers(files if files is not None else None):
        problems.append(f"`{ENV_VAR}` 只允许在 {SOLE_READER} 里读，实际又被 {rel} 读了 —— 单一真值被破坏")

    if isinstance(entry_src, str):
        if "getBminiH5Url()" not in entry_src:
            problems.append("手机端入口必须经 `getBminiH5Url()` 取地址（不许自己读 process.env）")
        if f"process.env.{ENV_VAR}" in entry_src:
            problems.append("手机端入口不得直接读 process.env（破坏单一读取点）")
        if "import { QRCodeSVG } from 'qrcode.react'" not in entry_src:
            problems.append("手机端入口必须用既有依赖 qrcode.react 的 QRCodeSVG 画码")
        # issue #7825：二维码内容 = 裸地址 + 可选 `?qr=<票据>`；派生只许在 URL_HELPER
        if "buildMobileEntryUrl(bminiH5Url" not in entry_src:
            problems.append("二维码内容必须经 `buildMobileEntryUrl(bminiH5Url, ticket)` 派生（issue #7825）")
        # ⚠️ 判据只看**代码路径**：注释/文档里写 `?qr=` 是解释，不算拼串（否则判据被自己的说明喂红）
        if "qr=" in _strip_comments(entry_src):
            problems.append("组件里不许自己拼 `qr=` query —— 派生点只能是 URL_HELPER（buildMobileEntryUrl）")
        branches = _entry_branches(entry_src)
        if not branches:
            problems.append("找不到「手机端入口」的 `{bminiH5Url ? (…) : (…)}` 三元（判据 3/4 的判据对象）")
        else:
            if "QRCodeSVG" not in branches["yes"]:
                problems.append("有值分支里没有 QRCodeSVG —— 配了地址却不画码")
            if "value={entryUrl}" not in branches["yes"]:
                problems.append(
                    "二维码内容必须取单一真值派生值 `entryUrl`（value={entryUrl}）"
                )
            if "QRCodeSVG" in branches["no"]:
                problems.append("**假码**：无值分支里出现了 QRCodeSVG（缺配置时不许画码）")
            if 'data-testid="bmini-h5-unconfigured"' not in branches["no"]:
                problems.append("无值分支必须给出明确的「未配置」锚点（data-testid=bmini-h5-unconfigured）")
            if "未配置" not in branches["no"]:
                problems.append("无值分支必须逐字说明「未配置」（不许静默什么都不画）")

    if isinstance(dockerfile, str):
        # 单一接线点 = Dockerfile 的 ARG 缺省值（**非空 https**）：
        # 它不是秘密（就是一个公开地址），故刻意**不**走 `secrets.*` —— 见下面的 workflow 判据。
        if not re.search(rf"^ARG {ENV_VAR}=https://\S+$", dockerfile, re.M):
            problems.append(f"Dockerfile 缺 `ARG {ENV_VAR}=https://…`（构建期缺省值 = 线上落位；不许为空/非 https）")
        if not re.search(rf"^ENV {ENV_VAR}=\$\{{{ENV_VAR}\}}", dockerfile, re.M):
            problems.append(f"Dockerfile 缺 `ENV {ENV_VAR}=${{{ENV_VAR}}}`（构建期 baked into JS）")
    if isinstance(workflow, str):
        # 🔴 该值**不是秘密**：`deploy-frontend.yml` 里**不许**出现 `secrets.{ENV_VAR}`。
        # 实测教训（issue #5668 的 PR 首轮）：新增一处未登记的 secret 引用会被 CI 的
        # `Danger Scan` 判为**阻塞**（"新增非内置 secrets 引用 —— 需人工审查"），而且那个 secret
        # 根本不存在 ⇒ 表达式恒落到 `||` 缺省值，等于给部署链加了一层"看起来可配、实际没有"的噪音。
        # 需要按环境覆盖时：用字面量 `--build-arg`，或先由维护者在仓库里**显式建**该 secret。
        if f"secrets.{ENV_VAR}" in workflow:
            problems.append(
                f"deploy-frontend.yml 引用了 `secrets.{ENV_VAR}` —— 该值不是秘密（公开地址），"
                "且未登记的 secret 引用会被 Danger Scan 判阻塞；改用 Dockerfile 的 ARG 缺省值"
                "（或字面量 --build-arg）"
            )
    if isinstance(env_example, str):
        if not re.search(rf"^{ENV_VAR}=", env_example, re.M):
            problems.append(f".env.example 缺 `{ENV_VAR}=` 一行（本地开发看不到这个配置的存在）")
    return problems


def test_real_single_source_and_wiring_have_no_problems():
    problems = _problems()
    assert problems == [], "手机端入口的单一真值/接线判据不通过：\n  - " + "\n  - ".join(problems)


def test_domain_exemptions_are_alive_and_justified():
    """豁免台账**只许缩短且条目必须活着**（`migao-dev-flow` §23 G1/G2 的同款纪律）。

    三件事同时成立才算一条合法豁免：① 文件在；② 理由写清「为什么不跟随单一真值」；
    ③ **文件里真的还有那个域名**（已经搬走了却留着豁免 ⇒ 红 —— 否则下一个人会照着它
    继续写死域名，而「豁免」看起来像是被批准的）。
    """
    for rel, reason in ALLOWED_DOMAIN_SITES.items():
        assert (REPO_ROOT / rel).is_file(), f"豁免台账指向不存在的文件：{rel}（路径漂移不得静默跳过）"
        assert len(reason.strip()) >= 40, f"{rel} 的豁免理由太短（必须写清为什么不跟随单一真值）"
        text = _strip_comments((REPO_ROOT / rel).read_text(encoding="utf-8"))
        assert DOMAIN_RE.search(text), (
            f"{rel} 里已经没有硬编码域名了 ⇒ 删掉这条豁免（台账只许缩短，不许留历史文档）"
        )
    # 反空跑：豁免不是"随手加"，但它也不许把整个面掏空
    assert len(ALLOWED_DOMAIN_SITES) <= 3, "豁免条目过多 ⇒ 判据正在被绕过（要么收敛实现，要么重新论证）"


def test_qr_entry_is_in_the_header_only_and_keeps_existing_tabs():
    """判据：扫码入口**只在顶栏**；设置页不再有入口块，且既有的设置内容一块不少（只加不改）。

    ⚠️ 2026-10-09（issue #6580）**第二次改判**：本页重构成「配置指挥台」，
    旧的四个 tab（`label: '<名>'`）改由**域目录单一真值模块**
    （`frontend/admin-web/src/lib/config-center-domains.ts` 的 `CONFIG_DOMAINS`）驱动 ——
    页面不再写死域名字面量（写死 ⇒「域少了一个」不会有任何东西变红）。
    🔴 2026-10-13（issue #6828）**第三次改判**：设置页的「工人端页面」域**整层移除**
    （用户裁定「一步到位移除」：企业级页面开关那一层退场，逐人配菜单收敛到「员工管理 → 工人档案」）
    ⇒ 断言对象由 4 块内容收成 **3 块**，并**新增**两条更严的判据（移除的域不得复活 + 旧深链必须有落点）：
      ① 三块设置内容**逐字**在域目录里（现取真值处，不在本判据里另抄一份清单）；
      ② 「参数总览」不得再作为页内域/标签出现（两处入口 = 入口分裂；用户 2026-10-09 口径）；
         且「工人端页面」域与 `worker-pages` 键**不得**再出现（issue #6828）；
      ③ 旧深链 `?tab=params` 必须被**映射到域**（页内跳转 —— 设计 §0「不把人送出页面」），
         而**不再**是跳去 `/settings/params`（那个页面已并回本页）；
         旧深链 `?tab=workerPages` 必须**有确定落点**（送到「员工管理」）—— 不落空白、不复活该域。
    """
    src = _read(SETTINGS_PAGE)
    assert isinstance(src, str)
    domains_src = _read(ADMIN_WEB_SRC / "lib" / "config-center-domains.ts")
    assert isinstance(domains_src, str)
    # issue #10749：「企业信息」拆成「企业资料」（名称/编码/Logo/单据抬头）与「收款与经营」
    # （收款码/批量派单/经营简报）⇒ 既有设置内容的落点从 3 个域变为 4 个域（只许改名/拆开，不许消失）。
    # issue #10828：「企业资料」已从域目录摘出为「组织管理 → 企业资料」二级菜单页（/settings/enterprise），
    # 收款码并入该页 ⇒ 域目录保留的经营域名为「经营设置」（原「收款与经营」）。
    for label in ("经营设置", "AI 客服", "通知设置"):
        assert f"label: '{label}'" in domains_src, (
            f"既有设置内容 `{label}` 不见了（域目录 `config-center-domains.ts` 是它的唯一真值处）"
        )
    menu_src = _read(ADMIN_WEB_SRC / "config" / "menu.ts")
    assert isinstance(menu_src, str)
    assert "name: '企业资料'" in menu_src and "path: '/settings/enterprise'" in menu_src, (
        "「企业资料」必须作为「组织管理」二级菜单存在（issue #10828）"
    )
    assert (ADMIN_WEB_SRC / "app" / "(dashboard)" / "settings" / "enterprise" / "page.tsx").is_file(), (
        "企业资料页 `/settings/enterprise` 必须存在（issue #10828）"
    )
    assert "label: '工人端页面'" not in domains_src and "'worker-pages'" not in domains_src, (
        "「工人端页面」域已整层移除（issue #6828）⇒ 它不该再是设置页的域/标签（复活即红）"
    )
    assert "workerPages: '/employees'" in src, (
        "旧深链 `?tab=workerPages` 必须有确定落点（送到「员工管理」）—— 不落空白、不复活该域"
    )
    assert "label: '参数总览'" not in domains_src, (
        "「参数总览」已并回本页的「算料口径」域（issue #6580）⇒ 它不该再是独立域/标签"
    )
    assert "label: '参数总览'" not in src, "本页不得再出现「参数总览」这个域/标签（两个入口 = 入口分裂）"
    assert "LEGACY_TAB_TO_DOMAIN" in src and "params: 'calc'" in src, (
        "旧深链 `?tab=params` 必须映射到「算料口径」域（页内跳转；设计 §0：不把人送出页面）"
    )
    assert "router.replace('/settings/params')" not in src, (
        "旧深链**不再**跳去 `/settings/params`（该页已并回本页 ⇒ 跳过去会回到一个重复入口）"
    )
    # 🔴 issue #7198：主入口在**顶栏**（扫码是跨设备交接的工具）；
    # 🔴 issue #7212：设置页那一行**整块移除**（用户 2026-10-18 逐字「这块直接移除吧，
    # 已经迁移到右上角了」）⇒ 判据翻转：设置页**不得**再出现任何形态的入口 / 二维码痕迹。
    # 顶栏真的挂了它 + 「未配置」与二维码锚点仍在**唯一渲染处**（不许两处各画一份）。
    page_code = _strip_comments(src)
    for marker in ('data-testid="bmini-h5-entry"', 'MobileEntryInline', 'qrcode.react', 'QRCodeSVG'):
        assert marker not in page_code, (
            f"设置页又出现了手机端入口痕迹（{marker}）—— 扫码入口只在顶栏（issue #7212）"
        )
    entry_src = _read(MOBILE_ENTRY)
    assert isinstance(entry_src, str), f"{MOBILE_ENTRY} 缺失 —— 手机端入口没有唯一渲染处"
    for testid in ('data-testid="bmini-h5-qr"', 'data-testid="bmini-h5-unconfigured"'):
        assert testid in entry_src, f"手机端入口组件缺 {testid}"
    header_src = _read(HEADER)
    assert isinstance(header_src, str), f"{HEADER} 缺失"
    assert "MobileEntryHeader" in header_src, (
        "顶栏必须挂手机端入口（issue #7198 的主入口）—— 否则「任何页面一键弹码」不成立"
    )

def test_mutations_are_all_detected(tmp_path):
    """注入式红证：把实现改坏 ⇒ 判据必须红（证明上面几条不是空断言）。"""
    page = _read(SETTINGS_PAGE)
    entry = _read(MOBILE_ENTRY)
    header = _read(HEADER)
    helper = _read(URL_HELPER)
    dockerfile = _read(DOCKERFILE)
    workflow = _read(DEPLOY_FRONTEND)
    assert isinstance(page, str) and isinstance(entry, str) and isinstance(header, str) and isinstance(helper, str)

    # ① 硬编码域名：往前端源码里塞一行写死的地址
    polluted = tmp_path / "polluted.ts"
    polluted.write_text("export const BMINI = 'https://app.migaozn.com/b/'\n", encoding="utf-8")
    # ② 第二个读取点：另一个文件也读这个环境变量
    second_reader = tmp_path / "second-reader.ts"
    second_reader.write_text(f"export const x = process.env.{ENV_VAR}\n", encoding="utf-8")
    src_files = [polluted, second_reader]

    # ③ 假码：把 QRCodeSVG 挪进无值分支（缺配置也画一个）
    fake_qr = inject(
        inject(
            entry,
            '<QRCodeSVG value={entryUrl} size={140} title={entryUrl} data-testid="bmini-h5-qr" />',
            "",
            where=_rel(MOBILE_ENTRY),
        ),
        '<p className="text-sm text-neutral-500" data-testid="bmini-h5-unconfigured">',
        '<p className="text-sm text-neutral-500" data-testid="bmini-h5-unconfigured">'
        '<QRCodeSVG value="" data-testid="bmini-h5-qr" />',
        where=_rel(MOBILE_ENTRY),
    )

    mutations = {
        "前端源码里硬编码域名": dict(files=src_files),
        "Dockerfile 去掉 ENV": dict(
            dockerfile=inject(
                dockerfile, "ENV NEXT_PUBLIC_BMINI_H5_URL=${NEXT_PUBLIC_BMINI_H5_URL}\n", "",
                where=_rel(DOCKERFILE),
            )
        ),
        "Dockerfile 的 ARG 缺省值置空": dict(
            dockerfile=dockerfile.replace("ARG NEXT_PUBLIC_BMINI_H5_URL=https://app.migaozn.com/b/", "ARG NEXT_PUBLIC_BMINI_H5_URL=")
        ),
        # ⚠️ 变异锚点于 2026-09-30 随 issue #5814 的 C′ 迁移：`deploy-frontend.yml` 的
        #    `--build-arg` 构建步已**整体删除**（构建改到服务器侧）⇒ 旧锚点会变成**空操作**
        #    （变异没生效 ⇒ 被判成「未检出」，红证失效）。现锚在**仍然存在**的那一行行尾，
        #    变异语义不变：**新增一处未登记的 `secrets.<公开地址>` 引用 ⇒ 必须被判红**。
        "deploy-frontend 新增未登记的 secrets 引用（Danger Scan 阻塞形态）": dict(
            workflow=_inject_secret_ref(workflow)
        ),
        "把二维码挪进无值分支（画假码）": dict(entry_src=fake_qr),
        # issue #7825：组件里自己拼 `?qr=`（绕开单一真值的派生点）⇒ 必须判红
        "二维码内容在组件里自己拼 qr 参数": dict(
            entry_src=inject(
                entry,
                "value={entryUrl}",
                "value={bminiH5Url + '?qr=' + ticket}",
                where=_rel(MOBILE_ENTRY),
            )
        ),
        "二维码内容改成硬编码（不取配置值）": dict(
            entry_src=entry.replace(
                "value={entryUrl} size={140} title={entryUrl}",
                'value="https://app.migaozn.com/b/" size={140} title="https://app.migaozn.com/b/"',
            )
        ),
        "手机端入口自己读 process.env（绕过单一读取点）": dict(
            entry_src=inject(
                entry,
                "const bminiH5Url = getBminiH5Url()",
                f"const bminiH5Url = process.env.{ENV_VAR} || ''",
                where=_rel(MOBILE_ENTRY),
            )
        ),
        "顶栏摘掉手机端入口": dict(
            header_src=inject(header, "<MobileEntryHeader />", "", where=_rel(HEADER))
        ),
        "设置页复活手机端入口块": dict(
            page_src=page + '\n<div data-testid="bmini-h5-entry"><MobileEntryInline /></div>\n'
        ),
    }
    undetected = []
    for name, kwargs in mutations.items():
        if len(_problems(**kwargs)) == 0:
            undetected.append(name)
    assert undetected == [], f"这些变异**没有被判红**（= 空断言）：{undetected}"


def test_the_scan_faces_are_not_empty():
    """判据的前提：扫描面真的扫到了文件（面空了会让上面几条静默通过）。"""
    files = _source_files()
    assert len(files) > 50, f"前端源码面只扫到 {len(files)} 个文件 —— 扫描面疑似失效（空跑成绿）"
    assert any(str(p).endswith("settings/page.tsx") for p in files), "扫描面里没有设置页 —— 面配错了"


def test_transient_file_disappearing_midscan_is_skipped(tmp_path):
    """扫描期间被删掉的**探针文件**不许把判据打成「异常红」（issue #7831）。

    真实成因：`test_growth_gate_verdict_loud.py` 往真树写 `zzz-verdict-loud-probe-*.ts` 再删，
    xdist 并行下本守卫会「列到它、读到时已消失」⇒ 2026-10-26 post-merge 实测 `1 failed`
    （`FileNotFoundError: frontend/admin-web/src/lib/zzz-verdict-loud-probe-1.ts`）。

    红证：把 `_safe_read` 的 `except` 去掉（改回直接 `read_text`）⇒ 本用例当场抛
    `FileNotFoundError` ⇒ 红。
    """
    vanished = tmp_path / "zzz-verdict-loud-probe-1.ts"
    assert not vanished.exists()

    assert _hardcoded_domain_sites([vanished]) == []
    assert _env_var_readers([vanished]) == []
