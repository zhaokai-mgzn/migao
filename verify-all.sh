#!/usr/bin/env bash
# =============================================================================
# verify-all.sh — MIGAO 三模块一键测试（开发自查用）
#
# 用法：
#   ./verify-all.sh quick          # 快速：三模块核心测试（~3-5 分钟）
#   ./verify-all.sh full           # 全量：三模块全量单测（~10-15 分钟）
#   ./verify-all.sh frontend       # 仅前端（vitest + tsc）
#   ./verify-all.sh backend        # 仅 Java 后端
#   ./verify-all.sh agent          # 仅 AI Agent
#   ./verify-all.sh gate           # 本地预检：QA Growth Gate +（命中 cases 受管面时）cases 面门禁
#                                  +（命中红证面时）红证机具前提自检
#                                  +（命中 bmini 触发面时）bmini 腿（tsc / jest / build:h5 / build:weapp，
#                                    与 CI bmini-app.yml 两条腿同命令；缺依赖 ⇒ **fail-closed 记 ❌**）
#   quick/full/frontend/backend/agent 档的模块腿（admin-api / ai-agent / admin-web vitest+tsc /
#                                  worker-h5）：走 report_gated —— **依赖缺 + 变更集命中该模块** ⇒
#                                  fail-closed 记 ❌（+ 可行动文案）；未命中 ⇒ 仍是 ⏭️ 未就绪（不计通过）。
#   ./verify-all.sh redproof       # 红证机具实跑（#5193）：逐个真注入 + 跑判据（需 JDK/npm/PG，慢）
#
# ⚠️ gate 档的扫描源是**已提交**的 diff（`git diff … origin/main...HEAD`）：工作区有未提交改动
#    时，按已提交 diff 扫描的部分（缺测/case_ids 追溯）**覆盖不到它们** —— 脚本会**点名该范围**
#    并打 `::warning::`（在控制台可见），**不因「未提交」本身失败**；弱断言检查已改成
#    「已提交新增 ∪ 工作区新增」，所以提交前跑也真的有效（issue #3724：旧实现把空集静默当通过）。
#
# ⚠️ **cases 面门禁**（issue #4221）：变更集命中受管面（`.github/cases/**` / case-trust 账本 /
#    两条生成物）时，额外跑 CI `pr-check` 的 `case-trust-gate` + `case-truth-check`
#    **同脚本同参数**（Case Trust / Case Contract / 生成物新鲜度），任一非零 ⇒ gate 非零；
#    **未命中 ⇒ 显式声明「未跑」**（不碰用例库的 PR 不得被用例库卡住，见 `managed_case_paths`）。
#    此前 gate 档只跑 QA Growth Gate ⇒ 对被门禁管理的 cases 面**是空的**，而「空」在控制台上
#    表现为 ✅ ⇒ 只碰用例注释的 PR「本地绿、CI 红」（实测 #4197）。
#
# 检查项三态（2026-09-15 固化）：
#   ✅ 通过      —— **真跑了**且退出 0
#   ❌ 失败      —— **真跑了**且退出非 0（**只有这一种**会记 ❌）
#   ⏭️  未就绪    —— 运行环境没准备好（未建 venv / 未装 node_modules / 无 JDK），**根本没跑起来**，
#                  故既不是通过也不是失败；会打印「缺什么 + 实测可跑通的准备命令」。
#                  先例（日志原文）：`bash: .venv/bin/python: No such file or directory`（exit 127）、
#                  `Cannot find module 'vitest/config'`（exit 1）—— 旧版把二者记成 ❌ = **假红**。
#                  ⚠️ **「服务在跑但鉴权不过」同属未就绪**（issue #6160）：`ai-agent-e2e` 前置会
#                  **真去探** chat 端点（401 / 连不上 ⇒ 未就绪 + 一行准备；探得通 ⇒ 该面照常跑
#                  并判红绿）—— 此前这类**环境**问题被记成 ❌，读者会以为那是代码回归（实测）。
# 另有第三类**失败**形态（不占 ✅/⏭️）：
#   ❌ 假绿（检查未生效）—— **跑了**却**什么都没检查**还退出 0。先例：无 node_modules 时
#                  `npx tsc --noEmit` 从 npm 拉到**同名占位包** `tsc`，打印
#                  "This is not the tsc command you are looking for" 后 **exit 0** ⇒ 旧版打 ✅。
#                  已由 `node_modules/.bin/<tool>` 精确探测**前置消除**，另留同族兜底判据。
# 另有第四类**失败**形态（与 ⏭️ 语义相反；本单新增，先例 = bmini 腿）：
#   ❌ 依赖未就绪（fail-closed）—— 该腿落在**变更范围内**（变更集命中它的触发面）而依赖没装好 ⇒
#                  **不跳过**：把「缺什么 + 实测可跑通的准备命令」打到控制台并记 ❌。
#                  为什么不能打 ⏭️：在 `gate`（合并门禁）上 ⏭️ 会被读成「这项没事」，而这条腿
#                  存在的全部意义就是拦住该模块的编译/类型错 —— 「没跑」不得等于「通过」
#                  （#4221 同族；`⏭️ 未就绪` 是真漏面）。
#                  适用范围**严格受限**（否则是假红）：只在变更集命中该腿触发面之后。
#                  两种派发形态（都在 `local_gate_matrix.json` 的 trigger 里登记、由判据现取核对）：
#                  ① `diff-face-hit`（bmini 腿，gate 档）：**腿本身**按变更集派发 —— 未命中 ⇒ 不派发 +
#                     控制台显式声明「未跑」；
#                  ② `diff-face-gated-deps`（快循环档五条模块腿）：腿**照旧每次都跑**（覆盖强度不变），
#                     只有「依赖**缺**」这一态的判定按变更集分派（`report_gated()`，命中 ⇒ 本态 / 未命中
#                     ⇒ ⏭️ 未就绪且不计通过）。
#
# 检查项**真跑**的两个子类（issue #5707 的 FM-E10 收口；本单新增，**准入按子类判**）：
#   ✅ 实质真跑（**计入准入**）—— 这条腿**能证明本档的目标**：它红了就意味着该目标没达成。
#                  汇总里的 `MEANINGFUL_EXECUTED` **只数这一类**，`exit 4`（纯空跑）也**按它判**。
#   🔹 辅助真跑（**不计入准入**）—— **无条件真跑、但与被验证面无关**的检查项。先例 = `redproof` 档的
#                  「红证机具前提自检」（只核锚点 / 方法**存在**）与「红证实跑巡检」（**另一套**登记册
#                  机制）：两者都**不证明**「本档那 9 条实跑腿跑过」。它们**照旧真跑**（各有别的用途），
#                  只是跑绿**不构成**「本档目标已验证」的证明。
#                  ⚠️ 为什么必须有这一层（实测形态）：`redproof` 档 9 条实跑腿**全部** ⏭️ 时，这 2 项
#                  仍 ✅ ⇒ 旧口径 `EXECUTED = PASS + FAIL > 0` ⇒ **进不了纯空跑判定** ⇒
#                  「没跑 = 通过」照样成立（本单要消除的正是这个形态）。
#                  ⚠️ 登记的**方向必须 fail-closed**：默认（**未登记**）一律算**实质真跑** ⇒ 新增腿天然
#                  计数，不会因为漏登记而在「零实质腿」时判绿；把一条**实质腿**登记成辅助才会削弱准入。
#                  登记处 = `aux_step_name()`（**单一实现**；由 `tests/unit_ci_workflows/`
#                  的 MC-183 判据做「现取 ⇄ 声明」双向核对）。
#
# 禁空跑：跑之前先算变更集（`origin/main...HEAD` ∪ 工作区未提交改动，与 QA Growth Gate 预检
# **同一份判据**）。变更集为空 ⇒ **不跑任何检查**并**非零退出**——在零 diff 的树上跑验证没有边际
# 信息，把它的 ✅ 读成「验证通过」属 migao-acceptance v1.3 的「空跑」。
#
# ── 套件内全量入口的**角色判定**（issue #6084）：子包 worktree **不许**直跑全量 ──────────
#
# D 口径 = 「**一批只跑一次**全量」，而那一次属于**批次集成**（`scripts/batch-gate.sh`）。
# 在**子包 worktree** 里直跑全量会「把批次那一次提前烧掉」并跟别人的重活抢同一把机器锁。
# 本脚本因此按**现取的事实**判角色（**不靠 agent 自报**，也不看名字前缀、不用环境变量）：
#
#   主检出（primary worktree：`git rev-parse --absolute-git-dir` == `--git-common-dir`）⇒ **允许**
#   批次集成 worktree（`batch-gate.sh` 在自己造出的 worktree 里留的**仓内标记**）⇒ **允许**
#   子包 worktree（linked worktree 且无该标记）⇒ **拒绝**（`exit 5`，在任何重活派发之前）
#   CI（`CI` 为真）⇒ **不受影响**（托管 runner 不占本机资源）
#
# 标记为什么是**文件**而不是名字前缀 / 环境变量：名字前缀会漂（`--in <任意路径>` 形态就不叫
# `batch-*`）；环境变量**可被子包自己 export** —— 那等于把「我是谁」交给被判对象自报。标记的
# 位置由 `git rev-parse --git-path` 现取（= `.git/worktrees/<name>/…`，**不在工作树里**、
# 不会被 `git add -A` 带进提交，也不污染 `git status`）。
#
# 逃生口**只在命令行上可见**：`--allow-package-heavy`（放行时打印醒目一行）。有意**不做**
# 环境变量逃生口（本仓刚按 #6056 删掉一个不可见的环境变量逃生口 ⇒ YAGNI + 不可见）。
#
# 返回码：0=全部**真跑**的检查通过；1=有真跑的检查失败；2=用法错误；
#         3=无变更（未执行任何检查）；4=有变更但零项真跑（纯空跑）；
#           ⚠️ 4 里的「真跑」= **实质真跑**（见上「真跑的两个子类」）：全部实跑腿 ⏭️、只剩
#           **辅助项** ✅ 时**照样判 4**（旧口径按 `EXECUTED = PASS + FAIL` 判 ⇒ 辅助项会把纯空跑顶成绿）。
#         5=**角色守卫拒绝**（子包 worktree 直跑全量；在任何重活之前，见上）。
#         ⚠️ 5 与 3/4 **不复用**：3/4 说的是「变更集」的读数（有没有变更 / 有没有真跑），
#         而 5 说的是「**调用角色**」被拒 —— 此时**变更集根本没算**，用 3/4 会把它读成
#         「你没改东西」/「跑了但零项真跑」，两者都是**错误归因**（会让读者去查 diff 而不是查调用位置）。
#         开发自查与 CI 用同一命令。
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

PASS=0
FAIL=0
READY=0
#: 真跑的项里被登记为「辅助」的条数（语义见文件头「真跑的两个子类」、登记见 `aux_step_name()`）。
#: 准入判据 = `MEANINGFUL_EXECUTED = (PASS + FAIL) - AUX_EXECUTED`（汇总块里算）。
AUX_EXECUTED=0
declare -a FAILED
declare -a NOT_READY
#: 被 skip 的腿「具名 + 缺什么工具链」逐条拼在这里（`report_env()` 追加；`exit 4` 的归因用）。
#: ⚠️ 用**标量**而不是数组：本文件的汇总块会被外部 harness **单独抽出**执行（那里只造 `NOT_READY`），
#:    数组缺失在 bash 3.2 + `set -u` 下会 unbound variable；标量可用 `${NOT_READY_WHY:-}` 兜底。
NOT_READY_WHY=""

# ── 变更集来源（单一实现，issue #3724 + 本次抽公共）────────────────────────────
# 供「禁空跑」判据与 gate_check() 共用 —— ⚠️ **禁止在别处再写一套**：下面两条注释里的细节
# （`-uall` 不能省、路径取列）都是踩过坑的，复制一份必然漂移。
committed_changes() {
  git fetch origin main --quiet 2>/dev/null || true
  git diff --name-only origin/main...HEAD 2>/dev/null || true
}
worktree_changes() {
  # ⚠️ `-uall` 不能省：默认 `--porcelain` 会把**整个未跟踪目录**折叠成一行 `?? tests/`，
  #    既匹配不上测试文件过滤、也拿不到文件名 ⇒ 工作区新增测试被漏扫（缺陷原地复发，实测）。
  git status --porcelain -uall 2>/dev/null || true
}

# ── 「假绿」签名（退出 0 但工具根本没跑起来）──────────────────────────────────
# 三态之外的第三类**失败**形态：检查**跑了**却**没有真的检查**，还退出 0。
# 先例（2026-09-14 实测，日志原文）：无 node_modules 时 `npx tsc --noEmit` 从 npm 拉到**同名占位包**
# `tsc`，打印下面这句后 **exit 0** ⇒ 旧版打 ✅ 而什么都没检查。
# 处置：**归入 ❌**（`❌ … 假绿（检查未生效）`），**绝不**归 ✅ 或 ⏭️（⏭️ 只表示「根本没跑」）。
# 注：admin-web-tsc 已用 `.bin/tsc` 探测把它**前置消除**；此处是**同族兜底**（防新的假绿形态）。
FAKE_PASS_SIGNATURE="This is not the tsc command you are looking for"

