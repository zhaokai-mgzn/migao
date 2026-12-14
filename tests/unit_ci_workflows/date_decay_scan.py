"""日期衰减扫描（唯一源）：守卫测试与每日 CI 汇总共用同一份判定（issue #9452）。

**为什么要有这个模块**：判据只能有一份。若测试里写一套、CI 脚本里再写一套，
两边迟早漂移 —— 那时"每日汇总绿、PR 守卫红"就会变成新的谜题。

用法：
    python3 tests/unit_ci_workflows/date_decay_scan.py            # 人读
    python3 tests/unit_ci_workflows/date_decay_scan.py --summary   # GitHub Step Summary（markdown）
退出码：0 = 无到期/无越窗；1 = 有已过期或越窗（fail-closed）。
"""
from __future__ import annotations

import datetime
import json
import re
import sys
from pathlib import Path

try:
    from ._source_parsing import code_without_comments
except ImportError:  # 直接以脚本方式运行（tests/unit_ci_workflows 在 sys.path[0]）
    from _source_parsing import code_without_comments

REPO_ROOT = Path(__file__).resolve().parents[2]

#: 到期日字段名（台账里出现过的形态）
EXPIRY_KEY_RE = re.compile(r"^.*(_expires|review_by)$")
#: 命名窗口常量：`VALUE_VIEW_WINDOW_DAYS = 90` / `window_days: 30`
WINDOW_RE = re.compile(r"\b[A-Za-z_]*(?:WINDOW_DAYS|DAYS_WINDOW|window_days)\b\s*[:=]\s*(\d+)")
#: 绝对日期字面量（`(?<!\d)…(?!\d)` 而非 `\b…\b`：`2026-09-01T10:00:00+08:00` 里 `T` 是
#: 词字符，用 `\b` 会**漏掉**紧贴时间的日期 —— 2026-12-01 那颗雷正是这个形态）
ISO_RE = re.compile(r"(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)")

WARN_DAYS = 14
MIN_WINDOW, MAX_WINDOW = 7, 730
TEST_ROOTS = (
    "backend/ai-agent-service/tests",
    "backend/admin-api/src/test",
    "tests",
    "frontend/admin-web/tests",
)
SELF_NAMES = (Path(__file__).name, "test_date_decay_guard.py")   # 本模块 + 它的守卫测试
# （两者的文档/红证里都有示例日期，扫自己只会制造噪声）


def _parse(value) -> datetime.date | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.date.fromisoformat(value)
    except ValueError:
        return None


def expiry_findings(today: datetime.date, root: Path = REPO_ROOT
                    ) -> tuple[list[str], list[str]]:
    """(已过期, 14 天内到期) —— 扫 `.github/**/*.json` 的到期字段。"""
    expired, soon = [], []
    for path in sorted((root / ".github").rglob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        stack = [(str(path.relative_to(root)), data)]
        while stack:
            where, node = stack.pop()
            if isinstance(node, dict):
                for key, value in node.items():
                    if isinstance(key, str) and EXPIRY_KEY_RE.match(key):
                        day = _parse(value)
                        if day is None:
                            continue
                        left = (day - today).days
                        label = f"{where} · {key}={value}（剩 {left} 天）"
                        if left < 0:
                            expired.append(label)
                        elif left <= WARN_DAYS:
                            soon.append(label)
                    else:
                        stack.append((where, value))
            elif isinstance(node, list):
                stack.extend((where, item) for item in node)
    return expired, soon


def window_fixture_findings(today: datetime.date, root: Path = REPO_ROOT) -> list[str]:
    """fixture 里的绝对日期越过它自己声明的窗口 ⇒ 具名红。"""
    bad: list[str] = []
    for rel in TEST_ROOTS:
        base = root / rel
        if not base.exists():
            continue
        for path in sorted(base.rglob("*.py")):
            if path.name in SELF_NAMES:
                continue   # 本模块的文档/红证里有示例日期，跳过自身
            try:
                text = path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            windows = [int(v) for v in WINDOW_RE.findall(text)]
            windows = [w for w in windows if MIN_WINDOW <= w <= MAX_WINDOW]
            if not windows:
                continue
            window = min(windows)
            # ⚠️ 只看**代码**，不看注释：注释里的示例日期不是 fixture
            #    （2026-12-01 实测：修好 fixture 后，注释里那句"写死 2026-09-01 会过期"
            #     反而把守卫自己判红了 —— 判据必须认语义位置，不是文本位置）。
            code = code_without_comments(text, str(path))
            for y, m, d in ISO_RE.findall(code):
                day = _parse(f"{y}-{m}-{d}")
                if day is None:
                    continue
                age = (today - day).days
                if age > window:
                    bad.append(
                        f"{path.relative_to(root)} · 绝对日期 {day.isoformat()} 已 {age} 天 "
                        f"> 窗口 {window} 天 ⇒ 改成相对今天的日期（now - N 天），否则到点静默变红"
                    )
    return bad


def report(today: datetime.date | None = None, root: Path = REPO_ROOT) -> dict:
    today = today or datetime.date.today()
    expired, soon = expiry_findings(today, root)
    crossed = window_fixture_findings(today, root)
    return {
        "today": today.isoformat(),
        "expired": expired,
        "expiring_soon": soon,
        "window_crossed": crossed,
        "ok": not expired and not crossed,
    }


def render(result: dict) -> str:
    lines = [f"日期衰减扫描（{result['today']}）"]
    if result["expired"]:
        lines.append(f"❌ 已到期 {len(result['expired'])} 条：")
        lines += [f"  · {x}" for x in result["expired"]]
    if result["window_crossed"]:
        lines.append(f"❌ fixture 越窗 {len(result['window_crossed'])} 条：")
        lines += [f"  · {x}" for x in result["window_crossed"]]
    if result["expiring_soon"]:
        exp = "（已过期）" if result["expired"] else ""
        lines.append(f"⚠️ 14 天内到期 {len(result['expiring_soon'])} 条{exp}：")
        lines += [f"  · {x}" for x in result["expiring_soon"]]
    if result["ok"]:
        lines.append("✅ 无到期、无越窗" + ("（有 14 天内到期项，见上）" if result["expiring_soon"] else ""))
    return "\n".join(lines)


def to_markdown(result: dict) -> str:
    icon = "✅" if result["ok"] else "❌"
    out = [f"## {icon} 日期衰减看护（{result['today']}）", ""]
    out.append("> 管的是「到点自动炸、且与代码无关」的守卫：台账到期日、fixture 绝对日期越过窗口。")
    out.append("")
    for key, title in (("expired", "已到期（阻断）"),
                       ("window_crossed", "fixture 越过窗口（阻断）"),
                       ("expiring_soon", "14 天内到期（预警，不阻断）")):
        items = result[key]
        out.append(f"### {title}：{len(items)} 条")
        out += [f"- {x}" for x in items] or ["- 无"]
        out.append("")
    return "\n".join(out)


def main(argv: list[str]) -> int:
    result = report()
    if "--summary" in argv:
        print(to_markdown(result))
    else:
        print(render(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
