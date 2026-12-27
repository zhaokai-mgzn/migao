# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI / 流程结构类 L0 不变式统一挂 MC-012。）
"""CI 限流治理：GitHub App 安装令牌接线的类级守卫（issue #10670，关联 #9909）。

## 病

守卫 / 维护 workflow 的 `gh` 调用共用同一枚用户 PAT（与本地 `gh` 抢同一个 5,000/h 池 +
二级限流池）或内置 `GITHUB_TOKEN`（1,000/h/仓库，实测 3 个并发 PR 打穿）。#9909 一天 5 次
「互不相关的守卫同时 403 假红」，PR 拖 30–90 分钟。

修法 = 热路径优先用**仓库专用 GitHub App 安装令牌**（5,000/h/安装，独立二级限流池）：

    ${{ steps.ci-app-token.outputs.token || secrets.AUTOMERGE_PAT || secrets.GITHUB_TOKEN }}

无 App 配置（或 fork / dependabot PR 不投递 secrets）时**自动回落**现有凭据，不卡任何门禁。

## 本文件锁什么（**未登记即红**）

| # | 判据 | 回归时会怎么红 |
|---|---|---|
| 1 | 所有 workflow 的 API 凭据值（step `env` / `with`）若引用内置/PAT 令牌，必须写成 App 令牌在前、既有回落链在后 | 改回裸 `${{ github.token }}` / 裸 PAT ⇒ 具名红 |
| 2 | 用到凭据的 job 必须有且只有 1 个 `id: ci-app-token` 步（`actions/create-github-app-token@v3`），参数 = `vars.CI_APP_ID` + `secrets.CI_APP_PRIVATE_KEY` | 删步 / 换 action / 换参数 ⇒ 红 |
| 3 | 该步必须 `if:` 门控：仅当 `vars.CI_APP_ID` 非空且「非 pull_request 事件，或同仓 PR 且 actor 不是 dependabot」时铸造（fork/dependabot 拿不到 secrets，硬铸会让整条腿红） | 删掉 fork / dependabot 门控 ⇒ 红 |
| 4 | App 令牌步必须排在**所有**使用它的步骤之前（step 输出只能被后面的步骤消费） | 把该步挪到使用步之后 ⇒ 红 |
| 5 | `secrets.CI_APP_PRIVATE_KEY` 只许出现在 `actions/create-github-app-token` 步的 `with.private-key`，不许进 env / run / 其它 with | 把私钥塞进 env 或 `echo` ⇒ 红 |
| 6 | 合并凭据（`automerge.yml` 两个 arm job 的 `AUTOMERGE_PAT` / `FALLBACK_TOKEN`）显式豁免 —— 那两处是「避免 GITHUB_TOKEN 合并抑制」的既有设计，由 `test_automerge_merge_credential.py` 单独钉住 | 其它任何 job/env 用同名豁免 ⇒ 红（豁免按 (workflow, job, env key) 精确匹配） |
| 7 | 扫描面非空自证：覆盖 workflow / job / 凭据步的下界 | 判据空跑（全删 / 解析空集）⇒ 红 |

## 边界（照实登记）

- 本文件是**静态接线**判据，不证明 GitHub App 已创建 / secret 已配置 / 令牌真的生效
  （那是运行期读数：`pr-check.yml` 的「凭据来源读数」日志 + 人工配置步骤见
  `docs/deployment/ci-github-app-token.md`）；
- 不判 App 权限是否足够（由真实 run 的失败暴露）；
- 不覆盖 `.github/scripts/**` 里直接读 `GH_TOKEN` 的脚本（它们只消费 env，凭据由 workflow 注入）；
- 合并凭据的两个 arm job 仍走 `AUTOMERGE_PAT`（有单独判据），不在本文件的 App 令牌范围内。
"""
from __future__ import annotations

import copy
import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"

#: 唯一的 App 令牌步 id / action / 输入（三处都必须与 workflow 实际接线一致）。
MINT_STEP_ID = "ci-app-token"
MINT_ACTION = "actions/create-github-app-token@v3"
MINT_IF_FRAGMENTS = (
    "vars.CI_APP_ID != ''",
    "github.event_name != 'pull_request'",
    "github.event.pull_request.head.repo.full_name == github.repository",
    "github.actor != 'dependabot[bot]'",
)
APP_SECRET = "secrets.CI_APP_PRIVATE_KEY"
SHARED_TOKENS = ("secrets.GITHUB_TOKEN", "github.token", "secrets.AUTOMERGE_PAT")
#: 凭据值的唯一合法形态：App 令牌在前 + 既有回落之一在后。
APP_VALUE_RE = re.compile(
    r"^\$\{\{\s*steps\.ci-app-token\.outputs\.token\s*\|\|\s*"
    r"(?:secrets\.GITHUB_TOKEN|github\.token|"
    r"secrets\.AUTOMERGE_PAT\s*\|\|\s*secrets\.GITHUB_TOKEN)\s*\}\}$"
)
#: 只读存在性比较（不是把凭据交给某个步骤）—— 不算 token 值。
PRESENCE_RE = re.compile(r"(?:!=|==)\s*''")
#: 合并凭据豁免（精确到 workflow :: job :: env key）；由 test_automerge_merge_credential.py 单独钉住。
MERGE_CREDENTIAL_EXEMPT = frozenset({
    ("automerge.yml", "enable-auto-merge", "AUTOMERGE_PAT"),
    ("automerge.yml", "enable-auto-merge", "FALLBACK_TOKEN"),
    ("automerge.yml", "enable-auto-merge-bot-safe", "AUTOMERGE_PAT"),
    ("automerge.yml", "enable-auto-merge-bot-safe", "FALLBACK_TOKEN"),
})


