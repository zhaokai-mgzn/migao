# case_ids: MC-395
"""nginx 配置语法：**PR 阶段真跑 `nginx -t`**（issue #9363）。

## 病（2026-11-29 00:00 实测，两次翻车）

`deploy/swas/nginx.conf` 是**唯一真值源**（生产只替换域名一维后挂进容器）。它的语法错误：

| 写法 | 后果 |
|---|---|
| `location ~ ^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$ {`（**正则未加引号**） | nginx 把正则里的 `{` 当**块起始** ⇒ 正则在 `{8,64}` 处截断 ⇒ `pcre2_compile() failed: missing closing parenthesis` ⇒ `nginx -t` 不通过 |
| 同上但**加引号** | nginx 侧没问题，可仓库既有的**朴素花括号计数器**判据把它判红（那是另一回事） |

关键事实：**PR 的 19 条 required checks 都不跑 `nginx -t`** ⇒ 语法错一路绿灯合进 main，
**只在 `Deploy to SWAS` 炸**（失败 → 自动回滚 → 那一轮所有合并都白等）。

## 判据设计

**真跑**，不模拟：

- 用 `nginx:alpine` 容器，把仓库这份 conf **挂成 `/etc/nginx/conf.d/default.conf`**（与生产同形 ——
  线上报错路径就是 `/etc/nginx/conf.d/default.conf:350`，它被镜像自带 nginx.conf 的 `http{}` include）；
- `nginx -t` 的两个**必填依赖**就地补齐：`ssl_certificate`（临时自签证书）与 upstream 服务名
  （`--add-host <upstream 名>:127.0.0.1` —— nginx 在**解析配置时**就对 upstream 名做 DNS 解析）；
- **红证**：把「未加引号的 `{8,64}` 正则」注入进去 ⇒ 必须 `nginx -t` 失败，且报错含 `pcre2_compile`；
  这条红证锁的正是 2026-11-29 那次真实事故的形态（不是编出来的样本）。

## 为什么用 docker 而不是 `nginx` 二进制

判的是「**容器里那份 nginx**」的解析器（alpine 的 pcre2/openssl 版本与线上一致）。本机/CI 都没有
系统 nginx，而 docker 在 GitHub runner 上是现成的 ⇒ 零安装。

## skip 语义（**CI 不许静默跳过**）

- 本机没 docker ⇒ `pytest.skip`（开发便利，不制造假红）；
- `GITHUB_ACTIONS=true` 或 `MIGAO_REQUIRE_DOCKER=1` 时 docker 不可用 ⇒ **判红**（不是 skip）：
  否则这条判据会在 CI 里悄悄变成空断言 —— 那比没有判据更坏。
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
NGINX_CONF = REPO / "deploy" / "swas" / "nginx.conf"
IMAGE = os.environ.get("MIGAO_NGINX_TEST_IMAGE", "nginx:alpine")
CERT_DIR_IN_CONTAINER = "/etc/letsencrypt/live/migao"

# `upstream` 段的**成员主机名**必须能解析 —— nginx 在解析配置时就解析它们，缺了会
# `host not found in upstream "admin-api:8080"`（2026-11-30 CI 实测）。成员名**从配置里现取**，
# 不写死：写死一份就等于把「成员改名」变成假红（这条判据的本职是判语法，不是判名字）。
MEMBER_RE = re.compile(r"\bserver\s+([A-Za-z0-9_.-]+):\d+")

# 2026-11-29 真实事故形态：正则未加引号，nginx 把 `{` 当块起始
UNQUOTED_REGEX_BLOCK = """    location ~ ^/WW_verify_([A-Za-z0-9]{8,64})\\.txt$ {
        default_type text/plain;
        return 200 $1;
    }

