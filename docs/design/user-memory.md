# Agent 长期记忆（user memory）

> **性质**：功能设计**单一源**（产品化 F1）。标准见 `docs/design/feature-productization-standard.md`。
> **产品化单**：issue #9725（台账 #9718）。**状态**：现行（2026-12-07 按既有实现反写，不改运行时行为）。
> **前置**：评估报告 `docs/design/memory-system-assessment.md`；本期只做「功能定义 + 治理面」，不改提取模型。

---

## 1. 定位

跨会话记住用户的**稳定偏好**，让下一轮对话少问几句。它是**个性化参考**，不是客户档案，
更不是业务口径：

- 不改变价格 / 报价 / 账期 / 权限 / 库存等业务真值（那些走系统配置与人工审核口径卡）；
- 不跨租户、不进基础模型（租户内闭环）；
- 只记「稳定偏好」，不记一次性数据（订单号、数量、状态、意图、待办）。

## 2. 两个 Agent、两份受控词表

| Agent | 词表 | 记什么 |
|---|---|---|
| C 端（`xiaobu`，智能客服内核） | `CEND_MEMORY_KEYS` | 风格 / 颜色 / 遮光 / 常用尺寸 / 长度 / 预算区间 / 安装方式 / 加工偏好 / 购买单位 / 复购意向 / 面料 / 房间类型 |
| B 端（`mibao`，生意管家） | `BEND_MEMORY_KEYS` | 常用功能 / 操作顺序 / 默认仓库 / 加工偏好 / 发货偏好 / 报表偏好 / 派工偏好 / 常经营品类 / 提醒偏好 / 工作时间 |

词表在 `backend/ai-agent-service/app/memory/extractor.py`；**词表外 key 一律丢弃**（消灭「同一语义 40 个变体」）。

## 3. 记什么 / 不记什么

**记**：词表内的稳定偏好；值来自顾客/员工明确表达或多次一致行为。

**不记（硬过滤）**：

- **PII**：key 词根命中 phone / mobile / address / email / name / contact / wechat / id_card / … 一律丢弃；
  值与 context 命中手机号 / 邮箱正则也丢弃；
- **会话态 / 一次性数据**：订单号、数量、状态、意图、待办等不在词表内 ⇒ 自动丢弃；
- **业务口径**：价格、报价、账期、权限、审批规则不进记忆（由配置与口径卡管理）；
- **跨租户聚合**：不做。

## 4. 写入链路

| 端 | 时机 | 说明 |
|---|---|---|
| C 端对话 | 每轮回复后 fire-and-forget 抽取 → 候选累积在 `session_states.state["memory_candidates"]` | 会话关闭时 `flush_memories` 批量落库；在途任务有 drain 上限（issue #3357） |
| C 端微信客服 | 回复产出后直接 `extract_and_save` | KF 会话结束在 admin-api、不调 ai-agent close，不依赖会话末聚合（issue #9675） |
| B 端 | 会话关闭时落库 | 按 `agent_type='mibao'` 隔离 |

失败方向：抽取是旁路，**失败不影响已发出的回复**；抽取失败只告警，不阻塞主流程。

## 5. 读取与注入

- 注入条件：`importance >= 0.5`（`_INJECT_MIN_IMPORTANCE`），按重要性降序，最多 20 条；
- 维度：`agent_type` 隔离（C 端注入只取 `xiaobu`，B 端只取 `mibao`）；
- 注入位置：System Prompt 的记忆块；B 端记忆块前有「仅作个性化参考，不得改变业务口径 / 权限 / 价格 / 数据」边界说明；
- 空记忆 = 不注入（不是错误）。

## 6. 数据模型

表 `user_memories`（迁移 `V20260608__add_user_memories.sql` + `V20260904__add_agent_type_to_user_memories.sql`）：