# ── 运行环境就绪探测（**单一实现**）──────────────────────────────────────────
# 为什么需要（2026-09-14 实测，日志原文为证）：在**干净 worktree**（没建 ai-agent venv、
# 没装 admin-web node_modules）上跑 `./verify-all.sh quick` 得到
#   ❌ ai-agent 单测 (exit 127)   ← bash: .venv/bin/python: No such file or directory
#   ❌ admin-web vitest (exit 1)  ← Error: Cannot find module 'vitest/config'
#   ✅ admin-web tsc              ← **假的**（npx 从 npm 拉了同名占位包后 exit 0）
# 前两条是**假红**（检查没跑起来），第三条是**假绿**（跑了但什么都没检查）——都不构成验证结论。
# 故跑之前先探测该项**真正依赖的**运行环境；未就绪 → ⏭️ + 缺什么 + 实测可跑通的准备命令。
# ⚠️ 探的是**真正被调用的可执行文件**（`node_modules/.bin/<tool>`），不是目录：目录在、工具不在时
#    `npx` 仍会去 npm 拉同名包 ⇒ 假绿照旧。路径以现场日志原文为准（不猜）。
# 返回：0=就绪；1=未就绪（READY_MISSING/READY_HINT 已填）；2=key 未声明（脚本配置错误）。
probe_ready() {
  local key="$1"
  READY_MISSING=""
  READY_HINT=""
  case "$key" in
    ai-agent)
      if [ ! -x "$ROOT/backend/ai-agent-service/.venv/bin/python" ]; then
        READY_MISSING="缺 $ROOT/backend/ai-agent-service/.venv/bin/python（未建 venv；实测报错：bash: .venv/bin/python: No such file or directory）"
        READY_HINT="cd '$ROOT/backend/ai-agent-service' && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
        return 1
      fi
      ;;
    ai-agent-e2e)
      # 「需要外部服务 + 凭据」的 e2e 面（issue #6160）：服务在跑、但**鉴权不过**（401）此前被
      # 报成 ❌ 失败（实测：ai-agent 腿 20 failed / 2.79s，逐字
      # `chat 接口返回非 200：401, detail={"code":"AUTH_REQUIRED"}`），读者会以为那是代码回归。
      # 本 key 把这类**环境**问题落到「未就绪（跳过）」+ 一行可行动文案。
      # 判定**不在这里**（就绪判定单一实现 = 测试面自己声明的契约，由
      # scripts/ai-agent-e2e-readiness.py 现取面清单并**真去探**）—— 本分支只把它映射成三态。
      # ⚠️ 先探 venv：该面要靠 ai-agent 腿真跑，没 venv 就跑不起来 ⇒ 未就绪（「没跑」不是「就绪」）。
      # ⚠️ 探针**只**判「探得通不通」：探得通 ⇒ 该面照常跑、照常判红绿（真失败仍 ❌，不许被吞）。
      probe_ready ai-agent || return $?
      local probe_out probe_rc=0
      probe_out="$(python3 "$ROOT/scripts/ai-agent-e2e-readiness.py" 2>&1)" || probe_rc=$?
      if [ "$probe_rc" -eq 1 ]; then
        READY_MISSING="${probe_out}"
        READY_HINT="按上面的读数把本机服务与用例的凭据对齐后重跑（探针与用例是同一个判定）"
        return 1
      fi
      if [ "$probe_rc" -ne 0 ]; then
        READY_MISSING="就绪探针**无法判定**（exit ${probe_rc}）：${probe_out}"
        READY_HINT="检查 $ROOT/scripts/ai-agent-e2e-readiness.py 能否在本机跑通（判不了 ≠ 通过）"
        return 2
      fi
      ;;
    admin-web-vitest)
      if [ ! -x "$ROOT/frontend/admin-web/node_modules/.bin/vitest" ]; then
        READY_MISSING="缺 $ROOT/frontend/admin-web/node_modules/.bin/vitest（未装依赖；实测报错：Cannot find module 'vitest/config'）"
        READY_HINT="cd '$ROOT/frontend/admin-web' && npm ci"
        return 1
      fi
      ;;
    admin-web-tsc)
      # ⚠️ 必须探 `.bin/tsc` 本身：无 node_modules 时 `npx tsc --noEmit` 会从 npm 拉到**同名的占位包**
      #    `tsc` 并 **exit 0** ⇒ 控制台 ✅ 而**什么都没检查**（实测 2026-09-14）。这是假绿，
      #    比 vitest 那条假红隐蔽得多 —— 同一棵树上一个假红、一个假绿。
      if [ ! -x "$ROOT/frontend/admin-web/node_modules/.bin/tsc" ]; then
        READY_MISSING="缺 $ROOT/frontend/admin-web/node_modules/.bin/tsc（typescript 未装；不探则 npx 会拉到同名占位包并 exit 0 = 假绿）"
        READY_HINT="cd '$ROOT/frontend/admin-web' && npm ci"
        return 1
      fi
      ;;
    bmini-app)
      # B 端 Taro 一源双编译（h5 + 小程序，gate 档的 bmini 腿）：本腿要真跑 tsc / jest / taro 三件，
      # 故逐个探**真正被调用的**可执行文件（不探目录：目录在、工具不在时 `npx` 会去 npm 拉同名
      # 占位包 ⇒ 假绿，见本函数头部注释）。「装不全」（三个里缺任意一个）同样算未就绪。
      # ⚠️ 未就绪**不是**跳过：调用方是 report_strict()（fail-closed 记 ❌ + 可行动文案）。
      local bmini_missing="" t
      for t in tsc jest taro; do
        [ -x "$ROOT/frontend/bmini-app/node_modules/.bin/${t}" ] || bmini_missing="${bmini_missing} ${t}"
      done
      if [ -n "${bmini_missing}" ]; then
        READY_MISSING="缺 $ROOT/frontend/bmini-app/node_modules/.bin/ 下的可执行文件：${bmini_missing}（依赖未装 / 装不全）"
        READY_HINT="cd '$ROOT/frontend/bmini-app' && npm ci"
        return 1
      fi
      ;;
    worker-h5-node-tests)
      # 工人端 H5（issue #4716）：**零依赖**纯 ES module + Node 内置 test runner
      # ⇒ 探针只探 node 本身（没有 node_modules 可探，也不需要）。
      # ⚠️ 不用 npx：与 admin-web 同款教训 —— 无本地依赖时 npx 会去 npm 拉同名包（假绿）。
      if ! command -v node >/dev/null 2>&1; then
        READY_MISSING="缺 node（工人端 H5 测试用 Node 内置 test runner，无 node_modules 依赖）"
        READY_HINT="安装 Node 18+（实测 CI 用 node 20；本机 v24）"
        return 1
      fi
      if ! node --test --test-reporter=dot --test-only /dev/null >/dev/null 2>&1 && \
         ! node --help 2>&1 | grep -q -- '--test'; then
        READY_MISSING="node 不支持 --test（需 Node 18+）"
        READY_HINT="升级 Node 到 18+"
        return 1
      fi
      ;;
    admin-api)
      if [ ! -x "$ROOT/backend/admin-api/mvnw" ]; then
        READY_MISSING="缺 $ROOT/backend/admin-api/mvnw（仓库自带；缺失说明工作区被破坏）"
        READY_HINT="git -C '$ROOT' checkout -- backend/admin-api/mvnw"
        return 1
      fi
      if ! command -v java >/dev/null 2>&1 && [ ! -x "${JAVA_HOME:-/nonexistent}/bin/java" ]; then
        READY_MISSING="PATH 与 JAVA_HOME 下都找不到 java（admin-api 无法构建）"
        READY_HINT="安装 JDK 21（本仓库 admin-api 需要 Java 21）"
        return 1
      fi
      ;;
    admin-api-pg)
      # 真库红证腿要**两样**：JDK（Maven 构建）+ PG 二进制（判据用 initdb/pg_ctl 起一次性集群，
      # 见 backend/admin-api/src/test/java/com/migao/admin/service/PgCluster.java 的 BIN_DIRS）。
      # ⚠️ 候选目录与 PgCluster 同源；漂移时最坏结果是「未就绪」= ⏭️（不会假绿：缺 PG 时真库测试
      #    自己会 Assumptions 跳过，而「跳过」若被读成「全绿」正是本面要消灭的形态）。
      local pg_bin_dir=""
      local d
      for d in ${PATH//:/ } /opt/homebrew/bin /usr/local/bin /usr/bin \
               /usr/lib/postgresql/16/bin /usr/lib/postgresql/15/bin /usr/lib/postgresql/14/bin; do
        if [ -x "$d/initdb" ] && [ -x "$d/pg_ctl" ]; then
          pg_bin_dir="$d"
          break
        fi
      done
      if [ -z "$pg_bin_dir" ]; then
        READY_MISSING="PATH 与 PgCluster 的候选目录下都没有 initdb/pg_ctl（真库判据要起一次性 PG 集群）"
        READY_HINT="安装 PostgreSQL（本机实测：brew install postgresql@16，二进制落在 /opt/homebrew/bin）"
        return 1
      fi
      # ⚠️ **不能**只写 `probe_ready admin-api`：`probe_ready` 末尾有 `return 0`（就绪路径的兜底）
      #    ⇒ 嵌套调用的非零会被它吞掉，本 key 会变成「缺 JDK 也报就绪」= **假绿**
      #    （实测：桩仓库里删掉 mvnw 后 admin-api 记 ⏭️、而 admin-api-pg 仍记 ✅）。
      probe_ready admin-api || return $?
      ;;
    *)
      # 未声明的 key = 脚本配置错误（**不静默放行**：否则新增检查项会悄悄退回「未就绪即 ❌」）。
      READY_MISSING="report_env 的 env key '$key' 未在 probe_ready() 里声明"
      READY_HINT="在 probe_ready() 的 case 里补该 key 的分支"
      return 2
      ;;
  esac
  return 0
}

# ── 「辅助真跑」登记（**单一实现**；语义见文件头「真跑的两个子类」）──────────────────
# 用途：把「无条件跑、但**不证明本档目标**」的检查项排除在**准入计数**之外
# （`MEANINGFUL_EXECUTED = (PASS + FAIL) - AUX_EXECUTED`，`exit 4` 按前者判）。
# ⚠️ **默认方向 == fail-closed**：这里**没登记**的名字一律算「实质真跑」⇒ 新腿自动计数；
#    只有「把一条实质腿登记成辅助」才会削弱准入 ⇒ 由 MC-183 判据（`tests/unit_ci_workflows/`）
#    做「现取 ⇄ 声明」双向核对 + 只许缩短 + 注入式红证钉住。
# ⚠️ 为什么按**名字**判、而不是改派发函数（如新增 `report_aux`）：`report "…前提自检…" redproof_preflight`
#    这个**派发形态本身**是既有契约（`test_redproof_harness_gate.py` 逐字锁它），而本判定要区分的是
#    「这项算不算证明」= **登记**，不是派发语义。
aux_step_name() {
  case "$1" in
    "红证机具前提自检（前提能否成立）") return 0 ;;
    "红证实跑巡检（登记册逐条：注入 → 必红 → 还原）") return 0 ;;
  esac
  return 1
}

report() {
  # 用法：report "检查项名" 命令...
  # ⚠️ **签名是契约，不许改**：`test_step_exit_code_propagation.py` 的静态断言、
  #    `test_gate_uncommitted_noop.py` 场景 ⑧ 的 `report "%s" false` harness、以及全部调用点都按
  #    这个形态调用。三态里的「未就绪」由**独立包装** `report_env()` 表达（见下）——
  #    report() 只负责「真的跑了」之后的判定（✅ / ❌ / ❌ 假绿）。
  local name="$1"; shift
  # ⚠️ 日志路径必须**按检查项唯一**：此前是固定的 /tmp/verify-all-$$.log（$$ 是 shell PID，
  #    整个进程内不变）→ 每个检查项都覆盖同一个文件 → 多项失败时只剩最后一项的日志，
  #    "日志: xxx" 指向的内容与失败项对不上，现场排查当场被带偏。
  # ⚠️ slug 还必须**与环境 locale 无关**（2026-09-14 实证，issue #3724 的 CI 红）：
  #    `tr -c '[:alnum:]'` 的 `[:alnum:]` 随 locale 变 —— UTF-8 下 CJK 算 alnum（保留中文），
  #    C locale 下 CJK 逐字节变 `-`。同一句 `report "QA Growth Gate 预检"` 因此得到
  #    **不同**文件名：本机 `/tmp/verify-all-<PID>-QA-Growth-Gate-预检.log`、
  #    CI `/tmp/verify-all-<PID>-QA-Growth-Gate.log` ⇒ 任何按名重建路径的代码/人都会找错文件
  #    （「本地绿 / CI 红」）。故 `tr` 显式钉 `LC_ALL=C`。
  # ⚠️ 但钉了 C locale 之后，**纯 CJK 检查名**的 ASCII 部分为空（如「检查项甲」/「检查项乙」
  #    都退化成空 slug）⇒ 只靠 `tr` 会让两项**共用同一个日志文件**，唯一性丢失。
  #    故再拼 `cksum`（POSIX，macOS/GNU 均有）兜底：唯一性不依赖名字能否 ASCII 化。
  local slug
  slug="$(printf '%s' "$name" | LC_ALL=C tr -c '[:alnum:]' '-' | sed 's/-\{2,\}/-/g; s/^-//; s/-$//')"
  slug="${slug:+${slug}-}$(printf '%s' "$name" | cksum | awk '{print $1}')"
  local log="/tmp/verify-all-$$-${slug}.log"
  local rc=0
  "$@" > "$log" 2>&1
  rc=$?
  # 真跑的**子类**统计（文件头「真跑的两个子类」）：辅助项只进 EXECUTED（= PASS + FAIL），不进准入。
  # ⚠️ `declare -F` 兜底 + `${AUX_EXECUTED:-0}` 默认：本函数会被外部 harness **单独抽出**执行
  #    （test_verify_all_tri_state_noop / test_local_gate_matrix / test_gate_uncommitted_noop），
  #    那里没有本文件的函数定义与顶层变量 ⇒ 裸调用会 `command not found`（127 ⇒ 误判成「非辅助」）。
  #    未定义时的方向是 fail-closed（算实质真跑），因此不会把别人的守卫打红成假绿。
  if declare -F aux_step_name >/dev/null 2>&1 && aux_step_name "$name"; then
    AUX_EXECUTED=$(( ${AUX_EXECUTED:-0} + 1 ))
  fi
  if [ "$rc" -eq 0 ]; then
    # 「假绿」兜底（见 FAKE_PASS_SIGNATURE 注释）：退出 0 但日志显示工具根本没跑起来 ⇒ **归入 ❌**。
    # ⚠️ 边界：这类「跑了但没生效」**绝不**归 ✅ 或 ⏭️ —— ⏭️ 只表示「**根本没跑**」（probe 未就绪）。
    # ⚠️ 只加在本函数**体内**：`report()` 的签名是契约，不动（见函数首行注释）。
    # ⚠️ 用 `${FAKE_PASS_SIGNATURE:-}` 取默认值：本函数会被外部 harness **单独抽出**执行
    #    （`test_gate_uncommitted_noop.py` 的 `set -uo pipefail` + 只带 report() 的片段），
    #    那里没有本文件的顶层变量 ⇒ 裸引用会 unbound variable 崩溃、把别人的守卫打红。
    local fakesig="${FAKE_PASS_SIGNATURE:-}"
    if [ -n "$fakesig" ] && grep -qF "$fakesig" "$log"; then
      echo "❌ $name — 假绿（检查未生效）：退出 0 但日志显示工具根本没跑起来 — 日志: $log"
      FAIL=$((FAIL + 1))
      FAILED+=("$name")
      return 0
    fi
    # 「带条件的通过」必须看得见（issue #3724）：检查项可在日志里用 `::warning::` 行声明
    # 「本次通过**未覆盖**哪些范围」，这里把它抬到控制台 —— 否则告警只躺在日志里，
    # 而控制台只有 ✅，等于**事实上的静默通过**（本 issue 要消除的正是这个形态）。
    sed -n 's/^::warning:: *//p' "$log" | sed 's/^/  ⚠️ /'
    echo "✅ $name"
    PASS=$((PASS + 1))
  else
    echo "❌ $name (exit $rc) — 日志: $log"
    FAIL=$((FAIL + 1))
    FAILED+=("$name")
  fi
}

