# case_ids: MC-012
# （沿用 tests/unit_ci_workflows/** 的既有惯例：CI 结构类 L0 不变式统一挂 MC-012，
#   见 .github/cases/misc.yml 的 MC-012「CI workflow 行为由 tests/unit_ci_workflows/ 单测验证」。）
"""部署前 RDS 可达性预检（issue #9390）。

## 事故（2026-11-30 实测，非推断）

| 事实 | 读数 |
|---|---|
| 线上版本 | `{"app":"admin-api","sha":"899ce36…","builtAt":"2026-11-30T03:03:59Z"}`（12:32 的 `4c487ec` 没上去） |
| 部署腿 | admin-api / admin-web 两条 leg 在 `4c487ec` 上连续 failure |
| 绿容器健康检查 | `admin-api-green -> 000000 … 503` ×10 ⇒ `新镜像健康检查未通过` |
| 回滚 | 回滚到 `sha-899ce36` **同样 503** ⇒ 不是代码回归 |
| DB 通路 | RDS 只剩 `IPType=Private`（`172.16.0.176`）；SWAS 私网 `172.17.21.209` **不在** RDS VPC（`172.16.0.0/16`） |
| 真因 | `.env.admin-api` 的 `RDS_HOST` 指向**已释放**的公网连接串 ⇒ 登录 30s 超时 500 |

## 本文件锁什么

1. **位置**：预检块必须在「== 1. 同步 repo …」（= 1.4 构建之前）⇒ 否则省不下那 10 分钟；
2. **行为**（抽块真跑，不是静态 grep）：
   - RDS 可达 ⇒ `exit 0` 且打出 `RDS 可达`；
   - RDS 不可达 ⇒ `exit 1` 且打出**可行动**的具名原因（不是 `::warning::`）；
   - 缺 `RDS_HOST` ⇒ **跳过探测**（走 application.yml 的 localhost 默认值；不判绿、也不拦部署）；
   - `BUILD_SERVICE=ai-agent` ⇒ 本块不探测（ai-agent 的库连接是**另一份** `.env.ai-agent`，
     由 `ai-agent-db-preflight` 块接管 —— 见 `test_swas_deploy_ai_agent_db_preflight.py`，issue #9465）。
"""
import socket
import subprocess
import textwrap
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_SH = REPO_ROOT / "deploy" / "swas" / "deploy.sh"

START = "# >>> rds-preflight"
END = "# <<< rds-preflight"


def _read_script() -> str:
    return DEPLOY_SH.read_text(encoding="utf-8")


def _preflight_block() -> str:
    text = _read_script()
    start = text.index(START)
    end = text.index(END) + len(END)
    return text[start:end]


def _run_block(tmp_path: Path, env_file: str, extra_env: dict | None = None) -> subprocess.CompletedProcess:
    """把预检块原样抽出来，在临时目录（= 服务器上的 /opt/migao-deploy）里真跑。"""
    (tmp_path / ".env.admin-api").write_text(env_file, encoding="utf-8")
    script = "set -uo pipefail\n" + _preflight_block() + '\necho "__DONE__"\n'
    env = {
        "PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
        "HOME": str(tmp_path),
    }
    env.update(extra_env or {})
    return subprocess.run(
        ["bash", "-c", script],
        cwd=str(tmp_path),
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _closed_port() -> int:
    """绑定后立刻关闭 ⇒ 该端口上无人监听（连接被拒，绝不会挂住）。"""
    return _free_port()


def test_block_runs_before_build(tmp_path):
    """位置判据：预检块必须早于 1.4 的构建分支（否则省不下那 10 分钟）。

    锚点用**ASCII 代码行**（`if [ -n "$BUILD_SERVICE" ] && [ -z "$LOCAL_IMAGE_REF" ]`），
    不用中文 echo —— `test_cjk_position_anchor_guard.py` 会把「中文文案当结构位置」判红（issue #6802 同族）。
    """
    text = _read_script()
    build_anchor = 'if [ -n "$BUILD_SERVICE" ] && [ -z "$LOCAL_IMAGE_REF" ]; then'
    assert text.count(build_anchor) == 1, "构建分支锚点不唯一（判据会失去判别力）"
    assert text.index(START) < text.index(build_anchor)
    assert text.index(END) < text.index(build_anchor)


def test_reachable_database_passes(tmp_path):
    port = _free_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.bind(("127.0.0.1", port))
        srv.listen(1)
        r = _run_block(tmp_path, f"RDS_HOST=127.0.0.1\nRDS_PORT={port}\n")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RDS 可达：127.0.0.1" in r.stdout
    assert "__DONE__" in r.stdout


def test_unreachable_database_fails_closed_with_actionable_reason(tmp_path):
    port = _closed_port()
    r = _run_block(tmp_path, f"RDS_HOST=127.0.0.1\nRDS_PORT={port}\n")
    assert r.returncode == 1, r.stdout + r.stderr
    assert "RDS 不可达" in r.stdout
    # 具名出口（issue #9390）：三条按概率排序的排查动作都要在日志里
    assert "DescribeDBInstanceNetInfo" in r.stdout
    assert "DescribeDBInstanceIPArrayList" in r.stdout
    assert "旧容器照常服务" in r.stdout
    assert "__DONE__" not in r.stdout  # 真的 exit 了，不是继续往下跑


def test_missing_rds_host_skips_probe_without_blocking(tmp_path):
    """没配 RDS_HOST = 走 application.yml 的 localhost 默认值 ⇒ 不判绿、也不拦部署。

    反例（本次实测）：把它写成 `exit 1` 会让 66 条既有部署判据（夹具里的 .env.admin-api 只写
    `SMS_BYPASS_CODE=` 这类最小键）在 Post-Merge Verify 里全红 —— 那与本缺陷无关。
    """
    r = _run_block(tmp_path, "RDS_PORT=5432\n")
    assert r.returncode == 0, r.stdout + r.stderr
    assert "未配置 RDS_HOST" in r.stdout
    assert "RDS 可达" not in r.stdout and "RDS 不可达" not in r.stdout
    assert "__DONE__" in r.stdout


def test_ai_agent_only_deploy_skips_probe(tmp_path):
    """本块对 ai-agent 腿不探测 —— 它的库可达性由 `ai-agent-db-preflight` 块判（issue #9465）。

    ⚠️ 曾经的理由是「ai-agent 不连库」，2026-12-01 实测**证伪**：ai-agent 连库，且因主机名解析失败
    静默挂了（`gaierror`）。本测试只锁「本块不越界」，不再声称 ai-agent 不连库。
    """
    port = _closed_port()
    r = _run_block(tmp_path, f"RDS_HOST=127.0.0.1\nRDS_PORT={port}\n", {"BUILD_SERVICE": "ai-agent"})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RDS 可达" not in r.stdout and "RDS 不可达" not in r.stdout
    assert "__DONE__" in r.stdout


def test_no_env_file_skips_probe(tmp_path):
    """没有 .env.admin-api（本地/首次）⇒ 不探测，但仍继续（不能把"没配"当"连不上"）。"""
    script = "set -uo pipefail\n" + _preflight_block() + '\necho "__DONE__"\n'
    r = subprocess.run(
        ["bash", "-c", script],
        cwd=str(tmp_path),
        env={"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RDS" not in r.stdout
    assert "__DONE__" in r.stdout