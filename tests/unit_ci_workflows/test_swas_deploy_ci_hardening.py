# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI 结构类 L0 不变式统一挂 MC-012，
#   见 .github/cases/misc.yml 的 MC-012「CI workflow 行为由 tests/unit_ci_workflows/ 单测验证」。）
"""`deploy/scripts/swas-deploy-ci.sh` **部署链加固**守卫 —— issue #4767（2026-09-21 云测试环境事故）。

## 事故（主会话实测，非推断）

| 事实 | 读数 |
|---|---|
| `api.migaozn.com/health` | 🔴 502（nginx 连不上 admin-api 上游）⇒ 环境实际不可用 |
| 三条部署腿在 `ca724257e`（#4733） | **同时 failure** |
| 之后两条腿 | 挂住 `in_progress` 20+ 分钟（`updated` 冻住） |
| 后果 | 挂住的 run **占着 deploy-* 的 concurrency 组** ⇒ 后续 main 的部署全被挡住 |
| 真因可见性 | 远端 `deploy.sh` 输出是 **base64** 且被 `head -c 1500` 截断 ⇒ 只能解出前 3 行；最终靠 Aliyun CLI 上机看容器日志才拿到真因 |
| 环境状态 | 失败那次**把 admin-api 打下线且无回滚**（旧容器被替换、新容器起不来） |

## 本文件锁什么（三件要修的事，逐条都有可执行判据）

1. **硬超时**（`SWAS_DEPLOY_TIMEOUT_SECONDS`，默认 900s）：旧实现只有「180 次 × 20s」的**次数**上界，
   而单次 `aliyun` CLI 调用本身**无上界** ⇒ CLI 挂住时轮询永不返回。判据 = 墙钟 deadline +
   每次 CLI 调用过 `with_deadline`；**红证** = 注入「调用永不返回」（桩恒返回 `Running`）⇒ 必红且**有墙钟上界**。
2. **远端输出可读**：`InvocationResult.Output` 是 base64 ⇒ 解码后打印 + **完整落 `$GITHUB_STEP_SUMMARY`**；
   非 base64 原样打印（不吞信息）。**红证** = 注入一段已知错误文本 ⇒ summary 里能找到原文；
   反向红证 = 把解码去掉 ⇒ 同一条判据必红（判据有判别力）。
3. **失败不留坏状态**：远端 `deploy.sh` 是「先 `up -d` 再健康检查」⇒ 新容器起不来时旧容器已被替换。
   判据 = 失败**自动重试 1 次** → 仍失败则**回滚到上一个可用镜像 tag**（`.last-good-tag`）→ 仍不行
   ⇒ **显式告警**（`::error::`）。**红证** = 注入「新容器健康检查失败」+ 已知 PREV tag
   ⇒ 断言**第三次调用带的是旧 tag**（= 回滚真的发生了）。

## 判据形态

判据读的是**脚本当前文本 + 真实执行行为**（桩 `aliyun`），不是"与某个历史版本等值"（§18.3：不读可变引用）。
执行式红证**不联网、不碰真实云、不写共享 `/tmp`**（CLI 安装块的两处 `/tmp/aliyun*` 在沙箱副本里改指临时目录，
与 `test_swas_deploy_ci_bootstrap.py` 的既有手法一致）。
"""
import copy
import json
import os
import re
import shutil
import subprocess
import textwrap
from base64 import b64encode
from pathlib import Path

import pytest
import yaml

# ── 发布线自检的 `git` 桩（issue #9086）────────────────────────────────────
# 本文件跑的是**真实 deploy.sh**：1.0.1 段现在会问 git「目标提交是不是 origin/release 的祖先」。
# 桩补的是沙箱本来就该模拟的那一面（口径与该模块 docstring 一致），既有断言一字未改。
from unit_ci_workflows import deploy_release_line_stub as rl_stub  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = REPO_ROOT / "deploy" / "scripts" / "swas-deploy-ci.sh"
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"

DEPLOY_WORKFLOWS = [
    "deploy-admin-api.yml",
    "deploy-frontend.yml",
    "deploy-ai-agent-service.yml",
]

# 注入用的已知文本（issue #4767 ② 的红证锚点：它必须能从 summary 里被原样找回）
KNOWN_TEXT = "已知错误注入串-DEPLOY-4767: cp: cannot stat '/tmp/whatever'"


def read_script() -> str:
    assert SCRIPT.is_file(), f"反空跑锚点：目标脚本不存在 → {SCRIPT}"
    return SCRIPT.read_text(encoding="utf-8")


def function_body(text: str, name: str) -> str:
    """取 shell 函数体（`name() {` 到配对的 `}` 行）。取不到 ⇒ 显式失败（不是"通过"）。"""
    m = re.search(rf"^{re.escape(name)}\(\) \{{$", text, re.M)
    assert m, f"反空跑锚点：脚本里找不到函数 `{name}()` —— 判据已过期或脚本被改写"
    end = text.find("\n}\n", m.end())
    assert end != -1, f"函数 `{name}()` 没有配对的收尾 `}}`（脚本语法已坏）"
    return text[m.end():end]


# ══════════════════════════════════════════════════════════════════════════
# 一、静态判据
# ══════════════════════════════════════════════════════════════════════════

def test_deploy_phase_has_wall_clock_hard_timeout():
    """① 硬超时必须是**墙钟**上界（不是"次数 × 间隔"），且默认 ≤ 15 分钟（issue 要求）。"""
    text = read_script()
    m = re.search(r"^DEPLOY_TIMEOUT_SECONDS=\$\{SWAS_DEPLOY_TIMEOUT_SECONDS:-(\d+)\}", text, re.M)
    assert m, "找不到 `DEPLOY_TIMEOUT_SECONDS=${SWAS_DEPLOY_TIMEOUT_SECONDS:-<默认值>}`（硬超时的默认值锚点）"
    default = int(m.group(1))
    assert default <= 900, f"部署阶段硬超时默认值 {default}s > 900s（15min）—— issue #4767 要求 ≤15 分钟"
    assert re.search(r"^DEADLINE=\$\(\( \$\(date \+%s\) \+ DEPLOY_TIMEOUT_SECONDS \)\)$", text, re.M), (
        "硬超时必须是**墙钟** deadline（`DEADLINE=$(( $(date +%s) + DEPLOY_TIMEOUT_SECONDS ))`）——"
        "旧的「180 次 × 20s」次数上界挡不住「单次 CLI 调用挂住」"
    )
    assert re.search(r"remaining_seconds\(\)", text), "缺少 `remaining_seconds()`（deadline 的读取口）"


def test_every_cli_call_has_its_own_deadline():
    """① 单次 `aliyun` CLI 调用也必须有自己的上界（否则轮询循环的上界形同虚设）。"""
    text = read_script()
    assert "with_deadline() {" in text, "缺少 `with_deadline()`（单次子进程的硬上界执行器）"
    body = function_body(text, "with_deadline")
    assert "kill -TERM" in body and "kill -KILL" in body, (
        "`with_deadline` 必须在到点后强杀（先 TERM 再 KILL）—— 只 sleep 不杀等于没有上界"
    )
    run_cmd = function_body(text, "run_cmd")
    calls = re.findall(r"aliyun swas-open \"\$[kc]\"", run_cmd)
    assert calls, "`run_cmd` 里找不到 `aliyun swas-open` 调用（判据已过期）"
    assert "with_deadline" in run_cmd, (
        "`run_cmd` 必须让每次 aliyun 调用过 `with_deadline` —— CLI 自己挂住时轮询永不返回"
        "（2026-09-21 事故里 run 被钉在 in_progress 20+ 分钟）"
    )
    assert not re.search(r"^\s*out1=\$\(aliyun swas-open", text, re.M), (
        "仍有**裸** `out1=$(aliyun swas-open …)`（无上界调用）"
    )


def test_no_unbounded_sleep_in_deploy_loop():
    """① 轮询循环里不许有绕过 deadline 的 `sleep`（否则超时判定会被 sleep 拖过界）。"""
    text = read_script()
    assert re.search(r"^nap\(\) \{$", text, re.M), "缺少 `nap()`（受 deadline 约束的等待）"
    body = function_body(text, "nap")
    assert "remaining_seconds" in body, "`nap` 必须按剩余预算截断等待时长"
    # 轮询函数体里不得出现裸 `sleep`
    poll = function_body(text, "deploy_attempt")
    assert not re.search(r"^\s*sleep\s+\d", poll, re.M), (
        "`deploy_attempt` 里出现裸 `sleep <n>` —— 必须走 `nap`（受 deadline 约束）"
    )
    assert "remaining_seconds" in poll, "`deploy_attempt` 必须在每轮检查剩余预算"


def test_remote_output_is_base64_decoded_with_fallback():
    """② 远端输出必须**解码后**打印；非 base64 原样打印（不吞信息）。"""
    text = read_script()
    body = function_body(text, "extract_remote_log")
    assert "base64.b64decode" in body, (
        "`extract_remote_log` 里没有 `base64.b64decode` —— 把 base64 当「日志」等于没有日志"
    )
    assert "binascii.Error" in body, (
        "缺少**非 base64** 的容错分支（`binascii.Error`）—— 解码失败必须原样打印，不得吞掉信息"
    )
    assert "json.loads" in body, "`extract_remote_log` 必须先从 SWAS JSON 里取 `Output`"
    assert 'validate=True' in body, "`b64decode` 应带 `validate=True`（非 base64 立刻落到容错分支）"


def test_remote_output_lands_in_job_summary():
    """② 解码后的远端输出必须**完整落 job summary**（CI 日志会被截断，summary 不受影响）。"""
    text = read_script()
    assert "GITHUB_STEP_SUMMARY" in text, "脚本没有读 `$GITHUB_STEP_SUMMARY`"
    body = function_body(text, "emit_remote_log")
    assert "SUMMARY_FILE" in body, "`emit_remote_log` 没有把远端输出写进 summary"
    assert not re.search(r"head\s+-c\s+\d+", body), (
        "`emit_remote_log` 里出现 `head -c <n>` —— 远端输出被截断了（issue #4767 ② 的原始形态）"
    )


