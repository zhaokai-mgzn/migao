# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI/流程结构类 L0 不变式统一挂 MC-012。）
r"""dependabot 降噪配置的 L0 守卫（issue #10578）。

锁住「PR 量」的四条配置口径（改回任一形态都会红）：
1. 每个生态 `schedule.interval` 是 monthly；
2. 每个生态 `open-pull-requests-limit` ≤ 2（0 = 只开安全更新，也算合法）；
3. 开版本更新的生态必须有 patch + minor 分组（一条依赖一个 PR 的形态不允许回潮）；
4. 每个生态必须有 security-updates 分组；`/frontend/bmini-app` 以 limit 0 只吃安全更新。

判红时点名生态 + 目录 + 实际读数；读的是 `origin/main` 检出的同一个文件。
"""
from __future__ import annotations

from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
CONFIG = REPO_ROOT / ".github" / "dependabot.yml"


def _updates():
    data = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))
    assert data.get("version") == 2, "dependabot.yml 必须是 version: 2"
    updates = data.get("updates")
    assert isinstance(updates, list) and updates, "dependabot.yml 缺 updates"
    return updates


def _key(update):
    return f'{update.get("package-ecosystem")}:{update.get("directory")}'


def _groups(update):
    return update.get("groups") or {}


def test_schedules_are_monthly():
    for update in _updates():
        assert update.get("schedule", {}).get("interval") == "monthly", (
            f"{_key(update)} schedule 必须 monthly（避免每周批量产生 PR）"
        )


def test_open_pull_requests_limit_is_two_or_less():
    for update in _updates():
        limit = update.get("open-pull-requests-limit")
        assert isinstance(limit, int) and 0 <= limit <= 2, (
            f"{_key(update)} open-pull-requests-limit 必须在 0~2（实际 {limit!r}）"
        )


def test_version_update_ecosystems_group_patch_and_minor():
    for update in _updates():
        if update.get("open-pull-requests-limit") == 0:
            continue
        version_groups = [
            g
            for g in _groups(update).values()
            if g.get("applies-to", "version-updates") == "version-updates"
            and "*" in (g.get("patterns") or [])
            and {"minor", "patch"} <= set(g.get("update-types") or [])
        ]
        assert version_groups, (
            f"{_key(update)} 缺 patch/minor 版本分组（一条依赖一个 PR 会重新出现）"
        )


def test_every_ecosystem_groups_security_updates():
    for update in _updates():
        security_groups = [
            g
            for g in _groups(update).values()
            if g.get("applies-to") == "security-updates"
            and "*" in (g.get("patterns") or [])
            and {"minor", "patch"} <= set(g.get("update-types") or [])
        ]
        assert security_groups, (
            f"{_key(update)} 缺 security-updates 分组（安全告警会逐条开 PR）"
        )


def test_bmini_app_is_security_only():
    entries = [
        u for u in _updates() if u.get("directory") == "/frontend/bmini-app"
    ]
    assert len(entries) == 1, (
        "bmini-app 必须有且只有一条 npm 配置（安全更新分组）"
    )
    assert entries[0].get("open-pull-requests-limit") == 0, (
        "bmini-app 只接安全更新：open-pull-requests-limit 必须为 0"
    )
