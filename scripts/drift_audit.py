#!/usr/bin/env python3
"""
统一漂移审计入口（单一真相源契约 · 实装包）。

**为什么存在**：2026-09 复盘里一整类返工的根因只有两条 ——
  ① **读的是陈旧快照**（版本可引/时效可验缺失）；
  ② **按可变键定位被测对象**（身份不可变缺失）。
两者此前由 **A~H 七处散装脚本/人工习惯**各自把关，口径不一 ⇒ 同一个漂移
在这处被抓住、在那处被放行。本脚本把七项检查收成**一条命令、一个报告**：
任何"哪里陈旧了/哪里会漂"的结论只以本报告为准。

契约（判定方式 + 违反处置）见 `docs/wiki/truth-source-contract.md`：
  I1 版本可引 / I2 身份不可变 / I3 世界自建 / I4 时效可验。

用法（仓根）：
  python3 scripts/drift_audit.py                       # 只报告（永远 exit 0，供人读）
  python3 scripts/drift_audit.py --check               # 门禁：**新增**漂移 ⇒ exit 1；存量放行
  python3 scripts/drift_audit.py --check --json out.json
  python3 scripts/drift_audit.py --regen-baseline --reason "PR #xxxx：销账 xxx"
  python3 scripts/drift_audit.py --prune-zeroed --reason "…"   # 只删**实测归零**的条目（不重建清单）
  python3 scripts/drift_audit.py --list-checks         # 打印判据集合（护栏清单，机器可读）
  python3 scripts/drift_audit.py --repo <path> --base <rev> --offline   # 供 L0 夹具使用
  # 定时腿：**逐条点名**哪条判据的"未知"不折成非零（可重复；只影响 `--fail-on-unknown` 这一关）
  python3 scripts/drift_audit.py --check --strict-stale --fail-on-unknown \
      --allow-unknown skill-anchor

**`--allow-unknown` 的边界（别把它当 blanket bypass 读）**：它**只**让点名的判据不在
`--fail-on-unknown` 上折成非零；判据的 `status` / `notes` / JSON 报告**照旧原样输出**
（"未知"没有被改写成"通过"），报告里另起一行显式登记本轮名单。名单必须**当场兑现**，
否则**用法错误（`exit 2`）**：① 点名的 id 在本次报告里不存在；② 该 id 本次状态**不是
`unknown`**（已经能判了 ⇒ 撤豁免；`error` 更不许豁免）。这样豁免**只会因为"世界变了"而响**，
不会腐烂成永久免检。

**基线只许缩短**（防僵化，#4045 起=**全量对账** + burn-down 预算）：
  · 新增漂移（now > base，或出现新 key）⇒ `--check` 非零退出（fail-closed）；
  · 存量漂移（now == base）⇒ 打印放行；
  · 销账（base > now > 0）⇒ 打印并提示可 `--regen-baseline`；
  · 条目已归零但仍在清单里（base > 0 == now）⇒ **阻塞**（豁免一条不存在的漂移 = 未来的假真值）。
    ⚠️ **不限本次 diff 命中**：只要清单里还躺着一条已不再漂移的条目就红 —— 否则「没人再碰那个文件」
    就是永久豁免（旧口径的自述注释「沿用 `case_trust_gate` 的 `stale_baseline_entries` 口径」
    在 #4031 之后已成假真值，见 #4045）；
  · `--base` 清单里记着、现在**仍漂移**却被删掉 ⇒ **阻塞**（删条目 = 偷偷缩短）；
  · burn-down 预算：`scope=surface_touching_prs` 的 PR 每 PR 至少净缩 `per_pr_min` 条。
  **判据本体不在本文件**：调 `.github/case_trust_gate.py` 的 `reconcile_baseline` /
  `burn_down_verdict`（import 复用，避免第二份口径；本脚本只做 `{key: 计数}` ⇄ `{case_id: [码]}`
  的形态搬运）。
  `--regen-baseline` 必须带 `--reason`，理由写进基线 JSON（PR 里要说明为什么）。

**为什么不做「语义级引用命中」**（诚实登记，勿当已实装）：
  曾尝试用「引用同行反引号锚点串必须出现在目标行」判 `path:NNN` 是否过期，
  实测 26 条带锚引用里 **20 条误红**（多引用同行、锚点是另一条引用、锚点是整句散文）。
  按 `migao-acceptance`「断言形态」——**误红即坏断言**——故不做语义命中，只做
  可零误红判定的四族（悬空/越界/无 sha 限定/裸行号）。缺口见 `UNIMPLEMENTED`。
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

SCHEMA = "migao.drift-audit/1"
BASELINE_SCHEMA = "migao.drift-audit-baseline/1"
POLICY_VERSION = 1
DEFAULT_BASELINE = "scripts/drift_audit_baseline.json"
REGEN_COMMAND = "python3 scripts/drift_audit.py --regen-baseline --reason '<理由>'"

# ── 三态退出码（#5151）────────────────────────────────────────────────────────
# `0` 通过 / `1` 判红（有结论）/ `3` **不可判**（判据没跑出结论）—— 与仓库既有口径一致
# （`scripts/resolve_stale_bot_threads.py` / `.github/llm_sink_check.py` 同款）。
# ⚠️ **`3` 不是 `0`**：调用方只许把 `0` 当通过；`3` 要"停下来看判据"，**绝不许**当成
# "没有漂移"进而去动基线（#5151 的病灶：`findings = 0` 被读成"已归零"）。
# 单一实现 = `tri_state()`：报告里的 `summary.tri_state` 与进程退出码**同源**。
EXIT_LABELS = {
    0: "0 通过（有结论：无漂移）",
    1: "1 判红（有结论：确实有漂移/陈旧条目，按上面的『怎么改』处置）",
    3: "3 **不可判**（判据没跑出结论 ⇒ **先修判据**；不得当 0 读，也不得据此动基线）",
}

# ── 受管引用面（引用新鲜度的判定范围）──────────────────────────────────────────
# 只覆盖「契约性引用」所在的目录；点时效快照类目录（历史审计报告 / 一次性验收报告 /
# 设计调研）**有意排除**：那里的行号是当时的读数，本来就该陈旧（登记为豁免面）。
REF_SURFACE = (
    "docs/testing/",
    "tests/unit_ci_workflows/",
    ".github/workflows/",
    ".agent-presets/",
    "scripts/",
    # 迁移文件**最常引用代码位置**（#4708 实证：V88 的文件头就引用了一个 Java 服务方法），
    # 而它们此前整类不在判定面内 ⇒ 那里的裸行号引用永久免检。**加面不是加豁免**：
    # 已发布迁移被 `migration_fingerprints.json` 指纹守卫冻结（不可改）⇒ 其中查出的存量
    # 逐条进 burn-down 基线（见基线 JSON 的 `reason`），**新增**迁移照常 fail-closed。
    "backend/admin-api/src/main/resources/db/migration/",
    # 评测面两处（issue #5309）：`#5298` 只修好了**判定面内**的悬空引用，而同族引用落在
    # 面外 ⇒ **连读数都没有**（不是"判绿"，是"没判"）。两处都是**契约性引用载体**，不是
    # 时效快照：`tests/agent_eval/` 是评测 runner / 核对器（引用它核对 payload 形状的源码
    # 位置），`.github/cases/` 是**用例单一源**（注释与 merge_log 里点名源码位置是常规写法）。
    # 匹配语义：`_in_surface` 用 `startswith` ⇒ 两条都以 `/` 结尾 = **精确目录前缀**，
    # 不吃同名前缀的兄弟目录（如 `tests/agent_eval_extra/`）；仍先判 `REF_SURFACE_EXEMPT`，
    # `DERIVED_VIEWS` 仍对 `tests/agent_eval/eval_cases/` 只报告不阻塞。
    # **加面不是加豁免**：这两处当下的存量已在 #5309 第一批逐条改成符号/文本锚（新增 0 条），
    # 此后**新增**引用照常 fail-closed；覆盖固化见
    # `tests/unit_ci_workflows/test_drift_audit_ref_surface.py`（含类级元守卫）。
    "tests/agent_eval/",
    ".github/cases/",
)
REF_SURFACE_EXEMPT = (
    "docs/audit-",            # 月度审计快照
    "acceptance/",            # 一次性验收报告
    "docs/design/",           # 设计调研（结论性文档，非契约）
    "docs/testing/acceptance/",
)
# 派生视图：内容由别的单一源生成，本面无写权限 ⇒ 只报告不阻塞（违规归因到源面）。
DERIVED_VIEWS = (
    "docs/testing/mibao-verification-cases.md",
    "tests/agent_eval/eval_cases/",   # 目录型生成物（issue #8188，按域分包）
)


def _is_derived_view(rel: str) -> bool:
    """该路径是否**派生视图**（生成物）：单文件**精确相等**，目录型（以 `/` 结尾）按**前缀**。

    issue #8188 起 `eval_cases` 是**目录** ⇒ 必须按前缀判；只写精确相等的话，生成物模块里的
    引用会被当成活跃面（阻塞）⇒ 与拆分前「派生视图只报告不阻塞」的口径分叉。
    """
    for view in DERIVED_VIEWS:
        if view.endswith("/") and rel.startswith(view):
            return True
        if rel == view:
            return True
    return False

# ── 扫描面：受管引用面里**哪些文件类型**会被判定 ───────────────────────────────
# ⚠️ **漏一类 = 那一类永久免检，而且没有任何东西会变红**（#4708 的确切形态：`.sql` 不在这张
# 表里 ⇒ 迁移文件里的裸行号/移动靶引用**整类**不在判定面内，是**双 AI 交叉验证**时才被
# 人工发现的）。所以这张表不许靠人记得更新 —— 由 `check_regression_guard` 的 `ext-census`
# 判据**与受管面里真实存在的类型对账**（反推、不硬编码）：
#   受管面里出现的每个扩展名必须 ∈ `SCAN_EXTS` ∪ `SCAN_EXT_NOT_JUDGED`，否则红。
# `.mjs` 与已判的 `.js` 同族（ESM 孪生）—— 同一次对账把它一并纳入。
SCAN_EXTS = (".md", ".yml", ".yaml", ".py", ".sh", ".ts", ".tsx", ".js", ".mjs", ".sql")
# 受管面里**有意不判**的类型：每一条都必须写清「为什么它不是契约引用载体」。
# 新增一类 = 在这里登记（`ext-census` 会逼你选：进扫描面，或在这里给出理由）。
SCAN_EXT_NOT_JUDGED = {
    "": "无扩展名的点文件（`.gitignore` 一类）：配置，不是引用载体",
    ".json": "数据/账本文件（漂移基线、迁移指纹账本）：内容由脚本读写；且基线 JSON 自身"
             "承载引用字面量（`reason` / `_note` 里会写到被判过的引用）⇒ 纳入判定等于"
             "**判据读自己的豁免清单**（自指）",
    ".jsonl": "**只追加**的行式账本（issue #6084 起：`tests/unit_ci_workflows/package_heavy_entry_ledger.jsonl`"
              " —— 套件内全量入口的角色判定台账）：机器写的**运行记录**（谁在哪个工作区被拒 / 被放行），"
              "与 `.json` 同族但**逐行独立** —— 每行一条记录，不存在「跨行引用 / 裸行号」这种形态；"
              "且其 `why` 字段会**引用被判过的判定理由** ⇒ 纳入判定同样是**判据读自己**（自指）。"
              "它不是契约引用载体（契约引用在 `.md` / `.py` / `.sh` 里）。",
}

SKILLS_DIR = ".agent-presets/migao/skills"
DEV_FLOW_SKILL = ".agent-presets/migao/skills/migao-dev-flow/SKILL.md"
DEV_FLOW_COPY = "docs/wiki/DEV-FLOW.md"
GEN_EVAL = "tests/agent_eval/eval_cases"   # 目录型生成物（issue #8188）
GEN_MD = "docs/testing/mibao-verification-cases.md"
CASES_DIR = ".github/cases"

LIVE_ANCHOR_DEFAULT = "~/.dsh/.agent-presets/migao"
LIVE_ANCHOR_ENV = "MIGAO_PRESET_LIVE"

#: 🔴 issue #5743：**正在执行本审计的那个 workflow** 必须从 `check_heartbeat` 的**自身**心跳判据里
#: 排除 —— 一个调度任务不得用自己的心跳给自己判红（自指判据 ⇒ 鸡生蛋 ⇒ 永久自锁：
#: 本腿要成功就得先没有 finding，而它的 finding 正是"本腿最近没有成功"）。
#: 取值来源**只能是环境 / 参数**（Actions 自动注入的 `GITHUB_WORKFLOW`），**不许新造第二份工作流
#: 清单**（那会变成"两处口径各自漂移"，正是本仓反复踩的形态）。取不到 ⇒ **不得**静默当成
#: "没有要排除的"（那会退回自锁）—— 见 `check_heartbeat` 的 `host-unknown` 分支。
HOST_WORKFLOW_ENV = "GITHUB_WORKFLOW"

#: 🔴 S4（issue #6020，2026-10-02）：预设内容已迁到**独立仓** `zhaokai-mgzn/migao-agent-presets`，
#: 业务仓**不再承载** `.agent-presets/**`。`SKILLS_DIR` / `DEV_FLOW_SKILL` 随之失效 ⇒ 「技能活锚 /
#: 预设单调性 / 同步副本」三条判据的**判定面变成 0**，框架按「空集会让护栏恒真」判
#: `<id>|empty-surface` 这类 **`always=True` 硬漂移**（`--regen-baseline` **消不掉**）⇒ 助手腿整条红。
#: 处置 = **把判定面改指仍然存在的语料**（判据的比对逻辑一字不动）：
#:   ① 本仓自带 `.agent-presets/`（夹具仓 / 反向验证）→ 就用它；
#:   ② 本仓 **git 基线**（`origin/main` → `origin/main~1` → `HEAD~1` → `HEAD` 里第一个真带着该路径的）
#:      → 落到临时目录。⚠️ 顺序必须**基线在镜像之前**：本机镜像会落后 `origin/main`（实测 v1.103.0 vs
#:      v1.104.0）⇒ 拿落后镜像当语料会与本仓期望口径漂移（「本机绿 / CI 红」的根因形态）。
#:   ③ 本机**预设仓镜像**（`$MIGAO_PRESET_REPO_ROOT` / `$MIGAO_PRESET_MIRROR` / `~/migao-dev-preset-anchor`）
#:      —— 仅当基线取不到时兜底。
PRESET_PREFIX_IN_REPO = ".agent-presets/migao/"
PRESET_BASELINE_REFS = ("origin/main", "origin/main~1", "HEAD~1", "HEAD")
PRESET_MIRROR_ENVS = ("MIGAO_PRESET_REPO_ROOT", "MIGAO_PRESET_MIRROR")
PRESET_MIRROR_DEFAULT = "~/migao-dev-preset-anchor"


# ═══════════════════════════════════════════════════════════════════════════
# 数据结构
# ═══════════════════════════════════════════════════════════════════════════
@dataclass
class Finding:
    """一条漂移。key 必须**稳定**（不含行号）——否则改一行就换 key，"只许缩短"失效。

    `env=True` = **环境相关**（依赖本机状态：活锚是否安装 / 活锚落后多少提交）。
    此类**永不进基线**：它是"你本机读的快照比别人旧"的现场证据，一旦写进基线就等于
    永久豁免（且落后数还在变，基线里那个 1 会变成假真值）。CI runner 上活锚不存在 ⇒
    该项记『未知』，所以它不会在 CI 上假装通过。
    """

    key: str
    detail: str
    blocking: bool = True
    env: bool = False
    always: bool = False  # 永不进基线、也不允许"存量放行"（如版本单调性回退）


@dataclass
class CheckResult:
    check_id: str
    # ok | known-drift | new-drift | unknown | error | **not_applicable**
    # `not_applicable` = 本判据的**判定对象在本环境里结构性地不存在**（活锚未安装 /
    # 预设语料取不到）⇒ 它**既不是 ❌（硬漂移：那会把「没有对象可比」谎报成「有漂移」），
    # 也不是 ✅（「没有读数」≠ 0）**。它是**具名**的一态，由报告逐条列出并给计数声明；
    # 退出码按其字面语义不因它非零（`tri_state`）。与 `unknown`（对象在、但这次没读出结论）
    # 分开，是本条与「依赖环境」**同类但不同**的那一半 —— 详见 `not_applicable()`。
    status: str = "ok"
    evaluated: int = 0
    # `not_applicable` 的**具名声明**（`subject` / `reason` / `remedy`）—— 由报告末尾的
    # 「not_applicable N 条」清单逐条打印，避免它退化成静默跳过（见 `not_applicable()`）。
    na_subject: str = ""
    na_reason: str = ""
    na_remedy: str = ""
    findings: list[Finding] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    error: str = ""


@dataclass
class Check:
    id: str
    invariant: str
    title: str
    judgment: str  # 判定方式（机器可判的谓词）
    remedy: str  # 违反后的处置（必须给出"怎么改"）
    fn: Callable[["Audit"], CheckResult]
    network: bool = False
    # 判定为空 = 护栏失效（退化守卫 G1 会红）
    min_evaluated: int = 1


# ═══════════════════════════════════════════════════════════════════════════
# 工具
# ═══════════════════════════════════════════════════════════════════════════
def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _anchor_git_root(path: Path) -> Path:
    """把 `--repo` 锚到**它所在的那个 git 工作树根**（不依赖调用时的 cwd，issue #8061）。

    为什么必须有这一层：`--repo` 的缺省值是 `.`，而 `.` 是**调用时的 cwd** ⇒ 在子目录里
    跑审计时，所有仓内判定面（`.github/workflows` / `.github/cases` / 基线 / 预设语料）
    都被相对**子目录**定位 ⇒ 判定面凭空缩小（`heartbeat` 变成「0 个调度任务」、
    `cases_fingerprint` 变成 `<无用例库>`），而且**不报错** —— 只是判得更少
    （「环境静默即缺陷」）。worktree 里同理：`.` 必须解析成**该 worktree 的根**，
    否则同一个分支在不同检出形态下得到不同的 `preset_root()`（实测：子目录形态退到
    git 物化的临时目录，而根形态拿到的是仓内真目录 ⇒ 三条预设判据比的**不是同一个对象**）。

    解析口径与 `git` 自己一致（`rev-parse --show-toplevel`）；非 git 目录（夹具 / 裸目录）
    ⇒ 原样返回（审计夹具仓库本身是 git 仓，其工作树根 = 它自己）。
    """
    try:
        proc = subprocess.run(["git", "-C", str(path), "rev-parse", "--show-toplevel"],
                              capture_output=True, text=True, timeout=60)
    except OSError:
        return path.resolve()
    top = proc.stdout.strip()
    return Path(top).resolve() if proc.returncode == 0 and top else path.resolve()


def norm_text(text: str) -> str:
    """章节比对用的归一化：去掉空白与 markdown 强调符（两者差异不构成口径差异）。"""
    return re.sub(r"[\s*`_>]", "", text)


class Audit:
    def __init__(self, repo: Path, base: str = "origin/main", offline: bool = False,
                 now: datetime | None = None, live_anchor: Path | None = None,
                 gh_fixture: Path | None = None, verbose: bool = False,
                 host_workflow: str | None = None):
        self.repo = repo.resolve()
        self.base = base
        self.offline = offline
        self.now = now or datetime.now(timezone.utc)
        self.verbose = verbose
        anchor = live_anchor or Path(
            os.path.expanduser(os.environ.get(LIVE_ANCHOR_ENV) or LIVE_ANCHOR_DEFAULT)
        )
        self.live_anchor = anchor
        # 宿主 workflow（**正在执行本审计的那个**）——issue #5743。取值来源 = 环境/参数：
        # CI 上由 Actions 注入的 `GITHUB_WORKFLOW`；CLI `--host-workflow` 可显式覆盖（判据用）。
        # 🔴 三态，别把后两者合并（合并过一次，实测把「显式说没有宿主」读成了「宿主未知」⇒
        #    本地/夹具全判 `unknown`，正是本单要治的"读不出区别"）：
        #    · `host_workflow` = **断言值**（"是谁"，空串 = 本次没有宿主）；
        #    · `_host_from_arg` = 这个值是**显式给的**（CLI）还是**从环境读的**；
        #    · 两者共同推出"是否取不到"（见 `check_heartbeat` 的 `host_unknown`）：
        #      只有"显式给了空串"是"本次没有宿主"，"环境没设 + 没显式给"是**取不到**。
        self._host_from_arg = host_workflow is not None
        self.host_workflow = host_workflow if self._host_from_arg \
            else (os.environ.get(HOST_WORKFLOW_ENV) or "")
        self.gh_fixture = gh_fixture
        self._file_cache: dict[str, str] = {}
        self._tracked: list[str] | None = None

    # ── git / 文件 ────────────────────────────────────────────────────────
    def git(self, *args: str, check: bool = False) -> str:
        try:
            p = subprocess.run(["git", "-C", str(self.repo), *args],
                               capture_output=True, text=True, timeout=60)
        except (OSError, subprocess.TimeoutExpired) as exc:  # pragma: no cover
            if check:
                raise
            return ""
        if check and p.returncode != 0:
            raise RuntimeError(f"git {' '.join(args)}: {p.stderr.strip()}")
        return p.stdout if p.returncode == 0 else ""

    def git_ok(self, *args: str) -> bool:
        """`git cat-file -e` 这类**靠退出码**判定的命令 —— `git()` 返回 stdout，
        成功时是空串，与失败无法区分（这个坑会让"存在性"检查永远为假 = 假红/假绿）。"""
        try:
            return subprocess.run(["git", "-C", str(self.repo), *args],
                                  capture_output=True, text=True, timeout=60
                                  ).returncode == 0
        except (OSError, subprocess.TimeoutExpired):  # pragma: no cover
            return False

    def tracked(self) -> list[str]:
        if self._tracked is None:
            out = self.git("ls-files")
            self._tracked = [f for f in out.split("\n") if f]
        return self._tracked

    def read(self, rel: str, rev: str | None = None) -> str | None:
        """读工作树（rev=None）或某个 revision 的内容。"""
        if rev:
            txt = self.git("show", f"{rev}:{rel}")
            return txt if txt else None
        key = rel
        if key not in self._file_cache:
            p = self.repo / rel
            self._file_cache[key] = (
                p.read_text(encoding="utf-8", errors="ignore") if p.is_file() else ""
            )
        return self._file_cache[key] or None

    def exists_at(self, rel: str, rev: str | None = None) -> bool:
        if rev:
            return self.git_ok("cat-file", "-e", f"{rev}:{rel}")
        return (self.repo / rel).is_file()

    def line_count(self, rel: str, rev: str | None = None) -> int | None:
        txt = self.read(rel, rev)
        if txt is None:
            return None
        return len(txt.split("\n"))

    # ── 解引用：把 `foo.py` 这类简写补全成 tracked 路径 ─────────────────────
    def resolve_ref_path(self, ref: str) -> list[str]:
        files = self.tracked()
        if ref in files:
            return [ref]
        cand = [f for f in files if f.endswith("/" + ref)]
        if not cand:
            base = os.path.basename(ref)
            cand = [f for f in files if os.path.basename(f) == base]
        return sorted(set(cand))


# ═══════════════════════════════════════════════════════════════════════════
# C1 技能活锚新鲜度（I1 / I4）
# ═══════════════════════════════════════════════════════════════════════════
FM_VERSION = re.compile(r"^version:\s*([0-9][0-9A-Za-z.\-]*)\s*$", re.M)


_PRESET_ROOT_CACHE: dict[str, Path | None] = {}


def _preset_mirror() -> Path:
    """本机预设仓镜像路径（`MIGAO_PRESET_REPO_ROOT` / `MIGAO_PRESET_MIRROR` 可覆盖）。"""
    for env in PRESET_MIRROR_ENVS:
        if os.environ.get(env):
            return Path(os.path.expanduser(os.environ[env]))
    return Path(os.path.expanduser(PRESET_MIRROR_DEFAULT))


def _preset_root_from_git(repo: Path) -> Path | None:
    """把 `repo` 的 git 基线里的预设目录落到临时目录；取不到 ⇒ None。"""
    for ref in PRESET_BASELINE_REFS:
        proc = subprocess.run(["git", "-C", str(repo), "ls-tree", "-r", "--name-only", ref],
                              capture_output=True, text=True)
        if proc.returncode != 0:
            continue
        rels = [x for x in proc.stdout.splitlines() if x.startswith(PRESET_PREFIX_IN_REPO)]
        if not rels:
            continue
        out = Path(tempfile.mkdtemp(prefix="migao-drift-preset-"))
        for rel in rels:
            blob = subprocess.run(["git", "-C", str(repo), "show", f"{ref}:{rel}"],
                                  capture_output=True, text=True)
            if blob.returncode != 0:
                continue
            dst = out / Path(rel).relative_to(PRESET_PREFIX_IN_REPO)
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(blob.stdout, encoding="utf-8")
        if (out / "skills").is_dir():
            return out
    return None


def preset_root(repo: Path) -> Path | None:
    """→ 装着预设语料的目录（其下有 `skills/`、`preset.yml`）；都取不到 ⇒ None。

    ⚠️ 结果按 `repo` 缓存（同一轮里三条判据共用一次解析，避免重复物化）。
    """
    key = str(repo)
    if key in _PRESET_ROOT_CACHE:
        return _PRESET_ROOT_CACHE[key]
    local = repo / PRESET_PREFIX_IN_REPO
    root: Path | None = local if (local / "skills").is_dir() else None
    if root is None:
        root = _preset_root_from_git(repo)
    if root is None and (_preset_mirror() / "skills").is_dir():
        root = _preset_mirror()
    _PRESET_ROOT_CACHE[key] = root
    return root


def preset_skill_text(repo: Path, rel_in_preset: str) -> str | None:
    """→ 预设语料里 `rel_in_preset`（如 `skills/migao-dev-flow/SKILL.md`）的文本。"""
    root = preset_root(repo)
    if root is None:
        return None
    f = root / rel_in_preset
    return f.read_text(encoding="utf-8", errors="ignore") if f.is_file() else None


def preset_baseline_text(repo: Path, rel_in_preset: str) -> str | None:
    """→ 与 `preset_root` **同源**的「上一版」文本（比「不得降级 / 是否分叉」用）。

    为什么必须同源：本机镜像落后 `origin/main` 时，拿镜像现取去比 `origin/main` 会读出
    「版本下降 1.104.0 → 1.103.0」这种**假红**（两边不是同一时点）。规则：语料来自哪，
    基线就从哪取 —— 本仓自带 ⇒ `git -C <repo> show <base>:<rel>`；git 基线 ⇒ 该 ref 的父提交；
    镜像 ⇒ 该镜像仓的 `HEAD~1`。
    """
    rel = f"{PRESET_PREFIX_IN_REPO}{rel_in_preset}"
    local = repo / PRESET_PREFIX_IN_REPO
    if (local / "skills").is_dir():
        return None            # 夹具仓：直接比 `a.base`（调用方已有那份参照）
    root = preset_root(repo)
    if root is not None and (root / ".git").exists():
        prev = subprocess.run(["git", "-C", str(root), "show", f"HEAD~1:{rel_in_preset}"],
                              capture_output=True, text=True)
        if prev.returncode == 0:
            return prev.stdout
        return None
    if root is not None:
        for ref in PRESET_BASELINE_REFS:
            base_ref = ref if "~" in ref else f"{ref}~1"
            prev = subprocess.run(["git", "-C", str(repo), "show", f"{base_ref}:{rel}"],
                                  capture_output=True, text=True)
            if prev.returncode == 0:
                return prev.stdout
    return None


def _preset_moved_note(what: str) -> str:
    """预设语料取不到时的**显式**说明（防「静默通过」）。"""
    return (f"⏭️ 读不到预设语料（{what}）—— S4 / issue #6020 起预设权威源在 "
            f"zhaokai-mgzn/migao-agent-presets，业务仓已不承载 {PRESET_PREFIX_IN_REPO}。"
            f"本判据**不可判**（未跑 ≠ 通过）。正路只有一条 = **本机建镜像**"
            f"（`$MIGAO_PRESET_MIRROR` / `~/migao-dev-preset-anchor`）；"
            f"🔴 **CI 上 `fetch-depth: 0` 不解决这件事**（它只给 git 历史，而本解析器只枚举 "
            f"{list(PRESET_BASELINE_REFS)} 这几个固定 ref ⇒ S4 后它们全空）——CI 纯检出里该对象"
            f"**结构性不存在** ⇒ `not_applicable` 就是正确三态（不是判据坏了）。要让它可判须把"
            f"唯一读取口径上提为共享模块，见 "
            f"`tests/unit_ci_workflows/single_reader_residuals.json` 的 `restart_condition`。")


def _skill_versions(skills_dir: Path) -> dict[str, str]:
    """`skills_dir` = 直接含 `<技能名>/SKILL.md` 的目录（仓库与活锚的布局不同，勿拼接）。"""
    out: dict[str, str] = {}
    d = skills_dir
    if not d.is_dir():
        return out
    for sk in sorted(d.glob("*/SKILL.md")):
        txt = sk.read_text(encoding="utf-8", errors="ignore")
        m = FM_VERSION.search(txt)
        out[sk.parent.name] = m.group(1) if m else "<缺失>"
    return out


def _ver_tuple(v: str) -> tuple:
    """`1.27.0` / `1.27` → 可比较元组；非数字段降级为 0（只为判方向，不做语义版本判定）。"""
    out = []
    for part in re.split(r"[.\-+]", v or ""):
        out.append(int(part) if part.isdigit() else 0)
    return tuple(out)


def not_applicable(r: CheckResult, subject: str, reason: str, remedy: str) -> CheckResult:
    """把一条判据标成**具名的 not_applicable**（判定对象在本环境里结构性地不存在）。

    为什么必须是**独立的一态**（而不是沿用 `unknown`，更不是「算通过」）——
    铁律 11「没有读数 ≠ 0」：这两条判据在**没有活锚的环境（CI runner）**下判定对象不存在，
    旧实现走 `unknown`；而 `unknown` 在 `--fail-on-unknown`（定时腿）下**折成非零**，
    与「确实有漂移」同码 ⇒ 「活锚没装」与「模式真的旧了」在接口上不可分（正是本审计要治的形态）。

    · **不是 ❌**：没有对象可比 ⇒ 报「硬漂移」是把「没读数」谎报成「有问题」；
    · **不是 ✅**：`evaluated=0` + 本声明如实写明**没判**；
    · **必须可见且带计数声明**：报告里逐条打印 `subject` / `reason` / `remedy` / `evaluated`，
      末尾另有一行 `not_applicable N 条` 的**具名清单**（不是静默跳过）。
    · **不因它非零**（`tri_state` 只看 `new_drift` / `stale` / `error` / `unknown`）——
      这条**不改任何门禁的通过条件**：真有漂移（对象取到时）照旧判红。
    """
    r.status = "not_applicable"
    r.evaluated = 0
    r.notes.append(f"⏭️ **not_applicable（本判据未跑）**：{subject} —— {reason}；"
                   f"判定面计数 evaluated=0（**没有读数 ≠ 0 / ≠ 通过**）。处置：{remedy}")
    r.na_subject = subject
    r.na_reason = reason
    r.na_remedy = remedy
    return r


def check_skill_anchor(a: Audit) -> CheckResult:
    r = CheckResult("skill-anchor")
    # 🔴 S4（issue #6020）：判定面改指**仍然存在的预设语料**（本仓 `.agent-presets/**` 已删）。
    preset = preset_root(a.repo)
    if preset is None:
        # 与 `preset-monotonic` 同因（同一份语料）：被比的两个对象都不存在 ⇒ 不判红、不当通过。
        return not_applicable(
            r, "预设语料", "`preset_root()` 解析不到带 `skills/` 的预设目录",
            "S4 / issue #6020：业务仓已不承载 `.agent-presets/**`；**本机建镜像**"
            "（`$MIGAO_PRESET_MIRROR` / `~/migao-dev-preset-anchor`）。CI 纯检出里该对象"
            "**结构性不存在**（`fetch-depth: 0` 也不造出它 ⇒ 别再照那条旧建议修）——"
            "要让它可判须在 CI 检出预设仓并指到 `$MIGAO_PRESET_MIRROR`")
    skills_dir = preset / "skills"
    repo_skills = _skill_versions(skills_dir)
    r.evaluated = len(repo_skills)
    if not repo_skills:
        # 语料目录在、但一条 `SKILL.md` 都没有 ⇒ 判定面为空（护栏失效形态），**不可判**（三态）。
        r.status = "unknown"
        r.notes.append(_preset_moved_note(f"{skills_dir} 下没有 SKILL.md"))
        return r
    for name, ver in repo_skills.items():
        r.notes.append(f"仓库 {name} = {ver}")

    anchor = a.live_anchor
    if not anchor.exists():
        # 显式"未安装"（CI runner / 未装 preset 的机器）：对象不存在 ⇒ **具名 not_applicable**。
        # 旧形态是 `unknown` ⇒ 定时腿 `--fail-on-unknown` 下与「真漂移」同码（本单 §1-C1 的成因之一）。
        return not_applicable(
            r, "活锚", f"活锚未安装：{anchor} 不存在",
            "本机装活锚（`./scripts/preset-anchor-refresh.sh`）；CI runner 上活锚**结构性不存在**"
            "（`fetch-depth: 0` 不会装出活锚）—— 活锚不可达本身就判该条不适用，不是判红")
    live_skills = _skill_versions(anchor / "skills")
    for name, ver in repo_skills.items():
        lv = live_skills.get(name)
        if lv is None:
            r.findings.append(Finding(
                f"{name}|missing-in-live", f"活锚缺该技能：{anchor}/skills/{name} 不存在", env=True))
        elif lv != ver:
            # 方向必须判准：写反了就是「注释漂移 = 假绿来源」同族（读者按错误方向去修）
            if _ver_tuple(lv) > _ver_tuple(ver):
                detail = (f"活锚 {name}={lv} **比本工作副本的 {ver} 新** —— 本分支/工作副本"
                          f"落后于权威源（先 `git fetch origin main && git rebase origin/main`）")
            else:
                detail = (f"活锚 {name}={lv} **落后于仓库的 {ver}** —— 改技能后没重装活锚，"
                          f"加载器读到的是旧口径")
            r.findings.append(Finding(f"{name}|version", detail, env=True))
        else:
            r.notes.append(f"活锚 {name} = {lv}（与仓库一致）")

    # 内容哈希：版本号相同也可能内容漂移（version 不参与加载，是人工字段）
    for name in repo_skills:
        src = skills_dir / name / "SKILL.md"
        dst = anchor / "skills" / name / "SKILL.md"
        if src.is_file() and dst.is_file():
            if sha256_text(src.read_text(encoding="utf-8", errors="ignore")) != \
               sha256_text(dst.read_text(encoding="utf-8", errors="ignore")):
                r.findings.append(Finding(
                    f"{name}|content", f"活锚 {name} 与仓库逐字节不同（版本号相同也不算新鲜）",
                    env=True))

    # 活锚若在 git 仓库里：给出落后提交数（"落后 N 个提交"是复盘里的真实形态）
    # ⚠️ 活锚通常是**软链**（`~/.dsh/.agent-presets/migao` → 某检出目录）；
    # 必须先 resolve 再向上找 `.git`，否则永远找不到、落后数永远报不出来（= 假绿）。
    live_root: Path | None = Path(os.path.realpath(anchor))
    for _ in range(6):
        if (live_root / ".git").exists():
            break
        if live_root.parent == live_root:
            live_root = None  # type: ignore[assignment]
            break
        live_root = live_root.parent
    if live_root is not None:
        # 脏 = 活锚内容不对应任何**已提交版本** ⇒ 比"落后"更糟（无法用 sha 引证）。
        dirty = subprocess.run(
            ["git", "-C", str(live_root), "status", "--porcelain", "--", ".agent-presets"],
            capture_output=True, text=True).stdout.strip()
        if dirty:
            n_dirty = len([x for x in dirty.split("\n") if x.strip()])
            r.findings.append(Finding(
                "live-anchor|uncommitted",
                f"活锚检出有 {n_dirty} 个未提交改动落在 `.agent-presets/` 下 —— 活锚内容"
                f"不对应任何已提交版本，加载器读到的规则**无法用 sha 引证**"
                f"（换链拓扑要求活锚指向**专职只读镜像**；#4026 已把 AGENTS.md/本目录 README 的"
                f"旧教法「指向主工作区」改掉，并给了 `scripts/preset-anchor-refresh.sh` 做刷新）",
                env=True))
        live_sha = subprocess.run(["git", "-C", str(live_root), "rev-parse", "HEAD"],
                                  capture_output=True, text=True).stdout.strip()
        if live_sha:
            base_sha = a.git("rev-parse", a.base).strip()
            if base_sha and a.git_ok("cat-file", "-e", f"{live_sha}^{{commit}}"):
                n = a.git("rev-list", "--count", f"{live_sha}..{base_sha}").strip()
                # ⚠️ 判据是**内容级**的，不是提交数：落后 N 个提交但 `落后区间` 没碰
                # `.agent-presets/migao/**` ⇒ 加载到的规则仍是最新的（否则每次主干合并
                # 都会把活锚判红 = 噪音红，正是本契约自己要躲的）。实测形态：落后 1 个提交
                # 且 `.agent-presets/` 无变化。
                touched = [x for x in a.git(
                    "diff", "--name-only", f"{live_sha}..{base_sha}",
                    "--", ".agent-presets/migao").split("\n") if x.strip()]
                if n and int(n) > 0 and touched:
                    r.notes.append(f"活锚仓库 {live_root} HEAD={live_sha[:8]} 落后 "
                                   f"{a.base}={base_sha[:8]} **{n} 个提交**")
                    # 口径分工（#4026）：本审计停在**内容级**（落后区间没碰 `.agent-presets/` ⇒
                    # 只记 note，避免"每次主干合并都判红"的噪音）；**开工/提交路径**另有 sha 级判据
                    # `./scripts/preset-anchor-check.sh`（落后即红，"先同步再动手"）+ 刷新
                    # `./scripts/preset-anchor-refresh.sh`。两处判据分工写在 guard 的 `anchor` 段注释里。
                    r.notes.append("（落后即先同步再动手：`./scripts/preset-anchor-check.sh` → "
                                   "`./scripts/preset-anchor-refresh.sh`；#4026）")
                    r.findings.append(Finding(
                        "live-anchor|commits-behind",
                        f"活锚检出落后 {a.base} **{n} 个提交**，且落后区间**动过** "
                        f"`.agent-presets/migao/**`（{len(touched)} 个文件，如 {touched[:3]}）"
                        f"⇒ 加载器读到的是旧快照（本会话实测过落后 25 个提交的形态）",
                        env=True))
                elif n and int(n) > 0:
                    r.notes.append(f"活锚仓库 {live_root} HEAD={live_sha[:8]} 落后 "
                                   f"{a.base}={base_sha[:8]} {n} 个提交，但落后区间**未改** "
                                   f"`.agent-presets/migao/**` ⇒ 加载到的规则仍是最新"
                                   f"（内容级判定，不以提交数判红）")
                else:
                    r.notes.append(f"活锚仓库 {live_root} HEAD={live_sha[:8]} 无提交落后")
            else:
                r.notes.append("活锚不在本仓库历史里 ⇒ 提交落后数无法判定（不谎报为 0）")
        else:
            r.notes.append(f"活锚仓库 {live_root} 无 HEAD ⇒ 提交落后数无法判定")
    else:
        r.notes.append("活锚不在任何 git 检出里 ⇒ 只能比较 version/sha256，提交落后数无法判定")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C1b 预设版本单调性（I1）：不得把技能版本**降级**
# ═══════════════════════════════════════════════════════════════════════════
def check_preset_monotonic(a: Audit) -> CheckResult:
    """`.agent-presets/**` 的 `version:` 相对 base **不得下降**；同版本不同内容 = 分叉。

    背景（2026-09-15 实证）：worktree 的 `.agent-presets/` 是**创建时刻的快照**；
    rebase 之后它可能仍是 v1.27.0 而 main 已是 1.28.0 —— 一条 `git add -A` 就把
    **旧预设提交上去 = 静默回退研发模式**，而测试不看文档 ⇒ **CI 不会红**。
    """
    r = CheckResult("preset-monotonic")
    base = a.base
    # 🔴 S4（issue #6020）：判定面改指预设语料（本仓 `.agent-presets/**` 已删）。
    preset = preset_root(a.repo)
    if preset is None:
        # 语料在本环境里**取不到**（业务仓已不承载 + 无镜像）⇒ 被比的两个对象都不存在
        # ⇒ **显式 not_applicable**（不是 ❌：没有对象可比，判"回退/分叉"是凭空判红；
        #    也不是 ✅：没有读数）。计数声明见 `not_applicable()`。
        return not_applicable(
            r, "预设语料", "`preset_root()` 解析不到带 `skills/` 的预设目录",
            "S4 / issue #6020：业务仓已不承载 `.agent-presets/**`；**本机建镜像**"
            "（`$MIGAO_PRESET_MIRROR` / `~/migao-dev-preset-anchor`）。CI 纯检出里该对象"
            "**结构性不存在**（`fetch-depth: 0` 也不造出它 ⇒ 别再照那条旧建议修）——"
            "要让它可判须在 CI 检出预设仓并指到 `$MIGAO_PRESET_MIRROR`")
    skills_dir = preset / "skills"
    names = sorted(p.parent.name for p in skills_dir.glob("*/SKILL.md"))
    r.evaluated = len(names)
    if not names:
        r.status = "unknown"
        r.notes.append(_preset_moved_note(f"{skills_dir} 下没有 SKILL.md"))
        return r
    for name in names:
        rel = f"{SKILLS_DIR}/{name}/SKILL.md"
        cur_txt = (skills_dir / name / "SKILL.md").read_text(encoding="utf-8", errors="ignore")
        # 参照 = **与语料同源**的上一版（本机镜像落后时，拿业务仓 main 当参照会读出假「版本下降」）；
        # 取不到才退回业务仓基线（夹具仓走的就是这一支）。
        base_txt = preset_baseline_text(a.repo, f"skills/{name}/SKILL.md") or a.read(rel, base)
        if cur_txt is None or base_txt is None:
            r.findings.append(Finding(f"{name}|missing",
                                      f"{rel} 在 {base} 或工作树上不存在", always=True))
            continue
        m_cur, m_base = FM_VERSION.search(cur_txt), FM_VERSION.search(base_txt)
        cur = m_cur.group(1) if m_cur else "<缺失>"
        old = m_base.group(1) if m_base else "<缺失>"
        r.notes.append(f"{name}: {base} = {old} → 工作树 = {cur}")
        if _ver_tuple(cur) < _ver_tuple(old):
            r.findings.append(Finding(
                f"{name}|version-decrease",
                f"**技能版本回退**：{name} 从 {base} 的 {old} **降到** {cur}"
                f"（worktree 的 `.agent-presets/` 是创建时的快照；`git add -A` 会把旧预设"
                f"提交上去 = 静默回退研发模式，而测试不看文档 ⇒ CI 不会红）",
                always=True))
        elif cur == old and norm_text(cur_txt) != norm_text(base_txt):
            r.findings.append(Finding(
                f"{name}|forked",
                f"{name} 版本号与 {base} 相同（{cur}）但**内容已分叉** —— 同版本不同内容"
                f"是分叉不是升级，无法用版本号引证", always=True))
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C2 同步副本 diff（I1）
# ═══════════════════════════════════════════════════════════════════════════
COPY_VERSION = re.compile(r"当前版本：v?([0-9]+(?:\.[0-9]+)*)")
SEC_HEAD = re.compile(r"^##\s+([0-9]+(?:\.[0-9]+)*)\.?\s+(.*)$")
DECLARED_SOURCE = re.compile(r"权威源：`([^`]+)`")


def _sections(text: str) -> dict[str, str]:
    out: dict[str, list[str]] = {}
    cur: str | None = None
    for line in text.split("\n"):
        m = SEC_HEAD.match(line)
        if m:
            cur = m.group(1)
            out.setdefault(cur, [])
            continue
        if cur is not None:
            out[cur].append(line)
    return {k: "\n".join(v) for k, v in out.items()}


def _declared_source_in_preset(a: Audit, declared: str) -> bool:
    """副本声明的权威源是否在**预设语料**里在位（S4：权威源已迁出业务仓 ⇒ 本仓没有 ≠ 悬空）。

    接受两种写法（都指向同一份内容）：
      · **历史**路径 `.agent-presets/migao/skills/...`（S4 前业务仓里的位置）；
      · **预设仓内**相对路径 `skills/...`（S4 后的权威写法，S4 起 `DEV-FLOW.md` 用的是它）。
    """
    root = preset_root(a.repo)
    if root is None:
        return False
    if declared.startswith(PRESET_PREFIX_IN_REPO):
        rel = Path(declared).relative_to(PRESET_PREFIX_IN_REPO)
    elif declared.startswith("skills/"):
        rel = Path(declared)
    else:
        return False
    return (root / rel).is_file()


def check_sync_copy(a: Audit) -> CheckResult:
    r = CheckResult("sync-copy")
    # 🔴 S4（issue #6020）：**权威源**已在预设仓 ⇒ 从预设语料读（不在业务仓里找那个路径）。
    # 夹具仓自带 `.agent-presets/` ⇒ `a.read` 就是对的（保留它，先试它）。
    src_txt = a.read(DEV_FLOW_SKILL) or preset_skill_text(a.repo, "skills/migao-dev-flow/SKILL.md")
    cp_txt = a.read(DEV_FLOW_COPY)
    if src_txt is None:
        # 🔴 #6640 尾部：**对象结构性不在本环境** ⇒ 具名 `not_applicable`，不是 `unknown`。
        # 旧写法的代价是实测过的：定时腿 `--fail-on-unknown` 把这条折成 `3`，与「确实漂移」
        # 同码 ⇒ 即使全仓零漂移也永远红（run 39993089601 即此形态）。判别力不放宽 —— 预设语料
        # 可达时照常比版本/章节（下面所有断言一个字没动）。
        return not_applicable(
            r,
            "预设语料（权威源 `migao-dev-flow/SKILL.md`）",
            "本仓已不承载 `.agent-presets/**`（S4 / issue #6020），本环境也取不到预设镜像 "
            "⇒ 判据没有可比对象（evaluated=0；**未跑 ≠ 通过**）",
            "本机建镜像（`$MIGAO_PRESET_MIRROR` / `~/migao-dev-preset-anchor`）或 CI 检出预设仓",
        )
    if cp_txt is None:
        # 2026-11-09：wiki 文档迁到 GitHub wiki（仓库不再维护 docs/wiki/**）⇒
        # 副本对象结构性不存在。按既有 not_applicable 口径具名声明「没判」，**不当通过**。
        return not_applicable(
            r,
            f"同步副本 {DEV_FLOW_COPY}",
            "该副本已迁至 GitHub wiki（仓库不再承载 docs/wiki/**）⇒ 本环境没有可比对象"
            "（evaluated=0；**未跑 ≠ 通过**）",
            "在 wiki 页上维护正文；版本一致性以预设仓 `skills/migao-dev-flow/SKILL.md` 为唯一权威",
        )
    r.evaluated = 3

    m = FM_VERSION.search(src_txt)
    src_ver = m.group(1) if m else "<缺失>"
    mv = COPY_VERSION.search(cp_txt)
    cp_ver = mv.group(1) if mv else "<缺失>"
    r.notes.append(f"权威源 {DEV_FLOW_SKILL} = {src_ver}；副本 {DEV_FLOW_COPY} 声明 = v{cp_ver}")
    if cp_ver != src_ver:
        # 版本号是"目录名/篇章"级的比较；1.27.0 vs 1.27 视为一致
        if cp_ver.split(".")[:2] != src_ver.split(".")[:2]:
            r.findings.append(Finding(
                "version", f"同步副本声明 v{cp_ver}，权威源是 {src_ver}"
                f"（读者拿到的是旧口径 —— 副本自称『两份不一致时按技能执行』，但没人会去比）"))

    ds = DECLARED_SOURCE.search(cp_txt)
    if not ds:
        r.findings.append(Finding("declared-source", "副本未声明权威源路径（缺『权威源：`path`』）"))
    elif not (a.repo / ds.group(1)).is_file() and not _declared_source_in_preset(a, ds.group(1)):
        r.findings.append(Finding("declared-source-dangling",
                                  f"副本声明的权威源不存在：{ds.group(1)}"))

    s_secs, c_secs = _sections(src_txt), _sections(cp_txt)
    orphan = sorted(k for k in c_secs if k not in s_secs)
    if orphan:
        r.findings.append(Finding("orphan-sections",
                                  f"副本有权威源没有的章节：{orphan}（凭空多出的口径）"))
    both = sorted(k for k in c_secs if k in s_secs)
    diverged = sorted(k for k in both if norm_text(c_secs[k]) != norm_text(s_secs[k]))
    r.notes.append(f"共有章节 {len(both)} 个：{both}；归一化后仍不同 {len(diverged)} 个：{diverged}")
    if diverged:
        r.findings.append(Finding(
            "sections-diverged", f"{len(diverged)} 个共有章节副本与权威源不一致：{diverged}",
            # 章节级差异是**已知存量形态**（副本是 165 行摘要、源是 986 行全文）
            # ⇒ 靠基线比较"是否变多"，而不是"是否为 0"。
        ))
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C3 生成物新鲜度（I1：派生视图重生成 diff）
# ═══════════════════════════════════════════════════════════════════════════
def _read_artifact_text(root: Path, rel: str) -> str | None:
    """读生成物文本：单文件 → 全文；**目录型生成物** → 各模块按文件名字典序拼接（issue #8188）。

    拼接口径与 `render_cases.package_files` 的落盘集合逐文件等价 ⇒ 比较仍是「逐字节」的
    （拼接只是把逐文件比较折成一个字符串；缺/多模块都会让它不等）。
    """
    path = root / rel
    if path.is_dir():
        parts = [p.read_text(encoding="utf-8", errors="ignore") for p in sorted(path.glob("*.py"))]
        return "".join(parts) if parts else None
    try:
        return path.read_text(encoding="utf-8", errors="ignore") or None
    except OSError:
        return None


def check_generated(a: Audit) -> CheckResult:
    r = CheckResult("generated-freshness")
    renderer = a.repo / ".github" / "render_cases.py"
    if not renderer.is_file():
        r.status = "error"
        r.error = ".github/render_cases.py 不存在"
        return r
    r.evaluated = 2
    with tempfile.TemporaryDirectory() as td:
        out_eval = Path(td) / "eval_cases"
        out_md = Path(td) / "casebook.md"
        p = subprocess.run(
            [sys.executable, str(renderer), "--cases", CASES_DIR,
             "--out-eval", str(out_eval), "--out-md", str(out_md)],
            capture_output=True, text=True, cwd=str(a.repo), timeout=300,
        )
        if p.returncode != 0:
            r.status = "error"
            r.error = f"重渲染失败：{(p.stderr or p.stdout).strip()[:400]}"
            return r
        renewed_eval = _read_artifact_text(Path(td), "eval_cases")
        if renewed_eval is None:
            r.status = "error"
            r.error = "重渲染没有产出 eval_cases/ 目录（渲染器形态变了？）"
            return r
        renewed_md = out_md.read_text(encoding="utf-8")

    absent: list[str] = []
    for rel, renewed in ((GEN_EVAL, renewed_eval), (GEN_MD, renewed_md)):
        committed = _read_artifact_text(a.repo, rel)
        if committed is None:
            # 出库形态（issue #8167 P1-1）：这两个产物**不入库**（100% 可从 `.github/cases/**`
            # 重建）⇒「树里没有它们」是**预期形态**，不是 finding。但这**不是免检**：判定本体
            # 收敛到唯一实现 `scripts/generated_artifacts_freshness.py`（pr-check 的
            # `Generate + verify case artifacts` / main 侧守护腿 / verify-all 的 cases 面门禁
            # 三处都调它，判「没被塞回 git + 渲染可复现 + 落盘副本最新」）。
            absent.append(rel)
            continue
        if committed != renewed:
            r.findings.append(Finding(
                f"{rel}|diverged",
                f"{rel} 与 `render_cases.py` 重渲染结果不一致 —— 改了 `.github/cases/` 但没提交生成物"
                f"（读的人看到的是旧快照）"))

    # 字段级新鲜度：**渲染器静默丢字段**是最隐蔽的陈旧快照形态。
    # 用 `pre_clean`（运行期复位声明）做哨兵：源里有，渲染结果里必须有。
    cases_yaml = _load_cases_yaml()      # 用例文件的**唯一严格 loader**（与渲染腿同一处，#5151）

    src_has_preclean = 0
    for f in sorted((a.repo / CASES_DIR).glob("*.yml")):
        d = cases_yaml.load_document(f)
        for c in d.get("cases") or []:
            if c.get("pre_clean"):
                src_has_preclean += 1
    if src_has_preclean and "pre_clean" not in renewed_eval:
        r.findings.append(Finding(
            "render-drops-pre_clean",
            f"用例库有 {src_has_preclean} 条 `pre_clean`，但渲染出的 {GEN_EVAL} 不含该字段"
            f"（派生视图丢了运行期复位声明 = 结构性陈旧快照）"))
    if len(absent) == 2:
        # 全部不在树里 ⇒ 本探面**没有「提交版」这个判定对象**（具名声明，不是静默跳过）
        r.status = "not_applicable"
        r.na_subject = f"生成物新鲜度（{GEN_EVAL} / {GEN_MD}）"
        r.na_reason = "两个生成物**不入库**（issue #8167 P1-1 的出库形态）⇒ 本探面没有「提交版」可比对"
        r.na_remedy = ("判定本体 = `scripts/generated_artifacts_freshness.py`（pr-check、main 侧守护腿、"
                       "verify-all 三处调用）；本探面只保留「在场即必须最新」这一半")
        r.notes.append("出库形态：两个生成物未落盘，判定由唯一实现承担（见 na_remedy）")
    elif absent:
        r.notes.append(f"以下生成物未落盘（出库形态的预期）：{'、'.join(absent)}")
    r.notes.append(f"用例库含 pre_clean 的用例：{src_has_preclean} 条")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C4 引用新鲜度（I1：结论必须绑定可判定引用）
# ═══════════════════════════════════════════════════════════════════════════
REF_PATH = re.compile(
    r"(?<![\w/])([A-Za-z0-9_][A-Za-z0-9_./\-]*\.(?:py|yml|yaml|java|ts|tsx|js|md|sh|sql|json)):(\d+)"
)
REF_SHA_QUAL = re.compile(r"@[0-9a-f]{7,40}")
BARE_LINE = re.compile(r"第\s*\d+(?:\s*[-–~]\s*\d+)?\s*行")
PATH_TOKEN = re.compile(
    r"[`\s(（\[][A-Za-z0-9_][A-Za-z0-9_./\-]*\.(?:py|yml|yaml|java|ts|tsx|js|md|sh|sql)\b"
)
HISTORY_MARK = ("旧副本", "历史值", "当时", "彼时", "旧值", "废弃路径")

# 夹具声明标记：**测试里的红证夹具必须是一个"失效的引用"字面量**（否则红证不成立），
# 因此测试文件里的引用字面量按定义就不该受引用新鲜度约束。声明方式 = 文件里任意位置
# 出现下面这一行（**只对 `tests/**` 生效**，文档/workflow 里加它无效）——
# 这样"误红"的修法是显式声明而不是把判据砍掉（判据对文档面照旧）。
FIXTURE_MARKER = "# drift-audit: refs-are-fixtures"


def _in_surface(rel: str) -> bool:
    if any(rel.startswith(x) for x in REF_SURFACE_EXEMPT):
        return False
    return rel.startswith(REF_SURFACE)


def _iter_surface_files(a: Audit) -> list[str]:
    return [f for f in a.tracked() if _in_surface(f) and f.endswith(SCAN_EXTS)]


def check_refs(a: Audit) -> CheckResult:
    r = CheckResult("ref-freshness")
    base = a.base
    files = _iter_surface_files(a)
    r.evaluated = 0
    for rel in files:
        txt = a.read(rel)
        if txt is None:
            continue
        if rel.startswith("tests/") and FIXTURE_MARKER in txt:
            r.notes.append(f"{rel}: 声明了夹具标记 ⇒ 该文件的引用字面量不作判定（红证夹具按定义是失效引用）")
            continue
        for lineno, line in enumerate(txt.split("\n"), 1):
            sha_qual = bool(REF_SHA_QUAL.search(line))
            for m in REF_PATH.finditer(line):
                r.evaluated += 1
                ref_path, ref_line = m.group(1), int(m.group(2))
                # key 里**不出现 `路径:行号` 字面量**：`|` 分段。否则仅"提交一份基线"
                # 就会被别的 `path:NNN` 模式扫描（实证：case-trust 门禁的规则 G 扫 diff
                # 全部改动文件，把本基线的 key 判成悬空引用 ⇒ 本 PR 被别的门禁挡下）。
                key = f"{rel}|{ref_path}#{ref_line}"
                blocking = not _is_derived_view(rel)
                cand = a.resolve_ref_path(ref_path)
                if not cand:
                    r.findings.append(Finding(
                        f"{key}|dangling",
                        f"{rel} 第 {lineno} 行引用 `{ref_path}:{ref_line}`，但仓库里没有这个文件",
                        blocking))
                    continue
                if len(cand) > 1:
                    r.notes.append(f"[歧义] {rel}:{lineno} `{ref_path}` 命中 {len(cand)} 个文件：{cand[:3]}")
                    continue
                target = cand[0]
                n = a.line_count(target, base)
                if n is not None and ref_line > n:
                    r.findings.append(Finding(
                        f"{key}|oor",
                        f"{rel} 第 {lineno} 行引用 `{ref_path}:{ref_line}`，但 {target} 在 {base} 上只有 {n} 行"
                        f"（**行越界 = 可证伪的失效引用**）",
                        blocking))
                    continue
                if not sha_qual:
                    r.findings.append(Finding(
                        f"{key}|bare",
                        f"{rel} 第 {lineno} 行 `{ref_path}:{ref_line}` 无 `@<sha>` 限定"
                        f"（活跃文件的裸行号几分钟就会失效 —— dev-flow §16.7『引用纪律』禁写 `path:NNN`）",
                        blocking))
            bare = BARE_LINE.search(line)
            if bare and PATH_TOKEN.search(line):
                r.evaluated += 1  # 计入判定面（否则"只写 `第 N 行`"的树会被判成空面）
            if bare and PATH_TOKEN.search(line) and not sha_qual \
                    and not any(h in line for h in HISTORY_MARK):
                key = f"{rel}|bare-line|{bare.group(0)}"
                r.findings.append(Finding(
                    key,
                    f"{rel} 第 {lineno} 行用裸行号 `{bare.group(0)}` 定位同行的文件，"
                    f"无 `@<sha>` 也无历史标记（改成符号/文本锚点，或写成 `第 N 行` + `@<sha>`）",
                    not _is_derived_view(rel)))
    r.notes.append(f"受管引用面 {len(files)} 个文件；判定引用 {r.evaluated} 处")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C5 可变引用计数（I2：身份不可变）
# ═══════════════════════════════════════════════════════════════════════════
MUTABLE_KEY = re.compile(r"(name|keyword|index|idx|ordinal|position|title|tag)", re.I)
MUTABLE_KEY_EXEMPT = {"order_no", "ticket_no", "phone", "id", "product_id", "customer_id"}
ORDINAL_VALUE = re.compile(r"(第\s*[一二三四五六七八九十0-9]+\s*[个条次款]|最新|最后一个|第一个|前一个)")

# 哪些字段是**定位位置**（用来找到被测对象）。用户输入里的名字/序号是合理表达，永不在此列。
LOCATOR_FIELDS: dict[str, set[str]] = {
    "pre_clean": {"type", "price"},          # 排除项：这些不是定位键
    "db_verify": {"fetch", "source", "checks"},
    "precondition": {"type"},
    "post_session": {"fetch", "agent_type", "checks"},
    "output_verify": {"tool", "action", "expect"},
    "amount_verify": {"tool", "checks"},
}


def _is_mutable(key: str, value: Any) -> bool:
    if key in TURN_ORDINAL_KEYS:
        return True  # `auto_select` / `_index:` 这类**结构化选择器**本身就是可变键
    if key in MUTABLE_KEY_EXEMPT:
        return False
    if MUTABLE_KEY.search(key):
        return True
    return isinstance(value, str) and bool(ORDINAL_VALUE.search(value))


# 「回合指令」里的**结构化选择器**：`auto_select: true` = 点第一项（序数类定位）。
# ⚠️ 它常写在 `user_inputs` 列表里，与用户说的话**混在同一个列表**——
# 但两者性质完全不同：用户说「第一个」是**表达方式**（合理），
# `auto_select: true` 是**结构化定位指令**（点"首项"，无卡时还会退化成发字面量「第一个」）。
# dev-flow §18.3 明确把 `auto_select` 归入序数类禁止项（实证 #3160 / #2991 / #3568）。
TURN_ORDINAL_KEYS = {"auto_select", "_index", "index", "idx", "position", "ordinal", "seq"}


def _iter_locators(case: dict) -> list[tuple[str, str, Any]]:
    """产出 (分量名, 键名, 值) —— 只取"定位被测对象"的位置。"""
    out: list[tuple[str, str, Any]] = []
    # 回合指令里的结构化选择器（`user_inputs` 的 dict 项；字符串项 = 用户原话，不计）
    for item in case.get("user_inputs") or []:
        if isinstance(item, dict):
            for k, val in item.items():
                if k in TURN_ORDINAL_KEYS and val not in (False, None, 0, ""):
                    out.append((f"turn.{k}", k, val))
    for fieldname, skip in LOCATOR_FIELDS.items():
        v = case.get(fieldname)
        if not v:
            continue
        # amount_verify 的唯一可变键是 product_name（选择订单行）
        items = v if isinstance(v, list) else [v]
        for it in items:
            if not isinstance(it, dict):
                continue
            for k, val in it.items():
                if k in skip or k.startswith("expect_") or k.startswith("forbidden_"):
                    continue
                if fieldname == "amount_verify" and k != "product_name":
                    continue
                out.append((f"{fieldname}.{k}", k, val))
    for ns in case.get("namespaces") or []:
        if isinstance(ns, str) and ":" in ns:
            k, val = ns.split(":", 1)
            out.append((f"namespaces.{k}", k, val))
    return out


def check_mutable_locators(a: Audit) -> CheckResult:
    r = CheckResult("mutable-locator")
    cases_yaml = _load_cases_yaml()      # 严格 loader 的单一真相源（与渲染腿同一处，#5151）

    cases_dir = a.repo / CASES_DIR
    per_key: dict[str, int] = {}
    per_case: dict[str, list[str]] = {}
    total_cases = 0
    try:
        docs = [(f, cases_yaml.load_document(f)) for f in sorted(cases_dir.glob("*.yml"))]
    except cases_yaml.CasesYamlError as e:
        # **判据不可判**（三态 `3`），**绝不是「发现数为 0」**：`findings` 为空**没有**"没有漂移"
        # 这个含义。不分开的后果（#5147 实测）：基线条目被下游读成"已归零"⇒ 报告写
        # 「基线归零未删 9（阻塞）」并**建议 `--regen-baseline`**，照做就凭一次解析错误**永久
        # 删掉 9 条合法豁免**。修法是**先修判据**，不是动基线。
        r.status = "error"
        r.error = ("用例源文件严格解析失败 ⇒ **本判据不可判**（三态 3，不得读成「发现数为 0」/ "
                   f"「没有漂移」）：{e}")
        return r
    for _f, d in docs:
        for c in d.get("cases") or []:
            total_cases += 1
            hits = [comp for comp, k, v in _iter_locators(c) if _is_mutable(k, v)]
            if hits:
                per_case[c.get("id", "?")] = hits
                for comp in hits:
                    per_key[comp] = per_key.get(comp, 0) + 1
    r.evaluated = total_cases
    if total_cases == 0:
        r.status = "error"
        r.error = f"{CASES_DIR} 下 0 条用例（判据面为空 = 护栏失效）"
        return r
    total = sum(per_key.values())
    r.notes.append(f"用例总数 {total_cases}；含可变定位键的用例 {len(per_case)} 条；"
                   f"定位位置合计 {total} 处（分量：{per_key}）")
    r.notes.append("**用户输入（user_inputs / data_checks 的自然语义）里的名字、序号不计**"
                   "—— 那是用户的表达方式，不是定位键")
    for comp, n in sorted(per_key.items()):
        r.findings.append(Finding(
            f"component|{comp}", f"{comp} 有 {n} 处用可变键定位被测对象"
            f"（用例自建唯一名 / 绑定 order_no 才能免疫，见契约 I2）"))
    if not per_key:
        r.notes.append("无任何可变定位键")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C6 无心跳的调度任务（I4）
# ═══════════════════════════════════════════════════════════════════════════
SCHED_LINE = re.compile(r"^\s*-?\s*cron:\s*['\"]?([^'\"\n]+)['\"]?", re.M)
PAUSED_SCHED = re.compile(r"^\s*#\s*(schedule:|-?\s*cron:)", re.M)

#: 停用登记的台账（issue #8197 上线审计 P1-03，2026-10-31）：
#: `# schedule:` 被注释的腿**凭什么**不算漂移 —— 必须是**具名登记 + 复查日期未过**，
#: 否则「注释里停了」就只是从「没人看得见」搬到了「基线放行」里（同一个静默，换了个位置）。
#: 🔴 方向是 **fail-closed**：台账读不到 / 条目形态不对 / 日期缺 ⇒ 照旧报 `|paused` 一族的 finding
#: （**不许**因为「读不到台账」就给停用放行）。
PAUSED_LEDGER_REL = Path("tests") / "unit_ci_workflows" / "paused_schedule_ledger.json"


def _iso_date(raw: object) -> date | None:
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def load_paused_registry(repo: Path) -> dict[str, dict]:
    """→ {workflow 文件名: 台账条目}；读不到 / 形态不对 ⇒ **空表**（= 全部照旧判漂移，fail-closed）。"""
    try:
        data = json.loads((Path(repo) / PAUSED_LEDGER_REL).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    entries = data.get("entries") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        return {}
    out: dict[str, dict] = {}
    for entry in entries:
        if isinstance(entry, dict) and str(entry.get("file") or "").strip():
            out[str(entry["file"]).strip()] = entry
    return out


def paused_finding_for(name: str, entry: dict | None, today: date) -> tuple[str, str] | None:
    """停用腿的**单一判定**（`check_heartbeat` 与判据都调它，不各写一份）。

    → `(finding key, detail)`；**`None`** = 已具名登记且复查日期未过（不算漂移，由调用方以 note 报出）。
    """
    if not isinstance(entry, dict):
        return (
            f"{name}|paused",
            f"{name} 的 `schedule:` 被**注释停用** —— 冻结的调度是「陈旧」最喜欢的藏身处："
            f"没有任何心跳会响，也没有任何红会因为停摆而红",
        )
    issue = entry.get("reason_issue", "?")
    due_raw = str(entry.get("review_due") or "").strip()
    due = _iso_date(due_raw)
    if due is not None and today <= due:
        return None
    return (
        f"{name}|paused-expired",
        f"{name} 的停用登记**已过复查日期**（review_due={due_raw or '(缺)'}，issue #{issue}）—— "
        f"停用缺口不许永久静默：按台账 `restart_conditions` 恢复，或复查后顺延 `review_due`"
        f"（步骤见 docs/testing/paused-schedules.md）",
    )

# ── 心跳阈值：**声明周期** vs **GitHub 实际投递**（结构性误红的根因，issue #3951）─────────
# 事实（现取，命令见 `docs/wiki/truth-source-contract.md` §1 I4-b）：GitHub 对本仓**分钟级**
# cron（`*/N`，N < 60）的投递被节流 —— 实测 `flaky-ledger-reconcile.yml` 的 schedule run 间隔
# **5h08m / 5h44m**（2026-09-25）。⇒ 拿「3 × 声明周期」（`*/20` ⇒ **1h**）当阈值
# **结构性不可达** = 误红（`migao-acceptance`：误红即坏断言；它也正是 #3951 定时腿恒红的第二成因）。
#
# 修法 = 把「最坏投递间隔」做成**登记值**，判据读它（**不点名任何 workflow、不写死文件名**）：
#   登记形态 = workflow 头部一行 `# drift-audit: minute-cron-throttle-minutes = <N>`；
#   有效周期 = max(声明周期, 登记值) ⇒ 阈值仍是 3×有效周期。
# ⚠️ **只许收紧的那一半**：登记缺失 / 两处取值冲突 ⇒ **不放松**（照旧按 3×声明周期判，并在
# 报告里点名"节流上界未登记"）—— 摘掉登记会立刻在报告里说话，不会静默变成永久免检。
HEARTBEAT_THROTTLE_DECL = re.compile(
    r"drift-audit:\s*minute-cron-throttle-minutes\s*=\s*(\d+)")
#: 声明周期 < 本值的 cron 归「**分钟级**」（= 会被 GitHub 节流的那一类）
MINUTE_CRON_PERIOD_MAX = 60


def _period_minutes(cron: str) -> int | None:
    parts = cron.split()
    if len(parts) != 5:
        return None
    mi, ho, dom, mon, dow = parts
    if mi.startswith("*/") and ho == "*" and dom == "*":
        return int(mi[2:])
    if mi.isdigit() and ho == "*":
        return 60
    if mi.isdigit() and ho.isdigit():
        if dom == "*" and mon == "*" and dow == "*":
            return 1440
        if dom.startswith("*/") and mon == "*" and dow == "*":
            return int(dom[2:]) * 1440
        if dom.isdigit() and mon == "*" and dow == "*":
            return 30 * 1440
        if dom == "*" and mon == "*" and dow.isdigit():
            return 7 * 1440
    return None


def _fmt_age(td: timedelta) -> str:
    """阈值 / 时长的**人读**形态（< 2 天按小时）—— 「阈值 0 天」会让判红无法归因。"""
    return f"{td.total_seconds() / 3600:.1f} 小时" if td < timedelta(days=2) else f"{td.days} 天"


def _declared_throttle_minutes(heads: list[tuple[str, str]]) -> tuple[int | None, str]:
    """读**登记的**「分钟级 cron 最坏投递间隔」（单一来源 = workflow 头部的 `drift-audit:` 标记行）。

    · 恰好一处登记 ⇒ `(N, "")`；
    · 一处都没有 ⇒ `(None, "未登记")`；
    · 多处且取值不一致 ⇒ `(None, "登记冲突（…）")`。

    为什么是**登记值**而不是代码里的常量：节流是 **GitHub 的行为**（会变），判据只该回答
    「拿什么当有效周期」。登记值一改，判定跟着改；摘掉登记 ⇒ 立刻恢复"结构性误红"并在报告里
    点名 —— 这是本机制**只许收紧**的那一半（对比 `Finding.always` 的同类设计）。
    """
    found: list[tuple[str, int]] = []
    for name, head in heads:
        m = HEARTBEAT_THROTTLE_DECL.search(head)
        if m:
            found.append((name, int(m.group(1))))
    if not found:
        return None, "未登记"
    if len({v for _, v in found}) > 1:
        return None, "登记冲突（" + " / ".join(f"{n}={v}" for n, v in found) + "）"
    return found[0][1], ""


def _effective_period(period: int | None, throttle: int | None,
                      problem: str) -> tuple[int | None, str]:
    """分钟级 cron 的**有效周期** + 写进报告的一句说明（`(周期, 说明)`；其余情况说明为空）。

    · 非分钟级（或周期不可解析）⇒ 原样返回，判定口径**一个字不变**；
    · 分钟级 + 有登记 ⇒ `max(声明周期, 登记值)`（登记值是"最坏投递间隔"，故取 max）；
    · 分钟级 + 无登记 / 冲突 ⇒ **不放松**，只加一句归因说明（红得可解释、可修）。
    """
    if not period or period >= MINUTE_CRON_PERIOD_MAX:
        return period, ""
    if throttle:
        return max(period, throttle), (
            f"（分钟级 cron 被 GitHub 节流：声明 {period}min 不可达 ⇒ 按登记的**最坏投递间隔** "
            f"{throttle}min 当有效周期）")
    return period, (
        f"（分钟级 cron 的节流上界**{problem}** ⇒ 只按 3×声明周期判 —— **结构性误红的来源**；"
        f"登记形态 = workflow 头部 `# drift-audit: minute-cron-throttle-minutes = <N>`）")


def _gh_runs(a: Audit, workflow: str, limit: int = 40) -> list[dict] | None:
    """返回 run 列表；不可达 ⇒ None（**降级为未知，不假装通过**）。

    `progress` 用**单次** `gh run list`（不带 `--workflow`）会把历史压成窗口 ——
    低频调度（月任务）会被挤出窗口而误判『从未跑过』，所以必须逐 workflow 取；
    逐次串行实测 ~11 × 3s 撞 60s 超时 ⇒ 用线程池并发（判据不变，只改取数方式）。
    """
    if a.gh_fixture is not None:
        try:
            data = json.loads(a.gh_fixture.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        return data.get(workflow)
    if a.offline or not shutil.which("gh"):
        return None
    try:
        p = subprocess.run(
            ["gh", "run", "list", f"--workflow={workflow}", f"--limit={limit}",
             "--json", "status,conclusion,createdAt,displayTitle"],
            capture_output=True, text=True, timeout=90,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if p.returncode != 0:
        return None
    try:
        return json.loads(p.stdout)
    except json.JSONDecodeError:
        return None


def _parse_ts(s: str) -> datetime | None:
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None


#: workflow 头部第一处 `name: <值>`（`heads` 里的正文已按 `\njobs:` 切过头）。
_WF_NAME_LINE = re.compile(r"^name:\s*(.+?)\s*$", re.M)


def _host_workflow_file(a: Audit, heads: list[tuple[str, str]]) -> str | None:
    """把**宿主 workflow 的名字**映射回**文件名**（issue #5743）——`check_heartbeat`
    遍历的是文件名（`f.name`），而 `GITHUB_WORKFLOW` 在 Actions 里是 workflow 的 **`name:`**。

    🔴 这个映射就是本单的接线点：不映射就等于"排除逻辑存在但永远不生效"（还是自锁）。
    反查而不是登记（**不许新造第二份工作流清单** —— 两处口径必然各自漂移）：
    · 先按文件名匹配（本地 / 夹具直接用文件名，无需造 `name:` 常量）；
    · 再按该文件头部 `name:` **逐字**匹配（CI 的实际取值形态）。
    返回 `None` = 名字**读了**但在这个仓里**指向不到任何 workflow**（调用方必须出声，见 `host-unmapped`）。
    """
    want = (a.host_workflow or "").strip()
    if not want:
        return None
    if want in {name for name, _ in heads}:
        return want
    for name, head in heads:
        m = _WF_NAME_LINE.search(head)
        if m and m.group(1).strip() == want:
            return name
    return None


def check_heartbeat(a: Audit) -> CheckResult:
    r = CheckResult("heartbeat")
    wf_dir = a.repo / ".github" / "workflows"
    scheduled: list[tuple[str, list[str]]] = []
    paused: list[str] = []
    heads: list[tuple[str, str]] = []
    for f in sorted(wf_dir.glob("*.yml")):
        txt = f.read_text(encoding="utf-8", errors="ignore")
        head = txt.split("\njobs:")[0]
        heads.append((f.name, head))
        crons = SCHED_LINE.findall(head)
        if crons:
            scheduled.append((f.name, [c.strip() for c in crons]))
        elif PAUSED_SCHED.search(txt):
            paused.append(f.name)
    # ── 自身排除（issue #5743）：一个调度任务**不得用自己的心跳给自己判红** ───────────
    # 病根：本腿连续失败 > 阈值 ⇒「本腿最近没有成功」这条 finding 恰恰由本腿自己产出，
    # 而本腿**要成功就得先没有 finding** ⇒ 鸡生蛋 ⇒ **永久红**（实测连红 9 天）。
    # 这不是放宽判据：去掉的只是**自指**那一条，外部承接面一个字没动 ——
    # `mechanism-liveness.yml` 的看门人（本腿的 `MECHANISM-LIVENESS mech=drift-audit` 注解
    # 就在它的判定面里）+ drift-audit 定时腿自己开的 P1 值班认领单。
    # 🔴 边界（照实登记，勿读成"已覆盖"）：排除自身后，「本腿跑着但一直红」**不再由本腿自报**。
    # 三态（别再合并，实测踩过一次）：`_host_from_arg`（CLI 给了没有）与 `host_workflow`
    # （值本身，空串 = 本次没有宿主）共同决定下面走哪一支 ——
    #   · 环境也没设、CLI 也没给 ⇒ **取不到** ⇒ `host-unknown` 出声（**不静默**，记 `unknown`）；
    #   · 值指向不到文件（含"给了个非空名字但本仓没这个 workflow"）⇒ `host-unmapped` 出声
    #     （**同一处置**：记 `unknown` —— 无从排除时不假装排过）。
    host_file = _host_workflow_file(a, heads)
    host_unknown = not a._host_from_arg and not (a.host_workflow or "").strip()
    if host_unknown:
        # 取不到 ⇒ **不静默**（静默 = 退回自锁）。记 `unknown`：本判据"是不是每个调度任务
        # 都有人看着"这件事本轮**没读出结论**（`--fail-on-unknown` 时折 `3`），
        # 免得"没排除"长得像"已排除"。CI（Actions 自动注入 `GITHUB_WORKFLOW`）取得到
        # ⇒ 本分支在定时腿上是**不可达**路径；本地纯审计要它闭嘴就显式传
        # `--host-workflow ''`（= 本次没有宿主）。
        r.status = "unknown"
        r.notes.append(
            f"**宿主 workflow 未知**（{HOST_WORKFLOW_ENV} 未设定）⇒ **自身排除本轮不生效**"
            f"（`host-unknown`，**不等于**『没有要排除的』）—— 本判据本轮**没读出结论**；"
            f"要声明『本次没有宿主』请显式传 `--host-workflow ''`")
    elif host_file is None and (a.host_workflow or "").strip():
        # 值**读了**但指向不到任何文件（改名 / 删除 / 宿主名与本仓不同源）。与 `host-unknown`
        # **同一处置**（记 `unknown`）：无从排除 ⇒ 不假装排过，也不静默当成"没有要排除的"。
        r.status = "unknown"
        r.notes.append(
            f"宿主 workflow `{a.host_workflow}` 在本仓 `.github/workflows/` 里**指向不到任何文件** ⇒ "
            f"**无从排除**（`host-unmapped`：可能它已被改名/删除，或宿主名与本仓不同源）"
            f"—— 按未知处理，**不得**当成通过")
    elif host_file not in {name for name, _ in scheduled}:
        r.notes.append(
            f"宿主 workflow `{a.host_workflow}`（`{host_file}`）**不是**用 `schedule:` 的工作流 ⇒ "
            f"本次没有可排除的自身心跳条目")
    throttle, throttle_problem = _declared_throttle_minutes(heads)
    if throttle and not any(p and p < MINUTE_CRON_PERIOD_MAX for _, crons in scheduled
                            for p in (_period_minutes(c) for c in crons)):
        r.notes.append(f"登记的分钟级 cron 节流上界 {throttle}min **本轮没用上**（判据面里没有分钟级 "
                       f"cron）⇒ 该登记可以撤掉（豁免台账只许缩短）")
    # `r.evaluated` 在下面算出 `pending` 后按**真正判定的**工作流数赋值：
    # 自身排除 / pending-merge 不是判定面（旧实现用 len(scheduled) 会在自身排除后
    # 让「全部未知」永远差 1 个 ⇒ gh 全不可达时把真实基线误判成「归零未删」）。
    # ── 停用腿：**登记后才能不算漂移**（issue #8197 P1-03）─────────────────────────
    # 改前（2026-10-31 审计）：两条腿 `# schedule:` 停了 55 天，drift 只报 `<wf>|paused`，
    # 而该 key 早在 `scripts/drift_audit_baseline.json` 里被**基线放行** ⇒ 报告里也看不到
    # （「注释里停了、无人知道」的第二种形态）。现在：台账登记且未过复查日期 ⇒ 只出 note；
    # 过期 / 未登记 ⇒ 出 finding（过期的 key 不在基线里 ⇒ 真红）。
    today = a.now.date()
    registry = load_paused_registry(a.repo)
    for name in paused:
        decision = paused_finding_for(name, registry.get(name), today)
        if decision is None:
            entry = registry.get(name) or {}
            r.notes.append(
                f"`{name}` 的 `schedule:` 已停用且**已具名登记**"
                f"（issue #{entry.get('reason_issue', '?')}，复查日期 {entry.get('review_due', '?')}）"
                f"⇒ 不算漂移；**过期未复查** ⇒ `{name}|paused-expired` 判红")
            continue
        r.findings.append(Finding(decision[0], decision[1]))
    if not scheduled and not paused:
        r.status = "error"
        r.error = "仓里没有任何 `schedule:` 工作流（判据面为空 = 护栏失效）"
        return r

    unknown: list[str] = []
    # 本 PR **新增**的 workflow 在合并前 `gh run list --workflow=<file>` 必然解析不到
    # （`gh` 只认默认分支上的 workflow 文件）⇒ 记 `pending-merge` 备注，**不当成漂移**
    # （否则"监控自己"会在首次合并前后自造假红）。合并后它落到 main，判定自动生效。
    base_ok = a.git_ok("rev-parse", "--verify", f"{a.base}^{{commit}}")
    if not base_ok:
        r.notes.append(f"**基准 {a.base} 不可解析**（浅检出？）⇒ 无法判定哪些 workflow 是"
                       f"本 PR 新增的；本次跳过 pending-merge 规则（**不等于通过**）")
    pending = ({name for name in (n for n, _ in scheduled)
                if not a.exists_at(f".github/workflows/{name}", a.base)} if base_ok else set())
    # 🔴 判定面分母 = **本轮真正判定的**工作流：自身排除（host-self）与 pending-merge
    # 都没被判定，不能算进「全部未知」的分母。2026-12-05 实测：18 个调度工作流里
    # drift-audit.yml 被自身排除、17 个 gh 不可达 ⇒ 旧判据 17 != 18 ⇒ 状态停在 ok，
    # 于是 `fixture-record.yml|never-succeeded` 被读成「已归零未删」（假红），
    # 而它其实从未成功过（近 4 次全 failure）。分组见 issue #9368。
    judged = [name for name, _ in scheduled if name != host_file and name not in pending]
    r.evaluated = len(judged) + len(paused)
    from concurrent.futures import ThreadPoolExecutor
    workers = 1 if (a.offline or a.gh_fixture) else min(8, max(1, len(scheduled)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        fetched = list(pool.map(lambda n: _gh_runs(a, n), [n for n, _ in scheduled]))
    for (name, crons), runs in zip(scheduled, fetched):
        if host_file is not None and name == host_file:
            # 🔴 自身排除（issue #5743）：本腿**不得**用自己的心跳给自己判红。
            # 与下面那条 `pending`（**本 PR 新增**的 workflow）**语义不同，故不合并**：
            # · `pending` = 它在基准上**还不存在**（`gh run list --workflow` 在合并前解析不到
            #   ⇒ 拿"还没跑"当"零成功"会是首次上线时的自指假红）——**合并后自动生效**；
            # · 自身排除 = 它**一直存在**、也一直会被判，但判定者与被执行者是同一个 ⇒
            #   自指判据（鸡生蛋）⇒ **永久红**，且永远不会"自动生效"。
            # 两条路径都保留各自的**具名**备注，不互相冒名。
            r.notes.append(
                f"{name}: **自身排除**（`host-self`：本 workflow 正是正在执行本审计的那一个，"
                f"来源 `{HOST_WORKFLOW_ENV}` / `--host-workflow`）⇒ 它的心跳**不由本腿自判**；"
                f"承接面 = `mechanism-liveness.yml` 的看门人（`mech=drift-audit` 存活读数）"
                f"+ 本腿定时失败的 P1 值班单（**排除自身 ≠ 没人看这条腿**）")
            continue
        if name in pending:
            # 本 PR 新增的 workflow：`gh` 只认默认分支上的 workflow 文件，且它**自己的
            # 这次 run**（in_progress）会被 `gh run list` 看到 ⇒ 不能拿"自己的未完成"
            # 当"零成功"（首次上线时该 workflow 就是自己的心跳证据 = 自指假红）。
            r.notes.append(f"{name}: 本 PR 新增的 workflow（{a.base} 上不存在）⇒ "
                           f"**合并后才纳入心跳判定**（pending-merge）")
            continue
        if runs is None:
            unknown.append(name)
            r.notes.append(f"{name}: gh 不可达 ⇒ **未知**（不等同于通过）")
            continue
        if not runs:
            r.findings.append(Finding(f"{name}|never-ran", f"{name} 有 schedule 但**从未跑过**"))
            continue
        succ = [t for t in (_parse_ts(x.get("createdAt", "")) for x in runs
                            if x.get("conclusion") == "success") if t]
        period = min([p for p in (_period_minutes(c) for c in crons) if p] or [0]) or None
        eff, throttle_note = _effective_period(period, throttle, throttle_problem)
        if not succ:
            last = _parse_ts(runs[0].get("createdAt", ""))
            age = (a.now - last).days if last else "?"
            r.findings.append(Finding(
                f"{name}|never-succeeded",
                f"{name} 近 {len(runs)} 次运行**零成功**（最近一次 {runs[0].get('createdAt','?')} "
                f"→ {runs[0].get('conclusion')}，约 {age} 天前）—— 停在「一直在失败」的状态"
                f"却没有任何机制因它不心跳而红"))
            continue
        age = a.now - max(succ)
        threshold = timedelta(minutes=eff * 3) if eff else timedelta(days=3)
        if eff and eff >= 1440:
            threshold = timedelta(minutes=eff + 2 * 1440)
        r.notes.append(f"{name}: 周期 {period}min{throttle_note}，最近成功 {max(succ).date()}"
                       f"（{_fmt_age(age)}前），阈值 {_fmt_age(threshold)}")
        if age > threshold:
            r.findings.append(Finding(
                f"{name}|stale",
                f"{name} 最近成功在 {_fmt_age(age)}前（周期 {period}min{throttle_note}，"
                f"阈值 {_fmt_age(threshold)}）—— 调度还挂着但已经不产出"))
    if judged and unknown and len(unknown) == len(judged):
        # 全部**被判定**的调度工作流都未知 ⇒ 心跳判定整体不可用，必须显式标注
        # （`--fail-on-unknown` 时按未知=坏处理）。分母不含自身排除 / pending-merge：
        # 它们本来就没被判定，算进去会让「全部未知」永远不成立（2026-12-05 实测假红）。
        r.status = "unknown"
        r.notes.append(f"**全部 {len(unknown)} 个被判定**的调度工作流心跳都是未知（gh 不可达）"
                       f" —— 本项整体不构成结论（自身排除 / pending-merge 不计，判定面 {len(judged)} 个）")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# C7 退化守卫（meta：护栏自身纳入 L0）
# ═══════════════════════════════════════════════════════════════════════════
def _surface_ext_census(a: Audit) -> dict[str, int]:
    """受管引用面里**真实存在**的文件类型 → 文件数（反推，不硬编码）。

    这是「扫描面漏一类」这条缺陷的判据源：表（`SCAN_EXTS`）与**现实**（仓库里真有什么）
    对账，而不是与人对表的记忆对账。
    """
    out: dict[str, int] = {}
    for f in a.tracked():
        if not _in_surface(f):
            continue
        ext = os.path.splitext(f)[1]
        out[ext] = out.get(ext, 0) + 1
    return out


def check_regression_guard(a: Audit) -> CheckResult:
    r = CheckResult("regression-guard")
    r.evaluated = len(CHECKS)
    # 扫描面 ⇄ 受管面的**类型对账**（#4708）：受管面里有一类文件没被扫描 ⇒ 整类永久免检。
    census = _surface_ext_census(a)
    for ext, n in sorted(census.items()):
        if ext in SCAN_EXTS or ext in SCAN_EXT_NOT_JUDGED:
            continue
        r.findings.append(Finding(
            f"ext-not-scanned|{ext or '<无扩展名>'}",
            f"受管引用面里有 {n} 个 `{ext or '无扩展名'}` 文件，但它**不在扫描面**里 ⇒ 这一整类"
            f"文件里的裸行号/移动靶引用**永久免检**（#4708 的确切形态：`.sql` 漏了 ⇒ 迁移里的"
            f"无 `@<sha>` 引用整类不被判）。处置二选一：加进 `SCAN_EXTS`（并补红证），或在"
            f"`SCAN_EXT_NOT_JUDGED` 里登记**理由**（为什么它不是契约引用载体）"))
    r.notes.append("受管面文件类型：" + str(
        {(k or "<无扩展名>"): v for k, v in sorted(census.items())}))
    if not CHECKS:
        r.status = "error"
        r.error = "判据集合为空 —— 审计退化成了空跑"
        return r
    for c in CHECKS:
        if not c.judgment.strip() or not c.remedy.strip():
            r.findings.append(Finding(
                f"{c.id}|missing-contract",
                f"判据 {c.id} 缺『判定方式』或『违反后的处置』—— 契约文档第 4 列不许留空"))
        if c.min_evaluated < 1:
            r.findings.append(Finding(f"{c.id}|empty-surface",
                                      f"判据 {c.id} 允许判定面为 0（空集恒真 = 空断言）"))
    r.notes.append(f"判据集合：{[c.id for c in CHECKS]}")
    r.notes.append(f"未实装登记：{[u['id'] for u in unimplemented_entries(a.repo)]}")
    return r


# ═══════════════════════════════════════════════════════════════════════════
# 判据集合（护栏清单：每条必须写清判定方式与违反后的处置）
# ═══════════════════════════════════════════════════════════════════════════
CHECKS: list[Check] = [
    Check(
        id="skill-anchor", invariant="I1/I4",
        title="技能活锚新鲜度",
        judgment="逐技能比较**预设语料**（S4 / issue #6020 起：本仓 `.agent-presets/**` → 预设仓镜像 / "
                 "git 基线，见 `preset_root()`）的 `version:` + 逐字节 sha256 + 活锚仓库落后 "
                 "`origin/main` 的提交数；活锚不存在 ⇒ 未知（不判通过）；语料取不到 ⇒ 未知（未跑 ≠ 通过）。",
        remedy="跑 `./scripts/preset-anchor-refresh.sh`（刷新预设仓镜像）后重载技能；"
               "活锚落后时先 `git -C <活锚仓库> pull`。",
        fn=check_skill_anchor, min_evaluated=1,
    ),
    Check(
        id="preset-monotonic", invariant="I1",
        title="预设版本单调性（技能版本不得降级）",
        judgment="对**预设语料**（S4 / issue #6020 起：预设仓镜像 / 本仓 git 基线，见 `preset_root()`；"
                 "夹具仓自带 `.agent-presets/` 时就用它）的 `skills/*/SKILL.md` 比 `version:`："
                 "**下降 ⇒ 红**（不许存量放行）；**同版本但内容不同 ⇒ 红**（那是分叉）；上升或相同且内容一致 ⇒ 绿。"
                 "参照物取**与语料同源**的上一版（镜像落后时拿业务仓 main 当参照会读出假「版本下降」）。",
        remedy="改预设到**预设仓**提 PR（`zhaokai-mgzn/migao-agent-presets`）；合并后跑 "
               "`./scripts/preset-anchor-refresh.sh` 让活锚镜像跟上。",
        fn=check_preset_monotonic, min_evaluated=1,
    ),
    Check(
        id="sync-copy", invariant="I1",
        title="同步副本 diff",
        judgment="（副本对象已迁 GitHub wiki；存在时）`docs/wiki/DEV-FLOW.md` 声明的『当前版本』必须等于**权威源**（S4 / issue #6020 起 = "
                 "预设仓的 `skills/migao-dev-flow/SKILL.md`，经 `preset_root()` 解析）的 `version:`；"
                 "声明的权威源路径必须在位（预设仓内的相对路径也算在位）；副本不得有权威源没有的章节；"
                 "共有章节归一化后不同的**条数**与基线比较。",
        remedy="改流程**先改技能**再同步副本（副本自称『两份不一致时按技能执行』，但读者不会去比）；"
               "同步后 `--regen-baseline --reason`，并在 PR 里说明销账项。",
        fn=check_sync_copy, min_evaluated=3,
    ),
    Check(
        id="generated-freshness", invariant="I1",
        title="生成物新鲜度（派生视图重生成 diff）",
        judgment="重跑 `.github/render_cases.py` 后与提交的 `eval_cases/`（逐模块）/ `mibao-verification-cases.md` "
                 "逐字节比较；并断言用例库里的 `pre_clean` 字段在渲染结果里存在（渲染器静默丢字段）。",
        remedy="以 `.github/cases/` 为唯一源重渲染并提交生成物：`python3 .github/render_cases.py "
               "--cases .github/cases --out-eval tests/agent_eval/eval_cases "
               "--out-md docs/testing/mibao-verification-cases.md`；**不要手改生成物**。",
        fn=check_generated, min_evaluated=2,
    ),
    Check(
        id="ref-freshness", invariant="I1",
        title="引用新鲜度",
        judgment="受管引用面上每个 `path:NNN`：路径必须能解析（否则悬空）、行号不得超过目标文件行数"
                 "（否则越界）、且必须带 `@<sha>` 限定（否则裸行号）；带文件名的 `第 N 行` 同理。"
                 "派生视图（生成物）只报告不阻塞（违规归因到源面）。",
        remedy="把 `path:NNN` 改成**符号/文本锚点**（首选）或 `第 N 行` + `@<sha>`（限定值）；"
               "越界引用直接删掉行号只留符号（见 dev-flow §16.7『引用纪律』）。"
               "**例外**：若该字面量是**测试的红证夹具**（按定义必须是失效引用），"
               f"在 `tests/**` 文件里加一行 `{FIXTURE_MARKER}` 显式声明即可 —— "
               "**不要**为此放宽判据。",
        fn=check_refs, min_evaluated=1,
    ),
    Check(
        id="mutable-locator", invariant="I2",
        title="可变引用计数（用例层）",
        judgment="统计 `pre_clean` / `db_verify` / `precondition` / `post_session` / `output_verify` / "
                 "`amount_verify` / `namespaces` 里用**名字 / 序号 / 位置**定位被测对象的条数，"
                 "输出分量与总量并与基线比较。**用户输入里的名字/序号不计**（那是用户的表达方式）。",
        remedy="改用不可变标识：用例自建唯一名（含随机后缀）或绑定 `order_no`/`phone`/自建 id；"
               "`db_verify` 按 name 取首条会被同名种子商品顶替（实证 PR-019）。",
        fn=check_mutable_locators, min_evaluated=1,
    ),
    Check(
        id="heartbeat", invariant="I4",
        title="无心跳的调度任务",
        judgment="列出所有用 `schedule:` 的 workflow（含**被注释停用**的），比对最后一次**成功**运行的时间"
                 "与 cron 周期推出的阈值；零成功 / 从未跑过 / 超过阈值 ⇒ 漂移。"
                 "**正在执行本审计的那个 workflow 自身不算**（`GITHUB_WORKFLOW` / `--host-workflow` ⇒ "
                 "自身排除，issue #5743：自指判据 = 鸡生蛋 = 永久自锁；取不到宿主名 ⇒ 判『未知』，"
                 "**不静默视同没有要排除的**）；"
                 "`gh` 不可达 ⇒ 该项记『未知』，**不假装通过**；**分钟级** cron（声明周期 < 60min）"
                 "的阈值按**登记的**最坏投递间隔取有效周期（workflow 头部 "
                 "`# drift-audit: minute-cron-throttle-minutes = <N>`）—— GitHub 对分钟级 cron 的"
                 "实测节流会让「3×声明周期」结构性不可达（误红，issue #3951）；登记缺失/冲突 ⇒ "
                 "**不放松**（照旧按 3×声明周期判并在报告里点名）。",
        remedy="先看最近一次失败 job 日志定位根因；确因环境波动则修稳定再恢复 `schedule:`，"
               "不要长期挂着不产出的调度（停摆不会自己变红）。**本腿自己**的停摆由 "
               "`mechanism-liveness.yml` 的看门人与本腿的 P1 值班单承接（自指判据不能自报）。",
        fn=check_heartbeat, network=True, min_evaluated=1,
    ),
    Check(
        id="regression-guard", invariant="meta",
        title="退化守卫（护栏自身）",
        judgment="判据集合不得为空；每条判据必须写清判定方式与违反后的处置；每条判据的判定面不得为 0；"
                 "受管引用面里**真实存在**的文件类型必须都在扫描面内（或在『有意不判』表里登记理由）"
                 "—— 漏一类 = 那一类永久免检（#4708 的形态）。**任一 ⇒ 红。**",
        remedy="补回判据 / 补 `judgment`+`remedy` / 新类型加进 `SCAN_EXTS`（并补红证）"
               "或在 `SCAN_EXT_NOT_JUDGED` 里登记理由 / 删掉基线里已归零的条目（`--regen-baseline`）。",
        fn=check_regression_guard, min_evaluated=1,
    ),
]
CHECK_BY_ID = {c.id: c for c in CHECKS}

# ── 未实装登记（**如实登记，不用恒真判断凑数**）──────────────────────────────
# ⚠️ `world-selfbuilt-namespace` 的覆盖率读数**现取、不写死**（#4759）：原先本文件与
#    `docs/wiki/truth-source-contract.md` §6 **各写一份**「289 条用例里只有 19 条」⇒ 两份
#    各自漂移（#4751 只改了文档侧）。现在由 `live_namespace_reading()` 从用例库**现取**，
#    与文档 §6 的复算命令**同一函数、同一口径**（`namespaces` **列表非空**，不是按字面 grep）。
_NAMESPACE_READING_SLOT = "@@namespace-reading@@"


def live_namespace_reading(repo: Path) -> tuple[int, int] | None:
    """现取『用例总数 / 声明 `namespaces` 的条数』—— **不写死**（#4759）。

    真值源 = 用例库本身（`.github/cases/*.yml`），经 `.github/render_cases.load_case_dicts`
    读取（按**路径**加载，同 `_load_gate_module`：不往 `sys.path` 里塞常驻条目）。
    取不到（夹具仓库没有 `.github/`、解析失败）⇒ `None` —— 调用方**不得编造读数**。
    """
    gh = repo / ".github"
    if not (gh / "render_cases.py").is_file() or not (gh / "cases").is_dir():
        return None
    added = str(gh) not in sys.path
    if added:
        sys.path.insert(0, str(gh))  # `render_cases` 内部 `from yaml_light import …` 是普通导入
    try:
        spec = importlib.util.spec_from_file_location("render_cases", gh / "render_cases.py")
        if spec is None or spec.loader is None:
            return None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        cases = mod.load_case_dicts(str(gh / "cases"))
    except Exception:  # noqa: BLE001 —— 读数取不到 ⇒ 退回「不写死」写法，绝不编造
        return None
    finally:
        if added and str(gh) in sys.path:
            sys.path.remove(str(gh))
    return len(cases), sum(1 for c in cases if c.get("namespaces"))


def unimplemented_entries(repo: Path) -> list[dict[str, str]]:
    """未实装登记：`UNIMPLEMENTED` 是**模板**，读数槽位由现场统计填充。"""
    reading = live_namespace_reading(repo)
    phrase = (
        f"**现取**（{reading[0]} 条用例 / 其中 {reading[1]} 条声明 `namespaces`；"
        "复算命令见 `docs/wiki/truth-source-contract.md` §6）"
        if reading else
        "**现取**（本仓库读不到 `.github/cases/` ⇒ 以 `docs/wiki/truth-source-contract.md` "
        "§6 的复算命令为准）"
    )
    out: list[dict[str, str]] = []
    for entry in UNIMPLEMENTED:
        entry = dict(entry)
        entry["why"] = entry["why"].replace(_NAMESPACE_READING_SLOT, phrase)
        out.append(entry)
    return out


UNIMPLEMENTED: list[dict[str, str]] = [
    {
        "id": "ref-semantic-hit",
        "invariant": "I1",
        "what": "引用的**语义**命中校验（`path:NNN` 指的那一行到底是不是被引用的东西）",
        "why": "唯一可机判的形态是『同行反引号锚点串必须出现在目标行』。2026-09-15 在 "
               "origin/main 受管引用面上实测：26 条带锚引用 **20 条误红**"
               "（多引用同行 / 锚点是另一条引用 / 锚点是整句散文）。"
               "按 migao-acceptance『误红即坏断言』，不做语义命中。",
        "missing": "需要引用方给出**结构化**的期望锚点（如 `path:NNN#symbol`），"
                   "或把引用改写成符号锚 —— 那是写法契约变更，属指令层（`.agent-presets/**`），本包不改。",
    },
    {
        "id": "read-at-main",
        "invariant": "I1",
        "what": "护栏 A 的**工具化 `read-at-main`**：把「只读核查一律读 `origin/main` 的 git 对象」"
                "做成**唯一入口**（一个可执行命令 / 一个纯函数），使『读了工作树』在工具层不可能发生",
        "why": "**全仓不存在**（`git grep -n read-at-main origin/main` ⇒ **0 命中**）。现存只有 "
               "`migao-dev-flow` §18.1 的**纪律**（只读核查一律 `git show origin/main:<path>`、"
               "禁 grep 工作树）与各人手里的裸 `git show` —— 纪律会失效，而**没有任何东西会因此变红**"
               "（#3843 的源码层返工正是这么来的：把落后十几个提交的工作树当真相，同一个符号两次都"
               "查不到）。本审计的 `Audit.read(rel, rev)` 是同一件事的**内部**形态（判据全走 `--base`），"
               "但它不是给人 / 给会话用的入口，也没有『核查必须走它』的消费方。",
        "missing": "① 一个可执行只读入口（脚本子命令 / 纯函数），把 `git show <base>:<path>` 固定下来 "
                   "（含 base 不可解析、路径不存在时的 fail-closed 形态）；② **消费方**：让『这次核查"
                   "读了工作树』可判 —— 没有消费方的声明只是又一纸纪律（`migao-dev-flow` §20 R5"
                   "『声明无消费』）。在此之前**照旧按纪律手工 `git show origin/main:<path>`**，"
                   "不冒充已覆盖。",
    },
    {
        "id": "hardcoded-count",
        "invariant": "I1",
        "what": "写死条数 / 写死版本随真值漂移的检测（『文档里写死的现值』与真值不一致）",
        "why": "**两个面分开登记（#5082）**。**已实装面** = **登记过**的易变现值位（workflow 数、业务工具数、"
               "Taro / Spring Boot / FastAPI / LangChain / LangGraph 版本、账本自述存量数的**生成器模板**）"
               "**一律不许写死**："
               "守卫 = `tests/unit_ci_workflows/test_doc_present_value_guard.py`（逐位扫『写死形态』+ 每个登记"
               "文件必须指明真值源 + 每条目一条**隔离性注入红证**：把历史错值注回真文件必红）。"
               "**判据本体在测试面** —— 本 `CHECKS` 集合的每条判据都要求在 "
               "`tests/unit_ci_workflows/test_drift_audit_contract.py` 的 `REDPROOF` 表里有夹具，新增判据须同步补表。"
               "**仍未实装面** = 受管引用面上**泛化**的 `~?N 条`（命中数十处，绝大多数是叙事/历史语境："
               "『6 条确定性失败』『15 条 × 1 次采样』）：**无零误红判据**（无法区分『断言当下条数』与"
               "『复述历史读数』，实测 26 条带锚引用里 20 条误红同族）。issue #3787 第 4 条正是此族。",
        "missing": "泛化面需要用例库给出**机器可读的条数声明位**，或把叙事句改成**无数字写法**"
                   "（『以 X 为单一事实源』）—— 属 `cases/**` 与 `tests/unit_ci_workflows/**`（#3787 单）。"
                   "**新增登记位** = 往上面那个守卫的 `CLAIMS` 表加一行（一处登记 = 一处判定面）；"
                   "未登记的现值位**照旧不判**，不冒充已覆盖。",
    },
    {
        "id": "section-pointer-semantic",
        "invariant": "I1",
        "what": "章节锚点引用（`§16.5` / `见 dev-flow 16.5`）指向的章节**内容**是否与引用语境相符",
        "why": "章节号存在性可判（当前 `16.5` 确实存在），但『该不该指 16.5 而不是 16.7』"
               "要读语义。issue #3787 第 1/2 条即此族。",
        "missing": "需要引用方写『`§16.7 派发后`』这类**带章节标题**的锚，"
                   "使存在性判定升级为标题命中判定 —— 属指令层写作规范。",
    },
    {
        "id": "runtime-fencing",
        "invariant": "I1/I3",
        "what": "运行期护栏：结论绑定 `(sha, cases_fingerprint, policy_version, 环境指纹)`、"
                "用例前置自断言 fail-closed（不成立即 fail-closed，不得退化成『agent 表现不好』的红）",
        "why": "实装点在 `tests/agent_eval/local_runner.py`（评测运行器），**由另一任务包落地**；"
               "本包按边界**不碰 runner**。本脚本已产出并落盘 `cases_fingerprint` / `base` / "
               "`policy_version` 三项，供那层直接引用。",
        "missing": "runner 侧在 summary 的 `run_key` 里写入四项指纹 + 前置断言失败走 fail-closed 分支。"
                   "契约口径见 `docs/wiki/truth-source-contract.md` §『运行期护栏』。",
    },
    {
        "id": "sync-copy-landing",
        "invariant": "I1",
        "what": "把 `docs/wiki/DEV-FLOW.md` 的『同步副本』claim **兑现**（由权威源渲染）"
                "或**撤回**（标注非权威）",
        "why": "两种落地都要改 `docs/wiki/DEV-FLOW.md` **正文**，而该文件正被别的包改"
               "（本包开工时主工作区里它已是 `M` 状态）⇒ 顺手重写会与在飞改动相撞"
               "（migao-dev-flow §17.3「多个 worker 改同一个文件」）。本包只做**判据**"
               "（版本戳一致性已落码并给出真实红例：页面 v1.3 / 权威源 1.28.0）。",
        "missing": "后续小单二选一：① 加 `scripts/render_dev_flow.py`（取 SKILL.md 去 frontmatter + "
                   "4 行页头 → 输出副本），于是『重生成后 diff == 0』成为合法判据；"
                   "② 删掉『同步副本』claim，页头改『非权威、可能滞后，流程口径以技能为准』"
                   "（保留版本戳检查）。方案写在 docs/wiki/truth-source-contract.md §4。",
    },
    {
        "id": "world-selfbuilt-namespace",
        "invariant": "I3",
        "what": "并发世界自建：写用例的**显式资源声明**（namespace 锁）覆盖率门禁",
        "why": "写用例的**显式资源声明**（namespace 锁）覆盖率："
               + _NAMESPACE_READING_SLOT + "。『哪些用例算写用例』本身无零误红判据"
               "（工具是读还是写由工具实现决定，不在用例声明里）。故当前只作**活指标**报告，不阻塞。",
        "missing": "需要用例 schema 补『写工具清单』或 runner 导出每轮的写工具事件，才能把"
                   "『写用例未声明 namespace』变成可判定的结构性缺失。",
    },
]


# ═══════════════════════════════════════════════════════════════════════════
# 基线
# ═══════════════════════════════════════════════════════════════════════════
def load_baseline(path: Path) -> dict:
    if not path.is_file():
        return {"schema": BASELINE_SCHEMA, "policy_version": POLICY_VERSION, "entries": {}}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"schema": BASELINE_SCHEMA, "policy_version": POLICY_VERSION, "entries": {}}


def _counts(findings: list[Finding]) -> dict[str, int]:
    """只统计**可基线化**的漂移（`env=True` 的永不进基线，见 `Finding` 文档）。"""
    out: dict[str, int] = {}
    for f in findings:
        if f.env or f.always:
            continue
        out[f.key] = out.get(f.key, 0) + 1
    return out


def _load_gate_module():
    """加载 `.github/case_trust_gate.py`（**判据的单一真相源**，#4045）。

    为什么 import 而不是复制：本脚本原先的 `stale_blocking` 注释自称「沿用
    `case_trust_gate` 的 `stale_baseline_entries` 口径」，而 #4031 已把那边改成
    **全量对账 + 反向对账 + burn-down 预算** ⇒ 两份口径**已分叉**，那句注释成了
    **假真值**。现在「陈旧即红」的判据只有一处（`case_trust_gate.reconcile_baseline` /
    `burn_down_verdict`），本脚本只做**形态搬运**（`{key: 计数}` ⇄ `{case_id: [码]}`）。

    用 `importlib` 按**路径**加载：不往 `sys.path` 里塞 `.github/`（那是 case-trust 自己的
    加载方式，本项目其余脚本没有这个约定），也不依赖当前工作目录。
    """
    path = Path(__file__).resolve().parents[1] / ".github" / "case_trust_gate.py"
    spec = importlib.util.spec_from_file_location("case_trust_gate", path)
    if spec is None or spec.loader is None:  # pragma: no cover —— 路径算错才会发生
        raise RuntimeError(f"加载不了判据单一源：{path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_CASES_YAML_MOD = None


def _load_cases_yaml():
    """加载 `.github/cases_yaml.py`（用例文件**严格 loader 的单一真相源**，#5151）。

    为什么 import 而不是各写一份：渲染腿（`.github/render_cases.py`）与判据腿原先**宽严不一**
    （`yaml_light` vs `yaml.safe_load`）⇒ 一份语法错误的用例源文件在渲染腿上**零信号**、在判据腿
    上整条抛错，还把"判据自身异常"渲染成「基线归零未删 9（阻塞）」+ 建议 `--regen-baseline`
    （#5147 实测，照做会永久删掉 9 条合法豁免）。现在"合法/非法"只有一处实现
    （`cases_yaml.strict_error`），两条腿都只许问它。

    用 `importlib` 按**路径**加载（同 `_load_gate_module`）：不依赖当前工作目录；被测对象是
    **本脚本所在仓库**的那一份实现，而不是夹具仓库里有没有 `.github/`（夹具仓库只提供
    `cases/*.yml` 这个注入面）。
    """
    global _CASES_YAML_MOD
    if _CASES_YAML_MOD is None:
        path = Path(__file__).resolve().parents[1] / ".github" / "cases_yaml.py"
        spec = importlib.util.spec_from_file_location("cases_yaml", path)
        if spec is None or spec.loader is None:  # pragma: no cover —— 路径算错才会发生
            raise RuntimeError(f"加载不了用例严格 loader 的单一真相源：{path}")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _CASES_YAML_MOD = mod
    return _CASES_YAML_MOD


# ⚠️ 「陈旧即红」的判据**不在本文件**：调 `case_trust_gate.reconcile_baseline`（#4045）。
# 本脚本只把 `{条目 key: 计数}` 摊平成那边认识的 `violations_by_case` 形态。
DRIFT_RECONCILE_HINT = (
    f"全量对账（#4045）—— 基线条目**只许缩短**：修法是机械的 `{REGEN_COMMAND}`；"
    "本 PR 若确实要保留某条，就得让它在**全库重算**里仍然真的漂移。"
)


def _codes_of(entries: dict[str, int]) -> dict[str, list[str]]:
    """`{key: 计数}` → `{key: [码, …]}`（每个计数展开成**互不相同**的码）。

    为什么要展开：计数是「豁免面」的真实大小，只写成 `{key}` 会让 `5 → 3` 的净缩
    变成「key 仍在 ⇒ 不陈旧」= **永久豁免**（#4031 治的正是这个）。展开后
    `5 - 3 = 2` 条码消失 ⇒ 全量对账如实判陈旧，与 case-trust 的码级差集**同构**。

    ⚠️ **码里带 `{len(key)}:` 前缀**（#4247）：门禁侧只把码当**不透明字符串**做差集，
    但本侧需要把回来的码**反解成原键**（`_collapse_code`）。没有前缀时
    `k + " × 1"` 这类拼接**不可逆** —— 键形 `…|bare × 1` 与 `…|bare` 对不上，
    于是 `cur_entries[码]` 抛 `KeyError`（traceback 代替结论）。带长度前缀后
    「原键 = 去掉前缀与 `× N` 后缀」是**结构上**成立（不是猜最长后缀）。
    """
    out: dict[str, list[str]] = {}
    for k, n in (entries or {}).items():
        if n > 0:
            out[k] = [f"{len(k)}:{k}" if n == 1 else f"{len(k)}:{k} × {i}"
                      for i in range(1, n + 1)]
    return out


def _collapse_code(code: str) -> str | None:
    """`_codes_of` 的**逆映射**：码 → 原键（`…|bare × 1` ⇒ `…|bare`）。对不上返回 `None`。

    这是本脚本与门禁侧唯一的键形交界（#4247）：门禁侧回的是**展开后的码**
    （`recon["stale"][].removed_codes` / `recon["dropped"][].dropped_codes`），
    而清单（`cur_entries` / `base_entries`）的键是**原键**。不做这一步映射，
    两种键形就对不上 —— 实测崩溃点：
    `KeyError: 'tests/…/test_case_trust_gate.py|local_runner.py#2000|bare × 1'`。
    """
    m = re.match(r"^(\d+):", code)
    if not m:
        return None
    n = int(m.group(1))
    key = code[m.end():m.end() + n]
    rest = code[m.end() + n:]
    if len(key) != n or (rest and not re.fullmatch(r" × \d+", rest)):
        return None
    return key or None


def _as_violations(codes: dict[str, list[str]]) -> dict[str, list[dict]]:
    """形态适配：case-trust 的**裁决输入**是 `{id: [{"code": …}]}`（`judge_case` 的产物），
    本脚本的码就是字符串 ⇒ 只做这一层包装，**不碰任何判据**。"""
    return {k: [{"code": c} for c in v] for k, v in codes.items()}


def _as_baseline(entries: dict[str, int]) -> dict:
    """形态适配：case-trust 的**清单**是 `{"violations": {id: {"codes": [...]}}}`，
    本脚本的是 `{条目 key: 计数}` ⇒ 只做这一层包装，**不碰任何判据**。

    ⚠️ 盲目传 `{id: [...]}`（不经 `violations` 包一层）会让 `_recorded_codes` 解析不到码 ⇒
    清单**看起来是空的** ⇒ 陈旧项静默消失（实测踩过一次：`recorded_entries: 0`）。
    """
    return {"violations": {k: {"codes": v} for k, v in _codes_of(entries).items()}}


def _budget_baseline(entries: dict[str, dict[str, int]], burn_down: Any = None) -> dict:
    """把 `{判据: {条目: 计数}}` 摊平成 `burn_down_verdict` 认识的清单形态。

    ⚠️ 这个包装不是可选的：`_count_exemptions` 只读 `violations` 键 ⇒ 直接喂本脚本的
    `{"entries": …}` 会让**豁免面恒为 0**，于是「每 PR 最低消减」永远显示"已清零、自动满足"
    = **预算形同虚设**（实测踩过一次：`in_scope=True` 却不红）。
    """
    flat: dict[str, int] = {}
    for check_entries in entries.values():
        for k, n in (check_entries or {}).items():
            flat[k] = flat.get(k, 0) + n
    out = _as_baseline(flat)
    if burn_down is not None:
        out["burn_down"] = burn_down
    return out


def reconcile_baseline(check_id: str, now_entries: dict[str, int],
                       cur_entries: dict[str, int],
                       base_entries: dict[str, int]) -> dict:
    """**全量对账**（#4045）：复用 `case_trust_gate.reconcile_baseline`，**不复制判据**。

    · `stale`（阻塞）：清单里记着、**全库重算**里已不漂移 ⇒ 必须移除。**不限本次 diff**：
      这正是「永久豁免」的来源（实证：基线 `…|local_runner.py#3899|bare` 在引用它的测试
      改掉后仍躺在清单里，旧口径 `--check` 只有告警，没人会因此变红）。
    · `dropped`（阻塞）：`--base` 清单里记着、**现在仍然漂移**，却被本 PR 删掉 ⇒
      **删条目 = 偷偷缩短**（没有这一条，「只许缩短」就退化成「随便删都算缩短」，而
      burn-down 预算恰恰在施压让人删条目）。

    `now_entries` = 本判据**全库**重算的 `{key: 计数}`；`cur_entries` = 当前清单里该判据的条目；
    `base_entries` = `--base`（`origin/main`）那一份。

    ⚠️ **键形映射是显式的**（#4247，见 `_collapse` / `_collapse_code`）：门禁侧回的是
    `_codes_of` **展开后的码**（`…|bare × 1`），而清单的键是**原键**（`…|bare`）——
    不映射就 `KeyError`（实测：`refs-are-fixtures` 例外一旦用在「同文件有已入基线引用条目」
    的文件上，崩溃就取代了结论）。本函数**只做形态搬运**，判据仍是门禁侧那一次调用。
    """
    now, cur, base = _codes_of(now_entries), _codes_of(cur_entries), _codes_of(base_entries)
    recon = _load_gate_module().reconcile_baseline(_as_baseline(cur_entries),
                                                  _as_violations(now),
                                                  _as_baseline(base_entries))

    def _collapse(raw_codes, owner: dict[str, int], side: str) -> tuple[list[str], list[str]]:
        """门禁侧的**展开码** → 清单里的**原键**（#4247）；对不上 ⇒ fail-closed 并给指引。

        ⚠️ 为什么必须有这一步：两个方向回来的都是 `_codes_of` 展开出来的码
        （`…|bare × 1`），直接拿去查 `cur_entries` / `base_entries`（键形 `…|bare`）
        会抛 `KeyError` —— **失败形态从判定退化成 traceback**，这正是 #4247。
        `owner` 同时用来取计数（清单里的**真实豁免面**，不是展开码的个数）。

        对不上（门禁侧换了码形 / 清单里确实没这条）⇒ **不放行、不静默**：仍报出该条
        （阻塞口径不变），但提示里打印**键形差异** + 机械修法入口，让人能照着修。
        """
        keys: list[str] = []
        unmapped: list[str] = []
        for c in raw_codes:
            k = _collapse_code(c)
            if k is not None and k in owner:
                if k not in keys:      # 去重：`× 1 … × N` 属**同一条**清单条目
                    keys.append(k)
            else:
                unmapped.append(c)
        return sorted(keys), unmapped

    def _reported(keys: list[str], unmapped: list[str], owner: dict[str, int],
                  side: str, where: str, tail: str) -> list[dict]:
        """归位后的键 → 报告条目（`{key, count, check, hint}`）；未归位的码单列一条。"""
        out = [{"key": k, "count": owner[k], "check": check_id,
                "hint": f"{where} `{k}`{tail}"} for k in keys]
        if unmapped:
            shown = "、".join(f"`{c}`" for c in unmapped[:3])
            more = f"（共 {len(unmapped)} 条）" if len(unmapped) > 3 else ""
            out.append({
                "key": f"<码形对不上·{side}>", "count": 0, "check": check_id,
                "unmapped": True,
                "hint": f"门禁侧判出{where}的**码形**（{shown}{more}）在 `{side}` 清单里"
                        f"找不到对应条目 —— 键形差异：清单键**无** `× N` 后缀 / 无 `len:` 前缀，"
                        f"门禁侧回的是**展开码**。这不是可以忽略的告警（阻塞口径不变）："
                        f"请把该条从 {DEFAULT_BASELINE} 移除（或收窄），命令：{REGEN_COMMAND}；"
                        f"若确认是码形变更导致的误判，请在 PR 里登记并修 `_codes_of` / "
                        f"`_collapse_code` 的**同一处**口径。"})
        return out

    stale_keys, stale_unmapped = _collapse(
        [c for s in recon["stale"] for c in s["removed_codes"]], cur_entries, "cur")
    dropped_keys, dropped_unmapped = _collapse(
        [c for d in recon["dropped"] for c in d["dropped_codes"]], base_entries, "base")
    # 判据来自上面那次调用；这里只把结果**归位**到 drift_audit 的形态（`{key: 计数}`）并
    # 加上本门的修法文案 —— 不重算一遍「是否陈旧」（那才是第二份判据）。
    stale = _reported(
        stale_keys, stale_unmapped, cur_entries, "cur", "基线条目",
        f"已不再漂移（**全量对账**，不再限于本次 diff 命中）"
        f"—— 请从 {DEFAULT_BASELINE} 移除或收窄，命令：{REGEN_COMMAND}")
    dropped = _reported(
        dropped_keys, dropped_unmapped, base_entries, "base", "`origin/main` 的清单里记着",
        f"，且**现在仍然漂移**，却被本 PR 从清单删掉 ⇒ **新增豁免**（基线只许"
        f"缩短；R4：新违规只有两个出口 —— 本次修掉 / 开独立 issue 登记）。"
        f"请恢复该条，或在本次把漂移修掉。")
    return {"stale": stale, "dropped": dropped,
            "blocking": bool(stale or dropped),
            "gate_blocking": bool(recon["blocking"])}


def compare_baseline(result: CheckResult, base_entries: dict[str, int],
                     changed: set[str] | None = None,
                     recorded_entries: dict[str, int] | None = None,
                     base_check_entries: dict[str, int] | None = None,
                     unverifiable: bool = False) -> dict[str, list]:
    """返回 {new, known, paydown, stale, stale_blocking, dropped, reconcile}。
    **基线只许缩短**的判定全在这里。

    ⚠️ **`stale` 的阻塞口径 = 全量对账**（#4045）：清单里任何「已不再漂移」的条目都阻塞，
    **不再限于本次 diff 命中**（旧口径见 issue #4045 与未实装登记 `DRIFT-AUDIT-STALE-DIFF-SCOPED`，
    该登记已随本项落地撤销）。`changed` 仍用于**新增**漂移的面内/面外区分（`_in_scope`：
    面外新增不阻塞本 PR）与「本次有没有动判据面」（burn-down 的 `scope`），与陈旧判定无关。
    `changed=None`（`--stale-scope none`，无 PR 上下文的纯审计）⇒ 不判阻塞，只报告。

    `unverifiable`（本次**没能重算**这条判据）⇒ 条目进 `unverifiable_stale` 而**不进**
    `stale`：没重算 ≠ 已不漂移（"没跑"必须长得像"没跑"）。**实证**：`--offline` 时
    `heartbeat` 的 gh 查询全部返回「未知」⇒ `never-succeeded` 这类条目看起来归零，
    若无条件判陈旧就会**凭空判红**（全量对账的正确性依赖"输入真的重算过"）。

    四个入参各司其职，**混用任一个都会造出假红或永久豁免**（首个实现即踩，故写清）：
    · `base_entries` —— 新增/放行/销账的**计数参照**（新漂移的 delta 由它算）；
      同时充当 `recorded`/`base` 的缺省值（调用方没分别传时三者合一，见下）；
    · `recorded_entries` —— **正向对账（陈旧）** 的参照 = **本 PR 的清单**（记了却不再漂移）；
    · `base_check_entries` —— **反向对账（被删）** 的参照 = `--base` 那一份（缺省退回
      `recorded_entries`：`--base` 上还没有清单时不存在「相对 base 被删」这回事）。
    """
    recorded = recorded_entries if recorded_entries is not None else base_entries
    reconcile_base = base_check_entries if base_check_entries is not None else recorded
    now = _counts(result.findings)
    new, new_out, known, paydown, stale = [], [], [], [], []
    for k, n in sorted(now.items()):
        b = base_entries.get(k, 0)
        if b == 0:
            delta = n
        elif n > b:
            delta = n - b
        else:
            delta = 0
        if delta:
            (new if _in_scope(k, changed) else new_out).append((k, delta))
        elif n == b:
            known.append((k, n))
        else:
            paydown.append((k, b - n))
    recon = reconcile_baseline(result.check_id, now, recorded, reconcile_base)
    # ⚠️ **陈旧/被删一律以全量对账的结论为准**（`recon`），不在这里另算一套：
    # · 阻塞只在有 PR 上下文（`changed is not None`）时生效 —— `--stale-scope none` /
    #   `--regen-baseline` 声明了「没有 PR 上下文」，此时只报告；
    # · 且只认**本次真的跑过**的判据（`now` 为空 ⇒ 该判据本轮没跑 ⇒ 不得读成「已不漂移」：
    #   "没跑"必须长得像"没跑"，否则 `--only` 会凭空产出陈旧项 = 假红）。
    stale = [(s["key"], s["count"]) for s in recon["stale"]]
    unverifiable_stale = stale if unverifiable else []
    stale = [] if unverifiable else stale
    stale_blocking = stale if changed is not None else []
    return {"new": new, "new_out_of_scope": new_out, "known": known, "paydown": paydown,
            "stale": stale, "stale_blocking": stale_blocking,
            "unverifiable_stale": unverifiable_stale,
            "dropped": recon["dropped"], "reconcile": recon}


def _entry_file(key: str) -> str:
    """基线条目 key 的首段（各判据的 key 构造见对应 check）。"""
    return key.split("|")[0]


_PATHISH = re.compile(r"[/.]")


def _in_scope(key: str, changed: set[str] | None) -> bool:
    """该条目是否**属本 PR 的改动面**。

    文件型 key（首段像路径）⇒ 看是否在本 PR 改动集里；分量/调度名型 key ⇒ 一律算本 PR 面
    （它们没有可归因的文件，且变化本身就值得拦）。

    **为什么需要这条**：新增漂移若来自**并行包刚合并进 main 的文件**，把本 PR 判红就是
    `migao-acceptance` 说的「假红」—— 报错指向错误的对象，还会挡住无关的 PR
    （同款裁定见 #3846「基线陈旧项降级为告警」）。故：`--check` 只对**本 PR 改动面**
    的新增漂移 fail-closed；面外的记 ⚠️ 并在**定时腿**（`--strict-stale`）红。
    """
    if changed is None:
        return True
    first = _entry_file(key)
    if not _PATHISH.search(first):
        return True
    if first in changed:
        return True
    # **目录型产物**（issue #8188：`tests/agent_eval/eval_cases` 是包目录）：key 是产物
    # **根目录**，改动落在其下任一模块（`…/eval_cases/order.py`）都属本 PR 面。
    # 不补这一条 ⇒ 真 PR 改了某个域模块时，新鲜度漂移会被记成「面外」⇒ **不阻塞**（假绿）。
    prefix = first.rstrip("/") + "/"
    return any(rel.startswith(prefix) for rel in changed)


def changed_files(a: Audit) -> set[str]:
    """本 PR 相对 base 改动/新增的文件集（`base...HEAD` 三点 diff）。"""
    out = a.git("diff", "--name-only", f"{a.base}...HEAD")
    if not out.strip():
        out = a.git("diff", "--name-only", a.base)
    return {x.strip() for x in out.split("\n") if x.strip()}


def _reached_conclusion(res: CheckResult) -> bool:
    """该判据本轮**是否给出了结论**（三态口径：崩溃 / 整体未知 / 对象不在本环境 ≠ 有结论）。

    判据没结论 ⇒ 它名下的 findings **不得**被算成「有结论的红」（issue #8061）——
    否则 `tri_state()` 的 `1` 分支会成立，把「判不了」报成「违规」，与同一份报告里
    「❌ 判据不可判（三态 3）」那节**结论相反**。本函数是**唯一**判定点（注入式红证据此注入，
    见 `tests/unit_ci_workflows/test_drift_audit_not_conclusive_not_violation.py`）。
    """
    return res.status not in ("error", "unknown", "not_applicable")


def run_audit(a: Audit, baseline: dict, only: list[str] | None,
              changed: set[str] | None = None,
              base_baseline: dict | None = None) -> dict:
    """跑全部判据并做**全量对账 + burn-down 预算**（#4045）。

    `base_baseline` = `--base`（`origin/main`）那一份基线：反向对账（「记着、仍漂移、
    却被删掉」）与 burn-down 的**生效配置**都只认它（否则本 PR 改自己的清单就本次生效
    = 自证式豁免）。**`--base` 上没有基线时退回当前那份**（首次落地 / 新仓 / 夹具仓库的形态）：
    此时不存在"相对 base 被删"这回事，要把 `stale` 判成「只报告」而不是**凭空判红**。
    """
    cur_entries_all = dict(baseline.get("entries") or {})
    base_entries_all = dict((base_baseline or {}).get("entries") or {}) or None
    for c in CHECKS:
        cur_entries_all.setdefault(c.id, {})
    out = {
        "schema": SCHEMA,
        "policy_version": POLICY_VERSION,
        "generated_at": a.now.isoformat(),
        "base": a.git("rev-parse", a.base).strip() or a.base,
        "cases_fingerprint": cases_fingerprint(a.repo),
        "repo": str(a.repo),
        "changed_files": sorted(changed) if changed is not None else None,
        "checks": [],
        "unimplemented": unimplemented_entries(a.repo),
        "summary": {},
    }
    new_total = new_out_total = 0
    known_total = paydown_total = stale_total = stale_block_total = 0
    dropped_total = unverifiable_total = 0
    for c in CHECKS:
        if only and c.id not in only:
            continue
        try:
            res = c.fn(a)
        except Exception as exc:  # noqa: BLE001 —— 判据崩溃必须红，不能静默当通过
            res = CheckResult(c.id, status="error",
                              error=f"{type(exc).__name__}: {exc}")
        if res.status not in ("error", "unknown", "not_applicable") \
                and res.evaluated < c.min_evaluated:
            # ⚠️ `not_applicable` 必须**排除**在外：它的 `evaluated` 本来就是 0（判定对象
            #    在本环境里不存在），再叠一条 `always=True` 的 `empty-surface` 会把
            #    「未跑」变成「❌ 硬漂移」—— 正是本条要治的谎报形态（实现时实测踩到）。
            # `always=True`（永不进基线、也不允许存量放行）：它是**护栏自身退化**的信号
            # （判定面为空 ⇒ 该判据恒真 ⇒ 空断言），不是"某条漂移"。记进基线 = 把
            # 「我的护栏曾经空跑」变成永久豁免 —— 而 #4045 的全量对账会把它读成
            # 「已不再漂移的陈旧条目」⇒ 凭空判红（夹具实测：
            # `ref-freshness|empty-surface` 在判定面恢复后消失 ⇒ 被判陈旧）。
            res.findings.append(Finding(
                f"{c.id}|empty-surface",
                f"判定面为 {res.evaluated}（下界 {c.min_evaluated}）—— 空集会让护栏恒真",
                True, always=True))
        env_res = [f for f in res.findings if f.env or f.always]
        # 两个参照物（**别混用**，混用会造出假红/永久豁免）：
        # · 计数参照 `base_entries`：`--base` 上有基线就以它为准（新漂移的 delta 由它算）；
        #   没有就退回当前那份（首次落地 / 夹具仓库：还没有"相对 base 的删改"）；
        # · 正向对账参照 `recorded`：**清单本身**（陈旧 = 清单里记了却不再漂移）；
        # · 反向对账参照：`--base` 那一份（缺省退回清单本身）。
        recorded = cur_entries_all.get(c.id, {})
        base_entries = base_entries_all.get(c.id, {}) if base_entries_all is not None \
            else dict(recorded)
        # 本次**没能重算**这条判据 ⇒ 它的旧条目不得读成「已不漂移」（没跑 ≠ 陈旧）：
        # · **判据自己没跑出结论**（崩溃 / 整体未知，#5151）：`findings` 为空**不是**「发现数
        #   为 0」⇒ 它名下的基线条目一条都不许判陈旧。不这么分的后果是实测过的：
        #   一条用例文件的解析错误 ⇒ `mutable-locator` 整条抛错 ⇒ 9 条 `component|*` 合法豁免
        #   被读成「已归零」⇒ 报「基线归零未删 9（阻塞）」**并建议 `--regen-baseline`**
        #   （照做 = 凭一次解析错误永久删掉真豁免）。判据没结论 ⇒ 该先修判据。
        # · 判定面为空（`empty-surface`）：这条判据的输入没了，结论无从谈起；
        # · 需要网络而本次离线：`heartbeat` 的 gh 查询全返「未知」⇒ `never-succeeded`
        #   这类条目看起来归零，无条件判陈旧就是**凭空判红**。
        # ⚠️ `not_applicable` 也算「本轮没能重算」：判定对象不在本环境 ⇒ 它名下的旧基线条目
        # 不得被读成「已不漂移」（#6640 实测：`sync-copy` 的两条 `sections-diverged` / `version`
        # 差一步被归零未删阻塞；而"没跑"必须长得像"没跑"）。
        #: 判据**自己没给出结论**的三态（崩溃 / 整体未知 / 判定对象不在本环境）。
        #: 这三种状态下它名下的 findings **不是**「有结论的红」——见下面 `non_conclusive`。
        non_conclusive = not _reached_conclusion(res)
        unverifiable = non_conclusive or (c.network and a.offline)
        cmp_ = compare_baseline(res, base_entries, changed, recorded_entries=recorded,
                                base_check_entries=(base_entries_all or {}).get(c.id, {}),
                                unverifiable=unverifiable)
        if res.status == "error":
            status = "error"
        elif res.status == "not_applicable":
            # 判据自己声明了「对象不在本环境」⇒ **保留这一态**，不被下面那串
            # 「有没有漂移」的重算覆盖成 `ok`（覆盖会把它读成「没问题」，正是本单要治的形态）。
            status = "not_applicable"
        elif non_conclusive:
            # 🔴 同理：`unknown` 也**不许**被 findings 覆盖成 `new-drift`（issue #8061）——
            # 覆盖等于用一条「我没读出结论」的判据产出一条「有结论的红」，而 `tri_state()`
            # 的 `1` 分支正是按这些计数成立的 ⇒ 报告会同时打印「❌ 判据不可判（三态 3）」
            # 与「1 判红（有结论：确实有漂移）」，**两句结论互相矛盾**（实测：
            # `--check --strict-stale --fail-on-unknown` 在本机 rc=1，而 heartbeat 已声明
            # 「宿主未知 ⇒ 本轮没读出结论」）。
            status = "unknown"
        elif cmp_["new"] or cmp_["stale_blocking"] or cmp_["dropped"] or env_res:
            status = "new-drift"
        elif cmp_["known"] or cmp_["stale"]:
            status = "known-drift"
        else:
            status = "ok"
        res.status = status
        # 🔴 **没有结论的判据 ⇒ 它名下的 findings 不计入阻塞计数**（三态口径：`3` 必须出声，
        # 但**不得**与 `1` 同码）。裁决权仍在：`unknown` 在 `--fail-on-unknown` 下照旧折 `3`
        # （定时腿仍红、P1 值班单照旧承接），`error` 折 `3`，`not_applicable` 不折非零。
        # 这些读数**一条都不丢**：逐条进 `non_conclusive_findings`（报告与 JSON 都具名打印）。
        # `stale_blocking` 不必在此处理：`unverifiable=True` 已把它们挪进 `unverifiable_stale`。
        non_conclusive_findings: list[dict] = []
        if non_conclusive:
            non_conclusive_findings = (
                [{"kind": "new-in-scope", "key": k, "delta": n} for k, n in cmp_["new"]]
                + [{"kind": "new-out-of-scope", "key": k, "delta": n}
                   for k, n in cmp_["new_out_of_scope"]]
                + [{"kind": "dropped", "key": k} for k in cmp_["dropped"]]
                + [{"kind": "env", "key": f.key} for f in env_res])
        else:
            new_total += len(cmp_["new"]) + len(env_res)
            new_out_total += len(cmp_["new_out_of_scope"])
            dropped_total += len(cmp_["dropped"])
        known_total += len(cmp_["known"])
        paydown_total += len(cmp_["paydown"])
        stale_total += len(cmp_["stale"])
        stale_block_total += len(cmp_["stale_blocking"])
        unverifiable_total += len(cmp_["unverifiable_stale"])
        # 非结论判据的**计数面**字段一律留空（读数已逐条进 `non_conclusive_findings`）：
        # 留着它们会让下游（`_new_in_scope()` 的 burn-down scope、报告里的「新增漂移」行）
        # 把「没读出结论」读成「确实有漂移」——正是本单要治的形态。判据自己的 `findings`
        # 照旧原样输出（"未知"没有被改写成"通过"）。
        new_drift_list = [] if non_conclusive \
            else [{"key": k, "delta": n} for k, n in cmp_["new"]]
        new_out_list = [] if non_conclusive \
            else [{"key": k, "delta": n} for k, n in cmp_["new_out_of_scope"]]
        env_list = [] if non_conclusive \
            else [{"key": f.key, "detail": f.detail} for f in env_res]
        dropped_list = [] if non_conclusive else cmp_["dropped"]
        new_findings_detail = [] if non_conclusive else [
            next((f.detail for f in res.findings if f.key == k), k) for k, _ in cmp_["new"]]
        out["checks"].append({
            "id": c.id,
            "invariant": c.invariant,
            "title": c.title,
            "judgment": c.judgment,
            "remedy": c.remedy,
            "network": c.network,
            "status": status,
            "evaluated": res.evaluated,
            # `not_applicable` 的**具名声明**（报告末尾的清单要逐条打印它们；
            # 不带出去 ⇒ 读者只看得到「⏭️ 未跑」而看不到**是谁**、**为什么**）
            "na_subject": res.na_subject,
            "na_reason": res.na_reason,
            "na_remedy": res.na_remedy,
            "error": res.error,
            "notes": res.notes,
            "new_drift": new_drift_list,
            "new_drift_out_of_scope": new_out_list,
            # 非结论判据名下的 findings（**不计入阻塞**，但一条都不丢）：报告与 JSON 都具名打印。
            "non_conclusive_findings": non_conclusive_findings,
            "known_drift": [{"key": k, "count": n} for k, n in cmp_["known"]],
            "paydown": [{"key": k, "delta": n} for k, n in cmp_["paydown"]],
            "stale_baseline_entry": [
                {"key": k, "count": n, "check": c.id,
                 "hint": next((s["hint"] for s in cmp_["reconcile"]["stale"]
                               if s["key"] == k), "")}
                for k, n in cmp_["stale"]],
            "stale_baseline_unverifiable": [
                {"key": k, "count": n, "check": c.id}
                for k, n in cmp_["unverifiable_stale"]],
            "stale_baseline_blocking": [k for k, _ in cmp_["stale_blocking"]],
            "dropped_baseline_entry": dropped_list,
            "env_findings": env_list,
            "findings": [{"key": f.key, "detail": f.detail, "blocking": f.blocking,
                          "env": f.env, "always": f.always} for f in res.findings],
            "new_findings_detail": new_findings_detail,
        })
    # ── burn-down 预算（#4045）：判据本体在 `case_trust_gate.burn_down_verdict` ──────
    # `scope=case_touching_prs` 的「命中」= 本 PR 动了**判据面**（基线文件本身，或引入了新的
    # 存量条目）—— 与 case-trust 的 `case_touching_prs`（改用例文件）同一条设计：范围太大 =
    # 每个 PR 都红 = 假红，范围太小 = 预算形同虚设。**取值必须落在 gate 认识的那两个里**。
    baseline_touched = (changed is None or DEFAULT_BASELINE in changed
                        or _new_in_scope(out))
    budget = _load_gate_module().burn_down_verdict(
        _budget_baseline(base_entries_all or {}, (base_baseline or {}).get("burn_down")),
        _budget_baseline(cur_entries_all, baseline.get("burn_down")),
        a.now.strftime("%Y-%m-%d"), baseline_touched,
        label=DEFAULT_BASELINE, hint_extra=f"（本门禁的修法：`{REGEN_COMMAND}`）")
    if not isinstance((base_baseline or {}).get("burn_down"), dict):
        # **机制尚未在 `--base` 生效**（`main` 的清单里还没有 `burn_down` 块 = 本次是引入 PR）：
        # 「清单不得增长」这条判据此刻没有可比的基线 —— 拿"没有配置"当"清单为空"会把
        # **给后续 PR 立预算的那一次重生成**判成「新增豁免」，那是**假红**（后续每个 PR
        # 都会栽在同一处）。此时只保留陈旧/被删（全量对账）与到期清零，不判净增长。
        # ⚠️ 一旦预算在 `main` 生效，增长立刻照红（R4），**不是把预算关掉**。
        budget["reasons"] = [r for r in budget["reasons"] if "基线**增长**了" not in r]
        budget["blocking"] = bool(budget["reasons"])
        budget["notes"].append(
            "⏳ `--base` 的清单里还没有 `burn_down` 块 ⇒ 本次**不判净增长**"
            "（引入 PR 的合法形态：它正是给后续 PR 立预算的那一次重生成）；"
            "陈旧/被删（全量对账）与到期清零仍然生效，下一次重生成后增长照红。")
    if not str((budget.get("config") or {}).get("deadline") or "").strip("0-"):
        # **本门禁有意不设到期日**（理由见基线 `_burn_down_note`：65 条跨目录存量没有单一
        # owner 能在某个日期前清零）⇒ 未设 = 该条不生效。gate 的 `_date()` 是给 case-trust 的
        # fail-closed 兜底（那边**总是**有到期日），照抄会把它读成 `0000-00-00` = **已到期**
        # ⇒ 每个 PR 都红（实测踩到）。到期日一旦真的写进配置，这里立刻照常判红。
        budget["reasons"] = [r for r in budget["reasons"] if "到期清零" not in r]
        budget["blocking"] = bool(budget["reasons"])
    out["summary"] = {
        "new_drift": new_total,
        "new_drift_out_of_scope": new_out_total,
        "known_drift": known_total,
        "paydown": paydown_total,
        "stale_baseline_entry": stale_total,
        "stale_baseline_blocking": stale_block_total,
        "dropped_baseline_entry": dropped_total,
        "stale_baseline_unverifiable": unverifiable_total,
        "burn_down": budget,
        # 抬头判定必须把**全量对账**与**预算**的阻塞算进去（#4045）：否则报告抬头写 OK
        # 而退出码是 1（`--check`）—— 「结论与实现相反」正是本单要治的形态。
        # ⚠️ 位置有讲究：`drift` 必须排在 `unknown` **之前**（有阻塞时，局部判据的
        # 「未知」不该把结论盖成"没结论"——实测：删掉一条仍违规的条目时抬头显示 UNKNOWN
        # 而 rc=1）。
        "verdict": ("drift" if (new_total or new_out_total or stale_block_total
                                or dropped_total or budget.get("blocking")) else
                    ("crash" if any(c["status"] == "error" for c in out["checks"]) else
                     ("unknown" if any(c["status"] == "unknown" for c in out["checks"]) else "ok"))),
        # 具名计数声明（不是"没跑"的静默形态）：判定对象在本环境里不存在的判据条数 +
        # 它们的 id 清单。它**不参与** verdict / 退出码（不改任何门禁的通过条件）。
        "not_applicable": sum(1 for c in out["checks"] if c["status"] == "not_applicable"),
        "not_applicable_checks": sorted(c["id"] for c in out["checks"]
                                        if c["status"] == "not_applicable"),
    }
    return out


def _new_in_scope(rep: dict) -> bool:
    """本 PR 的改动面里有没有**新增漂移**（burn-down 的 `scope=surface_touching_prs` 用）。"""
    return any(c.get("new_drift") for c in rep.get("checks", []))


# ═══════════════════════════════════════════════════════════════════════════
# 主流程
# ═══════════════════════════════════════════════════════════════════════════
def cases_fingerprint(repo: Path) -> str:
    h = hashlib.sha256()
    d = repo / CASES_DIR
    if not d.is_dir():
        return "<无用例库>"
    for f in sorted(d.glob("*.yml")):
        h.update(f.name.encode())
        h.update(hashlib.sha256(f.read_bytes()).digest())
    return h.hexdigest()[:16]

def render_summary(rep: dict, baseline: dict) -> str:
    L: list[str] = []
    s = rep["summary"]
    L.append("=" * 78)
    L.append("统一漂移审计（真相源契约）  base=%s  cases_fingerprint=%s  policy=v%s"
             % (rep["base"][:12], rep["cases_fingerprint"], rep["policy_version"]))
    L.append("=" * 78)
    for c in rep["checks"]:
        mark = {"ok": "✅", "known-drift": "🟡", "new-drift": "❌", "unknown": "❔",
                "error": "💥", "not_applicable": "⏭️"}[c["status"]]
        L.append(f"{mark} [{c['id']}] {c['title']}  (invariant {c['invariant']}, "
                 f"判定面 {c['evaluated']})")
        for n in c["notes"]:
            L.append(f"     · {n}")
        if c["error"]:
            L.append(f"     💥 {c['error']}")
        for d in c["new_findings_detail"]:
            L.append(f"     ❌ 新增漂移（本 PR 改动面）：{d}")
        for k in c.get("new_drift_out_of_scope", []):
            detail = next((f["detail"] for f in c["findings"] if f["key"] == k["key"]), k["key"])
            L.append(f"     ⚠️ 新增漂移（**面外**，多半来自并行包刚合并的文件；"
                     f"本 PR 改动面内无新增 ⇒ 不阻塞，定时腿会红）：{detail}")
        for d in c.get("env_findings", []):
            L.append(f"     ❌ 硬漂移（永不进基线 / 不可放行）：{d['detail']}")
        for k in c["known_drift"]:
            L.append(f"     🟡 存量（基线放行）：{k['key']} ×{k['count']}")
        blocking_stale = set(c.get("stale_baseline_blocking") or [])
        for k in c["stale_baseline_entry"]:
            if k["key"] in blocking_stale:
                L.append(f"     ❌ 基线条目已归零但未删（**全量对账**，不再限于本次 diff 命中）："
                         f"{k['key']} ⇒ 豁免一条不存在的漂移 = 未来的假真值")
                if k.get("hint"):
                    L.append(f"        {k['hint']}")
            else:
                L.append(f"     🧹 基线条目已归零（无 PR 上下文：只报告不阻塞）：{k['key']}")
        for k in c.get("stale_baseline_unverifiable", []):
            why = ("判据**不可判**（自身异常 / 整体未构成结论）⇒ 先修判据"
                   if c["status"] in ("error", "unknown")
                   else "网络不可达 / 判定面为空")
            L.append(f"     ⏭️ 判据本轮**未能重算**（{why}）⇒ 该条目"
                     f"**不判陈旧**（没跑 ≠ 已不漂移）：{k['key']}")
        for k in c.get("dropped_baseline_entry", []):
            L.append(f"     ❌ 基线条目被删但**现在仍然漂移**（= 偷偷缩短/新增豁免）：{k['key']}")
            if k.get("hint"):
                L.append(f"        {k['hint']}")
        for k in c["paydown"]:
            L.append(f"     🧹 可销账：{k['key']} −{k['delta']}（可 `--regen-baseline --reason ...`）")
    L.append("-" * 78)
    # **判据不可判**（三态 `3`）必须与「发现数为 0」在报告里就分开（#5151）：否则读者会把
    # "判据没跑出结论"当成"没有漂移"，进而去动基线（那正是差点删掉 9 条合法豁免的路径）。
    # ⚠️ **已点名豁免**的那几条要从这里排除（issue #3951）：它们的 `status` 照旧 `unknown`、
    # notes 照旧原样打印（"未知"没有被改写成"通过"），但退出码确实不再是 `3` ——
    # 不排除就会出现「本节说三态 3」而报告末行写「0 通过」的**结论与实现相反**。
    exempt = set(s.get("unknown_exempt") or ())
    unjudgeable = [c for c in rep["checks"]
                   if c["status"] in ("error", "unknown") and c["id"] not in exempt]
    if exempt:
        L.append("⚪ **已声明的未知豁免**（`--allow-unknown`，本轮名单：%s）—— 这几条**没有产出结论**"
                 "（`status` 照旧 `unknown`、notes 照旧原样打印，**不等于通过**），只是不参与 "
                 "`--fail-on-unknown` 的折非零；判据一旦能判（活锚真的装上 / 判据改名）⇒ 不撤名单就是"
                 "**用法错误**（`exit 2`）。判据本身**一个字都没有放宽**。"
                 % "、".join(f"[{x}]" for x in sorted(exempt)))
    if unjudgeable:
        L.append("❌ **判据不可判**（三态 `3`，**不得读成 0**）—— 它们**没有产出结论**："
                 "`findings` 为空**不是**「发现数为 0 / 没有漂移」：")
        for c in unjudgeable:
            why = c["error"] or "整体不构成结论（见该判据的 notes）"
            L.append(f"   · [{c['id']}] status={c['status']}：{why}")
        L.append("   ⇒ **先修判据**：修好之前，属于这些判据的基线条目**一条都不许动** ——"
                 "拿 `--regen-baseline` 消账 = 把「判据没跑」写成「已不漂移」，"
                 "**凭一次异常永久删掉合法豁免**（`#5151` 实证：9 条 `component|*` 差一步被删）。")
    # **not_applicable 的具名清单**（本单 §1-C1 的出口形态）：判定对象在本环境里结构性地
    # 不存在 ⇒ 必须**具名列出**并给计数声明，绝不静默跳过（"没跑"必须长得像"没跑"）。
    # 它与上面 `unknown` 那条**分开**：`unknown` = 对象在 / 这次没读出结论（先修判据）；
    # `not_applicable` = 对象**不在**（判据本身没毛病，换环境才有对象）。
    na = [c for c in rep["checks"] if c["status"] == "not_applicable"]
    if na:
        L.append("⏭️ **not_applicable %d 条**（本判据的**判定对象在本环境里不存在** ⇒ 未跑；"
                 "**不是通过**，也不判红 —— 真有漂移时（对象可达）照旧判红）：" % len(na))
        for c in na:
            L.append(f"   · [{c['id']}] 对象={c['na_subject']}；原因={c['na_reason']}；"
                     f"evaluated={c['evaluated']}")
            L.append(f"     处置：{c['na_remedy']}")
    # **没有结论的判据名下的 findings**（issue #8061）：**不计入阻塞**，但**必须出声** ——
    # 判据自己声明「本轮没读出结论」时把它名下的读数算成「有结论的红」，就是**把「判不了」
    # 谎报成「违规」**（同一份报告里会同时出现「三态 3 不可判」与「1 判红（有结论）」）。
    withheld = [c for c in rep["checks"] if c.get("non_conclusive_findings")]
    if withheld:
        L.append("⏸️ **没有结论的判据名下的 findings（不计入阻塞，逐条具名保留）** —— "
                 "判据没读出结论 ⇒ 它名下的读数**不能**算成「有结论的红」：")
        for c in withheld:
            L.append(f"   · [{c['id']}] status={c['status']}："
                     f"{len(c['non_conclusive_findings'])} 条")
            for q in c["non_conclusive_findings"]:
                detail = next((f["detail"] for f in c["findings"] if f["key"] == q["key"]),
                              q["key"])
                L.append(f"      ⏸️ {q['kind']}：{detail}")
        L.append("   ⇒ 它们**不折 `1`**：`unknown` 在 `--fail-on-unknown` 下折 **`3`（不可判，出声）**、"
                 "`error` 折 `3`、`not_applicable` 不折非零（判定对象不在本环境）。"
                 "**先把判据修到能判**，再读这些数 —— 在这里消账 = 把「判据没跑」写成「没有漂移」。")
    L.append("本次相对基线的增减：新增漂移 %d（面内，阻塞） / 面外新增 %d（不阻塞，定时腿红） / "
             "存量放行 %d / 可销账 %d / 基线归零未删 %d（**全量对账 ⇒ 阻塞 %d**） / "
             "条目被删但仍漂移 %d（阻塞）⇒ %s"
             % (s["new_drift"], s["new_drift_out_of_scope"], s["known_drift"], s["paydown"],
                s["stale_baseline_entry"], s["stale_baseline_blocking"],
                s.get("dropped_baseline_entry", 0), s["verdict"].upper()))
    if s.get("tri_state") is not None:
        L.append("退出码（三态，实现 = `tri_state()`，与本节结论同源）：%s"
                 % EXIT_LABELS.get(s["tri_state"], s["tri_state"]))
    bd = s.get("burn_down") or {}
    if bd.get("active"):
        net = bd.get("net") or {}
        L.append("burn-down 预算（生效配置读 `--base` 那一份，`scope=%s` = 本 PR 动了判据面时"
                 "要求净消减）：条目 %s / 违规码 %s；现剩 条目 %s / 违规码 %s ⇒ %s"
                 % (bd["config"]["scope"], net.get("entries"), net.get("codes"),
                    bd["remaining"]["entries"], bd["remaining"]["codes"],
                    "❌ 未达标" if bd["blocking"] else "达标"))
    for n in bd.get("notes", []):
        L.append(f"· {n}")
    for r in bd.get("reasons", []):
        L.append(f"❌ [burn-down] {r}")
    if rep["unimplemented"]:
        L.append("未实装（**不用恒真判断凑数**）：" + "、".join(u["id"] for u in rep["unimplemented"]))
    L.append("-" * 78)
    # ⚠️ `--regen-baseline` 只见于**有结论**的阻塞项（#5151 判据 3「防诱导」）：判据不可判时
    # 给出这条建议，等于诱导读者"凭一次判据异常把合法豁免删掉"。不可判的情形已在上面单独
    # 打印「先修判据」，这里**不许**再补一句破坏性建议。
    if s["new_drift"] or s["stale_baseline_entry"] or s.get("dropped_baseline_entry"):
        L.append("怎么改（按判据逐条）：")
        for c in rep["checks"]:
            if c["new_drift"] or c.get("stale_baseline_entry"):
                L.append(f"  · [{c['id']}] {c['remedy']}")
        if unjudgeable:
            L.append("  ⚠️ 本次还有**不可判**的判据（见上）：`--regen-baseline` **不能**用来消它们的账"
                     " —— 先把判据修好，再谈基线。")
        L.append("  · 若确认这些是**应接受的存量**（不是新增回归）："
                 f"`python3 scripts/drift_audit.py --regen-baseline --reason '<你在 PR 里写的理由>'`，"
                 f"并把基线变更一起提交。")
    return "\n".join(L)


def load_base_baseline(a: Audit, rel: str = DEFAULT_BASELINE) -> dict | None:
    """读 `--base`（通常是 `origin/main`）上的基线清单（不存在/读不出 → None）。

    为什么需要它：全量对账要回答两个方向的问题 ——「记了却不再漂移」（陈旧）与
    **「原本记了、现在仍漂移、却被删掉」**（偷偷缩短）。后者只能拿**基线那一份**当参照物
    （本 PR 的清单正是被审对象）。burn-down 的**生效配置**同样只认它（自证式豁免的反面）。
    """
    text = a.read(rel, a.base)
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return None


def build_baseline(rep: dict, reason: str) -> dict:
    """按本次审计的实测读数重建基线（`--regen-baseline` 的机械修复）。"""
    entries = {}
    for c in rep["checks"]:
        ent: dict[str, int] = {}
        for f in c["findings"]:
            if f["env"] or f["always"]:
                continue  # 环境漂移永不进基线（见 Finding 文档）
            ent[f["key"]] = ent.get(f["key"], 0) + 1
        entries[c["id"]] = ent
    return {
        "_comment": "漂移审计的**存量**违规清单（burn-down）。计数是「该 SHA 上判出的存量漂移」，"
                    "**不是**『这些永远豁免』。",
        "regenerate_command": REGEN_COMMAND,
        "_when_to_regen": "① 你修好了某条存量漂移（门禁会告诉你：**全量对账**，不再限于你 diff 命中的文件）；"
                          "② 别人合并了漂移修复 ⇒ 重跑审计后重生成，把已修好的条目删掉；"
                          "③ 判据集合本身变化（新增/改名）⇒ 必须重生成。",
        "_scope_note": "「已不再漂移 ⇒ 必须移除」是**全量对账**（#4045）：清单里任何条目都必须在"
                       "**全库重算**里仍然真的漂移，**不再限于本次 diff 命中的文件**；反向同样成立 ——"
                       "`origin/main` 记着、现在仍漂移却被删掉的条目会**阻塞**（删条目 = 偷偷缩短）。"
                       "判据本体在 `.github/case_trust_gate.py` 的 `reconcile_baseline`（本脚本 import 复用，"
                       "不复制第二套口径）。",
        # ⚠️ 本模板**不许写死存量条数**（issue #5082）：它原先把存量条数写死在正文里
        #    （旧读数 = 65，burn-down 之后真值已变小）⇒ **每次重生成都把腐烂的读数再抄一遍**，
        #    而没有任何东西会因此变红（`hardcoded-count` 当时登记为未实装 —— 这正是该登记要治的形态）。
        #    修法 = **现取**：指向审计自己末行的读数。守卫 = 本句产出的正文里不得出现
        #    「写死的存量条数」句式（`tests/unit_ci_workflows/test_doc_present_value_guard.py`）。
        "_burn_down_note": "`burn_down` 块 = 每 PR 最低净消减（默认 ≥1 条）。"
                           "**不设 `deadline` / `priority_deadline`**（未设 = 该两条不生效）："
                           "本门禁的存量是**跨目录**条目（`docs/**` / `tests/**` / "
                           "`scripts/**` / `.github/workflows/**` …；**现值不写死** —— 现取 "
                           "`python3 scripts/drift_audit.py --check --base origin/main` 末行的"
                           "「现剩 条目 N / 违规码 M」），没有单一 owner 能在某个日期前"
                           "清零；照抄 case-trust 的到期日只会造出一条**必然红且无人能修**的判据"
                           "（到期日一旦写进 `--base` 那一份，按『只许收紧』还改不回来）。"
                           "何时设：存量缩到可归属的范围、或用户明确给定日期时。"
                           "（实证：首个版本照抄了 `_date()` 的 fail-closed 默认值 ⇒ 未设的日期被"
                           "当成 `0000-00-00` = **已到期** ⇒ 每个 PR 都红。）"
                           ""
                           "（**生效配置读 `--base` 那一份**，本 PR 改不动本次判定）。"
                           "`scope=case_touching_prs` 沿用 `case_trust_gate` 的**同一套取值**"
                           "（那边=『本 PR 改了用例文件』，这边=『本 PR 动了**判据面**』：基线文件本身，"
                           "或引入新的存量条目）—— 判据本体是 `case_trust_gate.burn_down_verdict`，"
                           "**本脚本不复制、也不另造 scope 名**（实证：自造一个 gate 不认识的 scope "
                           "名会被静默判成「不在范围内」= 预算形同虚设）。"
                           "范围放大到「任何改了受管面的 PR」会让无关 PR 全红（假红）。",
        "_entry_key_note": "条目 key 为 `<文件或分量>|<判据内部标识>`，**不含行号** —— "
                           "否则改一行就换 key，『只许缩短』会退化成随机红。",
        "schema": BASELINE_SCHEMA,
        "policy_version": POLICY_VERSION,
        "generated_at": rep["generated_at"],
        "anchor_sha": rep["base"],
        "cases_fingerprint": rep["cases_fingerprint"],
        "reason": reason,
        # 默认预算：每 PR ≥1 条净缩（`--base` 那一份生效；本 PR 写进清单的这份是**给后续 PR** 的）
        "burn_down": {"per_pr_min": 1, "metric": "entries",
                      # ⚠️ `metric` / `scope` 的**取值与语义都归 `case_trust_gate`**
                      # （本脚本不定义、也不改写；`burn_down_verdict` 对未知口径 fail-closed）：
                      # · `metric=entries` = 只认**整条销账**（该条目真的从清单消失）。
                      #   本门禁的基线条目是 `{key: 计数}`，计数 >1 的条目在中转形态里被摊成
                      #   多条码 ⇒ `codes` 口径下"收窄"就能过门禁，正是 #4180 收紧掉的口径；
                      # · `scope=case_touching_prs` = 本 PR **动了判据面**（基线文件本身 /
                      #   引入新的存量条目）；取值必须落在 gate 认识的那两个里，语义见
                      #   上面的 `_burn_down_note`。
                      "scope": "case_touching_prs"},
        "entries": entries,
    }


# ═══════════════════════════════════════════════════════════════════════════
# 归零条目的**外科手术式销账**（`--prune-zeroed`，issue #7127；实例 #7117）
# ═══════════════════════════════════════════════════════════════════════════
def prunable_zeroed(rep: dict, baseline: dict, *,
                    offline: bool) -> tuple[dict[str, list[str]], list[str]]:
    """本次审计**实测归零**的基线条目 ⇒ `({判据 id: [key, …]}, [拒绝理由, …])`。

    **为什么需要一条命令**：有一族基线条目是**运行态**的（`heartbeat` 判据的
    `<wf>|paused` / `<wf>|never-succeeded` / `<wf>|stale`）—— 某个 workflow 首次成功 /
    被解停 / 恢复心跳 ⇒ 条目**归零**，而**没有任何提交**会去删它 ⇒ `--check` 此后每次 run
    都红、每次都往值班 issue 追一条评论（实测：已随 issue #9233 删除的 C 端 H5 发布腿的 `|never-succeeded`
    归零后近 40 次 run 里 **39 红**）。**归零是外部事件的结果，不该靠人记得删。**

    **为什么不能用 `--regen-baseline` 交差**（#5151 治过的形态）：那是**全量重建**，
    会把「本轮**没能重算**」的判据（CI 上 `sync-copy` 恒 `unknown` / 判据崩溃 / `--offline`）
    名下的**合法豁免一起删掉** —— 凭一次"没跑出结论"永久销掉真豁免。本函数只认**点名**：

    · 采取面 = 报告里 `stale_baseline_blocking` 点名的 key。该名单已由 `compare_baseline`
      按「该判据**本轮真的重算过**」筛过一遍（没跑出结论的走 `stale_baseline_unverifiable`），
      这里**再核一次**（双重保险：名单与状态不同源 ⇒ 拒绝，而不是照删）。
    · fail-closed（调用方**一个字都不许写**）：新增漂移 / 被删条目 / burn-down 阻塞 /
      任一判据 `error` / 被点名条目所属判据本轮没跑出结论（`error` / `unknown` /
      `not_applicable` / 判定面为空 / 需网络而本次离线）⇒ 返回具名理由。
      理由：**归零 ≠ 已不再漂移**（`#5151` 的教训）—— "没跑" 必须长得像 "没跑"。
    · 幂等：没有点名条目 ⇒ `({}, [])`（调用方零动作，exit 0）。
    """
    s = rep.get("summary") or {}
    blockers: list[str] = []
    if s.get("new_drift"):
        blockers.append(f"本次审计有**新增漂移** {s['new_drift']} 条（面内阻塞）⇒ 先修漂移，别动基线")
    if s.get("dropped_baseline_entry"):
        blockers.append(f"本次审计有 **被删但仍漂移** 的条目 {s['dropped_baseline_entry']} 条"
                        f"（反向对账阻塞：删条目 = 偷偷缩短）")
    if (s.get("burn_down") or {}).get("blocking"):
        blockers.append("burn-down 预算未达标（阻塞）⇒ 那是「本次该净缩」的事，不是本命令的事")
    for c in rep.get("checks", []):
        if c["status"] == "error":
            blockers.append(f"[{c['id']}] 判据**自身异常**（{c.get('error') or '?'}）⇒ 先修判据")

    named: dict[str, list[str]] = {}
    for c in rep.get("checks", []):
        keys = list(c.get("stale_baseline_blocking") or [])
        if not keys:
            continue
        why = None
        if c["status"] in ("error", "unknown", "not_applicable"):
            why = f"本轮状态 `{c['status']}`（没跑出结论）"
        elif c.get("env_findings"):
            why = "判定面为空（`empty-surface`：结论无从谈起）"
        elif c.get("network") and offline:
            why = "本判据需要网络而本次 `--offline`（gh 不可达 ⇒ 不是「已归零」）"
        if why:
            blockers.append(f"[{c['id']}] 被点名的条目 {keys} 所属判据**本轮没跑出结论**：{why}"
                            f" ⇒ 一条都不许动（先修判据 / 去掉 `--offline`）")
            continue
        cur = (baseline.get("entries") or {}).get(c["id"]) or {}
        absent = [k for k in keys if k not in cur]
        if absent:
            blockers.append(f"[{c['id']}] 报告点名了 {absent}，而当前清单里没有这些条目"
                            f"（读数与清单不同源）⇒ 拒绝动手")
            continue
        named[c["id"]] = sorted(keys)
    return named, blockers


def prune_baseline(baseline: dict, named: dict[str, list[str]], reason: str,
                   rep: dict) -> dict:
    """把点名条目**逐条删掉**（其余字段与条目**逐字保留** —— 这不是重建，是外科手术）。

    `reason` / `generated_at` / `anchor_sha` 按既有字段口径更新（与 `build_baseline` 同源）：
    销账必须留下**为什么**（这个字段是读者唯一能看到的原因），且 `generated_at` 必须是
    **本次审计**的时刻（否则"上次重生成是什么时候"会过期成假真值）。
    """
    out = json.loads(json.dumps(baseline, ensure_ascii=False))   # 深拷贝：只改点名的那几个桶
    entries = out.setdefault("entries", {})
    for cid, keys in named.items():
        bucket = dict(entries.get(cid) or {})
        for k in keys:
            bucket.pop(k, None)
        entries[cid] = bucket
    out["generated_at"] = rep["generated_at"]
    out["anchor_sha"] = rep["base"]
    out["reason"] = reason
    return out


def tri_state(rep: dict, *, check: bool, strict_stale: bool, fail_on_unknown: bool,
              allow_unknown: tuple[str, ...] = ()) -> int:
    """**三态退出码**（`0` 通过 / `1` 判红 / `3` **不可判**）—— 单一实现，与报告同源（#5151）。

    为什么必须有 `3`：原先"判据自身异常"与"判据说没有漂移"都表现为 `findings` 为空，调用方
    （含人）只能读成"没问题"；而 `--check` 又把 `error` 折成 `1`，与"确实有漂移"同码 ⇒
    「没跑出结论」这个状态在接口上**不存在**。实证后果见模块头（9 条合法豁免差点被删）。

    · `1` = **有结论的红**（新增/陈旧/被删/预算未达标）——**优先于** `3`：一次审计里既有真漂移
      又有崩溃时，先修漂移，别让"不可判"盖住"确实有问题"（诊断行的 `verdict` 同序）。
    · `3` = **不可判**：某判据崩溃（`error`），或声明了"未知也当失败"时出现整体未知（
      `--fail-on-unknown`，定时腿用）。**没声明该开关时 `unknown` 仍只报告**（`0`）——
      这是**既有语义，没有放宽**：CI runner 上活锚天然不存在（`skill-anchor` 恒 `unknown`），
      把 `unknown` 无条件折成非零 = 每个 PR 常红。
    · `allow_unknown`（`--allow-unknown <check-id>`，可重复）= **逐条点名**的豁免：只有名单里的
      判据 id 不参与上面那条"未知折非零"。**粒度就是这条豁免存在的理由**：CI runner 上活锚
      **天然不存在** ⇒ `skill-anchor` **结构性恒 `unknown`** ⇒ 定时腿**永远**红（与"有没有漂移"
      无关），而"干脆关掉 `--fail-on-unknown`"会**顺带放行**心跳/网络类的未知 —— 那正是该开关
      要拦的假绿。名单的合法性由 `unknown_exemption_errors()` **当场**核对（不兑现 ⇒ `exit 2`，
      根本进不到本函数）。
    · `2` 仍留给 `--regen-baseline` 缺 `--reason` 的用法错误（`main()` 里，与本函数无关）。
    """
    if not check:
        return 0
    s = rep["summary"]
    if s["new_drift"] or s["stale_baseline_blocking"] or s["dropped_baseline_entry"] \
            or (s.get("burn_down") or {}).get("blocking"):
        return 1
    if strict_stale and (s["stale_baseline_entry"] or s["new_drift_out_of_scope"]):
        return 1
    allowed = set(allow_unknown or ())
    if any(c["status"] == "error" for c in rep["checks"]):
        return 3
    if fail_on_unknown and any(c["status"] == "unknown" and c["id"] not in allowed
                               for c in rep["checks"]):
        return 3
    return 0


def unknown_exemption_errors(rep: dict, allow_unknown) -> list[str]:
    """`--allow-unknown <check-id>` 的**反向判据**：豁免必须"当场兑现"（issue #3951）。

    为什么必须有（否则它就是一个 blanket bypass）：名单一旦腐烂（判据改名 / 活锚真的装上 /
    判据崩成 `error`），"我声明过豁免"会**静默**变成"这条永远不判" —— 而那正是本审计要治的
    形态（豁免一条不存在的漂移 = 未来的假真值）。故两种形态都**当场判用法错误（`exit 2`）**：

    · 名单里的 id 在本次报告里**不存在**（判据改名 / 打错字）；
    · 该 id 本次状态**不是 `unknown`**（它已经能判了 ⇒ 豁免该撤；`error` 更不许被豁免）。

    返回人读的问题串（空列表 = 名单兑现）。
    """
    by_id = {c["id"]: c for c in rep.get("checks", [])}
    out: list[str] = []
    for cid in allow_unknown or ():
        c = by_id.get(cid)
        if c is None:
            known = "、".join(sorted(by_id)) or "（本次没跑任何判据）"
            out.append(f"`--allow-unknown {cid}`：本次报告里**没有这个判据 id**（改名了？打错了？）"
                       f"—— 现有判据：{known}")
        elif c["status"] != "unknown":
            out.append(f"`--allow-unknown {cid}`：它本次的状态是 `{c['status']}`，**不是 `unknown`** "
                       f"⇒ 这条豁免已经用不上了（能判的判据不许豁免），请把它从名单里删掉")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="统一漂移审计（真相源契约）")
    ap.add_argument("--repo", default=".", help="仓库根（默认当前目录）")
    ap.add_argument("--base", default="origin/main", help="比较基准 revision（默认 origin/main）")
    ap.add_argument("--baseline", default=None, help=f"基线 JSON（默认 {DEFAULT_BASELINE}）")
    ap.add_argument("--check", action="store_true", help="门禁模式：新增漂移 ⇒ 非零退出")
    ap.add_argument("--stale-scope", choices=["diff", "none"], default="diff",
                    help="是否按 PR 上下文判阻塞（默认 diff）；`none` = 无 PR 上下文"
                         "（纯审计 / 定时树）⇒ 陈旧条目与面外新增都只报告不阻塞")
    ap.add_argument("--regen-baseline", action="store_true", help="重生成基线（必须带 --reason）")
    ap.add_argument("--prune-zeroed", action="store_true",
                    help="**只**删本次审计**实测归零**的基线条目（= 报告里 "
                         "`stale_baseline_blocking` 点名的那些 key；issue #7127）。"
                         "与 `--regen-baseline` 不同：它**不重建**清单 ⇒ 不会连带删掉"
                         "「本轮没跑出结论」的判据名下的合法豁免（#5151）。"
                         "fail-closed：有其它阻塞 / 被点名条目所属判据没跑出结论 ⇒ 拒绝动手"
                         "（exit 1，一个字都不写）；没有可删的条目 ⇒ 零动作 exit 0（幂等）。")
    ap.add_argument("--reason", default="", help="重生成基线的理由（写进基线 JSON，PR 里要说明）")
    ap.add_argument("--json", dest="json_out", default=None, help="机器可读报告输出路径")
    ap.add_argument("--only", default=None, help="只跑这些判据（逗号分隔）")
    ap.add_argument("--host-workflow", default=None,
                    help=f"正在执行本审计的 workflow（默认读环境 {HOST_WORKFLOW_ENV}）；"
                         f"`heartbeat` 据此把**自身**从心跳判据里排除（issue #5743）；"
                         f"传空串 = 本次没有宿主（本地 / 夹具）")
    ap.add_argument("--offline", action="store_true", help="跳过网络判据（心跳记未知）")
    ap.add_argument("--fail-on-unknown", action="store_true", help="未知也当失败（定时任务用）")
    ap.add_argument("--allow-unknown", action="append", default=None, metavar="CHECK_ID",
                    help="**逐条点名**的未知豁免（可重复；只影响 `--fail-on-unknown` 这一关）。"
                         "判据的 status/notes 照旧打印（不写成通过）；名单不兑现（id 不存在 / "
                         "它本次不是 unknown）⇒ 用法错误 exit 2 —— 免得豁免腐烂成 blanket bypass。")
    ap.add_argument("--strict-stale", action="store_true",
                    help="**定时审计腿**：面外新增漂移也阻塞（陈旧条目自 #4045 起一律阻塞，"
                         "与本开关无关）。PR 门禁**不要**开：面外新增多半来自并行包刚合并进 "
                         "main 的文件，硬阻塞 = 假红（#3846 / 实证 run 34914147884）。")
    ap.add_argument("--live-anchor", default=None, help="活锚目录（默认 ~/.dsh/.agent-presets/migao）")
    ap.add_argument("--gh-fixture", default=None, help="gh run list 的假数据（L0 夹具用）")
    ap.add_argument("--now", default=None, help="基准时刻 ISO8601（L0 夹具用）")
    ap.add_argument("--list-checks", action="store_true", help="打印判据集合（机器可读）")
    args = ap.parse_args(argv)
    # `--repo` 锚到**git 工作树根**（不是调用时的 cwd）：否则子目录形态下判定面会静默缩小。
    repo = _anchor_git_root(Path(args.repo))

    if args.list_checks:
        print(json.dumps({
            "checks": [{"id": c.id, "invariant": c.invariant, "title": c.title,
                        "judgment": c.judgment, "remedy": c.remedy,
                        "network": c.network, "min_evaluated": c.min_evaluated}
                       for c in CHECKS],
            "unimplemented": unimplemented_entries(repo),
        }, ensure_ascii=False, indent=2))
        return 0

    baseline_path = Path(args.baseline) if args.baseline else repo / DEFAULT_BASELINE
    baseline = load_baseline(baseline_path)
    now = _parse_ts(args.now) if args.now else None
    a = Audit(repo, base=args.base, offline=args.offline, now=now,
              live_anchor=Path(args.live_anchor) if args.live_anchor else None,
              gh_fixture=Path(args.gh_fixture) if args.gh_fixture else None,
              host_workflow=args.host_workflow)
    only = [x.strip() for x in args.only.split(",")] if args.only else None
    # `--stale-scope none` = 无 PR 上下文（纯审计 / 定时树）：陈旧条目与面外新增都只报告；
    # 默认 `diff` = 门禁口径：**全量对账**的陈旧/被删条目一律阻塞（#4045），
    # 新增漂移只对**本 PR 改动面** fail-closed（见 `_in_scope`）。
    changed = changed_files(a) if args.stale_scope == "diff" else None
    base_baseline = load_base_baseline(a)
    rep = run_audit(a, baseline, only, changed, base_baseline)

    # `--allow-unknown` 的**反向判据**先于一切动作（含 `--regen-baseline` 的写盘）：声明了豁免
    # 就必须当场兑现，否则它就是"我声明过 ⇒ 这条以后永远不判"的腐烂入口（issue #3951）。
    allow_unknown = list(args.allow_unknown or [])
    skipped = {c["id"] for c in rep["checks"]}
    rep["summary"]["unknown_exempt"] = sorted(cid for cid in allow_unknown if cid in skipped)
    exempt_errors = unknown_exemption_errors(rep, allow_unknown)
    if exempt_errors:
        # 报告**照常打印**：只报"名单过期"而藏起判据现在的真实状态，读的人就看不到**它为什么过期**
        # （活锚真的装上了？判据崩了？）—— 判红必须可归因（`migao-acceptance`）。
        # 本路径**不打印**「退出码（三态）」那一行（`tri_state` 还没算）：免得给出与 `exit 2` 相反的说法。
        print(render_summary(rep, baseline))
        if args.json_out:
            # 机器可读报告**照旧落盘**：用法错误不该让下游读数（如面外新增条数）凭空消失。
            # ⚠️ 这里**不写** `summary.tri_state`：本条路径的返回码是**用法错误**（`2`），
            # 不是三态判定 —— 写了就会让报告声称一个没算过的结论。
            Path(args.json_out).write_text(
                json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        for msg in exempt_errors:
            print(f"❌ {msg}")
        print("❌ 用法错误（exit 2）：`--allow-unknown` **只许**登记『本次真的是 `unknown`』的判据 —— "
              "判据改名 / 活锚真的装上了 / 判据崩成 `error`，都必须把名单改回来（豁免只许缩短）。")
        return 2

    if args.prune_zeroed:
        # ── 归零条目的**外科手术式销账**（issue #7127；`.github/workflows/drift-baseline-reconcile.yml` 调用）──
        # 顺序即安全顺序：**先判能不能动，再决定动不动，最后才写盘**（fail-closed 的写盘只有一处）。
        if args.regen_baseline:
            print("❌ `--prune-zeroed` 与 `--regen-baseline` 互斥：前者只删点名条目（外科手术），"
                  "后者**全量重建**清单（会连带删掉没跑出结论的判据名下的豁免，#5151）"
                  "—— 口径不同，不许混用")
            return 2
        if args.stale_scope != "diff":
            # `--stale-scope none` 下 `stale_baseline_blocking` **结构性恒为空** ⇒ 「没有可删的」与
            # 「无法判定」不可区分 ⇒ 那正是"静默当绿"的入口，必须在入口处拒绝。
            print(f"❌ `--prune-zeroed` 需要 PR 上下文（当前 `--stale-scope {args.stale_scope}`）"
                  f"⇒ 本轮 `stale_baseline_blocking` 恒为空，「没有可删的」与「无法判定」不可区分")
            return 2
        named, blockers = prunable_zeroed(rep, baseline, offline=args.offline)
        if blockers:
            print(render_summary(rep, baseline))
            for b in blockers:
                print(f"❌ 拒绝销账（fail-closed，**一个字都没写**）：{b}")
            print("   ⇒ 本命令**只**删「实测归零且该判据本轮真跑出结论」的条目；"
                  "其它阻塞按各自的出口处置（修漂移 / 修判据 / 需要重建时才走 "
                  f"`{REGEN_COMMAND}`，且理由要写进 PR）。")
            return 1
        if not named:
            print(render_summary(rep, baseline))
            print("✅ 没有「实测归零」的基线条目 ⇒ **零动作**（幂等：文件未被改动，exit 0）")
            return 0
        total = sum(len(v) for v in named.values())
        # 销账清单既进 stdout（可 grep：`PRUNED <判据 id> <key>`）也进 `reason`（**落进文件**）——
        # 只打 stdout 的话，事后读基线的人看不到"为什么少了这几条"。
        listing = "、".join(f"{cid}|{k}" for cid, ks in sorted(named.items()) for k in ks)
        reason = args.reason.strip() or (
            f"自动销账（`--prune-zeroed`）：本次审计**实测归零**的基线条目 {total} 条"
            f"（{listing}）⇒ 按「台账只许缩短」的全量对账逐条删掉；**未**重建清单"
            f"（`--regen-baseline` 会连带删掉没跑出结论的判据名下的合法豁免，#5151）")
        new_baseline = prune_baseline(baseline, named, reason, rep)
        baseline_path.parent.mkdir(parents=True, exist_ok=True)
        baseline_path.write_text(
            json.dumps(new_baseline, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8")
        print(render_summary(rep, baseline))
        for cid, ks in sorted(named.items()):
            for k in ks:
                print(f"PRUNED {cid} {k}")
        print(f"✓ 基线条目已销账：{total} 条 → {baseline_path}"
              f"（anchor={rep['base'][:12]}，reason={reason!r}）")
        return 0

    if args.regen_baseline:
        if not args.reason.strip():
            print("❌ --regen-baseline 必须带 --reason（PR 里要说明为什么重生成基线）")
            return 2
        new_baseline = build_baseline(rep, args.reason)
        entries = new_baseline["entries"]
        baseline_path.parent.mkdir(parents=True, exist_ok=True)
        baseline_path.write_text(
            json.dumps(new_baseline, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8")
        total = sum(len(v) for v in entries.values())
        print(f"✓ 基线已重生成：{baseline_path}（{total} 条，anchor={rep['base'][:12]}，"
              f"reason={args.reason!r}）")
        return 0

    # 三态退出码**先算、再打印**：报告里的 `summary.tri_state` 与进程退出码同源（#5151），
    # 免得读者从 "verdict" 猜退出码（两者一度可以相反）。
    rc = tri_state(rep, check=args.check, strict_stale=args.strict_stale,
                   fail_on_unknown=args.fail_on_unknown,
                   allow_unknown=tuple(allow_unknown))
    rep["summary"]["tri_state"] = rc
    if rc == 0 and rep["summary"]["verdict"] == "unknown":
        # 豁免生效时抬头必须**同时**说出两件事：**没有漂移**（rc=0）与**确有一条判据没结论**。
        # 写成 `ok` 是否认后者；写成 `unknown` 与 rc=0 相反 —— 本审计治过的正是这种
        # "结论与实现相反"（抬头 OK 而 rc=1，见 `run_audit` 里 verdict 的排序注释）。
        rep["summary"]["verdict"] = "unknown-exempt"
    print(render_summary(rep, baseline))
    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"（机器可读报告 → {args.json_out}）")

    return rc


if __name__ == "__main__":
    sys.exit(main())