def test_failure_path_retries_once_then_rolls_back_then_alerts():
    """③ 失败 ⇒ 重试 1 次 ⇒ 仍失败 ⇒ 回滚到上一个可用 tag ⇒ 仍不行 ⇒ **显式告警**。"""
    text = read_script()
    assert re.search(r"PREV_GOOD_TAG", text), "脚本里没有回滚点（`PREV_GOOD_TAG`）"
    assert ".last-good-tag" in text, "脚本里没有远端 `.last-good-tag`（上一个可用镜像 tag 的记录点）"
    assert re.search(r"::error::", text), "失败路径没有 `::error::` 显式告警（不许让人从 502 反推）"
    # ⚠️ 回滚目标必须**先快照**再调用：`deploy_attempt` 会重置 `PREV_GOOD_TAG`（它承载的是
    #    **本次尝试**的远端回显）⇒ 直接用 `$PREV_GOOD_TAG` 会把回滚目标渲染成**空串**（实测踩到）
    snap = re.search(r"^ROLLBACK_TAG=\$PREV_GOOD_TAG$", text, re.M)
    assert snap, "回滚前没有 `ROLLBACK_TAG=$PREV_GOOD_TAG` 快照 —— 告警里的回滚目标会变成空串"
    call = re.search(r'^deploy_attempt\s+"\$ROLLBACK_TAG"\s+1$', text, re.M)
    assert call, (
        "没有「用上一个可用 tag 再跑一次 deploy」的回滚调用，或该调用丢了显式降级许可 —— "
        '期望 `deploy_attempt "$ROLLBACK_TAG" 1`（issue #4852 ②：回滚本身就是「往回走」，'
        "不带许可会被新增的「不许往回走」闸门挡掉）"
    )
    assert snap.start() < call.start(), "`ROLLBACK_TAG` 快照必须发生在回滚调用**之前**"
    assert re.search(r'deploy_attempt\s+"\$IMAGE_TAG"', text), "没有 `deploy_attempt \"$IMAGE_TAG\"` 调用"


def test_bootstrap_records_and_reports_last_good_tag():
    """③ 回滚点由 bootstrap 记录（成功才写）+ 回显（失败时可读）—— 不额外增加云调用。"""
    text = read_script()
    m = re.search(r'^BOOTSTRAP="', text, re.M)
    assert m, "反空跑锚点：扫不到 `BOOTSTRAP=\"` 赋值"
    i = m.end()
    while i < len(text):
        if text[i] == "\\":
            i += 2
            continue
        if text[i] == '"':
            break
        i += 1
    raw = text[m.end():i]
    assert "PREV_GOOD_TAG=" in raw, "bootstrap 没有回显 `PREV_GOOD_TAG=`（失败时就拿不到回滚点）"
    assert ".last-good-tag" in raw, "bootstrap 没有读写 `.last-good-tag`"
    # 只在 deploy.sh 成功（rc=0）时写：失败把坏 tag 记成"上一个可用"= 回滚点被污染
    assert re.search(r"rc=\\\$\?.*?last-good-tag", raw, re.S), (
        "`.last-good-tag` 的写入必须发生在 `rc=$?` **之后**且以 rc=0 为条件"
    )
    assert re.search(r"\[ \\\$rc -eq 0 \]", raw), (
        "`.last-good-tag` 必须以 `[ $rc -eq 0 ]` 为条件写入 —— 否则失败的 tag 会覆盖回滚点"
    )


# ══════════════════════════════════════════════════════════════════════════
# 二、workflow：job 级硬超时（超时 ⇒ run 终止 ⇒ concurrency 锁释放）
# ══════════════════════════════════════════════════════════════════════════

@pytest.mark.parametrize("wf", DEPLOY_WORKFLOWS)
def test_deploy_job_has_timeout_minutes(wf):
    """① 部署 job 必须有 `timeout-minutes` —— 脚本被卡死时由 GitHub 兜底终止 ⇒ 释放并发锁。"""
    path = WORKFLOWS_DIR / wf
    assert path.is_file(), f"反空跑锚点：workflow 不存在 → {path}"
    doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    job = doc["jobs"]["build-and-deploy"]
    assert "timeout-minutes" in job, (
        f"{wf} 的 build-and-deploy 没有 `timeout-minutes` —— 卡死的 run 会永久占住 "
        "deploy-* 的 concurrency 组（2026-09-21 事故：后续 main 的部署全被挡住）"
    )
    # ⚠️ 上界（60min）于 2026-09-30 随 issue #5814 的 C′ 放宽到 120min —— **只放宽、不取消**：
    #    C′ 之后**构建搬到服务器侧**，而构建墙钟算在「发起 + 轮询」预算之内
    #    （`swas-deploy-ci.sh` 的 C_BUILD_DEPLOY_TIMEOUT_SECONDS 默认 4800s = 80min；
    #     依据 = 远端锁等待上限 1800s + **冷构建上界 2400s** + 余量 300s，见 issue #5814 / #5896）⇒ job 上界
    #     **必须大于它**，否则 run 会先被 GitHub 打死，而打死报的是 `cancelled`（**不是** failure）
    #     ⇒ `deploy-reconcile` 断路器不跳闸 ⇒ cron 自放大。
    #    新上界仍**有界**（120min）⇒ 依然兜得住「永久 in_progress ⇒ 占住 concurrency 组」这一事故形态。
    mins = int(job["timeout-minutes"])
    assert 0 < mins <= 120, (
        f"{wf} 的 timeout-minutes={mins} 超出 (0,120] —— 既要兜住「永久 in_progress」，"
        "也不能误杀 C′ 下的冷构建（上界 2400s；预算 4800s）"
    )
    # 与 C′ 预算的**一致性**（三层上界同号：构建上界 < 轮询预算 < job 上界）
    ci = read_script()
    m = re.search(r"^C_BUILD_DEPLOY_TIMEOUT_SECONDS=\$\{SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-(\d+)\}", ci, re.M)
    assert m, "找不到 C′ 的「发起+轮询」预算常量（判据已过期）"
    assert mins * 60 > int(m.group(1)), (
        f"{wf}: job 上界 {mins}min（= {mins * 60}s）不大于 C′ 轮询预算 {m.group(1)}s ⇒ "
        "run 会先被 GitHub 打死，结论 `cancelled` ⇒ 断路器不跳闸 ⇒ cron 自放大"
    )


@pytest.mark.parametrize("wf", DEPLOY_WORKFLOWS)
def test_deploy_job_keeps_its_gates(wf):
    """安全纪律：不许削弱门禁（不加 `continue-on-error`、不改 concurrency 语义）。"""
    path = WORKFLOWS_DIR / wf
    doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    job = doc["jobs"]["build-and-deploy"]
    assert "continue-on-error" not in job, f"{wf} 的部署 job 出现 `continue-on-error`（削弱门禁）"
    assert job["concurrency"]["group"].startswith("deploy-"), f"{wf} 的 concurrency group 被改坏"
    assert job["concurrency"]["cancel-in-progress"] is False, (
        f"{wf} 的 `cancel-in-progress` 被改成 true —— 会让并发的部署互相取消（改变语义）"
    )
    # 🔴 权限面（issue #5941 校准：**不是放宽**，是换成「白名单 + 禁写」的更强形态）：
    #   ① 底必须是 `contents: read`（不许扩大 contents、不许换写法）
    #   ② 只许**再加读作用域**，且**只允许** `actions` —— `Skip if already built` 步的
    #      `gh run list` 需要它（issue #5941 判据 2 明确要求 `permissions: actions: read`；
    #      runner 上 `gh` 只认 `GH_TOKEN`，而 workflow 级 permissions 一旦显式声明，
    #      未列出的作用域一律为 `none` ⇒ 缺它时**即使**注入 token 也读不到 runs）。
    #   ③ **任何** `write` 作用域、或**任何**未登记的作用域 ⇒ 红（防权限升级；旧写法
    #      `== {"contents": "read"}` 表达的正是这条，这里把它**拆成可判的两条**）。
    perms = doc.get("permissions") or {}
    assert perms.get("contents") == "read", f"{wf} 的 contents 权限被改动：{perms}"
    unknown = sorted(set(perms) - {"contents", "actions"})
    assert not unknown, (
        f"{wf} 出现未登记的作用域 {unknown} —— 只许 `contents: read` 加（跳过判据所需的）"
        f"`actions: read`；要加别的必须先改本条判据")
    non_read = {k: v for k, v in perms.items() if v != "read"}
    assert not non_read, f"{wf} 的 permissions 里出现非 read 作用域（权限升级）：{non_read}"


# ══════════════════════════════════════════════════════════════════════════
# 三、执行式红证（桩 `aliyun`，不联网、不碰真实云、不写共享 /tmp）
# ══════════════════════════════════════════════════════════════════════════

CURL_STUB = """#!/bin/bash
out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -*) shift ;;
    *) shift ;;
  esac
done
printf 'stub-cli-tarball' > "$out"
"""

FILE_STUB = """#!/bin/bash
echo "$1: gzip compressed data"
"""

SUDO_STUB = """#!/bin/bash
# 桩 sudo：**no-op**（真实脚本要写 /usr/local/bin，测试不许写沙箱外的路径）
exit 0
"""

TAR_STUB = """#!/bin/bash
# 桩 tar：只创建脚本随后会调用到的 `aliyun`（避免写真实 /tmp）
: > "$STUB_SANDBOX/aliyun"
chmod +x "$STUB_SANDBOX/aliyun"
exit 0
"""

# 桩 aliyun：按 `$ALIYUN_STATE/resp-<第 n 次 describe 调用>` 回放，缺省回落到 `resp-last`
ALIYUN_STUB = """#!/bin/bash
echo "$*" >> "$ALIYUN_LOG"
case "$*" in
  *configure*|*plugin*|*version*|*help*) echo "stub-aliyun ok"; exit 0 ;;
esac
if [ "$1" != "swas-open" ]; then echo "stub-aliyun ok"; exit 0; fi
case "$2" in
  run-command|RunCommand) echo '{"InvokeId":"t-stub-invoke"}'; exit 0 ;;
  describe-invocation-result|DescribeInvocationResult)
    n=0
    [ -f "$ALIYUN_STATE/n" ] && n=$(cat "$ALIYUN_STATE/n")
    n=$((n + 1))
    echo "$n" > "$ALIYUN_STATE/n"
    if [ -f "$ALIYUN_STATE/resp-$n" ]; then cat "$ALIYUN_STATE/resp-$n"; else cat "$ALIYUN_STATE/resp-last"; fi
    exit 0 ;;
esac
echo "stub-aliyun: unknown $*"; exit 0
"""


def _write_exe(path: Path, body: str) -> None:
    path.write_text(textwrap.dedent(body).lstrip(), encoding="utf-8")
    path.chmod(0o755)


def _swas_json(status: str, output_text: str | None) -> str:
    payload = {"RequestId": "stub", "InvocationResult": {"InvocationStatus": status, "ExitCode": 0}}
    if output_text is not None:
        payload["InvocationResult"]["Output"] = b64encode(output_text.encode("utf-8")).decode("ascii")
    return json.dumps(payload)


def _prepare(tmp_path: Path, script_text: str | None):
    """沙箱：脚本副本（CLI 安装块的两处 `/tmp/aliyun*` 改指临时目录）+ 桩 bin。"""
    sandbox = tmp_path / "sandbox"
    sandbox.mkdir(exist_ok=True)
    text = script_text if script_text is not None else read_script()
    text = text.replace("/tmp/aliyun", str(sandbox / "aliyun"))
    script = tmp_path / "swas-deploy-ci.sh"
    script.write_text(text, encoding="utf-8")
    bin_dir = tmp_path / "bin"
    rl_stub.install(bin_dir)  # 发布线自检要问 git（issue #9086）：补桩，既有断言不受影响
    bin_dir.mkdir(exist_ok=True)
    _write_exe(bin_dir / "curl", CURL_STUB)
    _write_exe(bin_dir / "file", FILE_STUB)
    _write_exe(bin_dir / "sudo", SUDO_STUB)
    _write_exe(bin_dir / "tar", TAR_STUB)
    _write_exe(bin_dir / "aliyun", ALIYUN_STUB)
    return script, sandbox, bin_dir


