# case_ids: MC-012
"""`terminal-publish.yml` 的 `environment: production` 注释必须与**现状**一致（issue #10039）。

## 病（实测，非推断）

该 job 上方注释原逐字写着「该环境当前**无审批规则**（实测 protection_rules 为空），所以不引入人工闸」。
2026-12-17 实测**已不成立**：

| 事实 | 读数（可复算） |
|---|---|
| 环境有审批规则 | `gh api repos/zhaokai-mgzn/migao/environments/production --jq '.protection_rules[].type'` ⇒ `required_reviewers` / `branch_policy` |
| 发布因此停住 | 发布 terminal v1.0.38 时 run `49989122282` 状态 = `waiting`，`.../pending_deployments` 里 `environment.name = production`；批准后当轮即发布成功（清单 `versionCode 10037 → 10038`） |
| 代价 | 11 分钟排查被引向并发组 / runner / 配额 —— 实际是**等人工批准**（注释主动排除了这个方向） |

## 本文件锁什么

1. 注释里**不许**再出现「无审批规则」这类与现状相反的断言（出现即红）；
2. 必须**点名** `required_reviewers`（让人知道 prod 发布 = 派发后需批准）并给出复算命令；
3. 必须说清 **test 目标**是否也受同一闸门影响（两档共用同一个 `environment`，别让人再猜一次）。

⚠️ 本判据是**离线只读**的：它不联网查 GitHub（CI 上无 token / 也不该为此联网）⇒
「环境现在到底有没有审批规则」这一面由 `3`（不可判定）以外的**人**在 issue 里现取；
本文件只保证**注释不会再说反话**。
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/terminal-publish.yml"


def _publish_job_header() -> str:
    """取 `publish:` job 的头部注释块（`name:` 到 `environment:` 之间）。"""
    text = WORKFLOW.read_text(encoding="utf-8")
    start = text.index("  publish:")
    env_at = text.index("    environment: production", start)
    return text[start:env_at]


def test_comment_does_not_claim_no_approval_rule() -> None:
    header = _publish_job_header()
    assert "无审批规则" not in header, (
        "terminal-publish.yml 的 environment 注释仍在说「无审批规则」——"
        "实测 production 环境有 required_reviewers，prod 发布停在 waiting（issue #10039）"
    )
    assert "protection_rules 为空" not in header, (
        "注释里的「protection_rules 为空」是 2026-12-17 之前的事实，现在会把人引向并发组 / runner / 配额（issue #10039）"
    )


def test_comment_names_required_reviewers_and_command() -> None:
    header = _publish_job_header()
    assert "required_reviewers" in header, (
        "注释必须点名 production 环境的 required_reviewers 审批闸门（派发后需批准才开跑）"
    )
    assert "environments/production" in header, (
        "注释必须给出复算命令（gh api repos/zhaokai-mgzn/migao/environments/production），"
        "否则下一个人还得从头猜一遍"
    )


def test_comment_states_scope_for_both_targets() -> None:
    header = _publish_job_header()
    assert re.search(r"test\s*(目标)?[^\n]{0,40}(不受影响|同一环境|也需)", header), (
        "注释必须说清 test 目标与 prod 共用同一个 environment ⇒ 是否同样要批准（issue #10039 的验收第 3 条）"
    )


def test_environment_declaration_still_present() -> None:
    """不许用「删掉 environment 声明」绕过 —— 生产凭据挂在它上面（删了 ACR 401 / 拿不到实例）。"""
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "    environment: production" in text, (
        "terminal-publish.yml 必须仍声明 environment: production —— PROD_ALIYUN_* / PROD_ACR_* 挂在这个环境上"
    )
