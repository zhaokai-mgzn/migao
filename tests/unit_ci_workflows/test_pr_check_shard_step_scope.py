# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI / 流程结构类 L0 不变式统一挂 MC-012）
"""PR Check 提速：整仓扫描步**只跑一次**，不许 4 个分片各扫一遍（issue #9922）。

## 读数（2026-12-15，PR Check run 49507303036 的 step 计时）

`ci workflow helper unit tests` 每片固定开销里 `Plaintext credential guard`（整仓扫描）= **25s**，
4 个分片各跑一次 ⇒ 75s 纯重复（且这步与分片无关）。`Generate case artifacts` 4s 同理但未动。

## 本文件锁什么

`ci-workflow-tests` job 里的该步必须带 `if: matrix.shard == '1/4'`（只在第 1 片跑；第 1 片是
required 名 ⇒ 失败照样卡合并）。删掉该条件（= 4 片各扫）或写错分片 ⇒ 判红。
"""

from __future__ import annotations

import copy
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
WORKFLOW = REPO / ".github" / "workflows" / "pr-check.yml"
JOB_ID = "ci-workflow-tests"
# ⚠️ YAML 纯标量里「空白 + #」起注释 ⇒ 源文件写的是 `…issue #6172）`，解析出来只有前半截（原样如此）。
STEP_NAME = "Plaintext credential guard（凭据字面量不得进仓，issue"


def _steps(doc: dict) -> list[dict]:
    return list(((doc.get("jobs") or {}).get(JOB_ID) or {}).get("steps") or [])


def _problems(doc: dict) -> list[str]:
    """唯一判定实现（真用例与注入红证共用）。"""
    steps = [s for s in _steps(doc) if s.get("name") == STEP_NAME]
    if not steps:
        return [f"{JOB_ID} 里找不到「{STEP_NAME}」步（改名/删除 ⇒ 本判据失锚，fail-closed）"]
    step = steps[0]
    want = "matrix.shard == '1/4'"
    if str(step.get("if") or "") != want:
        return [f"该步必须 `if: {want}`（整仓扫描只在第 1 片跑；实际 {step.get('if')!r}）"]
    return []


def test_whole_repo_scan_runs_only_on_the_first_shard() -> None:
    assert _problems(yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))) == []


def test_red_proofs_missing_or_wrong_scope_is_caught() -> None:
    doc = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    assert _problems(doc) == []

    missing_if = copy.deepcopy(doc)
    for s in _steps(missing_if):
        if s.get("name") == STEP_NAME:
            s.pop("if", None)
    assert _problems(missing_if), "删掉 if（= 4 片各扫）必须红"

    wrong_shard = copy.deepcopy(doc)
    for s in _steps(wrong_shard):
        if s.get("name") == STEP_NAME:
            s["if"] = "matrix.shard == '2/4'"
    assert _problems(wrong_shard), "写错分片必须红"

    renamed = copy.deepcopy(doc)
    for s in _steps(renamed):
        if s.get("name") == STEP_NAME:
            s["name"] = STEP_NAME + "（改名）"
    assert _problems(renamed), "步名被改 ⇒ 失锚必须红（不许静默通过）"