def _run(tmp_path: Path, responses, *, script_text=None, timeout_seconds="4", extra_env=None):
    """跑脚本；`responses` = describe 调用依次回放的 JSON（用尽后重复最后一个）。"""
    state = tmp_path / "state"
    state.mkdir(exist_ok=True)
    for i, r in enumerate(responses, start=1):
        (state / f"resp-{i}").write_text(r, encoding="utf-8")
    (state / "resp-last").write_text(responses[-1], encoding="utf-8")
    summary = tmp_path / "summary.md"
    summary.write_text("", encoding="utf-8")
    log = tmp_path / "aliyun.log"
    log.write_text("", encoding="utf-8")
    script, sandbox, bin_dir = _prepare(tmp_path, script_text)

    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "GITHUB_STEP_SUMMARY": str(summary),
        "ALIYUN_LOG": str(log),
        "ALIYUN_STATE": str(state),
        "STUB_SANDBOX": str(sandbox),
        "SWAS_DEPLOY_TIMEOUT_SECONDS": timeout_seconds,
        "SWAS_CLI_TIMEOUT_SECONDS": "3",
        "SWAS_POLL_INTERVAL_SECONDS": "1",
        "SWAS_RETRY_PAUSE_SECONDS": "0",
        **(extra_env or {}),
    }
    proc = subprocess.run(
        ["bash", str(script), "i-stub", "cn-hangzhou", "ak", "sk", "u", "p", "sha-new"],
        env=env, capture_output=True, text=True, timeout=180,
    )
    return proc.returncode, proc.stdout + proc.stderr, summary.read_text(encoding="utf-8"), log.read_text(encoding="utf-8")


def _describe_invocations(log: str) -> int:
    return sum(1 for ln in log.splitlines() if "describe-invocation-result" in ln)


def _run_command_contents(log: str) -> list[str]:
    return [ln for ln in log.splitlines() if "run-command" in ln]


# ── 红证 ①：注入「调用永不返回」 ──────────────────────────────────────────

def test_hung_invocation_fails_fast_and_does_not_poll_forever(tmp_path):
    """① **红证**：桩恒返回 `Running`（模拟"调用永不返回"）⇒ 必红，且**在墙钟上界内**结束。

    旧实现（180 次 × 20s，且单次 CLI 无上界）在这里会跑满 60 分钟；新实现必须
    在 `SWAS_DEPLOY_TIMEOUT_SECONDS` 附近退出 —— 这就是"不占锁"的机制：脚本 exit 1
    ⇒ job 失败 ⇒ `deploy-*` 的 concurrency 组释放。
    """
    import time

    t0 = time.monotonic()
    rc, out, summary, log = _run(tmp_path, [_swas_json("Running", None)], timeout_seconds="4")
    elapsed = time.monotonic() - t0

    assert rc != 0, f"恒 Running 时脚本仍然退出 0（rc={rc}）⇒ 无限轮询未修好\n{out[-800:]}"
    assert "硬超时" in out, f"超时路径没有显式报「硬超时」：\n{out[-800:]}"
    assert "硬超时" in summary, "超时未落 job summary（CI 日志会被截断）"
    assert elapsed < 60, f"恒 Running 时耗时 {elapsed:.1f}s —— 远超墙钟上界（应为 ~4s 量级）"
    assert _describe_invocations(log) >= 2, "桩没被轮询到 ≥2 次 ⇒ 这条红证没真正走到轮询循环"


def test_timeout_path_reports_recovery_manual(tmp_path):
    """① 超时后必须给**可执行的恢复手册**（`gh run cancel` / `rerun`），不让人自己猜。"""
    rc, out, summary, _ = _run(tmp_path, [_swas_json("Running", None)], timeout_seconds="4")
    assert rc != 0
    blob = out + summary
    assert "gh run cancel" in blob, "超时告警里没有 `gh run cancel`（清并发锁的确切命令）"
    assert "gh run rerun" in blob, "超时告警里没有 `gh run rerun`（恢复推进的确切命令）"


# ── 红证 ②：注入已知错误文本 ⇒ summary 里能找到原文 ────────────────────────

def test_known_error_text_is_readable_in_stdout_and_summary(tmp_path):
    """② **红证**：远端输出是 base64，注入一段已知错误文本 ⇒ stdout 与 summary 里都能找到**原文**。"""
    rc, out, summary, _ = _run(
        tmp_path, [_swas_json("Success", f"== 3. 健康检查 ==\n{KNOWN_TEXT}\n")],
    )
    assert rc == 0, f"Success 场景脚本应退出 0（rc={rc}）\n{out[-800:]}"
    assert KNOWN_TEXT in out, f"解码后的原文没出现在 stdout：\n{out[-800:]}"
    assert KNOWN_TEXT in summary, f"解码后的原文没落进 job summary：\n{summary[-800:]}"
    assert "== 3. 健康检查 ==" in summary, "远端输出的**上下文行**没落进 summary（summary 必须是完整输出）"


def test_base64_is_never_printed_as_the_log(tmp_path):
    """② 不许把 base64 当"日志"：base64 形态**不得**出现在 summary 里。"""
    payload = f"== 3. 健康检查 ==\n{KNOWN_TEXT}\n"
    encoded = b64encode(payload.encode()).decode("ascii")
    rc, out, summary, _ = _run(tmp_path, [_swas_json("Success", payload)])
    assert rc == 0
    assert encoded not in summary, "summary 里出现 base64 原文 —— 解码没生效（把 base64 当日志）"
    assert encoded not in out, "stdout 里出现 base64 原文 —— 解码没生效"


def test_non_base64_output_is_printed_verbatim(tmp_path):
    """② 容错：非 base64 的 `Output` 必须**原样打印**（解码失败不得吞信息）。"""
    raw = "这不是 base64：plain-text-output-4767 ✓"
    doc = json.dumps({"InvocationResult": {"InvocationStatus": "Success", "Output": raw}})
    rc, out, summary, _ = _run(tmp_path, [doc])
    assert rc == 0
    assert raw in out, f"非 base64 输出没有原样打印：\n{out[-600:]}"
    assert raw in summary, "非 base64 输出没有落 summary"


def test_missing_output_field_still_prints_the_json(tmp_path):
    """② 容错：连 `Output` 字段都没有 ⇒ 打印原始 JSON（不静默吞掉诊断信息）。"""
    doc = json.dumps({"InvocationResult": {"InvocationStatus": "Success", "ErrorInfo": "stub-no-output"}})
    rc, out, summary, _ = _run(tmp_path, [doc])
    assert rc == 0
    assert "stub-no-output" in out + summary, "无 Output 字段时原始 JSON 被吞掉了"


def test_decoding_criterion_has_discriminating_power(tmp_path):
    """② **反向红证**：把「解码」注入掉（改成不解码）⇒ 上面那条判据**必红**。

    不会红的断言 = 空断言。这里证明「原文出现在 summary 里」这条判据真的能判红。
    """
    real = read_script()
    anchor = "base64.b64decode(out.strip(), validate=True)"
    assert anchor in real, f"注入点已漂移（判据过期）：{anchor!r}"
    broken = real.replace(anchor, "out.strip().encode()")
    assert broken != real, "注入未生效（判据自证）"

    payload = f"== 3. 健康检查 ==\n{KNOWN_TEXT}\n"
    rc, out, summary, _ = _run(tmp_path, [_swas_json("Success", payload)], script_text=broken)
    assert rc == 0, "注入后脚本应仍能跑完（只去掉解码）"
    assert KNOWN_TEXT not in summary, (
        "去掉解码后原文仍出现在 summary 里 ⇒ 该判据没有判别力（空断言）"
    )


# ── 红证 ③：注入「新容器健康检查失败」⇒ 回滚到上一个可用镜像 ──────────────

def _failed_with_prev(prev_tag: str) -> str:
    body = (
        "== 2. 拉取镜像（tag=sha-new）==\n"
        " Container migao-deploy-admin-api-1  Recreated\n"
        "== 3. 健康检查 ==\n"
        "  admin-api -> 000 (retry 1)\n"
        "  ❌ admin-api 健康检查未通过（重试 10 次仍未就绪）\n"
        f"{KNOWN_TEXT}\n"
        f"PREV_GOOD_TAG={prev_tag}\n"
    )
    return _swas_json("Failed", body)


def test_health_check_failure_retries_then_rolls_back_to_previous_tag(tmp_path):
    """③ **红证**：注入「新容器健康检查失败」⇒ 重试 1 次 ⇒ 回滚到**上一个可用 tag** ⇒ 显式告警。

    判据（可验证的"旧容器仍在服务"）：
      · 第 1、2 次 `run-command` 带的是**新** tag（首次 + 重试）；
      · 第 3 次 `run-command` 带的是**旧** tag（`PREV_GOOD_TAG`）⇒ 回滚真的发出去了；
      · 脚本仍 exit 非零（部署本身失败），且 summary 里有 `::error::` 级显式告警 + 已知错误原文。
    """
    rc, out, summary, log = _run(
        tmp_path,
        [_failed_with_prev("sha-old"), _failed_with_prev("sha-old"), _swas_json("Success", "== 回滚完成 ==\n")],
        timeout_seconds="30",
    )
    contents = _run_command_contents(log)
    assert len(contents) == 3, f"期望 3 次 run-command（首次 + 重试 + 回滚），实际 {len(contents)} 次：\n{log}"
    assert "sha-new" in contents[0], "第 1 次调用不是新 tag"
    assert "sha-new" in contents[1], f"第 2 次调用（自动重试）不是新 tag：\n{contents[1][:400]}"
    assert "sha-old" in contents[2], (
        f"第 3 次调用（回滚）没有带上一个可用 tag `sha-old` ⇒ 失败后旧容器不会回来：\n{contents[2][:400]}"
    )
    assert "sha-new" not in contents[2], "回滚调用里仍带新 tag（回滚没生效）"
    assert rc != 0, "部署失败时脚本必须退出非零（不许把失败改 skip）"
    assert "::error::" in out, "回滚后没有 `::error::` 显式告警"
    err_lines = [ln for ln in out.splitlines() if "::error::" in ln]
    assert any("sha-old" in ln for ln in err_lines), (
        f"`::error::` 告警没有**点名回滚目标 tag**（实测踩到：用回滚尝试重置后的变量会渲染成空串）\n{err_lines}"
    )
    assert "sha-old" in summary, "summary 里没有回滚目标 tag（事后无法追溯环境回到了哪个版本）"
    assert KNOWN_TEXT in summary, "summary 里找不到注入的已知错误原文（真错仍然看不见）"


