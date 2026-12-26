# case_ids: MC-012
"""dependabot 分组 PR 的 bot 安全分类（issue #10582）。

automerge.yml 的 bot 安全路径原先只识别「单包 from A to B」标题；
dependabot 的分组 PR（`bump the <group> group in <dir> with <N> updates`）必然判
TITLE_UNPARSEABLE ⇒ 永远不 arm。

本模块只做**只读判定**（arm 仍由 workflow 内联脚本发出）：
- 从 base 检出（GITHUB_WORKSPACE，pull_request_target 下 = base ref）读
  `.github/dependabot.yml`；
- 标题里的 group 必须在该目录下有定义，且 `update-types` 非空、⊆ {minor, patch}
  （**不含 major**）；`applies-to` 只允许缺省 / version-updates / security-updates；
- 改动文件必须在 group 的目录下且是依赖清单/lock 文件白名单（不含 workflow 文件）。

读不到 / 解析失败 / 字段不合规 ⇒ 返回拒绝码（调用方 fail-closed，不得当安全）。
"""
from __future__ import annotations

import re
from pathlib import Path

_TITLE_RE = re.compile(
    r"^(?:(?:chore|build)\(deps(?:-dev)?\):\s*)?"
    r"bump the (?P<group>.+?) group(?: in (?P<dir>\S+))? with (?P<count>\d+) updates?$",
    re.IGNORECASE,
)

_ALLOWED_FILES = frozenset({
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "requirements.txt",
    "requirements.in",
    "requirements-dev.txt",
    "pyproject.toml",
    "poetry.lock",
    "Pipfile",
    "Pipfile.lock",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "gradle.lockfile",
})


def parse_group_title(title):
    """返回 (group, dir|None, count) 或 None（不是分组形态，交回旧分类器）。"""
    m = _TITLE_RE.match((title or "").strip())
    if not m:
        return None
    return m.group("group"), m.group("dir"), int(m.group("count"))


def _load_updates(workspace):
    path = Path(workspace) / ".github" / "dependabot.yml"
    try:
        import yaml

        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("updates"), list):
        return None
    return data["updates"]


def _directories(upd):
    dirs = []
    if isinstance(upd.get("directory"), str):
        dirs.append(upd["directory"])
    if isinstance(upd.get("directories"), list):
        dirs.extend(x for x in upd["directories"] if isinstance(x, str))
    return dirs


def _covers(directory, filename):
    rel = directory.strip("/").rstrip("/")
    return filename.startswith(f"{rel}/") if rel else "/" not in filename


def classify_group_pr(title, files, workspace):
    """返回 None（标题不是分组形态）或 (ok, code, detail)。"""
    parsed = parse_group_title(title)
    if parsed is None:
        return None
    group, directory, count = parsed
    updates = _load_updates(workspace)
    if updates is None:
        return False, "DEPENDABOT_CONFIG_UNREADABLE", (
            "读不到/解析不了 base .github/dependabot.yml ⇒ 无法证实分组 update-types ⇒ 保持人工"
        )

    candidates = []
    for upd in updates:
        if not isinstance(upd, dict):
            continue
        groups = upd.get("groups")
        if not (isinstance(groups, dict) and isinstance(groups.get(group), dict)):
            continue
        for d in _directories(upd):
            if directory is not None and d != directory:
                continue
            candidates.append((d, groups[group]))
    if directory is None:
        # 标题没写目录（如某些安全分组的标题形态）：先用「所有改动文件都落在该目录」反推，
        # 再取**最长前缀**（根目录 "/" 能覆盖任何文件 ⇒ 不加最长前缀会把 `/` 误当候选）；
        # 最长者仍不唯一 ⇒ fail-closed。
        names = [f.get("filename", "") for f in files if isinstance(f, dict)]
        candidates = [(d, g) for d, g in candidates if names and all(_covers(d, n) for n in names)]
        if candidates:
            longest = max(len(d.strip("/")) for d, _ in candidates)
            candidates = [(d, g) for d, g in candidates if len(d.strip("/")) == longest]
    if not candidates:
        return False, "GROUP_NOT_CONFIGURED", (
            "标题里的 group=%r / directory=%r 在 base .github/dependabot.yml 里没有唯一匹配的定义"
            % (group, directory)
        )
    if len(candidates) > 1:
        return False, "GROUP_NOT_CONFIGURED", (
            "group=%r 匹配到多个 directory=%r ⇒ 无法唯一判定 ⇒ 保持人工"
            % (group, [d for d, _ in candidates])
        )
    directory, group_cfg = candidates[0]

    applies = group_cfg.get("applies-to", "version-updates")
    if applies not in ("version-updates", "security-updates"):
        return False, "GROUP_UPDATE_TYPES_UNSAFE", (
            "group %r 的 applies-to=%r 不在允许集合（version-updates / security-updates）"
            % (group, applies)
        )
    types = group_cfg.get("update-types")
    if not isinstance(types, list) or not types or not set(types) <= {"minor", "patch"}:
        return False, "GROUP_UPDATE_TYPES_UNSAFE", (
            "group %r 的 update-types=%r 为空/含 major/不可解析 ⇒ 分组可能含 major 升级 ⇒ 保持人工"
            % (group, types)
        )

    for f in files:
        name = f.get("filename", "") if isinstance(f, dict) else ""
        if not _covers(directory, name):
            return False, "GROUP_FILES_OUTSIDE_DIRECTORY", (
                "改动文件 %r 不在 group 目录 %r 下 ⇒ 保持人工" % (name, directory)
            )
        if Path(name).name not in _ALLOWED_FILES:
            return False, "GROUP_UNSAFE_FILE", (
                "改动文件 %r 不是依赖清单/lock 白名单内的文件 ⇒ 保持人工" % name
            )

    return True, "GROUP_PATCH_OR_MINOR", (
        "分组 PR：group=%r dir=%r count=%d update-types=%r，改动文件全在该目录的清单/lock 白名单内"
        % (group, directory, count, types)
    )
