#!/usr/bin/env python3
"""#5159 红证驱动（前端组件/助手）：对页面 / 助手做单点变异 ⇒ 对应判据必须变红（然后原样恢复）。

与 `scripts/saving-metrics-red-proof-backend.py`（后端真库）同理：判据没有判别力 = 空断言。

## 🔴 先区分「跑起来了没有」再谈判别力（issue #5242，P1 —— 与后端那半同源）

本脚本原来用 **`proc.returncode != 0`** 判「判据有判别力」—— 而 `npm test` 的 `rc != 0` 有**两种**来源：
① 判据真的红了（测试被执行并失败）；② **测试根本没跑起来**（变换 / 收集失败、依赖缺失、npm 事故）。
只读退出码会把 ② 读成 ① ⇒ **错误归因**（比没有红证更危险：它让人相信一条判据有判别力）。
判据 = vitest 的 `Tests` 汇总行**带计数**才算「跑起来了」（收集失败时 vitest 打 `Tests  no tests`）；
取不到证据 ⇒ **无法判定**（`exit 3`，三态同款语义），**不得**回落到「有判别力」。

## 用法
    python3 scripts/saving-metrics-red-proof-web.py           # 实跑（需 node + npm，admin-web 已装依赖）
    python3 scripts/saving-metrics-red-proof-web.py --check   # 前提自检（门禁调用的面；零副作用）

退出码（实跑面）：`0` = 全部变异都被对应判据抓到且恢复后全绿；`1` = 有判据没有判别力 / 恢复不干净；
`3` = 无法判定（测试没跑起来 ⇒ 既不是「有判别力」也不是「没有判别力」）。
退出码（`--check` 面）：`0` = 全部前提成立；`1` = 有腐烂（**具名**）；`3` = 无法判定。
"""
import pathlib
import re
import subprocess
import sys
from functools import partial

import red_proof_harness as h  # noqa: E402  #5193 门禁调用的是 --check 面（零 Maven/零副作用）

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "frontend/admin-web"
LIB = WEB / "src/lib/saving-board.ts"
PAGE = WEB / "src/app/(dashboard)/production/saving-board/page.tsx"

MUTATIONS = [
    (
        "判据4 空数据不冒充 0：无值渲染成 0",
        LIB,
        "  if (n === null) return NO_DATA\n  return digits === 0 ? String(Math.round(n)) : trimTrailingZeros(n.toFixed(digits))",
        "  if (n === null) return '0'\n  return digits === 0 ? String(Math.round(n)) : trimTrailingZeros(n.toFixed(digits))",
    ),
    (
        "判据1 首屏大数字不用服务端「本期」值：改成前端把分组腿求和",
        PAGE,
        "              {formatMeters(meters.value)}",
        "              {formatMeters(savedGroups.reduce((sum, g) => sum + Number(g.savedMeters ?? 0), 0))}",
    ),
    (
        "判据1 合计行不用服务端 total：改成前端把分组腿求和",
        PAGE,
        "                      <td className=\"px-4 py-2.5 text-right font-mono text-neutral-900\">{formatMeters(total?.savedMeters)}</td>",
        "                      <td className=\"px-4 py-2.5 text-right font-mono text-neutral-900\">{formatMeters(savedGroups.reduce((sum, g) => sum + Number(g.savedMeters ?? 0), 0))}</td>",
    ),
    (
        "趋势口径：把「几乎用完的批数」渲染成当期全部批数（口径松掉）",
        PAGE,
        "                        {formatMetric(p.le0_2Count, 0)}",
        "                        {formatMetric(p.batchCount, 0)}",
    ),
    (
        "§22 文案不写死数字：档位文案硬编码「≤0.2 米」",
        LIB,
        "    ? `几乎用完的布（剩余 ${bucketLabel}）· 批数`",
        "    ? '几乎用完的布（剩余 ≤0.2 米）· 批数'",
    ),
    (
        "issue #6459 内部口径词不上屏：把服务端分组标签搬到首屏",
        PAGE,
        "          <h2 className=\"shrink-0 text-sm font-medium text-neutral-900 mb-1\">{batchTrendTitle(bucketLabel)}</h2>",
        "          <h2 className=\"shrink-0 text-sm font-medium text-neutral-900 mb-1\">切换后（采购入库）· {batchTrendTitle(bucketLabel)}</h2>",
    ),
]

TESTS = [
    "tests/unit/components/SavingBoard.test.tsx",
    "tests/unit/components/SavingBoardStory.test.tsx",
    "tests/unit/lib/saving-board.test.ts",
]
TOOL_REL = "scripts/saving-metrics-red-proof-web.py"