def test_retry_then_rollback_failure_alerts_loudly(tmp_path):
    """③ 回滚也失败 ⇒ 必须**显式告警**"环境可能处于坏状态 + 人工介入"，而不是让人从 502 反推。"""
    rc, out, summary, log = _run(
        tmp_path,
        [_failed_with_prev("sha-old"), _failed_with_prev("sha-old"), _failed_with_prev("sha-old")],
        timeout_seconds="30",
    )
    assert rc != 0
    assert len(_run_command_contents(log)) == 3, "回滚调用没发生"
    blob = out + summary
    assert "::error::" in blob, "没有 `::error::` 告警"
    assert "回滚" in blob and "失败" in blob, f"告警没说清「回滚也失败」：\n{blob[-900:]}"
    assert "人工介入" in blob, "告警没有要求人工介入"


def test_no_rollback_target_alerts_instead_of_pretending(tmp_path):
    """③ 没有回滚点（首次部署 / 取不到 tag）⇒ **显式告警**，不许假装回滚成功。"""
    rc, out, summary, log = _run(
        tmp_path,
        [
            _swas_json("Failed", f"PREV_GOOD_TAG=\n{KNOWN_TEXT}\n"),
            _swas_json("Failed", f"PREV_GOOD_TAG=\n{KNOWN_TEXT}\n"),
        ],
        timeout_seconds="30",
    )
    assert rc != 0
    assert len(_run_command_contents(log)) == 2, (
        f"没有回滚点时不应用旧 tag 再调一次 deploy（实际 {len(_run_command_contents(log))} 次）"
    )
    assert "::error::" in out + summary, "没有回滚点时没有显式告警"


def test_prev_tag_equal_to_current_tag_is_not_a_rollback(tmp_path):
    """③ 回滚点 == 本次 tag（同 sha 重跑）⇒ 回滚无意义，必须只告警不空跑。"""
    rc, out, summary, log = _run(
        tmp_path,
        [_failed_with_prev("sha-new"), _failed_with_prev("sha-new")],
        timeout_seconds="30",
    )
    assert rc != 0
    assert len(_run_command_contents(log)) == 2, (
        "PREV tag 与本次 tag 相同时不应再调一次 deploy（回滚无意义）"
    )
    assert "::error::" in out + summary


def test_rollback_criterion_has_discriminating_power(tmp_path):
    """③ **反向红证**：把「用 PREV tag 回滚」注入掉 ⇒ 上面那条判据必红。"""
    real = read_script()
    anchor = 'deploy_attempt "$ROLLBACK_TAG"'
    assert anchor in real, f"注入点已漂移（判据过期）：{anchor!r}"
    broken = real.replace(anchor, 'echo "（注入：不回滚）"')
    assert broken != real, "注入未生效（判据自证）"
    rc, out, summary, log = _run(
        tmp_path,
        [_failed_with_prev("sha-old"), _failed_with_prev("sha-old")],
        script_text=broken, timeout_seconds="30",
    )
    assert rc != 0
    assert len(_run_command_contents(log)) == 2, (
        "注入掉回滚后仍然出现第 3 次调用 ⇒ 该判据没有判别力（空断言）"
    )


# ══════════════════════════════════════════════════════════════════════════
# 四、防漂移：脚本本身仍可被 bash 解析（改坏 shell 语法是"停掉所有人的部署"的最短路径）
# ══════════════════════════════════════════════════════════════════════════

def test_script_is_syntactically_valid():
    """`bash -n` 语法自检（本单改的是全流水线基建，语法错会停掉所有人的部署）。"""
    proc = subprocess.run(["bash", "-n", str(SCRIPT)], capture_output=True, text=True)
    assert proc.returncode == 0, f"脚本语法错误：\n{proc.stderr}"


def test_script_has_no_shared_tmp_workspace_regression():
    """#4625 的并发隔离判据不得回退（本单在 bootstrap 里加了 PREV tag 探测）。"""
    text = read_script()
    assert "/tmp/migao-src" not in text, "共享固定路径回归（issue #4625）"
    assert "mktemp -d" in text and "mktemp" in text, "per-run 唯一路径回归（issue #4625）"
    assert shutil.which("bash"), "环境里没有 bash"


# ══════════════════════════════════════════════════════════════════════════
# 五、`deploy-reconcile.yml` 与新逻辑的**打架**（issue #4767 ③ 的射程内）
#
# 事故记录：「对账补偿会反复重新触发部署 ⇒ 覆盖手工回滚（实测 2 次）」。两条机制：
#   (a) 对账基准取了 `GITHUB_SHA`，而 PR 事件下它是 **PR 的 merge commit**（不是 main HEAD）
#       ⇒ `sha-<7>` 镜像**永远不存在** ⇒ 每个 PR opened 都重新 dispatch 三条部署；
#   (b) 没有断路器：同一个**已失败**的 commit 会被每 20 分钟自动重试一次
#       ⇒ 把「已回滚到上一个可用镜像」的环境**再打挂一次**。
# ══════════════════════════════════════════════════════════════════════════

RECONCILE = "deploy-reconcile.yml"
RECONCILE_STEP = "Reconcile deploys"


def reconcile_run() -> str:
    """从 workflow 里**逐字取出**对账 step 的脚本（取不到 ⇒ 显式失败，不是"通过"）。"""
    path = WORKFLOWS_DIR / RECONCILE
    assert path.is_file(), f"反空跑锚点：workflow 不存在 → {path}"
    doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    steps = doc["jobs"]["reconcile"]["steps"]
    for s in steps:
        if s.get("name") == RECONCILE_STEP:
            body = s.get("run", "")
            assert body.strip(), f"{RECONCILE} 的 `{RECONCILE_STEP}` 没有 run 脚本"
            return body
    raise AssertionError(f"反空跑锚点：{RECONCILE} 里找不到 step `{RECONCILE_STEP}`（判据已过期）")


def check_reconcile_baseline(text: str) -> None:
    assert re.search(r"^HEAD_SHA=\$\(git rev-parse HEAD\)$", text, re.M), (
        "对账基准必须取 **checkout 出来的 main HEAD**（`HEAD_SHA=$(git rev-parse HEAD)`）"
    )
    assert re.search(r'^HEAD7="\$\{HEAD_SHA::7\}"$', text, re.M), "HEAD7 必须由 HEAD_SHA 派生"
    assert 'HEAD7="${GITHUB_SHA::7}"' not in text, (
        "对账基准又回到了 `GITHUB_SHA`：`pull_request` 事件下它是 **PR 的 merge commit**（不是 main HEAD）"
        "⇒ `sha-<7>` 镜像永远不存在 ⇒ 每个 PR opened 都重新 dispatch 三条部署（覆盖手工回滚）"
    )


def check_reconcile_breaker(text: str) -> None:
    assert re.search(r'gh run list --workflow "\$wf" --branch main --limit 30', text), (
        "断路器必须查对应 deploy workflow 的 run 历史"
        "（`gh run list --workflow \"$wf\" --branch main --limit 30`；`$wf` 由逐服务调用传入）"
    )
    assert "--json headSha,conclusion,status" in text, (
        "断路器必须按 `headSha,conclusion,status` 取数 —— `status` 是 issue #5814 B 新增的："
        "「同 sha 的 run 还没跑完（queued/in_progress）⇒ 不补部署（纯 churn）」这条判据要用它"
    )
    # issue #4827：断路器的判据必须是**被部署的那个 commit** = **main HEAD**。
    # dispatch 出去后 deploy 构建的 tag 是 `sha-${GITHUB_SHA::7}`（各 deploy workflow 的
    # `Resolve image tag`）⇒ 「被部署的 commit」就是 main HEAD；换成 CODE_SHA（最后一个改代码
    # 的 commit）会去查一个 dispatch **永远构建不出来**的 tag ⇒ 断路器结构性永不触发
    # （那不是加固，是把 #4767 的护栏废掉）。
    assert '--arg s "$HEAD_SHA"' in text, (
        "断路器的 head_sha 判据必须绑定 **main HEAD**（`--arg s \"$HEAD_SHA\"`）"
    )
    assert "select(.headSha == $s)" in text, (
        "断路器必须只匹配**同一个 head_sha**（不是「最近一次失败」这种模糊判据）"
    )
    assert "CODE_SHA" not in text, (
        "断路器/镜像基准又出现了 `CODE_SHA`：dispatch 只会构建 `sha-<main HEAD>`，"
        "按「最后一个改代码的 commit」判缺失 ⇒ 那个 tag 永远建不出来 ⇒ 每个后续 docs 提交"
        "都重复 dispatch（3 服务全量重建重部署：502 窗口 + 覆盖回滚，issue #4827）"
    )
    # ⚠️ issue #5814 B **有意**把这里从「只认 failure」改成**允许名单**：
    #    事故里被 `timeout-minutes: 45` 打死报的是 **cancelled**（不是 failure）⇒ 只认 failure
    #    的旧断路器不跳闸 ⇒ 每 20min 再补一次 ⇒ 又一个 run 挂 40min ⇒ 无限循环。
    #    允许名单让**将来新增的结论默认跳闸**（fail-closed）；黑名单形态会静默退回 fail-open。
    assert re.search(r'success \| skipped \| neutral\) is_recoverable="true" ;;', text), (
        "断路器必须是**允许名单**形态（#5814 B）：只有 success / skipped / neutral"
        "（外加「查不到同 sha 记录」）才继续补部署；其余一切结论（cancelled / timed_out /"
        " startup_failure / action_required / stale / 将来新增的）由 `*)` 兜底跳闸"
    )
    assert "*)" in text, "允许名单缺 `*`（兜底）分支 ⇒ 未被枚举的结论会静默穿过"
    assert not re.search(r'\[ "\$[A-Za-z_]+" = "(failure|cancelled|timed_out|stale)" \]', text), (
        "断路器退回了**黑名单**形态（对结论做相等比较）⇒ GitHub 新增一种结论时会静默 fail-open"
        "= issue #5814 原样复发"
    )
    m = re.search(r'if \[ "\$is_recoverable" != "true" \]; then(.*?)\n\s*fi\n', text, re.S)
    assert m, "断路器的 `if [ \"$is_recoverable\" != \"true\" ]` 分支结构变了（判据已过期）"
    branch = m.group(1)
    # 命中分支里只允许出现「人工重跑」提示（`echo`），**不许**真的 dispatch
    dispatch_calls = [
        ln.strip() for ln in branch.splitlines()
        if "gh workflow run" in ln and not ln.strip().startswith("echo")
    ]
    assert "SKIPPED=$((SKIPPED + 1))" in branch and not dispatch_calls, (
        "断路器命中后必须**跳过该服务的补部署**（命中分支里不许出现真的 `gh workflow run`）"
    )
    assert '2>/dev/null || echo "[]"' in text, (
        "断路器必须 **fail-open**：`gh run list` 查询失败 ⇒ 取空列表（本检查出错绝不停掉对账）"
    )
    assert '// ""' in text, (
        "断路器必须 **fail-open**：无记录 / 结论非 failure（含 cancelled）⇒ 取空串 ⇒ 照旧补部署"
    )


