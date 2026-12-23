# case_ids: MC-012
"""`verify-all.sh` quick 档的 ai-agent 选择集必须覆盖**全部顶层测试文件**（issue #3680）。

## 缺陷（2026-09-14 实测，非推断）

quick 档的 ai-agent 选择曾是 glob 白名单：

    pytest tests/unit tests/test_tools_*.py tests/test_graph_*.py tests/test_intent_router.py -q --no-cov

而 full 档是 `pytest tests/ -q --no-cov -n 4`。实测差距：

| 指标 | 实测值 |
|---|---|
| quick 的 ai-agent 选择 | 1103 passed / 13.8s 墙钟 |
| CI 的 ai-agent job | 3723 passed / 20 skipped / 130 deselected / 113s |
| `tests/` 顶层 `*.py` 文件数 | 169 |
| 其中被 quick 三个 glob 匹配 | 42（**127 个即 ~75% 被静默跳过**）|

**静默**是关键：不报错、不提示、退出码 0 —— 「本地 quick 绿」因此完全不构成
「顶层测试文件也绿」的证据。

## 受害者（本缺陷制造的第一例红 CI）

PR #3674 本地 `./verify-all.sh quick` **绿**，CI 却红在

    tests/test_order_create_quantity_bounds.py::test_write_tool_money_and_size_numeric_params_declare_lower_bound

（#3622 落地的 L0 静态不变式：写工具的金额/数量/**尺寸**类数值参数必须声明下限）。
该文件是 `tests/` 顶层文件、不匹配任何 glob ⇒ 被 quick 跳过；`gate` 档只跑 QA 预检、
不跑单测 ⇒ 开发者在本地**没有任何一层**能看到它。这与 `migao-dev-flow` §2.1 声称的
「quick 即可覆盖常规回归」直接矛盾（文档承诺 ≠ 实际覆盖面）。

## 本守卫锁什么（L0，零 LLM；含一次真实 `--collect-only`）

1. quick 档的 ai-agent 选择**包含整个 `tests/` 目录**（**失败关闭**：新增顶层文件默认被覆盖；
   旧 glob 白名单是**失败开放**的 —— 本缺陷会无限复发）；
2. quick 与 full 的 ai-agent 选择集**一致**（否则「quick 绿」不再蕴含「ai-agent 绿」）；
3. 行为验证：把 quick 档的命令行**真跑一遍 `--collect-only`**，断言收集到的用例**真的来自
   每个顶层 `test_*.py`**（防「文本看着对、语义已漂移」——误加 `-m`/`-k`/`--ignore`/`--deselect`
   会把选择集悄悄收窄，而命令行文本里仍有 `tests/`）；
4. 旧 glob 白名单必红（`test_glob_whitelist_reintroduction_is_caught`，含本次受害用例）。

任何一条被改坏，本测试红 —— 就地拦住「本地绿 / CI 红」复发。
"""
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).parent.parent.parent
SCRIPT = REPO_ROOT / "verify-all.sh"
SERVICE_DIR = REPO_ROOT / "backend" / "ai-agent-service"
TESTS_DIR = SERVICE_DIR / "tests"

# 显式豁免：quick 不收集、且**允许**不收集的顶层测试文件（当前为空）。
# 加条目前必须写清理由 + issue；守卫会拒绝「陈旧豁免」（文件其实已被覆盖 = 该删条目）。
EXEMPT: frozenset = frozenset()

# 当前缺陷的受害用例（issue #3680 的实证）：顶层文件、不匹配旧 glob 白名单。
_VICTIM_FILE = "test_order_create_quantity_bounds.py"

_COLLECT_TIMEOUT = 300
_ENV_CACHE: dict = {}


def _code_of(script_text: str) -> str:
    """脚本的**有效代码行**（剥掉注释）——注释里会引用旧写法，裸 grep 会假绿。"""
    return "\n".join(ln.split("#", 1)[0] for ln in script_text.splitlines())


