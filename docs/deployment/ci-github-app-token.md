# CI 限流治理：专用 GitHub App 安装令牌（issue #10670 / 关联 #9909）

## 为什么

GitHub API 主配额按凭据分池（官方口径）：

| 凭据 | REST 主配额 | GraphQL 主配额 |
|---|---|---|
| `GITHUB_TOKEN`（Actions 内置） | 1,000 请求/小时/仓库 | 1,000 点/小时/仓库 |
| 用户 PAT | 5,000 请求/小时/用户（该用户所有 PAT / 本机 `gh` / OAuth 应用共用） | 5,000 点/小时 |
| GitHub App 安装令牌 | 5,000 请求/小时/安装（另受二级限流约束） | 5,000 点/小时/安装 |

- 本仓现状：约 460 次/日的定时触发面 + 多个并发 PR 的守卫腿，共享 `AUTOMERGE_PAT` 的
  5,000/h/用户池和 `GITHUB_TOKEN` 的 1,000/h/仓库池；本机 `gh` 与 CI 抢同一个用户池。
- `#9909` 实测：一天 5 次「互不相关的守卫同时 403 假红」，PR 被拖 30–90 分钟；
  `x-ratelimit-remaining` 并不总为 0（二级限流 / 突发）与配额耗尽两类都有。
- 买 Actions 分钟数不会提高 API 配额；只有 GitHub Enterprise Cloud 提升 App/内置令牌额度
  （REST 15,000/h 等）。本方案不需要升级。

## 接线形态（所有 workflow 统一）

每条引用 GitHub API 的 step `env` / `with` 值都写成：

```yaml
${{ steps.ci-app-token.outputs.token || <既有回落> }}
```

既有回落保留原样（`secrets.AUTOMERGE_PAT || secrets.GITHUB_TOKEN` 或 `github.token` /
`secrets.GITHUB_TOKEN`），因此**没有配置 App 时行为零变化**。

每个用到 API 凭据的 job 都有一个 `id: ci-app-token` 的 App 令牌步：

```yaml
- name: Mint CI GitHub App token
  id: ci-app-token
  if: vars.CI_APP_ID != '' && (github.event_name != 'pull_request' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'))
  uses: actions/create-github-app-token@v3
  with:
    app-id: ${{ vars.CI_APP_ID }}
    private-key: ${{ secrets.CI_APP_PRIVATE_KEY }}
```

- 不设 `owner` / `repositories` ⇒ 令牌只覆盖当前仓库（最小范围）。
- `if` 门控：fork PR / dependabot PR 拿不到 secrets，不硬铸令牌（回落既有凭据）；
  其余事件（`pull_request_target`、`schedule`、`workflow_run`、`issues`、`push` 等）正常铸造。
- App 令牌步必须排在所有使用它的步骤之前；本仓 29 个 job 已接入（另 2 个 automerge arm job
  的合并凭据仍按既有设计走 `AUTOMERGE_PAT`，有单独判据）。
- 私钥 `CI_APP_PRIVATE_KEY` 只允许出现在该步的 `with.private-key`；不写进 env / `run` /
  其它 `with`，不进日志。
- 类级守卫：`tests/unit_ci_workflows/test_ci_app_token_wiring_guard.py`（未接线 / 改回裸凭据 /
  删门控 / 顺序错 / 私钥外泄 ⇒ 红；含注入式红证）。

## 人工一次性配置（约 5 分钟）

需要仓库 owner 账号（`zhaokai-mgzn`）完成。App 只需创建一次。

### 1. 创建 GitHub App

1. 打开 GitHub → 右上角头像 → **Settings** → **Developer settings** → **GitHub Apps** →
   **New GitHub App**。
2. 填写：
   - **GitHub App name**：例如 `migao-ci-bot`（不能与现有 App 重名）。
   - **Homepage URL**：`https://github.com/zhaokai-mgzn/migao`。
   - **Webhook**：取消勾选 **Active**（本方案不需要 webhook）。
3. **Repository permissions** 按下表勾选（`Metadata: Read-only` 是自动带上的）：
   - Actions：**Read and write**（读 run、重跑、`workflow_dispatch`）
   - Checks：**Read-only**
   - Commit statuses：**Read-only**
   - Contents：**Read and write**（推台账分支 / 创建 release）
   - Issues：**Read and write**（评论、标签、关闭 issue）
   - Pull requests：**Read and write**
   - （Workflows 权限本方案暂不需要；如果以后让 App 令牌合并改 workflow 文件的 PR，再补授权并重新批准安装）
