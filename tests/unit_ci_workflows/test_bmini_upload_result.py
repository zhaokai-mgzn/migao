# case_ids: MC-405
r"""B 端小程序 `upload` 的上传结果判据（issue #10125）。

## 病
微信开发者工具 CLI 在业务失败（如未登录）时会打印 `✖ Upload ... code: 10` 却仍以 0 退出；
`scripts/bmini-experience.sh` 只看退出码 ⇒ 误报「✅ 上传完成」并成功退出，实际没上传。

## 判据
结果以 CLI 的真实输出为准：非零退出、出现 `✖ Upload` 失败标记、或缺少 `✔ upload` 成功标记
⇒ 一律非零退出且不打印上传完成；只有退出 0 + 成功标记才打印成功。

## 边界
零真上传：`uname` / 开发者工具 CLI / 产物断言都是桩；不验证微信后台是否真的收到上传。
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
EXPERIENCE_SCRIPT = REPO_ROOT / "scripts" / "bmini-experience.sh"
DEPLOY_HOST = "bmini-deploy-box"

STUB_UNAME = "#!/bin/bash\necho Darwin\n"

STUB_ASSERT = "#!/bin/bash\nexit 0\n"

#: 按 `STUB_CLI_MODE` 模拟开发者工具 CLI 的输出 + 退出码组合。
STUB_CLI = """#!/bin/bash
set -u
printf '%s\\n' "$*" > "${STUB_CLI_ARGS}"
case "${STUB_CLI_MODE:-ok}" in
  ok) printf '✔ upload\\n'; exit 0 ;;
  relogin) printf "✖ Upload\\ncode: 10, message: 'Error: 需要重新登录'\\n"; exit 0 ;;
  silent) exit 0 ;;
  nonzero) exit 1 ;;
esac
"""


def _make_sandbox(tmp_path: Path):
    root = tmp_path / "repo"
    (root / "scripts").mkdir(parents=True)
    (root / "deploy" / "scripts").mkdir(parents=True)
    (root / "frontend" / "bmini-app" / "dist").mkdir(parents=True)
    shutil.copy2(EXPERIENCE_SCRIPT, root / "scripts" / "bmini-experience.sh")
    (root / "scripts" / "lib").mkdir(parents=True)
    shutil.copy2(
        REPO_ROOT / "scripts" / "lib" / "deploy-machine-gate.sh",
        root / "scripts" / "lib" / "deploy-machine-gate.sh",
    )
    (root / "deploy" / "scripts" / "bmini-assert-dist.sh").write_text(STUB_ASSERT, encoding="utf-8")
    (root / "frontend" / "bmini-app" / "project.config.json").write_text(
        json.dumps({"miniprogramRoot": "./dist", "appid": "touristappid", "compileType": "miniprogram"}),
        encoding="utf-8",
    )
    (root / "frontend" / "bmini-app" / "dist" / "app.js").write_text("// stub\n", encoding="utf-8")

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    uname = bin_dir / "uname"
    uname.write_text(STUB_UNAME, encoding="utf-8")
    uname.chmod(0o755)
    cli = tmp_path / "devtools-cli"
    cli.write_text(STUB_CLI, encoding="utf-8")
    cli.chmod(0o755)
    return root, bin_dir, cli


def _upload(tmp_path: Path, mode: str):
    root, bin_dir, cli = _make_sandbox(tmp_path)
    env = os.environ.copy()
    env.pop("MINIPROGRAM_UPLOAD_KEY", None)
    env["PATH"] = f"{bin_dir}{os.pathsep}{env.get('PATH', '')}"
    env["MIGAO_BMINI_DEVTOOLS_CLI"] = str(cli)
    env["STUB_CLI_MODE"] = mode
    env["STUB_CLI_ARGS"] = str(tmp_path / "cli-args.txt")
    # 2026-12-22「非部署机不允许发布生产」：upload --env prod 需要部署机身份（注入读数）。
    ssh_config = tmp_path / "ssh_config"
    ssh_config.write_text(
        f"Host migao-deploy\n  HostName {DEPLOY_HOST}.local\n  User deployer\n", encoding="utf-8"
    )
    env["MIGAO_BMINI_HOST_ID"] = DEPLOY_HOST
    env["MIGAO_BMINI_SSH_CONFIG"] = str(ssh_config)
    proc = subprocess.run(
        ["bash", str(root / "scripts" / "bmini-experience.sh"), "upload", "--version", "1.0.6", "--env", "prod"],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    args = (tmp_path / "cli-args.txt").read_text(encoding="utf-8") if (tmp_path / "cli-args.txt").exists() else ""
    return proc, args


def test_devtools_error_marker_with_exit_zero_is_failure(tmp_path: Path):
    """issue #10125 的现场形态：`✖ Upload` + `code: 10`，退出码却是 0。"""
    proc, args = _upload(tmp_path, "relogin")
    assert "upload --project" in args, "没走到开发者工具 CLI 通道"
    assert proc.returncode != 0, "CLI 已报 ✖ Upload，脚本必须非零退出"
    assert "上传完成" not in proc.stdout, "失败时不得打印「✅ 上传完成」"
    assert "✖ Upload" in proc.stdout, "CLI 的失败输出必须可见（不能吞掉）"


def test_devtools_success_prints_completion(tmp_path: Path):
    proc, args = _upload(tmp_path, "ok")
    assert "upload --project" in args, "没走到开发者工具 CLI 通道"
    assert proc.returncode == 0, f"成功的 CLI 输出应判成功：{proc.stderr}"
    assert "上传完成" in proc.stdout


def test_devtools_zero_exit_without_success_marker_is_failure(tmp_path: Path):
    proc, _ = _upload(tmp_path, "silent")
    assert proc.returncode != 0, "退出 0 但没有任何成功标记 ⇒ 不可判定不得当成功"
    assert "上传完成" not in proc.stdout


def test_devtools_nonzero_exit_is_failure(tmp_path: Path):
    proc, _ = _upload(tmp_path, "nonzero")
    assert proc.returncode != 0
    assert "上传完成" not in proc.stdout
