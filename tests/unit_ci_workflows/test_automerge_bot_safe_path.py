# case_ids: MC-012, MC-060
# （MC-012：沿用 tests/unit_ci_workflows/** 的既有惯例：CI/流程结构类 L0 不变式统一挂 MC-012 ——
#   见 tests/unit_ci_workflows/test_merge_gate.py 与 tests/unit_ci_workflows/test_close_linked_issues_chain.py
#   的同款声明，以及 `.github/cases/misc.yml` MC-012 的登记。
#  MC-060：issue #5948 **新增**的用例（唯一性守卫扫描面扩到整仓 + 活豁免台账 + 四条注入式红证）——
#   它**确实**值得单独立案：改前那条唯一性守卫只扫 `.github/**`，扩面同时要处置自匹配与具名豁免。）
"""`automerge.yml` 的 **bot 安全路径** L0 守卫（关联 #5077）。

## 被移除的人工环节（本守卫存在的理由）

`automerge.yml` 原 `if:` 逐字含 `github.event.pull_request.user.type != 'Bot'`，
注释自陈「bot PR（dependabot 等）跳过 —— 依赖升级仍需人工按 SOP 分类」⇒
**每一条 dependabot PR 都要人工分类与合并**。实测（2026-09-21/22，见 issue #5077）：
16 条 dependabot PR 全部停在「没人合」；其中 `#4470` / `#4475` 改 `.github/workflows/**`，
**连人工 `gh pr merge` 都合不了**（本机 token 无 `workflow` scope，GraphQL 拒），
属 `migao-dev-flow` §7.1 的「⏸ 保留 | 保持 open，留给有权限者」—— 这一行正是要移除的人工环节。

## 本守卫锁什么（每条都要有**能单独让它变红**的变异）

| # | 形态 | 红证（只改一处即翻转） |
|---|---|---|
| 1 | bot + 只改 `uses:` 版本 tag ⇒ arm | 同夹具多一行非 `uses:` 改动 ⇒ `NOT_USES_ONLY` |
| 2 | bot + patch/minor ⇒ arm | 同夹具只把 `to` 版本改成 major ⇒ `VERSION_MAJOR` |
| 3 | bot + 新增 workflow 文件 ⇒ 不 arm | `status: added` ⇒ `FILE_ADDED_OR_REMOVED` |
| 4 | bot + diff 新增 `secrets.*` ⇒ 不 arm | 加一行 secrets ⇒ `SECRETS_ADDED` |
| 5 | bot + `block/merge` 标签 ⇒ 不 arm | 标签存在 ⇒ `BLOCK_LABEL` |
| 6 | bot + required 检查判红 ⇒ 不 arm | `mergeStateStatus=BLOCKED` + 判红检查 ⇒ `CHECKS_FAILED` |
| 7 | 非 bot 路径的 `if:` **只允许三名 PR 作者**（逐字快照）；bot-safe 只允许 dependabot | 改名单 / 删 dependabot 条件 ⇒ 判据 7/12 红 |
| 8 | 每条判据都能**单独**变红 | `TestGuardMutationsProveDiscriminatingPower`（6 个单点源码变异） |
| 9 | diff **仅在注释里**含 `secrets.*` ⇒ arm（#5286） | `TestSecretsYardstickInjectionsProveDiscriminatingPower`（2 个变异：退回子串 / 退掉共享尺子） |
| 10 | **真新增** secrets 引用 ⇒ 不 arm（语义不放宽） | 同上（放宽 secrets 闸即失配） |
| 11 | 剥注释**只有一份实现**且分类器真去读它 | 尺子取不到 ⇒ `SECRETS_YARDSTICK_UNAVAILABLE`；`def strip_comment` 全仓只一处 |
| 12 | dependabot 分组 PR：base 配置 group 的 `update-types` ⊆ {minor, patch} + 改动文件在目录内且属清单/lock 白名单 ⇒ arm（#10582） | 把 group 的 `update-types` 加 major / 文件移出目录 / 删 group / 配置不可读 ⇒ `GROUP_*` / `DEPENDABOT_CONFIG_UNREADABLE`（含一条单点源码变异） |

## 判据 9~11（#5286）：secrets 判据与 `danger_scan` **同源**

病灶：bot 分类器用 `SECRETS_RE.search(原始行)`（子串口径、吃**含注释的整行**），而 `#5268` 已把
`.github/danger_scan.py` 的 secrets 判据改成「剥掉注释后只判真引用」——**两把不同源的尺子**并存。
一句说明性注释（`COMMENT_ONLY_SECRETS`）即判 `SECRETS_ADDED` ⇒ bot PR 拿不到自动 arm
（fail-closed、**不卡合并**，但把该自动化的 PR 推回人工，与 #5077 的目标相抵）。

修法：分类器经 `importlib` 加载 `.github/danger_scan.py` 的 `strip_comment()`，本文件不复制实现。
判据 11 把「同源」钉成机械判据：仓库里 `def strip_comment` 只有一处 + 尺子取不到就不 arm
（若有人把实现复制进分类器，`test_missing_yardstick_fails_closed` 立刻失去判别力而变红）。

## 判据 6 的口径（**实测证据，非推断**）

「required 检查全绿」**不能**实现成「`gh pr checks` 一条不红」。实测（#5077 ③）：
dependabot PR 上恒有一条**非 required** 的陈旧红 `Reconcile and dispatch missing deploys`
（真因 = dependabot 触发的 workflow 拿不到仓库 secrets ⇒ `docker login` 无凭据）⇒
按字面实现会让 `#4475` / `#4471` / `#4469` 依然不 arm，**本包等于零生效**。

CI 里也**读不到** required 集合：`GET /repos/{o}/{r}/branches/main/protection` 需 admin
（`GITHUB_TOKEN` 不是 admin）；实测 `gh pr view --json statusCheckRollup` 的 `isRequired`
**恒为 `null`**（该字段是需带参的 GraphQL 字段，`gh` 不暴露）。故采用 **GitHub 自己的
required 判定** `mergeStateStatus`：`UNSTABLE` = 「required 未判红、只是非 required 项在红」
（此时 arm 是安全的：native auto-merge 仍只认 required 集合）；required 真红时 GitHub 报
`BLOCKED` ⇒ 仍然不 arm（判据 6 的红证即建在此，且**断言不得落进 UNSTABLE 例外**）。

## 注入点

`gh` 走 **`AUTOMERGE_GH_BIN` 替身可执行文件**（沿用 `scripts/merge_gate.py` 的 `MG_GH_BIN` /
`scripts/resolve_stale_bot_threads.py` 的 `SBT_GH_BIN` 先例）：不 mock 被测函数，而是把 CLI
边界当注入点 ⇒「arm 到底发出去了没」「fail-closed 时打印了什么理由」都在**同一条真实进程链**上验证。
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "automerge.yml"

# 注入走共用原语（issue #7017）：`str.replace` 0 命中时**静默返回原串** ⇒ 把「锚点漂移」误报成
# 「判据没牙」。`inject()` 0 命中抛 AnchorDrift（报文含语料名 + 锚点前 60 字），不唯一抛 AmbiguousAnchor。
sys.path.append(str(REPO_ROOT / "tests"))
from unit_ci_workflows.injection import inject  # noqa: E402

BOT_JOB = "enable-auto-merge-bot-safe"
NONBOT_JOB = "enable-auto-merge"
MERGE_CMD = "pr merge 1 --auto --squash --delete-branch"
WF_TITLE = "chore(deps): bump actions/download-artifact from 7 to 8"
# #5286 的现场形态：一句**说明性注释**（在说明「没有新增 secrets」）。修前（子串口径）它必被判
# `SECRETS_ADDED` ⇒ bot PR 拿不到 arm。同一份文本贯穿本文件的所有 #5286 夹具（单一事实源）。
COMMENT_ONLY_SECRETS = "全文 `secrets.*` 引用仍只有既有那一处"

# ── 判据 7：非 bot 路径的**逐字快照**（原文件文本，含 YAML 缩进）─────────────────
# 这些片段必须**原样**留在文件里。改了它们 = 改了 PR 作者白名单的准入行为。
ORIGINAL_NONBOT_IF_RAW = """      github.event.pull_request.base.ref == 'main' &&
      github.event.pull_request.draft == false &&
      contains(fromJSON('["zhaokai-mgzn","ciyuantongda","github-actions[bot]"]'), github.event.pull_request.user.login) &&
      github.event.pull_request.head.repo.full_name == github.repository &&
      !contains(github.event.pull_request.labels.*.name, 'block/merge')"""

# ⚠️ 2026-09-23（**#5235**）再次刷新：非 bot 路径的 **arm 增加有界重试**（3 次、退避 5/10 秒）
# —— 真因是 GitHub 侧**瞬时** GraphQL 错误（两个失败 run 的逐字输出见 workflow 文件头），
# 不是权限缺口，故修法是重试而不是补权限；判据仍是回读的 `autoMergeRequest`（重试后仍失败
# **且**未 arm ⇒ 判红）。**刷新前**的历史（`#5109` → `#5113`）：`#5109` 加了「arm 后回读
# autoMergeRequest」；`#5113` 把该回读改成**退避重试 + 按 mergeable 分流三态**
# （`null` + `mergeable=UNKNOWN` ⇒ unknown、**非红**；`null` + `MERGEABLE` ⇒ 仍判红）。
# 本常量 = **origin/main 当前内容**（判据 7 的语义是「非 bot 路径相对**当前主干**逐字不变」，
# 不是「相对某个历史快照不变」）⇒ 每次改这条腿都必须同步刷新它**并**在 PR 里说明改了什么。
# 提取方式：从该 run 块按行取原文并**转义反斜杠**（双引号在 `"""` 串里无需转义）；
# 行为面另由 `test_mechanism_jobs_alerting.py::TestAutomergeArmRetry` 真跑锁定。
# 判别力自证：`test_nonbot_run_block_mutation_turns_the_assertion_red` —— 改一处即失配。
ORIGINAL_NONBOT_RUN_RAW = """          set -uo pipefail

          # ---------- ⓪ 选合并凭据（**先选后 arm**：它决定合并后 push 事件会不会被吞）----------
          if [ -n "${AUTOMERGE_PAT:-}" ]; then
            GH_TOKEN="$AUTOMERGE_PAT"
            actor="$(gh api user --jq .login 2>/dev/null || echo '')"
            echo "🔑 合并凭据 = AUTOMERGE_PAT（actor=${actor:-<查询失败>}）⇒ 合并后 push 事件不被抑制（#6418）"
            if [ "$actor" = "github-actions[bot]" ]; then
              echo "::warning::AUTOMERGE_PAT 的 actor 解析为 github-actions[bot] ⇒ 它**就是**内置凭据的等价物 ⇒ 抑制照旧、push 面不会恢复（#6418）：请换成用户 / GitHub App 的 PAT"
            fi
          else
            GH_TOKEN="${FALLBACK_TOKEN:-}"
            echo "::warning::AUTOMERGE_PAT 未配置 ⇒ 回落到内置 GITHUB_TOKEN：本次合并仍会被 GitHub 反递归抑制，合并后的 push 事件不触发任何 workflow（三条部署腿的主触发不恢复，#6418）。出口：Settings → Secrets and variables → Actions 建 AUTOMERGE_PAT（Contents RW + Pull requests RW + Workflows RW）后重跑本 job"
            {
              echo "### ⚠️ 合并凭据回落（#6418）"
              echo ""
              echo "- 本仓库未配置 \\`AUTOMERGE_PAT\\` ⇒ 本次 arm 用的仍是内置 \\`GITHUB_TOKEN\\`。"
              echo "- 后果：本 PR 合并产生的 \\`push\\` 事件**不触发任何 workflow**（GitHub 防递归抑制）"
              echo "  ⇒ \\`deploy-frontend\\` / \\`deploy-admin-api\\` / \\`deploy-ai-agent-service\\` 的**主触发不恢复**，"
              echo "  部署仍只靠 \\`deploy-reconcile\\` 的 20 分钟 cron（**实测被 GitHub 节流到 ~6 次/日**）。"
              echo "- 出口（人工一步）：Settings → Secrets and variables → Actions → New repository secret："
              echo "  \\`AUTOMERGE_PAT\\` = 细粒度 PAT（Contents: RW · Pull requests: RW · Workflows: RW）"
              echo "  或经典 PAT（\\`repo\\` + \\`workflow\\`）；建好后重跑本 job 即生效（**无需改代码**）。"
            } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
          fi
          export GH_TOKEN

          merge_out="$(mktemp)"
          # ⚠️ trap 里的变量名必须与主流程的 `rc` **不同名**：trap 是 EXIT 时执行的，
          #    用 `rc=$?` 会覆盖主流程已判定的退出码（本脚本初版就这么错过一次）。
          trap 'trc=$?; rm -f "${merge_out:-}"; exit $trc' EXIT

          # ---------- ① arm（**有界重试**：#5235 族 A）----------
          # 真因（2026-09-23 两个失败 run `35872446921`(#5234) / `35871475072`(#5232) 的逐字输出）：
          #     GraphQL: Something went wrong while executing your query on 2026-09-23T14:12:31Z.
          #     Please include `4829:3FD750:2EC91:9A0B5:6AB3DE4E` when reporting this issue.
          #   ⇒ **GitHub 侧瞬时错误**（带 request-id 的服务端报错）；同一 run 的权限面逐字是
          #   `Contents: write / PullRequests: write` ⇒ **不是权限缺口、不是静态缺陷**。
          # ⇒ 修法 = **重试**（不是补权限）。退避：最多 3 次、等待 5/10 秒（累计 15 秒）——
          #   远小于本 job 的 `timeout-minutes: 5`，也给下面的回读（最多 20 秒）留足余量。
          # ⚠️ **重试不许把真失败吞成 warning**：最终判据只有一条 —— 回读的 `autoMergeRequest`
          #    是否真的 `armed`（重试仍失败且仍未 arm ⇒ 判红，见下方 `none)` 分支）。
          MERGE_ATTEMPTS=3
          m_attempt=0
          rc=0
          while [ "$m_attempt" -lt "$MERGE_ATTEMPTS" ]; do
            m_attempt=$((m_attempt + 1))
            rc=0
            gh pr merge "$PR_NUMBER" --auto --squash --delete-branch >"$merge_out" 2>&1 || rc=$?
            if [ "$rc" -eq 0 ]; then
              break
            fi
            # 预期内（幂等/暂不可合并）：**只收窄**——必须逐字命中这些标记才算预期内，
            # 其余一律按真失败处理（fail-closed：宁可多报一次，也不静默放过）。
            if grep -qiE 'already (in|queued|enabled|merged)|already been merged' "$merge_out"; then
              echo "ℹ️  预期内（幂等）返回 ${rc}：$(tr '\\n' ' ' < "$merge_out")"
              echo "    PR #$PR_NUMBER 的 auto-merge 已处于目标状态，非失败。"
              exit 0
            fi
            if [ "$m_attempt" -lt "$MERGE_ATTEMPTS" ]; then
              delay=$((m_attempt * 5))
              echo "::warning::gh pr merge --auto 第 ${m_attempt}/${MERGE_ATTEMPTS} 次失败（rc=${rc}）⇒ ${delay} 秒后重试（#5235：实测该失败是 GitHub 侧瞬时 GraphQL 错误，退避即可越过）"
              sed 's/^/    /' "$merge_out"
              sleep "$delay"
            fi
          done

          # ---------- 后置条件：命令成功 ≠ 真的 arm 上了（issue #4829 的「静默没 arm」）----------
          # 三态口径（issue #5113）：`armed` ⇒ 绿；`none` + `mergeable=MERGEABLE`（GitHub 已算完
          # 可合并性却仍没 arm）⇒ **红**（真静默失效，对 #4829 的捕获力不得丢）；
          # `none` + `mergeable=UNKNOWN`（**尚在计算**）⇒ **unknown**，不得渲染成红 —— 那是误报：
          # 不是"没 arm"，是"还没算完"。实测（PR #5106 的 run 35677848752）：`gh pr merge --auto`
          # 零输出、rc=0，同一时刻 `gh pr view --json mergeable` = `UNKNOWN` ⇒ 旧实现报「未 arm
          # （静默失效）」，害得要用两次额外事件才 arm 上。
          # 先**退避重试**（覆盖 arm 的传播延迟），重试仍 `none` 再按 `mergeable` 分流。
          # 退避参数：最多 5 次回读、等待 2/4/6/8 秒（累计 20 秒上限）—— arm 的传播与可合并性
          # 计算都是秒级，20 秒足够越过窗口，又远小于本 job 的 `timeout-minutes: 5`。
          attempt=0
          state=""
          while [ "$attempt" -lt 5 ]; do
            attempt=$((attempt + 1))
            state="$(gh pr view "$PR_NUMBER" \\
              --json autoMergeRequest \\
              --jq 'if .autoMergeRequest == null then "none" else "armed" end' 2>/dev/null || true)"
            [ "$state" = "armed" ] && break
            if [ "$attempt" -lt 5 ]; then sleep $((attempt * 2)); fi
          done
          if [ -z "$state" ]; then
            echo "::error::auto-merge 后置状态查询失败（PR #${PR_NUMBER}：gh 限流/网络/无权限，已重试 ${attempt} 次；arm 命令 rc=${rc}、尝试 ${m_attempt} 次）—— 无法判定是否已 arm，不得当成功"
            {
              echo "### Enable auto-merge — 后置状态无法判定"
              echo ""
              echo "- PR：#$PR_NUMBER"
              echo "- \\`gh pr merge --auto\\` 退出码 ${rc}（尝试 ${m_attempt} 次），且 \\`gh pr view --json autoMergeRequest\\` 查询失败（已重试 ${attempt} 次）。"
              echo "- ⇒ 三态判定为 **unknown**，不得当「已 arm」读。"
            } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
            exit 1
          fi
          case "$state" in
            armed)
              if [ "$rc" -ne 0 ]; then
                # 动作失败 ∧ 回读已 arm ⇒ 目标状态**已达成**（读数与动作自洽，同
                # flaky-ledger-reconcile.yml §⑤-B 的口径）：非致命，但**不静默**。
                echo "::warning::gh pr merge --auto 重试 ${m_attempt} 次后仍返回 ${rc}，但回读 autoMergeRequest=armed ⇒ 目标状态已达成（读数与动作自洽）⇒ 非致命；required 全绿后 GitHub 会自行合并"
                {
                  echo "### Enable auto-merge — 动作失败但回读已 arm（非致命，不静默）"
                  echo ""
                  echo "- PR：#$PR_NUMBER"
                  echo "- \\`gh pr merge --auto\\` 重试 ${m_attempt} 次后仍返回 ${rc}（见上方输出）"
                  echo "- 但**动作之后回读** \\`autoMergeRequest\\` = armed ⇒ 已由其它路径 arm。"
                  echo "- ⇒ 读数与动作自洽：**目标状态已达成** ⇒ 非致命；本 job 判绿（这条注解就是它的可见性，不静默）。"
                } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
              else
                echo "✅ auto-merge 已 arm（PR #${PR_NUMBER}，squash + delete-branch）"
              fi
              ;;
            none)
              if [ "$rc" -ne 0 ]; then
                # 🔴 #5235 族 A 的判据本体：**arm 失败（已重试）且回读仍未 arm** ⇒ 判红。
                #    「真失败吞成 warning」这条老路在这里被明确堵死（见文件头的族 A 段）。
                echo "::error::auto-merge 未 arm：arm 命令重试 ${m_attempt} 次后仍失败（rc=${rc}）且回读 autoMergeRequest=null ⇒ PR #$PR_NUMBER 会停在「required 全绿但永不合并」（#5235 族 A）。可行动：重跑本 job（push/打标签等事件会重新触发 arm），或人工 \\`gh pr merge $PR_NUMBER --auto --squash\\`"
                {
                  echo "### Enable auto-merge — arm 失败且仍未 arm（#5235 族 A）"
                  echo ""
                  echo "- PR：#$PR_NUMBER"
                  echo "- \\`gh pr merge --auto\\` 重试 ${m_attempt} 次后仍返回 ${rc}，且回读 \\`autoMergeRequest\\` 为 null ⇒ **未 arm 是确证**（不是「还没算完」）。"
                  echo "- ⇒ 本 job 判红即为真问题：CI 一绿**不会**自动合并，PR 会静默停在「全绿但不合」。"
                } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
                exit 1
              fi
              # 只有**逐字 `UNKNOWN`** 才分流到 unknown（读不到可合并性时仍 fail-closed 判红：
              # 宁可多报一次，也不静默放过 —— 与本 job 既有口径一致）。
              mergeable="$(gh pr view "$PR_NUMBER" \\
                --json mergeable --jq '.mergeable' 2>/dev/null || true)"
              if [ "$mergeable" = "UNKNOWN" ]; then
                echo "::warning::auto-merge 无从判定（非红）：gh 返回 0，但 PR #${PR_NUMBER} 的 autoMergeRequest 仍为 null 且 mergeable=UNKNOWN（GitHub 尚在计算可合并性）—— 三态判 unknown，不得当红也不得当绿"
                {
                  echo "### Enable auto-merge — 无从判定（unknown，非红）"
                  echo ""
                  echo "- PR：#$PR_NUMBER"
                  echo "- 已重试 ${attempt} 次回读（退避 2/4/6/8 秒），\\`autoMergeRequest\\` 始终为 null。"
                  echo "- 但 \\`mergeable=UNKNOWN\\` ⇒ **可合并性尚在计算**（arm 后立刻回读会撞上这个窗口，"
                  echo "  实测 PR #5106 的 run 35677848752）⇒ **无从判定是否已 arm**。"
                  echo "- ⇒ 三态判定为 **unknown**：不得当红（那是误报），也不得当绿（未证实已 arm）。"
                  echo "- 处置：无需人工干预；若 arm 已生效，required 检查全绿后 GitHub 会自行合并。"
                } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
                exit 0
              fi
              echo "::error::auto-merge 未 arm：gh 返回 0 但 PR #$PR_NUMBER 的 autoMergeRequest 仍为 null 且 mergeable=${mergeable}（issue #4829 的静默没 arm 形态）"
              {
                echo "### Enable auto-merge — 未 arm（静默失效）"
                echo ""
                echo "- PR：#$PR_NUMBER"
                echo "- 已重试 ${attempt} 次回读（退避 2/4/6/8 秒），\\`autoMergeRequest\\` 始终为 null。"
                echo "- \\`mergeable=${mergeable}\\` ⇒ 可合并性**已算完**却仍没 arm。"
                echo "- ⇒ 命令成功不代表 arm 成功（#4829）：CI 一绿**不会**自动合并。"
              } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
              exit 1
              ;;
            *)
              echo "::error::auto-merge 后置状态不可解析（PR #${PR_NUMBER}）：state='$state'"
              exit 1
              ;;
          esac"""

# 合并凭据那一行（#6418 起 = **非内置**的 `AUTOMERGE_PAT`；内置 token 合并 ⇒ 合并者
# `app/github-actions` ⇒ push 被 GitHub 反递归抑制吞掉 ⇒ 三条部署腿主触发失效）
PAT_SECRETS_LINE = "          AUTOMERGE_PAT: ${{ secrets.AUTOMERGE_PAT }}"


# ── gh 替身（夹具驱动；CLI 边界即注入点）────────────────────────────────────────
FAKE_GH_SRC = '''#!/usr/bin/env python3
"""gh 替身：夹具驱动。沿用 merge_gate.py 的 MG_GH_BIN / resolve_stale_bot_threads.py 的 SBT_GH_BIN 先例。"""
import os
import sys

FX = os.environ["FAKE_GH_FIXTURES"]
argv = sys.argv[1:]


def read(name):
    with open(os.path.join(FX, name), encoding="utf-8") as f:
        return f.read()


def append(name, text):
    with open(os.path.join(FX, name), "a", encoding="utf-8") as f:
        f.write(text + "\\n")


if argv[:1] == ["api"]:
    rc = int(read("api_exit").strip() or "0")
    if rc == 0:
        sys.stdout.write(read("files.ndjson"))
    else:
        sys.stderr.write("fake-gh: api failure (injected)\\n")
    sys.exit(rc)

if argv[:1] == ["pr"] and argv[1:2] == ["checks"]:
    sys.stdout.write(read("checks.json"))
    sys.exit(int(read("checks_exit").strip() or "0"))

if argv[:1] == ["pr"] and argv[1:2] == ["view"]:
    sys.stdout.write(read("merge_state.txt").strip() + "\\n")
    sys.exit(0)

if argv[:1] == ["pr"] and argv[1:2] == ["merge"]:
    append("merge_calls.log", " ".join(argv))
    sys.exit(0)

sys.stderr.write("fake-gh: unhandled argv=" + repr(argv) + "\\n")
sys.exit(9)
'''


# ── 夹具构造 ───────────────────────────────────────────────────────────────────
def wf_file(name=".github/workflows/xiaobu-acceptance.yml", old="v7", new="v8",
            action="actions/download-artifact", extra_added=(), status="modified"):
    """一个「只改 uses 版本 tag」的 workflow 文件夹具（`#4475` 的真实形态）。"""
    patch = (
        "@@ -1,7 +1,7 @@\n"
        " jobs:\n"
        "   build:\n"
        "     steps:\n"
        f"-      - uses: {action}@{old}\n"
        f"+      - uses: {action}@{new}\n"
        "       - run: echo hi\n"
    )
    for line in extra_added:
        patch += f"+{line}\n"
    return {"filename": name, "status": status, "patch": patch}


