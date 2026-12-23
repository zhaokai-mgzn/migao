# case_ids: MC-012
"""**测试域泄漏守卫**：运行期代码里出现 `migaozn.com` 必须逐条登记（issue #9894）。

## 为什么要这条

#9884 是一次**实例**（生产水洗唛印成测试域），病根是一**类**形态：

> 缺省值 / 兜底值 = **测试域**，生产靠环境变量或人工步骤覆盖 —— 一旦那一环没覆盖
> （新环境、重装机器、回滚旧镜像、新写的脚本），生产就静默指向测试环境，
> **而且不会有任何判据变红**（变红的只有工人手机：扫码 404 ⇒ 微信弹「下载：(null)」）。

`tests/` 里的测试域是**对的**（那是测试），`docs/` 里的也是**对的**（那是举例）。真正要盯的是
**运行期代码**（后端 `src/main`、前端 `src`/`config`、部署脚本、workflow、运维脚本）里那些
**非注释行**的 `migaozn.com`：每一处都必须能说清「它为什么出现在这里、生产为什么不会用到它」。

## 判定（四条，都会红）

1. **未登记即红**：运行期代码里有非注释命中、台账里没有对应条目 ⇒ 列出「文件:行号 + 原文」；
2. **陈旧即红**：台账登记了、但今天已经没有命中 ⇒ 也红（台账不许腐烂 —— 与 `§23` 的「只许缩短」同族）；
3. **`open` 必须带 issue**：分类为 `open`（= 已知缺口、尚未修）的条目必须有 `issue: "#NNNN"`，
   且 `open` 条数 ≤ 冻结上限（**只许减少**，不允许靠「再登记一条 open」把新缺口洗白）；
4. **登记文件不许长新命中**：已登记文件的命中**行数**不许超过台账的 `lines`（按文件粒度的「只许缩短」）；
5. **分类必须来自白名单**（见 `CATEGORIES`），不许自造一个听起来没问题的类别。

## 分类口径（写台账时按这个填）

| 类别 | 什么情况 | 生产会不会用到 |
|---|---|---|
| `rendered` | 渲染源 / 渲染逻辑：`nginx.conf.canonical` 与 `deploy.sh` 的域名渲染 | 用到，但**每次部署按站点域名重渲染** + fail-closed 断言（#8966 / #9884） |
| `derived` | 派生链上的缺省本身（`migo.public-domain`、compose 传参） | 用到，缺省 = 测试域，但**派生自站点域名** |
| `enforced` | 缺省是测试域、但**部署/构建期有判据保证生产覆盖** | 用到，且覆盖失败会**中止部署** |
| `test-env` | **只服务测试环境**的脚本 / workflow 腿（评测、post-merge、nightly） | 不用到 |
| `tooling` | 研发/运维工具的命令行缺省（`scripts/*`、`deploy/scripts/*probe*`） | 不用到（人跑的工具） |
| `governance` | 非运行期数据（作者白名单里的 bot 邮箱等） | 不用到 |
| `open` | 已确认的缺口，**尚未修**，带 issue | **可能用到** —— 这类只许减少 |
"""
from __future__ import annotations

import fnmatch
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LEDGER = ROOT / "tests" / "unit_ci_workflows" / "test_domain_ledger.json"

NEEDLE = "migaozn.com"
#: 正则/转义写法（`migaozn\.com`）：issue #9892 现场旧扫描器只找裸字面量 ⇒ 转义点逃过守卫。
NEEDLE_ESCAPED = "migaozn\\.com"

TEXT_SUFFIXES = (
    ".java", ".yml", ".yaml", ".ts", ".tsx", ".mjs", ".js", ".cjs", ".py",
    ".sh", ".json", ".conf", ".txt", ".env", ".example",
    # 迁移/模板/样式表这类也承载「会被写进生产」的字面量（如列注释、默认配置、页面模板）
    ".sql", ".html", ".properties", ".xml", ".ftl", ".vm",
)

#: 运行期代码之外的面：测试、文档、验收存档、行为用例单一源、依赖与构建产物
EXCLUDED_PREFIXES = (
    "tests/", "docs/", "acceptance/", ".github/cases/", "node_modules/", ".next/", ".next-dev/",
)
EXCLUDED_SEGMENTS = ("/tests/", "/test/", "/__tests__/", "/src/test/", "/node_modules/", "/dist/")
EXCLUDED_SUFFIXES = (
    ".test.ts", ".test.tsx", ".test.mjs", ".test.js", ".spec.ts", ".spec.tsx", ".spec.mjs", ".spec.js",
    "Test.java", ".golden.json",
)
EXCLUDED_FILES = {"CHANGELOG.md", "test_domain_ledger.json"}

CATEGORIES = {"rendered", "derived", "enforced", "test-env", "tooling", "governance", "open"}

#: `open` 条数的冻结上限（**只许减少**；新增缺口请直接修，不要把上限调大）
FROZEN_OPEN = 1


def _tracked_files() -> list[str]:
    """仓库里的文件清单：优先 `git ls-files`（快、且自动排除忽略项）。

    ⚠️ 必须有**无 git 的回落**：本仓有判据会把 HEAD 导出成**干净树**再起嵌套 pytest
    （`test_generated_artifacts_clean_checkout.py`），那种树里没有 `.git` ⇒ `git ls-files` 直接失败。
    """
    try:
        out = subprocess.run(["git", "-C", str(ROOT), "ls-files"], capture_output=True, text=True, check=True)
        return [line for line in out.stdout.splitlines() if line]
    except (subprocess.CalledProcessError, FileNotFoundError):
        files: list[str] = []
        for path in ROOT.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(ROOT).as_posix()
            if rel.startswith(("node_modules/", ".next/", ".next-dev/", ".git/")):
                continue
            files.append(rel)
        return files


