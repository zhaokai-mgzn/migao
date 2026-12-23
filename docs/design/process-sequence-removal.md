# 工序去顺序模型（issue #9851）

> 用户 2026-12-14 附两张线上截图（工艺路线有序主线 + 适用条件「插在哪道工序之后」）逐字：
> 「移除所有涉及工序顺序的功能，我们的系统不需要控制工序顺序」「要简化工序的设计，现在过于复杂」。
> 范围经用户选择 = **全链路去顺序**。

## 终态

| 对象 | 改后 |
|---|---|
| 工序库 / 工序单价 | 不变（仍是工序库 + 一条逻辑工序一个价） |
| 工艺路线 | **无序工序集合** + 适用帘种 + 默认标记；`mainline` 键保留为存量载体，数组顺序不承载业务语义 |
| 适用条件（`production_route_rules`） | 触发（工艺 / 特殊选项 / 加工项 / 部位 / 售卖方式）→ 对目标工序「做 / 不做」；**无锚点、无优先级** |
| 工序实例 | 不再生成 / 展示 `seq` 顺序语义；`processing_position_operations.seq` 为历史列 |
| 工人扫码 | 唯一待做 ⇒ 给出该道（`determined_by="only"`）；多道待做 ⇒ `operation=null` + `alternatives` 全量候选，由工人显式选；绑定工人语义不变 |
| 报工回执 | 不再按顺序推「下一道」；`next_operation` 仅在唯一候选时给出，多道时给 `next_alternatives` |
| 卡点 / 待开工 | 不再找「前道」；等待时长从工序实例 `created_at` 起算 |

## 路线展开规则

1. 起点 = 路线模板的工序集合（读 `mainline`，去重）。
2. 逐条判断规则是否命中（触发精确匹配 + 规则级部位限定 + 产品形态分派）。
3. 命中 `remove` → 从集合去掉目标工序；命中 `insert` → 加入目标工序。
4. 同一工序同时被两种动作命中：**`insert` 生效**（与规则顺序无关）。
5. 引用不存在的工序仍 fail-closed，进入 `missing_operations`。

## 退役载体（只留库列，不再读写）

- `production_route_rules.after_operation` / `priority`
- `processing_position_operations.seq`（新行走列默认值；既有行保留为历史数据）
- `ProductionRouteRule` 实体的两个字段仅保留给旧夹具 / 存量读取；API 读面、写面与所有业务代码不读不写。

## 旧客户端兼容

`POST /api/admin/production/route-rules` 收到旧客户端附带的 `after_operation` / `priority` 时直接忽略，
不影响规则结果；前端不再发送这两个字段。

## 不在本次范围

- 工艺路线、适用条件本身保留（用户明确选择「连工艺路线一起删」以外的档）。
- 工序库、工序单价、加工项、加工费组合、算料口径均不变。
- `backend/ai-agent-service/app/production/routing.py` 的 `ROUTE_RULES` / `SPECIAL_OPTION_ROUTINGS`
  是离线设计真值源与已发布迁移种子的对账镜像，`build_route_v2` / `build_routing` 在 agent 运行时
  **零消费者**；为保持与 V71 等已发布迁移的逐值对账，本次不改写这组离线常量与函数，运行时路线
  一律由 Java `ProductionSeedTemplateService` / `ProcessingRouteResolver` 生成。后续清理离线真值源
  应另开 issue，避免破坏种子对账守卫。
