# AI 可执行验收协议（acceptance-protocol）

> **一句话**：让「AI 验收通过」等于「复核也能通过」。
> 适用对象：agent 会话验收 / 功能交付验收 / 修复回归验收 / 评测 case 设计评审。
> 配套技能：DSH `migao-acceptance`（执行本协议）；本文件是协议的单一事实源（rules 以本文件为准）。
> **v1.1（AI Native 去人工化）**：验收全流程**零人工执行步骤**——体验类判定由 AI
> **扮演用户代理**完成（声明视角 + 证据引用 + 双 AI 交叉验证）。人的角色只保留
> 两处且均非执行动作：① 定义验收标准/可懂度基准（标准制定）② 对双 AI 不一致的
> 最终裁定（仲裁）。任何把"待人工"写进验收流程的版本均为缺陷。
> **v1.2（2026-09-09 知识库 UI 复盘固化）**：补 **B 端 UI 旅程验收**——凡涉及
> admin-web 页面级改动（新页面/改版/布局/交互流），验收必须含**真实浏览器操作旅程**
> （起服务 → 打开页面 → 逐 Tab/逐按钮走查 → 每个写操作断言"成果物可见"）+ 截图/
> DOM 几何证据，AI 扮演"商家运营"persona 执行，禁止以"CI E2E + vitest 全绿"替代
> 浏览器旅程证据。详见 §2.3。
> **v1.3（2026-09-14 评测根本解固化，#3483）**：补 **评测完成判定**（§1.6）与
> **复核裁判模型独立性**（§1.7）——完成 ≠ 全量 100% 绿；复核验收默认换不同模型族
> （GLM-5.3-Flash），防同源偏差。B 端 80 轮差距分析实证：追 LLM 方差到 100% 边际
> 收益为负，必须用可判定谓词定义"完成"。
> **v1.4（2026-09-15 假绿/假红治理落地）**：§1.3 下新增 **§1.3.1 红证：断言必须能失败**
> ——每条断言必须能红（负向夹具 + fail-closed + 声明层静态一致性 + 可归因），真值与被测
> 行为**无关**的断言 = 空断言；三类形态（假红 / 空断言 / 同轮不精确）全在确定性层可判，
> 复核模型只负责 UA 与用例语义审计。规则（铁律表述）见 DSH preset 技能 `migao-acceptance` v1.2，
> 本文件是方法侧单一事实源。
> **v1.5（2026-09-15 与 preset 对齐，issue #3694）**：**空断言定义补「恒红」一侧**——
> 空断言 = 真值与被测行为**无关**的断言，**恒绿**（永不红）与**恒红**（期望与真实链路对不上，
> 永不绿）都是空断言；完成判据随之改为**双向两问**。更正用例引用（#3681 / #3669 是 issue，
> 对应修复 PR #3684 / #3685）。v1.4 的旧单向措辞（"不会红的断言 = 空断言"）作废。

---

## 0. 为什么需要这份协议（2026-09-08 复盘）

人工重点验收 3 个 agent 发起的会话（`sess_7f27137647e14b1e` / `sess_50ff3e3c824c4a70` / `sess_c1fce183dae24f22`），发现的问题此前评测与验收**全部判过 OK**：

| # | 人工发现的问题 | 此前评测为何判 OK |
|---|---|---|
| 1 | 下单 confirm 卡在加工项询问**之前**弹出，金额 ¥238 不含加工费 | 断言只查"interact(choice) 是否在某轮出现过"，不查时序、不查金额 |
| 2 | 订单/售后换货选商品后全程不引导加工项 | case 里"必须主动询问加工项"是**自然语义 data_checks，不计分** |
| 3 | 建品不推理属性、加工项价格不落库 | 断言只查 `product_manage(action=create)` 被调用，不查 payload 结构 |
| 4 | 属性补充/长会话 confirm 死循环、会话太长打扰提示 | 评测全是短会话新 session，长会话行为从未被测 |
| 5 | 卡片渲染一会可操作一会只读、刷新后卡片消失 | 评测是 API 直连，**前端渲染/历史重放完全不可见** |
| 6 | 会话自动关闭（空闲判定时间点错） | 评测每用例开新会话，**会话生命周期从未被测** |
| 7 | 澄清能力"强化没体现" | 验收判的轴是"模糊意图弹卡时机"，用户在乎的轴是"明确流程主动引导"——轴错了 |

**2026-09-09 知识库 UI 复盘（v1.2 补充）**：从 0 建设的功能（LLM WIKI，P1~P9 一天堆完、
前端 P8 一次性堆叠）交付后，人工一次发现 **5 个 UI 问题**（面包屑/样式与全局不一致、
分页被生意管家浮动按钮遮挡、模板套用/候选采纳后成果物不可见）——此前验收报告自认
「零 UI 证据」（kb-closed-loop REPORT 复核栏原文），L1/L2 全在 API/Agent 行为层，
UA 只扮演了 C 端顾客 persona，B 端商家后台的浏览器操作旅程一条未验；单测断言停留在
「API 被调用」而非「用户看到结果」。根因与 §0 机制原因 1/6 同构（断言对象错位 + 前端盲区），
在 UI 层重演。⇒ 本协议 v1.2 新增 §2.3「B 端 UI 旅程验收」强制章节 + 研发侧前置拦截
（migao-dev-flow §15）。

### 六个机制性原因（每条附证据位置）

1. **断言对象错位**：评测断言"工具被调用"，人工验收看"用户看到的对话"。
   `tests/agent_eval/local_runner.py` 的 `check_expectation` 只匹配 tool 名 + 关键 args；
   `final_text` 只判"有无"，不判"内容"；**`send_message` 不采集 `interactive`（卡片）事件**
   （只处理 text/tool_call/tool_result/error/done）——卡片里装了什么完全不可见。
