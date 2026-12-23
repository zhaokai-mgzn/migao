# 微信客服会话状态机横向审计（2026-12-05）

> 对象：admin-api 的 KF 状态迁移（`kf/send_msg` / `kf/service_state/trans`）+ 在线接待工作台的发送 / 接管 / 结束 + 现有单测与文档。
> 基线：`origin/main` `690dcc591`。关联 issue #9643。
> 结论：**0/1 可发**的真值表已由服务端入队闸、出站回执闸、界面事前拦截三层承载；本次补 3 处缺口（直接结束 / 接管 / state=4），并把「2→4 受控例外」与文档对齐。

## 1. 真值表

| 当前 state | AI/工作台发消息 | 坐席接管（建本地人工会话） | 直接结束本段 | 交还智能客服 | 顾客进池自动拉回 |
|---|---|---|---|---|---|
| 0 未处理 | ✅ | ✅（保持 state=1） | ❌（只允许 3） | 幂等 no-op | — |
| 1 智能助手 | ✅ | ✅（保持 state=1） | ❌ | 幂等 no-op | — |
| 2 待接入 | ❌（95018） | ❌（先结束本段） | ❌（**不得 2→4**） | ✅ `2→3→4`；无接待人员时 `2→4` 最后出口（#9549） | ✅ 收到顾客消息时 |
| 3 企微人工 | ❌（95018） | ❌（等本段结束） | ✅ `3→4` | ✅ `3→4` | — |
| 4 已结束 | ❌ | ❌ | ❌ | 本地补关（#9556） | — |

依据：📄 企微文档 94669 / 94677；✅ 2026-12-01 `state=2` 发送 → `95018`；✅ `2→3` 缺接待人员 → `95014`；
✅ `2→4` 被拒 → `95016`（#9553）；代码落点见 §3。

## 2. 审计范围与验证方式

- **静态**：所有 `transServiceState` / `send_msg` / 接管 / 结束调用点；前端 `kfCanReply` / `kfBlockedReason` / `kfStateBand`；SQL 的列表过滤。
- **动态**：后端单测（Mockito 记录企微调用顺序与预算/outbox 副作用）+ 前端纯函数单测。
- **不作为判据**：真实企微接口（需要真顾客/授权）；2→4 是否被企微接受只能以回执为准（见 §7）。

## 3. 代码落点（真值表的执行面）

| 规则 | 落点 |
|---|---|
| 0/1 可发 ⇒ 入队前拦截 | `backend/admin-api/src/main/java/com/migao/admin/service/kf/KfSendService.java` 的 `enqueueParts`：`KfStateRefresher#refresh` 取**企微真实状态**，非 0/1 抛 `KfStateBlockedException`，不扣预算、不写 outbox |
| 入队后状态变化 ⇒ 出站回执 | `KfOutboxSender#sendOne`：企微 `95018` 落 `failed` + `fail_type`（见 §7 的边界）|
| 界面事前拦截 | `frontend/admin-web/src/lib/kf-session-status.ts` 的 `kfCanReply` / `kfBlockedReason`；工作台输入区据此禁用并说明原因 |
| 直接结束只允许 3 | `KfTransferService#endHumanSession`（内部面 `/api/internal/kf/end` 也走它）|
| 接管只允许 0/1 | `KfTransferService#transferToHuman` |
| AI 列表 0/1/2/3 分档 | `KfSessionRemoteMapper#selectAiHandled`（`state <> 4`）+ `frontend/admin-web/src/lib/kf-ai-sessions.ts` 的 `kfStateBand`；2/3 可见但标「企微待接入 / 企微人工」，只有 0/1 给「接管」按钮 |
| `2→4` 最后出口 | `KfTransferService#returnToAi`（#9549；仅 `2→3` 缺接待人员时尝试）|
| 池自动拉回 | `KfSessionIngestService#recoverPooledSession`（5 分钟冷却）|
| 状态列不自己更新 | `KfStateRefresher#refresh`（探测失败 fail-open；95018 兜底）|

## 4. 发现与处置