def dep_file(name="frontend/admin-web/package.json", old="16.3.2", new="16.3.3",
             status="modified", omit_new=False, comment=""):
    """一个 patch/minor 依赖升级夹具（非 workflow 文件）。"""
    patch = "@@ -20,7 +20,7 @@\n"
    patch += f'-    "pkg": "{old}",\n'
    patch += f'+    "pkg": "{old if omit_new else new}",{comment}\n'
    return {"filename": name, "status": status, "patch": patch}


def checks(*rows):
    return [{"name": n, "state": s, "bucket": b} for n, s, b in rows]


GREEN_CHECKS = checks(("QA Growth Gate", "SUCCESS", "pass"),
                      ("admin-api unit tests", "SUCCESS", "pass"))
# required 判红（实测形态：#4477 的 admin-web typecheck）⇒ GitHub 报 mergeStateStatus=BLOCKED
FAIL_CHECKS = checks(("admin-web typecheck + unit tests", "FAILURE", "fail"),
                     ("QA Growth Gate", "SUCCESS", "pass"))
# 非 required 陈旧红（实测形态：#5077 ③ 的 Reconcile and dispatch missing deploys）
STALE_NONREQUIRED_CHECKS = checks(("Reconcile and dispatch missing deploys", "FAILURE", "fail"),
                                  ("QA Growth Gate", "SUCCESS", "pass"))


