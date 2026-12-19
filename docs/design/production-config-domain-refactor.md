# 生产配置域领域模型重构（收口）设计

> 状态：**已定稿，开始实施**（2026-12-19；用户要求「深入分析一轮后没问题就开干」）。
> 总单：issue #10172。
> 用户已确认的口径：
> 1. 先重构**生产配置域**；订单 → 加工单 → 工序实例 → 报工 → 计件的主干不动。
> 2. `部位` 在**适用条件**里有用（如「裁纱 · 部位 = 纱帘 时做」），必须保留。
> 3. `特殊选项` 建成一等目录表，对客价归它。
> 4. 历史加工单 / 工序实例 / 报工 / 计件快照**只读保留，不迁移、不重写**。

## 0. 一句话结论

当前不是「需要重新发明一套生产模型」，而是 **V71/V102 那次「工序去部位化」只落了一半**：
读面把「工序库变体名」与「价目矩阵逻辑名」折叠成一条，写面却仍按物理行 / 变体名操作；
同时存在两个价源、两条变体名映射、三类用字符串连接的业务引用。需要把配置域收口成
**一个工序身份、一个价源、ID 引用、条件与价格分开**的模型；但执行主干和快照必须原样保留。

## 1. 现状为什么是半迁移（证据）

1. **工序有两套身份**：`production_operations` 里是按部位分设的旧名（`精裁-布` / `布三边` /
   `布帘车被`），`production_operation_positions` 里是逻辑名（`精裁` / `三边` / `车被`）× 部位 × 单价。
   读面 `ProductionOperationQueryService#collapseToLogical` 把矩阵收敛成一条代表行；写面删除、
   清理、接入孤儿却要分别面对变体行、矩阵行。V102 把矩阵按逻辑名塌缩成一行后，
   工序删除留下的「工序已删除」残留行（#10160）正是这个双重身份的显性症状。
2. **两个价源并存**：`production_operations.unit_price`（`NOT NULL DEFAULT 0`，工序库行价，
   读面 `operationView` 取它）与 `production_operation_positions.unit_price`（可空，路线解析与
   商家价目页实际取它）。两个写面、两个版本账（`production_operation_price_versions` /
   `production_operation_position_price_versions`）。目前靠「同逻辑工序各部位同价、页面走矩阵」
   的习惯维持一致，结构上不保证只有一个真值源。
3. **价格语义只有矩阵能表达「未定价」**：`production_operations.unit_price` 是 `NOT NULL DEFAULT 0`；
   矩阵格 `NULL` 才表示未定价（≠ 明确 0 元）。所以不能直接把取价切到工序库，否则未定价会静默变 0 元
   （#4696 的红线）。
4. **路线 / 条件按名字字符串连接**：`production_route_templates.mainline` 是逻辑工序名 JSONB；
   `production_route_rules` 的 `trigger_value` / `operation` 是字符串；实例化后的
   `processing_position_operations.operation_name` 是变体名快照。解析要依赖
   `VARIANT_NAMES`、`normalizeOperationName`、Python 侧 `_LOGICAL_NAME_PAIRS` 及前后端各自的别名表。
   删除工序要人工级联删规则（#9847），改目录名要靠别名归一（韩折 → 韩褶），都是这个连接方式的代价。
5. **一张规则表混了多个域**：`production_route_rules` 同时承载「工序适用条件（insert/remove）」、
   已退场的计件系数档 `factor`、特殊选项对客价 `customer_unit_price`、已退场的 `after_operation` /
   `priority`；规则本身无版本账。路线模板的 `positions`、`mainline` 也是 JSONB。
6. **执行侧的耦合必须正视**：算料/数量引擎（`backend/ai-agent-service/app/production/routing.py`）
   仍按变体名（`韩褶-布` / `布三边`）识别工序并取数量口径。执行快照里的 `operation_name`
   是工人端/数量口径的历史字符串；本次不能把它顺手改成逻辑名，否则会在一线造成「应做数量按 1」
   的数量风险。

## 2. 领域词表（本次统一）

| 术语 | 含义 | 本轮变化 |
|---|---|---|
| 工序定义（operation definition） | 一租户的一道逻辑工序：名称、分组、单位、作用域、开始标记、启停、**唯一单价** | 成为唯一配置身份；无部位后缀、无变体名 |
| 工序单价（piece rate） | 付给工人的计件单价；`NULL` = 未定价，`0` = 明确定价 0 元 | 收敛到工序定义一处 + 一份版本账；不回落 |
| 工艺路线（route） | 具名、可设默认的基准工序集合；仍可按部位选路线 | 主线从 JSONB 名列表改成 `route_id × operation_id` 关联表 |
| 适用条件（condition） | 挂在某道工序上的「什么情况下做 / 不做」；触发维：工艺 / 加工项 / 特殊选项 / 售卖方式；`部位` 作为条件限定保留 | 新表 `production_operation_conditions`，用 ID 引用，不再按名字 |
| 特殊选项（special option） | 可单独选配并收费的对客服务项（余料做帘头、加立边、扣环等） | 新建目录表；挂牌对客价，不再挂在路由规则上 |
| 工艺（craft） | 订单的安装/加工方式（韩褶 / 打孔 / 四爪钩 / 穿杆 / 平幔） | 仍是独立词表；加工项目录改 `craft_id` 引用 |
| 部位（position） | 加工对象维度（布帘 / 纱帘 / 帘头 / 布料） | 只留在：订单/实例的部位维度、路线适用性、**适用条件的部位限定**；不再是工序身份或单价维度 |
| 加工项（processing item） | 下单可选配的目录项 | 保留；`craft_hint` 字符串改为 `craft_id` |
| 加工费组合 | 对客加工费（元/米）的组合定价 | **不在本轮范围**；保持现行为，后续另单 |
| 工序实例 / 报工 / 计件 | 执行与结算事实 | **不动**；历史快照只读 |