| # | 发现（改前） | 处置 | 判据 |
|---|---|---|---|
| F1 | `endHumanSession` 没有 state 守卫；`KfSessionEndListener` 虽只放行 3，但内部面 `/api/internal/kf/end` 可绕过，直接发 `2→4`（文档非法，实测 95016）或 `0/1→4` | 只接受 `state=3`；2 走「交还智能客服」的 `2→3→4` | `KfTransferServiceTest#endHumanRejectsPool` |
| F2 | `transferToHuman` 对 2/3/4 也会建本地人工会话 ⇒ 坐席拿到「能打字但发不出去」的会话 | 只接受 0/1；2/3/4 明确报错并给下一步 | `KfTransferServiceTest#transferRejectsNonAiState` |
| F3 | `KfSendService` 只拦 2/3；state=4 在 `closed_at` 尚未补填时（#9556）可入队并白扣额度；前端 `kfCanReply` 也把 4 当可发 | 发送侧 2/3/4 一律入队前拒绝；前端 2/3/4 禁用并说明 | `KfSendServiceTest#blockedByWecomState`（2/3/4）；`kf-session-status.test.ts`（state=4） |
| F4 | 文档漂移：`docs/wechat-kf-runtime-rules.md` 说「不要试 2→4」，代码在无接待人员时会试（#9549）；§6 未登记服务端闸/分档；`KfSessionEndListenerTest` 注释还写 state=2 | 文档按现码更新；`2→4` 登记为**受控例外**；测试注释改 3 | `docs/wechat-kf-runtime-rules.md` §1/§5/§6 |

### 已核验、不作为缺陷的项

- `selectAiHandled` 的 `state <> 4` 是**有意的**：2/3 的顾客必须可见（不然从工作台消失），由 `kfStateBand` 分档、只对 0/1 给接管；不是「把池画成 AI」。
- `KfOutboxSender` 不预判本地 `state`：入队后状态可能变化，且本地列可能陈旧；「企微回执 95018」才是权威结论（见 §7）。
- `KfSendService` 的 `KfStateRefresher` 探测失败 fail-open：不能因探测抖动把坐席挡死；最终仍由 sender 的 95018 兜底。
- `endHumanSession` 的 `closeSession` SQL 已把 `state` 置 4，本地状态与企微一致，无需额外 `updateState`。

## 5. 可执行判据

| 真值表行 | 判据 |
|---|---|
| 发送 2/3/4 拒绝，且**不扣预算、不写 outbox** | `backend/admin-api/src/test/java/com/migao/admin/service/kf/KfSendServiceTest.java::blockedByWecomState` |
| 直接结束只允许 3（2→4 不再由该路径发出） | `.../KfTransferServiceTest.java::endHumanRejectsPool` |
| 接管只允许 0/1（2/3/4 不建人工会话） | `.../KfTransferServiceTest.java::transferRejectsNonAiState` |
| 监听器只联动 state=3 | `.../KfSessionEndListenerTest.java` |
| 界面 2/3/4 禁用 + 原因 | `frontend/admin-web/tests/unit/lib/kf-session-status.test.ts` |
| AI 列表 2/3 分档、只对 0/1 offer 接管 | `frontend/admin-web/src/lib/kf-ai-sessions.ts` 的 `kfStateBand` + `human-sessions-kf` 页面判据 |
| `2→4` 仅无接待人员时尝试，失败明确报错 | `.../KfTransferServiceTest.java::returnToAiWithoutServicerFallsBackToDirectEnd` / `pooledSessionEndFailureNamesTheFix` |

## 6. 复算命令与读数（2026-12-05）

```bash
cd backend/admin-api
./mvnw -Dtest=KfSendServiceTest,KfTransferServiceTest,KfSessionEndListenerTest test
# Tests run: 22, Failures: 0, Errors: 0, Skipped: 0 — BUILD SUCCESS

cd frontend/admin-web
npx vitest run tests/unit/lib/kf-session-status.test.ts
# Test Files 1 passed; Tests 15 passed

# 跨模块 / UI 回归（提交前）
./check-ui-regression.sh
./contract-check.sh
```

## 7. 残留与边界（照实登记）

1. **`KfOutboxSender` 不预判 state**：入队后顾客可能被企微推进池/人工接待；本地 `state` 也可能滞后。发送侧以企微 `95018` 回执为权威，落 `failed` + `fail_type`，不另造一份本地状态判断。
2. **`KfStateRefresher` fail-open**：探测失败时按本地状态继续（不拦坐席）；误发风险由 sender 的 95018 承接。若把探测失败改成硬拦，会让企微侧抖动直接锁死工作台。
3. **`2→4` 受控例外（#9549）**：企微文档仍视为非法；仅在 `2→3` 缺接待人员（该客服账号 0 个接待人员）时作为唯一出口尝试一次。成功则结束本段；被拒则错误码原样透出（含 95016/95018）。**不得**据此把 2→4 当常规合法边。
4. **state=4 与 AI 列表**：`selectAiHandled` 用 `state <> 4` 排除已结束段；若历史脏数据让一个活跃人工会话拿到 `kfState=4`，界面（`kfCanReply=false`）与服务端（入队闸）都会拦住。
5. **真实企微接口不在本审计的自动判据内**：`2→4` 是否被接受、5 条额度用尽错码等，必须以真机回执为准；需要真顾客/授权，见 `docs/wechat-kf-runtime-rules.md` §5。
