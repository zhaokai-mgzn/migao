# case_ids: MC-406
"""非部署机不允许发布生产（2026-12-22 用户裁定，issue #10433）。

## 锁什么

| # | 判据 | 执行点 |
|---|---|---|
| ① | **本地发布入口**：cut-release / bmini-experience prod 上传 / prod-release / bmini-release 都有部署机闸门 | `test_all_local_prod_publish_entrypoints_have_machine_gate` |
| ② | **GitHub prod 发布腿**：deploy-prod / terminal-publish / bmini-h5-publish 的 prod 动作前都有机器闸门步骤（GitHub runner 不是部署机） | `test_all_prod_workflows_have_gate_before_publish` |
| ③ | **cut-release 行为**：非部署机 ⇒ 退 1、具名、release ref 逐字不变；部署机 ⇒ 快进成功；读数不可得 ⇒ 退 3；`--check` 任意机器可用 | `test_cut_release_refuses_off_the_deploy_box` / `test_cut_release_check_is_readonly_anywhere` / `test_cut_release_undecidable_exits_3` |
| ④ | **bmini-experience 行为**：非部署机 `upload --env prod` ⇒ 退 1 且在断言/上传之前；`--env test` 与 `build` 不是生产发布、不受闸门影响 | `test_bmini_upload_prod_refuses_off_the_deploy_box` / `test_bmini_test_env_and_build_are_not_gated` |

## 边界

- 机器身份 = `ssh -G migao-deploy` 的 HostName（**禁写死 IP**）；测试用 `MIGAO_*_HOST_ID` / `MIGAO_*_SSH_CONFIG` 注入读数。
- GitHub runner 永远不是部署机 ⇒ prod workflow 档位关闭；terminal / bmini H5 的部署机本地入口是后续单（issue #10433 已登记缺口）。
"""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = REPO_ROOT / "scripts"
LIB = SCRIPTS / "lib" / "deploy-machine-gate.sh"
WORKFLOWS = REPO_ROOT / ".github" / "workflows"
GATE_NAME = "机器闸门（非部署机不允许发布生产）"
DEPLOY_HOST = "prod-deploy-box"
DEPLOY_ALIAS = "migao-deploy"
OTHER_HOST = "some-dev-laptop"

GIT_ENV = {
    "GIT_AUTHOR_NAME": "ci",
    "GIT_AUTHOR_EMAIL": "ci@example.com",
    "GIT_COMMITTER_NAME": "ci",
    "GIT_COMMITTER_EMAIL": "ci@example.com",
}