def _mode_block(code: str, mode: str) -> str:
    """抽取**顶层** `case "$MODE" in` 里 `mode)` 分支的代码（`;;` 结束）。

    ⚠️ 必须按 `case`/`esac` 配对找**顶层** case：脚本里的 `gate_check()` 函数体内含
    **嵌套** case（`case P in xiaobu|mibao)`），用 `;;` 裸切会把函数体当成分支内容。
    """
    lines = code.splitlines()
    marker = f"{mode})"
    start = next((i for i, ln in enumerate(lines) if 'case "$MODE" in' in ln), -1)
    # 用数值比较而非「非空存在」式断言：后者会命中 QA Growth Gate 的弱断言模式
    # （growth_gate.py `_WEAK_PATTERNS`，注释里复述该文本也会被计为 1 处），门禁会判本文件「凑数测试」。
    assert start >= 0, 'verify-all.sh 里找不到顶层 `case "$MODE" in`'
    bi, depth, i = None, 0, start + 1
    while i < len(lines):
        ln = lines[i]
        if re.match(r"\s*case\b", ln):
            depth += 1
        elif re.match(r"\s*esac\b", ln):
            if depth == 0:
                break
            depth -= 1
        if depth == 0:
            if ln.strip() == marker:
                bi = i + 1
            elif bi is not None and ln.strip() == ";;":
                return "\n".join(lines[bi:i])
        i += 1
    raise AssertionError(f"verify-all.sh 顶层 case 里找不到 `{mode})` 分支（或它没有被 `;;` 结束）")


# `report "名称" bash -c "命令行"`（或带运行环境声明的 `report_env <key> "名称" bash -c "…"`）：
# 命令行是最外层双引号内的内容（其中单引号是**字面量**，因为 bash 在双引号内不把单引号当引号 ——
# 故 shlex.split 会直接报 "No closing quotation"，不能用）。
# ⚠️ 三种派发形态都要认（#5707 的 FM-E10 收口后）：`report "名" …` ·
#    `report_env <env-key> "名" …` · `report_strict <env-key> "名" …` ·
#    `report_gated <env-key> <face-谓词> "名" …` —— **命令行的位置与内容不变**，
#    本守卫关心的仍是同一件事（选择集）。判据 = `test_local_gate_matrix.py` 的 C9 负责
#    「谁该走哪条路」，这里只负责**读得出命令行**。
_REPORT_RE = re.compile(
    r"^\s*report(?:_env\s+\S+|_strict\s+\S+|_gated\s+\S+\s+\S+)?\s+"
    r"(?:\"[^\"]*\"|\S+)\s+bash\s+-c\s+\"(?P<cmd>[^\"]*)\"\s*$"
)

# 脚本顶层的简单赋值 `NAME="值"` / `NAME=值`（quick/full 共用选择集就靠这个变量）
_ASSIGN_RE = re.compile(r"^\s*(?P<name>[A-Za-z_][A-Za-z0-9_]*)=(?P<val>\"[^\"]*\"|'[^']*'|\S+)\s*$")


def _expand_vars(cmd: str, code: str) -> str:
    """展开 cmd 里引用的顶层 shell 变量（`$NAME` / `${NAME}`）——不展开就无法判定选择集。"""
    vars_ = {
        m.group("name"): m.group("val").strip("\"'")
        for line in code.splitlines()
        if (m := _ASSIGN_RE.match(line))
    }
    return re.sub(
        r"\$\{?(?P<name>[A-Za-z_][A-Za-z0-9_]*)\}?",
        lambda m: vars_.get(m.group("name"), m.group(0)),
        cmd,
    )


