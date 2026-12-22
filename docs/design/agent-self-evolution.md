# Agent 自我进化：让 B/C 两侧「客户用得越多越聪明」

> 总账 issue #9515。本文是**设计单一源**：飞轮的五环、每环的落点、度量口径与硬边界。
> 落地拆单：#9516（B 端在线捕获）、#9517（B 端审核面）；后续见 §6。

## 1. 目标（可测，不写口号）

| 指标 | 定义（分母写死） | 现状 |
|---|---|---|
| **任务成功率** | 评测用例通过率（手动判定档）＋ 线上工具成功率（`must_succeed` 同源事件） | 只有评测侧，按 #4262 低频手动跑 |
| **AI 解决率**（C） | 窗口内「无人工介入结束」的会话 ÷ 窗口内结束的会话 | 已有（#9376 / #9401） |
| **纠正率**（B） | 命中「纠正 / 口径」信号的用户消息数 ÷ B 端用户消息数 | 无（本设计新增数据面 = #9516 的捕获读数）；**捕获侧计数**已由 `scripts/learning_usage_report.py` 给出（见下） |
| **采纳率** | 审核通过的候选 ÷ 生成的候选（按周、按租户） | 无 |
| **口径命中率** | 命中 ≥1 张 active 口径卡的会话数 ÷ 该租户会话数 | `hits` / `last_hit_at` 已有（#8175 P2），无报表 |
| **重复错率** | 同一 `playbook_key` 被再次纠正的次数 ÷ 该 key 的捕获次数 | 无（>1 说明生效的口径没解决问题） |
| **回归增长率** | 新增确定性断言数 ÷ 新增线上失败样本数 | 无自动通道 |

**已落地（脚本口径）**：`scripts/learning_usage_report.py` 解析 ai-agent 的 `[playbook-capture]` / `[playbook]` 日志行，
输出捕获成功次数与按类目分布、跳过次数与原因分布、捕获失败、加载活跃卡的次数与累计卡数、
跳过不可执行 trigger / 反例、命中计数失败。**空数据 = 不可判定（exit 3）**，不得显示 0 假装健康；
比率类指标（纠正率 / 采纳率 / 口径命中率）仍需分母数据面（#9516 / 页面读数另单）。
判据 = `tests/unit_ci_workflows/test_learning_usage_report.py`。

> 口径纪律：**空数据 = 不可判定**，不得显示 0 假装健康（同 SDQS `DQ-U`）。

## 2. 现状盘点（两侧不对称，不是「从零开始」）

| 环节 | B 端（生意管家 / mibao） | C 端（智能客服 / xiaobu + 微信客服） |
|---|---|---|
| 信号 | ❌ 只有离线脚本 `scripts/distill_agent_sessions.py`（人工导出 JSON；`--write` 明确拒绝写库） | ✅ 人工会话结束自动蒸馏（`KnowledgeDistillService` + `SessionDistillListener`，#3090） |
| 候选池 | ⚠️ `playbooks` 表 + `draft` 闸门（#8175），**没有生产调用方** | ✅ `knowledge_candidates` 待确认队列 |
| 审核 | ❌ 前端零入口（现取 `grep -rn "playbook" frontend/admin-web/src` = 0） | ✅ 知识页「待确认」Tab（采纳 / 拒绝） |
| 生效 | ✅ `active` 才进 system prompt（读面不缓存，`app/playbook/prompt.py`） | ✅ 采纳 → `published` → `knowledge_search` |
| 度量 | ❌ 无 | ⚠️ AI 解决率 / 首响 / 转人工率有（#9401）；知识命中率 / 缺口无 |
| 回归 | ⚠️ 用例库 + 「LLM 发现→确定性下沉」账本（#4034）在位，但线上失败没有自动入口 | 同左 |

⇒ **C 端飞轮已转起来（缺度量）；B 端缺「信号入口 + 审核面」两环；两端都缺「失败 → 用例」通道。**

## 3. 飞轮（五环）

```
线上会话（B: sessions/session_messages ｜ C: agent_sessions/agent_messages + kf_*）
  │ ① 信号：纠正词 / 转人工 / 工具报错 / 知识未命中 / 重复问     ← 确定性、零 LLM
  ▼
候选池（B: playbooks(draft) ｜ C: knowledge_candidates(pending) ｜ 回归: case 草稿）
  │ ② 审核：商家/研发；来源可溯、冲突可见、PII/报价整条拒绝
  ▼
生效（B: active → prompt ｜ C: published → knowledge_search ｜ 回归: 用例 + 确定性断言）
  │ ③ 度量：§1 的指标，按租户 / 周
  ▼
④ 复利：命中 / 采纳 / 成功率 / 转人工率 / 重复错率
  │ ⑤ 退役：长期零命中、被新口径取代（#8175 P2，默认 dry-run）
  └──────▶ 回到 ①
```

