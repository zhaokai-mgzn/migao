#!/usr/bin/env python3
"""页面变更 ⇒ PR body 必须有「UI 多模态验收」证据（`migao-dev-flow` §15.7 的机械判据，issue #10879）。

用户 2026-12-30 裁定：「Playwright 真实登录多模态验收未跑，这个验收环节要作为页面变更的必选项」。

三态退出码：
- 0 = 通过（未命中页面可见面 / 声明「本次没有任何 UI 可见面」/ 证据段齐全且被测 SHA 匹配 head）
- 1 = 判红（命中页面可见面，但证据段缺失 / 不完整 / 判定为「未覆盖」）
- 3 = 无法判定（git diff 失败 / 拿不到 head sha）

PR body 证据段形态（写在 PR description，`migao-dev-flow` §15.7 第 3 条）：

    ## UI 多模态验收

    - 被测 SHA：<commit>
    - 证据：out/ui-acceptance/summary.json（截图：out/ui-acceptance/page.png）
    - 判定：逐条读图结论……
    - 未覆盖项：无

证据段必须有：①「被测 SHA：」且是本次 PR head 的前缀（≥7 位）；② 至少一个截图 / summary.json 路径；
③ 一行「判定：…」且不是「未覆盖」。缺一即红。
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys

#: 页面可见面的路径前缀（与 §15.7 的触发面同口径；测试 / 脚本 / 纯类型不在射程）
UI_FACE_PREFIXES = (
    "frontend/admin-web/src/",
    "frontend/bmini-app/src/",
)

#: §15.7 既有出口：PR body 逐字声明本次没有任何 UI 可见面 ⇒ 豁免
NO_UI_DECLARATION = "本次没有任何 UI 可见面"

SECTION_RE = re.compile(r"^(#{2,4})\s*UI\s*多模态验收\s*$", re.M)
HEADING_RE = re.compile(r"^(#{1,6})\s+", re.M)
SHA_RE = re.compile(r"被测\s*SHA\s*[:：]\s*`?([0-9a-fA-F]{7,40})`?")
VERDICT_RE = re.compile(r"^\s*[-*]?\s*判定\s*[:：]\s*(.*)$", re.M)
ARTIFACT_RE = re.compile(r"\.(?:png|jpe?g|webp)\b|summary\.json", re.I)
NOT_COVERED_RE = re.compile(r"未覆盖项?\s*[:：]\s*(?!无\b)(\S.*)")


def is_ui_visible(path: str) -> bool:
    """是否命中页面可见面（admin-web / bmini-app 的 src 下页面 / 组件 / 文案）。"""
    p = path.replace("\\", "/")
    return any(p.startswith(prefix) for prefix in UI_FACE_PREFIXES)


def ui_visible_files(paths: list[str]) -> list[str]:
    return [p for p in paths if is_ui_visible(p)]


def evidence_section(body: str) -> str | None:
    """取「## UI 多模态验收」段正文（到下一个同级/更高级标题为止）；没有该段 ⇒ None。"""
    m = SECTION_RE.search(body or "")
    if not m:
        return None
    level = len(m.group(1))
    rest = body[m.end():]
    for h in HEADING_RE.finditer(rest):
        if len(h.group(1)) <= level:
            return rest[: h.start()]
    return rest


def evidence_problems(body: str, head_sha: str) -> list[str]:
    """校验证据段；返回问题清单（空 = 通过）。"""
    section = evidence_section(body)
    if section is None:
        return ["PR body 缺少「## UI 多模态验收」证据段"]

    problems: list[str] = []

    sha_match = SHA_RE.search(section)
    if not sha_match:
        problems.append("证据段缺少「被测 SHA：<commit>」")
    else:
        sha = sha_match.group(1).lower()
        if not head_sha.lower().startswith(sha):
            problems.append(
                f"被测 SHA {sha} 不是本次 PR head（{head_sha[:12]}…）—— 验收必须对本次改动跑，不能沿用旧 commit 的证据"
            )

    if not ARTIFACT_RE.search(section):
        problems.append("证据段缺少截图 / summary.json 路径（只写结论不算证据）")

    verdicts = [v.strip() for v in VERDICT_RE.findall(section)]
    if not verdicts or not any(v for v in verdicts):
        problems.append("证据段缺少「判定：…」逐条读图结论")
    elif all("未覆盖" in v for v in verdicts):
        problems.append("判定为「未覆盖」—— 页面变更必须先跑真实登录验收，未覆盖不得当通过")

    if NOT_COVERED_RE.search(section):
        problems.append("证据段登记了未覆盖项 —— 页面变更必须先跑真实登录验收，未覆盖不得合入")

    return problems