def _ai_agent_cmd(script_text: str, mode: str) -> str:
    """verify-all.sh 文本里 `mode` 档的 ai-agent 检查项命令行（已展开顶层变量）。

    只展开 `report` 行引用的**本脚本顶层**变量（如 `AI_AGENT_TESTS`）；`$ROOT` 等运行期变量
    不在展开范围（选择集判定用不到）。
    """
    code = _code_of(script_text)
    cmds = [
        _expand_vars(m.group("cmd"), code)
        for line in _mode_block(code, mode).splitlines()
        if (m := _REPORT_RE.match(line)) and "ai-agent-service" in m.group("cmd")
    ]
    assert len(cmds) == 1, (
        f"verify-all.sh 的 {mode} 档应当有且只有 1 个 ai-agent 检查项，实得 {cmds}"
    )
    return cmds[0]


def _pytest_argv(cmd: str) -> list:
    """`cd '…/ai-agent-service' && .venv/bin/python -m pytest <选择集…>` → 选择集之后的 argv。

    命令行里的单引号是字面量（双引号内）⇒ 先剥掉再按空白切分。
    """
    argv = shlex.split(cmd.replace("'", ""))
    assert "pytest" in argv, f"ai-agent 检查项里找不到 pytest：{cmd!r}"
    return argv[argv.index("pytest") + 1:]


def _selected_paths(script_text: str = None, mode: str = "quick") -> list:
    """quick/full 选择集里的**可收集路径参数**（`-q`/`--no-cov`/`-n 4` 等开关已剥掉）。"""
    text = SCRIPT.read_text(encoding="utf-8") if script_text is None else script_text
    return _collectable(_pytest_argv(_ai_agent_cmd(text, mode)))


def _top_level_tests() -> list:
    return sorted(p.name for p in TESTS_DIR.glob("test_*.py"))


def _expand_glob(pat: str) -> list:
    """按 bash 语义展开一条路径参数（glob 或相对目录）。

    ⚠️ 用 `Path.glob` 而非 `glob.glob(root_dir=…)`：后者需要 Python ≥3.10，
    而本文件所在 job（`ci-workflow-tests`）的解释器版本不受我们控制 ——
    历史 `glob.glob(root_dir=)` 在 3.9 直接 TypeError（实测）。
    """
    if any(ch in pat for ch in "*?["):
        return [p.relative_to(SERVICE_DIR).as_posix()
                for p in sorted(SERVICE_DIR.glob(pat))]
    return [pat] if (SERVICE_DIR / pat).exists() else [pat]


def _collectable(argv: list) -> list:
    """从 quick 选择集里挑出**可收集的路径**（glob 按 bash 语义展开，其余丢弃）。

    `-q`/`--no-cov` 等开关丢弃；`-n 4` 这类**带值开关的裸值**（纯数字）也丢弃：
    本守卫只需要选择集的**路径语义**，其余一律自己控制。
    """
    out = []
    for a in argv:
        if a.startswith("-") or a.isdigit():
            continue
        out.extend(_expand_glob(a))
    return out


def _ai_agent_env() -> bool:
    """当前解释器是否具备跑 ai-agent 测试套件收集的环境。

    `tests/unit_ci_workflows` 的 CI job（pr-check.yml `ci-workflow-tests`）只装
    `pytest pyyaml`，**没有** ai-agent 依赖 ⇒ `pytest tests/` 收集会 ImportError。
    此时行为验证必须**显式跳过**（而不是红）：CI 仍由静态判据把关
    （选择集必须含整个 `tests/` 目录 + quick/full 一致），只是少一层行为兜底。
    """
    if "ok" not in _ENV_CACHE:
        probe = subprocess.run(
            [sys.executable, "-c", "import fastapi, pytest_asyncio, pytest_cov"],
            capture_output=True, text=True,
        )
        _ENV_CACHE["ok"] = probe.returncode == 0
        _ENV_CACHE["why"] = (probe.stderr or "").strip().splitlines()[-1:] or [""]
    return _ENV_CACHE["ok"]