## 3. 目标模型（配置域）

### 3.1 新表

```text
production_operation_definitions
  id PK, tenant_id, name(逻辑名，唯一), group_name, unit, scope,
  is_start_marker, unit_price NUMERIC(10,2) NULL, status, source,
  created_at, updated_at, deleted
  -- 一道逻辑工序一行；无 position、无变体名；NULL=未定价，0=定价 0 元

production_operation_definition_versions
  id PK, tenant_id, operation_id FK, name, group_name, unit, scope,
  is_start_marker, unit_price NULL, status, created_at, deleted
  -- 每次真的变更追加一行；当前值以 definitions 表为准（与旧版本账同范式）

production_operation_conditions
  id PK, tenant_id, operation_id FK,
  trigger_kind VARCHAR(32) NULL, -- craft / processing_item / special_option / sales_form；NULL=无触发维
  craft_id FK NULL, processing_item_id FK NULL, special_option_id FK NULL,
  sales_form VARCHAR(64) NULL,
  position VARCHAR(32) NULL,     -- 适用条件里的部位限定（用户明确保留）
  action VARCHAR(16) NOT NULL,   -- insert / remove
  status, created_at, updated_at, deleted
  -- 恰一触发维；trigger_kind IS NULL 时 position 必须非空
  -- 无 after_operation / priority / factor / 目标工序名字符串

production_special_options
  id PK, tenant_id, name(唯一), unit, customer_unit_price NULL, status,
  sort_order, source, created_at, updated_at, deleted
  -- 对客价从 production_route_rules.customer_unit_price 拆出；元/套口径

production_route_template_operations
  route_id FK, operation_id FK, PRIMARY KEY(route_id, operation_id)
  -- 替换 production_route_templates.mainline JSONB；无序集合

production_route_template_positions
  route_id FK, position, PRIMARY KEY(route_id, position)
  -- 替换 production_route_templates.positions JSONB；路线适用性仍可保留（不承担工序身份/单价）

processing_items
  + craft_id VARCHAR(64) NULL REFERENCES production_crafts(id)
  -- 由 craft_hint 字符串迁移；未知值 fail-closed 列清单
```

### 3.2 关键不变量

1. **单一价源**：`production_operation_definitions.unit_price` 是唯一当前价；不再读
   `production_operations.unit_price` 或 `production_operation_positions.unit_price`。
   `NULL` 不回落，直接表示未定价；任何 `getOrDefault(..., ZERO)` 式兜底视为缺陷。
2. **单一身份**：新写面的工序引用一律 `operation_id`；名称只用于显示。迁移后新配置中不再有
   `韩褶-布` 这类变体名，也不再按名字匹配工序；旧名字只存在于历史快照/迁移映射适配器中。
3. **条件挂在工序上**：`operation_id` 是被增删的目标工序；`trigger_*` 是触发维；`position` 是
   适用条件的部位限定。语义 = 当订单满足触发维且（若配置了）部位匹配时，insert/remove 该工序。
   例：`裁纱` 的「部位 = 纱帘 时做」= `trigger_kind=NULL, position='纱帘', action='insert'`；
   旧种子规则 `韩褶 × 布帘 → insert 上车布` = `trigger_kind='craft', craft_id=韩褶, position='布帘', action='insert'`。
   位置不再支撑「部位 = 某部位时不做」以外的隐式过滤（`applicable` 已从取路退场）。
4. **特殊选项的对客价与其触发条件分开**：价格在 `production_special_options`；条件引用其 ID。
   `production_route_rules.factor` / `after_operation` / `priority` / `customer_unit_price` 全部退役。
5. **删除工序**：软删定义 + 同事务软删该工序的条件、从路线关联里移除；价格随定义不可见。
   单价版本行保留（审计），历史加工单/实例快照保留（不回写）。
6. **启用/停用**：停用不改历史；读面可显式取停用项（#9825 能力不丢）；新单取路不把已停用工序当作可用。
7. **无顺序字段**：路线与条件是集合语义（#9851）；不恢复 `seq` / `priority` / 锚点。

### 3.3 与旧表/旧代码的边界

- `production_operations` 在本轮改造完成后作为**旧变体名表**退役（执行侧在过渡期仍可读它做兼容名解析）。
- `production_operation_positions`、`production_route_rules`、`production_routing_versions` 等旧配置表
  停止新读写后清理；`production_routings` / `production_route_signals` 旧路线数据单独按无消费者证据清理。