def _docs() -> dict[str, dict]:
    docs: dict[str, dict] = {}
    for path in sorted(WORKFLOWS_DIR.glob("*.yml")):
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
        assert isinstance(doc, dict), f"{path.name} 解析失败（不静默跳过）"
        docs[path.name] = doc
    return docs


def _token_contexts(step: dict):
    """(section, key, value) —— 只看 env / with 的字符串值；run 正文不算（它消费 env）。"""
    for section in ("env", "with"):
        block = step.get(section)
        if isinstance(block, dict):
            for key, value in block.items():
                if isinstance(value, str):
                    yield section, key, value


def _is_shared_token(value: str) -> bool:
    return any(t in value for t in SHARED_TOKENS)


def _problems(docs: dict[str, dict]) -> list[str]:
    """唯一判定实现（真语料与红证共用）。"""
    bad: list[str] = []
    for wf_name, doc in docs.items():
        for key, value in ((doc or {}).get("env") or {}).items():
            if isinstance(value, str) and APP_SECRET in value:
                bad.append(f"{wf_name}: workflow 级 env.{key} 暴露了 {APP_SECRET}（只许 App 令牌步的 with.private-key）")
        jobs = (doc or {}).get("jobs") or {}
        for job_id, job in jobs.items():
            if not isinstance(job, dict):
                continue
            for key, value in (job.get("env") or {}).items():
                if not isinstance(value, str):
                    continue
                if APP_SECRET in value:
                    bad.append(f"{wf_name}::{job_id}: job 级 env.{key} 暴露了 {APP_SECRET}")
                if _is_shared_token(value) and not PRESENCE_RE.search(value):
                    bad.append(
                        f"{wf_name}::{job_id}: job 级 env.{key} 用了共享凭据（job 级 env 读不到 steps 输出，"
                        f"必须移到 step 级并用 App 令牌回落链）: {value}"
                    )

            steps = job.get("steps") or []
            mint_indexes = [i for i, s in enumerate(steps)
                            if isinstance(s, dict) and s.get("id") == MINT_STEP_ID]
            token_steps: list[int] = []
            for i, step in enumerate(steps):
                if not isinstance(step, dict):
                    continue
                for section, key, value in _token_contexts(step):
                    if not _is_shared_token(value) or PRESENCE_RE.search(value):
                        continue
                    if (wf_name, job_id, key) in MERGE_CREDENTIAL_EXEMPT:
                        continue
                    token_steps.append(i)
                    if not APP_VALUE_RE.match(value.strip()):
                        bad.append(
                            f"{wf_name}::{job_id}::step[{i}].{section}.{key}: API 凭据不是 "
                            f"「App 安装令牌 || 既有回落」形态: {value}"
                        )
            if not token_steps:
                continue
            if len(mint_indexes) != 1:
                bad.append(
                    f"{wf_name}::{job_id}: 有 {len(token_steps)} 个 API 凭据步，但 App 令牌步数="
                    f"{len(mint_indexes)}（必须有且只有 1 个 id={MINT_STEP_ID}）"
                )
                continue
            mint_i = mint_indexes[0]
            mint = steps[mint_i]
            if not str(mint.get("uses") or "").startswith(MINT_ACTION):
                bad.append(f"{wf_name}::{job_id}: App 令牌步 action = {mint.get('uses')!r}（应为 {MINT_ACTION}）")
            cond = re.sub(r"\s+", " ", str(mint.get("if") or ""))
            for fragment in MINT_IF_FRAGMENTS:
                if fragment not in cond:
                    bad.append(
                        f"{wf_name}::{job_id}: App 令牌步 if 缺门控 {fragment!r}（fork/dependabot "
                        f"拿不到 secrets 时不能硬铸）: {cond!r}"
                    )
            with_ = mint.get("with") or {}
            if with_.get("app-id") != "${{ vars.CI_APP_ID }}":
                bad.append(f"{wf_name}::{job_id}: App 令牌步 app-id = {with_.get('app-id')!r}")
            if with_.get("private-key") != f"${{{{ {APP_SECRET} }}}}":
                bad.append(f"{wf_name}::{job_id}: App 令牌步 private-key = {with_.get('private-key')!r}")
            if mint_i >= min(token_steps):
                bad.append(
                    f"{wf_name}::{job_id}: App 令牌步（index {mint_i}）必须排在使用它的步骤"
                    f"（首个 index {min(token_steps)}）之前"
                )
            for j, step in enumerate(steps):
                if not isinstance(step, dict):
                    continue
                run = step.get("run")
                if isinstance(run, str) and APP_SECRET in run:
                    bad.append(f"{wf_name}::{job_id}::step[{j}]: run 正文出现 {APP_SECRET}（私钥不得进脚本）")
                for section in ("env", "with"):
                    block = step.get(section)
                    if not isinstance(block, dict):
                        continue
                    for key, value in block.items():
                        if not isinstance(value, str) or APP_SECRET not in value:
                            continue
                        allowed = (
                            j == mint_i and section == "with" and key == "private-key"
                        )
                        if not allowed:
                            bad.append(
                                f"{wf_name}::{job_id}::step[{j}].{section}.{key}: {APP_SECRET} "
                                f"只许出现在 App 令牌步的 with.private-key"
                            )
    return bad