4. **Where can this GitHub App be installed?**：选 **Only on this account**。
5. 点 **Create GitHub App**。
6. 在 App 设置页记录 **App ID**（纯数字，不是 Client ID）；在 **Private keys** 区域点
   **Generate a private key**，浏览器会下载一个 `.pem` 文件。
7. 左侧 **Install App** → **Install** → 选择 **Only select repositories** → 勾选
   `zhaokai-mgzn/migao` → **Install**。

> 私钥 `.pem` 是敏感凭据，不要提交到仓库、不要贴进聊天/issue。

### 2. 写入仓库变量与 secret

App ID 不是秘密，存成 **variable**（`vars.CI_APP_ID`）；私钥存成 **secret**
（`secrets.CI_APP_PRIVATE_KEY`）。在能访问本仓库的终端执行：

```bash
# 变量：App ID（纯数字）
gh variable set CI_APP_ID --repo zhaokai-mgzn/migao --body "<App ID>"

# Secret：私钥 PEM 全文（文件路径换成你下载的位置）
gh secret set CI_APP_PRIVATE_KEY --repo zhaokai-mgzn/migao < ~/Downloads/migao-ci-bot.private-key.pem
```

也可以走网页：仓库 **Settings → Secrets and variables → Actions**：
- **Variables** 页新增 `CI_APP_ID`；
- **Secrets** 页新增 `CI_APP_PRIVATE_KEY`，内容为 PEM 全文（含 BEGIN/END 行）。

**顺序**：先建 App、安装到本仓库，再同时配好变量与 secret。只配变量不配 secret 会让
`if` 进入铸造步但 action 报错（可见的失败，不会静默回落）。

### 3. 验证

1. 在本仓库任意 PR 上重跑（或等下一次）`PR Check` 的 **Scan Guards** job；
   看 step **凭据来源读数（GitHub App / PAT / 内置）** 的日志：
   ```
   🔑 判定面凭据 = GitHub App 安装令牌（app=migao-ci-bot；5,000 请求/小时/安装，独立于本机 gh / PAT）
   ```
   若仍显示 `AUTOMERGE_PAT` / 回落内置，先查 `CI_APP_ID`、私钥 secret 与 App 是否已安装。
2. 其它 workflow 的 `Mint CI GitHub App token` 步应为 success；未配置时该步为 skipped
   （回落生效）。
3. 首次引入 `CI_APP_PRIVATE_KEY` 的 PR 会被 Danger Scan 标为「新增 secret 名」，
   需要 owner 在该 PR 评论一次：
   ```
   /danger-ack new-secret CI_APP_PRIVATE_KEY
   ```
   （这是 owner 显式确认通道，合并前必须；确认后重跑该检查。）

## 回滚 / 轮换

- **回滚**（无需改代码）：删除变量即可让所有 workflow 自动回落既有凭据：
  ```bash
  gh variable delete CI_APP_ID --repo zhaokai-mgzn/migao
  ```
  或把变量设为空字符串。
- **轮换私钥**：App 设置页 Generate 新私钥 → 用 `gh secret set CI_APP_PRIVATE_KEY` 覆盖 →
  删除旧私钥。代码与变量不变。

## 已知边界（照实登记）

- App 安装令牌是 5,000 请求/小时/安装，由本仓库所有使用它的 job 共用；若仍打穿，
  下一步按域拆 App（门禁只读 / 维护写）或继续削减调用量，而不是继续加 token。
- 二级限流（突发）仍可能发生；`concurrency` 去抖、按 `retry-after` 退避、非关键任务延后
  仍然需要。本方案不改变任何门禁的通过条件。
- `ci workflow helper unit tests` 的跨 PR claims 取数仍在 CI 里实时读 GitHub API
  （现在优先走 App 令牌），可后续再改成 git ref / 缓存取数。
- 两个 `automerge` arm job 的合并凭据仍为 `AUTOMERGE_PAT`（避免 `GITHUB_TOKEN` 合并抑制），
  不在本文件 App 令牌接线范围内；由 `tests/unit_ci_workflows/test_automerge_merge_credential.py` 守卫。