def test_reconcile_baseline_is_checked_out_main_head():
    """(a) 对账基准 = main HEAD，不是 `GITHUB_SHA`（PR 事件下后者是 merge commit）。"""
    check_reconcile_baseline(reconcile_run())


def test_reconcile_has_failure_circuit_breaker():
    """(b) 同一 commit 的部署**已失败过** ⇒ 不自动补部署（fail-open）。"""
    check_reconcile_breaker(reconcile_run())


def test_reconcile_baseline_criterion_has_discriminating_power():
    """(a) 反向红证：把基准注入回 `GITHUB_SHA` ⇒ 判据必红。"""
    real = reconcile_run()
    check_reconcile_baseline(real)  # 前提：真文本先绿
    broken = real.replace('HEAD7="${HEAD_SHA::7}"', 'HEAD7="${GITHUB_SHA::7}"')
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_baseline(broken)


def test_reconcile_breaker_criterion_has_discriminating_power():
    """(b) 反向红证：把 head_sha 判据换成「任意 run」⇒ 判据必红（模糊判据会误跳过）。"""
    real = reconcile_run()
    check_reconcile_breaker(real)
    broken = real.replace("select(.headSha == $s)", "select(true)")
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_breaker(broken)


def test_reconcile_breaker_baseline_criterion_has_discriminating_power():
    """(b) 反向红证：把基准退回 `CODE_SHA` ⇒ 判据必红（会查一个永不存在的 tag）。"""
    real = reconcile_run()
    check_reconcile_breaker(real)
    broken = real.replace('--arg s "$HEAD_SHA"', '--arg s "$CODE_SHA"')
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_breaker(broken)


def test_reconcile_keeps_its_safety_gates():
    """安全纪律：对账 workflow 的门禁与权限不得被改动。"""
    doc = yaml.safe_load((WORKFLOWS_DIR / RECONCILE).read_text(encoding="utf-8"))
    job = doc["jobs"]["reconcile"]
    assert job.get("timeout-minutes"), f"{RECONCILE} 的 reconcile job 丢了 `timeout-minutes`"
    # 权限集合**逐项钉死**（改它必须同批改这里并说明用途）：
    #   · `actions: write` = 用 GITHUB_TOKEN 触发 `workflow_dispatch`（补部署本体）；
    #   · `issues: write`  = issue #5929 的**值守面出口**（判红开/更 P1 值班单、部署成功后自动关单）。
    #     ⚠️ 它必须是**被用到的**权限，不是顺手放开：无开单/关单动作却留着它 ⇒ 下面那条判红。
    assert doc.get("permissions") == {"contents": "read", "actions": "write", "issues": "write"}, (
        f"{RECONCILE} 的 permissions 被改动"
    )
    whole = (WORKFLOWS_DIR / RECONCILE).read_text(encoding="utf-8")
    assert "gh issue create" in whole and "gh issue close" in whole, (
        f"{RECONCILE} 放宽了 `issues: write` 却看不到开单 / 关单动作 ⇒ 权限与用途脱钩"
        "（不许留装饰性权限；用途 = 判红开单 + 部署成功后自动清零）"
    )
    assert "continue-on-error" not in job, f"{RECONCILE} 出现 `continue-on-error`（削弱门禁）"

# ══════════════════════════════════════════════════════════════════════════
# 六、「兜底静默失效」（issue #4827）：对账**不许有任何静默短路**，判定必须可观测
#
# 事故（2026-09-20 07:32:04 run 35497126164，`workflow_dispatch`，main HEAD `593504de9`）：
# 报 **success 且零 dispatch**，而 3 个提交之前、5 分钟前的 `634b53f90`（fix(api) #4641）
# 的镜像**一个都没构建**（部署触发被吞）。
#
# 🔴 **真根因不是「HEAD 恰好是 docs 提交」，而是结构性永远跳过**：旧 step
# `Schedule code-change check` 的判据是
#   `if git log --oneline -10 --name-only origin/main | grep -qE "…"; then CODE_CHANGED=1; fi`
# 而 GitHub 的 `shell: bash` 本身就是 `bash --noprofile --norc -e -o pipefail`（该 step 另
# 声明了 `set -euo pipefail`）⇒ `grep -q` 首个命中即退出并关闭管道 ⇒ `git log` 死于
# **SIGPIPE(141)** ⇒ **pipefail 把整条管道的状态取为 141** ⇒ `if` 取**假**分支 ⇒
# `CODE_CHANGED` **恒为 0**（本地逐字复现 40/40 全 0；去掉 pipefail 同一条命令转 1；
# 直接读管道状态 = 141）⇒ 写 `SKIP_RECONCILE=1` ⇒ `Reconcile deploys` 被
# `if: env.SKIP_RECONCILE != '1'` **整步跳过** ⇒ **每一次** schedule/workflow_dispatch
# 对账都是 success + 零动作 —— 这才是「本会话 4 次全 success、每次都要人手动
# `gh workflow run`」的机制。
# （issue 原文猜的「HEAD 无代码改动」是**假结论**：`593504de9` 往前 10 个提交里有 24 个
#  代码路径文件。执行式复现见 `tests/unit_ci_workflows/test_reconcile_no_silent_skip.py`。）
#
# 「静默」有三个来源，本节逐个钉死，**每条都带反向红证**（防空断言）：
#   ⓐ 短路（`SKIP_RECONCILE` / step 的 `if:`）⇒ 整步不跑却报 success；
#   ⓑ `pipefail` + `grep -q` 陷阱（**产生** ⓐ 的机制）⇒ 连机制一起钉；
#   ⓒ 「跑了但没说为什么没动」⇒ 每个判定分支都要 echo + 落 `$GITHUB_STEP_SUMMARY`。
# ══════════════════════════════════════════════════════════════════════════

# 对账项名 → deploy/发布 workflow（真值源；`check_reconcile_paths_match_deploy_triggers` 据此反查）
# ⚠️ 这是「必须逐服务对账的腿」的**单一真值源**：往 `deploy-reconcile.yml` 加/删一条
#    `reconcile_one` 而不同时改这里（或反之）⇒ `set(calls) == set(SVC_TO_DEPLOY_WORKFLOW)` 判红
#    ⇒ 「加了腿但没登记 / 登记了腿但没接线」两种半成品都进不来（issue #5001 的形态）。
SVC_TO_DEPLOY_WORKFLOW = {
    "admin-api": "deploy-admin-api.yml",
    "ai-agent-service": "deploy-ai-agent-service.yml",
    "admin-web": "deploy-frontend.yml",
    # bmini-h5-hosting（issue #5668）：第二条静态落地面腿（发布 `frontend/bmini-app/**` 的 h5 产物到
    # 静态根 `b/`），抑制与判定口径同 worker-h5（无镜像 ⇒ 漂移判据 ②）。
    # ⚠️ 腿名与发布腿的**传输镜像**名（`bmini-h5`）有意不同：同名会让判据 ①（镜像已存在）在
    #    「发布失败但镜像已推」时命中 ⇒ 静默不补发布（见 deploy-reconcile.yml 该腿的注释）。
    "bmini-h5-hosting": "bmini-h5-publish.yml",
    # 2026-11-26（issue #9233）：原第三条静态落地面腿 `c-end-h5` 随 C 端小程序整目录删除而退场。
}


def reconcile_job() -> dict:
    doc = yaml.safe_load((WORKFLOWS_DIR / RECONCILE).read_text(encoding="utf-8"))
    return doc["jobs"]["reconcile"]


def reconcile_steps() -> list:
    return reconcile_job()["steps"]


def workflow_text() -> str:
    return (WORKFLOWS_DIR / RECONCILE).read_text(encoding="utf-8")


def non_comment_lines(text: str) -> str:
    """只保留**可执行**行（丢掉整行注释）——注释里解释旧机制不算「用了它」。"""
    return "\n".join(
        ln for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")
    )


def check_reconcile_has_no_short_circuit(steps: list, whole: str) -> None:
    """ⓐ 对账 step 不得被任何短路跳过；那个跳过标记的**概念**必须整体从可执行行里消失。"""
    reconcile = [s for s in steps if s.get("name") == RECONCILE_STEP]
    assert reconcile, f"反空跑锚点：找不到 step `{RECONCILE_STEP}`"
    assert reconcile[0].get("if") is None, (
        f"对账 step 又带 `if:`（{reconcile[0].get('if')!r}）—— 条件短路会让它**不跑却报 success**"
        "（issue #4827：兜底没兜住，且是静默的）"
    )
    code = non_comment_lines(whole)
    assert "SKIP_RECONCILE" not in code, (
        "workflow 的可执行行里又出现短路标记：标记一回来，「静默 success」就会跟着回来（issue #4827）"
    )
    assert "gh pr view" not in code, (
        "又出现 PR 文件表 path 过滤：对账跑的是 **main HEAD**，与「触发它的那个 PR 是不是纯"
        "文档」无关（issue #4827）"
    )


# `pipefail` 环境下不许把 `grep -q` 放管道里当条件（SIGPIPE ⇒ 恒假分支）
# ⚠️ 不能只匹配 `-q`：真实写法是 `grep -qE "…"`（组合旗标）⇒ 认「旗标簇里含 q」。
GREP_FLAG_CLUSTER = re.compile(r"\bgrep\s+(?:-[A-Za-z]+\s+)*-([A-Za-z]+)")


def grep_q_as_pipe_consumer(body: str):
    """返回「把 `grep -q…` 当**管道消费者**」的那一行（没有则 None）。"""
    for line in body.splitlines():
        for m in GREP_FLAG_CLUSTER.finditer(line):
            if "|" not in line[: m.start()]:
                continue  # 该 grep 之前没有管道 ⇒ 不是消费者
            if "q" in m.group(1).lower():
                return line.strip()
    return None


def check_reconcile_no_pipefail_grep_q_trap(steps: list) -> None:
    """ⓑ `-o pipefail` + `grep -q` 早退 ⇒ 生产者 SIGPIPE(141) ⇒ `if` 恒取假分支（真根因）。"""
    for s in steps:
        line = grep_q_as_pipe_consumer(non_comment_lines(s.get("run", "") or ""))
        assert line is None, (
            f"step `{s.get('name')}` 里出现 `… | grep -q …`：GitHub 的 `shell: bash` 带 "
            "`-eo pipefail`，`grep -q` 早退会把生产者的 SIGPIPE(141) 变成整条管道的退出码 ⇒ "
            f"`if` 恒取假分支（#4827 的真根因）→ {line!r}"
        )


