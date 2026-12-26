# case_ids: MC-016, MC-237
r"""`/w/` **已退役**：页面全部迁进 bmini 的 `/b/report/`（issue #10043，2026-12-17 用户裁定）。

## 口径（用户逐字）

「/w/ 这个可以不存在历史包袱，我们还没有客户在用」+「/b/report/ 这个也不要临时，现在就要搬进 bmini」
+「仅仅更改路径，都统一合并到 bmini 方便维护」。

⇒ 页面本体**一字未改**（仍是零构建纯 ESM 多页），只换落地面：`/w/` → `/b/report/`，
并随 bmini 的 h5 发布腿一起发（`frontend/bmini-app/scripts/copy-report-h5.mjs` → `dist/report/`）。

## 四条不变式（每条都有注入式红证）

| # | 不变式 | 红了说明什么 |
|---|---|---|
| 1 | nginx 的 `/w/` **只跳转、不供页**；`/b/report/` 直出（`.mjs` MIME + 本命名空间 fallback） | 有人把静态供应块加回 `/w/`，或 `/b/report/` 被删 ⇒ 页面白屏/串端 |
| 2 | `report-h5` 的 **module 闭包完整**（两个入口沿 import 递归，全部落在本目录内） | 有人把共享模块挪出发布集 ⇒ 线上 `200 text/html` ⇒ 整页白屏（#6306 的形态） |
| 3 | 生产代码**不再把用户送去 `/w/`**（含 302 / navigateTo / href） | 旧的第二套入口又长回来了 |
| 4 | 发布链**只有 bmini 一条**：copy 步在 `postbuild:h5`、worker 发布腿已删、302 目标仍是 `/b/report/` | 有人恢复第二条写静态根的腿（两份真相源） |

## 这一层判不了什么（照实登记）

- ❌ 判不了**线上**：本机没有 nginx / docker；`try_files` 语义是本文件**模拟**的。线上那一跳由
  `deploy/scripts/bmini-h5-verify-served.sh` 的 ③b / ④ 承担（body 哈希 + `/w/` 只 301）。
- ❌ 判不了页面的**视觉 / 交互**：那是 `frontend/bmini-app/report-h5/tests/*.test.mjs`（447 条）与
  `migao-acceptance` 的 U 档。
- ❌ 判不了**真实浏览器**的 module 加载：本文件只做静态闭包（线上 MIME 由 verify 脚本 ⑥ 与
  `test_served_leg_mime_guard.py` 承担）。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
NGINX = "deploy/swas/nginx.conf"
REPORT_REL = "frontend/bmini-app/report-h5"
REPORT_DIR = REPO / REPORT_REL
OLD_DIR = REPO / "frontend/worker-h5"
PKG_REL = "frontend/bmini-app/package.json"
COPY_REL = "frontend/bmini-app/scripts/copy-report-h5.mjs"
PUBLISH_WF_REL = ".github/workflows/bmini-h5-publish.yml"
SHORT_LINK_REL = (
    "backend/admin-api/src/main/java/com/migao/admin/service/WorkerShortLinkService.java"
)
PAGES = ("index.html", "machine.html", "piecework.html", "shipment.html", "rework.html")


def _read(rel: str) -> str:
    path = REPO / rel
    if not path.is_file():
        raise AssertionError(f"受管文件不存在：{rel} ⇒ 判红（路径漂移不得静默跳过）")
    return path.read_text(encoding="utf-8")


# ══════════════════════════════════════════════════════════════════════════════
# 一、nginx：`/w/` 只跳转、`/b/report/` 直出
# ══════════════════════════════════════════════════════════════════════════════


def _strip_comment(line: str) -> str:
    """剥 `#` 行注释（nginx / shell 同一份口径）。"""
    out, quote = [], ""
    for ch in line:
        if quote:
            out.append(ch)
            if ch == quote:
                quote = ""
            continue
        if ch in {"'", '"'}:
            quote = ch
            out.append(ch)
            continue
        if ch == "#":
            break
        out.append(ch)
    return "".join(out)


def _blocks(conf: str) -> dict[str, str]:
    """`location <名字> { … }` ⇒ 块体（已剥注释；同名取第一处）。"""
    lines = conf.splitlines()
    blocks: dict[str, str] = {}
    index = 0
    while index < len(lines):
        stripped = _strip_comment(lines[index]).strip()
        if stripped.startswith("location ") and stripped.endswith("{"):
            name = stripped[len("location "):-1].strip()
            start = index
            depth = 0
            while index < len(lines):
                current = _strip_comment(lines[index])
                depth += current.count("{") - current.count("}")
                index += 1
                if depth <= 0:
                    break
            body = "\n".join(_strip_comment(line) for line in lines[start + 1:index - 1])
            blocks.setdefault(name, body)
            continue
        index += 1
    return blocks


def w_serving_problems(conf: str) -> list[str]:
    """不变式 1：`/w/` 只 301、`/b/report/` 直出、`/b/` 的 fallback 未被劫持。"""
    problems: list[str] = []
    blocks = _blocks(conf)

    w = blocks.get("/w/")
    if w is None:
        problems.append("nginx 缺 `location /w/` —— 旧终端壳/书签没有出口（应 301 到 /b/report/）")
    else:
        if "try_files" in w:
            problems.append("`location /w/` 里还有 `try_files` ⇒ `/w/` 仍在供应页面（应只跳转）")
        if "default_type" in w:
            problems.append("`location /w/` 里还有 `default_type` ⇒ 仍在按页面面供应（应只跳转）")
        if "/b/report/" not in w:
            problems.append("`location /w/` 的跳转目标不是 `/b/report/`")
        if not re.search(r"(return\s+30[12]|permanent)", w):
            problems.append("`location /w/` 既没有 `return 30x` 也没有 `permanent` ⇒ 旧入口会 404")

    report = blocks.get("/b/report/")
    if report is None:
        problems.append("nginx 缺 `location /b/report/` —— 工人端页面没有落地面")
    else:
        if "try_files $uri $uri/ /b/report/index.html" not in report:
            problems.append(
                "`location /b/report/` 的 fallback 必须是本命名空间的 `/b/report/index.html`"
                "（落到 `/b/index.html` = B 端 SPA ⇒ 串端）"
            )
        if "default_type application/javascript" not in report:
            problems.append(
                "`location /b/report/` 丢了 `default_type application/javascript` ⇒ `.mjs` MIME 变坏"
                "（module script 被拒 ⇒ 整页白屏，issue #6293）"
            )
        if "$migao_csp_worker" not in report:
            problems.append("`location /b/report/` 少了工人端 CSP（内容就是工人端页面）")

    bmini = blocks.get("/b/")
    if bmini is None or "try_files $uri $uri/ /b/index.html" not in bmini:
        problems.append("`location /b/` 的 SPA fallback 被改动了（B 端深层链接会整片打不开）")
    return problems


# ══════════════════════════════════════════════════════════════════════════════
# 二、module 闭包：两个入口沿 import 递归，全部落在 report-h5 内或显式共享目录 shared/ 内
# ══════════════════════════════════════════════════════════════════════════════

_IMPORT_RE = re.compile(
    r"""(?:import\s+(?:[^'"]*?\s+from\s+)?|import\s*\(\s*)['"]([^'"]+)['"]"""
)


def _html_entry(text: str) -> list[str]:
    return re.findall(r"""<script[^>]*\bsrc=['"]([^'"]+)['"]""", text)


def closure_problems(root: Path, shared_root: Path | None = None) -> list[str]:
    """从每个 `*.html` 的入口脚本出发，递归所有相对 import；缺文件 / 越界 ⇒ 具名问题。

    issue #10298：公共业务层落在 `frontend/bmini-app/shared/`，页面源码用
    `../../shared/worker/...` 引用（发布时由 copy-report-h5 拷进 `dist/report/shared/`）。
    这里显式允许**同级的 `shared/` 目录**，其余越界仍判红（不放宽到任意目录）。
    """
    problems: list[str] = []
    root = root.resolve()
    if shared_root is None:
        candidate = root.parent / "shared"
        shared_root = candidate if candidate.is_dir() else None
    else:
        shared_root = shared_root.resolve()
    allowed = [root] + ([shared_root] if shared_root is not None else [])

    def _within(path: Path) -> bool:
        return any(path == base or base in path.parents for base in allowed)

    entries: list[Path] = []
    for page in sorted(root.glob("*.html")):
        for src in _html_entry(page.read_text(encoding="utf-8")):
            if src.startswith(("http://", "https://", "//")):
                continue
            entries.append((page.parent / src).resolve())
    if not entries:
        return ["发布集里没有任何 `<script src>` 入口 ⇒ 闭包判据扫了 0 个文件（不是通过）"]

    seen: set[Path] = set()
    stack = list(entries)
    while stack:
        path = stack.pop()
        if path in seen:
            continue
        seen.add(path)
        if not _within(path):
            problems.append(f"module 闭包越出 {REPORT_REL}/ 且不在共享目录 shared/ 内：{path}")
            continue
        if not path.is_file():
            problems.append(f"module 闭包缺文件：{path.relative_to(REPO) if path.is_relative_to(REPO) else path}")
            continue
        if path.suffix == ".mjs":
            for spec in _IMPORT_RE.findall(path.read_text(encoding="utf-8")):
                if not spec.startswith((".", "/")):
                    continue
                stack.append((path.parent / spec).resolve())
    if not seen:
        problems.append("module 闭包空集 ⇒ 判红（「扫了 0 个文件」不是通过）")
    return problems


# ══════════════════════════════════════════════════════════════════════════════
# 三、生产代码不再把用户送去 `/w/`
# ══════════════════════════════════════════════════════════════════════════════

NAV_LINE_RE = re.compile(
    r"(navigateTo|redirectTo|reLaunch|switchTab|location\.href|location\.assign|"
    r"location\.replace|sendRedirect|href\s*=|router\.push)\s*[(:{].*?['\"]/w(?:/|['\"])"
)


def _code_lines(text: str) -> str:
    """抹掉 `//` 与 `#` 之后的部分（行号保持）——注释里的 `/w/` 不是入口。"""
    out = []
    for line in text.splitlines():
        cut = line.find("//")
        if cut >= 0:
            line = line[:cut]
        elif line.lstrip().startswith("#"):
            line = ""
        out.append(line)
    return "\n".join(out)


def nav_findings(sources: dict[str, str]) -> list[str]:
    findings: list[str] = []
    for rel in sorted(sources):
        if "/tests/" in f"/{rel}" or rel.endswith((".test.ts", ".test.tsx", ".test.mjs")):
            continue
        for lineno, line in enumerate(_code_lines(sources[rel]).splitlines(), 1):
            if NAV_LINE_RE.search(line):
                findings.append(f"{rel}:{lineno}: 跳转目标是 /w/ —— 页面已在 /b/report/，不许第二套入口")
    return findings


# ══════════════════════════════════════════════════════════════════════════════
# 四、发布链只有 bmini 一条
# ══════════════════════════════════════════════════════════════════════════════


def publish_problems(
    pkg_text: str,
    copy_text: str,
    publish_wf: str,
    short_link_text: str,
    old_exists: bool,
    pages_present: set[str],
) -> list[str]:
    problems: list[str] = []
    try:
        scripts = json.loads(pkg_text).get("scripts") or {}
    except json.JSONDecodeError as exc:
        return [f"{PKG_REL} 不是合法 JSON：{exc}"]
    post = str(scripts.get("postbuild:h5") or "")
    if "copy-report-h5.mjs" not in post:
        problems.append(f"`postbuild:h5` 没跑 copy-report-h5.mjs（现取 {post!r}）⇒ dist/report/ 不会生成")
    if "report-h5" not in copy_text or "'dist', 'report'" not in copy_text:
        problems.append(f"{COPY_REL} 不再把 report-h5 拷进 dist/report/")
    if "tests" not in copy_text:
        problems.append(f"{COPY_REL} 没排除 tests/ ⇒ 测试夹具会进线上静态面")
    if "shared" not in _code_lines(copy_text):
        problems.append(
            f"{COPY_REL} 不再拷贝共享业务层 shared/ ⇒ 线上 `../../shared/` 相对 import 404（issue #10298 白屏形态）"
        )
    missing = sorted(set(PAGES) - pages_present)
    if missing:
        problems.append(f"{REPORT_REL} 缺页：{missing}（发布腿会少发一整张动线）")
    if old_exists:
        problems.append("frontend/worker-h5 仍存在 ⇒ 旧页面没迁干净（应只在 bmini-app/report-h5）")
    if "Publish worker-h5" in publish_wf:
        problems.append("bmini 发布腿的 workflow_run / 名称里仍挂着已删除的 worker-h5 腿")
    if "frontend/bmini-app/**" not in publish_wf:
        problems.append("bmini 发布腿的触发面不含 `frontend/bmini-app/**` ⇒ 改了 report-h5 不会发布")
    code = _code_lines(short_link_text)
    if 'REPORT_PAGE_PATH = "/b/report/"' not in code:
        problems.append("`WorkerShortLinkService.REPORT_PAGE_PATH` 不再是 `/b/report/`（纸码落点变了）")
    if '"?t="' not in code:
        problems.append('`reportPageLocation` 的查询串口径变了（已印出的码靠 `?t=` 换票）')
    return problems


# ══════════════════════════════════════════════════════════════════════════════
# 五、真判据
# ══════════════════════════════════════════════════════════════════════════════


def test_w_is_retired_and_b_report_is_served() -> None:
    """不变式 1：`/w/` 只跳转、`/b/report/` 直出、`/b/` 的 fallback 未动。"""
    problems = w_serving_problems(_read(NGINX))
    assert problems == [], "nginx 落地面不符合退役口径：\n" + "\n".join(f"  {p}" for p in problems)


def test_report_h5_module_closure_is_complete() -> None:
    """不变式 2：两个入口的 import 闭包全部落在 report-h5 内或显式共享目录 shared/ 内、且文件都在。"""
    assert REPORT_DIR.is_dir(), f"{REPORT_REL} 不存在 ⇒ 页面没迁进来"
    problems = closure_problems(REPORT_DIR)
    assert problems == [], "module 闭包不完整（线上会白屏）：\n" + "\n".join(f"  {p}" for p in problems)


def test_production_code_never_navigates_to_w() -> None:
    """不变式 3：生产代码（bmini src / admin-api / deploy）没有 `/w/` 跳转。"""
    sources: dict[str, str] = {}
    for root, suffixes in (
        ("frontend/bmini-app/src", {".ts", ".tsx"}),
        ("backend/admin-api/src/main/java", {".java"}),
        ("deploy", {".conf", ".sh"}),
    ):
        for path in (REPO / root).rglob("*"):
            if path.is_file() and path.suffix in suffixes:
                rel = path.relative_to(REPO).as_posix()
                sources[rel] = path.read_text(encoding="utf-8", errors="replace")
    assert len(sources) > 100, f"扫描面塌成 {len(sources)} 个文件 ⇒ 零命中是假绿"
    findings = nav_findings(sources)
    assert findings == [], "出现了指向 `/w/` 的跳转：\n" + "\n".join(f"  {f}" for f in findings)


def test_publish_chain_is_bmini_only() -> None:
    """不变式 4：copy 步在 bmini 的 postbuild、worker 发布腿已删、302 目标未变。"""
    pages = {p.name for p in REPORT_DIR.glob("*.html")} if REPORT_DIR.is_dir() else set()
    problems = publish_problems(
        _read(PKG_REL),
        _read(COPY_REL),
        _read(PUBLISH_WF_REL),
        _read(SHORT_LINK_REL),
        OLD_DIR.exists(),
        pages,
    )
    assert problems == [], "发布链不符合「只有 bmini 一条」：\n" + "\n".join(f"  {p}" for p in problems)


# ══════════════════════════════════════════════════════════════════════════════
# 六、红证（每条判据都能单独变红）
# ══════════════════════════════════════════════════════════════════════════════


def test_red_proof_w_serving_comes_back() -> None:
    conf = _read(NGINX)
    broken = conf.replace(
        "    location /w/ {\n        rewrite ^/w/(.*)$ /b/report/$1 permanent;\n    }",
        "    location /w/ {\n        try_files $uri $uri/ /w/index.html;\n    }",
        1,
    )
    assert broken != conf, "红证锚点漂了：`location /w/` 的 redirect 形态变了"
    assert w_serving_problems(broken), "把 `/w/` 改回供应页面却没判红 ⇒ 判据没有牙"


def test_red_proof_report_mime_removed() -> None:
    conf = _read(NGINX)
    broken = conf.replace("        default_type application/javascript;\n", "", 1)
    assert broken != conf, "红证锚点漂了：`/b/report/` 的 default_type 行没了"
    assert w_serving_problems(broken), "删掉 `.mjs` 的 MIME 兜底却没判红 ⇒ 白屏会漏过去"


def test_red_proof_missing_import_is_caught(tmp_path: Path) -> None:
    root = tmp_path / "report-h5"
    (root / "src").mkdir(parents=True)
    (root / "index.html").write_text('<script type="module" src="./src/app.mjs"></script>', "utf-8")
    (root / "src" / "app.mjs").write_text("import './missing.mjs'\n", "utf-8")
    problems = closure_problems(root)
    assert any("missing.mjs" in p for p in problems), f"缺文件的 import 没被判红：{problems}"


def test_red_proof_navigation_is_caught() -> None:
    broken = {"frontend/bmini-app/src/pages/worker/home/index.tsx": "Taro.navigateTo({ url: '/w/' })\n"}
    assert nav_findings(broken), "注入 `/w/` 跳转却零命中 ⇒ 判据没有牙"
    # 负控：注释里的 `/w/` 不是入口
    negative = {"frontend/bmini-app/src/utils/x.ts": "// 历史说明：/w/ 已退役\nconst a = 1\n"}
    assert nav_findings(negative) == [], "注释里的 `/w/` 被判成入口 ⇒ 会逼出纸面修复"


def test_red_proof_second_publish_leg_is_caught() -> None:
    pkg = _read(PKG_REL)
    broken = pkg.replace("&& node scripts/copy-report-h5.mjs", "", 1)
    assert broken != pkg, "红证锚点漂了：postbuild:h5 里的 copy 步没了"
    problems = publish_problems(
        broken,
        _read(COPY_REL),
        _read(PUBLISH_WF_REL),
        _read(SHORT_LINK_REL),
        False,
        set(PAGES),
    )
    assert any("copy-report-h5" in p for p in problems), f"删掉 copy 步却没判红：{problems}"