# ── 三态包装：先探测运行环境，未就绪 ⇒ ⏭️ 跳过；就绪 ⇒ 交给 report() 原样执行 ────────────
# ⚠️ 反向红线：**不许**把「真跑了但失败」改成 ⏭️ —— ⏭️ 只能由 probe_ready() 的返回 1 产生。
# ⚠️ report() 的签名保持不动（既有契约）；这里只**新增**一个包装函数，不改任何既有调用形态。
report_env() {
  # 用法：report_env <env-key> "检查项名" 命令...      （env-key 见 probe_ready()）
  local env_key="$1"; shift
  local name="$1"; shift
  local probe_rc=0
  probe_ready "$env_key" || probe_rc=$?
  if [ "$probe_rc" -eq 1 ]; then
    echo "⏭️  $name — 未就绪（跳过；既不是通过也不是失败）"
    echo "     $READY_MISSING"
    echo "     准备：$READY_HINT"
    READY=$((READY + 1))
    NOT_READY+=("$name")
    # 归因（issue #5707）：`exit 4` 的报文要能**具名**说清「哪几条腿被 skip、缺什么工具链」——
    # 这里把 `probe_ready()` 给出的**同一句**缺什么逐条拼起来（不另写第二套判定）。
    NOT_READY_WHY="${NOT_READY_WHY:-}  · ${name} —— ${READY_MISSING}
"
    return 0
  elif [ "$probe_rc" -ne 0 ]; then
    # ⚠️ 变量必须用 `${…}` 显式包裹：macOS 自带 bash 3.2 会把**紧跟 $VAR 的非 ASCII 字节**
    #    并进变量名（`$READY_MISSING（` → 变量名 `READY_MISSING\xef` → unbound variable 崩溃）。
    echo "❌ $name — 脚本配置错误：${READY_MISSING}（${READY_HINT}）"
    FAIL=$((FAIL + 1))
    FAILED+=("$name")
    return 0
  fi
  report "$name" "$@"
}

# ── 第四态包装：依赖未就绪 ⇒ **fail-closed**（记 ❌，**不**跳过）──────────────────────
# 与 report_env() 的**唯一**差别：probe_ready() 返回 1（未就绪）时**不**打 ⏭️ 跳过，而是把
# 「缺什么 + 准备命令」打到控制台并记 ❌。为什么必须有这一态（#4221 同族；本单落地 bmini 腿）：
# `⏭️ 未就绪` 在 `gate`（合并门禁）上会被读成「这项没事」，而「没跑」不得等于「通过」——
# 一条腿存在的全部意义就是拦住它判的那个模块的编译/类型错。
# ⚠️ 适用范围**严格受限**：只在变更集命中该腿的触发面之后用。否则「不碰这个模块的 PR」会因为
#    「本机没装它的依赖」变红 = **假红**（失败必须意味着一件真事，见 gate_check() 的同类取舍）。
# ⚠️ 本函数**不改** report() / report_env() 的既有形态（三处既有契约依赖它们的签名）。
report_strict() {
  # 用法：report_strict <env-key> "检查项名" 命令...   （env-key 见 probe_ready()）
  local env_key="$1"; shift
  local name="$1"; shift
  local probe_rc=0
  probe_ready "$env_key" || probe_rc=$?
  if [ "$probe_rc" -eq 1 ]; then
    echo "❌ ${name} — 依赖未就绪（fail-closed：本项**不跳过**，也不计通过）"
    echo "     缺什么：${READY_MISSING}"
    echo "     准备：${READY_HINT}"
    FAIL=$((FAIL + 1))
    FAILED+=("$name")
    return 0
  elif [ "$probe_rc" -ne 0 ]; then
    echo "❌ ${name} — 脚本配置错误：${READY_MISSING}（${READY_HINT}）"
    FAIL=$((FAIL + 1))
    FAILED+=("$name")
    return 0
  fi
  report "$name" "$@"
}

# ── 第五态包装（快循环档）：依赖缺时**按变更集分派**两种判定（#5707 的 FM-E10 收口）──────────
# 病根（实测）：quick/full/frontend/backend/agent 档的模块腿走 `report_env()` ⇒ 依赖没装好时一律打
# `⏭️ 未就绪`（跳过）。**本机缺依赖是环境、不是缺陷**，但在「变更集**命中**该模块」时它变成一条
# **静默绿**：那条腿存在的全部意义（拦住该模块的编译 / 类型 / 单测错）一条都没执行，而控制台与
# 退出码跟「真跑绿」无法区分 ⇒ 推到 CI 才爆（本地绿 / CI 红）。
#
# 本包装把 bmini 腿（第 4 态 `report_strict`）的范式复制过来：**一个 face 谓词 + 一个 if 分支**
#   · 变更集**命中**该腿判的对象 ⇒ `report_strict`：依赖缺 ⇒ ❌ + 可行动文案（**不跳过**）；
#   · 未命中 ⇒ `report_env`：依赖缺 ⇒ ⏭️ 未就绪（**不计通过**，也不为不碰该模块的 PR 制造假红）。
# ⚠️ 为什么**不**照抄 bmini 的 `if … then report_strict … else 显式「未跑」`：bmini 是**新增**腿
#    （未命中本来就不跑），而这五条是**既跑腿** —— 「未命中就不跑」会把快循环档的选择集变成
#    **失败开放**（issue #3680 的形态：本地没跑、CI 红）。故这里**只改「依赖缺时怎么算」**：
#    依赖齐备时照旧每次都跑 = **覆盖强度不变**（判据现取核对派发语句在分支顶层、不在任何 if 里）。
# ⚠️ 就绪探测与「逐检查项的 ⏭️ 标记」仍只属于 `probe_ready()` / `report_env()`（单一实现）——
#    本函数只做**分派**：不自己探测、不自己打标记、不改 report()/report_env()/report_strict() 的签名。
report_gated() {
  # 用法：report_gated <env-key> <face-hit-fn> "检查项名" 命令...   （env-key 见 probe_ready()）
  local env_key="$1" face_fn="$2" name="$3"; shift 3
  if face_hit "$face_fn"; then
    report_strict "$env_key" "$name" "$@"
  else
    report_env "$env_key" "$name" "$@"
  fi
}

# 评测用例覆盖体检（B/C 两端）—— 与 pr-check 的 `Case Coverage Gate` job **同一脚本、
# 同一参数**（判据在 scripts/case_coverage.py 单一实现），避免「本地绿 CI 红」。
# 拦什么（结构性缺失）：工具 0 用例 / 只有拒绝式断言而没有任何正向用例 / 用例挂错端 /
#                      断言了两端都没有的工具 / 端用例集为空。
# 不拦什么（活指标）：某工具仅 1 条用例的"厚度不足"——缺口数是随迭代收敛的活指标，
#                    硬编码阈值会制造返工式门禁（issue #3555 判据设计；旧注释见下）。
# 不加 --max-uncovered：同上，缺口数不设硬阈值。
case_coverage_check() {
  local persona
  for persona in xiaobu mibao; do
    echo "  🔍 ${persona} 评测覆盖体检"
    python3 "scripts/${persona}_coverage.py" --check || return 1
  done
}

# ── 孤儿 PG 集群清点（issue #6751）：清点器早已达标，缺的是**接线** ─────────────────────
# 病（现取读数）：`scripts/pg_orphan_sweep.py` 恒打印计数、有孤儿则非零退出，但**全仓零调用方**
# ⇒ 孤儿临时 postgres 实测活了 23.5 小时没人喊。
# 本步是**轻量档**：只读 `ps`（不建 venv / 不起库 / 不联网 / 不写盘）⇒ 合并门禁每次都跑，
# **不**拿机器级重活锁（那把锁包的是「会拉起全量套件的档」，见 scripts/machine-heavy-lock.sh）。
# 三态**原样传递**（判定逻辑不在这里重写，清点器是唯一实现）：
#   0 = 无孤儿（✅）；1 = 有孤儿（❌，日志里具名 pid / 存活时长 / 清场命令）；
#   3 = 读不到进程表（❌ **无法判定** —— 不许当 0；写成 `|| true` 正是本单要治的形态）。
orphan_sweep_step() {
  local sweep="$ROOT/scripts/pg_orphan_sweep.py"
  if [ ! -f "$sweep" ]; then
    # 完整检出里没有清点器 = 接线断了（桩 / 部分检出由 gate 档调用点的「未跑」分支先接住）。
    echo "❌ 接线断了：完整检出里找不到 scripts/pg_orphan_sweep.py（本检查项的唯一实现）"
    return 2
  fi
  python3 "$sweep"
}

# ── 红证面命中判定（**单一实现**，#5193）────────────────────────────────────
# 红证面的**被守卫对象** = ① 六个机具自身 + 它们的共享登记表；② 机具注入变异的被测源码 /
# 判据源码（admin-api 的 com/migao/admin 树、admin-web 的 src 与 tests、schema.sql）。
# 为什么需要（沿用 cases 面的既有取舍，issue #4221 / #4155）：不碰红证面的变更 ⇒ 该面门禁
# **不跑**，绝不因新增检查把无关 PR 卡在红证面上。
# ⚠️ 有意**不含** verify-all.sh 自身：本脚本的接线由 CI 守卫**无条件**把关
#    （tests/unit_ci_workflows/test_redproof_harness_gate.py，每个 PR 都跑），
#    本地再判一次只会让「改一行接线」也拖起一个面。
redproof_face_paths() {
  grep -E '^(scripts/[a-z0-9-]*-red-proof\.py|scripts/red_proof_harness\.py|backend/admin-api/src/(main|test)/java/com/migao/admin/.*|frontend/admin-web/(src|tests)/.*|docs/sql/schema\.sql|tests/unit_ci_workflows/test_redproof_harness_gate\.py)$' || true
}

# 变更集是否命中红证面。⚠️ 与 cases_face_hit() 同款：用变量收结果再判空，**不要**写成
# `... | grep -q .`（`grep -q` 命中即退，上游 printf 吃 SIGPIPE ⇒ `set -o pipefail` 下
# 函数返回非零 = 命中被读成不命中，**假绿**）。
redproof_face_hit() {
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | redproof_face_paths)"
  [ -n "$hit" ]
}