def check_reconcile_image_baseline_is_main_head(text: str) -> None:
    """镜像基准必须是 **main HEAD**：dispatch 出去构建的 tag 就是 `sha-<main HEAD>`。"""
    assert re.search(r'^\s*local image="[^\n]*:sha-\$\{HEAD7\}"$', text, re.M), (
        "镜像名必须由 `HEAD7`（= main HEAD 前 7 位）派生；`CODE7`/`CODE_SHA` 那种「最后一个"
        "改代码的 commit」永远建不出对应 tag ⇒ 每个后续 docs 提交都重复 dispatch"
        "（3 服务全量重建重部署 = #3235 的 502 窗口 + #4767 ③ 的覆盖回滚风险）"
    )
    assert "CODE_SHA" not in text and "CODE7" not in text, "又出现 `CODE_SHA`/`CODE7` 基准（issue #4827）"
    assert "git rev-list" not in text, (
        "又用 `git rev-list -1 HEAD -- <paths>` 当基准：depth=1 浅克隆下它对 docs HEAD 返回空 "
        "⇒ 退化成裸 HEAD，等于没改（issue #4827）"
    )


def check_reconcile_drift_criterion(text: str) -> None:
    """有没有东西要部署，必须由**漂移判据**决定（自上次成功部署 P 起有无代码改动）。"""
    assert re.search(
        r"^\s*p=\$\(printf .*select\(\.conclusion == \"success\"\).*headSha", text, re.M
    ), (
        "缺「上次成功部署的 commit」的取数（`conclusion == \"success\"` 的最新 run 的 headSha）"
        "—— 没有它，「docs 提交不空转 dispatch」就无从判定（issue #4827 / #3235）"
    )
    assert re.search(r'^\s*drift=\$\(git log --oneline -1 "\$\{p\}\.\.HEAD" -- "\$\{pathspec\[@\]\}"', text, re.M), (
        "缺漂移判据本体：`git log --oneline -1 \"${p}..HEAD\" -- \"${pathspec[@]}\"`（空 = 无漂移）"
    )
    assert 'pathspec=( "$svc_path" )' in text, "缺少按服务取代码路径的 pathspec 组装"
    assert "declare -A" not in text, (
        "对账正文用了 bash4 关联数组（`declare -A`）：macOS 自带 bash 3.2 跑不起来 ⇒ "
        "执行式守护测试退化成 CI-only（改用函数参数，见 step 内的注释）"
    )
    # ✅ `git log` 的输出只进**命令替换**（不是 `| grep -q`）⇒ 不触发 ⓑ 的陷阱
    assert "GIT_FAIL" not in text and "?git-failed" in text, (
        "git 判不了时必须走 fail-open（`?git-failed` ⇒ 按兜底补部署 + ::warning::），不许静默放过"
    )
    # `fetch-depth: 0` 是漂移判据的**前提**（P 必须可达）
    checkout = [s for s in reconcile_steps() if str(s.get("uses", "")).startswith("actions/checkout")]
    assert checkout, f"{RECONCILE} 里找不到 actions/checkout"
    assert checkout[0].get("with", {}).get("fetch-depth") == 0, (
        "checkout 必须 `fetch-depth: 0`：depth=1 时 P 不可达 ⇒ `git log P..HEAD` 报错 ⇒ "
        "判据退化成「每次都判有改动」⇒ 每个 docs 提交都空转 dispatch（issue #4827）"
    )


# 逐服务调用的形态：`reconcile_one <svc> <deploy workflow> <代码路径> <排除项或 "">`
# ⚠️ 行尾允许一个**逐腿兜底**子句（`|| watchdog_abort <腿> <状态> "<原因>"`，issue #9310：
#    一条腿失败**只中止它自己**，不许打死整步）。它**不是**新的参数位 ⇒ 解析仍只取前 4 个参数；
#    兜底子句里的腿名用**反向引用**约束成同一个 `$1`（抄错一条腿 ⇒ 这里直接红，不是静默容忍）。
RECONCILE_CALL = re.compile(
    r'^reconcile_one\s+(\S+)\s+(\S+)\s+(\S+)\s+(?:"([^"]*)"|(\S+))'
    r'(?:\s*\|\|\s*watchdog_abort\s+\1\s+\w+\s+"[^"]*")?\s*$', re.M)


def parse_reconcile_calls(text: str) -> dict:
    """解析逐服务调用行（`declare -A` 已被排除 ⇒ 函数参数就是唯一真值）。"""
    calls = {}
    for m in RECONCILE_CALL.finditer(text):
        svc, wf, path, excl_q, excl_b = m.groups()
        assert svc not in calls, f"`reconcile_one {svc}` 出现了两次（判据已过期）"
        calls[svc] = {"wf": wf, "path": path, "excl": excl_q if excl_q is not None else excl_b}
    # 条数由**登记册**派生（不写死数字）：写死会让「加了一条腿」与「登记册」两处投影分叉
    # ——#5001 的病根正是「登记/接线只有一处」（当时写死 3，worker-h5 落在两处之外）。
    assert len(calls) == len(SVC_TO_DEPLOY_WORKFLOW), (
        f"逐服务调用数必须等于登记册条目数 {len(SVC_TO_DEPLOY_WORKFLOW)} → 实得 {sorted(calls)}"
    )
    return calls


def check_reconcile_paths_match_deploy_triggers(text: str) -> None:
    """逐服务代码路径必须与各自 deploy workflow 的 `on.push.paths` **逐字对齐**。

    这是本单最容易悄悄写错的地方（原稿的 `apps`/`packages` 根本不是任何 deploy 的触发路径），
    所以判据**反查真值源**（deploy workflow 的 `on.push.paths`），不写死常量。
    """
    calls = parse_reconcile_calls(text)
    assert set(calls) == set(SVC_TO_DEPLOY_WORKFLOW), f"服务集合不符：{sorted(calls)}"
    for svc, wf in SVC_TO_DEPLOY_WORKFLOW.items():
        assert calls[svc]["wf"] == wf, f"{svc} 的 deploy workflow 应为 `{wf}`（实得 {calls[svc]['wf']!r}）"
        assert (WORKFLOWS_DIR / wf).is_file(), f"反空跑锚点：{wf} 不存在（判据已过期）"
        doc = yaml.safe_load((WORKFLOWS_DIR / wf).read_text(encoding="utf-8"))
        # ⚠️ YAML 1.1 里裸 `on` 会被解析成布尔 True（PyYAML 已知坑）⇒ 两种键都试
        on = doc.get("on")
        if on is None:
            on = doc.get(True)
        assert isinstance(on, dict) and "push" in on, f"{wf} 的 `on.push` 结构变了（判据已过期）"
        paths = [str(p) for p in on["push"]["paths"]]
        includes = [p for p in paths if not p.startswith("!")]
        excludes = [p.lstrip("!") for p in paths if p.startswith("!")]
        assert includes, f"反空跑锚点：{wf} 没有 `on.push.paths` 正向项"
        assert calls[svc]["path"] in [p.split("/**")[0] for p in includes], (
            f"reconcile 里 {svc} 的代码路径 {calls[svc]['path']!r} 与 `{wf}` 的 on.push.paths "
            f"{includes} 不一致（path 对齐错 ⇒ 要么漏补真漂移，要么空转 dispatch）"
        )
        for ex in excludes:
            prefix = ex.split("/**")[0]
            assert calls[svc]["excl"] == f":(exclude){prefix}", (
                f"`{wf}` 的排除项 {prefix!r} 没在 reconcile 里体现（实得 {calls[svc]['excl']!r}）"
            )


def check_reconcile_decision_is_observable(text: str) -> None:
    """ⓒ 每个判定分支都必须把**依据**写进 `$GITHUB_STEP_SUMMARY`（不许静默 success）。"""
    assert "GITHUB_STEP_SUMMARY" in text, "对账结论没落 job summary ⇒ 后来人看不出它为什么没动"
    for branch, needle in (
        ("断路器命中", "⛔ ${svc}：main HEAD ${HEAD7} 的部署落在**不可恢复的终态**"),
        ("镜像已存在", "✅ ${svc} 镜像 ${image} 已存在"),
        ("无漂移", "✅ ${svc}：自上次成功部署 ${p:0:7} 起"),
        ("镜像缺失→dispatch", "⚠️ ${svc} 镜像 ${image} 缺失且 HEAD 的代码状态未部署"),
    ):
        assert needle in text, f"缺少「{branch}」分支的日志（判据已过期？）"
    assert text.count('>> "$SUMMARY"') >= 6, (
        "落 summary 的次数不足：表头 + 4 类判定依据（断路器/镜像已存在/无漂移/dispatch）+ 结论"
        "都要写（issue #4827）"
    )
    assert "**结论**：dispatch=${MISSING}" in text, "缺结论行（dispatch=/无漂移=/断路器跳过=/判定失败=）"
    assert "::notice::" in text and "::warning::" in text, (
        "无 dispatch 时要有 `::notice::` 总判定、判据不可用时要 `::warning::` —— 都要显式出声"
    )


def test_reconcile_has_no_silent_short_circuit():
    """ⓐ 对账不得被任何短路跳过（事故 35497126164 的形态）。"""
    check_reconcile_has_no_short_circuit(reconcile_steps(), workflow_text())


def test_reconcile_has_no_pipefail_grep_q_trap():
    """ⓑ `-o pipefail` + `grep -q` 陷阱不得复现（事故 35497126164 的**真根因**）。"""
    check_reconcile_no_pipefail_grep_q_trap(reconcile_steps())


def test_reconcile_image_baseline_is_main_head():
    """镜像判定基准 = main HEAD（不是「最后一个改代码的 commit」）。"""
    check_reconcile_image_baseline_is_main_head(reconcile_run())


def test_reconcile_uses_drift_criterion_not_commit_count():
    """「要不要补部署」由漂移判据（自上次成功部署起有无代码改动）决定，不是「最近 10 个提交」。"""
    check_reconcile_drift_criterion(reconcile_run())


def test_reconcile_paths_align_with_deploy_triggers():
    """逐服务代码路径与各 deploy workflow 的 `on.push.paths` 逐字对齐（反查真值源）。"""
    check_reconcile_paths_match_deploy_triggers(reconcile_run())


def test_reconcile_decision_is_observable_in_summary():
    """ⓒ 不 dispatch 时必须显式说明依据并落 summary（不许静默 success）。"""
    check_reconcile_decision_is_observable(reconcile_run())


# ── 反向红证（每条判据都必须会红，否则是空断言）─────────────────────────────

def test_reconcile_short_circuit_criterion_has_discriminating_power():
    """ⓐ 反向红证：把 `SKIP_RECONCILE` 短路注入回对账 step ⇒ 判据必红。"""
    steps, whole = reconcile_steps(), workflow_text()
    check_reconcile_has_no_short_circuit(steps, whole)  # 前提：真文本先绿
    idx = next(i for i, s in enumerate(steps) if s.get("name") == RECONCILE_STEP)
    broken = copy.deepcopy(steps)
    broken[idx]["if"] = "env.SKIP_RECONCILE != '1'"
    assert broken != steps, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_has_no_short_circuit(broken, whole)
    # 短路标记本身也要有判别力（把写入语句注入回文本）
    with pytest.raises(AssertionError):
        check_reconcile_has_no_short_circuit(steps, whole + '\necho "SKIP_RECONCILE=1" >> "$GITHUB_ENV"\n')