- `id` / `tenant_id` / `user_id`（C 端 = `external_userid`，B 端 = 员工用户 ID）/ `agent_type`；
- `type`（preference / fact / feedback / reference）/ `key` / `value` / `importance` / `context`；
- `created_at` / `updated_at`；
- 唯一键 `(tenant_id, user_id, key)` ⇒ 同 key 覆盖更新（upsert）。

## 7. 保留、衰减与删除

- **衰减**：`decay_importance`（每次 ×0.9，下限 0.1，feedback 不衰减）已实现，但**仓内没有调用点**
  ⇒ 现状 = **不衰减**（缺口）；
- **保留期**：无自动保留 / 清理策略；`scripts/cleanup_user_memories.py` 是一次性存量清理脚本（issue #2815），
  不是周期任务；
- **删除**：Python 侧有 `delete` / `delete_by_key` / `delete_all`；**顾客自助 API 已有**
  （ai-agent `GET/DELETE /memories`，issue #2815）；**管理端 API 保留**
  （`GET/DELETE /api/admin/settings/memories`，`system:manage`，删除写审计）。
- **客户侧管理页已撤（issue #11079，2027-01-02）**：用户裁定「记忆默认就生效，不要让客户去操作/查看」
  ⇒ `/settings/memories` 页面、「生产设置 → AI 记忆」入口、前端 `memory-api` 全部移除；
  **个保法查询权/删除权出口改为对话式**：用户在对话里说「查看我的记忆 / 清空我的记忆」时，
  AI 调 `memory_manage`（list / clear），只作用于当前租户 + 本人 + 当前端（xiaobu / mibao）；
  clear 走确认门禁（`requires_confirmation=True` + `interact` 确认卡）。
- 结论：**「默认记得住、自动用、可对话纠正」**；页面治理面只保留后端接口（平台 / 运维 / 合规应急）。

## 8. 默认开闭与治理（F2 / #11079）

现状：**默认开启、静默生效**；客户侧不再提供页面开关或管理页（用户裁定：不要让客户操作/查看）。

| 面 | 口径 |
|---|---|
| 企业开关 | ✅ 后端能力保留：`tenant_ai_configs.memory_enabled`（默认开）；关后不写入、不注入 —— 平台 / 运维侧治理能力，**客户侧不提供页面开关** |
| 顾客可见 / 删除 | ✅ 对话式（issue #11079）：C 端顾客说「查看我的记忆 / 清空我的记忆」→ `memory_manage`（路由意图 `memory_manage` → `customer_order`）；只作用于本人 + xiaobu；清空需确认 |
| 员工可见 / 删除 | ✅ 对话式（issue #11079）：B 端员工说「查看我的记忆 / 清空我的记忆」→ `memory_manage`（路由意图 → `staff`）；只作用于本人 + mibao；清空需确认 |
| 管理员页面 | ❌ 已撤（issue #11079）：`/settings/memories` 页面、生产设置入口、`memory-api` 全部移除；后端管理 API 保留（`system:manage`，删除写审计）用于平台 / 运维 / 合规应急 |
| 保留期 | ❌ 与法务确认后定（建议 180 天 + 衰减）；清理动作本身留痕 |

### 8.1 管理端接口（已落地，issue #9725）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/settings/memories?userId=&agentType=` | 租户内按用户列出记忆（≤200 条，按 `updated_at` 倒序；`agentType` 可选 `xiaobu` / `mibao`） |
| DELETE | `/api/admin/settings/memories/{id}` | 删除单条；`tenant_id` 强隔离；删不到 ⇒ `NOT_FOUND` |

- 权限：`system:manage`；删除写 `audit_logs`（`action=delete` / `resource_type=user_memory`）；
- GET 响应：`{success, data: [{id,userId,agentType,type,key,value,importance,createdAt,updatedAt}]}`；
- 状态码：`200` 成功 / `401` 未登录 / `403` 非管理员 / `404` 不存在或非本租户 / `422` 参数缺失；
- **客户侧管理页已撤（issue #11079）**：`/settings/memories` 页面与入口移除；接口保留但没有客户侧 UI 入口
  （平台 / 运维 / 合规应急调用）。客户侧出口见上面「对话式自助」。