- `processing_position_operations.operation_name` 与 `processing_orders.items_snapshot` **不迁移**；
  历史快照的名字/价永远按当时值展示。
- 过渡期执行快照仍写**旧变体名**（保持算料/工人端行为）；新配置模型通过一个显式的兼容名解析器
  提供该字符串。等数量引擎/工人端能消费 `operation_id` 或逻辑名后再收掉该适配器，不在本轮偷换。

## 4. 迁移方式（expand-contract）

### 4.1 原则

- 新表先建、旧表继续工作；按租户回填；任何未解析的数据 **fail-closed 列清单**，不静默丢弃。
- 回填复用既有逻辑名映射（`logicalNamePairs()` + 4 条纱帘变体），迁移里内联的映射必须由测试
  与 Java/Python 真值源比对，避免出现第三份会漂的别名表。
- 单价回填取读面当前口径（`collapseToLogical`：`applicable IS TRUE` → `position='布帘'` →
  `position` 字典序 → `id`），保留 `NULL`（未定价），不把 0 元当未定价、也不发明价格。
- 价格/配置的每一阶段都产出对照表：工序名、旧价、新价、缺失/多条候选、受影响路线/条件逐项列出。

### 4.2 分包

| 包 | 内容 | 行为变化 | 验收 |
|---|---|---|---|
| **P0** | 本设计文档 + 领域词表 + 子任务边界（本文件） | 无 | PR 合并、用户可回溯 |
| **P1a** | 新表 `production_operation_definitions` / `_definition_versions` + V249 幂等回填（本 PR；旧运行面一字不读） | 无运行时变化 | 真库两遍幂等、逐租户对照、旧表零改写（issue #10174） |
| **P1b** | 切工序目录/单价读面与写面；`operation-positions` 保留为投影；旧矩阵不再作为价源；切换前再跑一次幂等回填 | **修复删除残留根因**；页面能力不变；`NULL` 语义保留 | 逐项对照；删除工序后价目/路由读面不再出现；旧测试按新真值源更新；注入式红证 |
| **P2** | `production_operation_conditions` / `production_special_options` / `production_route_template_operations` / `route_template_positions` / `processing_items.craft_id`；回填；路线解析接新表；条件/选项/路线写面切 ID；`操作-positions` / `rules` API 投影兼容 | 条件按 ID 匹配；选项价迁出；部位条件保留；路线集合按 ID | 旧规则与新条件等价性逐项对照；韩折/韩褶别名场景；删除工序级联；特殊选项价不丢 |
| **P3** | 清旧表/旧列（positions / route_rules / routing_versions / 旧变体名读路径）；移除只在旧模型成立的硬编码映射 | 无新功能；旧路径不可达时显式失败 | 无消费者证据 + 全量行为对照 + 一个发布周期后清理 |
| **P4** | 执行侧可选收口：实例增加 nullable `operation_id`；数量引擎按 `unit`/ID 而非变体名；移除兼容名解析器 | 新实例可追溯配置身份；历史仍只读 | 计件金额逐项对照；数量引擎口径回归 |

P1 是本轮**最小可交付**：它先消灭「删除工序留下单价行」这个结构根因，且不触碰执行/历史；
P2 才把名称引用彻底换成 ID。P3/P4 视前两包落地后的证据再推进，不为了「彻底」一次翻掉执行主干。

## 5. 风险与红线

1. **未定价不可归零**：新表 `unit_price` 必须可空；任何路径不得用 0 兜底；页面继续显示未定价警告。
2. **删除/清理**：不得用「按名字拼变体」或「只删一行」的逻辑；新模型删除工序必须级联其配置引用，
   且价格在位定义上，删除即不可见；历史快照不受影响。
3. **历史不可变**：迁移只读旧快照，不回写 `processing_*`、报工、计件；不在历史行上做名称归一或价格重算。
4. **别名不是身份**：新配置不按别名字符串匹配；别名只在迁移/旧快照兼容层出现，并有漂移守卫。
5. **部位两义**：部位是条件限定，不是工序身份/单价维度；禁止借「条件里有部位」把变体名/矩阵再带回来。
6. **路线无序**：不得重新引入 seq/priority/after_operation；条件增删的最终集合与旧解析结果逐项对照。
7. **页面能力保持**：`operation-positions`、工序目录、路线/条件的现有响应键在 P1/P2 作为投影保留；
   前端可后续去掉已是空壳的列，不以重做 UI 作为重构前置。
8. **多租户**：所有回填按租户隔离；租户 1 以外的空目录/非标准自定义工序必须显式处理，不能只修种子租户。

## 6. 实施顺序（本文件批准后）

1. P1 的迁移 + 回填脚本/对照报告测试（先新表，后读切）。
2. P1 代码切换 + 旧测试更新 + 类级元守卫（禁止新代码再读旧价源/按名拼工序）。
3. P2 独立包（条件/路线/特殊选项），保持路由行为等价后切写面。
4. P3 清理需「无消费者证据」；P4 执行侧收口再单独立项。