def _probe(path, old: str, title: str) -> None:
    """一条变异的前提探针（**只读**）：判据文件都在 + 注入锚点命中 1 次。

    ⚠️ 判据文件的存在性**折进每条变异**（而不是另立一条声明）：声明条数必须等于变异条数，
    否则登记表下限（只许增）就量不到「有人删了一条变异」这个形态。
    """
    for rel in TESTS:
        h.require_file(f"frontend/admin-web/{rel}", what=f"变异 [{title}] 的判据文件")
    src = path.relative_to(ROOT).as_posix()
    h.require_anchor(h.read_source(src, what=f"变异 [{title}] 的被测源码"), old,
                     what=f"变异 [{title}] 的注入锚点")


def check() -> int:
    """前提自检（`--check`）：不注入、不跑判据、不写任何文件。"""
    decls = [h.declare(title, "、".join(TESTS), partial(_probe, path, old, title))
             for title, path, old, _new in MUTATIONS]
    return h.report_and_exit(TOOL_REL, decls)


def run_evidence(out: str):
    """本次 `npm test`（vitest）「**测试真的跑起来了**」的证据；`None` = 没跑起来（⇒ **无法判定**）。

    issue #5242（同族另一半在 `saving-metrics-red-proof-backend.py`）：`rc != 0` 有两种来源 ——
    ① 判据真的红了（测试被执行并失败）；② **测试根本没跑起来**（被测 / 判据文件变换失败、
    依赖缺失、npm 自身报错）。只读退出码会把 ② 读成 ① （**错误归因比没有红证更危险**）。

    判据 = vitest 的 **Tests 汇总行里带计数**（`Tests  1 failed (1)` / `Tests  5 passed (5)`）；
    收集 / 变换失败时 vitest 打的是 `Tests  no tests`（**没有计数**）⇒ 取不到证据 ⇒ 无法判定。
    """
    match = re.search(r"^\s*Tests\s+.*\d.*$", out, re.M)
    return match.group(0).strip() if match else None


def run():
    proc = subprocess.run(["npm", "test", "--", *TESTS], cwd=WEB, capture_output=True, text=True)
    out = proc.stdout + proc.stderr
    tail = "\n".join(l for l in proc.stdout.splitlines()
                     if "Tests " in l or "Test Files" in l or "FAIL " in l)
    return proc.returncode, tail, out


def main():
    if "--check" in sys.argv:
        sys.exit(check())
    bad = []
    for title, path, old, new in MUTATIONS:
        original = path.read_text(encoding="utf8")
        if old not in original:
            print(f"❌ 注入点失配（驱动脚本坏了）：{title}")
            bad.append(title)
            continue
        try:
            path.write_text(original.replace(old, new, 1), encoding="utf8")
            rc, tail, out = run()
            # 🔴 issue #5242 的证据闸：**先区分跑起来了没有，再谈判别力**。
            if run_evidence(out) is None:
                print(f"❓ 无法判定（测试没跑起来：变换 / 收集失败或 npm 事故）"
                      f" | {title} | rc={rc}", flush=True)
                print("    （末尾输出如下 —— 不得据此判「判据有判别力」）", flush=True)
                print("    " + "\n    ".join(out.strip().splitlines()[-8:]), flush=True)
                sys.exit(h.UNKNOWN)
            red = rc != 0
            print(f"{'✅ 红（判据有判别力）' if red else '❌ 绿（空断言！）'} | {title} | rc={rc}", flush=True)
            print(f"      跑起来了（证据：{run_evidence(out)}）", flush=True)
            if red:
                print("      实测红读数: " + tail.replace("\n", " | ")[:300], flush=True)
            else:
                bad.append(title)
        finally:
            path.write_text(original, encoding="utf8")
    print("\n=== 恢复后复跑（必须全绿）===", flush=True)
    rc, tail, out = run()
    if run_evidence(out) is None:
        # 与上面同源：没跑起来同样 rc != 0，不加闸就会被读成「恢复不干净」（错误归因）。
        print(f"❓ 无法判定（恢复后复跑没跑起来）rc={rc}", flush=True)
        print("    " + "\n    ".join(out.strip().splitlines()[-8:]), flush=True)
        sys.exit(h.UNKNOWN)
    print(f"rc={rc} ({'全绿' if rc == 0 else '仍有红 ⇒ 恢复不干净'}）{tail}")
    if bad or rc != 0:
        sys.exit(1)


main()