# 红证机具前提自检（#5193）—— 逐个调用机具的 `--check` 面（零 Maven / 零 npm / 零 PG、零副作用）。
# 为什么需要：六个红证机具此前**没有任何 CI/门禁调用**（只能靠人手跑）⇒ 被测源码一重构、
# 判据方法一改名，机具就**静默腐烂** —— 而没有任何东西会因此变红。本腿把「前提能否成立」
# 变成每次都跑得起的门禁。
# ⚠️ 退出码**不吞**：`|| rc=$?` 只用来把机具的码原样带回（1 = 有腐烂 / 3 = 无法判定），
#    不用来放行；`set +e` / `|| true` 一律不许出现在这里。
# ⚠️ 桩仓库（tests/unit_ci_workflows 里复制本脚本的最小仓库）不带 `scripts/*-red-proof.py`
#    ⇒ 那类环境**显式声明「未跑」**（「没跑」必须长得像「没跑」，不是「通过」）。
redproof_preflight() {
  local rc=0 tool ran=0
  for tool in scripts/*-red-proof*.py; do
    [ -f "$tool" ] || continue
    ran=$((ran + 1))
    python3 "$tool" --check || rc=$?
  done
  if [ "$ran" -eq 0 ]; then
    echo "::warning:: 红证机具前提自检**未跑**：本工作区没有 scripts/*-red-proof*.py（桩仓库 / 裁剪检出）—— 这不是「通过」。"
    return 0
  fi
  echo "红证机具门禁：跑了 $ran 个机具的前提自检（逐条变异：注入锚点可命中 + 期望判据方法存在）"
  echo "::warning:: 红证机具门禁：跑了 $ran 个机具的前提自检 / 未跑 $ran 个机具的**实跑**（原因：实跑要 JDK + npm + PG 二进制，单机具实测 2~30 分钟 ⇒ 不进 quick/full/gate；入口 ./verify-all.sh redproof）—— 未跑 ≠ 通过。"
  return "$rc"
}

# ── cases 受管面命中判定（**单一实现**，issue #4221）──────────────────────────
# 为什么需要（2026-09-18 实测，#4197 包）：gate 档此前只跑 QA Growth Gate ⇒ 对被门禁管理的
# **cases 面是空的**，而「空」在控制台上表现为 ✅ ⇒ 只碰了用例注释/`merge_log` 的 PR
# 「本地绿、CI 红」（CI 的 `python3 .github/case_trust_gate.py` exit 1：burn-down 未达标），
# 白跑一整轮 CI。形态属 migao-acceptance 的「空跑/假绿」——**没跑必须长得像没跑**（§16.7）。
#
# 判据（stdin: 文件路径一行一个 → stdout: 命中的受管面路径）：
#   · `.github/cases/`             —— 行为用例单一源（case-trust-gate / case-truth-check 的被测对象）；
#   · `.github/case-trust-*.json`  —— case_trust_gate 的**债务账本**（其 docstring §⑤ 明写
#                                     「改豁免清单」也算触碰受管面）；
#   · 两条生成物                    —— 生成物新鲜度校验的被测对象。
# ⚠️ **反向红线**（issue #4221 判据 2）：不在此列的变更集 ⇒ 该面门禁**不跑**，绝不因新增检查变红
#    —— 否则会把不碰用例库的 PR 卡在用例库上（与 `burn_down.scope=case_touching_prs` 的既有取舍
#    冲突，#4155）。
managed_case_paths() {
  grep -E '^(\.github/cases/.*|\.github/case-trust-(baseline|unimplemented)\.json|tests/agent_eval/eval_cases(/.*)?|docs/testing/mibao-verification-cases\.md)$' || true
}

# 变更集（CHANGE_SET，**共享实现**，见文件头）是否命中受管面。
# ⚠️ 用变量收结果再判空，**不要**写成 `… | grep -q .`：`grep -q` 命中即退，上游 `printf` 可能
#    吃 SIGPIPE ⇒ `set -o pipefail` 下函数返回非零 = 命中被读成不命中（**假绿**）。
cases_face_hit() {
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | managed_case_paths)"
  [ -n "$hit" ]
}

# cases 面门禁（**调用而非复制**，issue #4221 判据 3）：与 CI `pr-check` 的 `case-trust-gate` /
# `case-truth-check` job **同脚本同参数**（守卫 tests/unit_ci_workflows/test_verify_all_gate_parity.py
# 锁「CI 改了参数而本地没跟」的漂移）。任一子门禁非零 ⇒ 本函数非零。
# ⚠️ 生成物新鲜度**刻意不原地渲染**（CI 是原地渲染 + `git diff --exit-code`）：原地渲染会脏工作区，
#    故渲染到临时文件再比 —— 判定等价（render 确定性已实测），副作用为零。
# 只在 cases_face_hit() 为真时调用（未命中的声明在调用点，见 gate 档）。
cases_face_gate() {
  local hit rc=0
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | managed_case_paths)"
  echo "── [cases 面门禁] 命中受管面 —— 与 pr-check 同名 job 同脚本同参数 ──"
  printf '%s\n' "$hit" | sed 's/^/     /'
  python3 .github/case_trust_gate.py --base origin/main || rc=1
  python3 .github/truths.py check --templates .github/templates --cases .github/cases || rc=1
  # 生成物判定 = **单一实现**（`scripts/generated_artifacts_freshness.py`）—— CI 的
  # `pr-check` 同名步（`Generate + verify case artifacts`）与 **main 侧守护腿**
  # `.github/workflows/main-freshness-guard.yml` 调的是**同一个脚本、同一串参数**（不许各写一份）。
  # 出库形态（issue #8167 P1-1）：两个生成物**不入库** ⇒ `--write` 先就地生成（幂等），
  # 再判「没被塞回 git / 渲染可复现 / 落盘副本最新」；渲染器缺失、渲染失败、产出为空、
  # 取不到 git 事实一律 **fail-closed（非零）**（不许静默跳过）。
  # 退出码同源：非零 ⇒ rc=1（吞码 = 假绿，issue #4221 判据 3）。
  python3 scripts/generated_artifacts_freshness.py --write || rc=1
  # 残余未覆盖必须显式声明（issue #4221 判据 2）：report() 会把 `::warning::` 抬到控制台，
  # 免得 ✅ 被读成「CI 也会绿」。
  echo "::warning:: 本地 cases 面门禁**未覆盖**：CI 侧还有本地跑不了的格子 —— Case Trust 的 L0 退化守卫单测（tests/unit_ci_workflows/test_case_trust_gate.py）、追踪单状态查询（需网络；取不到时门禁自行打印「未跑判定」且不计入退出码）、以及 pr-check 的其它 job。**另：Case Trust 的逐条判定只读已提交 diff** —— 用例改动若尚未 commit，该判定是「未跑」而非「通过」（实测：未提交的注释型用例改动此处仍 ✅），故本项须在 commit 之后重跑（migao-dev-flow §2.1）。CI 仍是权威（issue #4221 边界）。"
  return "$rc"
}

gate_check() {
  echo "── [QA Growth Gate] 本地预检（与 pr-check qa-growth-gate 同规则，含 G5 case_ids 追溯）──"
  # 变更集来源是**共享实现**（committed_changes/worktree_changes，见文件头）—— 别在这里另写一套。
  # 两条判据都必须拿：「因为没提交所以扫不到」与「确实没有变更」必须可区分
  # （issue #3724：旧实现把两者一视同仁地打印「跳过」+ return 0 = ✅ 假绿）。
  CHANGED=$(committed_changes)
  UNCOMMITTED=$(worktree_changes)
  # 工作区新增/未跟踪的**候选**文件（弱断言扫描必须能看到它们，见下）。
  # ⚠️ 这里**只收候选**、不判「是不是测试文件」：那句判定必须与 CI 同源，唯一实现在
  #    `.github/growth_gate.py::_is_test_file`（issue #4077）。此前这里内联了一份
  #    `grep -iE 'test|spec'`，与 CI 的内联 grep 是**两套判据** ⇒ 两边结论可以不同（见下注释）。
  # ⚠️ 用 `awk`（POSIX）而非 `sed 's/^\(A\|??\)…'`：`\|` 交替是 GNU 扩展，macOS 自带
  #    BSD sed 不认（静默不匹配 ⇒ 工作区新增文件又被漏扫，缺陷原地复发，实测）。
  # 扩展名过滤留着：它等价于 `_is_test_file` 的第一道判据，作用是**别把二进制/大文件**
  # 传给扫描器（否则 fail-closed 直接报错，见 `find_weak_asserts` 的 ValueError）。
  WORKTREE_NEW_CANDIDATES=$(printf '%s\n' "$UNCOMMITTED" | awk '$1=="A"||$1=="??"{print $2}' \
    | grep -E '\.(py|java|ts|tsx)$' || true)
  GATE_RC=0
  BLOCKERS=0
  if [ -n "$CHANGED" ]; then
    python3 .github/growth_gate.py --files $CHANGED \
      --tech-stack .github/tech-stack.yml \
      --exemptions .github/qa-exemptions.yml \
      --check-cases .github/cases \
      --json --json-file /tmp/growth-gate-local.json
    GATE_RC=$?
    BLOCKERS=$(python3 -c "import json;print(json.load(open('/tmp/growth-gate-local.json')).get('blocker_count',0))" 2>/dev/null || echo 1)
  elif [ -z "$UNCOMMITTED" ]; then
    echo "  ⚠️ 无变更或无法对比 origin/main，跳过"
    return 0
  fi
  # 覆盖范围声明（issue #3724）：按已提交 diff 扫描的部分看不到未提交改动 ——
  # 必须**点名**这个范围，否则「没提交」会退化成「没有变更」（旧实现在这里打印「跳过」+ return 0）。
  # ⚠️ 「仅未提交」**不构成失败**：`quick` 在第一次 commit 之前跑是正当工作流，
  #    只因「还没提交」就 ❌ 是**假红**。失败必须意味着一件真事 —— 扫到了问题（弱断言命中 /
  #    blocker），所以本函数对未提交只做三件事：并入弱断言扫描集、如实声明未覆盖范围、给出处置。
  if [ -n "$UNCOMMITTED" ]; then
    echo "::warning:: gate 预检**未覆盖**未提交改动：工作区有未提交改动，而「缺测/case_ids 追溯」按已提交 diff（origin/main...HEAD）扫描 ⇒ 这部分**未被检查**（原因：尚未提交 ≠ 没有变更；弱断言检查已改成同时看工作区）。处置：git commit 后重跑，可覆盖全部范围（migao-dev-flow §2.1）。"
  fi
  # 弱断言检查：**扫描集 = 新增文件里落在共享选取集内的那些**（issue #4077 + #5477）。
  # 选取集的**唯一实现** = `.github/growth_gate.py::select_weak_scan_files`（按**全路径**含
  # test|spec + 扩展名）；`--new-tests-only` 施加它，并把**同一份清单**打到日志
  # （与 CI 的 `--select-weak-files` 输出逐字相同 ⇒ 两侧可逐字对比）。
  # ⚠️ 此前两侧**判据不同**：CI 内联 `grep -iE 'test|spec'`（全路径）、本地 `_is_test_file`
  #    （只看文件名）⇒ 同一批改动在两侧得到不同的判据集合（本地绿 / CI 红，issue #5477）。
  # ⚠️ 现在两侧**判定相同**（同一函数），差别只在**候选源**：
  #   · CI：`git diff --diff-filter=A origin/main...HEAD` —— PR 的改动必然已提交；
  #   · 本地：上面那份 ∪ **工作区**新增/未跟踪文件 —— 本地可能还没提交，不并入则「提交前跑」
  #     对该文件是空跑（issue #3724）。工作区里的文件**尚未被跟踪**，故用 `git status --porcelain`。
  # 本函数只负责**收候选**（剔除谁、扫谁都由共享选取集打印到日志）。
  # ⚠️ 不变量（两地必须一致）：**新增源文件（如 app/**/x.py）不参与弱断言扫描** —— 给它扫弱断言
  #    会报出 CI 不会报的**假红**（#4077 现场：`app/services/greeting.py` 被当测试文件报 1 处弱断言）。
  #    反向不变量见守卫 `tests/unit_ci_workflows/test_growth_gate_fail_closed.py`：真弱断言测试
  #    必须**两边都红**；两侧**集合相等**见守卫
  #    `tests/unit_ci_workflows/test_new_test_selection_parity.py`（issue #5477 的判据）。
  NEW_CANDIDATES=$( { git diff --diff-filter=A --name-only origin/main...HEAD 2>/dev/null || true; \
                      printf '%s\n' "$WORKTREE_NEW_CANDIDATES"; } | sort -u | grep -v '^$' || true)
  if [ -n "$NEW_CANDIDATES" ]; then
    echo "  🔍 扫描新增测试文件的弱断言"
    if [ -n "$WORKTREE_NEW_CANDIDATES" ]; then
      echo "  ⚠️ 候选集已并入工作区未提交的新增文件（未 commit，CI 尚看不到）："
      printf '%s\n' "$WORKTREE_NEW_CANDIDATES" | sed 's/^/     /'
    fi
    python3 .github/growth_gate.py --check-weak --new-tests-only --files $NEW_CANDIDATES || GATE_RC=1
  fi
  # 存量弱断言锚点（issue #5080 盲区②）：上面那步只扫**新增**文件 ⇒ 存量永久免疫、
  # 没有燃尽出口。本步给存量一个「只许非增」的机械载体（`--check-weak-baseline`）：
  # 账本 `.github/weak-assert-baseline.json` 是锚点快照，任一文件越过锚点、或出现新入账文件
  # ⇒ 非零；账本损坏/扫描失败 ⇒ 非零（fail-closed）。
  # ⚠️ 与上一检查**互补、不替代**：新增文件仍由 `--check-weak` fail-closed。
  # ⚠️ 账本不存在 ⇒ 本工作区**显式声明「未跑」**（不是「通过」）：harness 桩仓库
  #    （如 tests/unit_ci_workflows 里复制本脚本的最小仓库）不携带账本，此处置零；
  #    权威判据在 CI —— 守卫 `tests/unit_ci_workflows/test_weak_assert_blindspots.py`
  #    直接读真账本并做自洽校验，**删掉账本即判红**（缺口不在这里，见该文件的账本测试）。
  WEAK_LEDGER=".github/weak-assert-baseline.json"
  if [ -f "$WEAK_LEDGER" ]; then
    echo "  🔍 存量弱断言锚点（只许缩短；新增文件由上一检查 fail-closed）"
    python3 .github/growth_gate.py --check-weak-baseline || GATE_RC=1
  else
    echo "::warning:: 存量弱断言锚点检查**未跑**：$WEAK_LEDGER 不存在 —— 这不是「通过」（CI 守卫测试会对缺失/损坏的账本判红）。"
  fi
  case_coverage_check || GATE_RC=1
  [ "$GATE_RC" -eq 0 ] && [ "$BLOCKERS" = "0" ]
}