- **仍缺**：保留期口径；页面读数已随管理页撤掉（stats 接口保留）。

## 9. 失败形态

| 情况 | 用户看到 | 不允许 |
|---|---|---|
| 抽取失败 | 回复照常；无提示 | 阻塞回复 / 把失败当成功 |
| 记忆为空 | 不注入，正常对话 | 编造「我记得你…」 |
| 注入内容越界 | 边界说明兜底 | 用记忆改价格 / 权限 / 业务口径 |
| 删除失败 | 明确报错 | 静默显示已删除 |

## 10. 读数（F4）

| 指标 | 定义 | 数据源 |
|---|---|---|
| 记忆条数 | 按租户 / agent_type / key 计数 | `user_memories` |
| 注入命中 | 有记忆注入的会话 ÷ 总会话 | 注入日志 |
| 删除数 | 顾客 / 管理员删除次数 | 审计 |
| 提取失败率 | 抽取失败 ÷ 抽取尝试 | 日志 |

**已落地（读数接口，issue #9725 F4；页面已撤 #11079）**：`GET /api/admin/settings/memories/stats`
（`system:manage`）返回**只含聚合**的读数（总量 / 按 Agent 维度分布 / 高频键 Top10，**不含任何记忆值**）；
原 `/settings/memories` 页顶部的展示随管理页撤掉（issue #11079）。判据 = `MemoryAdminServiceTest#stats_*`。

**已落地（脚本口径，issue #9725）**：`scripts/memory_usage_report.py` 解析 ai-agent 的
`[user-memory]` / `[memory-extractor]` 日志行，输出注入次数与条数、关闭后跳过（注入/写入/批量）、
配置读取失败、抽取/落库/会话末落库的尝试与成功数、三类失败计数。
**空数据 = 不可判定（exit 3）**，不得显示 0 假装健康；页面读数仍待补。
判据 = `tests/unit_ci_workflows/test_memory_usage_report.py`。

空数据 = 不可判定，不显示 0 假装健康。

## 11. 验收判据（F3）

按 `docs/testing/acceptance-protocol.md`，留痕到 `acceptance/<日期>-user-memory/`：

1. 真实会话说一句稳定偏好 ⇒ 下一会话被注入（可执行用例）；
2. PII / 业务口径 / 一次性数据 **不落库**（红证：注入手机号候选 ⇒ 必须被过滤）；
3. 顾客删除后不再注入；
4. 租户隔离：A 租户记忆不出现在 B 租户；
5. 关闸后不写不读；
6. 抽取失败不影响回复。

## 12. 对客说明（F5 / #11079）

- 对客口径：「AI 会自动记住你的偏好（默认开启，无需设置）；想查看或清空，直接说「查看我的记忆」「清空我的记忆」」；
- 能力地图不再宣传客户侧 AI 记忆管理页（issue #11079）；
- 边界：记忆只在本企业内使用，不跨租户、不进基础模型。

## 13. 当前缺口与下一步

| 项 | 现状 | 下一步 |
|---|---|---|
| 企业开关 | ✅ 后端能力保留（`memory_enabled` 默认开；客户侧无页面开关） | 存量清理入口（可选） |
| 顾客 / 员工可见 / 删除 | ✅ 对话式 `memory_manage`（issue #11079）；自助 API 保留 | — |
| 管理员页面 | ❌ 已撤（issue #11079；后端 API 保留，平台 / 运维 / 合规应急） | — |
| 衰减 | ❌ 未接线 | F2：会话关闭或定时任务接线（非破坏性） |
| 保留期 | ❌ 无 | 与法务确认后定 |
| 产品级验收 | ❌ 无 | 按 §11 |

## 14. 维护

- 改词表、过滤规则、注入阈值、保留期、治理面 ⇒ 同 PR 更新本文与台账；
- 本文不写易变现值（条数 / 阈值具体值除外——阈值是行为契约，改它 = 改本文）。