def _collected_files() -> set:
    """把 quick 档的 ai-agent 选择集真跑一遍收集，返回「至少贡献 1 个用例」的文件。

    行为验证：只静态看命令行文本挡不住「文本对、语义已漂移」。
    `--collect-only -q` 对每个收集到用例的文件打印一行（`path: <count>` 或 `path::用例`），
    未贡献任何用例的文件**不会出现** —— 正是本守卫要的判据（静默跳过 = 不出现）。
    """
    if not _ai_agent_env():
        pytest.skip(
            "当前解释器缺 ai-agent 依赖（fastapi/pytest_asyncio/pytest_cov）——"
            f"无法真跑选择集收集，行为验证跳过；静态判据仍生效。{_ENV_CACHE['why']}"
        )
    paths = _collectable(_pytest_argv(_ai_agent_cmd(SCRIPT.read_text(encoding="utf-8"), "quick")))
    cmd = [sys.executable, "-m", "pytest", *paths, "--collect-only", "-q", "-p", "no:cacheprovider"]
    # issue #9506：**收集阶段不需要覆盖率**，但 pytest.ini 的 addopts 带 `--cov` ⇒ 每次收集都会
    # 写 `backend/ai-agent-service/.coverage`。xdist 下同一文件的多个 worker 并发收集到**同一个**
    # `.coverage` ⇒ `pytest-cov` 的 combine() 撞车 ⇒ INTERNALERROR / exit 3（假红）。
    # 修法：每个子进程用**自己的** COVERAGE_FILE（唯一临时路径）⇒ 并发互不覆盖。
    coverage_file = tempfile.NamedTemporaryFile(prefix="collect-cov-", suffix=".coverage", delete=False)
    coverage_file.close()
    env = {**os.environ, "COVERAGE_FILE": coverage_file.name}
    try:
        r = subprocess.run(cmd, cwd=SERVICE_DIR, capture_output=True, text=True, env=env,
                           timeout=_COLLECT_TIMEOUT)
    finally:
        Path(coverage_file.name).unlink(missing_ok=True)
    assert r.returncode == 0, (
        f"quick 档 ai-agent 选择性收集失败（exit {r.returncode}）：\n"
        f"$ {' '.join(cmd)}\n"
        + (
            "⚠️ exit 4 = pytest usage error（选项/路径无法识别）⇒ 选择集本身有问题：\n"
            "   ① 旧 glob 白名单被引号包住、bash 不展开 → pytest 收到字面 `*`（本守卫要拦的回归）；\n"
            "   ② 选择集里出现了未展开的 shell 变量（请同步本守卫的 `_expand_vars`）。\n"
            if r.returncode == 4
            else ""
        )
        + (r.stdout + r.stderr)[-3000:]
    )
    out = []
    for ln in r.stdout.splitlines():
        if m := _COUNT_LINE_RE.match(ln.strip()):
            out.append(m.group("path"))
        elif ln.startswith("tests") and "::" in ln:
            out.append(ln.split("::", 1)[0])
    assert len(out) > 100, (
        f"选择性收集到的文件数异常偏少（{len(out)}）—— 选择集可能已被收窄：\n"
        f"$ {' '.join(cmd)}\n{r.stdout[-2000:]}"
    )
    return set(out)


def _pytest_ignores() -> set:
    """`pytest.ini` 的 `addopts` 里 `--ignore=tests/xxx.py` 的顶层文件名。

    这些文件**从不**参与 `pytest tests/`（真实 LLM/真实环境/手动脚本），与"选择集漏掉"
    是两码事 —— 不能被当成缺口，但也**不许**把 EXEMPT 当垃圾桶（见陈旧豁免守卫）。
    """
    import configparser

    ini = SERVICE_DIR / "pytest.ini"
    if not ini.exists():
        return set()
    cp = configparser.ConfigParser()
    cp.read(ini, encoding="utf-8")
    addopts = cp.get("pytest", "addopts", fallback="")
    return {
        Path(m.group(1)).name
        for m in re.finditer(r"--ignore=(tests/[\w./-]+\.py)", addopts)
        if "/" not in m.group(1)[len("tests/"):]  # 只取 tests/ 顶层被 ignore 的文件
    }