# ── bmini 腿（本单新增）：本地门禁矩阵的缺口 —— 改 bmini 的包此前只能手工跑 ────────────────
# 为什么单独成腿（实测缺口，不是推断）：`frontend/bmini-app`（Taro 一源双编译，B 端 h5 + 小程序）
# 此前在 `./verify-all.sh` 里**没有任何腿** ⇒ 改 bmini 的包在本地拿不到 tsc/jest/build 覆盖，
# 只能手工跑（最近两个 bmini 包的回报里逐字写着「手工跑了三条」）；而 CI 侧有两条腿
# （`.github/workflows/bmini-app.yml` 的 typecheck+单测 / build h5+weapp）⇒ **缺口只在本地**，
# 代价 = 一轮 CI 往返。本块只补本地门禁，**不动 CI**。
#
# 触发面 = 该腿**判定对象的输入闭包**（唯一实现就在下面这个函数里）：模块目录本身 + 它 import / **现取**到的
# **跨目录**仓内文件（现取 4 个：① frontend/admin-web/src/lib/print-media.json，被 bmini 的
# src/utils/inbound/truth.ts import；② backend/ai-agent-service/app/api/chat.py，被
# frontend/bmini-app/tests/chat-empty-state.test.tsx **现取**当「快捷入口单一真值」（issue #6476）；
# ③ frontend/bmini-app/report-h5/src/shipment.mjs，被
# frontend/bmini-app/tests/ship-label-rows-parity.test.ts **现取**当「发货联行清单同源」真值
# （issue #8287：/w/ 行清单改了而 bmini 不重跑 = 两端悄悄对不上，且没有别的腿会发现）；
# ④ frontend/admin-web/src/lib/kf-session-status.ts，被 frontend/bmini-app/tests/kf-seat-parity.test.ts
# **现取**当「发不出去口径同源」真值（issue #9759：PC 改了原因文案 / 状态集合而手机端不跟 = 静默漂移）——
# 前两条漏跑 = 空态文案 / 打印纸型与入口对不上没人发现）。闭包由判据
# `tests/unit_ci_workflows/test_local_gate_matrix.py` 现取（C5：跨目录输入被谓词命中或登记在
# local_gate_matrix.json 的 trigger_face_uncovered_inputs，未登记即红），
# 故**未来新增一条跨目录输入不会静默漏过**（本行就是被该判据抓出来后补的）。
# ⚠️ 触发面**故意不照抄** CI 的谓词（CI = `frontend/bmini-app/|tests/|\.github/`）：`tests/` 与
#    `.github/` 的改动**影响不到** tsc/jest/build 的结果，照抄只会让不相关的改动多等 3~5 分钟。
# 命中判定与 cases_face_hit() / redproof_face_hit() **同款**：用变量收结果再判空，**不要**写成
# `… | grep -q .` —— `grep -q` 命中即退，上游 printf 吃 SIGPIPE ⇒ `set -o pipefail` 下
# 「命中」被读成「不命中」= 假绿。
bmini_face_paths() {
  # `frontend/admin-web/src/lib/kf-ai-sessions\.ts$`（issue #9760）：bmini 的 `tests/seat-ai-band.test.ts`
  # 读 PC 的分档/徽标真值源码做逐字同源比对 ⇒ 同 `kf-session-status.ts` 一样纳入谓词。
  #
  # `assets/brand/logo-144\.png$`（issue #8614 / PR #8616）：bmini 的 `tests/brand-logo.test.ts`
  # 逐字节读仓根这份品牌标位图 ⇒ 它是本腿判定对象的**跨目录输入**。登记进
  # `trigger_face_uncovered_inputs` 的出口走不通（那份台账 **只许缩短**，实测 3 > 上限 2 直接红），
  # 所以按判据自己给的出口 ① **纳入谓词**：换图时 bmini 腿真跑一遍，比"换图后没人验"更安全。
  grep -E '^(frontend/bmini-app/|frontend/admin-web/src/lib/print-media\.json$|frontend/admin-web/src/lib/kf-session-status\.ts$|frontend/admin-web/src/lib/kf-ai-sessions\.ts$|frontend/admin-web/src/config/kf-quick-replies\.ts$|backend/ai-agent-service/app/api/chat\.py$|frontend/bmini-app/report-h5/src/shipment\.mjs$|assets/brand/logo-144\.png$|docs/testing/terminal-shell-capability-matrix\.md$|frontend/admin-web/tailwind\.config\.ts$)' || true
}
bmini_face_hit() {
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | bmini_face_paths)"
  [ -n "$hit" ]
}

# ── ci-helper 腿（issue #5770）：CI 的 `ci workflow helper unit tests` 在本地**没有对应腿** ────────
# 病根（本会话实测：为它白烧 3 轮 CI，每轮 ≈16.5 分钟）：那条 job 跑的是 `tests/unit_ci_workflows/**`
# 一整套判据，而本地 gate **一条都不跑**（只在控制台打一行「残余未覆盖」）⇒ 改 `.github/**` 的包
# 只能等 CI 才知道红；而三次红的内容**全部**可在本地复现（未登记 / 同源契约 / 弱断言字面量）。
# 触发面 = 那条 job 判的对象：`.github/**`（workflows 与用例工具）与 `tests/unit_ci_workflows/**`（判据本体）。
#   ⚠️ 刻意**不**纳入 `frontend/**` 之类：那会让每个前端 PR 都多等 ≈16 分钟，而前端面的弱断言
#   已由 gate 档的 growth gate 扫到（实测：本会话那次正是它先抓到的）。
ci_helper_face_paths() {
  grep -E '^(\.github/|tests/unit_ci_workflows/)' || true
}
ci_helper_face_hit() {
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | ci_helper_face_paths)"
  [ -n "$hit" ]
}
admin_web_face_hit() {
  # issue #7653：gate 档的 admin-web 类型检查腿按变更集派发（与 bmini 腿同形：未命中 ⇒ 不派发 + 显式「未跑」）。
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | admin_web_face_paths)"
  [ -n "$hit" ]
}
ci_helper_leg() {
  # 与 CI 的 `Run ci workflow helper tests` **同一条 pytest 命令**（argv 逐字一致；
  # 判据 = tests/unit_ci_workflows/test_ci_helper_leg.py 现取 pr-check.yml 比对）。
  # 本机未装 pytest ⇒ 非零 ⇒ 记 ❌（fail-closed：命中面时不许静默绿）。
  # `-n 4`（issue #5814）：与 CI **同一个并行度** —— 只改一边 ⇒ 同源契约判红
  # （tests/unit_ci_workflows/test_ci_helper_leg.py）；改了没同步形态台账 ⇒
  # tests/unit_ci_workflows/test_helper_leg_execution_shape.py 判红。
  # ── **分片**（issue #6164，2026-10-03；**四片** = issue #9102，2026-11-24）────────────────
  # CI 把这条腿拆成四片**并行 job**（matrix + `MIGAO_CI_HELPER_SHARD`）；本地按**同一分片规则**
  # **顺序**跑四片：本机是**一台共用 CPU 的机器**，几片并行只会互相抢核（CI 上各片是不同 runner，
  # 那才叫并行）⇒ 顺序跑完的**并集**与 CI 完全一致。
  # 分片选择走**环境变量** ⇒ 命令行逐字未改（同源契约照旧成立；`-n 4` 也照旧）。
  # 判据：tests/unit_ci_workflows/test_helper_leg_execution_shape.py 现取本函数 —— 必须看到
  # **恰好四片**，且片名与 CI matrix / 台账 `shape.shards` **三方一致**（少一片 ⇒ 本地覆盖缩水 ⇒ 红）。
  # ⚠️ 每片**逐片显式**写出，不写成 `for` 循环：循环里可以塞任意东西 ⇒ 「到底跑的是哪几片」
  #    在文本上不可读（判据也就只能猜）。显式写下 = 判据能逐字现取。
  local ci_helper_rc=0
  MIGAO_CI_HELPER_SHARD=1/4 \
    python3 -m pytest tests/unit_ci_workflows -q --tb=short -p no:cacheprovider -n 4 --timeout=300 --timeout-method=signal || ci_helper_rc=1
  MIGAO_CI_HELPER_SHARD=2/4 \
    python3 -m pytest tests/unit_ci_workflows -q --tb=short -p no:cacheprovider -n 4 --timeout=300 --timeout-method=signal || ci_helper_rc=1
  MIGAO_CI_HELPER_SHARD=3/4 \
    python3 -m pytest tests/unit_ci_workflows -q --tb=short -p no:cacheprovider -n 4 --timeout=300 --timeout-method=signal || ci_helper_rc=1
  MIGAO_CI_HELPER_SHARD=4/4 \
    python3 -m pytest tests/unit_ci_workflows -q --tb=short -p no:cacheprovider -n 4 --timeout=300 --timeout-method=signal || ci_helper_rc=1
  return "$ci_helper_rc"
}

# ── 模块触发面（快循环档 fail-closed 的**单一实现**，#5707 的 FM-E10 收口）───────────────────
# 谓词 = 「本次变更集是否命中这条腿**判的对象**」。三件事必须一起成立（判据现取核对，见
# tests/unit_ci_workflows/test_local_gate_matrix.py 的 C5/C9）：
#   ① 谓词至少命中该模块目录本身；
#   ② 该模块源码里逃到本模块之外的**仓内输入**必须在谓词内（C5 现取 `escaping_inputs`，未登记即红）；
#   ③ 射程要能被判据读出（每条谓词里恰一条 `grep -E '<谓词>'`）。
# ⚠️ 新增一处跨目录 import / 新增一处「测试读后端源码」⇒ C5 判红 ⇒ 把路径加进对应谓词
#    （**不要**往 `trigger_face_uncovered_inputs` 加条目：那张台账只许缩短）。
admin_api_face_paths() {
  grep -E '^backend/admin-api/' || true
}
ai_agent_face_paths() {
  grep -E '^backend/ai-agent-service/' || true
}
admin_web_face_paths() {
  # ⚠️ 尾部这批是**现取**（判据 C5 的 escaping_inputs）的跨目录输入：admin-web 的**测试**直接读这些
  #    后端源码做逐值比对（例：tests/unit/lib/craft-calc-glossary.test.ts 读 CraftCalcConfig*.java /
  #    schema.sql / routing.py；craft-auto-features.test.ts 读 curtain_calc.py）⇒ 改了它们而
  #    node_modules 缺，那些比对一条都不会跑 = 同一形态的静默绿。`migration-archive` 是**目录**形态，
  #    故不写尾斜杠：它自身与它下面的文件都被命中。
  #    #6668 追加：几何判据（tests/unit/design-baseline-geometry.test.ts）读**验收探针**
  #    （acceptance/2026-10-10-admin-web-6668/admin-web-geometry-probe.mjs）核「读数入口还在 + 阈值一致」
  #    ⇒ 探针被改而这条腿不跑 = 漏面（同款静默绿），故纳入本面。
  #    #6461 追加三条（同一形态：本站测试读**别的模块**的源码做逐值比对）：
  #      ① `dto/SavingMetricViews.java` —— 来源组枚举全集（映射表覆盖判据的**真值**在服务端）
  #      ② `frontend/bmini-app/src/utils/cohort-groups.ts` —— 两端文案同源（副本逐项相等）
  #      ③ `frontend/bmini-app/src/components/cards/BatchStockCard.tsx` —— 两端渲染面零 `cohortLabel`
  #      ⇒ 改任一处而本站不跑 = 「服务端加了枚举 / 两端文案漂了」这两类静默绿。
  grep -E '^(frontend/admin-web/|frontend/bmini-app/(src/utils/cohort-groups\.ts|src/components/cards/BatchStockCard\.tsx)|acceptance/2026-10-10-admin-web-6668/|backend/ai-agent-service/app/(tools/curtain_calc|production/routing|vision/targets)\.py|backend/admin-api/src/main/(resources/db/(init/schema\.sql|migration-archive)|java/com/migao/admin/(entity/CraftCalcConfig|service/CraftCalcConfigService|dto/SavingMetricViews)\.java))' || true
}
worker_h5_face_paths() {
  # frontend/shared 是本腿的跨目录输入（operation-display.mjs 被 render.mjs 与测试执行）。
  # frontend/admin-web/tailwind.config.ts 是**工人端调色板的真值源**（issue #7237：
  # tests/worker-h5-theme-parity.test.mjs 逐值对账 primary/neutral/accent）⇒ 商家端改一阶，
  # 本腿必须重跑（否则「工人端没跟上」这条判据在不命中 paths 的 PR 上永远不跑 = 漏面）。
  # docs/testing/terminal-shell-capability-matrix.md 是**壳差异矩阵判据的输入**（issue #8609 C 包：
  # tests/worker-h5-8609-shell-matrix.test.mjs 的元守卫 d 逐档名读它）⇒ 改这份文档必须重跑本腿，
  # 否则「文档说一套、判据判一套」在不命中 paths 的 PR 上不会有人发现（判据 C5 会判「跨目录输入未覆盖」）。
  # 工人端共享业务层（issue #10298 试点）与发布拷贝脚本同属本腿输入（C8 判据：改 shared / 拷贝脚本必须重跑）。
  grep -E '^(frontend/bmini-app/report-h5/|frontend/bmini-app/shared/|frontend/bmini-app/scripts/copy-report-h5\.mjs$|frontend/shared/|frontend/admin-web/tailwind\.config\.ts$|docs/testing/terminal-shell-capability-matrix\.md$)' || true
}
# 命中判定与 cases_face_hit() / redproof_face_hit() / bmini_face_hit() **同款**：用变量收结果再判空，
# **不要**写成 `… | grep -q .` —— `grep -q` 命中即退，上游 printf 吃 SIGPIPE ⇒ `set -o pipefail` 下
# 「命中」被读成「不命中」= 假绿。⚠️ 参数是**谓词函数名**（不是谓词本身）：四个谓词共用这一处判定。
face_hit() {
  local hit
  hit="$(printf '%s\n' "${CHANGE_SET:-}" | "$1")"
  [ -n "$hit" ]
}
bmini_leg() {
  # 六件与 CI **逐字同命令**（判据 = test_local_gate_matrix.py::test_local_leg_commands_match_ci，
  # 现取 CI YAML 逐条比对 ⇒ 两侧漂移即红），顺序同 CI：
  #   typecheck/单测 → h5 构建 → weapp 构建 → 几何 e2e 腿（issue #5759：装依赖 → 跑 spec）。
  # ⚠️ 几何腿**自己构建**（配置加载期用 `tests/xiaobu_dist_freshness.py ensure`）：CI 侧因此**没有**
  #    独立的 Build H5 步骤 —— 同一命令在 CI 腿里只许出现一次（同序判据按首次出现取位置）。
  # ⚠️ 用 `bash -c "cd …"` 而不是在函数里裸 `cd`：后者会改掉本脚本**后续检查**的 cwd（既有腿同款写法）。
  # ⚠️ 几何腿首次会下 chromium（约 130MB；已装则秒过）。
  bash -c "cd '$ROOT/frontend/bmini-app' \
    && echo '▶ npx tsc --noEmit' && npx tsc --noEmit \
    && echo '▶ npm test' && npm test \
    && echo '▶ npm run build:h5' && npm run build:h5 \
    && echo '▶ npm run build:weapp' && npm run build:weapp" \
  && bash -c "cd '$ROOT/tests' \
    && echo '▶ npm ci（tests 依赖）' \
    && npm ci --prefer-offline --no-audit --no-fund
npx playwright install chromium --with-deps \
    && echo '▶ npx playwright test specs/bmini/ --config=playwright.bmini.config.ts' \
    && npx playwright test specs/bmini/ --config=playwright.bmini.config.ts"
}