def _counts(docs: dict[str, dict]) -> tuple[int, int, int]:
    """(覆盖 workflow 数, 覆盖 job 数, API 凭据步数) —— 反空跑自证。"""
    workflows: set[str] = set()
    jobs: set[tuple[str, str]] = set()
    steps = 0
    for wf_name, doc in docs.items():
        for job_id, job in ((doc or {}).get("jobs") or {}).items():
            if not isinstance(job, dict):
                continue
            for step in job.get("steps") or []:
                if not isinstance(step, dict):
                    continue
                hit = False
                for _section, key, value in _token_contexts(step):
                    if not _is_shared_token(value) or PRESENCE_RE.search(value):
                        continue
                    if (wf_name, job_id, key) in MERGE_CREDENTIAL_EXEMPT:
                        continue
                    hit = True
                if hit:
                    steps += 1
                    workflows.add(wf_name)
                    jobs.add((wf_name, job_id))
    return len(workflows), len(jobs), steps


def test_all_workflows_wire_the_app_token() -> None:
    docs = _docs()
    problems = _problems(docs)
    assert problems == [], "\n".join(problems)


def test_guard_surface_is_not_empty() -> None:
    """判据的反空跑锚点：覆盖不少于本仓现取面（下界只许涨）。"""
    workflows, jobs, steps = _counts(_docs())
    assert workflows >= 20, f"覆盖 workflow 数异常低：{workflows}"
    assert jobs >= 25, f"覆盖 job 数异常低：{jobs}"
    assert steps >= 60, f"覆盖 API 凭据步数异常低：{steps}"


def test_red_proofs_each_mutation_is_caught() -> None:
    base = _docs()
    assert _problems(base) == [], "先决条件：真语料必须合规"

    # 1) 把某条 API 凭据改回裸内置令牌 ⇒ 红
    docs = copy.deepcopy(base)
    step = next(
        s for s in docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"]
        if isinstance(s, dict) and s.get("env", {}).get("GH_TOKEN", "").startswith(
            "${{ steps.ci-app-token.outputs.token ||"
        )
    )
    step["env"]["GH_TOKEN"] = "${{ secrets.GITHUB_TOKEN }}"
    assert any("API 凭据不是" in p for p in _problems(docs)), _problems(docs)

    # 2) 删掉 App 令牌步 ⇒ 红
    docs = copy.deepcopy(base)
    steps = docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"]
    docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"] = [
        s for s in steps if not (isinstance(s, dict) and s.get("id") == MINT_STEP_ID)
    ]
    assert any("App 令牌步数=0" in p for p in _problems(docs)), _problems(docs)

    # 3) 弱化 if（去掉 fork / dependabot 门控）⇒ 红
    docs = copy.deepcopy(base)
    mint = next(
        s for s in docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"]
        if isinstance(s, dict) and s.get("id") == MINT_STEP_ID
    )
    mint["if"] = "vars.CI_APP_ID != ''"
    assert any("App 令牌步 if 缺门控" in p for p in _problems(docs)), _problems(docs)

    # 4) 把 App 令牌步挪到所有步骤之后 ⇒ 红（steps 输出只能被后面的步骤消费）
    docs = copy.deepcopy(base)
    steps = docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"]
    mint = next(s for s in steps if isinstance(s, dict) and s.get("id") == MINT_STEP_ID)
    steps.remove(mint)
    steps.append(mint)
    assert any("必须排在" in p for p in _problems(docs)), _problems(docs)

    # 5) 把私钥塞进别的 step 的 env ⇒ 红
    docs = copy.deepcopy(base)
    target = next(
        s for s in docs["pr-check.yml"]["jobs"]["scan-guards"]["steps"]
        if isinstance(s, dict) and s.get("env", {}).get("GH_TOKEN")
    )
    target["env"]["LEAK"] = "${{ secrets.CI_APP_PRIVATE_KEY }}"
    assert any("只许出现在 App 令牌步的 with.private-key" in p for p in _problems(docs)), _problems(docs)