def _git(cwd: Path, *args: str) -> str:
    env = os.environ.copy()
    env.update(GIT_ENV)
    proc = subprocess.run(
        ["git", *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=120
    )
    assert proc.returncode == 0, f"git {' '.join(args)} 失败：{proc.stderr}"
    return proc.stdout.strip()


def _commit(root: Path, message: str) -> str:
    marker = root / "commit-log.txt"
    marker.write_text(
        (marker.read_text(encoding="utf-8") if marker.exists() else "") + message + "\n",
        encoding="utf-8",
    )
    _git(root, "add", "-A")
    _git(root, "commit", "-q", "-m", message)
    return _git(root, "rev-parse", "HEAD")


def _ssh_config(path: Path) -> Path:
    path.write_text(
        f"Host {DEPLOY_ALIAS}\n  HostName {DEPLOY_HOST}.local\n  User deployer\n",
        encoding="utf-8",
    )
    return path


# ── ① 类级元守卫：所有生产发布入口都必须有部署机闸门 ───────────────────────────
def test_all_local_prod_publish_entrypoints_have_machine_gate():
    entries = {
        "scripts/cut-release.sh": "deploy_machine_require",
        "scripts/bmini-experience.sh": "deploy_machine_require",
        "scripts/prod-release.sh": "gate_machine",
        "scripts/bmini-release.sh": "gate_machine",
    }
    missing = [
        rel
        for rel, marker in entries.items()
        if marker not in (REPO_ROOT / rel).read_text(encoding="utf-8")
    ]
    assert not missing, f"生产发布入口缺部署机闸门（未登记即红）：{missing}"


def _steps(workflow: str, job: str) -> list[dict]:
    data = yaml.safe_load((WORKFLOWS / workflow).read_text(encoding="utf-8"))
    return data["jobs"][job]["steps"]


def _gate_step(steps: list[dict], label: str) -> tuple[int, dict]:
    for i, step in enumerate(steps):
        if (step.get("name") or "") == GATE_NAME:
            return i, step
    raise AssertionError(f"{label} 里没有机器闸门步骤（{GATE_NAME}）")


def test_all_prod_workflows_have_gate_before_publish():
    cases = [
        ("deploy-prod.yml", "deploy-prod", "swas-deploy-ci.sh", "dry_run"),
        ("terminal-publish.yml", "publish", "terminal-publish-ci.sh prepare", "prod"),
        ("bmini-h5-publish.yml", "publish", "Install dependencies", "prod"),
    ]
    for workflow, job, publish_anchor, expect in cases:
        steps = _steps(workflow, job)
        gate_idx, gate = _gate_step(steps, workflow)
        run = gate.get("run") or ""
        assert "exit 1" in run, f"{workflow} 的机器闸门没有 exit 1"
        assert "非部署机" in run, f"{workflow} 的机器闸门没写明拒绝原因"
        condition = str(gate.get("if") or "")
        assert expect in condition, f"{workflow} 的闸门没按目标限定（缺 {expect}）：{condition!r}"
        publish_idx = next(
            i
            for i, s in enumerate(steps)
            if publish_anchor in f"{s.get('run') or ''}\n{s.get('name') or ''}"
        )
        assert gate_idx < publish_idx, f"{workflow} 的机器闸门排在发布动作之后"
        assert not gate.get("continue-on-error"), f"{workflow} 的机器闸门不许 continue-on-error"


# ── ③ cut-release 行为 ─────────────────────────────────────────────────────────
class CutSandbox:
    def __init__(self, tmp_path: Path):
        self.root = tmp_path / "repo"
        self.origin = tmp_path / "origin.git"
        (self.root / "scripts" / "lib").mkdir(parents=True)
        shutil.copy2(SCRIPTS / "cut-release.sh", self.root / "scripts" / "cut-release.sh")
        shutil.copy2(LIB, self.root / "scripts" / "lib" / "deploy-machine-gate.sh")
        self.ssh_config = _ssh_config(tmp_path / "ssh_config")
        self.tmp = tmp_path
        subprocess.run(["git", "init", "-q", "--bare", str(self.origin)], check=True,
                       capture_output=True, env={**os.environ, **GIT_ENV})
        subprocess.run(["git", "init", "-q", "-b", "main", str(self.root)], check=True,
                       capture_output=True, env={**os.environ, **GIT_ENV})
        _commit(self.root, "base")
        _git(self.root, "remote", "add", "origin", str(self.origin))
        _git(self.root, "push", "-q", "origin", "main:main")
        _git(self.root, "checkout", "-q", "-b", "release")
        _git(self.root, "push", "-q", "origin", "release:release")
        _git(self.root, "checkout", "-q", "main")
        self.main_sha = _commit(self.root, "main moves on")
        _git(self.root, "push", "-q", "origin", "main:main")

    def env(self, *, host_id: str | None = OTHER_HOST, ssh_config: Path | None = None) -> dict[str, str]:
        env = os.environ.copy()
        env["MIGAO_CUT_RELEASE_SSH_CONFIG"] = str(
            self.ssh_config if ssh_config is None else ssh_config
        )
        if host_id is None:
            env.pop("MIGAO_CUT_RELEASE_HOST_ID", None)
        else:
            env["MIGAO_CUT_RELEASE_HOST_ID"] = host_id
        return env

    def run(self, *args: str, env: dict[str, str] | None = None):
        return subprocess.run(
            ["bash", str(self.root / "scripts" / "cut-release.sh"), *args],
            cwd=self.root,
            env=env if env is not None else self.env(),
            capture_output=True,
            text=True,
            timeout=120,
        )

    def release_sha(self) -> str:
        return _git(self.origin, "rev-parse", "release")


def test_cut_release_refuses_off_the_deploy_box(tmp_path: Path):
    box = CutSandbox(tmp_path)
    before = box.release_sha()
    proc = box.run()
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "非部署机" in proc.stderr and "拒绝快进发布线" in proc.stderr
    assert OTHER_HOST in proc.stderr and f"{DEPLOY_HOST}.local" in proc.stderr
    assert box.release_sha() == before, "非部署机仍改动了远端 release ref"


def test_cut_release_passes_on_the_deploy_box(tmp_path: Path):
    box = CutSandbox(tmp_path)
    proc = box.run(env=box.env(host_id=DEPLOY_HOST))
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert box.release_sha() == box.main_sha


def test_cut_release_check_is_readonly_anywhere(tmp_path: Path):
    box = CutSandbox(tmp_path)
    before = box.release_sha()
    proc = box.run("--check")
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert box.release_sha() == before


def test_cut_release_undecidable_exits_3(tmp_path: Path):
    box = CutSandbox(tmp_path)
    proc = box.run(env=box.env(ssh_config=tmp_path / "no-such-ssh-config"))
    assert proc.returncode == 3, proc.stdout + proc.stderr
    assert "不可判定" in proc.stderr


# ── ④ bmini-experience 行为 ────────────────────────────────────────────────────
class BminiSandbox:
    def __init__(self, tmp_path: Path):
        self.root = tmp_path / "repo"
        (self.root / "scripts" / "lib").mkdir(parents=True)
        shutil.copy2(SCRIPTS / "bmini-experience.sh", self.root / "scripts" / "bmini-experience.sh")
        shutil.copy2(LIB, self.root / "scripts" / "lib" / "deploy-machine-gate.sh")
        self.ssh_config = _ssh_config(tmp_path / "ssh_config")

    def env(self, *, host_id: str = OTHER_HOST, ssh_config: Path | None = None) -> dict[str, str]:
        env = os.environ.copy()
        env["MIGAO_BMINI_HOST_ID"] = host_id
        env["MIGAO_BMINI_SSH_CONFIG"] = str(
            self.ssh_config if ssh_config is None else ssh_config
        )
        return env

    def run(self, *args: str, env: dict[str, str] | None = None):
        return subprocess.run(
            ["bash", str(self.root / "scripts" / "bmini-experience.sh"), *args],
            cwd=self.root,
            env=env if env is not None else self.env(),
            capture_output=True,
            text=True,
            timeout=120,
        )


def test_bmini_upload_prod_refuses_off_the_deploy_box(tmp_path: Path):
    box = BminiSandbox(tmp_path)
    proc = box.run("upload", "--version", "1.2.3", "--env", "prod")
    assert proc.returncode == 1, proc.stdout + proc.stderr
    assert "非部署机" in proc.stderr and "拒绝上传生产包" in proc.stderr
    assert OTHER_HOST in proc.stderr and f"{DEPLOY_HOST}.local" in proc.stderr


def test_bmini_upload_prod_undecidable_exits_3(tmp_path: Path):
    box = BminiSandbox(tmp_path)
    proc = box.run(
        "upload", "--version", "1.2.3", "--env", "prod",
        env=box.env(ssh_config=tmp_path / "no-such-ssh-config"),
    )
    assert proc.returncode == 3, proc.stdout + proc.stderr
    assert "不可判定" in proc.stderr


def test_bmini_test_env_and_build_are_not_gated(tmp_path: Path):
    box = BminiSandbox(tmp_path)
    for args in (
        ("build", "--env", "prod"),
        ("upload", "--version", "1.2.3", "--env", "test"),
    ):
        proc = box.run(*args)
        assert proc.returncode != 0
        assert "非部署机" not in proc.stderr, f"{args} 不该被生产机器闸门拦住：{proc.stderr}"