# ai-agent 测试选择（2026-09-14，issue #3680）：quick 与 full 共用**同一选择集**。
# ⚠️ 禁止改回 glob 白名单（旧写法：`tests/unit tests/test_tools_*.py tests/test_graph_*.py
#    tests/test_intent_router.py`）——那是**失败开放**的：当时 `tests/` 顶层 169 个测试文件，
#    白名单只匹配 42 个，其余 127 个（~75%）被**静默跳过**（不报错、无提示、退出码 0）。
#    实证：PR #3674 本地 quick 绿、CI 红在 `tests/test_order_create_quantity_bounds.py`
#    （#3622 的 L0 静态不变式），本地没有任何一层能看到它。
#    `tests/` 目录选择是**失败关闭**的（新增顶层文件默认被覆盖）⇒ 缺陷不会复发。
#    守卫：tests/unit_ci_workflows/test_verify_all_quick_scope.py（L0 静态不变式，必红）。
#    （上表的文件数会随迭代漂移，守卫锁的是"选择集 = tests/ 目录"这一不变式，不是数字。）
AI_AGENT_TESTS="tests/ -q --no-cov -n 4"

MODE="${1:-quick}"
# ⚠️ 用法校验用 `if` 而不是第二个 `case "$MODE" in`：脚本里**只能有一个**顶层
#    `case "$MODE" in`（模式分支所属的那个）—— L0 守卫 `test_verify_all_quick_scope.py`
#    的 `_mode_block()` 按「第一个顶层 case」定位模式分支，多一个 case 会让它找不到 `quick)`。
if [ "$MODE" != quick ] && [ "$MODE" != full ] && [ "$MODE" != frontend ] && \
   [ "$MODE" != backend ] && [ "$MODE" != agent ] && [ "$MODE" != gate ] && \
   [ "$MODE" != redproof ]; then
  echo "用法: $0 {quick|full|frontend|backend|agent|gate|redproof}"
  exit 2
fi


# ══════════════════════════════════════════════════════════════════════════════════════
# 套件内全量入口的**角色判定**（issue #6084）—— 子包 worktree 里**拒绝**直跑全量
# ══════════════════════════════════════════════════════════════════════════════════════
# ## 病灶（两条实测事实，不是推断）
#
# ① 2026-10-02：在**集成 worktree** 里跑全量 gate，**挂死 26 分钟并握着机器级重活锁**
#    （`#6076` / PR `#6077` = `cbd0b9173` 修的是那个**死锁**）。**修好不等于不会再被误跑** ——
#    误跑的入口仍然敞开。
# ② 在**子包 worktree** 里跑全量 = 把「批次那一次」**提前烧掉**（D 口径的全部意义就是**一批一次**），
#    还会跟别人的重活抢同一把机器锁。
# ⇒ 本块把「子包不许跑全量」从**纪律**变成**机制**：出声、可归因、可在命令行显式绕过。
#
# ## 角色按**现取的事实**判（不许依赖 agent 自报）
#
# | 角色 | 判定依据（现取） | 处置 |
# |---|---|---|
# | `primary` | `git rev-parse --absolute-git-dir` == `--git-common-dir` | 放行（人工 / 批次的**一次性**全量在这里跑） |
# | `batch-integration` | 上述不等，**且** `--git-path ${MARKER}` 处有标记 | 放行（`batch-gate.sh` 留的标记） |
# | `package` | 上述不等，**且**没有标记 | **拒绝**（exit 5，在任何重活之前） |
# | `ci` | `CI` 为真 | 放行（托管 runner 不占本机资源） |
# | `unknown` | git 不可用 / 工作树外 | **拒绝**（fail-closed，绝不猜） |
#
# ## 标记为什么是**文件**（why 不用名字前缀 / 环境变量）
#
# · **名字前缀会漂**：`batch-gate.sh --in <任意路径>` 形态建出来的集成 worktree 不叫 `batch-*`
#   ⇒ 按名字判会把合法的集成面误拒；而 `migao-wt/batch-*` 这种名字**任何人手建一个就有**——
#   假绿方向。
# · **环境变量会被子包自己 export**：那等于把「我是谁」交给**被判对象自报**，判据就没意义了。
# · 标记路径由 `git rev-parse --git-path` **现取**（= `.git/worktrees/<name>/…`）：**不在工作树里**
#   ⇒ 不会被 `git add -A` 带进提交、不污染 `git status`，`git worktree remove` 时随
#   工作树管理目录一起消失（不残留）。
#
# ## 逃生口**只在命令行上可见**（`--allow-package-heavy`）
#
# 有意**不做**环境变量逃生口：本仓刚按 `#6056` 删掉一个不可见的（`MIGAO_BATCH_GATE_SKIP_READY`，
# YAGNI + 不可见）；判据也钉着「逃生口不得做成环境变量」这一条。
# 放行时**必须打印醒目一行**（绕过批次口径这件事本身要能被看见）。
# ══════════════════════════════════════════════════════════════════════════════════════

#: 批次集成 worktree 的标记文件名（`batch-gate.sh` 写入；本脚本只读）。
#: ⚠️ 名字里带 `-allow` 是**有意的**：读到它 = 「这个 worktree 被授权跑那一次全量」。
MARKER_NAME="migao-package-heavy-entry-allow"
LEDGER_SCRIPT="scripts/package-heavy-entry-ledger.sh"

#: 本次调用的**幂等键**（顶层生成一次并 export ⇒ 子 shell / 重复调用不会给同一次调用记两笔）。
#: 台账口径见 `scripts/package-heavy-entry-ledger.sh`。
: "${MIGAO_ROLE_LEDGER_ID:="$(date +%s).$$.${RANDOM:-0}"}"
export MIGAO_ROLE_LEDGER_ID

#: 台账追加（**拒绝路径与放行路径都记**）。台账不可用 ⇒ 出声警告但**不改判定**
#: （记账失败不得把「拒绝」变成「放行」—— 那正是本块要防的方向）。
record_verdict() {  # record_verdict <role> <refused|override> <why>
  local out
  out="$(MIGAO_ROLE_LEDGER_ID="$MIGAO_ROLE_LEDGER_ID" "$ROOT/$LEDGER_SCRIPT" append "$1" "$2" "$3" 2>&1)"
  case "$out" in
    recorded*) ;;
    *) echo "::warning:: 角色判定台账**没记上**（$1/$2）：$out" ;;
  esac
}

#: 「为真」判定（与 `scripts/machine-heavy-lock.sh` / `tests/unit_ci_workflows/conftest.py`
#: 的同名口径一致：非空且不是 `0` / `false` / `no` / `off`）。`CI` 与 `MIGAO_*` 开关共用这一处。
_env_truthy() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    ""|0|false|no|off) return 1 ;;
    *) return 0 ;;
  esac
}

#: `git rev-parse <参数…>` 的**单个**取值口：取不到（`git` 不在 PATH / 不在工作树里 /
#: 输出为空）⇒ **非零**。
#: ⚠️ 为什么必需（实测缺陷，本包修）：两个取值点各自独立调用 `git rev-parse` 时，
#:    **两次失败都返回空串** ⇒ `[ "$abs" = "$common" ]` 对 `""` 与 `""` 判**真** ⇒
#:    非 git 目录被算成 `primary`（= **放行**）。实测：`cwd=/tmp` 跑 `verify-all.sh quick`
#:    得 rc=**3**（「无变更」）而非**文档承诺**的 `unknown ⇒ exit 5` —— 这正是
#:    「fail-closed 写在文档里、没写在代码里」的形态。取值口把**退出码**与**空输出**
#:    收进同一条判据，`unknown` 才真的会走到拒绝分支。
_git_rev_parse() {
  local out
  out="$(git rev-parse "$@" 2>/dev/null)" || return 1
  [ -n "$out" ] || return 1
  printf '%s\n' "$out"
}

#: 角色判定（**纯函数**：只打印角色，不做 IO 副作用之外的判断）。
#: ⛔ 不许在这里 acquire —— 判定必须在**任何重活派发之前**（拿锁本身就是重活面的一部分）。
package_heavy_role() {
  local abs common
  #: `git` 不可用 / 工作树外 ⇒ **unknown**（调用方 fail-closed 拒绝）。
  abs="$(_git_rev_parse --absolute-git-dir)" || { echo unknown; return 0; }
  common="$(_git_rev_parse --path-format=absolute --git-common-dir)" || { echo unknown; return 0; }
  if [ "$abs" = "$common" ]; then
    echo primary                       # 主检出：人工 / 批次的**一次性**全量在这里跑
    return 0
  fi
  local marker
  marker="$(git rev-parse --git-path "$MARKER_NAME" 2>/dev/null)"
  if [ -n "$marker" ] && [ -f "$marker" ]; then
    echo batch-integration             # 判别读的是**标记**，不是名字前缀（判据：摘掉标记 ⇒ 拒绝）
    return 0
  fi
  echo package                         # linked worktree 且没有批次标记 ⇒ 子包 worktree
}

#: `--allow-package-heavy`：显式逃生口（**直接**给 flag，未包裹起来 ⇒ 本块的「环境变量逃生口」自证无假阳性）。
package_heavy_flag_given() {
  local a
  for a in "$@"; do
    case "$a" in
      --allow-package-heavy) return 0 ;;
    esac
  done
  return 1
}

package_heavy_guard() {
  if _env_truthy "${CI:-}"; then
    echo "⏭️ 角色判定未跑（CI 为真）—— 托管 runner 不占本机资源，本块不适用"
    return 0
  fi
  local role; role="$(package_heavy_role)"
  if package_heavy_flag_given "$@"; then
    # 醒目一行：绕过了批次口径这件事本身必须能被看见（不许静默放行）。
    echo "⚠️⚠️ **这是子包内直跑全量：绕过了批次口径** —— 那一次全量属于批次集成（本次角色：${role}）；"
    echo "     已由命令行 --allow-package-heavy 显式放行（台账记一条 override）。"
    if [ "$role" = "package" ] || [ "$role" = "unknown" ]; then
      record_verdict "$role" override "--allow-package-heavy（命令行显式）"
    fi
    return 0
  fi
  case "$role" in
    primary|batch-integration) return 0 ;;
  esac
  local marker_path
  marker_path="$(git rev-parse --git-path "$MARKER_NAME" 2>/dev/null || echo "<?>")"
  echo "⛔ 套件内全量入口被**拒绝**（exit 5）—— 本次**没有跑**任何检查（这不是「通过」）"
  # 归因（`role` / `marker` / 台账原因）**按角色拆开**（issue #6101 复核发现）：`unknown`
  # （= **不是 git 仓库 / `git` 不可用**）原先共用 `package` 的措辞与台账原因 ⇒ 行为对（rc=5）
  # 但**归因错** —— 而这条台账正是角色读数的仪表，归因错会污染后续裁定。
  # ⚠️ 两条路径必须**各自三点齐全**（为什么 / 替代 / 真要跑）：拆归因不许把出口也拆掉。
  if [ "$role" = "unknown" ]; then
    echo "   为什么  ：**当前不是 git 仓库**（或 \`git\` 不可用）⇒ 判不出角色（fail-closed）："
    echo "             cwd=$(pwd)"
    echo "             取不到坐标：git-dir=$(git rev-parse --absolute-git-dir 2>/dev/null || echo '取不到')"
    echo "                         common-dir=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo '取不到')"
    echo "             ⚠️ 判不出角色时**不猜**（不按名字 / 环境变量兜底）：拿不准就不许跑全量（issue #6084）。"
  else
    echo "   为什么  ：当前工作区是**子包 worktree**（linked worktree 且没有批次标记）："
    echo "             $(git rev-parse --show-toplevel 2>/dev/null || pwd)"
    echo "             D 口径 = **一批只跑一次**全量，那一次属于**批次集成**；在这里直跑会把它**提前烧掉**，"
    echo "             并与别人的重活抢同一把机器级锁（issue #6084）。"
    echo "             判定：git-dir=$(git rev-parse --absolute-git-dir 2>/dev/null || echo '?')"
    echo "                   = common-dir=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo '?')；"
    echo "                   标记 ${marker_path} 不存在"
  fi
  echo "   替代    ：① 包内只跑**定点判据**（子集 ⇒ 不拿锁、可与其它包并行）"
  echo "             ② 一批（多包）的那一次全量 ⇒ ./scripts/batch-gate.sh <分支...>（它自己 merge 串行 + 跑一次）"
  echo "             ③ 单包的一整套 ⇒ 交给 CI（每 PR 并行，仍是权威）"
  echo "   真要跑  ：显式加 --allow-package-heavy（命令行可见；会打印醒目一行 + 台账记一条 override）"
  echo "   现场读取：./scripts/machine-heavy-lock.sh status"
  if [ "$role" = "unknown" ]; then
    record_verdict "$role" refused "判不出角色（非 git 仓库 / git 不可用）"
  else
    record_verdict "$role" refused "子包 worktree 直跑全量（无批次标记）"
  fi
  return 5
}


