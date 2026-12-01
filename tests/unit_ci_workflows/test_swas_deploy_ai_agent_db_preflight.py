# case_ids: MC-012
"""ai-agent 腿的数据库可达性预检（issue #9465）。

## 事故（2026-12-01 实测）

| 事实 | 读数 |
|---|---|
| Java 侧 | KF 全部可用（`.env.admin-api` 的 RDS 正常） |
| ai-agent 容器 | `/health` 200、`/api/version` 200 ⇒ 部署腿判绿 |
| 实际 | `POST /api/chat/sessions` **500**，异常体 `gaierror: [Errno -2] Name or service not known` |
| 后果 | 真实 LLM 评测第一步就死（建会话失败），而「健康」读数一直是绿的 |

根因形态：ai-agent 的库连接来自**另一份** `.env.ai-agent` 的 `DATABASE_URL`，与 `.env.admin-api`
的 `RDS_HOST` 可以各自漂移；而既有 `rds-preflight` 在 `BUILD_SERVICE=ai-agent` 时**整块跳过**。

## 本文件锁什么

抽块真跑（不是静态 grep）：

1. ai-agent + 库不可达 ⇒ `exit 1`，并打出**可行动**原因（点名 host:port 与 `gaierror` 现场形态）；
2. ai-agent + 库可达 ⇒ `exit 0` 且打出 `ai-agent 数据库可达`；
3. 缺 `DATABASE_URL` ⇒ 跳过探测（不判绿、也不拦）；
4. 非 ai-agent 腿 ⇒ 本块不生效（不越界）。
"""
import socket
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY_SH = REPO_ROOT / "deploy" / "swas" / "deploy.sh"

START = "# >>> ai-agent-db-preflight"
END = "# <<< ai-agent-db-preflight"


def _block() -> str:
    text = DEPLOY_SH.read_text(encoding="utf-8")
    return text[text.index(START): text.index(END) + len(END)]


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _closed_port() -> int:
    port = _free_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.2)
        try:
            s.connect(("127.0.0.1", port))
        except OSError:
            return port
    return _closed_port()


def _run(tmp_path: Path, env_file: str | None, extra_env: dict | None = None):
    if env_file is not None:
        (tmp_path / ".env.ai-agent").write_text(env_file, encoding="utf-8")
    script = "set -uo pipefail\n" + _block() + '\necho "__DONE__"\n'
    env = {"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path)}
    env.update(extra_env or {})
    return subprocess.run(["bash", "-c", script], cwd=str(tmp_path), env=env,
                          capture_output=True, text=True)


def test_unreachable_database_aborts_ai_agent_deploy(tmp_path):
    port = _closed_port()
    r = _run(tmp_path, f"DATABASE_URL=postgresql+asyncpg://u:p@127.0.0.1:{port}/db\n",
             {"BUILD_SERVICE": "ai-agent"})
    assert r.returncode == 1, r.stdout + r.stderr
    assert "ai-agent 数据库不可达" in r.stdout
    assert "127.0.0.1" in r.stdout
    assert "gaierror" in r.stdout, "必须点名现场形态（否则下一个人还得从头猜）"
    assert "__DONE__" not in r.stdout, "中止部署后不得继续执行后续步骤"


def test_reachable_database_passes(tmp_path):
    port = _free_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.bind(("127.0.0.1", port))
        srv.listen(1)
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            r = None
            try:
                probe.connect(("127.0.0.1", port))
            except OSError:
                pass
        r = _run(tmp_path, f"DATABASE_URL=postgresql+asyncpg://u:p@127.0.0.1:{port}/db\n",
                 {"BUILD_SERVICE": "ai-agent"})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "ai-agent 数据库可达" in r.stdout


def test_missing_database_url_skips_without_green(tmp_path):
    """没配 ⇒ 不探测：既不当"通过"（不得有 ✅），也不拦部署。"""
    r = _run(tmp_path, "OTHER=1\n", {"BUILD_SERVICE": "ai-agent"})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "跳过预检" in r.stdout
    assert "数据库可达" not in r.stdout
    assert "__DONE__" in r.stdout


def test_other_services_are_not_affected(tmp_path):
    """非 ai-agent 腿 ⇒ 本块不生效（不越界、不输出）。"""
    r = _run(tmp_path, "DATABASE_URL=postgresql+asyncpg://u:p@127.0.0.1:1/db\n", {})
    assert r.returncode == 0, r.stdout + r.stderr
    assert "ai-agent 数据库" not in r.stdout
    assert "__DONE__" in r.stdout