**为什么必须先有 ① 和 ②**：没有信号就没有候选；没有审核面，候选只是数据库里的行。
**为什么 ⑤ 不可省**：只增不减的口径会污染 prompt（每回合全企业注入），「越用越聪明」会退化成「越用越啰嗦」。

## 4. 本次落地：B 端在线捕获（#9516）

```
mibao 用户消息（落库后）
  → detect（纯正则，与离线抽取器 parity）
  → 去噪（剥句首「不对，」）
  → 候选 {tenant_id, session_id, turn, category, trigger_text}
  → ingest（PII/报价/关键词/冲突/幂等 → 硬编码 state='draft'）
  → 审核（#9517）→ active → system prompt
```

关键不变式（判据见 `backend/ai-agent-service/tests/test_playbook_capture.py`）：

1. 只落 `draft`：捕获层没有 activate 路径；`ingest` 的 INSERT 硬编码 `'draft'`；
2. 不阻塞对话：`schedule_capture` fire-and-forget，异常只留日志；
3. 不猜租户 / 不猜轮次：`tenant_id` 来自已认证链路，`source_turn` 现取；取不到 ⇒ 不写卡；
4. 噪声闸门复用既有实现：`redact`（PII / 报价整条拒绝）、`candidate_to_card`（关键词不可用 ⇒ 不产卡）；
5. 规则同源：在线 `app/playbook/detect.py` 与离线脚本的 (category, label, regex) 逐条相等（parity 判据）。

**不做**：历史会话回填（批量挖掘）、自动生效、跨租户学习。

## 5. 硬边界（不因「自进化」放宽）

- **自动落库 ≠ 自动生效**：候选一律 `draft` / `pending`，发布权在商家（#8175 / #3051 既有口径）。
- **不新增 cron**（铁律 10）：学习动作挂在事件上（会话结束 / 管理端显式触发）。
- **零 LLM 成本优先**：捕获 / 命中 / 度量全部确定性；LLM 只用在既有蒸馏（会话结束触发一次）。
- **租户隔离 / PII / 报价**：沿用既有闸门，不放宽；跨租户候选丢弃。
- **每条判据都要会红**（`migao-acceptance`）：不会红的断言 = 空断言；红证写进 PR body。

## 6. 分期

| 期 | 内容 | 子单 | 状态 |
|---|---|---|---|
| P0 | B 端在线捕获 | #9516 | 本 PR |
| P0 | B 端审核面（知识页「口径」Tab） | #9517 | 待做 |
| P0 | 学习面基线度量（§1 的 B 端四项 + 空数据不可判定） | #9521 | 本 PR |
| P1 | C 端知识缺口（`knowledge_search` 未命中清单 → 商家补卡） | #9523 | 本 PR |
| P1 | 线上学习工件 → 回归用例草稿（已生效口径卡走 `casegen`；高频缺口留骨架；人工复核后入 `.github/cases/`） | #9528 | 本 PR |
| P1b | 失败样本 → 回归用例（eval/线上失败原文 → case 草稿） | 待开 | 待做 |
| P1 | 口径效果度量（命中 vs 未命中的任务成功率对照；禁止只报「注入了多少条」） | 待开 | 待做 |
| P2 | 跨租户模式提炼（脱敏聚合；需人工裁定租户隔离口径） | 待开 | 需裁定 |
| P2 | 生命周期自动化（衰减退役 / 晋升；默认 dry-run，开启需裁定） | #8175 P2 已有 | 需裁定 |

## 6.1 回归：线上学到的东西要能变成防线

```bash
# 默认 dry-run；确认清单后加 --write（token 只从环境取）
MIGAO_ADMIN_TOKEN=... python3 scripts/export_learning_cases.py \
  --base-url https://api.migaozn.com \
  --out docs/quality/case-drafts
```

- **口径卡**：`state=active` 的卡交给 `app/playbook/casegen.generate_case`，产出带 `traces.playbook` 的**可执行**用例；
  不可执行的卡（自由文本 trigger / 反例构造不出）**拒绝并具名**，不降级成空用例；
- **知识缺口**：`hitCount >= --min-gap-hits` 的导出「补卡后必须命中」的骨架，断言留 TODO 给人；
- **只写草稿**：`docs/quality/case-drafts/`，不自动进 `.github/cases/`；草稿必须补 truths_ref + 红证后才挪过去；
- **幂等**：同一输入两次导出逐字节相同；已登记的 id 跳过。

## 7. 复算命令（零成本）

```bash
# B 端线上捕获判据
cd backend/ai-agent-service && .venv/bin/python -m pytest tests/test_playbook_capture.py -q

# 口径卡读面（draft 不进 prompt / 退役立即消失）
cd backend/ai-agent-service && .venv/bin/python -m pytest tests/test_ingest.py -q

# 离线抽取器（与在线规则 parity 的另一侧）
python3 -m pytest tests/unit_ci_workflows/test_distill_agent_sessions.py -q

# 前端是否已有口径入口（现取；命中 = 本设计假设失效）
grep -rn "playbook" frontend/admin-web/src | wc -l
```