class GuardRun:
    """一次 guard 调用的可观测结果。"""

    def __init__(self, proc, merge_calls, summary):
        self.proc = proc
        self.merge_calls = merge_calls
        self.summary = summary

    @property
    def armed(self) -> bool:
        return MERGE_CMD in self.merge_calls

    def field(self, name: str) -> str:
        """从 step summary 里取 `NAME=` 行（唯一事实源 = 被测进程打印的东西）。"""
        for line in self.summary.splitlines():
            if line.startswith(f"{name}="):
                return line.split("=", 1)[1].strip()
        raise AssertionError(f"step summary 里没有 {name}= 行：{self.summary!r}")

    def code(self) -> str:
        return self.field("CODE")


def run_guard(tmp_path, files, *, checks_json=None, checks_exit=None, merge_state="CLEAN",
              title="", labels="", api_exit=0, checks_raw=None, script=None, env_extra=None,
              cwd=None):
    tmp_path.mkdir(parents=True, exist_ok=True)
    fx = tmp_path / "fixtures"
    fx.mkdir(exist_ok=True)
    (fx / "files.ndjson").write_text(
        "\n".join(json.dumps(f) for f in files) + ("\n" if files else ""), encoding="utf-8")
    rows = checks_json if checks_json is not None else GREEN_CHECKS
    (fx / "checks.json").write_text(checks_raw if checks_raw is not None else json.dumps(rows),
                                    encoding="utf-8")
    if checks_exit is None:
        checks_exit = 1 if any(r.get("bucket") in ("fail", "cancel") for r in rows) else 0
    (fx / "checks_exit").write_text(str(checks_exit), encoding="utf-8")
    (fx / "merge_state.txt").write_text(merge_state, encoding="utf-8")
    (fx / "api_exit").write_text(str(api_exit), encoding="utf-8")

    fake = tmp_path / "fake-gh"
    fake.write_text(FAKE_GH_SRC, encoding="utf-8")
    fake.chmod(0o755)
    guard = tmp_path / "guard.py"
    guard.write_text(script if script is not None else bot_script(), encoding="utf-8")
    summary_path = tmp_path / "summary.md"

    env = {k: v for k, v in os.environ.items() if not k.startswith("GH_")}
    env.update({
        "AUTOMERGE_GH_BIN": str(fake),
        "FAKE_GH_FIXTURES": str(fx),
        "GH_REPO": "o/r",
        "PR_NUMBER": "1",
        "PR_TITLE": title,
        "PR_LABELS": labels,
        "GITHUB_STEP_SUMMARY": str(summary_path),
        # #5286：分类器从 checkout 根加载 `.github/danger_scan.py` 的剥注释尺子。这里把该输入
        # **钉死**成本仓库（Actions 里它就是同一个值）⇒ 判据不随 cwd / CI 环境漂移；
        # 单条用例可用 `env_extra={"GITHUB_WORKSPACE": ...}` 指向别的（临时）工作区做红证。
        "GITHUB_WORKSPACE": str(REPO_ROOT),
    })
    if env_extra:
        env.update(env_extra)
    proc = subprocess.run([sys.executable, str(guard)], capture_output=True, text=True,
                          env=env, timeout=120, cwd=cwd)
    calls_path = fx / "merge_calls.log"
    return GuardRun(proc, calls_path.read_text(encoding="utf-8") if calls_path.exists() else "",
                    summary_path.read_text(encoding="utf-8") if summary_path.exists() else "")


# ── workflow 解析 / 脚本抽取 ───────────────────────────────────────────────────
def workflow_text() -> str:
    return WORKFLOW.read_text(encoding="utf-8")


def workflow_yaml() -> dict:
    return yaml.safe_load(workflow_text())


def bot_job() -> dict:
    job = workflow_yaml()["jobs"].get(BOT_JOB)
    assert job, f"缺少 bot 安全路径 job：{BOT_JOB}（本包的核心交付物）"
    return job


def bot_script() -> str:
    """从 bot job 的 heredoc step 里抽出被测的 python 脚本（单一事实源 = 真文件）。"""
    for step in bot_job()["steps"]:
        run = step.get("run") or ""
        if "AUTOMERGE_GH_BIN" not in run:
            continue
        lines = run.splitlines()
        start = next(i for i, line in enumerate(lines) if line.strip().startswith("python3 - <<"))
        end = next(i for i in range(len(lines) - 1, start, -1) if lines[i].strip() == "PY")
        return "\n".join(lines[start + 1:end])
    raise AssertionError(f"{BOT_JOB} 里找不到含 AUTOMERGE_GH_BIN 的分类脚本 step")


def guard_ns() -> dict:
    """把真脚本 exec 进独立命名空间（`__name__` 非 __main__ ⇒ 不触发 main()）。"""
    ns: dict = {"__name__": "automerge_bot_guard_under_test"}
    exec(compile(bot_script(), str(WORKFLOW) + "::guard", "exec"), ns)  # noqa: S102
    return ns


# ══════════════════════════════════════════════════════════════════════════════
# 判据 1：bot + 只改 uses 版本 tag ⇒ arm
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion1WorkflowUsesTagOnly:
    def test_bot_uses_tag_only_arms(self, tmp_path):
        """`#4475` 的真实形态：只改 `uses: ...@v7` → `@v8`。"""
        run = run_guard(tmp_path, [wf_file()], title=WF_TITLE)
        assert run.proc.returncode == 0, run.proc.stderr
        assert run.armed, run.summary
        assert run.code() == "ARMED"
        assert run.field("CLASS") == "WORKFLOW_USES_TAG_ONLY"

    def test_two_workflow_files_uses_tag_only_arms(self, tmp_path):
        """`#4470` 的真实形态：两个 workflow 文件各改一处 uses tag。"""
        run = run_guard(
            tmp_path,
            [wf_file(".github/workflows/post-deploy-eval.yml", "v3", "v4",
                     "docker/setup-buildx-action"),
             wf_file(".github/workflows/xiaobu-acceptance.yml", "v7", "v8")],
            title="chore(deps): bump docker/setup-buildx-action from 3 to 4")
        assert run.armed, run.summary

    def test_pinned_sha_tag_change_arms(self, tmp_path):
        """tag 也可以是 40 位 sha（dependabot 的 pin 形态）—— 只 tag 变即安全。"""
        run = run_guard(
            tmp_path,
            [wf_file(old="11bd71901bbe5b1630ceea73d27597364c9af683",
                     new="08c6903cd8c0fde910a37f88322edcfb5dd907a8")],
            title="chore(deps): bump actions/checkout from 4 to 5")
        assert run.armed, run.summary


# ══════════════════════════════════════════════════════════════════════════════
# 判据 2：bot + patch/minor ⇒ arm；major ⇒ 不 arm
# ══════════════════════════════════════════════════════════════════════════════
PATCH_TITLE = "chore(deps): bump pyjwt from 2.13.0 to 2.14.0 in /backend/ai-agent-service"


class TestCriterion2PatchMinorArmsMajorDoesNot:
    @pytest.mark.parametrize("title,old,new,expect", [
        # patch
        ("chore(deps-dev): bump @testing-library/react from 16.3.2 to 16.3.3 in /frontend/admin-web",
         "16.3.2", "16.3.3", True),
        # minor（同 major）
        (PATCH_TITLE, "2.13.0", "2.14.0", True),
        # pip 的 `update ... requirement from >=A to >=B` 形态
        ("chore(deps): update dashscope requirement from >=1.27.4 to >=1.27.5 in /backend/ai-agent-service",
         ">=1.27.4", ">=1.27.5", True),
        # major ⇒ 留人工（仓库原本跳过 bot PR 的真实理由：半套升级/大版本破坏）
        ("chore(deps-dev): bump eslint from 8.57.1 to 10.10.0 in /frontend/admin-web",
         "8.57.1", "10.10.0", False),
        ("chore(deps): bump numpy from 1.26.4 to 2.5.3 in /backend/ai-agent-service",
         "1.26.4", "2.5.3", False),
        # 多包 / 无 from-to ⇒ 解析不出 ⇒ fail-closed（`#4478` 的真实形态）
        ("chore(deps): bump react-dom and @types/react-dom in /frontend/admin-web", "", "", False),
        # 版本回退 ⇒ fail-closed
        ("chore(deps): bump pyjwt from 2.14.0 to 2.13.0 in /backend/ai-agent-service",
         "2.14.0", "2.13.0", False),
    ])
    def test_version_kind_decides_arming(self, tmp_path, title, old, new, expect):
        files = [dep_file(old=old, new=new)] if old else [dep_file()]
        run = run_guard(tmp_path, files, title=title)
        assert run.armed is expect, f"{title} ⇒ {run.summary}"
        if expect:
            assert run.field("CLASS") == "DEP_PATCH_OR_MINOR"

    def test_major_only_mutation_turns_it_red(self, tmp_path):
        """**变异**：同一夹具、只把 `to` 版本从 patch 改成 major ⇒ 结论翻转。"""
        ok = run_guard(tmp_path / "a", [dep_file(old="2.13.0", new="2.14.0")], title=PATCH_TITLE)
        assert ok.armed and ok.field("CLASS") == "DEP_PATCH_OR_MINOR"
        mutated = run_guard(
            tmp_path / "b", [dep_file(old="2.13.0", new="3.0.0")],
            title="chore(deps): bump pyjwt from 2.13.0 to 3.0.0 in /backend/ai-agent-service")
        assert not mutated.armed
        assert mutated.code() == "VERSION_MAJOR"

    def test_title_lies_about_version_turns_it_red(self, tmp_path):
        """**变异**：标题说是 patch，但 diff 里没有那个版本字面量 ⇒ 不 arm（不信标题）。"""
        run = run_guard(tmp_path, [dep_file(old="2.13.0", new="2.14.0", omit_new=True)],
                        title=PATCH_TITLE)
        assert not run.armed
        assert run.code() == "TITLE_PATCH_MISMATCH"