# `--collect-only -q` 的两种输出形态（取决于是否有 `-n`/xdist）：`path: <count>` 或 `path::用例`
_COUNT_LINE_RE = re.compile(r"^(?P<path>\S+): \d+$")


_COLLECTED_CACHE = {}


@pytest.fixture(scope="module")
def collected() -> set:
    """quick 选择集实际收集到的文件（跑一次 `--collect-only`，模块内共享）。"""
    if "files" not in _COLLECTED_CACHE:
        _COLLECTED_CACHE["files"] = _collected_files()
    return _COLLECTED_CACHE["files"]


class TestCollectSubprocessIsConcurrencySafe:
    """issue #9506：收集子进程必须用**自己的** COVERAGE_FILE（xdist 并发下 combine 撞车 ⇒ 假红）。"""

    @staticmethod
    def _collect_body() -> str:
        """`_collected_files()` 的函数体（到下一个顶层 def 为止），判据只看代码不看注释/别处。"""
        src = Path(__file__).read_text(encoding="utf8")
        start = src.index("def _collected_files(")
        rest = src[start + 1:]
        end = rest.index("\ndef ")
        return src[start:start + 1 + end]

    def test_collect_passes_a_unique_coverage_file(self):
        """接线判据：收集子进程必须带 env[COVERAGE_FILE]，且是**每进程唯一**的临时文件。"""
        body = self._collect_body()
        assert "COVERAGE_FILE" in body, "收集子进程没有设 COVERAGE_FILE ⇒ 并发下会撞同一个 .coverage（#9506）"
        assert "tempfile.NamedTemporaryFile" in body, "COVERAGE_FILE 必须是**每进程唯一**的临时文件（#9506）"
        assert "env=env" in body, "必须把 env 传给 subprocess.run（否则设了也没用）"

    def test_guard_is_red_under_injection(self):
        """红证：把 env 传参摘掉（改回只传 cwd）⇒ 上一条必须红。"""
        body = self._collect_body()
        # 不用裸 `.replace()`（守卫：锚点漂移时会静默返回原串 ⇒ 把「注入没生效」报成「判据没牙」）
        head, sep, tail = body.partition("text=True, env=env,")
        assert sep, "注入没生效（正控锚在源码里找不到）⇒ 判据会假绿"
        mutated = head + "text=True," + tail
        assert "env=env" not in mutated, "注入后仍带 env=env ⇒ 判据无法区分"


