# GitHub Actions 事件策略：放行四个已审计工作流的 `pull_request_target`

> 对象：公开仓库 `zhaokai-mgzn/migao` 的 **仓库级 Actions 事件策略**（不是代码，不在 git 里）。
> 起因：issue #9368 / #9619 的漂移审计连续判红；根因之一是 2026-12-02 起 GitHub 对公开仓库默认拦截
> `pull_request_target`，四个依赖该事件的工作流全部 `startup_failure`（零 job）。
> 本文件是**可复原证据 + 重建命令 + 安全边界**，改策略前后都要读它。

## 1. 现象与根因（2026-12-05 现取）

- `gh run list --workflow=automerge.yml --limit 100`：**97 次 `pull_request_target` 全部 `startup_failure`**，
  仅 2 次 `schedule` 成功；`gh api repos/…/actions/runs/<id>/jobs` 返回 `total_count: 0`。
- `close-linked-issues.yml`：**71 次 `pull_request_target` 全部 `startup_failure`**，`push` 25 次成功。
- `contribution-gate.yml`：**10 次 `pull_request_target` 全部 `startup_failure`**。
- `main-freshness-guard.yml`：**5 次 `pull_request_target` 全部 `startup_failure`**，`push` 成功。
- 同期 `pull_request` / `push` / `schedule` 事件的工作流正常 ⇒ **不是 workflow YAML 或权限问题**。
- GitHub 状态页当天显示 Actions operational；这与 GitHub 对公开仓库 `pull_request_target` 的
  **默认事件策略**一致：未配置适用的事件策略时，该事件在公开仓库被拦截，run 直接 `startup_failure`
  （没有 job、没有日志，只有 run 页面的一条 annotation）。

受影响面（全部是 PR 自动化，不是部署）：

| 工作流 | 用途 | 被拦截后 |
|---|---|---|
| `.github/workflows/automerge.yml` | PR 事件上 arm native auto-merge；dependabot 安全类；落后分支收口 | PR 事件 arm 腿全黑；只剩 `schedule` / `workflow_dispatch` |
| `.github/workflows/close-linked-issues.yml` | 合并后按 PR body 关 issue | PR 事件补偿腿全黑；`push` / `schedule` 腿仍可兜底 |
| `.github/workflows/contribution-gate.yml` | 贡献者 / 敏感路径门禁 | 该门禁在 PR 上**完全不跑** |
| `.github/workflows/main-freshness-guard.yml` | 合并后 main 新鲜度对账 | PR 事件对账腿全黑；`push` / `schedule` 腿仍可兜底 |

## 2. 修复：仓库级 Actions 事件策略（id 23937）

策略只覆盖上面**四个** `workflow_path`，并只放行它们实际使用的四类事件；
其余工作流仍受 GitHub 默认策略约束。

```bash
# 现取（应返回 id 23937）
gh api repos/zhaokai-mgzn/migao/actions/policies

# 重建（已存在时用 PUT + policy_id；新建用 POST）
cat > /tmp/gh-policy.json <<'JSON'
{
  "name": "Allow pull_request_target only for audited PR automation workflows",
  "enforcement": "active",
  "conditions": {
    "workflow_path": {
      "include": [
        ".github/workflows/automerge.yml",
        ".github/workflows/close-linked-issues.yml",
        ".github/workflows/contribution-gate.yml",
        ".github/workflows/main-freshness-guard.yml"
      ],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "restrict_action_events",
      "parameters": {
        "allowed_events": ["pull_request_target", "push", "schedule", "workflow_dispatch"]
      }
    }
  ]
}
JSON
gh api -X POST repos/zhaokai-mgzn/migao/actions/policies --input /tmp/gh-policy.json
# 已存在：gh api -X PUT repos/zhaokai-mgzn/migao/actions/policies/23937 --input /tmp/gh-policy.json
```

> 🔴 这是**仓库设置**，不走 PR；删策略 / 改路径 / 改 `allowed_events` 都会让对应工作流再次
> `startup_failure`。新增需要 `pull_request_target` 的工作流时，**必须**把它的路径加进 `include`，
> 并确认其事件在 `allowed_events` 里；否则它会静默回到全黑状态。

## 3. 安全边界（为什么可以放行）

GitHub 默认拦截这个事件是为了防「pwn request」。这四个工作流已按同一原则审查：

- `automerge.yml`：`actions/checkout` **不传 `ref`**，在 `pull_request_target` 下取 **base** ref；
  只运行仓库内的 `gh` / Python 判定，**不执行 PR 代码**。bot 安全类只通过 API 读 PR 文件清单与 diff。
- `close-linked-issues.yml`：文件头已写明「不 checkout、不执行 PR 代码，仅通过 API 读 body / 关 issue」。
- `contribution-gate.yml`：只读 PR 元数据与文件清单，不执行 PR 代码。
- `main-freshness-guard.yml`：`actions/checkout` 显式 `ref: main`，判定对象是 main 自身。

⚠️ 边界：**以后**任何一个工作流如果开始在 `pull_request_target` 下 checkout/执行 PR 代码，
本策略就变成特权执行面。新增/修改这类工作流时必须重新做上面的审查，不能只改 `include`。

## 4. 验证与回滚

```bash
# 策略存在且路径正确
gh api repos/zhaokai-mgzn/migao/actions/policies/23937 \
  --jq '{enforcement: .enforcement, paths: .conditions.workflow_path.include, events: .rules[0].parameters.allowed_events}'

# 下一次 PR 打开/重新打开后，应看到 pull_request_target run 不再 startup_failure
gh run list --workflow=contribution-gate.yml --limit 5
gh run list --workflow=automerge.yml --limit 5

# 回滚（会让四个工作流的 PR 触发面再次全黑）
gh api -X DELETE repos/zhaokai-mgzn/migao/actions/policies/23937
```

判据：`startup_failure` 消失、出现真实 job（`total_count > 0`）；不是看 PR 是否被合并。