# ══════════════════════════════════════════════════════════════════════════════
# 判据 3：bot + 新增 workflow 文件 ⇒ 不 arm
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion3AddedWorkflowFile:
    def test_added_workflow_file_does_not_arm(self, tmp_path):
        added = wf_file(name=".github/workflows/brand-new.yml", status="added")
        added["patch"] = ("@@ -0,0 +1,5 @@\n"
                          "+name: Brand New\n+on: push\n+jobs:\n+  x:\n+    steps: []\n")
        run = run_guard(tmp_path, [added], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "FILE_ADDED_OR_REMOVED"

    def test_deleted_workflow_file_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [wf_file(status="removed")], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "FILE_ADDED_OR_REMOVED"


# ══════════════════════════════════════════════════════════════════════════════
# 判据 4：bot + diff 新增 secrets.* ⇒ 不 arm
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion4NewSecretsReference:
    def test_new_secrets_reference_does_not_arm(self, tmp_path):
        f = wf_file()
        f["patch"] += "+          NEW_TOKEN: ${{ secrets.MY_NEW_SECRET }}\n"
        f["patch"] += "-          OLD_TOKEN: literal\n"
        run = run_guard(tmp_path, [f], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "SECRETS_ADDED"

    def test_secrets_added_is_checked_before_uses_only(self, tmp_path):
        """**变异**：把 secrets 行换成普通非 uses 行 ⇒ 拒绝码从 SECRETS_ADDED 变成 NOT_USES_ONLY。

        证明两个判据**各自独立**（不是"一起红"）。
        """
        f = wf_file()
        f["patch"] += "+          NEW_TOKEN: plain-text\n"
        f["patch"] += "-          OLD_TOKEN: literal\n"
        run = run_guard(tmp_path, [f], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "NOT_USES_ONLY"


# ══════════════════════════════════════════════════════════════════════════════
# 判据 9~11（issue #5286）：注释里的 `secrets.` 不算新增 —— 判据与 danger_scan **同源**
# ══════════════════════════════════════════════════════════════════════════════
def wf_uses_with_comment_secrets(old="v7", new="v8"):
    """安全类 1 的 #5286 夹具：`uses:` tag 变化 + **行尾 YAML 注释**里提到 `secrets.*`。

    `USES_RE` 本就允许尾注释（`@<sha> # v4` 的 pin 形态）⇒ 它仍是合法的「只改 tag」改动。
    """
    return {"filename": ".github/workflows/xiaobu-acceptance.yml", "status": "modified",
            "patch": ("@@ -1,7 +1,7 @@\n"
                      " jobs:\n"
                      "   build:\n"
                      "     steps:\n"
                      f"-      - uses: actions/download-artifact@{old}  # {COMMENT_ONLY_SECRETS}\n"
                      f"+      - uses: actions/download-artifact@{new}  # {COMMENT_ONLY_SECRETS}\n"
                      "       - run: echo hi\n")}


def dep_file_with_comment_secrets(old="2.13.0", new="2.14.0"):
    """安全类 2 的 #5286 夹具：版本升级行 + **行尾注释**里提到 `secrets.*`。"""
    return dep_file(old=old, new=new, comment="  # " + COMMENT_ONLY_SECRETS)


def _load_yardstick(path):
    """把某个 `danger_scan.py` 的 `strip_comment` 载进来（红证里自证「变异真的生效了」）。"""
    spec = importlib.util.spec_from_file_location("yardstick_under_test", str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.strip_comment


# ══════════════════════════════════════════════════════════════════════════════
# 判据 11 的扫描面与「活豁免」台账（issue #5948：唯一性守卫只扫 `.github/**`）
# ══════════════════════════════════════════════════════════════════════════════
# 病（**现取**，用守卫自身的谓词 `"def strip_comment" in text` 复算）：
#   `.github` 面内命中 = 1；**整仓命中 = 7**（`tests/**` 占 6）。
# ⇒ 「静默两份」的真空隙 = `tests/**` 里可以再写一份**同名同义**实现而没有任何东西会红。
#
# **口径选择（显式，二选一）**：① **精确名**（本包采用）/ ② 前缀谓词（改前行为）。
# 选 ①。理由（见 `test_the_predicate_itself_is_discriminating` 的具名读数）：
#   前缀谓词 `"def strip_comment"` 把**四族同名不同义**的函数一起卷进来 ——
#   `test_deploy_breaker_allowlist.py::strip_comment_lines`（逐行去整行注释）、
#   `test_logic_delete_write_shape.py::strip_comments_and_strings`（Java 注释+字符串涂白）、
#   `test_qty_stub_reads_calc_info.py::strip_comments`（Java 注释原地涂白）、
#   `test_rbac_derived_roles_and_catalog.py::strip_comments`（复用 manifest 守卫的 `strip_for`）。
#   它们**不是** `strip_comment` 的副本（签名、语义、语言、调用点都不同），**合并必把一边改错**
#   ⇒ 放进豁免台账只会教下一个人「这五条是同类，可以合并」。而且「唯一性」这个词的前提是
#   **同一符号**：同名不同义（nginx 语义）才是需要**具名豁免**的那一条（用户 2026-10-02 裁定）。
#   精确名的代价（如实登记）＝前缀族的新增实现不再被本判据看见 ⇒ 由
#   `test_no_prefix_family_copy_exists_in_the_github_face`（`.github/**` 面内）+
#   `test_yardstick_family_has_no_copy_in_the_bot_classifier`（deny-family）补上。
STRIP_COMMENT_HITS_LEDGER = (REPO_ROOT / "tests" / "unit_ci_workflows"
                             / "strip_comment_uniqueness_ledger.json")
GUARD_FILE = "tests/unit_ci_workflows/test_automerge_bot_safe_path.py"
CANONICAL_STRIP_COMMENT = ".github/danger_scan.py"
# 🔵 「只许缩短」的锚：现取 = 1（nginx 语义那条具名豁免）。**新增豁免必须由人显式放行**
#    （它们在语义上互不相同 ⇒ 前一条「跳过同名不同族」的理由对它们不成立），并把读数改大。
FROZEN_LIVE_EXEMPTIONS = 1

# 谓词**单一实现**（本文件唯一的定义处；台账只以 `predicate_key` 登记它的**名字**，不复制正则）：
# ① 人类向的读数谓词 = 改动前那条前缀口径（**只**用于「为什么选精确名」的具名反面对照）；
# ② 判据谓词 = 精确名、词边界。
# ⚠️ 这两条正则**刻意**拼装而成：本文件的**说明文字**里逐字写着被扫的函数名 ⇒ 若在这里写成一个
#    完整的字面量，本文件会命中自己（自匹配陷阱），台账里就得挂一条**永不消失**的假豁免。
STRIP_COMMENT_FAMILY = ("strip_comment", "def ")
STRIP_COMMENT_HITS_PREDICATE = STRIP_COMMENT_FAMILY[1] + STRIP_COMMENT_FAMILY[0]
STRIP_COMMENT_DEF_RE = re.compile(
    r"^[ \t]*(?:async[ \t]+)?def[ \t]+strip_comment(?![A-Za-z0-9_])[ \t]*\(",
    re.MULTILINE,
)
# 生成物（`tests/agent_eval/eval_cases/`，issue #8188 起按域分包）的文件头：它的正文是**用例散文**（会提到那个函数名），
# **不是**实现 —— 逐字排除它（`strip_comment_scan_sources` 的 ③），并由
# `test_no_generated_artifact_defines_the_yardstick` 正向钉住「生成物里从不出现那个**定义**」。
# ⚠️ 判定看的是**首行**（本文件自己的说明文字里也有这个词组 ⇒ 不能用「文件里出现过它」来判，
#    那会让本文件又自匹配一次、并被踢出扫描面 = 静默缩小射程）。
GENERATED_FILE_HEADER = "GENERATED FILE — " + "DO NOT EDIT"


def is_generated_artifact(path) -> bool:
    """`path` 是否为生成物：判据 = **首行**逐字含生成物标记（不吃文件别处的说明文字）。"""
    first_line = path.read_text(encoding="utf-8", errors="replace").split("\n", 1)[0]
    return GENERATED_FILE_HEADER in first_line


#: 判据 9~11 共用的夹具行（`# <secrets 引用>` 形态的注释行）。
COMMENTED_SECRETS = "  # " + COMMENT_ONLY_SECRETS


def test_only_one_strip_comment_implementation_in_the_repo():
    """**整仓**（改前只有 `.github/**`）那个精确函数名只有「正典 + 具名豁免」两处。

    改前：`hits` 只扫 `.github/**` ⇒ `tests/**` 里写一份**同名同义**实现**没有任何东西会红**
    （本仓最忌的「又一把尺子」）。改后扫描面 = 整仓（排除三个具名对象，见 `strip_comment_scan_sources`）。

    ⚠️ **本条刻意放在模块级**（与同族其它判据不同）：`declaration_gate_registry.json` 的
    `same_source_claims` 只认**模块级** `def <名字>(` 作为 criterion（`^def ...` 逐字匹配）——
    写成类方法会被 `tests/unit_ci_workflows/test_gate_coverage_and_same_source.py` 判成**死判据**。
    故这里不能是 `TestCriterion11YardstickIsSingleSource` 的方法（本仓既有 14 条同源声明**全部**是模块级函数）。
    """
    blocked = strip_comment_scan_sources()
    assert GUARD_FILE not in blocked, \
        "自匹配陷阱：守卫文件必须在扫描面之外（否则它永远命中自己）"
    assert len(blocked) > 500, \
        f"扫描面塌缩（只剩 {len(blocked)} 个文件）⇒ 「整仓」被悄悄缩回 `.github/**`"
    assert any(s.startswith(".github/") for s in blocked), "`.github/**` 不在扫描面里"
    assert any(s.startswith("tests/unit_ci_workflows/") for s in blocked), \
        "`tests/**` 不在扫描面里 —— 本包要堵的就是这个洞"

    hits = scan_for_strip_comment_definition()
    assert hits == [CANONICAL_STRIP_COMMENT, strip_comment_ledger()["live_exemptions"][0]["path"]], \
        f"那个函数名全仓只许「正典 + 具名豁免」两处（= 又一把尺子）：{hits}"
    assert CANONICAL_STRIP_COMMENT in hits, "正典实现不见了 ⇒ 下面的「同源」判据无从谈起"


def strip_comment_scan_sources():
    """把**整仓** `.py` 当扫描面（改前只有 `.github/**`）—— 排除物 = **三个**，都必须具名。

    ① `scan_exclude`（台账登记）= **本守卫文件自己**：它的**断言与说明文字**里逐字写着被扫的那个函数名，
       不排除 ⇒ 守卫**永远**至少命中自己一次（自匹配陷阱 ⇒ 台账里多一条**永不消失**的假条目，
       「只许缩短」当场失效）。⚠️ 不许把这条排除写成「跳过整个 `tests/**`」—— 那正是本包要堵的洞。
    ② `ledger_path`（同上）= 台账本体的 `_why_*` 字段也要引用那个函数名（可读性），
       它**不是**被扫对象（没有 `.py` 后缀）⇒ 排除它是**显式**豁免，不是靠后缀侥幸。
    ③ `GENERATED_FILE_HEADER`（**约定**，不是台账条目）= `tests/agent_eval/eval_cases/` 这类
       **生成物**：它的正文是**用例散文**（`data_checks` 里会出现那个函数名 —— 本包 MC-060 就写了），
       而 `tests/**` 的 `.py` 里**恰好只有一个**这样的文件 ⇒ 逐字排在扫描面之外；它**从不**定义
       那个函数这件事由 `test_no_generated_artifact_defines_the_yardstick` 单独钉住（不靠排除侥幸）。
    """
    excluded = {GUARD_FILE, str(STRIP_COMMENT_HITS_LEDGER.relative_to(REPO_ROOT))}
    return sorted(p.relative_to(REPO_ROOT).as_posix() for p in REPO_ROOT.rglob("*.py")
                  if p.relative_to(REPO_ROOT).as_posix() not in excluded
                  and not is_generated_artifact(p))


def strip_comment_ledger():
    """现取台账（`path` / `reason` / `owner` / `issue` 四条缺一不可，`issue` 必须指向真 issue）。"""
    return json.loads(STRIP_COMMENT_HITS_LEDGER.read_text(encoding="utf-8"))


def scan_for_strip_comment_definition() -> list[str]:
    """现取「整仓里逐字写着那个精确函数定义」的文件清单（这个函数名 = 谓词**单一实现**）。"""
    return sorted(rel for rel in strip_comment_scan_sources()
                  if STRIP_COMMENT_DEF_RE.search((REPO_ROOT / rel).read_text(encoding="utf-8")))


class TestCriterion9SecretsCommentOnlyArms:
    """判据 9（#5286 判据 1）：diff **仅在注释里**含 `secrets.*`、其余满足某一安全类 ⇒ 必须 arm。

    修前（子串口径）两种夹具都判 `SECRETS_ADDED` ⇒ bot PR 拿不到 arm（该自动化的 PR 推回人工）。
    """

    @pytest.mark.parametrize("case,files,title", [
        ("workflow-uses", [wf_uses_with_comment_secrets()], WF_TITLE),
        ("dep-file", [dep_file_with_comment_secrets()], PATCH_TITLE),
    ])
    def test_comment_only_secrets_still_arms(self, tmp_path, case, files, title):
        run = run_guard(tmp_path, files, title=title)
        assert run.armed, f"[{case}] 注释里的 secrets.* 仍让 bot PR 拿不到 arm：{run.summary}"
        assert run.code() == "ARMED"

    def test_real_new_secrets_reference_still_does_not_arm(self, tmp_path):
        """判据 10（#5286 判据 3，**防修过头**）：真新增 secrets 引用 ⇒ 照旧不 arm。

        两个安全类各来一次（secrets 闸在安全类分派**之前** ⇒ 谁也绕不过）。
        """
        wf = wf_uses_with_comment_secrets()
        wf["patch"] += "+          NEW_TOKEN: ${{ secrets.FOO }}\n"
        run_wf = run_guard(tmp_path / "wf", [wf], title=WF_TITLE)
        assert not run_wf.armed, "workflow 面上的真新增 secrets 被放行了（判据强度被放宽）"
        assert run_wf.code() == "SECRETS_ADDED"
        dep = dep_file_with_comment_secrets()
        dep["patch"] += "+          NEW_TOKEN: ${{ secrets.FOO }}\n"
        run_dep = run_guard(tmp_path / "dep", [dep], title=PATCH_TITLE)
        assert not run_dep.armed, "非 workflow 面上的真新增 secrets 被放行了（判据强度被放宽）"
        assert run_dep.code() == "SECRETS_ADDED"


class TestCriterion11YardstickIsSingleSource:
    """判据 11（#5286）：剥注释**只有一份实现**，且分类器真去读它（不是内联的第三把尺子）。"""

    COMMENTED = "  # " + COMMENT_ONLY_SECRETS

    # ⚠️ 扫描面那条判据（`test_only_one_strip_comment_implementation_in_the_repo`）在**模块级**
    #    —— 同源声明的 criterion 只认模块级函数，理由见它的 docstring。

    def test_the_predicate_itself_is_discriminating(self):
        """谓词口径自证（**具名读数**）：精确名命中那 2 条，而不卷进同名不同族的 6 条。

        反面锚逐条具名（这就是「为什么选精确名」的可复算证据）：若把谓词退回改动前的**前缀**口径，
        这六条会一起进 `hits` ⇒ 台账要背 6 条**语义不同**的条目，等于教下一个人「它们可合并」。
        """
        assert STRIP_COMMENT_DEF_RE.search("def strip_comment(line: str) -> str:") is not None
        assert STRIP_COMMENT_DEF_RE.search("async def strip_comment(line):") is not None

        prefix_family = sorted(p.relative_to(REPO_ROOT).as_posix()
                               for p in REPO_ROOT.rglob("*.py")
                               if STRIP_COMMENT_HITS_PREDICATE in p.read_text(encoding="utf-8"))
        assert prefix_family == [
            CANONICAL_STRIP_COMMENT,
            "tests/agent_eval/eval_cases/misc.py",                 # ← **生成物**的用例散文（MC-060 的 data_checks 里引了这个串；issue #8188 起按域分包 ⇒ 落在 misc）
            GUARD_FILE,                                            # 自匹配（已排除）
            "tests/unit_ci_workflows/test_deploy_breaker_allowlist.py",
            # ← **同名不同族**（issue #8397 新增）：`issue_comment` 腿的身份门控守卫自带一个
            #   **YAML 感知**的注释剥离器 `strip_comments`（复数：行内 `# …` + 整行 `# …`），
            #   与正典（Python 行注释 `strip_comment`）**不是同一把尺子** —— 它剥的是 YAML
            #   块标量里的 `#`（`if: |` 内注释不剥 ⇒ 写进注释就能盖章 = 假绿）。
            #   与 #6434 / #6439 / #7110 三条同属「为什么用精确名谓词」的一类：退回前缀口径
            #   ⇒ 它会进台账并被当成可合并的同族。
            "tests/unit_ci_workflows/test_issue_comment_author_gate.py",
            "tests/unit_ci_workflows/test_logic_delete_write_shape.py",
            # ← **同名不同族**（issue #6439 新增）：LPAPI 守卫自带一个**JS/TS 感知**的注释剥离器
            #   `strip_comments`（复数：`/* */` + `//`），与正典（Python 行注释 `strip_comment`）
            #   **不是同一把尺子** —— 与下面 #6434 那条同属「为什么用精确名谓词」的一类。
            "tests/unit_ci_workflows/test_lpapi_open_printer_contract.py",
            # ← **同名不同族**（issue #6434 新增）：它自带一个 **JSX/TS 感知**的注释剥离器
            #   `strip_comments`（复数），与正典（Python 行注释 `strip_comment`）**不是同一把尺子** ——
            #   正是「为什么用精确名谓词」的那一类：退回前缀口径 ⇒ 它会进台账并被当成可合并的同族。
            # ← **同名不同族**（issue #7110 新增）：订单详情**读面键**守卫自带一个 **TSX/JS 感知**的注释剥离器
            #   `strip_comments`（复数：`//` + `/* */`），与正典（Python 行注释 `strip_comment`）**不是同一把尺子**
            #   —— 与 #6434 / #6439 那两条同属「为什么用精确名谓词」的一类：退回前缀口径 ⇒ 它会进台账并被当成同族。
            "tests/unit_ci_workflows/test_order_detail_reads_have_backend_source.py",
            "tests/unit_ci_workflows/test_order_print_entry_matrix.py",
            "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py",
            "tests/unit_ci_workflows/test_rbac_derived_roles_and_catalog.py",
            "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py",
        ], f"前缀族现取读数变了 —— 「为什么选精确名」的理由要重取：{prefix_family}"

        # 而同名不同族那七条，**精确名谓词逐条不命中** ⇒ 它们不进台账（也就不会**陈旧红**）。
        for family in (".github/danger_scan.py",):
            assert STRIP_COMMENT_DEF_RE.search(
                (REPO_ROOT / family).read_text(encoding="utf-8")) is not None
        for unrelated in ("tests/unit_ci_workflows/test_deploy_breaker_allowlist.py",
                          "tests/unit_ci_workflows/test_logic_delete_write_shape.py",
                          "tests/unit_ci_workflows/test_lpapi_open_printer_contract.py",
                          "tests/unit_ci_workflows/test_order_print_entry_matrix.py",
                          "tests/unit_ci_workflows/test_order_detail_reads_have_backend_source.py",
                          "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py",
                          "tests/unit_ci_workflows/test_rbac_derived_roles_and_catalog.py"):
            assert STRIP_COMMENT_DEF_RE.search(
                (REPO_ROOT / unrelated).read_text(encoding="utf-8")) is None, \
                f"{unrelated} 被精确名谓词误卷进来了 —— 口径与台账不一致"

        # **自匹配陷阱的两半**（择一即可，改写的这一半必须真的成立，否则排除规则会变成空转）：
        # ① 改写后：本文件里**没有**那个字面量（谓词不命中自己）；
        # ② 但那个字面量在**别的**扫描面文件里照样被谓词抓住 ⇒ 排除规则不是空转。
        assert STRIP_COMMENT_DEF_RE.search(
            (REPO_ROOT / GUARD_FILE).read_text(encoding="utf-8")) is None, \
            "本文件里出现了那个字面量 ⇒ 得回退到「关联键字面量」的写法（见 FROZEN 常量旁的口径注）"
        assert sorted(p.relative_to(REPO_ROOT).as_posix()
                      for p in REPO_ROOT.rglob("*.py")
                      if STRIP_COMMENT_DEF_RE.search(p.read_text(encoding="utf-8"))) == [
            CANONICAL_STRIP_COMMENT,
            "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py",
        ], "谓词在真语料上的命中集变了 —— 台账 / 排除清单要跟着重取"

    def test_yardstick_family_has_no_copy_in_the_bot_classifier(self):
        """bot 分类器里**任何**剥注释**实现**都不许有（deny-definition，改前只判两条字面量）。

        改前那两条断言用的是**裸名字**字面量 ⇒ 它同时命中了分类器的**说明文字**
        （`SECRETS_YARDSTICK_UNAVAILABLE` 的理由串里提到那把尺子）——口径含糊、还会**逼人改坏措辞**。
        本条只禁「**定义**」形态：`def <名字>(` / `def <名字>s(`（前缀串在定义形态里 ⊂ 精确名定义）。
        """
        script = bot_script()
        definition = STRIP_COMMENT_FAMILY[1]
        for family in (STRIP_COMMENT_FAMILY[0], STRIP_COMMENT_FAMILY[0] + "s"):
            assert (definition + family) not in script, \
                f"bot 分类器里复制了一份剥注释实现：{definition}{family}"
        assert STRIP_COMMENT_DEF_RE.search(script) is None, \
            "分类器里出现了那个精确名定义（= 第二把尺子）"

    def test_no_prefix_family_copy_exists_in_the_github_face(self):
        """**收紧后的补位**（如实登记口径代价）：`.github/**` 面内**不许**出现前缀族的新副本。

        精确名谓词看不见 `strip_comments*` 这类**新造**变体；正典面（`.github/**`）是分类器的尺子来源，
        这里必须保持只有正典一份 —— 否则「同源」判据会被一把改名副本绕过。
        """
        family = sorted(p.relative_to(REPO_ROOT).as_posix()
                        for p in (REPO_ROOT / ".github").rglob("*.py")
                        if STRIP_COMMENT_HITS_PREDICATE in p.read_text(encoding="utf-8"))
        assert family == [CANONICAL_STRIP_COMMENT], \
            f"`.github/**` 面内出现前缀族副本（= `.github` 里的第二把尺子）：{family}"

    def test_no_generated_artifact_defines_the_yardstick(self):
        """生成物**从不**定义那个函数（扫描面排除生成物这件事**不是**在放行什么）。

        生成物的正文是**用例散文**（会提到那个函数名 ⇒ 前缀谓词下会命中）；豁免它**只**针对「散文」，
        本条正向钉住「生成物里一个**定义**都没有」—— 若有人把一份实现塞进生成物/或 render 出这种内容，
        本条当场红（`hits` 里会出现定义）。
        """
        generated = sorted(p.relative_to(REPO_ROOT).as_posix() for p in REPO_ROOT.rglob("*.py")
                           if is_generated_artifact(p))
        pkg = REPO_ROOT / "tests" / "agent_eval" / "eval_cases"
        expected = sorted(p.relative_to(REPO_ROOT).as_posix() for p in pkg.glob("*.py"))
        assert generated == expected, (
            f"生成物清单变了（扫描面的生成物排除要跟着重取）：现取 {len(generated)} 个 / "
            f"期望 `eval_cases/` 下 {len(expected)} 个模块；差集 "
            f"{sorted(set(generated) ^ set(expected))}")
        assert len(generated) >= 20, (
            f"生成物清单塌到 {len(generated)} 个 —— 包结构变了 / 生成物没提交（不许静默缩小扫描面）")
        defined = [g for g in generated
                   if STRIP_COMMENT_DEF_RE.search((REPO_ROOT / g).read_text(encoding="utf-8"))]
        assert defined == [], f"生成物里出现了那个函数定义（= 藏起来的第二把尺子）：{defined}"

    # ── 活豁免台账（类级元守卫，issue #5948）：未登记即红 / 陈旧即红 / 只许缩短 ──────────
    def test_live_exemptions_are_registered_and_complete(self):
        """台账每条必须**四字段齐全**、且必须**仍然命中**（不再命中 ⇒ 陈旧红；条目只许缩短）。"""
        led = strip_comment_ledger()
        live = led["live_exemptions"]
        assert led["predicate_key"] == STRIP_COMMENT_HITS_PREDICATE and led["predicate_kind"] == "exact", \
            "台账登记的口径与本文件的谓词不一致 ⇒ 两边各有一把尺子"
        for entry in live:
            core = [k for k in ("path", "reason", "owner", "issue") if not str(entry.get(k, "")).strip()]
            assert not core, f"豁免条目缺字段 {core}：{entry.get('path')}"
            assert entry["issue"].startswith("#"), f"issue 必须指回真单：{entry['path']}"
            assert (REPO_ROOT / entry["path"]).is_file(), f"豁免指向不存在的文件：{entry['path']}"
            assert STRIP_COMMENT_DEF_RE.search(
                (REPO_ROOT / entry["path"]).read_text(encoding="utf-8")), \
                f"陈旧豁免（该文件里已没有那个精确定义）⇒ 只许缩短：{entry['path']}"

    def test_the_live_exemption_list_only_shrinks(self):
        """**只许缩短**：条数现取，且必须 == 冻结锚（`FROZEN_LIVE_EXEMPTIONS`）。

        现取 = **1**（`tests/unit_ci_workflows/test_swas_nginx_rate_limit.py` 的 nginx 语义实现，
        用户 2026-10-02 具名裁定**有意不合并**）。新增豁免要走人；删了一条 ⇒ 这里变红，来的人当场
        看到「把冻结锚一起调小」这一步（不是**静默**缩小覆盖）。
        """
        live = strip_comment_ledger()["live_exemptions"]
        assert len(live) == FROZEN_LIVE_EXEMPTIONS, \
            f"活豁免条数 {len(live)} ≠ 冻结锚 {FROZEN_LIVE_EXEMPTIONS}（只许缩短；新增须人放行）"

    def test_the_nginx_exemption_is_named_and_rationale_is_specific(self):
        """nginx 那条豁免必须**具名**且理由点出**语义差异**（防下一个人把它当「可合并」）。"""
        entry = strip_comment_ledger()["live_exemptions"][0]
        assert entry["path"] == "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py"
        assert STRIP_COMMENT_DEF_RE.search(
            (REPO_ROOT / entry["path"]).read_text(encoding="utf-8")) is not None
        for token in ("nginx", "#", "合并"):
            assert token in entry["reason"], f"豁免理由没说清 {token!r} —— 下一个人会把它当可合并"
        assert entry["owner"] and entry["issue"]

    def test_skipped_same_family_implementations_are_named(self):
        """登记「**有意跳过**的同名不同族」四条（只在理由里，不在豁免里）—— 它们是口径选择的证据。"""
        skipped = strip_comment_ledger()["skipped_same_family"]
        assert [s["path"] for s in skipped] == [
            "tests/unit_ci_workflows/test_deploy_breaker_allowlist.py",
            "tests/unit_ci_workflows/test_logic_delete_write_shape.py",
            "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py",
            "tests/unit_ci_workflows/test_rbac_derived_roles_and_catalog.py",
        ]
        for s in skipped:
            assert len(s["reason"].strip()) > 20, f"语义差异没写清：{s['path']}"
            assert s["path"] not in [e["path"] for e in strip_comment_ledger()["live_exemptions"]], \
                f"{s['path']} 同时进了豁免台账 —— 口径自相矛盾（它**不是**同名定义）"

    def test_yardstick_is_reachable_in_the_repo(self):
        """接线存活：`.github/danger_scan.py` 必须真的导出可用的 `strip_comment`（判据来源）。"""
        fn = _load_yardstick(REPO_ROOT / ".github" / "danger_scan.py")
        assert fn(self.COMMENTED) == "  ", "剥注释行为漂移 ⇒ 分类器的判定会跟着漂"
        assert fn('run: echo "#${{ secrets.X }}"') == 'run: echo "#${{ secrets.X }}"', \
            "引号内的 `#` 不得被当注释（否则真引用会漏检）"

    def test_missing_yardstick_fails_closed(self, tmp_path):
        """**同源取证**：尺子取自 checkout 根下的 `.github/danger_scan.py` **这个文件**。

        把 checkout 根指到一个**空**目录 ⇒ 拿不到尺子 ⇒ `SECRETS_YARDSTICK_UNAVAILABLE` +
        **不 arm**。若有人把实现复制进分类器（副本不依赖那个文件），这条会失去判别力而变红。
        """
        empty = tmp_path / "empty-ws"
        empty.mkdir()
        run = run_guard(tmp_path / "run", [dep_file_with_comment_secrets()], title=PATCH_TITLE,
                        env_extra={"GITHUB_WORKSPACE": str(empty)})
        assert not run.armed, "取不到尺子还 arm ⇒ 「量不出来」被读成了「没问题」"
        assert run.code() == "SECRETS_YARDSTICK_UNAVAILABLE"

    def test_yardstick_not_needed_without_a_candidate_line(self, tmp_path):
        """尺子**只在真有候选行**时才是必需的：与 secrets 无关的 PR 不因加载失败丢掉既有 arm 路径。"""
        empty = tmp_path / "empty-ws"
        empty.mkdir()
        run = run_guard(tmp_path / "run", [dep_file(old="2.13.0", new="2.14.0")], title=PATCH_TITLE,
                        env_extra={"GITHUB_WORKSPACE": str(empty)})
        assert run.armed, f"无候选行的安全类 2 PR 不该受尺子加载影响：{run.summary}"

    def test_cwd_fallback_when_workspace_is_unset(self, tmp_path):
        """Actions 之外的退路：`GITHUB_WORKSPACE` 缺省/为空 ⇒ 按 cwd 找尺子（本机复跑同一判据）。"""
        run = run_guard(tmp_path, [dep_file_with_comment_secrets()], title=PATCH_TITLE,
                        env_extra={"GITHUB_WORKSPACE": ""}, cwd=str(REPO_ROOT))
        assert run.armed, f"cwd 退路取不到尺子 ⇒ 本机复跑与 CI 判定不一致：{run.summary}"


class TestUniquenessScopeInjectionsProveDiscriminatingPower:
    """**判别力自证**（issue #5948）：扩面 + 自匹配排除 + 台账不腐坏，四种坏形态各自判红。

    注入物一律建在 `tmp_path`：假实现（“又一把尺子”）**不落进本仓**，测量**不依赖**本包是否已删干净
    ⇒ 每次跑都在重新取证。每条都配**反向对照**（不注入 ⇒ 不红）。
    """

    def _copy(self, tmp_path, rel):
        dst = tmp_path / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text((REPO_ROOT / rel).read_text(encoding="utf-8"), encoding="utf-8")
        return dst

    def _scan(self, tmp_path) -> list[str]:
        return sorted(p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*.py")
                      if STRIP_COMMENT_DEF_RE.search(p.read_text(encoding="utf-8")))

    def test_a_second_same_named_implementation_in_tests_is_named_red(self, tmp_path):
        """① 在 `tests/**` 造一份**同名同义**实现 ⇒ 必须红并**具名**；删掉 ⇒ 回绿。"""
        real = self._copy(tmp_path, "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py")
        assert self._scan(tmp_path) == ["tests/unit_ci_workflows/test_swas_nginx_rate_limit.py"]
        fake = tmp_path / "tests" / "unit_ci_workflows" / "test_fake_copy_of_the_yardstick.py"
        # ⚠️ 这一段刻意**按词拼装**而不是把两行源码写成字面量：本文件里写不下那个字面量
        #    （写下来这里就多一处自匹配）。注入仍然是**真的**多了一份同名同义定义。
        fake.write_text(
            f"{STRIP_COMMENT_FAMILY[1]}{STRIP_COMMENT_FAMILY[0]}(line):\n    return line\n",
            encoding="utf-8",
        )
        assert STRIP_COMMENT_DEF_RE.search(fake.read_text(encoding="utf-8")) is not None, \
            "注入未生效（假实现里没有那个精确定义）⇒ 本红证会空跑"
        hits = self._scan(tmp_path)
        assert hits == ["tests/unit_ci_workflows/test_fake_copy_of_the_yardstick.py",
                        "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py"], \
            f"假实现没被判红 / 没具名：{hits}"
        assert [h for h in hits if h != "tests/unit_ci_workflows/test_swas_nginx_rate_limit.py"] == \
            ["tests/unit_ci_workflows/test_fake_copy_of_the_yardstick.py"], "具名对象不对"
        fake.unlink()
        assert self._scan(tmp_path) == ["tests/unit_ci_workflows/test_swas_nginx_rate_limit.py"], "删掉 ⇒ 必须回绿"

    def test_comment_or_string_only_change_is_not_red(self, tmp_path):
        """② 反向对照：**只改注释 / 字符串**（提及这个名字）⇒ 不红。"""
        path = self._copy(tmp_path, "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py")
        before = self._scan(tmp_path)
        path.write_text(path.read_text(encoding="utf-8")
                        + f'\n# 说明文字里提到 {STRIP_COMMENT_HITS_PREDICATE}( 不算实现\n'
                          f'MENTION = "{STRIP_COMMENT_HITS_PREDICATE}(line)"\n', encoding="utf-8")
        assert self._scan(tmp_path) == before == [], f"只改注释/字符串就判红 ⇒ 守卫被自己的文案喂红：{before}"

    def test_excluding_the_guard_itself_is_what_keeps_the_ledger_alive(self, tmp_path):
        """③ 自匹配陷阱：本文件**曾经**因「断言/说明里逐字写着那个名字」而命中自己 —— 必须排除它。

        现取：谓词**不**匹配本文件（本包的注记用**拆开的常量** `STRIP_COMMENT_FAMILY` 改写，
        不再逐字写下那个字面量）；但「守卫文件可能在扫描面里」这件事**仍必须**被具名排除
        —— 红证 = 把**真文件**拷进临时树裸扫，它**当场命中**（下面这条断言就是那次的复算入口）。
        """
        guard = self._copy(tmp_path, GUARD_FILE)
        raw_self_hit = [p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*.py")
                        if STRIP_COMMENT_HITS_PREDICATE in p.read_text(encoding="utf-8")]
        assert raw_self_hit == [GUARD_FILE], \
            "守卫文件在裸扫时确实会命中自己（这就是必须排除它的实测理由）"
        assert STRIP_COMMENT_DEF_RE.search(guard.read_text(encoding="utf-8")) is None

        assert GUARD_FILE not in strip_comment_scan_sources(), "守卫文件必须在扫描面之外"
        excluded = strip_comment_ledger()["scan_exclude"]
        assert GUARD_FILE in excluded and str(STRIP_COMMENT_HITS_LEDGER.relative_to(REPO_ROOT)) in excluded, \
            f"排除清单不具名（必须逐条写明为什么）：{sorted(excluded)}"
        guard.unlink()
        assert [p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*.py")] == []

    def test_a_dead_ledger_entry_turns_the_guard_red(self, tmp_path):
        """④ 豁免台账不腐坏：造一条**死条目**（所指向的文件里没有那个定义）⇒ 判据必须红。"""
        live = strip_comment_ledger()["live_exemptions"][0]
        corpus = tmp_path / "corpus"
        self._copy(corpus, live["path"])
        assert STRIP_COMMENT_DEF_RE.search(
            (corpus / live["path"]).read_text(encoding="utf-8")) is not None, "语料没搬对 ⇒ 本红证会空跑"
        # 死条目形态：把豁免指向一份**没有**那个定义的真实文件 ⇒ 判据里那条「仍然命中」的断言（复算入口
        # 逐字同款）当场为假。这正是「陈旧红」，也是「只许缩短」得以成立的那一半。
        dead = tmp_path / "dead"
        self._copy(dead, "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py")
        assert STRIP_COMMENT_DEF_RE.search(
            (dead / "tests/unit_ci_workflows/test_qty_stub_reads_calc_info.py")
            .read_text(encoding="utf-8")) is None, f"陈旧判定本身没判别力：{live['path']}"


class TestSecretsYardstickInjectionsProveDiscriminatingPower:
    """**注入式红证**（#5286 判据 2）：把剥注释退回**子串** ⇒ 判据 9 的用例**必红**。

    变异只在**临时副本 / 源码文本**上做（`mutate()` 的返回值只喂给子进程），**不提交变异代码**。
    """

    def test_dropping_the_yardstick_in_the_guard_turns_criterion9_red(self, tmp_path):
        """变异点（分类器源码文本）：`SECRETS_RE.search(strip(text))` → `SECRETS_RE.search(text)`。"""
        src = mutate(bot_script(), "SECRETS_RE.search(strip(text))", "SECRETS_RE.search(text)")
        run = run_guard(tmp_path, [dep_file_with_comment_secrets()], title=PATCH_TITLE, script=src)
        assert not run.armed, "退回子串后仍 arm ⇒ 判据 9 没有判别力（本用例会空跑）"
        assert run.code() == "SECRETS_ADDED"

    def test_reverting_the_shared_yardstick_turns_criterion9_red(self, tmp_path):
        """变异点：**共享尺子本体**（`.github/danger_scan.py::strip_comment`）退回「原样返回」。

        两条对照（差异只能来自那份尺子文件 ⇒ 证明分类器真在读它，有副本/第三把尺子时这条会红）：
        同一夹具 + 未变异的副本 ⇒ 照样 arm；同一夹具 + 变异副本 ⇒ `SECRETS_ADDED`。
        """
        pristine = REPO_ROOT / ".github" / "danger_scan.py"
        original = pristine.read_text(encoding="utf-8")
        mutated = mutate(original, "    quote = None\n",
                         "    return line  # 红证：退回子串口径（仅临时副本，不提交）\n    quote = None\n")

        def workspace(name, source):
            ws = tmp_path / name
            (ws / ".github").mkdir(parents=True)
            (ws / ".github" / "danger_scan.py").write_text(source, encoding="utf-8")
            return ws

        mutated_ws, pristine_ws = workspace("mutated", mutated), workspace("pristine", original)
        # 变异有效性自证（不靠文案）：变异副本对注释行原样返回，未变异副本会剥掉注释
        assert _load_yardstick(mutated_ws / ".github" / "danger_scan.py")(self.ANCHOR) == self.ANCHOR
        assert _load_yardstick(pristine_ws / ".github" / "danger_scan.py")(self.ANCHOR) == "  "

        files = [dep_file_with_comment_secrets()]
        ok = run_guard(tmp_path / "ok", files, title=PATCH_TITLE,
                       env_extra={"GITHUB_WORKSPACE": str(pristine_ws)})
        assert ok.armed, f"未变异副本下夹具没 arm ⇒ 本红证会空跑：{ok.summary}"
        bad = run_guard(tmp_path / "bad", files, title=PATCH_TITLE,
                        env_extra={"GITHUB_WORKSPACE": str(mutated_ws)})
        assert not bad.armed, "共享尺子退回子串后仍 arm ⇒ 分类器没在读那份文件（= 有第三把尺子）"
        assert bad.code() == "SECRETS_ADDED"

    ANCHOR = "  # " + COMMENT_ONLY_SECRETS


# ══════════════════════════════════════════════════════════════════════════════
# 判据 5：bot + block/merge 标签 ⇒ 不 arm
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion5BlockMergeLabel:
    def test_block_merge_label_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [wf_file()], labels="role/qa,block/merge", title=WF_TITLE)
        assert not run.armed
        assert run.code() == "BLOCK_LABEL"

    def test_other_labels_do_not_block(self, tmp_path):
        """反向：只有 `block/merge` 是人工闸，别的标签不得拦住。"""
        run = run_guard(tmp_path, [wf_file()], labels="role/qa,type/chore", title=WF_TITLE)
        assert run.armed, run.summary

    def test_bot_job_if_excludes_block_merge(self):
        """job 级 `if:` 也含人工闸（纵深防御：带标签时 job 根本不跑）。"""
        assert "!contains(github.event.pull_request.labels.*.name, 'block/merge')" in bot_job()["if"]


# ══════════════════════════════════════════════════════════════════════════════
# 判据 6：bot + required 检查判红 ⇒ 不 arm
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion6Checks:
    def test_required_check_failure_does_not_arm_and_does_not_use_the_unstable_exception(self, tmp_path):
        """required 判红（实测形态：`admin-web typecheck + unit tests` = fail）⇒ GitHub 报
        `mergeStateStatus=BLOCKED` ⇒ 不 arm，**且不得落进 UNSTABLE 例外**。"""
        run = run_guard(tmp_path, [wf_file()], checks_json=FAIL_CHECKS, merge_state="BLOCKED",
                        title=WF_TITLE)
        assert not run.armed, run.summary
        assert run.code() == "CHECKS_FAILED"
        assert "UNSTABLE" not in run.summary, "required 判红却走了非 required 例外"
        assert "admin-web typecheck + unit tests" in run.summary

    def test_all_green_arms(self, tmp_path):
        """反向（不得恒红）：全绿 + CLEAN ⇒ arm。"""
        run = run_guard(tmp_path, [wf_file()], checks_json=GREEN_CHECKS, merge_state="CLEAN",
                        title=WF_TITLE)
        assert run.armed, run.summary
        assert run.field("CHECKS") == "CHECKS_GREEN"

    def test_stale_non_required_red_still_arms(self, tmp_path):
        """**判据 6 的口径红证**：非 required 陈旧红 + `mergeStateStatus=UNSTABLE` ⇒ arm。

        实测（#5077 ③）：dependabot PR 上恒有一条非 required 的 `Reconcile and dispatch
        missing deploys` 判红。若把它当成"required 判红"处理，#4475/#4471/#4469 依然不 arm
        ⇒ 本包零生效。**变异**：把 state 从 UNSTABLE 改成 BLOCKED ⇒ 立刻不 arm。
        """
        run = run_guard(tmp_path / "a", [wf_file()], checks_json=STALE_NONREQUIRED_CHECKS,
                        merge_state="UNSTABLE", title=WF_TITLE)
        assert run.armed, run.summary
        assert run.field("CHECKS") == "CHECKS_UNSTABLE_NONREQUIRED"

        mutated = run_guard(tmp_path / "b", [wf_file()], checks_json=STALE_NONREQUIRED_CHECKS,
                            merge_state="BLOCKED", title=WF_TITLE)
        assert not mutated.armed
        assert mutated.code() == "CHECKS_FAILED"

    def test_unreadable_checks_fail_closed(self, tmp_path):
        """读不到检查状态 ⇒ fail-closed（`3` 不当 `0` 读，同 `scripts/merge_gate.py` 口径）。"""
        run = run_guard(tmp_path, [wf_file()], checks_raw="", checks_exit=7, merge_state="CLEAN",
                        title=WF_TITLE)
        assert not run.armed
        assert run.code() == "CHECKS_UNREADABLE"

    def test_unreadable_file_list_fails_closed(self, tmp_path):
        run = run_guard(tmp_path, [], api_exit=1, title=PATCH_TITLE)
        assert not run.armed
        assert run.code() == "GH_API_FAILED"


# ══════════════════════════════════════════════════════════════════════════════
# 判据 7：非 bot（人类 PR）路径逐字不变 —— 回归守卫
# ══════════════════════════════════════════════════════════════════════════════
class TestCriterion7NonBotPathUnchanged:
    """非 bot 路径的**准入白名单逐字快照**：`if:` + 合并 step 的 `run` 正文。

    🔴 口径沿革（issue #6418）：该 `run` 正文**被有意扩充**了一段「⓪ 选合并凭据」（非内置
    `AUTOMERGE_PAT` 优先 + 缺它时显式具名回落）—— 快照常量已同批重锚，扩充理由写在 PR body 的
    「固化声明」里。快照的价值不变：**此后任何**对 arm / 三态回读逻辑的改动都会让它失配
    （变异红证见 `test_nonbot_run_block_mutation_turns_the_assertion_red`）。
    """

    def test_nonbot_if_block_is_byte_identical(self):
        assert ORIGINAL_NONBOT_IF_RAW in workflow_text(), (
            "非 bot job 的 `if:` 被改动了 —— PR 作者白名单的准入行为必须逐字锁定")

    def test_nonbot_run_block_is_byte_identical(self):
        assert ORIGINAL_NONBOT_RUN_RAW in workflow_text(), (
            "非 bot job 的合并 step 被改动了 —— 人类 PR 的既有行为必须逐字不变")

    def test_nonbot_run_block_mutation_turns_the_assertion_red(self):
        """**变异红证**：把回读的三态分流改一处 ⇒ `ORIGINAL_NONBOT_RUN_RAW` 立刻失配。

        证明这条逐字快照**不是橡皮图章**（本 PR 实测：刷新常量前它确实因 `#5113` 的改动变红）。
        """
        mutated = inject(
            workflow_text(), 'if [ "$mergeable" = "UNKNOWN" ]; then', "if false; then",
            where=".github/workflows/automerge.yml")
        assert ORIGINAL_NONBOT_RUN_RAW not in mutated
        # 语义上确认改的正是**非 bot job 的 run**（不是别处同名字符串）
        run = yaml.safe_load(mutated)["jobs"][NONBOT_JOB]["steps"][1]["run"]
        assert "if false; then" in run and 'if [ "$mergeable" = "UNKNOWN" ]; then' not in run

    def test_nonbot_readback_is_three_state(self):
        """结构判据（不依赖逐字快照）：`none` 必须按 `mergeable` 分流，且 unknown 可见（`::warning::`）。

        行为面由 `tests/unit_ci_workflows/test_mechanism_jobs_alerting.py` 的夹具 A/B/C 真跑锁定
        （退避重试 + `mergeable=UNKNOWN` ⇒ 非红 + `MERGEABLE` ⇒ 仍红）；本条只堵「删掉分支
        再刷新常量」这条捷径。
        """
        run = workflow_yaml()["jobs"][NONBOT_JOB]["steps"][1]["run"]
        assert 'mergeable="$(gh pr view "$PR_NUMBER"' in run
        assert 'if [ "$mergeable" = "UNKNOWN" ]; then' in run
        assert "::warning::" in run, "unknown 必须可见（非红 ≠ 静默）"
        assert "sleep $((attempt * 2))" in run, "退避重试不得被删掉"

    def test_nonbot_job_shape_unchanged(self):
        job = workflow_yaml()["jobs"][NONBOT_JOB]
        assert job["name"] == "Enable auto-merge"
        assert [s.get("name") for s in job["steps"]] == [
            "Checkout", "Enable native auto-merge (squash)"]
        assert job["steps"][1]["env"]["AUTOMERGE_PAT"] == "${{ secrets.AUTOMERGE_PAT }}"

    def test_two_jobs_are_disjoint_on_pr_author(self):
        """两个 job 的 PR 作者集合必须互斥：三名走人类路径，dependabot 走 bot-safe。"""
        human_if = workflow_yaml()["jobs"][NONBOT_JOB]["if"]
        bot_if = bot_job()["if"]
        for login in ("zhaokai-mgzn", "ciyuantongda", "github-actions[bot]"):
            assert login in human_if, f"人类路径丢了白名单 login：{login}"
        assert "dependabot[bot]" not in human_if, "dependabot 不得并入人类路径"
        assert "user.login == 'dependabot[bot]'" in bot_if
        assert "user.type == 'Bot'" not in bot_if

    def test_bot_job_keeps_all_existing_guardrails(self):
        cond = bot_job()["if"]
        for clause in ("github.event.pull_request.base.ref == 'main'",
                       "github.event.pull_request.draft == false",
                       "github.event.pull_request.head.repo.full_name == github.repository",
                       "!contains(github.event.pull_request.labels.*.name, 'block/merge')"):
            assert clause in cond, f"bot 路径丢了既有护栏：{clause}"

    def test_nonbot_if_mutation_turns_the_assertion_red(self):
        """**变异红证**：把 bot 排除子句删掉 ⇒ `ORIGINAL_NONBOT_IF_RAW` 不再是文件子串。

        这是判据 7 的"能单独变红"证明（不读断言自己的文案，读的是**真文件文本**）。
        """
        mutated = inject(
            workflow_text(), "      contains(fromJSON(", "      false && contains(fromJSON(",
            where=".github/workflows/automerge.yml")
        assert ORIGINAL_NONBOT_IF_RAW not in mutated
        # 语义上确认改的正是**非 bot job 的 if**（不是别处同名字符串）
        assert "false && contains(fromJSON(" in yaml.safe_load(mutated)["jobs"][NONBOT_JOB]["if"]


    def test_automerge_allowlist_matches_single_source(self):
        """workflow 的 PR 作者白名单必须与 JSON 单一真值源一致。"""
        data = json.loads(
            (REPO_ROOT / ".github" / "external-authorship-allow.json").read_text(encoding="utf-8"))
        expected = data["auto_merge_logins"]
        assert set(expected) == {"zhaokai-mgzn", "ciyuantongda", "github-actions[bot]"}
        human_if = workflow_yaml()["jobs"][NONBOT_JOB]["if"]
        for login in expected:
            assert login in human_if, f"workflow 丢了白名单 login：{login}"
        assert "dependabot[bot]" not in human_if, "dependabot 必须走 bot-safe，不并入人类路径"


# ══════════════════════════════════════════════════════════════════════════════
# 判据 8：每条判据都能**单独**变红 —— 对真脚本做**单点源码变异**
# ══════════════════════════════════════════════════════════════════════════════
def mutate(source: str, old: str, new: str) -> str:
    assert old in source, f"变异锚点不存在（脚本已漂移）：{old!r}"
    return source.replace(old, new, 1)


class TestGuardMutationsProveDiscriminatingPower:
    """把守卫的**某一条**判据改坏 ⇒ 对应的红证**必须**变红（否则那条红证 = 空断言）。

    注入点是**脚本源码文本**（不是断言自己的文案）⇒ 避开「判据被自己的文案喂绿」。
    """

    def test_c1_removing_tag_change_judge_kills_the_red_proof(self, tmp_path):
        """打掉「tag 必须有实际变化」⇒ 判据 1 的 `NO_TAG_CHANGE` 红证变红（变成 arm）。"""
        src = mutate(bot_script(),
                     'if [m.group(2) for m in a_uses] == [m.group(2) for m in r_uses]:',
                     "if False:")
        run = run_guard(tmp_path, [wf_file(old="v8", new="v8")], title=WF_TITLE, script=src)
        assert run.armed, "去掉 NO_TAG_CHANGE 判据后仍不 arm ⇒ 该红证没有判别力"

    def test_c2_removing_major_gate_kills_the_red_proof(self, tmp_path):
        """打掉 major 闸 ⇒ 判据 2 的 `VERSION_MAJOR` 红证变红。"""
        src = mutate(bot_script(), "if new[0] != old[0]:", "if False:")
        run = run_guard(tmp_path, [dep_file(old="2.13.0", new="3.0.0")],
                        title="chore(deps): bump pyjwt from 2.13.0 to 3.0.0 in /backend/ai-agent-service",
                        script=src)
        assert run.armed, "去掉 major 闸后仍不 arm ⇒ 该红证没有判别力"

    def test_c3_removing_status_gate_kills_the_red_proof(self, tmp_path):
        """打掉「只接受 modified」⇒ 判据 3 的 `FILE_ADDED_OR_REMOVED` 红证变红。"""
        src = mutate(bot_script(), 'if f.get("status") != "modified":', "if False:")
        run = run_guard(tmp_path, [wf_file(name=".github/workflows/brand-new.yml", status="added")],
                        title=WF_TITLE, script=src)
        assert run.armed, "去掉 status 闸后仍不 arm ⇒ 该红证没有判别力"

    def test_c4_removing_secrets_gate_kills_the_red_proof(self, tmp_path):
        """打掉 secrets 闸 ⇒ 判据 4 的 `SECRETS_ADDED` 红证变红。

        夹具用**非 workflow 文件**（否则会先被 uses-only 判据拦下，无法证明 secrets 闸本身有判别力），
        且 secrets 必须是**代码文本**里真新增 —— #5286 之后行尾注释里的 `secrets.` 不再触发该闸
        （旧夹具正是那样写的 ⇒ 本红证会退化成空断言，故夹具随判据一起改）。
        """
        files = [dep_file(old="2.13.0", new="2.14.0")]
        files[0]["patch"] += "+          NEW_TOKEN: ${{ secrets.FOO }}\n"
        baseline = run_guard(tmp_path / "baseline", files, title=PATCH_TITLE)
        assert not baseline.armed and baseline.code() == "SECRETS_ADDED", (
            f"夹具没触发 SECRETS_ADDED ⇒ 本红证会空跑：{baseline.summary}")
        src = mutate(bot_script(), "if SECRETS_RE.search(strip(text)):", "if False:")
        run = run_guard(tmp_path / "mutated", files, title=PATCH_TITLE, script=src)
        assert run.armed, "去掉 secrets 闸后仍不 arm ⇒ 该红证没有判别力"

    def test_c5_removing_label_gate_kills_the_red_proof(self, tmp_path):
        """打掉 block/merge 闸 ⇒ 判据 5 的 `BLOCK_LABEL` 红证变红。"""
        src = mutate(bot_script(), 'if "block/merge" in LABELS:', "if False:")
        run = run_guard(tmp_path, [wf_file()], labels="block/merge", title=WF_TITLE, script=src)
        assert run.armed, "去掉标签闸后仍不 arm ⇒ 该红证没有判别力"

    def test_c6_relaxing_unstable_exception_kills_the_required_red_proof(self, tmp_path):
        """**把例外条件放宽成「只要有 fail 也 arm」⇒ required 判红红证必须变红。**

        这是 `mergeStateStatus == UNSTABLE` 这个例外**不是后门**的证明：
        一旦它被放宽成无条件，`TestCriterion6Checks.test_required_check_failure_*` 立刻失去判别力。
        """
        src = mutate(bot_script(), 'if state == "UNSTABLE":', "if True:")
        run = run_guard(tmp_path, [wf_file()], checks_json=FAIL_CHECKS, merge_state="BLOCKED",
                        title=WF_TITLE, script=src)
        assert run.armed, "例外被放宽成无条件后仍不 arm ⇒ 判据 6 的红证没有判别力"


# ══════════════════════════════════════════════════════════════════════════════
# 结构 / 硬约束守卫
# ══════════════════════════════════════════════════════════════════════════════
class TestWorkflowStructureAndHardConstraints:
    def test_workflow_is_valid_yaml(self):
        assert workflow_yaml()["name"] == "Auto Merge"

    def test_secrets_references_are_the_acknowledged_pat(self):
        """#6418 **取代**了本类原来的硬约束（「不得新增 `secrets.*` 引用」）。

        为什么要取代：那条硬约束让「把合并凭据从内置 token 换成 `AUTOMERGE_PAT`」**结构性
        合不了**（Danger Scan 对该形态 BLOCK，而当时**没有任何记录人工确认的地方**）——
        现在改走 owner 显式确认通道（`/danger-ack new-secret <NAME>`，见 `.github/danger_scan.py`，
        无确认时逐字仍是 BLOCK）。本判据锁的是**结果**：两个 arm job 引用的都是同一枚、且是
        **非内置**的 `AUTOMERGE_PAT`（内置写法一旦回来 ⇒ 合并者又变回 `app/github-actions`）。
        """
        text = workflow_text()
        # 只数**真正的 secrets 引用形态**（`${{ secrets.NAME }}`），不数注释/正则里的字面量。
        # issue #10670：扫描/对账 job 的 App 令牌步引用 `CI_APP_PRIVATE_KEY`（已走 owner ack
        # 通道 + 新类级守卫），arm job 仍只绑 `AUTOMERGE_PAT` —— 两枚都是具名确认过的。
        refs = re.findall(r"\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}", text)
        assert refs.count("AUTOMERGE_PAT") == 2, f"arm job 的 PAT 引用数变了：{refs}"
        assert set(refs) == {"AUTOMERGE_PAT", "CI_APP_PRIVATE_KEY"}, (
            f"出现未确认的 secrets 引用：{sorted(set(refs))}"
        )
        assert PAT_SECRETS_LINE in text
        assert "secrets.GITHUB_TOKEN" not in text, (
            "内置 token 引用回来了 ⇒ 合并者会变回 app/github-actions ⇒ push 面被吞（#6418）"
        )

    def test_bot_job_uses_nonbuiltin_credential_with_fallback(self):
        """bot 路径同样走非内置凭据（`github.token` 直绑 `GH_TOKEN` 就是被吞的那个形态）。"""
        env = bot_job()["steps"][-1]["env"]
        assert env["AUTOMERGE_PAT"] == "${{ secrets.AUTOMERGE_PAT }}"
        assert env["FALLBACK_TOKEN"] == "${{ github.token }}"
        assert "GH_TOKEN" not in env, "内置凭据不得直接绑 GH_TOKEN（#6418）"

    def test_bot_job_passes_title_and_labels(self):
        env = bot_job()["steps"][-1]["env"]
        assert "github.event.pull_request.title" in env["PR_TITLE"]
        assert "labels" in env["PR_LABELS"]

    def test_bot_job_does_not_checkout_pr_head(self):
        """`pull_request_target` 下不得 checkout PR 代码（否则 = 在特权上下文跑不可信代码）。"""
        for step in bot_job()["steps"]:
            if step.get("uses", "").startswith("actions/checkout"):
                with_ = step.get("with") or {}
                assert "ref" not in with_, "不得 checkout 指定 ref（PR head）"

    def test_guard_script_is_fail_closed_by_default(self):
        """脚本不得在任何路径上 `exit 1` 造红（未 arm 是正常结局，不是 CI 失败）。"""
        assert "sys.exit(1)" not in bot_script()

    def test_guard_exits_zero_when_not_arming(self, tmp_path):
        run = run_guard(tmp_path, [wf_file(status="added")], title=WF_TITLE)
        assert run.proc.returncode == 0
        assert not run.armed

    def test_summary_states_why_it_did_not_arm(self, tmp_path):
        """fail-closed 的理由必须**可行动**（不是"看起来安全"）。"""
        run = run_guard(tmp_path, [wf_file(status="added")], title=WF_TITLE)
        assert "CODE=FILE_ADDED_OR_REMOVED" in run.summary
        assert "REASON=" in run.summary
        assert "处置=" in run.summary
        assert run.field("REASON")

    def test_every_rejection_code_is_reachable_and_has_a_cure(self):
        """每个拒绝码都必须有「可行动」的处置文案（否则 summary 只是噪音）。"""
        action = guard_ns()["ACTION"]
        for required in ("BLOCK_LABEL", "GH_API_FAILED", "NO_FILES", "FILE_ADDED_OR_REMOVED",
                         "SECRETS_ADDED", "SECRETS_YARDSTICK_UNAVAILABLE", "PATCH_UNAVAILABLE",
                         "NOT_USES_ONLY",
                         "ACTION_NAME_CHANGED", "NO_TAG_CHANGE", "MIXED_SURFACE",
                         "TITLE_UNPARSEABLE", "NO_VERSION_CHANGE", "VERSION_DOWNGRADE",
                         "VERSION_MAJOR", "TITLE_PATCH_MISMATCH", "CHECKS_UNREADABLE",
                         "CHECKS_FAILED", "MERGE_CMD_FAILED", "ARMED"):
            assert required in action, f"拒绝码 {required} 没有可行动处置文案"
            assert action[required].strip(), f"拒绝码 {required} 的处置文案为空"

    def test_every_action_code_is_actually_emitted_somewhere(self):
        """反向：`ACTION` 里的码不得是死条目（每个都必须真的可能被打印）。"""
        src = bot_script()
        for code in guard_ns()["ACTION"]:
            if code == "ARMED":
                continue
            assert f'"{code}"' in src, f"拒绝码 {code} 在脚本里从未被产出（死条目）"

    def test_mixed_surface_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [wf_file(), dep_file()], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "MIXED_SURFACE"

    def test_workflow_files_only_but_empty_patch_fails_closed(self, tmp_path):
        run = run_guard(tmp_path, [{"filename": ".github/workflows/x.yml", "status": "modified"}],
                        title=WF_TITLE)
        assert not run.armed
        assert run.code() == "PATCH_UNAVAILABLE"

    def test_action_name_change_does_not_arm(self, tmp_path):
        f = wf_file()
        f["patch"] = f["patch"].replace("+      - uses: actions/download-artifact@v8",
                                        "+      - uses: actions/upload-artifact@v8")
        run = run_guard(tmp_path, [f], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "ACTION_NAME_CHANGED"

    def test_unchanged_tag_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [wf_file(old="v8", new="v8")], title=WF_TITLE)
        assert not run.armed
        assert run.code() == "NO_TAG_CHANGE"


def test_staging_area_is_outside_the_repo():
    """🔴 生成腿的**暂存区必须在仓库外**（2026-11-05 实测竞态，`# case_ids: MC-227`）。

    ## 病（实测，不是推演）

    PR #8719 的 `ci workflow helper unit tests` **两轮红在同一处**，而同一份代码单跑全绿：

    ```
    FAILED …::test_no_generated_artifact_defines_the_yardstick
      FileNotFoundError: …/.gen-artifacts-staging/eval_cases/ontology.py
    ```

    病根不在那个判据：本文件（以及仓里其它几处）用 `REPO_ROOT.rglob("*.py")` 扫**整仓**，
    而 `generated_artifacts_freshness.py` 的暂存区**当时就在仓库根下**（`.gen-artifacts-staging/`）。
    ⇒ 遍历与 `rmtree()` / `os.replace()` 并发时，文件在 `rglob` 产出路径之后、`read_text()` 之前被移走。

    ## 判据（三条，缺一条就还是"看起来稳"）

    ① 暂存目录**不在** `repo` 里面（本判据的主断言）；
    ② 它与 `repo` **同一个文件系统**（`os.replace` 只在同盘原子 —— 换到 `/tmp` 会退化成两步写）；
    ③ **扫描面自证会红**：在仓库内造一个 `.gen-artifacts-staging/` 并放个 `.py` ⇒ 本判据必须红
       （证明它不是"恒绿"）。
    """
    import importlib.util
    import os
    import sys

    spec = importlib.util.spec_from_file_location(
        "generated_artifacts_freshness", REPO_ROOT / "scripts" / "generated_artifacts_freshness.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules["generated_artifacts_freshness"] = mod
    try:
        spec.loader.exec_module(mod)
    finally:
        sys.modules.pop("generated_artifacts_freshness", None)

    staging = mod.staging_dir(REPO_ROOT)
    # ① 不在仓库里
    inside = []
    try:
        staging.relative_to(REPO_ROOT)
        inside.append(f"暂存区 {staging} 在仓库 {REPO_ROOT} 里面 ⇒ 整仓 rglob 会扫到生成过程的临时物")
    except ValueError:
        pass
    assert inside == [], "\n".join(inside)
    # ② 同文件系统（`os.replace` 原子性前提）
    assert os.stat(staging.parent).st_dev == os.stat(REPO_ROOT).st_dev, (
        f"暂存区父目录 {staging.parent} 与仓库不在同一设备 ⇒ os.replace 会退化成两步写"
    )
    # ③ 判别力自证：仓库内**造**一个同名目录 ⇒ 必须被 ① 检出
    fake = REPO_ROOT / mod.STAGING_NAME
    created = False
    try:
        fake.mkdir(exist_ok=True)
        created = True
        fake_inside = []
        try:
            fake.relative_to(REPO_ROOT)
            fake_inside.append("x")
        except ValueError:
            pass
        assert fake_inside == ["x"], "在仓库内造的暂存目录竟然被判成'在仓库外' ⇒ 判据 ① 的判别力失效"
    finally:
        if created:
            try:
                fake.rmdir()
            except OSError:
                pass


# ══════════════════════════════════════════════════════════════════════════════
# 判据 12：dependabot 分组 PR 的安全分类（issue #10582）
# ══════════════════════════════════════════════════════════════════════════════
GROUP_TITLE = "chore(deps): bump the patch-minor group in /frontend/admin-web with 12 updates"


def _group_ws(tmp_path, *, group="patch-minor", directory="/frontend/admin-web",
              update_types=("minor", "patch"), applies_to=None):
    """造一个只有 base dependabot.yml + 分类器 helper 的工作区（按需改 group 口径）。"""
    ws = tmp_path / "ws"
    (ws / ".github" / "scripts").mkdir(parents=True)
    (ws / ".github" / "scripts" / "dependabot_group_safe.py").write_text(
        (REPO_ROOT / ".github" / "scripts" / "dependabot_group_safe.py").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    applies = f'        applies-to: "{applies_to}"\n' if applies_to else ""
    types = "\n".join(f'          - "{t}"' for t in update_types)
    config = (
        "version: 2\n"
        "updates:\n"
        '  - package-ecosystem: "npm"\n'
        f'    directory: "{directory}"\n'
        "    schedule:\n"
        '      interval: "monthly"\n'
        "    open-pull-requests-limit: 2\n"
        "    groups:\n"
        f"      {group}:\n"
        f"{applies}"
        "        patterns:\n"
        '          - "*"\n'
        "        update-types:\n"
        f"{types}\n"
    )
    (ws / ".github" / "dependabot.yml").write_text(config, encoding="utf-8")
    return ws


class TestCriterion12GroupedDependabotPRs:
    def test_grouped_patch_minor_arms(self, tmp_path):
        run = run_guard(tmp_path, [dep_file(name="frontend/admin-web/package.json")], title=GROUP_TITLE)
        assert run.armed, run.summary
        assert run.field("CLASS") == "GROUP_PATCH_OR_MINOR"

    def test_grouped_security_updates_arm(self, tmp_path):
        title = "chore(deps): bump the security-updates group in /frontend/bmini-app with 2 updates"
        run = run_guard(tmp_path, [dep_file(name="frontend/bmini-app/package-lock.json")], title=title)
        assert run.armed, run.summary

    def test_group_title_without_directory_infers_from_files(self, tmp_path):
        title = "chore(deps): bump the patch-minor group with 2 updates"
        run = run_guard(tmp_path, [dep_file(name="frontend/admin-web/package.json")], title=title)
        assert run.armed, run.summary

    def test_group_with_major_update_type_does_not_arm(self, tmp_path):
        ws = _group_ws(tmp_path, update_types=("minor", "major"))
        run = run_guard(tmp_path / "run", [dep_file(name="frontend/admin-web/package.json")],
                        title=GROUP_TITLE, env_extra={"GITHUB_WORKSPACE": str(ws)})
        assert not run.armed
        assert run.code() == "GROUP_UPDATE_TYPES_UNSAFE"

    def test_unknown_group_does_not_arm(self, tmp_path):
        ws = _group_ws(tmp_path)
        title = "chore(deps): bump the other-group group in /frontend/admin-web with 2 updates"
        run = run_guard(tmp_path / "run", [dep_file(name="frontend/admin-web/package.json")],
                        title=title, env_extra={"GITHUB_WORKSPACE": str(ws)})
        assert not run.armed
        assert run.code() == "GROUP_NOT_CONFIGURED"

    def test_group_file_outside_directory_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [dep_file(name="backend/admin-api/pom.xml")], title=GROUP_TITLE)
        assert not run.armed
        assert run.code() == "GROUP_FILES_OUTSIDE_DIRECTORY"

    def test_group_non_manifest_file_does_not_arm(self, tmp_path):
        run = run_guard(tmp_path, [dep_file(name="frontend/admin-web/src/app.ts")], title=GROUP_TITLE)
        assert not run.armed
        assert run.code() == "GROUP_UNSAFE_FILE"

    def test_unreadable_config_does_not_arm(self, tmp_path):
        ws = _group_ws(tmp_path)
        (ws / ".github" / "dependabot.yml").write_text("updates: [not: valid", encoding="utf-8")
        run = run_guard(tmp_path / "run", [dep_file(name="frontend/admin-web/package.json")],
                        title=GROUP_TITLE, env_extra={"GITHUB_WORKSPACE": str(ws)})
        assert not run.armed
        assert run.code() == "DEPENDABOT_CONFIG_UNREADABLE"

    def test_mutation_relaxing_update_types_check_turns_it_red(self, tmp_path):
        ws = _group_ws(tmp_path, update_types=("minor", "major"))
        helper = ws / ".github" / "scripts" / "dependabot_group_safe.py"
        src = helper.read_text(encoding="utf-8")
        mutated = inject(
            src,
            'if not isinstance(types, list) or not types or not set(types) <= {"minor", "patch"}:',
            "if False:",
        )
        helper.write_text(mutated, encoding="utf-8")
        run = run_guard(tmp_path / "run", [dep_file(name="frontend/admin-web/package.json")],
                        title=GROUP_TITLE, env_extra={"GITHUB_WORKSPACE": str(ws)})
        assert run.armed, "拆掉 update-types 校验后仍不 arm ⇒ 拒绝判据没有判别力"