# ⚠️ **必须先于「禁空跑」判定**（本包修，实测缺陷）：角色守卫原先排在下面那段之后 ⇒
#    非 git 目录里变更集**也**算不出来（`origin/main` 都没有）⇒ 脚本先走「无变更 ⇒ exit 3」
#    早退，**永远走不到拒绝分支** ⇒ 文档承诺的「`unknown` ⇒ `exit 5`」在行为面上不成立
#    （实测：`cwd=/tmp` 得 rc=3；而 `exit 3` 会被读成「你没改东西」= 错误归因）。
#    顺序即语义：**角色被拒 ⇒ 什么都没跑** ⇒ 优先于变更集读数（变更集是「跑什么」的输入，
#    角色是「能不能跑」的前提）。
# ⚠️ 也必须在**任何重活派发之前**（也在 `macquire` 之前：拿锁本身就是重活面）。
#    判据点：① 拒绝发生在任何 pytest 之前（PATH 桩 / 审计钩子可证）；
#              ② `package_heavy_guard` 的直接调用出现在 `macquire` 之前（现取顺序，不是文本 grep）。
package_heavy_guard "$@"
PKG_RC=$?
if [ "$PKG_RC" -ne 0 ]; then
  exit "$PKG_RC"
fi

# ── 禁空跑（2026-09-15 固化）────────────────────────────────────────────────
# 为什么（实测）：在**干净 worktree、detached HEAD == origin/main（零 diff）**上跑
# `./verify-all.sh quick` 会得到「5 通过 / 2 失败」—— 但那是一次**空跑**：
#   · `gate` 预检必然走「无变更…跳过」分支（它按 diff 扫描）；
#   · 其余检查对一棵与 main **完全一致**的树没有边际信息（绿了也不代表你的改动没问题 ——
#     你根本没有改动）。
# 把这种运行读成「验证通过」= migao-acceptance v1.3 的「空跑」（绿了但没跑）。
# 判据复用 gate_check() 的变更集来源（committed_changes/worktree_changes，**不写第二套**）。
CHANGE_SET="$( { committed_changes; worktree_changes | awk '{print $NF}'; } \
  | grep -v '^[[:space:]]*$' | sort -u )"
if [ -z "$CHANGE_SET" ]; then
  echo "⏭️  无变更 ⇒ 未执行任何检查（这不是通过）"
  echo "     判据：git diff --name-only origin/main...HEAD 与 git status --porcelain -uall 均为空"
  echo "     处置：先改代码并提交，再跑验证 —— 在零 diff 的树上跑验证没有边际信息（空跑）。"
  exit 3
fi
# ⚠️ 措辞避让：这行**不得**含「未提交」三字 —— `test_gate_uncommitted_noop.py` 用
# 「无未提交改动时控制台不得出现『未提交』」做**防误伤**断言，这里的结构性提示会误触它。
echo "变更集：$(printf '%s\n' "$CHANGE_SET" | grep -c .) 个文件（origin/main...HEAD ∪ 工作区改动）"

# ── 机器级重活并发准入（issue #5814）──────────────────────────────────────────
# 为什么（2026-09-30 14:24 CST 现场实测，不是推断）：三份**同样的**全量 `tests/unit_ci_workflows`
# 同时跑在 8 核开发机上 —— ① 自托管 runner 的 CI job（现已停用）② 本会话一个 subagent
# ③ **另一个会话**一个 subagent（`migao-wt/orders-new-batch5`）；外加 6 个 `node (vitest)` 孤儿
# （PPID=1）烧了 28 分钟；`load average` 一度 45.44。3 份里 2 份是 agent 会话造成的 ⇒ 类级病 =
# **同一台机器上的重活没有并发准入**（与 runner 无关）。
#
# 🔻 **射程（v1.96.0 改判，issue #5863）**：**所有会跑全量测试的档都拿锁**
#    （`quick` / `full` / `frontend` / `backend` / `agent` / `redproof` / `gate`）。
#    原实现只包 `gate`，理由写的是「其余档不是同一台机器上的重活」—— **那个前提与事实不符**：
#      · `full`  = 三模块**全量**单测（本脚本自己的档位说明：~10-15 分钟）
#      · `quick` = 三模块全量（~3-5 分钟）；`frontend`/`backend`/`agent` = 单模块**全量**
#      · `redproof` = 红证机具**实跑**，其档内注释逐字写着「单机具实测 2~30 分钟」
#    实测（2026-10-01）：`gate` 持锁期间 `load average` **16.71 / 28.71 / 20.14**（8 核），
#    而单份档的内部并行最多打满 ~8 核（同日早先采样 9.01）⇒ **锁外确有重活在同跑**，
#    准入形同虚设（这比「等待不公平」更根本：前者是排队问题，后者是漏检）。
#    ⚠️ 未知 / 空档位**不拿锁**（避免把「未初始化 MODE」也串行化）—— 判据的正反两侧都钉着。
#
# ⚠️ 不改变本脚本既有的三态语义（✅ / ❌ / ⏭️）：准入在最外层，拿不到锁时**非零退出 + 出声**，
#    不是静默跳过、也不是记成通过（本仓口径：「没跑」必须长得像「没跑」）。
heavy_lock_wanted() {
  # ⚠️ **刻意不用 `case "$MODE" in`**（2026-10-01 实测，issue #5863）：本脚本有**多个判据**靠
  #    **文本定位**「顶层 `case "$MODE" in`」，函数里再写一个**同名** case 会让它们认错对象：
  #      · `test_verify_all_quick_scope.py::_mode_block` 取**第一个**匹配 ⇒ 报「顶层 case 里找不到 `quick)` 分支」
  #      · `test_machine_heavy_lock.py::test_acquire_happens_before_any_heavy_dispatch` ⇒ 报「接线顺序错」
  #    用 `for` 列档位既避开这个陷阱，语义也更直白（判据读的是本函数的**现取行为**，与写法无关）。
  local tier
  for tier in quick full frontend backend agent redproof gate; do
    [ "$MODE" = "$tier" ] && return 0
  done
  return 1
}
macquire() {
  heavy_lock_wanted || return 0
  local rc=0
  # `MIGAO_HEAVY_WAIT=<秒>`：**显式**选择「排队等待」（由锁脚本内部轮询，2~5s 抖动 + 到点即止）。
  # ⚠️ **未设置时行为一字不改**：拿不到锁仍**立即**拒绝 + 出声 —— 那是既有机制与可见性（见 §27），
  #    本开关只是给「我愿意排队」的调用方一个合规入口（2026-10-01 issue #5863：默认语义不排队，
  #    客户端各自自旋时，用固定长间隔重试的那一方会被系统性饿死）。
  if [ -n "${MIGAO_HEAVY_WAIT:-}" ]; then
    "$ROOT/scripts/machine-heavy-lock.sh" acquire "verify-all.sh $MODE" --wait "${MIGAO_HEAVY_WAIT}" || rc=$?
  else
    "$ROOT/scripts/machine-heavy-lock.sh" acquire "verify-all.sh $MODE" || rc=$?
  fi
  if [ "${rc}" -ne 0 ]; then
    echo "❌ 机器级重活准入被拒（exit ${rc}）—— 本次**没有跑**任何检查（这不是「通过」）"
    echo "   现场读取：$ROOT/scripts/machine-heavy-lock.sh status"
    # ⚠️ 这一行**刻意**写成 `[ … ] && echo …` 而不是嵌套 `if`：判据
    #    `test_machine_heavy_lock.py::TestVerifyAllWiring::test_guard_body_really_exits_nonzero`
    #    用**非贪婪**正则取「rc 非零 ⇒ 拒绝」块的 body（匹配到**第一个** `fi`）⇒ 分支里再嵌
    #    一层 `if … fi` 会让 body 提前结束、`return "${rc}"` 落到块外 ⇒ 判红（**判据是对的**：
    #    它要保证拒绝分支里真的把退出码返回出去；这里顺着它写，而不是放宽它）。
    [ -n "${MIGAO_HEAVY_WAIT:-}" ] && echo "   （已按 MIGAO_HEAVY_WAIT=${MIGAO_HEAVY_WAIT} 排队等待至上限，仍未取得）"
    return "${rc}"
  fi
  # EXIT trap：异常退出（Ctrl-C / 被杀 / 中途 return）也必须释放；release 自己幂等。
  trap '"$ROOT/scripts/machine-heavy-lock.sh" release >/dev/null 2>&1 || true' EXIT
  # 🔻 嵌套腿**不要二次 acquire**（issue #6019）：本 shell 已持锁 ⇒ 导出一个标记，
  #    让 `tests/unit_ci_workflows/conftest.py` 的套件自带准入**直接跳过**（否则自己跟自己抢锁 = 死锁）。
  #    ⚠️ 只在本 shell 进程内生效（`export` 而非写进配置）：锁一释放，标记随之消失。
  export MIGAO_HEAVY_LOCK_HELD=1
  return 0
}
# ⚠️ 必须在**任何重活派发之前**（`case "$MODE" in` 之前）—— 接线挪到 `report`/`gate_check` 之后
#    就等于「重活已经开跑了才拿锁」。判据 = tests/unit_ci_workflows/test_machine_heavy_lock.py
#    的 `TestVerifyAllWiring::test_acquire_happens_before_any_heavy_dispatch`（现取顺序，不是文本 grep）。

# ⚠️ **必须直接调用**（不是命令替换 / 子 shell）：`macquire` 里的 `trap … EXIT` 是给**本 shell**
#    挂的；若把它放进子 shell（`$(macquire)` / `if <子shell>` 的形态），那个子 shell 一退出
#    EXIT 就触发 ⇒ **锁当场被释放**，而外层重活才刚要开始（准入形同虚设，且**不会有东西变红**
#    —— 这正是本单最该防的形态；判据见 test_machine_heavy_lock.py 的 guard_body 与 held_while 两条）。
macquire
LOCK_RC=$?
if [ "$LOCK_RC" -ne 0 ]; then
  # 拿不到锁 ⇒ 出声拒绝并**非零退出**。⚠️ 此处不得回退成「跳过」或「记 ✅」——
  # 本档存在的意义就是真跑全量套件，「没跑」不得等于「通过」。
  exit 1
fi