def test_reconcile_pipefail_grep_q_criterion_has_discriminating_power():
    """ⓑ 反向红证：把 `git log … | grep -q` 注回 ⇒ 判据必红（并证明该写法确实恒假）。"""
    steps = reconcile_steps()
    check_reconcile_no_pipefail_grep_q_trap(steps)
    broken = copy.deepcopy(steps)
    body_step = next(s for s in broken if s.get("name") == RECONCILE_STEP)
    body_step["run"] = body_step["run"] + (
        '\nCODE_CHANGED=0\n'
        'if git log --oneline -10 --name-only HEAD | grep -qE "^(backend/admin-api)/"; then\n'
        '  CODE_CHANGED=1\n'
        'fi\n'
    )
    assert broken != steps, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_no_pipefail_grep_q_trap(broken)


def test_reconcile_baseline_criterion_has_discriminating_power():
    """反向红证：把镜像基准退回 `CODE7` ⇒ 判据必红。"""
    real = reconcile_run()
    check_reconcile_image_baseline_is_main_head(real)
    broken = real.replace(':sha-${HEAD7}"', ':sha-${CODE7}"')
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_image_baseline_is_main_head(broken)


def test_reconcile_drift_criterion_has_discriminating_power():
    """反向红证：删掉漂移判据（`git log P..HEAD`）⇒ 判据必红。"""
    real = reconcile_run()
    check_reconcile_drift_criterion(real)
    broken = real.replace('drift=$(git log --oneline -1 "${p}..HEAD"', 'drift=$(true')
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_drift_criterion(broken)


def test_reconcile_path_alignment_criterion_has_discriminating_power():
    """反向红证：把 admin-web 的路径写成原稿的 `frontend`（过宽）⇒ 判据必红。"""
    real = reconcile_run()
    check_reconcile_paths_match_deploy_triggers(real)
    broken = real.replace(
        "reconcile_one admin-web deploy-frontend.yml frontend/admin-web",
        "reconcile_one admin-web deploy-frontend.yml frontend",
    )
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_paths_match_deploy_triggers(broken)


def test_reconcile_static_leg_criterion_has_discriminating_power():
    """🔴 反向红证（issue #5001 / #10043）：**删掉静态落地面那条对账腿** ⇒ 判据必红（防空断言）。

    这是 #5001 的**实例判据**：静态腿曾落在 `SVC_TO_DEPLOY_WORKFLOW` 之外 ⇒ 改了页面目录的 PR 经
    auto-merge 合并后**静默不发布**（线上文件仍是旧的，无红无告警）。`/w/` 退役后只剩 bmini 这条
    静态腿（issue #10043），判据继续把「腿必须存在」变成会红的断言。
    """
    real = reconcile_run()
    check_reconcile_paths_match_deploy_triggers(real)  # 前提：真文本先绿
    broken = re.sub(r"^reconcile_one bmini-h5-hosting .*\n", "", real, flags=re.M)
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_paths_match_deploy_triggers(broken)


def test_reconcile_observability_criterion_has_discriminating_power():
    """ⓒ 反向红证：把落 summary 的语句全去掉 ⇒ 判据必红。"""
    real = reconcile_run()
    check_reconcile_decision_is_observable(real)
    broken = real.replace('>> "$SUMMARY"', '>> /dev/null')
    assert broken != real, "注入未生效（判据自证）"
    with pytest.raises(AssertionError):
        check_reconcile_decision_is_observable(broken)


# ══════════════════════════════════════════════════════════════════════════
# 七、远端 flock 的**等待上限**与**超时文案**（issue #5896）
# ══════════════════════════════════════════════════════════════════════════
#
# ## 事故（**实测**，云测试环境一直是旧版本）
#
# 2026-10-01 当天两次 `deploy-frontend` **失败**（06:15Z / 07:32Z），报错**逐字相同**：
#     `❌ 等待部署锁超时（10 分钟）：可能有卡死的部署进程持有 /tmp/migao-deploy.lock`
#
# **真因不是「有进程卡死」，而是并发部署排队**：三条 SWAS 部署腿
# （`deploy-frontend` / `deploy-admin-api` / `deploy-ai-agent-service`）**共用远端
# `/tmp/migao-deploy.lock`**，而它们的 CI `concurrency` 组是**按服务**分的（`deploy-*`）
# ⇒ **跨服务不互斥**。同一次 push 同时改 `backend/admin-api/**` 与 `frontend/admin-web/**` 时
# 两条腿**同刻起跑抢一把锁**，先到者实测跑了 **~28 分钟**（07:32:48Z → 08:00:22Z）
# ⇒ 后到者的旧等待上限 `flock -w 600`（10 分钟）**必然白等失败**。锁机制本身没错（串行化是对的），
# 错的是**等待时长**，以及那条把真因说成「卡死进程」的文案（集成侧按它去找卡死进程，方向被带偏）。
#
# ## 本节点锁什么
#
# ① **等待上限必须覆盖一次真实部署**：`deploy/swas/deploy.sh` 的具名常量 `LOCK_WAIT_SECONDS`
#    必须 ≥ 1800s（30min）**且等得起** —— `LOCK_WAIT_SECONDS + 冷构建**上界** 2400s < C′ 轮询预算`
#    （⚠️ 用**上界**而不是实测 1782s：实测只是一个样本，上界才是脚本声明并被判据钉住的值），
#    且小于三条腿各自的 job `timeout-minutes × 60`（否则等待会把 run 先交给 GitHub 打死）。
# ② **超时文案不得误诊**：该处文案不得出现「卡死 / 陈旧锁 / 删锁文件」这类与事实相反的处置
#    —— `flock(2)` 的锁挂在「打开文件描述」上，进程以**任何方式**终止（含 `SIGKILL`）内核都会
#    关闭 fd 并释放锁 ⇒ **本锁不可能被遗留**（见 `docs/wiki/CI-CD.md` 的「远端 flock 与超时强杀的关系」）。
# ③ **判别力自证**：①② 各喂一个**内存坏样本**（等待改回 600 / 文案改回「卡死」）⇒ 必须各自判红；
#    好样本（真文本）不红。判据本体是纯函数（读文本、不写盘、不联网、不碰共享 `/tmp`）。

DEPLOY_SH = REPO_ROOT / "deploy" / "swas" / "deploy.sh"

#: 锁等待上限的**下限**（秒）：一次并发部署真机实测 ~28min（1680s）⇒ 取 1800s（30min）并留余量。
LOCK_WAIT_MIN_SECONDS = 1800
#: ⚠️ 判据**不用**冷构建实测值（1782s）做不等式（2026-10-01 主会话裁定）：实测是**样本**，
#: 被脚本声明、并被判据钉住的是 `BUILD_TIMEOUT_SECS`（deploy/swas/deploy.sh 的构建**上界** 2400s）
#: ⇒ 预算要覆盖的是**可能的最坏墙钟**。实测读数只作背景，不参与任何断言。
#: 与事实相反的处置话术（会把排查引向「卡死进程 / 陈旧锁 / 删锁文件」）。
MISDIAGNOSIS_TOKENS = ("卡死", "陈旧锁", "删锁文件")

#: 改前的误诊文案（issue #5896 的**红证锚点**：注入回这段 ⇒ 判据②必须红）。
OLD_MISDIAGNOSING_MESSAGE = (
    '  echo "❌ 等待部署锁超时（10 分钟）：可能有卡死的部署进程持有 $LOCK"\n'
    '  echo "   排查：fuser -v $LOCK 找到占用 PID，确认后 kill；确认无进程后再删锁文件重试"'
)


def read_deploy_sh() -> str:
    assert DEPLOY_SH.is_file(), f"反空跑锚点：目标脚本不存在 → {DEPLOY_SH}"
    return DEPLOY_SH.read_text(encoding="utf-8")


def lock_block(text: str) -> str:
    """取「拿锁 → 等待 → 超时文案」那一段（`LOCK=` 起，到 `trap 'flock -u 9' EXIT`）。

    取不到 ⇒ 显式失败（不是"通过"）：`flock` 串行护栏被删/被搬是另一族判据的事，
    这里至少不能让本判据**空跑**。
    """
    m = re.search(r"^LOCK=.*?^trap 'flock -u 9' EXIT$", text, re.M | re.S)
    assert m, (
        "反空跑锚点：找不到 flock 段（`LOCK=` … `trap 'flock -u 9' EXIT`）—— 判据已过期或护栏被删"
    )
    return m.group(0)


def lock_wait_seconds(deploy_text: str) -> int:
    """读具名常量 `LOCK_WAIT_SECONDS`（判据不硬编码等待值；读的就是脚本用的那个数）。"""
    m = re.search(r"^LOCK_WAIT_SECONDS=\$\{SWAS_LOCK_WAIT_SECONDS:-(\d+)\}$", deploy_text, re.M)
    assert m, (
        "找不到具名常量 `LOCK_WAIT_SECONDS=${SWAS_LOCK_WAIT_SECONDS:-<秒>}` —— "
        "等待上限必须可读（判据读它，人也要一眼看到它的来历）"
    )
    return int(m.group(1))


def job_timeout_minutes(wf: str) -> int:
    path = WORKFLOWS_DIR / wf
    assert path.is_file(), f"反空跑锚点：workflow 不存在 → {path}"
    doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    return int(doc["jobs"]["build-and-deploy"]["timeout-minutes"])


def cold_build_bound(deploy_text: str) -> int:
    """读构建**上界**常量 `BUILD_TIMEOUT_SECS`（不读实测样本 —— 判据用的是脚本真会被杀的那个值）。"""
    m = re.search(r"^BUILD_TIMEOUT_SECS=\$\{BUILD_TIMEOUT_SECS:-(\d+)\}$", deploy_text, re.M)
    assert m, (
        "找不到构建上界常量 `BUILD_TIMEOUT_SECS=${BUILD_TIMEOUT_SECS:-<秒>}`（判据已过期）—— "
        '它必须与 `timeout "$BUILD_TIMEOUT_SECS" docker build` 同源'
    )
    return int(m.group(1))