def judge(changed_paths: list[str], body: str, head_sha: str) -> tuple[int, list[str], str]:
    """纯判定：返回 (退出码, 问题清单, 说明)。"""
    visible = ui_visible_files(changed_paths)
    if not visible:
        return 0, [], "未命中页面可见面（frontend/admin-web/src/** 或 frontend/bmini-app/src/**），跳过"
    if NO_UI_DECLARATION in (body or ""):
        return 0, [], f"PR body 声明「{NO_UI_DECLARATION}」，按 §15.7 出口豁免"
    problems = evidence_problems(body, head_sha)
    if problems:
        return 1, problems, f"命中 {len(visible)} 个页面可见面文件，但 UI 多模态验收证据不完整"
    return 0, [], f"命中 {len(visible)} 个页面可见面文件，证据段齐全且被测 SHA 匹配 head"


def git_diff_files(base: str) -> list[str]:
    proc = subprocess.run(
        ["git", "diff", "--name-only", f"{base}...HEAD"],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"git diff 失败（rc={proc.returncode}）：{proc.stderr.strip()}")
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def head_sha_of(explicit: str | None) -> str:
    if explicit:
        return explicit.strip()
    proc = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=False)
    if proc.returncode != 0 or not proc.stdout.strip():
        raise RuntimeError(f"取不到 head sha（rc={proc.returncode}）：{proc.stderr.strip()}")
    return proc.stdout.strip()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="页面变更 ⇒ PR body 必须有 UI 多模态验收证据（§15.7）")
    parser.add_argument("--base", default="origin/main", help="对比基线（默认 origin/main）")
    parser.add_argument("--head", default=None, help="PR head sha（默认 env HEAD_SHA 或 git HEAD）")
    parser.add_argument("--body-file", default=None, help="PR body 文件路径（默认读 --body-env 环境变量）")
    parser.add_argument("--body-env", default="PR_BODY", help="PR body 所在环境变量名（默认 PR_BODY）")
    parser.add_argument("--files", nargs="*", default=None, help="直接给变更文件清单（测试 / 本地用）")
    args = parser.parse_args(argv)

    try:
        head_sha = head_sha_of(args.head or os.environ.get("HEAD_SHA"))
        if args.files is not None:
            changed = list(args.files)
        else:
            changed = git_diff_files(args.base)
        if args.body_file is not None:
            with open(args.body_file, encoding="utf-8") as fh:
                body = fh.read()
        else:
            body = os.environ.get(args.body_env, "")
    except Exception as exc:  # noqa: BLE001 —— 任何取数失败都按「无法判定」退出 3
        print(f"⚠️ UI 多模态验收门禁无法判定：{exc}", file=sys.stderr)
        return 3

    code, problems, message = judge(changed, body, head_sha)
    if code == 0:
        print(f"✅ {message}")
        return 0

    print(f"❌ {message}", file=sys.stderr)
    for p in problems:
        print(f"  - {p}", file=sys.stderr)
    print(
        "\n修复方式：本机起 admin-web(:3001) + admin-api(:8080) 后跑\n"
        "  node .agent-presets/migao/skills/migao-dev-flow/scripts/ui-multimodal-acceptance.mjs \\\n"
        "    --site http://localhost:3001 --path <改动页面> --out out/ui-acceptance\n"
        "再在 PR body 写「## UI 多模态验收」段：被测 SHA（= 本 PR head）/ 截图或 summary.json 路径 / 判定：逐条读图结论。\n"
        "详见 migao-dev-flow §15.7；若本次确实没有任何 UI 可见面，在 PR body 逐字写「本次没有任何 UI 可见面」。",
        file=sys.stderr,
    )
    return code


if __name__ == "__main__":
    sys.exit(main())