class TestVerifyAllQuickScope:
    """quick 档 ai-agent 选择集 = 整个 `tests/` 目录（issue #3680）。"""

    def test_quick_targets_whole_tests_dir(self):
        """选择集必须含**整个 `tests/` 目录**（`tests` 或 `tests/` 这一条路径参数本身）。

        目录选择是**失败关闭**的（新增顶层文件默认被覆盖）；glob 白名单是**失败开放**的
        （本缺陷的根因）。判据必须是**整条路径参数相等**，不能用子串包含
        （否则 `tests/unit` 会被误判为「覆盖了 tests/」）。
        """
        paths = _selected_paths()
        assert any(p.rstrip("/") == "tests" for p in paths), (
            f"quick 档 ai-agent 选择集 {paths} 不含整个 `tests/` 目录 —— 退回 glob 白名单了？"
            "新增的顶层测试文件会被静默跳过（issue #3680：本地绿 / CI 红）"
        )

    def test_quick_and_full_share_the_same_ai_agent_selection(self):
        """quick 与 full 对 ai-agent 必须**判据一致**（full 的额外开销只在 admin-api 全量 Maven）。

        两档选择集不同 = 「quick 绿」不再蕴含「ai-agent 绿」，本缺陷会以新形态复发。
        """
        text = SCRIPT.read_text(encoding="utf-8")
        quick, full = _ai_agent_cmd(text, "quick"), _ai_agent_cmd(text, "full")
        assert _pytest_argv(quick) == _pytest_argv(full), (
            "quick 与 full 的 ai-agent 选择集不一致 —— quick 会漏掉 full 能跑到的文件：\n"
            f"  quick: {quick}\n  full : {full}"
        )

    def test_quick_collects_every_collectible_top_level_test_file(self, collected):
        """行为验证：quick 的命令**真跑**一遍，每个顶层 `test_*.py` 都必须被收集到。

        唯一的例外是 `pytest.ini` 里显式 `--ignore` 的文件（真实 LLM/真实环境/手动脚本，
        它们**从不**参与 `pytest tests/` —— 与"选择集漏掉"是两码事）。
        """
        ignored = _pytest_ignores()
        top = [f for f in _top_level_tests() if f not in EXEMPT and f not in ignored]
        assert len(top) > 100, f"顶层测试文件数异常偏少（{len(top)}）—— 路径解析出错？"
        missing = [f for f in top if f"tests/{f}" not in collected]
        assert not missing, (
            f"quick 档 ai-agent 静默跳过 {len(missing)}/{len(top)} 个顶层测试文件：\n  "
            + "\n  ".join(missing[:20])
            + "\n\n这正是 issue #3680（本地 quick 绿 / CI 红）的根因：顶层测试文件必须被 quick 覆盖。"
        )

    def test_top_level_files_accounted_for(self, collected):
        """每个顶层 `test_*.py` 都必须有归属：被收集 / EXEMPT / `pytest.ini --ignore`。

        防止"解析漏了"被伪装成缺口，也防止新豁免被静默塞进 EXEMPT（豁免必须显式 + 有理由）。
        """
        accounted = collected | {f"tests/{f}" for f in EXEMPT} | {
            f"tests/{f}" for f in _pytest_ignores()
        }
        unaccounted = [f for f in _top_level_tests() if f"tests/{f}" not in accounted]
        assert not unaccounted, (
            f"以下顶层测试文件既未被 quick 收集、也不在 EXEMPT/pytest.ini --ignore 里：{unaccounted}"
        )

    def test_exempt_list_has_no_stale_entries(self, collected):
        """陈旧豁免必须红：被豁免的文件其实已被覆盖 = 该删条目（防豁免清单变垃圾场）。"""
        stale = [f for f in EXEMPT if f"tests/{f}" in collected]
        assert not stale, f"EXEMPT 里的 {stale} 其实已被 quick 覆盖 —— 请删除这些陈旧豁免条目"

    def test_glob_whitelist_reintroduction_is_caught(self):
        """变异测试（失败关闭）：把 quick 改回旧 glob 白名单 → 判据必须识别出缺口。

        只断言"旧写法不含 tests/"太弱（换个 glob 集合就绕过）⇒ 这里**真展开 glob**，
        断言本次受害用例 `test_order_create_quantity_bounds.py` 落在缺口里。
        """
        old_selection = (
            "tests/unit tests/test_tools_*.py tests/test_graph_*.py "
            "tests/test_intent_router.py -q --no-cov"
        )
        covered = set()
        for pat in old_selection.split():
            if pat.startswith("-"):
                continue
            hits = [p for p in TESTS_DIR.glob(pat) if p.is_file()]
            if hits:  # `tests/test_tools_*.py` 这类 glob：逐个文件被覆盖
                covered.update(p.name for p in hits)
            else:  # `tests/unit` 是目录：整目录被覆盖
                covered.update(p.name for p in (TESTS_DIR / pat).glob("test_*.py"))
        assert not any(p in ("tests", "tests/") for p in old_selection.split()), "变异输入构造错误"
        gap = [f for f in _top_level_tests() if f not in covered and f not in _pytest_ignores()]
        assert _VICTIM_FILE in gap, (
            f"旧 glob 白名单竟覆盖了受害用例 {_VICTIM_FILE}？变异输入与实测不符（缺口 {len(gap)} 个）"
        )
        assert len(gap) > 50, (
            f"旧 glob 白名单的缺口只有 {len(gap)} 个顶层文件（预期 >50）—— 变异输入与实测不符"
        )