def lock_wait_problems(deploy_text: str, ci_text: str, job_minutes: dict) -> list[str]:
    """① 等待上限必须**覆盖一次真实部署**且**等得起**（纯函数，便于喂坏样本）。空清单 = 绿。"""
    out: list[str] = []
    wait = lock_wait_seconds(deploy_text)
    if wait < LOCK_WAIT_MIN_SECONDS:
        out.append(
            f"锁等待上限 {wait}s < 下限 {LOCK_WAIT_MIN_SECONDS}s —— 一次并发部署真机实测 ~28min（1680s）"
            "⇒ 后到者必然白等失败（2026-10-01 两次如实复现的 deploy-frontend failure）"
        )
    if 'flock -w "$LOCK_WAIT_SECONDS" 9' not in deploy_text:
        out.append(
            '`flock -w "$LOCK_WAIT_SECONDS" 9` 不在脚本里 —— 常量与实际等待必须**同源**，'
            "否则读到的常量可以是装饰（等待仍被写死成别的值）"
        )
    m = re.search(
        r"^C_BUILD_DEPLOY_TIMEOUT_SECONDS=\$\{SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-(\d+)\}$", ci_text, re.M
    )
    if not m:
        out.append("找不到 C′ 的「发起+轮询」预算常量 `C_BUILD_DEPLOY_TIMEOUT_SECONDS`（判据已过期）")
    else:
        budget = int(m.group(1))
        bound = cold_build_bound(deploy_text)
        if wait + bound >= budget:
            out.append(
                f"锁等待 {wait}s + 冷构建**上界** {bound}s = {wait + bound}s ≥ C′ 轮询预算 {budget}s ⇒ "
                "**等不起**：等待 + 构建就可能把这次调用推过预算（硬超时路径不做自动回滚）⇒ "
                "三处预算必须一起抬"
            )
    for wf, mins in sorted(job_minutes.items()):
        if wait >= mins * 60:
            out.append(
                f"{wf}: 锁等待 {wait}s ≥ job `timeout-minutes: {mins}`（= {mins * 60}s）⇒ "
                "等待会先把 run 交给 GitHub 打死（结论 `cancelled`，**不是** failure ⇒ 断路器不跳闸）"
            )
    return out


def misdiagnosis_problems(block: str) -> list[str]:
    """② 超时文案不得把真因说成「卡死 / 陈旧锁 / 删锁文件」（纯函数，便于喂坏样本）。"""
    out = [f"超时文案出现与事实相反的处置话术：{tok!r}" for tok in MISDIAGNOSIS_TOKENS if tok in block]
    if "排队" not in block:
        out.append("超时文案没有如实归因到真因「并发部署排队」")
    if "fuser" not in block:
        out.append("超时文案没有保留 `fuser -v` 这条**次要**核对手段")
    return out


def test_lock_wait_covers_a_real_concurrent_deploy():
    """① 锁等待上限必须覆盖一次真实并发部署（issue #5896），且三层预算**等得起**。"""
    problems = lock_wait_problems(
        read_deploy_sh(), read_script(), {wf: job_timeout_minutes(wf) for wf in DEPLOY_WORKFLOWS}
    )
    assert problems == [], "锁等待上限判红：\n- " + "\n- ".join(problems)


def test_lock_timeout_message_does_not_misdiagnose():
    """② 超时文案必须如实归因（并发部署排队），不得教人去找「卡死进程」或删锁文件。"""
    problems = misdiagnosis_problems(lock_block(read_deploy_sh()))
    assert problems == [], "超时文案判红：\n- " + "\n- ".join(problems)


def test_lock_criteria_have_discriminating_power():
    """③ 判别力自证：①② 各喂内存坏样本 ⇒ **各自判红**；好样本（真文本）不红。

    不会红的断言 = 空断言。这里证明两条判据真的抓得住「改回去」的形态。
    """
    deploy_real, ci_real = read_deploy_sh(), read_script()
    jobs = {wf: job_timeout_minutes(wf) for wf in DEPLOY_WORKFLOWS}
    block_real = lock_block(deploy_real)

    # 好样本先绿（前提；否则下面的"判红"无从区分）
    assert lock_wait_problems(deploy_real, ci_real, jobs) == [], "真文本被判红 ⇒ 判据①的前提不成立"
    assert misdiagnosis_problems(block_real) == [], "真文本被判红 ⇒ 判据②的前提不成立"

    # ① 坏样本 a：等待上限改回改前的 600s
    back_to_600 = deploy_real.replace(
        "LOCK_WAIT_SECONDS=${SWAS_LOCK_WAIT_SECONDS:-1800}", "LOCK_WAIT_SECONDS=${SWAS_LOCK_WAIT_SECONDS:-600}"
    )
    assert back_to_600 != deploy_real, "注入未生效（判据自证）"
    assert lock_wait_problems(back_to_600, ci_real, jobs), "等待改回 600s 没判红（空断言）"

    # ① 坏样本 b：C′ 预算改回 3900s（上一版：按实测 1782 推导）⇒ 1800 + 上界 2400 > 3900 必须判红
    back_to_3900 = ci_real.replace(
        "C_BUILD_DEPLOY_TIMEOUT_SECONDS=${SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-4800}",
        "C_BUILD_DEPLOY_TIMEOUT_SECONDS=${SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-3900}",
    )
    assert back_to_3900 != ci_real, "注入未生效（判据自证）"
    assert lock_wait_problems(deploy_real, back_to_3900, jobs), (
        "预算改回 3900s（按**实测样本**推导的那一版）没判红 ⇒ 按**上界**判「等得起」这一半没有判别力"
    )

    # ① 坏样本 b2：C′ 预算改回不含锁等待的 3000s
    back_to_3000 = ci_real.replace(
        "C_BUILD_DEPLOY_TIMEOUT_SECONDS=${SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-4800}",
        "C_BUILD_DEPLOY_TIMEOUT_SECONDS=${SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-3000}",
    )
    assert back_to_3000 != ci_real, "注入未生效（判据自证）"
    assert lock_wait_problems(deploy_real, back_to_3000, jobs), (
        "预算改回 3000s 没判红 ⇒「等得起」这一半没有判别力"
    )

    # ① 坏样本 b3：构建**上界**被抬到 3000s（1800 + 3000 > 4500）⇒ 判据必须**现读**上界；
    #    若判据把数字抄死（或用实测样本），这条注入就抓不住（= 空断言）
    bigger_bound = deploy_real.replace(
        "BUILD_TIMEOUT_SECS=${BUILD_TIMEOUT_SECS:-2400}", "BUILD_TIMEOUT_SECS=${BUILD_TIMEOUT_SECS:-3000}"
    )
    assert bigger_bound != deploy_real, "注入未生效（判据自证）"
    assert lock_wait_problems(bigger_bound, ci_real, jobs), (
        "构建上界抬到 3000s 后 1800+3000 ≥ 4800 ⇒ 必须判红（判据要现读上界，不许抄死数字）"
    )

    # ① 坏样本 c：常量成了装饰（实际等待被写死成别的值）—— 判据不许被"读常量"骗过
    hardcoded_wait = deploy_real.replace('flock -w "$LOCK_WAIT_SECONDS" 9', "flock -w 600 9")
    assert hardcoded_wait != deploy_real, "注入未生效（判据自证）"
    assert lock_wait_problems(hardcoded_wait, ci_real, jobs), (
        "实际等待被写死成 600s 而常量仍是 1800 ⇒ 判据被骗过（空断言）"
    )

    # ② 坏样本：把整段如实文案换回改前的误诊文案（「卡死进程」+「删锁文件重试」）
    stripped = "".join(
        line for line in block_real.splitlines(keepends=True) if not line.lstrip().startswith("echo ")
    )
    assert stripped != block_real, "注入未生效（判据自证）：真文案里没有 echo 行？"
    misdiagnosed = stripped.replace("    exit 1", OLD_MISDIAGNOSING_MESSAGE + "\n    exit 1")
    assert misdiagnosed != stripped and "exit 1" in stripped, "注入未生效（判据自证）"
    assert misdiagnosis_problems(misdiagnosed), "文案改回「卡死 / 删锁文件」没判红（空断言）"


# ══════════════════════════════════════════════════════════════════════════
# 预算对齐 + 不可重试构建失败（issue #10363）
# ══════════════════════════════════════════════════════════════════════════

def _runcommand_budget_problems(lock: int, build: int, runcmd: int, ci_budget: int) -> list[str]:
    out = []
    if runcmd <= lock + build:
        out.append(f"RunCommand 上界 {runcmd}s ≤ 内部最坏（锁 {lock} + 构建 {build} = {lock + build}s）")
    if runcmd >= ci_budget:
        out.append(f"RunCommand 上界 {runcmd}s ≥ CI 单次预算 {ci_budget}s ⇒ CI 拿不到远端超时结果")
    return out


def test_runcommand_timeout_covers_internal_worst_and_stays_below_ci_budget():
    deploy = read_deploy_sh()
    ci = read_script()
    lock = int(re.search(r"^LOCK_WAIT_SECONDS=\$\{SWAS_LOCK_WAIT_SECONDS:-(\d+)\}$", deploy, re.M).group(1))
    build = int(re.search(r"^BUILD_TIMEOUT_SECS=\$\{BUILD_TIMEOUT_SECS:-(\d+)\}$", deploy, re.M).group(1))
    c_build = int(re.search(
        r"^C_BUILD_DEPLOY_TIMEOUT_SECONDS=\$\{SWAS_C_BUILD_DEPLOY_TIMEOUT_SECONDS:-(\d+)\}$", ci, re.M
    ).group(1))
    runcmd = int(re.search(
        r"^RUNCOMMAND_TIMEOUT_SECONDS=\$\{SWAS_RUNCOMMAND_TIMEOUT_SECONDS:-(\d+)\}$", ci, re.M
    ).group(1))
    problems = _runcommand_budget_problems(lock, build, runcmd, c_build)
    assert problems == [], "\n".join(problems)
    assert "--timeout 3600" not in ci, "RunCommand 仍写死 3600s（小于内部最坏锁等待+构建上界）"
    assert re.search(r'--timeout "\$\{RUNCOMMAND_TIMEOUT_SECONDS:-4500\}"', ci), (
        "RunCommand 的 --timeout 必须使用 RUNCOMMAND_TIMEOUT_SECONDS 常量"
    )
    # 红证：回到旧值 3600 ⇒ 必红
    assert _runcommand_budget_problems(lock, build, 3600, c_build), "旧值 3600s 没有判红"


def _failed_build_abort(reason: str) -> str:
    body = (
        "== 1.4 C′ 服务器侧构建（ai-agent，在 flock 之内；tag=sha-new）==\n"
        f"ABORT_REASON={reason}\n"
        "RETRYABLE=0\n"
        "::error::服务器侧构建超时（rc=124）或缺少 buildx\n"
        "PREV_GOOD_TAG=sha-old\n"
    )
    return _swas_json("Failed", body)


@pytest.mark.parametrize("reason", ["BUILD_TIMEOUT", "BUILDX_MISSING"])
def test_marked_build_failure_is_not_retried_or_rolled_back(tmp_path, reason):
    """issue #10363：构建超时 / 缺 buildx 标记 RETRYABLE=0 ⇒ 只试 1 次，不重试也不回滚。"""
    rc, out, summary, log = _run(tmp_path, [_failed_build_abort(reason)], timeout_seconds="30")
    contents = _run_command_contents(log)
    assert len(contents) == 1, (
        f"标记 RETRYABLE=0 后仍发出 {len(contents)} 次 run-command（应只 1 次，不重试/不回滚）：\n{log}"
    )
    assert rc != 0, "构建失败必须退出非零"
    blob = out + summary
    assert "不自动重试" in blob and "未切换任何服务" in blob, f"没有明确说明不重试/环境未受影响：\n{blob[-1200:]}"
    assert f"ABORT_REASON={reason}" in blob, f"收口没有带上原因码 {reason}：\n{blob[-800:]}"