case "$MODE" in
  quick)
    echo "========== MIGAO 快速验证 =========="
    report_gated admin-api admin_api_face_paths "admin-api 单测"       bash -c "cd '$ROOT/backend/admin-api' && ./mvnw test -q"
    # ai-agent e2e 前置就绪（issue #6160）：本面需要**本机在跑的 ai-agent-service + 它能接受的凭据**
    # （tests/test_e2e_mibao_scenarios.py 直打 http://localhost:8001/api/chat/send）。未就绪
    # （服务不在跑 / 凭据被拒 401）⇒ 未就绪（跳过）+ 一行可行动文案，**不是**失败 —— 此前这形态被
    # 报成 ai-agent 腿 20 条 failed（实测 2.79s），读者会以为那是代码回归。
    # 就绪 ⇒ ✅；该面随后在下面那条 ai-agent 腿内**真跑并判红绿**（探针只看探通不通，不看断言）。
    report_env ai-agent-e2e "ai-agent e2e 前置就绪（生意管家全场景：需本机服务 + 凭据）" bash -c "python3 '$ROOT/scripts/ai-agent-e2e-readiness.py'"
    report_gated ai-agent ai_agent_face_paths "ai-agent 单测"        bash -c "cd '$ROOT/backend/ai-agent-service' && .venv/bin/python -m pytest $AI_AGENT_TESTS"
    report_gated admin-web-vitest admin_web_face_paths "admin-web vitest"     bash -c "cd '$ROOT/frontend/admin-web' && npx vitest run"
    report_gated admin-web-tsc admin_web_face_paths "admin-web tsc"        bash -c "cd '$ROOT/frontend/admin-web' && npx tsc --noEmit"
    report_gated worker-h5-node-tests worker_h5_face_paths "worker-h5 页面测试（Node 内置 runner）" bash -c "cd '$ROOT' && node --test frontend/bmini-app/report-h5/tests/\*.test.mjs"
    report "QA Growth Gate 预检"  gate_check
    report "UI 回退检测"        bash -c "cd '$ROOT' && ./check-ui-regression.sh"
    # 与 CI 的 Case Coverage Gate 同一脚本同一参数（判据单一实现在 scripts/case_coverage.py）
    report "评测覆盖体检（B/C 两端）" bash -c "cd '$ROOT' && for p in xiaobu mibao; do python3 scripts/\${p}_coverage.py --check || exit 1; done"
    ;;
  full)
    echo "========== MIGAO 全量验证 =========="
    report_gated admin-api admin_api_face_paths "admin-api 全量"       bash -c "cd '$ROOT/backend/admin-api' && ./mvnw test"
    # ai-agent e2e 前置就绪（issue #6160）：本面需要**本机在跑的 ai-agent-service + 它能接受的凭据**
    # （tests/test_e2e_mibao_scenarios.py 直打 http://localhost:8001/api/chat/send）。未就绪
    # （服务不在跑 / 凭据被拒 401）⇒ 未就绪（跳过）+ 一行可行动文案，**不是**失败 —— 此前这形态被
    # 报成 ai-agent 腿 20 条 failed（实测 2.79s），读者会以为那是代码回归。
    # 就绪 ⇒ ✅；该面随后在下面那条 ai-agent 腿内**真跑并判红绿**（探针只看探通不通，不看断言）。
    report_env ai-agent-e2e "ai-agent e2e 前置就绪（生意管家全场景：需本机服务 + 凭据）" bash -c "python3 '$ROOT/scripts/ai-agent-e2e-readiness.py'"
    report_gated ai-agent ai_agent_face_paths "ai-agent 全量"        bash -c "cd '$ROOT/backend/ai-agent-service' && .venv/bin/python -m pytest $AI_AGENT_TESTS"
    report_gated admin-web-vitest admin_web_face_paths "admin-web vitest"     bash -c "cd '$ROOT/frontend/admin-web' && npx vitest run"
    report_gated admin-web-tsc admin_web_face_paths "admin-web tsc"        bash -c "cd '$ROOT/frontend/admin-web' && npx tsc --noEmit"
    report_gated worker-h5-node-tests worker_h5_face_paths "worker-h5 页面测试（Node 内置 runner）" bash -c "cd '$ROOT' && node --test frontend/bmini-app/report-h5/tests/\*.test.mjs"
    report "QA Growth Gate 预检"  gate_check
    report "UI 回退检测"        bash -c "cd '$ROOT' && ./check-ui-regression.sh"
    # 与 CI 的 Case Coverage Gate 同一脚本同一参数（判据单一实现在 scripts/case_coverage.py）
    report "评测覆盖体检（B/C 两端）" bash -c "cd '$ROOT' && for p in xiaobu mibao; do python3 scripts/\${p}_coverage.py --check || exit 1; done"
    ;;
  frontend)
    report_gated admin-web-vitest admin_web_face_paths "admin-web vitest"     bash -c "cd '$ROOT/frontend/admin-web' && npx vitest run"
    report_gated admin-web-tsc admin_web_face_paths "admin-web tsc"        bash -c "cd '$ROOT/frontend/admin-web' && npx tsc --noEmit"
    report_gated worker-h5-node-tests worker_h5_face_paths "worker-h5 页面测试（Node 内置 runner）" bash -c "cd '$ROOT' && node --test frontend/bmini-app/report-h5/tests/\*.test.mjs"
    ;;
  backend)
    report_gated admin-api admin_api_face_paths "admin-api 全量"       bash -c "cd '$ROOT/backend/admin-api' && ./mvnw test"
    ;;
  agent)
    # ai-agent e2e 前置就绪（issue #6160）：本面需要**本机在跑的 ai-agent-service + 它能接受的凭据**
    # （tests/test_e2e_mibao_scenarios.py 直打 http://localhost:8001/api/chat/send）。未就绪
    # （服务不在跑 / 凭据被拒 401）⇒ 未就绪（跳过）+ 一行可行动文案，**不是**失败 —— 此前这形态被
    # 报成 ai-agent 腿 20 条 failed（实测 2.79s），读者会以为那是代码回归。
    # 就绪 ⇒ ✅；该面随后在下面那条 ai-agent 腿内**真跑并判红绿**（探针只看探通不通，不看断言）。
    report_env ai-agent-e2e "ai-agent e2e 前置就绪（生意管家全场景：需本机服务 + 凭据）" bash -c "python3 '$ROOT/scripts/ai-agent-e2e-readiness.py'"
    report_gated ai-agent ai_agent_face_paths "ai-agent 全量"        bash -c "cd '$ROOT/backend/ai-agent-service' && .venv/bin/python -m pytest $AI_AGENT_TESTS"
    ;;
  gate)
    # 孤儿 PG 集群清点（issue #6751）—— gate 档**第 1 步**：清点器此前**零调用方** ⇒ 孤儿临时
    # postgres 活了 23.5 小时无人喊。轻量档（只读 ps，不建 venv / 不起库 / 不联网）⇒ 每次都跑。
    # 三态原样传递：0 = 无孤儿 / 1 = 有孤儿（日志具名 pid + 存活时长 + 清场命令）/ 3 = 读不到 ⇒ 红。
    # 桩 / 部分检出没有判据目录（判据沙箱只带 verify-all.sh + 少量脚本）⇒ 显式「未跑」，不当通过。
    # ⚠️ 用 `${ROOT:-}` 取默认值：本分支会被外部 harness **单独抽出**执行（没有顶层变量），
    #    裸引用 `$ROOT` 在 `set -u` 下会 unbound variable 崩溃、把别人的守卫打红（同 report() 的写法）。
    if [ -d "${ROOT:-}/tests/unit_ci_workflows" ]; then
      report "孤儿 PG 集群清点（ppid==1 且在临时区）" orphan_sweep_step
    else
      echo "— 孤儿 PG 集群清点**未跑**：本检出不含完整判据目录（桩 / 部分检出）—— 这不是「通过」"
    fi
    report "QA Growth Gate 预检"  gate_check
    # cases 面门禁（issue #4221）：命中受管面才作为**独立检查项**真跑；未命中 ⇒ 控制台显式声明「未跑」。
    # ⚠️ 本分支的**字符串里不得出现 `#`**（L0 守卫按「剥注释后的代码行」解析本分支）与「未提交」三字
    #    （test_gate_uncommitted_noop 的防误伤断言）。
    if cases_face_hit; then
      report "cases 面门禁（Case Trust / Case Contract / 生成物新鲜度）" cases_face_gate
    else
      echo "— cases 面门禁**未跑**：本次变更集未命中受管面（.github/cases/** 等）—— 这不是「通过」（CI 的 case-truth-check / case-trust-gate 仍对每个 PR 跑；命中判据 = managed_case_paths()）"
    fi
    if redproof_face_hit; then
      report "红证机具前提自检（前提能否成立）" redproof_preflight
    else
      echo "— 红证机具门禁**未跑**：本次变更集未命中红证面（机具 / 被守卫源码）—— 这不是「通过」（CI 的 ci workflow helper unit tests 对每个 PR 无条件跑同名守卫；命中判据 = redproof_face_paths()）"
    fi
    # bmini 腿（本单新增）：命中触发面才派发；未命中 ⇒ 控制台显式声明「未跑」（不许静默 ✅）。
    # ⚠️ 缺依赖时**不跳过**：走 report_strict ⇒ ❌ + 可行动文案（fail-closed，见该函数注释）。
    if bmini_face_hit; then
      report_strict bmini-app "bmini-app 类型检查 + 单测 + 构建（h5 + weapp）" bmini_leg
    else
      echo "— bmini-app 腿**未跑**：本次变更集未命中它的触发面（frontend/bmini-app/** 及其跨目录输入）—— 这不是「通过」（CI 的两条 bmini 腿仍对每个 PR 跑；命中判据 = bmini_face_paths()）"
    fi
    # ci-helper 腿（issue #5770）：命中门禁面才派发；未命中 ⇒ 控制台显式声明「未跑」（不许静默）。
    if ci_helper_face_hit; then
      report "ci workflow helper 判据集（本地跑 CI 同名 job）" ci_helper_leg
    else
      echo "— ci workflow helper 腿**未跑**：本次变更集未命中它的触发面（.github/** 与 tests/unit_ci_workflows/**）—— 这不是「通过」（CI 那条 job 对每个 PR 都跑；命中判据 = ci_helper_face_paths()）"
    fi
    # admin-web 类型检查腿（issue #7653）：命中 web 面才派发；未命中 ⇒ 显式声明「未跑」（不许静默 ✅）。
    # 为什么 gate 需要这一条：admin-web 的**类型错**本地 vitest 看不见（它不做类型检查），只有 CI 的
    # required 腿会红（2026-10-24 实测 PR #7648：本机 4/4 全绿、CI 红 TS2339）⇒ 一轮 CI + 返工。
    # 成本 ~23s；**不**把 frontend 全档塞进 gate（vitest 全量是分钟级，会顶掉 D 口径的收益）。
    # ⚠️ 缺依赖时**不跳过**：走 report_strict ⇒ ❌ + 可行动文案（fail-closed）。
    if admin_web_face_hit; then
      report_strict admin-web-tsc "admin-web 类型检查（gate 档 · 与 CI 同一命令）" bash -c "cd '$ROOT/frontend/admin-web' && npx tsc --noEmit"
    else
      echo "— admin-web 类型检查腿**未跑**：本次变更集未命中 frontend/admin-web/** 及其跨目录输入 —— 这不是「通过」（CI 的 admin-web typecheck 腿对每个 PR 都跑；命中判据 = admin_web_face_paths()）"
    fi
    ;;
  redproof)
    report "红证机具前提自检（前提能否成立）" redproof_preflight
    # 红证**实跑**巡检（#5328）：按登记册（scripts/redproof_registry.json）逐条在**临时副本**上做
    # 「注入 → 断言必红 → 还原」，具名报出「该红证已退化 / 注入点失配 / 未还原」。
    # 三态口径原样带回：`0` = 登记且可跑的条目全部真跑且真红；`1` = 有退化/失配；`3` = **无法判定**
    # （一条都没真跑 ⇒ 本机缺工具链）—— 「一条都没跑」不是「通过」，故这里不吞码、也不套
    # `report_env`（它的就绪探测是**单一工具链**口径，与本巡检跨工具链不符；逐条跳过原因由巡检
    # 自己的读数给出）。
    report "红证实跑巡检（登记册逐条：注入 → 必红 → 还原）" bash -c "python3 '$ROOT/scripts/redproof_sweep.py'"
    echo "⏳ 以下为**实跑**腿（真注入 + 真跑判据），单机具实测 2~30 分钟 —— 工具链是否就绪由 report_env 的就绪探测判定（未就绪 = 跳过，既不是通过也不是失败）"
    report_env admin-api "红证机具 pool-board 实跑" bash -c "python3 '$ROOT/scripts/pool-board-red-proof.py'"
    report_env admin-api "红证机具 order-urgency 实跑" bash -c "python3 '$ROOT/scripts/order-urgency-red-proof.py'"
    report_env admin-api "红证机具 cutting-plan 实跑" bash -c "python3 '$ROOT/scripts/cutting-plan-red-proof.py'"
    report_env admin-api-pg "红证机具 auto-batch 实跑（含真库判据）" bash -c "python3 '$ROOT/scripts/auto-batch-red-proof.py'"
    report_env admin-api-pg "红证机具 auto-batch-due-scan 实跑（含真库判据）" bash -c "python3 '$ROOT/scripts/auto-batch-due-scan-red-proof.py'"
    report_env admin-api-pg "红证机具 saving-metrics-backend 实跑（真库判据）" bash -c "python3 '$ROOT/scripts/saving-metrics-red-proof-backend.py'"
    report_env admin-web-vitest "红证机具 saving-metrics-web 实跑" bash -c "python3 '$ROOT/scripts/saving-metrics-red-proof-web.py'"
    # 批量更新（issue #5314）：old_value 持久化 ↔ 逐条还原 / 部分失败逐条报告 / 不可撤销闸
    # ⚠️ issue 号写在本**注释**行、不写在下面那条的被引号包住的步骤名里：门禁 `_code_of()`
    #    按行首个 `#` 截断（剥注释），写在引号内会把该行从「调用」截成「半句」⇒ 判成「没接线」。
    report_env admin-api "红证机具 product-batch 实跑" bash -c "python3 '$ROOT/scripts/product-batch-red-proof.py'"
    # 跨租户隔离（issue #5327）：表纳管 / 谓词注入 / 明细表列存在 —— 逐条注入 ⇒ 真库判据必红
    report_env admin-api-pg "红证机具 agent-batch-tenant 实跑（真库判据）" bash -c "python3 '$ROOT/scripts/agent-batch-tenant-red-proof.py'"
    ;;
  *)
    echo "用法: $0 {quick|full|frontend|backend|agent|gate|redproof}"
    exit 2
    ;;
esac

# ── 汇总（把「真跑了几项」摆到台面上）────────────────────────────────────────
echo ""
EXECUTED=$((PASS + FAIL))
TOTAL=$((PASS + FAIL + READY))
# 准入判据（issue #5707 的 FM-E10）：**实质真跑** = 真跑的项里能证明本档目标的那一部分
# （辅助真跑见文件头「真跑的两个子类」）。旧口径 `EXECUTED == 0` 会把「全部实跑腿 ⏭️、
# 只剩 2 项无条件辅助项 ✅」的档判绿 —— 那正是「没跑 = 通过」。
AUX_EXECUTED="${AUX_EXECUTED:-0}"
MEANINGFUL_EXECUTED=$((EXECUTED - AUX_EXECUTED))
echo "========== 结果: $PASS 通过, $FAIL 失败, $READY 未就绪（真跑 $EXECUTED 项 / 共 $TOTAL 项；其中实质真跑 $MEANINGFUL_EXECUTED 项）=========="
if [ "$MEANINGFUL_EXECUTED" -eq 0 ]; then
  # 有变更却**零项实质真跑** = 纯空跑：本次没有验证任何能证明该档目标的东西 ⇒ **不得**当成通过。
  if [ "$EXECUTED" -eq 0 ]; then
    echo "❌ 无有效检查（纯空跑）—— 有变更，但 $TOTAL 项检查全部未就绪，本次没有验证任何东西"
  else
    echo "❌ 无有效检查（纯空跑）—— 有变更，真跑的 $EXECUTED 项**全是辅助项**（无条件跑、但不证明本档目标），实质腿一条都没跑"
    echo "   辅助项 $AUX_EXECUTED 项：它们照旧真跑（各有别的用途），但跑绿**不构成**「本档目标已验证」"
  fi
  if [ "$READY" -gt 0 ]; then
    printf '未就绪（跳过）: %s\n' "${NOT_READY[@]}"
    if [ -n "${NOT_READY_WHY:-}" ]; then
      echo "被跳过的腿（具名 · 缺什么工具链，共 $READY 条）："
      printf '%s' "$NOT_READY_WHY"
    fi
  fi
  exit 4
fi
if [ "$FAIL" -gt 0 ]; then
  printf '失败项: %s\n' "${FAILED[@]}"
fi
if [ "$READY" -gt 0 ]; then
  printf '未就绪（跳过）: %s\n' "${NOT_READY[@]}"
fi
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