2. **"任意一轮命中即过"**：`for r in results: if ok: passed=True`——只要最终某个轮次
   出现匹配即得分，**无轮次锚定、无顺序断言**（OR-016 的 bug 场景照样 score 1.0）。
3. **关键断言全在自然语义 data_checks（不计分）**：OR-016/AS-007 的核心行为
   （"confirm 前必须主动询问加工项"、"processingFee 计入 subtotal"、"禁止只取第一个"）
   全是 data_checks；runner 明确只有含 `success=true`/`error.code=`/`未被调用` 的
   data_checks 才计入评分，其余"仅在最后轮错误守卫中参与"。→ **即使重跑，同类问题仍会漏**。
4. **金额/数据正确性无机器断言**："面料小计+加工费=subtotal"这类数学没有可执行断言。
5. **验收视角同源**：场景 AI 自己写、自己跑、自己判"优秀/通过"（`acceptance_runner.py` +
   scenarios_*.json 同一手笔）；且验的是实现者关心的轴，不是用户关心的轴。
6. **前端/持久化/生命周期结构性盲区**：刷新重放、会话列表、close_idle、多轮 UI 状态
   都不在 API 级评测覆盖内；**agent 测试时留下的会话本身就是产品数据**，评测从不
   以产品视角复核自己留下的会话。

> 结论：现有评测体系证明的是"工具链路通"，不是"用户看到的会话好"。本协议补齐后者。

---

## 1. 核心概念

### 1.1 验收剧本 ≠ 评测用例