"""


def _docker_or_reason() -> tuple[str, str]:
    exe = shutil.which("docker")
    if not exe:
        return "", "找不到 docker"
    probe = subprocess.run([exe, "info"], capture_output=True, text=True)
    if probe.returncode != 0:
        return "", f"docker 不可用（{probe.stderr.strip().splitlines()[-1] if probe.stderr.strip() else 'info 失败'}）"
    return exe, ""


def _require_docker() -> str:
    exe, reason = _docker_or_reason()
    if exe:
        return exe
    must = os.environ.get("MIGAO_REQUIRE_DOCKER") == "1" or os.environ.get("GITHUB_ACTIONS") == "true"
    if must:
        pytest.fail(
            f"{reason} —— 本判据是**真跑 nginx -t**，不能静默跳过："
            "CI 里跳过 = 空断言（2026-11-29 那次部署阻断正是被空断言放过去的）")
    pytest.skip(f"{reason}（本机开发：允许跳过；CI 会判红而非跳过）")


def _workspace(tmp_path: Path, conf_text: str) -> Path:
    """铺出 `nginx -t` 需要的三种落位：conf.d、自签证书。"""
    (tmp_path / "conf.d").mkdir()
    (tmp_path / "certs").mkdir()
    (tmp_path / "conf.d" / "default.conf").write_text(conf_text, encoding="utf-8")
    subprocess.run(
        ["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
         "-subj", "/CN=nginx-t-dry-run",
         "-keyout", str(tmp_path / "certs" / "privkey.pem"),
         "-out", str(tmp_path / "certs" / "fullchain.pem")],
        check=True, capture_output=True, text=True)
    return tmp_path


def _nginx_t(docker: str, ws: Path, hosts: list[str]) -> subprocess.CompletedProcess:
    cmd = [docker, "run", "--rm",
           "-v", f"{ws / 'conf.d'}:/etc/nginx/conf.d:ro",
           "-v", f"{ws / 'certs'}:{CERT_DIR_IN_CONTAINER}:ro"]
    assert hosts, "conf 里没解析出任何 upstream 成员主机名 —— 判据面本身坏了"
    for name in hosts:
        cmd += ["--add-host", f"{name}:127.0.0.1"]
    cmd += [IMAGE, "nginx", "-t"]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=300)


def _upstream_hosts(conf: str) -> list[str]:
    """从配置里现取 upstream 成员主机名（去重、保序）。"""
    hosts: list[str] = []
    for m in MEMBER_RE.finditer(conf):
        host = m.group(1)
        if host not in hosts:
            hosts.append(host)
    return hosts


def _conf() -> str:
    assert NGINX_CONF.is_file(), f"找不到 {NGINX_CONF}"
    return NGINX_CONF.read_text(encoding="utf-8")


def test_repo_nginx_conf_passes_nginx_t(tmp_path):
    """判据 1：**仓库当前这份** conf 必须能过 `nginx -t`（PR 阶段真跑）。"""
    docker = _require_docker()
    conf = _conf()
    ws = _workspace(tmp_path, conf)
    r = _nginx_t(docker, ws, _upstream_hosts(conf))
    blob = f"{r.stdout}\n{r.stderr}"
    assert r.returncode == 0 and "syntax is ok" in blob, (
        "仓库的 deploy/swas/nginx.conf **过不了 nginx -t** —— 这份配置是生产唯一真值源，"
        "语法错只会在 Deploy to SWAS 显形并触发整轮回滚（2026-11-29 实测）。" + f"\n--- nginx 输出 ---\n{blob[-1500:]}")


def test_red_proof_unquoted_brace_regex_fails_nginx_t(tmp_path):
    """判据 2·红证：注入 2026-11-29 的真实事故形态（未加引号的正则）⇒ 必须红。"""
    docker = _require_docker()
    conf = _conf()
    anchor = "    location /terminal/ {"
    assert anchor in conf, "锚点 `location /terminal/` 不在了 —— 红证注入位置需要跟着改"
    broken = conf.replace(anchor, UNQUOTED_REGEX_BLOCK + anchor, 1)
    assert broken != conf, "红证前提不成立：没能把坏形态注入进去"
    ws = _workspace(tmp_path, broken)
    r = _nginx_t(docker, ws, _upstream_hosts(conf))
    blob = f"{r.stdout}\n{r.stderr}"
    assert r.returncode != 0, (
        "注入了「正则未加引号」的坏配置，nginx -t 竟然通过了 ⇒ 判据 2 是空断言"
        f"\n--- nginx 输出 ---\n{blob[-1500:]}")
    assert "pcre2_compile" in blob or "unexpected" in blob or "directive" in blob, (
        "nginx -t 失败了，但不是因为正则/指令解析 —— 红证锁错了病因" + f"\n--- nginx 输出 ---\n{blob[-1500:]}")