def _is_text_file(path: str) -> bool:
    return path.endswith(TEXT_SUFFIXES) or path.endswith("Dockerfile")


def _is_excluded(path: str) -> bool:
    if path.startswith(EXCLUDED_PREFIXES):
        return True
    if any(segment in f"/{path}" for segment in EXCLUDED_SEGMENTS):
        return True
    if path.endswith(EXCLUDED_SUFFIXES) or Path(path).name in EXCLUDED_FILES:
        return True
    return not _is_text_file(path)


def _is_comment(line: str) -> bool:
    """这一行的命中在注释里吗（注释里的域名是举例，不算泄漏面）。"""
    stripped = line.lstrip()
    if not stripped:
        return False
    if stripped.startswith(("#", "//", "*", "/*", "<!--", "--")):
        return True
    hit = line.find(NEEDLE)
    for marker in ("#", "//"):
        index = line.find(marker)
        if index != -1 and hit != -1 and index < hit:
            # `http://` 里的 `//` 不是注释
            if marker == "//" and line[max(0, index - 6):index].endswith(":"):
                continue
            return True
    return False


def _runtime_hits() -> dict[str, list[int]]:
    """运行期代码里的**非注释**命中：{path: [行号,...]}。"""
    hits: dict[str, list[int]] = {}
    for path in _tracked_files():
        if _is_excluded(path):
            continue
        try:
            text = (ROOT / path).read_text(encoding="utf-8")
        except (UnicodeDecodeError, FileNotFoundError):
            continue
        java_main = path.endswith(".java") and "/src/main/java/" in f"/{path}"
        if NEEDLE not in text and not (java_main and NEEDLE_ESCAPED in text):
            continue
        lines = [
            i for i, line in enumerate(text.splitlines(), 1)
            if (NEEDLE in line or (java_main and NEEDLE_ESCAPED in line)) and not _is_comment(line)
        ]
        if lines:
            hits[path] = lines
    return hits


def _ledger() -> dict:
    return json.loads(LEDGER.read_text(encoding="utf-8"))


def _matched_paths(entry: dict, hits: dict[str, list[int]]) -> list[str]:
    pattern = entry["path"]
    return [path for path in hits if path == pattern or fnmatch.fnmatch(path, pattern)]


def test_every_runtime_hit_is_registered() -> None:
    hits = _runtime_hits()
    entries = _ledger()["entries"]
    unregistered: list[str] = []
    for path, lines in sorted(hits.items()):
        if any(path in _matched_paths(entry, hits) for entry in entries):
            continue
        unregistered.append(f"{path}:{lines[0]}" + (f"（另有 {len(lines) - 1} 行）" if len(lines) > 1 else ""))
    assert unregistered == [], (
        "运行期代码里发现**未登记**的测试域命中（issue #9894 的类级守卫）。\n"
        "  要么改成由站点域名派生（生产不该靠人记得配），要么在 tests/unit_ci_workflows/test_domain_ledger.json "
        "里登记分类 + 理由：\n    - " + "\n    - ".join(unregistered)
    )


def test_registered_files_do_not_grow_new_hits() -> None:
    """登记是按**文件粒度**的：已登记的文件里**新增**一处测试域也必须判红（行数上限只许缩短）。"""
    hits = _runtime_hits()
    grown: list[str] = []
    for entry in _ledger()["entries"]:
        for path in _matched_paths(entry, hits):
            limit = int(entry.get("lines", 0))
            if len(hits[path]) > limit:
                grown.append(f"{path}: 登记上限 {limit} 行，实测 {len(hits[path])} 行（行号 {hits[path]}）")
    assert grown == [], (
        "已登记文件里出现了**新的**测试域命中（类级守卫的牙齿）：\n    - " + "\n    - ".join(grown) +
        "\n  新增的每一处同样要改成由站点域名派生；确属测试环境专属的，才在台账里上调该文件的 `lines`（并在 PR 里说明理由）。"
    )


def test_ledger_has_no_stale_entries() -> None:
    hits = _runtime_hits()
    stale = [entry["path"] for entry in _ledger()["entries"] if not _matched_paths(entry, hits)]
    assert stale == [], (
        "台账里有**已经没有命中**的条目（台账只许缩短，不许腐烂）：" + "、".join(stale) +
        "\n  删除这些条目即可（它们对应的测试域已被改成派生值）。"
    )


def test_open_entries_carry_issue_and_only_shrink() -> None:
    entries = _ledger()["entries"]
    open_entries = [entry for entry in entries if entry.get("category") == "open"]
    missing = [entry["path"] for entry in open_entries if not re.fullmatch(r"#\d+", str(entry.get("issue", "")))]
    assert missing == [], f"`open` 条目必须写 issue（形如 #9894）：{missing}"
    assert len(open_entries) <= FROZEN_OPEN, (
        f"`open` 条目 {len(open_entries)} 条 > 冻结上限 {FROZEN_OPEN}（只许减少）："
        "新增缺口请直接修掉，不要靠「再登记一条 open」把新缺口洗白"
    )


def test_categories_are_from_the_whitelist() -> None:
    bad = [(entry["path"], entry.get("category")) for entry in _ledger()["entries"]
           if entry.get("category") not in CATEGORIES]
    assert bad == [], f"台账里的分类不在白名单 {sorted(CATEGORIES)} 内：{bad}"
    no_why = [entry["path"] for entry in _ledger()["entries"] if not str(entry.get("why", "")).strip()]
    assert no_why == [], f"台账每条都要写 why（这一处为什么不算泄漏面），这些没写：{no_why}"