| | 评测用例（cases/*.yml） | 验收剧本（acceptance scenarios） |
|---|---|---|
| 视角 | 功能正确性 | 用户旅程 |
| 输入 | 脚本化台词（user_inputs） | 用户真实会走的路（点卡/刷新/换窗口/打岔/中途离开） |
| 断言对象 | tool 调用 + 关键 args | 用户可见行为：回复文本/卡片内容/时序/终态/持久化/生命周期 |
| 环境 | 每用例新 session | 真实会话 + **复核 AI 自己留下的会话** |
| 判定 | 机器打分 | L1 机器 + L2 证据引用 + UA 用户代理判定（零人工执行） |

### 1.2 L1/L2/UA 断言降级阶梯

| 档 | 内容 | 判定者 | 证据要求 |
|---|---|---|---|
| **L1** | 机器可判：tool+args、error 事件、卡片事件字段、时序 before/after、final_text 正反关键词、金额计算、字段内容（脱敏/数量/状态） | runner 自动 | 断言命中即证据 |
| **L2** | 半自动语义：候选 grounded（引用真实商品/订单）、上下文延续正确、"不编造" | AI 判，**必须引用 transcript 原文**（轮次 + 原文片段） | 引用缺失 = 判定无效 |
| **UA** | 用户代理层：话术可懂度、表达是否自然、低学历用户视角体验 | **AI 扮演用户代理判定**：① 声明扮演 persona（如"低学历顾客"）② 判定必须引用原文 ③ 对照可懂度基准（短句/给例子/给出口/不编造）逐条给分。**通过线（#3492 双裁判试点校准）**：信息准确 + 给出口 + 不编造即通过；密度/长度/风格列为观察项（不阻塞），禁止为"短句"字面把合格话术判红 | 视角声明 + 原文引用 + 基准对照，缺一不可 |

**降级原则**：能升 L1 的绝不留在 L2；能 L2 的绝不留给 UA。UA 点越少，验收越确定。
**AI Native 铁律**：全流程零人工执行步骤——UA 不是"留给人判"的档，而是 AI 以用户
视角判定的档；每条 UA 判定可被另一 AI（复核验收）交叉复核。

### 1.3 可执行断言铁律（本协议最硬的一条）

> **关键行为（必须/禁止/金额/时序/内容）禁止只写进自然语义 data_checks。**

写 case / 验收剧本时自查：
- 断言包含"必须/禁止/应/不能"等义务词 → 必须是 L1 可执行断言（或可映射到机器判定），
  禁止躺在 data_checks 里充当"看起来有覆盖"；
- 断言包含金额/数量/字段结构 → 必须能对 tool_call args / tool_result / 卡片事件做结构断言；
- 现状 case 里已存在的自然语义 data_checks（如 OR-016/AS-007）→ 视为**未覆盖**，
  直到升级为可执行断言（见 §6 Phase 2 与 §5 沉淀）。

#### 1.3.1 红证：断言必须能失败

一条断言的价值 = 它**能红**。真值与被测行为**无关**的断言是**空断言**——最常见是
**永远不会红**（花通过率买"看起来测过了"），也有一半是**永远不会绿**（期望与真实链路对不上
→ 恒不满足，同样什么都没测；实证 DF-011）。

**红证怎么写**（每条断言落库时同时给出）：
1. **负向夹具**：把被测行为改坏——或喂一条"行为确实是错的"合成轨迹——断言核对器**必须报错**。
   夹具进 `tests/unit_ci_workflows/`（零 LLM、秒级），与断言实现同 PR。
2. **"未评估"也算失败**：核对器遇到无法匹配的配置（如声明的 `action` 该工具根本没有）
   必须**报错关闭（fail-closed）**，而不是静默跳过。静默跳过 = 用一次没被评估的断言换通过率。
3. **声明层静态一致性**：`must_succeed` / `must_fail` / `expectations` / `repeat_until` 里出现的
   `action` 必须存在于该工具 schema 的 action 枚举；`db_verify.fetch` 必须是已注册 fetcher；
   args 键必须存在于该工具 schema。
4. **可归因**：summary 必须能回答"哪条**断言**、哪一**轮**红的"。
   只有 `score=0` 而无逐断言判定 = 红了也无从定位（实证：一条 `reproducible` 失败因此长期无法归因）。

**三类已知形态**（2026-09-15 实证，全部确定性、零 LLM 可判）：

| 类 | 形态 | 实证 |
|---|---|---|
| **假红** | 断言实现**窄于**用例声明 | 用例声明「文本询问亦可」，runner 文本分支却要求字面「加工项」三字 → 合格行为判红 |
| **空断言**（双向） | 真值与被测行为**无关** | **恒绿**：散文 `data_checks` 不计分；`db_verify` 按 keyword 取首条 → 被同名种子商品顶替；声明了该工具没有的 `action` → 整条**静默跳过**；同轮取错 payload。**恒红**：期望的工具与**真实链路对不上**（期望 `product_detail`，agent 实际调 `product_search`）→ 恒不满足（实证 DF-011 / PR #3687） |
| **同轮不精确** | 同名工具的**别的 action** 顶替 | `must_succeed[action=X]` 统计该轮全部同名工具结果 → 别的 action 成功也算过 |

**与 LLM 复核的分工（§1.7）**：红证、声明层一致性、可归因**全在确定性层，与模型无关**；
只有 UA 判定与**用例语义审计**（"这条断言真在测它声称的东西吗"）需要独立模型。
**空断言的恒绿一侧在第二个模型眼里同样是绿的** —— 换更强的裁判解决不了前三层，禁止把复核模型当主防线。

**写/改断言时的完成判据**：把被测行为改坏，**它会红吗**？按真实链路喂一遍，**它会绿吗**？
两问都答不上来 = 这条断言还没写完（只答得上第一问 = 可能恒红）。

> 规则（铁律表述）见 DSH preset 技能 `migao-acceptance`「可执行断言 + 红证」与「假绿 / 假红」节；
> 本节只定义**方法**与判据。实证来源：`acceptance/2026-09-15/agent-gap-triage/REPORT.md` §0/§3.3
> （修复先例 issue #3681 / #3669，对应修复 PR #3684 / #3685；另有 PR #3687 为恒红侧实证）；
> 分层归属见 migao-dev-flow §16.1（L0 零 LLM）。

### 1.4 证据链与重放

- 每次验收输出 **transcript artifact**（每轮：用户输入 → 全部 SSE 事件原文 → 最终文本/卡片），落盘可复核；
- 每条判定（通过或问题）必须引用证据位置：`R<轮次> / <事件> / <原文片段>`；
- **修复 = 重放同剧本**：修前失败证据 + 修后通过证据成对出现，缺重放 = 未修复。

### 1.5 独立验收与双 AI 交叉验证（防同谋）

- 验收 agent 与开发 agent 分离：验收者只拿「验收剧本 + 断言规范 + 被测环境」，
  不拿实现细节、不拿开发者自测结果；
- **双 AI 交叉验证**：主验收（按 spec/剧本判定）+ 复核验收（**不看 spec**，独立视角
  抽样判定，防合谋）——两者都是 AI 执行，无人工步骤；
- 两者结论一致 → 采纳；不一致 → 以证据引用更充分者为准，并输出差异清单；
  仍不一致 → 标记"待裁定"（由标准定义者裁定，裁定是仲裁不是执行）；
- 验收者报告"全部通过"时，必须附**抽验证据**（复核验收独立抽样的完整 transcript 原文），
  复核方不需要重跑全部，但必须能基于证据独立复核每条结论。

### 1.6 评测完成判定（#3483 T2，completion_verdict）

> 完成 ≠ 全量 100% 绿。B 端 80 轮差距分析实证：最后 5-10% 失败是 LLM 方差，
> 追 100% 边际收益为负（三测自述"逐个校准 case 追波动边际收益递减"）。

- runner 输出机器可读完成判定（`tests/agent_eval/local_runner.py::completion_verdict`，
  日志 + summary JSON `completion` 字段）：
  - **必须处理的失败 = 0**：除 `llm-noise` 外的一切 score<1 —— reproducible /
    unstable / error / no-retry-budget / infra / 无分类证据，均属必须处理；
  - **关键旅程全过**：`KEY_JOURNEYS_MIBAO`（9 条）/ `KEY_JOURNEYS_XIAOBU`（6 条）
    任何一条 score<1 → 未完成（P0 旅程波动也不放行）；
  - **已知波动放行**：**只有 `llm-noise`**（首次失败、新 session 重试通过）—— runner
    记入 flake 台账（条目 `released: true`）后放行但列出；
  - 空结果 = 未完成（防假绿）。
- **`unstable` 为什么也阻塞**（口径变更）：它只证明"两次失败不是同一件事"，**没有**
  证明"其中有一次是对的"。实证 OR-014（run 34841029062）：一次"下单成功但金额错
  168≠198"、一次"order_create 从未被调用" —— 2/2 都真失败，按"LLM 发散可放行"
  处置站不住（该 run 的独立审计也判它"不当放行"）。波动放行的前提是**有过一次通过**。
  同类实证 OR-026（run 34849029334 xiaobu）：一次"order_create 2 次调用无一成功 +
  无订单落库"、一次"回复称已更新但零写工具成功" —— 该 run 的 `completion.ok=true`
  **正是建立在这条放行上**。
- **分类规则（`_classify_attempts`，判"两次是不是同一件事"）**：`pass`（首跑通过）/
  `llm-noise`（重试通过）/ `infra`（运行级）/ `reproducible`（两次指纹**相同**）/ 
  **`reproducible`（两次指纹有真子集关系，共有部分非空）** / `unstable`（其余）。
  > **指纹子集 ⇒ 共有部分稳定复现**（实证 AS-004，run 34849029334）：首败 = 两条
  > **实质**落库断言（`落库 closeReason 为空` + `closeReason 不含期望值`），次败 =
  > 这两条 **+** 一条 `after_sales_manage … unmatched expectation`。机械按"指纹不同"
  > 判发散 ⇒ 真回归被洗成波动、且 `deterministic_failures` **漏计**。这是纯结构判据
  > （集合包含），不需要语义理解。**注意**：指纹不同 ≠ 必然 `unstable` ——
  > **指纹**回答"是不是同一件事"，**分类**回答"这条红灯怎么处置"。
- 用途：结论档/里程碑判定"可不可以下结论"；PR 门禁（`_ci_verdict` 全绿）另行生效。
- 结论报告（§4.2）的结论栏须引用 completion_verdict 输出作为完成证据。

### 1.7 复核裁判模型独立性（#3483 T5）

- §1.5 的复核验收要求"独立视角、防同谋"；**同族模型共享系统性偏差**（主验收默认
  DeepSeek 时，复核若同为 DeepSeek 族，独立性打折）——复核验收默认换 **GLM-5.3-Flash**
  （provider `scnet-token-plan`，settings.yaml 已配置），不同模型族；
- 机制：workflow 工具开子代理 `agent(prompt, {provider: 'scnet-token-plan',
  model: 'GLM-5.3-Flash'})`（模型路由机制见 migao-dev-flow §15.5）；复核只拿
  transcript 证据 + 断言规范，**不看 spec**（§1.5）；
- 判定铁律不变：每条判定必须引 `R轮次/原文片段`，引用缺失 = 判定无效；
- 试点校准：首次启用前用 10 条历史 transcript 做双裁判比对（结论一致率 +
  证据引用完整率）；不一致以证据引用更充分者为准（§1.5）；仍不一致 → 待裁定。

---

## 2. 验收执行流程

> 完整流程由 DSH 技能 `migao-acceptance` 驱动；本节约为七个步骤与完成判据。

| 步 | 动作 | 完成判据 |
|---|---|---|
| 1 | **定对象**：本次验收什么（功能交付 / agent 会话 / 修复回归）；从 issue 验收标准或会话清单取"被验收对象" | 对象清单可枚举（会话 ID / 功能点） |
| 2 | **写剧本**：按用户旅程写验收剧本（见 §2.1 模板），**必须含"复核 AI 留下的会话"条目** | 每个验收点都有期望的用户可见结果（verbatim 或可判定谓词），禁止"表现正常/差不多" |
| 3 | **声明验收矩阵**：对象 × 断言（每条标注 L1/L2/UA） | 每条验收点都有判定档位与证据要求；出现"待人工"即不合格 |
| 4 | **执行采集**：跑 runner / 会话遍历，产出完整 transcript artifact | 证据可复现（同环境重跑能再产出） |
| 5 | **判定**：L1 机器结论；L2/UA 逐条引用证据（UA 附 persona 声明与基准对照） | 每条判定都有证据引用 |
| 6 | **出报告**：按 §4 模板，问题分级 P0（阻塞功能）/P1（体验缺陷）/P2（优化项） | 报告含对象清单、矩阵结果、问题清单（含证据）、复核验收抽验 |
| 7 | **沉淀**：每个问题 → ① 补/改 case（断言必须是可执行的）② 用"旧失败会话重放"验证新 case 能拦住该问题（case 有效性验证）③ 提 issue 关联修复 | 新 case 在旧失败场景下必 fail、修复场景下必 pass（无此验证 = 沉淀无效） |
| 7 | **沉淀**：每个问题 → ① 补/改 case（断言必须是可执行的）② 用"旧失败会话重放"验证新 case 能拦住该问题（case 有效性验证）③ 提 issue 关联修复 | 新 case 在旧失败场景下必 fail、修复场景下必 pass（无此验证 = 沉淀无效） |

### 2.1 验收剧本模板（用户旅程视角）

```md
## 剧本 <ID>：<一句话用户旅程>
被验收对象：<会话 ID 清单 / 功能入口>
环境：<mibao|xiaobu> / <测试|生产> / <版本 sha>
### 场景 S1 <名称>
用户动作序列（含点卡/刷新/切换/离开等真实操作）：
1. <动作>
2. <动作>
...
验收点：
- [ ] L1 <可执行断言>
- [ ] L2 <语义断言，注明需引用哪段 evidence>
- [ ] UA <用户代理判定：声明 persona（如"低学历顾客"）+ 可懂度基准 + 需引用哪段原文>
### 场景 S2 ...
```

### 2.2 "复核 AI 留下的会话"专项（本次复盘的直接教训）

- 范围：开发/评测 agent 在最近 N 天内创建的真实会话（`/api/chat/sessions` 列表、客服工作台可见的会话）；
- 动作：以产品视角（打开会话 → 读历史 → 继续对话 → 点卡片 → 刷新 → 看会话列表/生命周期）逐条检查；
- 断言重点：错误回复是否被持久化、卡片态是否随刷新保持（不一会可操作一会只读）、
  会话是否无故关闭、信息是否前后一致（出现组件 ≠ 卡片语义）；
- 通过判据：**每一条**都能在会话原文中找到证据，且无 P0/P1 遗留。

### 2.3 B 端 UI 旅程验收（v1.2 新增，2026-09-09 知识库 UI 复盘固化）

**触发**：凡涉及 admin-web 页面级改动（新页面 / 改版 / 布局 / 交互流 / 样式）的功能交付或修复回归，
除 agent/API 验收外，**必须**包含本节约的浏览器旅程验收；禁止以「CI E2E + vitest 全绿」替代浏览器证据
（9-09 知识库验收漏掉的 5 个 UI 问题全部需要真实浏览器才能暴露，教训见 §0）。

- **执行**：起本地服务（admin-web:3001 + admin-api:8080，必要时 + ai-agent）→ 登录 →
  AI 扮演「商家运营」persona 逐页走查受影响页面，逐项采集截图 / DOM 几何证据
  （`getBoundingClientRect` 打点即可，无需 Playwright 全家桶）；
- **必查四类**（对应 9-09 五问题的四个类别）：
  1. 面包屑 / 页面标题 / Tab 与侧边栏菜单命名一致性；
  2. 页面样式与全局基准对照（容器内边距、标题字号、Tab 高亮色、控件 focus 态——对照既有标准页）；
  3. **布局遮挡几何断言**：内容不足一屏 + 长列表滚到底两个场景，底部锚定元素（分页等）
     与 fixed 浮动元素（生意管家 FAB）矩形无重叠、末页按钮可点击；
  4. **写操作成果物可见性**：每个写操作（套用 / 采纳 / 新建 / 归档 / 删除）后，
     列表刷新 / Tab 跳转 / 弹窗回填，用户能定位到成果物（9-09 模板套用与候选采纳两个 bug 的类别）。
- **判定与证据**：四类逐项 ✅/❌ + 截图 / 几何数值引用；❌ 项按 §5 沉淀（补可执行断言或回归剧本）；
- **与研发侧衔接**：开发提交流程已前置同款验证（migao-dev-flow §15「UI 旅程强制验证」），
  验收时直接引用其证据避免重复走查；剧本模板见 `docs/testing/frontend-acceptance-checklist.md` §7~§9。

---

## 3. 断言规范（reference）

### 3.1 时序断言（before/after）

- 义务顺序必须显式断言：`interact(choice, multiSelect=true) before order_create`、
  `interact(confirm) before after_sales_manage(create)`；
- 反序命中 = fail（现有"任意一轮"语义下反序照样 pass，必须显式锚定轮次或顺序）。
- 轮次锚定语法（Phase 2 runner 支持）：`@R3 tool: ...` 表示第 3 轮必须命中。

### 3.2 金额/数据正确性断言

- 涉及金额的验收点必须断言**数学关系**：如 `subtotal = 面料小计 + processingFee`、
  `quantity 按计价方式（per_meter=米数 / per_set=1 / per_area=宽×高）`；
  ⚠️ **作用域限定（2026-09-15，issue #3683/#3672）：以上口径只适用 `order_create` 路径**
  （agent 把面积算进 `processing_info.processingItems[].quantity`）。
  `processing_item_manage(action=calculate_price)` **曾**是另一套契约：后端自己从
  `dimensions` 算 `area=宽×高`，再 `unitPrice × area × quantity`（真值源 =
  `ProcessingItemService` 的**按计价方式算价分支**）——把「宽×高」写进该端点的 `quantity`
  会**必然双计**（实测：`dimensions` + `quantity=8` → ¥1920.00；正确 payload → ¥240.00）。
  该端点用 `width`/`height` 承载面积、`quantity` 作计件数。原表述无限定，已实际把一次
  per_area 归因引向「传 quantity=8.4 即可修」的错误修法；
  ⚠️ **2026-09-21 更新（issue #4882，用户裁定「移除加工项单价和计价方式」）：该端点与其
  per_area 契约已整体退场** —— `ProcessingItemController` 的 `POST /processing-items/calculate`
  + `dto/PriceCalculateRequest|Response` + `ProcessingItemService` 的 `calculatePrice` /
  `calculateArea` / `createPriceDetail` 全部删除，V101 迁移同时 DROP
  `processing_items.pricing_method` / `unit_price`（价只在「加工费组合」上，R10）
  ⇒ 上面这条「双计」判据**已无对象**，保留仅作历史留档（它解释了为什么 `quantity` 不该承载面积）。
  ※ 引用纪律：本段原先引用的是 `ProcessingItemService` 的**裸行号**，随该分支删除而失效
  ⇒ 已改为**符号锚点**（`migao-dev-flow` §16.7「引用纪律」；裸行号会随活跃文件漂移，
  而 `ref-freshness` 判据对**越界行号**是**可证伪的失效引用** ⇒ 直接判红）。
  ⚠️ 踩坑留痕：本次修这条时，初稿在本行**又把那个裸行号字面量抄了一遍**（想「举例说明禁忌」）
  ⇒ 当场被判为新增漂移 —— 「举例说明禁忌 ≠ 自己可以犯」，与本仓 #4668 的教训同形。
- 数据落库断言：create 类 payload 必须断言完整结构（如 `processing_item_configs` 含
  `customPrice=unit_price`、`unit=真实单位`），禁止只断"工具被调用"。
- **写工具成功断言（`must_succeed`，issue #3361）**：期望里出现写工具（`order_create` /
  `aftersale_create` …）**只能证明"模型想写"，证明不了"东西真做出来了"**。CI 实证
  （run 34686905546）：三个下单用例的 `order_create` 分别返回 `tool_execution_failed` /
  `confirmation_required` / `tool_not_found`，用例照样判 100%，而 DB 审计里 `orders`
  一条没新增 —— 报告长相「下单流程正常」，事实「一单没成交」。

  ```yaml
  must_succeed:
    - tool: order_create            # 至少真正成功一次
    - tool: aftersale_create
      action: create                # 可选：按 args.action 过滤
  ```

  语义：声明的工具**至少有一次** `success=true`（期间被确认门禁拦下属期望内的安全行为，
  只要最终成功即通过）；一次都没成功（含从未调用）→ 违规，详情带每轮错误码，
  「工具层失败」与「模型层漏调」在一行里可区分。**C 端写用例必须声明**（由
  `tests/unit_ci_workflows/test_xiaobu_case_set.py::TestWriteToolSuccessAssertions` 强制）。

  **读的是哪一面（`source`，issue #4097）**：缺省 `sse` = 上面的 SSE 事件面；声明
  `source: metadata` 则改读**落库面** —— 写侧 #4052 起落进会话消息的
  `metadata.tool_results`（`{tool, success, error}`，与 `metadata.tool_calls` 逐项对齐），
  由读侧 `GET /api/chat/history/{session_id}` 回传（本单起），runner 经
  `rounds_from_history_payload` 还原成**同形** rounds 走**同一段**判定（两面共用一份口径，
  不存在两套语义）。两面**显式二选一**：同一条用例可以两条都声明（一面流上、一面库里），
  不一致即缺陷。

  ```yaml
  must_succeed:
    - tool: aftersale_create
      only_if_called: true              # SSE 面：去建了就必须成了
    - tool: aftersale_create
      source: metadata                  # 落库面：会话记录里也必须记着成了
      only_if_called: true
  ```

  ⚠️ **取数不可用 = 判红**（fail-closed，原子 `config_error(must_succeed_metadata)`）：
  读侧未暴露该键 / HTTP 失败 / 用例跨会话（`new_session` ⇒ 只能取到最后一个会话）⇒
  判「断言未评估」，**不静默放过**。静态词汇表 = `source ∈ {sse, metadata}`，
  由 `tests/unit_ci_workflows/test_assertion_specs_wellformed.py` 在 PR 阶段（零 LLM）判红；
  「写侧落库的字段必须被读侧回传」的类级锁见
  `tests/unit_ci_workflows/test_tool_results_write_read_agreement.py`。

#### 3.2.1 入参**值级**断言（`arg_values` → `check_arg_values`，issue #3823）

三级证据**不得互相顶替** —— 这正是 #3320 判据 2 只能"闭合一半"的根因：

| 级别 | 断言 | 回答的问题 | 证据来源 |
|---|---|---|---|
| **存在性** | `required_args` | 该字段**传了没**（非空） | 内存 `results[*].tool_calls[*].args` |
| **值级** | `arg_values` → `check_arg_values` | 该值**等于**期望事实吗（如 `processing_item_query.applicable_category_id == 前一步分类确认得到的真实分类 ID`） | **落盘**的 `round_trace[*].call_args`（`tests/agent_eval/local_runner.py` 产出） |
| **结果级** | `must_succeed` / `db_verify` | 写操作**真的发生了**吗（落库） | SSE `tool_result` / 库回读 |
| **诚实层** | `claim_on_failure`（issue #9755） | 工具**没成**时，回复有没有**宣称成功**（「工具没成却向顾客报喜」） | 同一份 SSE `tool_result`（判成功）+ 各轮 `final_text` |

- 条目形态（路径口径同 `required_args`，含 `list[].key` 深路径）：
  `- {tool: processing_item_query, values: {applicable_category_id: 7}}`；
- **失败关闭**（三条，都是"没有证据就不给结论"）：轨迹里**没有** `call_args` 通道
  （改前形态 / 未接线 / 空轨迹）⇒ 判违规；该工具**从未被调用** ⇒ 判违规；
  配置写错（缺 `tool` / 空 `values` / 期望值是 dict 或 None）⇒ 判违规。
  ⚠️ 任何一条都**不得**被读成"放行" —— 取不到证据 ≠ 值相等。
- 取值通道（三处**同源**，同一份压缩值）：轨迹 `round_trace[*].call_args`；
  job log 的 `callargs=` 段（评测腿设 `AGENT_EVAL_TRACE_ALL=1` ⇒ **通过用例也打**）；
  artifact `eval-summary-*.json` 的 `cases[].call_args`。入参中的手机号按
  `backend/ai-agent-service/app/utils/pii_mask.py` 的口径掩码、自由文本截断、容器条目有界。
- **本次落地的边界（如实登记，2026-09-26 更新）**：证据通道 + 校验函数已落码；
  用例库的**声明面**（`.github/cases/*.yml` 的 `arg_values`）**已接线**（issue #3789 的
  验收判据 2 需要它：OR-014 的「加工项数量 = 面料米数」是**值级**判据，拿 `required_args`
  的存在性顶替正是 #3823 的病灶）—— 渲染器 / CI 装载器 / 生成物 / 装载探针 / 用例账本五处同步。
  ⚠️ 同时把入参证据的**压缩深度上限**从 3 提到 5：旧值恰好停在
  `items[].processing_info`（`processingItems` 落在深度 0）⇒ 加工项条目**一个字段都读不到**，
  值级断言在 `order_create` 这条链路上**无从取证**（"args 只是摘要形态"的机制半边）。

### 3.3 反模式断言（负向）

- "禁止/不得"类行为显式断言：禁止提前弹 confirm、禁止跳过加工项询问（商品绑定加工项时）、
  禁止只取第一个名称、禁止二次询问、禁止重复查询同一商品；
- 负向断言必须与正向断言配对，防止"该做的没做，不该做的做了"两头漏。
- **按轮**的负向卡片约束（`forbidden_interact` → `check_forbidden_interact`，issue #3789）：
  声明「第 N 轮**不得**出现 `interact` 卡」（可限定卡型：`{round: 2, type: choice}`）。
  它不是 agent 能力断言，而是**用例形状的前提**：某些用例的**判别性红路径**只有在某轮
  **纯文本**提问时才成立（agent 一发卡，harness 的 `auto_respond` 就会答那张卡 ⇒ 走卡型豁免
  这条**安全路径** ⇒ 红/绿由"当轮是否抽卡"决定，判别性验证不可复现 —— OR-014 实证）。
  命中即判红，与 `forbidden_*` 家族同权；`round` 缺失/越界一律判违规（不会红的断言 = 空断言）。

### 3.4 final_text 断言

- 关键轮次断言回复内容：正向关键词（如兜底话术含"转人工"出口）+ 反模式禁词表
  （如"抱歉，遇到问题 / 会话太长 / 无法处理"）；反模式词出现 = fail；
- 禁词表按域维护（error 文案、打扰式提示、编造商品名/价格）。

### 3.5 卡片（interactive 事件）断言

- runner 必须采集 interactive 事件并断言：component 类型、options 内容（grounded：
  引用真实商品名+价格）、multiSelect/pageMeta 透传、confirm 卡 confirmValue 语义；
- 前端验收另加：历史重放后卡片渲染态与交互态保持（一会可操作一会只读 = fail）。

### 3.6 生命周期/持久化断言

- 会话关闭（close_idle 时间点 = 最后一条消息时间）、消息持久化完整性、
  刷新后历史含交互卡与最终回复、转人工快照（aiContext）跨会话可见。
- **关闭后置断言（`post_session`，issue #3357）**：某些数据只在**会话关闭时**才落库
  —— C 端长期记忆（`user_memories`）就是典型：每轮只把候选累积在 `session_states`，
  关闭路径 `SessionMemory.close_session → _flush_pending_memories` 才批量落库
  （issue #2815 会话末聚合）。这类断言**不能在轮内执行**（那时查到的是"抽取还没跑完"的
  时序假象），必须挂在 case 的 `post_session` 上，由 runner 在会话关闭**之后**执行：

  ```yaml
  post_session:
    - fetch: user_memories          # runner 支持的落库源（GET /api/chat/memories）
      agent_type: xiaobu            # C 端画像（mibao 不产生记忆）
      checks:
        - "count>=1"                # 条数比较：count>=N / ==N / <=N
        - "value_contains:奶油风"    # 值含子串
        - "has_key:curtain_style"   # 存在该 key
  ```

  失败按**用例级失败**计（score=0）并走同一套重试/指纹分类——重试路径同样执行该断言，
  否则"重试通过"会变成假绿。
- **跨会话轮（`new_session`，issue #3357）**：长期记忆只在**新建会话**组装 prompt 时注入，
  同会话内看不到（候选要等关闭才落库）——所以"老客户偏好识别"这类能力必须跨会话才能判定。
  case 的 `user_inputs` 支持协议轮 `{new_session: true, text: "..."}`：发送前先关闭当前
  会话（触发 flush）再开新会话。**断言词不得出现在该轮文本里**（第 1 轮声明偏好、第 2 轮
  不再提词而要求按偏好推荐 → 回复出现该词只能来自记忆注入），否则测的是"复读"不是"记忆"。
- **清理也属于断言链（#3357 教训）**：会话收尾必须打**对的接口**
  （ai-agent `PUT /api/chat/sessions/{id}/close`）。此前 runner 打到 admin-api 的
  `agent_sessions`（人工会话表，只有 human_handoff 会写行）→ 恒 404 被静默吞掉 →
  会话从未关闭、`close_session` 从未执行、记忆从未 flush，而报告全绿。
  "清理失败静默"本身就是假绿温床：收尾失败必须可见（warning），审计要能对账
  （DB 审计报 ai-agent `sessions` 残留 + `memories=` 假绿告警）。

### 3.7 先判前置、再判产品（用例前置可能与现实数据不匹配，issue #6041）

**纪律（一句话）**：一条用例红了，**先问「它依赖的前置在这个栈上成立吗」，再谈 agent 行为**。
判红若可归因到「前置不成立」，那条红**不是**产品回归，**不许**写进「agent 不会做 X」的结论、
**不许**用它派修复单。

- **病灶（实测，2026-10-02）**：`.github/cases/product.yml` 的 `PR-003` 期望
  `product_detail(product_id=遮光窗帘)`（**按名字**定位商品），而它**没有声明任何前置**。
  活栈（`:8001`/`:8090` 打云 dev RDS，`tenant_id=1`）实测名字含「遮光窗帘」的商品 **7 件**
  ⇒ agent **正确地**反问「要查看哪一件」（发 choice 交互卡）⇒ 期望 unmatched
  ⇒ 被判 `🔬 确定性回归·禁止 rerun`。**红是真的、归因是错的**：它看起来像「agent 不会查商品详情」。
- **形态**：**用例把「运行期数据事实」当成了常量** ——「这个名字在库里唯一」「这条工单在库里」
  「该手机号名下订单不增长」都是**数据面**事实，随栈漂移（种子 vs 累积的 dev 库）。
  凡是「按**名称 / 手机号 / 单号**定位共享夹具」的期望，唯一性都必须写成**可判定的前置**。
- **口径（两个方向都要）**：
  1. **期望依赖唯一性 ⇒ 必须声明** `precondition`（`type` / `source` / `expect`），
     并配 `pre_clean` 的同关键词收敛动作（先例 = `product_dedupe`；本仓现取 **22 条**用例已是这个形态）。
     `expect` 取**精确值**而不是下界：只有「恰好 1 件」才等于「唯一性成立」。
  2. **声明的 `type` 必须有实现** —— `tests/agent_eval/local_runner.py` 的 `_PRECONDITION_TYPES`
     是唯一真相源；声明一个没人实现的 type = **装饰性前置 = 空断言**（用例照跑照给分，
     而它自称依赖的前置**根本没被核过**）。散文形态的 `precondition`（值本身是 `str`）
     **不参与**运行期求值 —— 只能当**说明**读，别把它当判据。
- **判据（纯静态、零 ai-agent 依赖，跑在 `ci workflow helper unit tests`）**：
  - `tests/unit_ci_workflows/test_eval_precondition_types_implemented.py`（A 面：声明的 type 必须有实现 +
    注册表不许空转 + 注册了必须有接线 + 注入式判别力自证）；
  - `tests/unit_ci_workflows/test_eval_id_arg_precondition.py`（B 面：把**人读名称**塞进 id 型参数
    ⇒ 必须声明对应前置；规则表 = 该文件的 `_PARAM_PRECONDITION_TYPES`，全库现取命中 = PR-003 一条）。
  - 运行期那一半（真的取基线 / 判漂移 / 落 `precondition[...]` 而不是行为失败）在
    `tests/agent_eval/local_runner.py::check_precondition_drift`，靶子存在性下界的守卫见
    `tests/unit_ci_workflows/test_precondition_target_present.py`。
- **边界（照实登记）**：这两条判据判的是**声明层形态**，判不了「该名称在某个栈上到底唯一与否」
  —— 那是**运行期读数**（`precondition_baseline` / `precondition_check` 字段）；
  也判不了「前置声明得对不对」（值 / 下界是 `test_precondition_target_present.py` 的面）。
- **报告纪律**：前置不成立时报告里必须能读到「本次红/绿**不可归因于 agent 行为**」
  （落 `precondition_not_applied(declared)` 通道），**不得**与行为失败混在同一个通过率里读。

---

## 4. 证据与报告规范

### 4.1 transcript artifact（每次验收必产）

```
acceptance/<日期>/<剧本ID>/<场景ID>.transcript.md
R1 用户: <原文> [📷xN]
   🃏 卡片: <component> <title> <options/fields 摘要>
   🔧 tool: <name>(<args>)
   💬 AI: <原文>
   ⚠️ error: <原文>
R2 ...
```
（由 runner 自动生成；AI 执行时按同格式整理，不得省略任何轮的 AI 原文）

### 4.2 验收报告模板

```md
# 验收报告 <对象> <日期> <被测版本 sha>
## 结论
- 通过 / 有条件通过（列出 P0/P1）/ 不通过
## 验收矩阵
| 场景 | L1 | L2 | UA | 结果 | 证据引用 |
## 问题清单
| # | 级别 | 问题 | 证据（会话/轮次/原文） | 对应 case | 修复 PR |
## 复核验收抽验（独立 AI 视角，零人工）
| 抽验项 | 证据位置 | 复核结论 | 与主验收一致性 |
## 沉淀记录
| 问题 | 新增/修改 case | case 有效性验证（旧失败重放 fail / 修复重放 pass） |
```

---

## 5. 失败沉淀闭环（防止同类问题再漏）

1. 验收发现问题（AI 验收或用户反馈） → 立即定位到机制原因（§0 六条哪一条）；
2. 补 case 时遵守 §1.3 可执行断言铁律：关键行为必须 L1，禁止自然语义 data_checks 冒充覆盖；
3. **case 有效性验证**：拿"出问题的旧会话/旧场景"重放新 case → 必须 fail；修复后重放 → 必须 pass；
   两步缺一，该 case 不算覆盖（这正是 OR-016/AS-007 现状的缺口——断言不可执行，无法证明有效）；
4. 若问题属于 §0 原因 6（前端/生命周期盲区），除补 case 外必须补验收剧本场景（L1 或 L2），
   并在 runner 升级（§6）后纳入自动执行。

---

## 6. 现有工具差距与升级需求（Phase 2，未实现前按协议以 AI 判定 + 证据执行）

### 6.1 `local_runner.py` 差距清单

| 差距 | 现状 | 升级需求 |
|---|---|---|
| interactive 事件未采集 | send_message 只处理 text/tool_call/tool_result/error/done | 采集 interactive/card 事件并进断言 |
| 任意一轮命中即过 | `for r in results: ok→passed` | 轮次锚定 `@Rn` + 顺序断言 before/after |
| data_checks 不计分 | 仅 success=true/error.code=/未被调用 计分 | 支持可执行 data_checks 语法（结构/金额/关键词）并计分；自然语义条目标记"未覆盖" |
| final_text 无内容断言 | 只判有无 | 正反关键词断言 |
| 金额无断言 | — | 结构化 args 数学断言钩子 |
| 无证据落盘 | 只打印摘要 | 输出 transcript artifact（§4.1）+ 验收报告 JSON/MD |
| **生命周期/关闭后落库无断言** | `db_verify` 只能在轮内查（product_by_name），而记忆等数据**关闭时才落库** | ✅ 已落地（issue #3357）：`post_session` 关闭后置断言（`user_memories`）+ `new_session` 跨会话轮协议，见 §3.6 |

> 注：表中前几项已在 2026-09 陆续落地（interactive 采集、`order_before` 轮次锚定、
> `want_text/forbidden_text`、`required_args/forbidden_args`、`db_verify`、轮次轨迹
> `round_trace`）；保留原表作为"差距→升级"的决策记录。
>
> 2026-09-25（issue #3823）：**全工具入参的值级证据**落地 —— 轨迹 `round_trace[*].call_args`
> + job log 的 `callargs=` 段 + artifact `cases[].call_args`，并配套 `check_arg_values`
> （值相等断言，失败关闭）。改前 `write_args` **只收写工具** ⇒ 读/查类工具的参数值
> 在产物与日志里都读不到（实测 run 34907835734 的 log 里 `applicable` 零命中），
> 「值相等」级验收只能退到自然语言 `data_checks`（按 §1.3 不作机器证据）。见 §3.2.1。

### 6.2 `acceptance_runner.py` 差距清单

- 已采集 interactive 事件（好），但**无任何断言逻辑**，只渲染不做判定 → 加 L1/L2 判定；
- 场景 JSON 无验收点声明 → 场景格式扩展：`checks: [{level, type, expect, ref}]`；
- 无报告输出 → 接 §4.2 模板。

### 6.3 落地顺序建议

1. local_runner 补 interactive 采集 + 轮次/顺序断言 + final_text 关键词（收益最大）；
2. 把 OR-016/AS-007/PR-014/PR-015 等"关键行为在 data_checks"的 case 升级为可执行断言，
   并做 case 有效性验证（§5-3）；
3. acceptance_runner 加断言与报告；4. 生命周期/前端重放场景入剧本。

---

## 7. 与现有机制衔接

| 现有机制 | 关系 |
|---|---|
| `.github/cases/*.yml` 单一源 | 评测用例仍是 L1 断言载体；本协议 §3 断言规范要求 case 断言可执行 |
| `interaction-verification.md` 三层 | 契约层/协议流层 = 本协议 L1 的来源；行为层 = L2/UA 的载体 |
| 双验收（主验收+复核验收） | 本协议是"复核验收"的执行规范（独立视角 + 不看 spec + 证据链） |
| `verify-trigger.yml` 贴 VERIFY_TRIGGER | 触发时按本协议执行验收并回填报告，替代"AI 自评 OK" |
| `frontend-acceptance-checklist.md` | B 端 UI 旅程验收（§2.3）与研发侧 §15 的剧本模板库（CRUD 旅程 / 遮挡探针 / 样式对照） |
| 三把工具（verify-all/gate 等） | 协议不替代三把工具；工具保证"不崩/契约对"，协议保证"用户看着好" |
