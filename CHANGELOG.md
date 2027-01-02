# 变更日志
### 新增订单页加工项去掉单选逻辑（2027-01-02，issue #11102）

- 加工项列表不再显示「单选」标记/提示，勾选多项时不再自动取消其他工艺项、不再弹换选 toast。
- 推荐组合采纳不顶掉已选加工项；单测与 golden 同步；用例 UI-254。


### 销售单去掉加工单号并标注下单日期（2027-01-02，issue #11100）

- 销售单抬头不再显示「加工单号」（即使传入 processingOrder）；销售单打印字段配置同步移除加工单号。
- 销售单日期显示改为「下单日期 2026-09-26」。
- 单测同步；用例 UI-253。


### 布料单销售单改报价单同款列，销售单统一只留针式一版（2027-01-02，issue #11098）

- 布料单销售单（整单布料行）明细列改为与布料单报价单完全一致：售卖方式｜门幅货号｜用料项目｜用料数量｜单价｜小计；用料 / 费用逐行与报价单同源（同一份列元数据与明细行构建器）。
- 销售单（加工类型与布料单）一律只保留针式连续纸 241×140 一版：订单详情打印预览不再出现「打印纸型」选择器 / A4 选项，超出一联自然续印；需要 A4 请打印报价单。
- 针式销售单保留商家地址 / 联系电话与温馨提示；打印站 / 打印页老任务里的 A4 纸型同样落到连续纸。

### 接高布带不满足条件时显眼提示并二次确认（2026-12-30，issue #10896）

- 下单页勾选「接高布带」等 `join_band` 算料规则加工项时，仍需满足既有判定：`净窗高 − 门幅 ≤ join_band_max_gap`（默认 6cm）**且**成品高（窗高 + 卷边）> 门幅（单幅装不下）。
- 不满足条件时：算料引擎返回 `feasible=false` 的对接高布带条目（不计额外用料），加工项下方显示**显眼提示**（含具体不满足原因与数值），并提供「仍要计入接高布带用料」按钮；点击后弹出**二次确认**弹窗，确认即按 `ceil(基础用料 / 门幅) × 每片高度` 计入额外用料（主加工费仍按基础用料）；取消则保持不计。
- 二次确认与当前「窗高 + 门幅」绑定，窗高 / 门幅变化或重新勾选接高布带后需重新确认。
- 判据：`backend/ai-agent-service/tests/test_production/test_calc_rules_generic.py`、`tests/test_addon_calc_rules.py`、`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`、`tests/unit/lib/craft-calc-request.test.ts`。

### 水洗唛超长时纸长自适应加长（2027-01-02，issue #11083）

- 水洗唛内容超过基准纸长（常规 50×150mm / 专属唛 50×120mm）时，该张纸按内容高度向上取整 1mm 自动加长；装得下时纸长不变。
- 系统打印（`@page` / 预览纸框 / 纸面自检）与蓝牙无线打印（画布高度）同步加长，末尾行与二维码不再被裁；同一批可并存不同纸长。
- 字号、行数、字段、留白与二维码位置均不变。

### 加工类型销售单改报价单版式，只保留针式一版（2027-01-02，issue #11086）

- 加工类型销售单（非整单布料行）打印改为报价单版式：每套一段、8 列明细（帘种｜宽*高｜工艺加工｜门幅货号｜用料项目｜用料数量｜单价｜小计）+ 逐行用料/费用；仅保留针式连续纸 241×140 一版，原 A4 纸型选项移除（需要 A4 请打印报价单）。
- 超出一联按套续印到下一联，后续联不重复抬头；单号 · 加工单号 · 日期 元信息行保留；页脚保留商家地址 / 联系电话与温馨提示。
- 布料单销售单格式与纸型选择（针式 / A4）保持不变；报价单、加工单、水洗唛不变。
### 新增订单特殊加工：所有点选项都在下方罗列（2027-01-02，issue #11089）

- 特殊加工模块下方费用明细不再过滤未定价/0 价选项；只要点选，就按行罗列（未定价按 0 展示）。
- 仍不自动计入「添加其他费用」。

### 加工单「用料项目」列加宽，5 字项目名不再折行（2027-01-02，issue #11082）

- 加工单明细「用料项目」列宽由 9% 提到 12%（与报价单同档，≈22mm），「余料做帘头」「双眼皮接高」等项目名一行放得下。
- 批号列由 19% 收到 16%，仍满足 17 位批号折两行的下限。

### 报价单小计为 0 时显示横线（2027-01-02，issue #11077）

- 报价单明细「小计」为 0.00 元时，改为和「单价」列一致的横线「—」展示。
- 本套金额仍按真实金额展示（0.00 不变）。

### 报价单/加工单宽*高列分隔符改为 *（2027-01-02，issue #11074）

- 报价单和加工单的「宽*高」列，每行尺寸分隔符由「×」改为「*」（如 `3.2*2.6米`）。
- 销售单与水洗唛不受影响。

### 加工单与报价单用料项目/用料数量对齐（2027-01-02，issue #11069）

- 抽出报价单明细行共享构造 `buildQuotationDetailRows`；报价单与加工单共用同一套用料项目与数量格式。
- 加工单现在与报价单一致：主布 → 加工费 → 额外用料（接高布带/绑带）→ 手工费用（安装费/打样费等）→ 余料带回置底。
- 加工单的「用料数量」格式与报价单一致（默认米）；不再单独使用加工单快照单位。

### 新增订单页档位说明文案调整（2027-01-02，issue #11072）

- 档位说明文案改为「可在「生产设置 → 算料口径」进行档位设置」。
- 同步 characterization golden 与用户文案守卫；用例 UI-252。


### 新增订单提交校验提示改为独立弹窗（2027-01-02，issue #11067）

- 点击「提交订单」校验未通过时，不再在明细页面吸底区域嵌入红色汇总，改为独立 Modal 弹窗展示。
- 弹窗逐条列出未填写项，点击条目定位到出错位置并关闭弹窗；也可点「继续填写」关闭。

### 打印字段旧配置迁移（2027-01-02，issue #11064）

- 已保存打印字段配置仍含旧 `col.quantity` 时，加工单/面料单自动展开为 `col.material` + `col.meters`，不再隐藏「用料项目 / 用料数量」。
- 已保存配置仍含旧 `col.fee` 时，报价单自动展开为 `col.material` + `col.meters` + `col.unitPrice` + `col.subtotal`。

### 加工单用料列拆为用料项目和用料数量（2027-01-02，issue #11061）

- 加工单「用料」列拆为「用料项目」「用料数量」两列；用料项目逐行列出主布与实际额外用料（接高布带 / 绑带等），主布数量按 `fabric_meters` 扣减额外用料。
- 面料单（outbound）的加工单同步拆列：用料项目为「面料」。
- 打印字段配置同步替换为「用料项目」「用料数量」列字段；加工单列数由 7 列变 8 列，面料单由 5 列变 6 列。

### 整卷面料单扫码逐卷指定批次出库、界面展示批次；整卷+散剪混合单两线并行（2027-01-02，issue #11062）

- 整卷面料单仍不裁剪、不计件，但生成无工序的「面料单」并印整单二维码；工人扫码后按卷逐卷选择布料批次并登记出库。
- 登记出库只扣批次账（`full_roll_outbound`）并生成带批次号的原料出库单；订单仍待发货，未登记批次前发货页/后端发货守卫会拦住。
- 同一批次多卷按累积余量校验；重复登记拒绝、不重复扣批次/不重复建单；批次库存与出库批次可在工人端/出库单详情查看。
- 混合单（整卷 + 散剪）在同一张面料单同时处理散剪裁剪与整卷批次出库，面料单状态不提前出库完成。

### 报价单头部制单人与备注换位、余料带回置底、套备注改黑色（2027-01-02，issue #11058）

- 头部第三行改为 订单号 / 制单人 / 备注（制单人与备注调换位置）。
- 用料项目里的「余料带回」行移到最后一行展示，其余行相对顺序不变。
- 每套下面的「备注」整行文字颜色改为黑色。

### 报价单主布用料改取 fabric_meters（2027-01-02，issue #11056）

- 报价单主布用料数量优先取 `processingInfo.fabric_meters`（缺失才回落订单数量），再扣减额外用料；避免与加工费米数不一致。
- 例：订单 261226-0001 第 2 套 quantity=7.3 / fabric_meters=7.1 / processingMeters=6.7 / 绑带 0.4 ⇒ 主布 6.7米（原 6.9米）。

### 报价单费用列拆为单价和小计两列（2027-01-02，issue #11053）

- 报价单「费用」列拆为「单价」「小计」两列；列序 = 帘种 / 宽*高 / 工艺加工 / 门幅货号 / 用料项目 / 用料数量 / 单价 / 小计。
- 每个用料项目按自身单价与小计分别展示；加工费、余料、特殊选项、手工费用同样适用。
- 打印字段配置同步替换为「单价」「小计」列字段；移除旧 `col.unitPrice→col.fee` 别名。

### 报价单去掉小计列（2027-01-01，issue #11048）

- 报价单明细去掉「小计」列；列序变为 帘种 / 宽*高 / 工艺加工 / 门幅货号 / 用料项目 / 用料数量 / 费用。
- 打印字段配置同步移除「小计」列字段。

### 报价单加工组合改名加工费并排在主布之后（2027-01-01，issue #11046）

- 「用料项目」里的加工项组合不再罗列具体加工项，统一显示为「加工费」。
- 行序固定为：主布 → 加工费 → 其余项目（额外用料 / 特殊选项 / 手工费用）。
- 修正未定价按套特殊选项（如余料带回-布）显示 0套 的问题：服务端 quantity=0 时用 sets 兜底，显示实际套数，费用仍为 0.00元。

### 报价单所有用料/费用项目逐行展示（2027-01-01，issue #11044）

- 费用列不再印「加工费 / 特殊加工 / 其他费用」汇总行。
- 加工组合按一个用料项目逐行展示：项目 = 组合名，数量 = 加工米数，费用 = 数量 × 单价。
- 余料、布绑带等特殊选项逐项展示；手工费用行逐项展示；用料有量但无费用的行费用显示 0。
- 用料项目 / 用料数量 / 费用三列统一承载所有项目。

### 报价单用料拆成用料项目和用料数量两列，费用按用料项目显示数量×单价（2027-01-01，issue #11042）

- 报价单明细列新增「用料项目」「用料数量」：原「用料」一列拆为两列，列序 = 帘种 / 宽*高 / 工艺加工 / 门幅货号 / 用料项目 / 用料数量 / 费用 / 小计。
- 费用列按每个实际用料项目显示「数量 × 单价 = 金额」：主布、接高布带、绑带等各自一行；加工费 / 特殊加工 / 其他费用仍保留。
- 打印字段配置同步新增「用料项目」列，原「用料」字段改名为「用料数量」。

### 报价单用料和费用两列按用料项目和费用明细拆行展示（2027-01-01，issue #11039）

- 报价单每套的「用料」「费用」两列拆成多行：用料按实际用料项（主布 / 接高布带 / 绑带等）逐行列出，费用明细按顺序逐行对应；其余列按套 `rowSpan` 合并。
- 用料项从现有快照读取（主布 = 总用料 − 额外用料；额外用料复用接高布带 / 自动规则快照）。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`（拆行、rowSpan、主布/接高布带/绑带逐项对应）；`doc-tables.ts` 表格完整性判据支持 rowSpan。

### 加工单用料单位改加在列值上（2027-01-01，issue #11037）

- 加工单「用料」表头恢复固定「用料」，不再带单位后缀。
- 用料列数值带单位：有明确单位随行，未采集默认「米」（如 `12.5米`、`2套`）。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`（表头固定「用料」；值 `12.5米` / `2套`）。

### 订单详情「费用明细」补齐特殊选项与拼色加价逐行（2027-01-01，issue #11035）

- 订单详情页费用明细的加工费下面逐行列出特殊选项（如 `布绑带 ¥10.00/套 × 1 套 = ¥10.00`）与拼色加价，与新建订单页同一口径；加工费合计 = 逐行之和（此前特殊选项只进合计、逐行看不到，商家对不上账）。
- 未定价特殊选项仍写「未定价（按 0 计）」、不写 ¥0.00；金额口径与落库不变。
- 判据：`frontend/admin-web/tests/unit/components/OrderFeeBreakdown.test.tsx`、`frontend/admin-web/tests/unit/lib/order-fee-display.test.ts`。

### 加工单用料列加上单位米（2027-01-01，issue #11033）

- 加工单「用料」列在快照未采集单位时默认显示「用料(米)」；有明确单位时仍随行显示。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`（缺省单位 ⇒ 用料(米)；明确单位 ⇒ 用料(套)）。

### 生产设置首页必配分组标题改为「必配设置」（2027-01-01，issue #11014）

- 生产设置（`/settings`）首页必配三组（报价规则 / 生产规则 / 省料规则）上方分组标题由「先把生意跑通」改为四字「必配设置」，与下方选配分组「企业经营」形成必配 / 选配对照。
- 判据：`frontend/admin-web/tests/unit/pages/settings.test.tsx`（标题「必配设置」在、旧文案缺席）。

### 水洗唛打印预览的抬头下拉并入客户定制 title 并默认选中（2027-01-01，issue #11017）

- 水洗唛（labels）目标的下拉选项 = 客户定制 title（客户档案已配置时排第一并标「默认」）+ 公司单据抬头列表；未配置客户定制 title 时仍是公司抬头列表、默认选中默认抬头。
- 选中客户定制 title ⇒ 系统打印 / 本机打印 / 打印站 / 蓝牙直连均按客户定制 title 出纸；选中某个公司抬头 ⇒ 水洗唛按该公司名出纸（覆盖客户定制 title）。其它单据（报价单 / 销售单 / 加工单）行为不变。
- 判据：`frontend/admin-web/tests/unit/lib/doc-header.test.ts`、`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`、`frontend/admin-web/tests/unit/pages/print-station-page.test.tsx`。

### 报价单底部商家地址、联系电话和温馨提示字号调小一号（2026-12-31，issue #11010）

- 报价单底部「商家地址」「联系电话」与「温馨提示」字号由 12px 调整为 11px。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`（联系区与温馨提示均带 `text-[11px]`）。

### 加工单「工艺加工」格与报价单完全一致（2026-12-31，issue #11012）

- 加工单「工艺加工」格不再追加任何水洗唛补充行（加工方式 / 特殊选项 / 布料批次）：内容 = 制作工艺（` · ` 连接）→ 加工项（`、` 连接），与报价单默认打印字段逐字一致。
- 加工单已有独立「批号」列；打印字段「加工方式 / 特殊选项」移除（特殊选项仍按快照在套头展示）。报价单仍保留布料批次。
- 单测同步（用例 UI-250 判据 2/4）。


### 加工单去掉安装小区（2026-12-31，issue #11008）

- 加工单表头不再展示「安装小区」，行 4 仅保留备注；套内「安装位置」保持不变。
- 面料单仍保留「安装小区」；打印字段配置中加工单不再提供安装小区开关。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`、`frontend/admin-web/tests/unit/lib/print-fields.test.ts`。

### 报价单底部商家地址和联系电话改为两行展示（2026-12-31，issue #11006）

- 报价单底部「商家地址」「联系电话」由同一行改为两行展示（地址一行、联系电话一行）。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 加工单：物流字段与用料列对齐（2026-12-31，issue #11002）

- 加工单表头「货运」改为「物流」；信息展示框去掉「快递 / 物流」前缀，仅显示对应快递公司。
- 「用料」列表头与单元格改为左对齐。

### 加工单「工艺加工」列展示与报价单完全一致（2026-12-31，issue #11003）

- 加工单与报价单的「工艺加工」格改用同一份取值/排版实现：制作工艺各值以 ` · ` 连接（如「定高买宽 · 双开 · 单色 · 韩褶公式（24折）」）→ 加工项以 `、` 连接（如「定型、韩褶」），不再由加工单另拼「加工项 → 韩褶公式 N折 → 加工方式」。
- 「加工方式 / 特殊选项」补充行改为默认不上纸（与报价单水洗唛补充同口径），勾选后两单同源同文案。
- 单测同步；用例 UI-250。


### 加工单表头与每套排版对齐报价单（2026-12-31，issue #11000）

- 表头「单号」改「订单号」（取订单号 orderNo，与加工单号区分）；「订单日期」改「下单日期」；订单号与下单日期互换位置：行2 下单日期/交付日期/货运，行3 订单号/加工单号/制单人，行4 安装小区/备注。
- 表头行1/行2/行3 信息框列宽与对齐方式对齐报价单（行1 1/3 + max-content + 1fr；行2/3 三列等宽、标签固定宽）。
- 每套独立渲染字段名表头；套头展示安装位置/特殊加工（缺值显示 /），与报价单一致；每套列宽（6/9/24/19/7/23/12）与间距同报价单。
- 单测与 e2e 同步；用例 UI-248。


### 特殊选项额外算料用料米数支持按套 / 按开计料（2026-12-31，issue #10987）

- 生产设置 → 特殊选项「额外算料」弹窗新增「计料单位」（按套 / 按开）：按套时额外用料 = 每套米数（一套 = 一个订单行，不乘开数）；按开时沿用开数 × 每开米数。旧规则缺省仍按开。
- 订单创建联动：额外用料并入总用料米数（基础 + 额外），费用小计随米数 × 面料单价联动；特殊选项对客价仍按元/套 × 套数计。
- 判据：`frontend/admin-web/tests/unit/components/AddonRuleFields.test.tsx`、`frontend/admin-web/tests/unit/lib/tieback-auto-fee.test.ts`、`backend/ai-agent-service/tests/test_addon_calc_rules.py`、`backend/admin-api/src/test/java/com/migao/admin/service/OrderAddonRuleSchemaTest.java`。

### 岗位权限页：超级管理员岗位只读查看（2026-12-31，issue #10998）

- 「管理员」岗位在岗位权限页显示为「超级管理员」，默认拥有企业最高权限（后端返回全部权限）。
- 超级管理员岗位卡片的编辑/删除按钮改为「查看」按钮；点击打开只读岗位信息弹窗（名称/编码/描述禁用、权限仅展示、无保存）。
- 后端拒绝编辑/删除 admin 岗位（422 超级管理员岗位不允许编辑/删除）。
- 单测同步；用例 UI-247。


### 加工单优化：头部加加工单号、备注单独一行、扫码加工；每套改为 7 列（2026-12-31，issue #10994）

- 加工单头部新增「加工单号」字段（原「备注」位置），「备注」下移单独一行；头部高度 26mm。
- 加工码底部新增「扫码加工」文案。
- 每套列表字段与顺序改为：帘种、宽*高、工艺加工、门幅货号、用料、批号、备注；工艺加工合并加工项/褶法/水洗唛补充信息，门幅货号合并门幅+货号—颜色。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`、`frontend/admin-web/tests/unit/lib/print-fields.test.ts`。

### 企业资料页：整合公司基础信息，公司名称不可改、企业编码仅超管可改一次（2026-12-31，issue #10996）

- 企业资料页头部新增「公司基础信息」分组，整合 Logo、公司名称、企业编码（位于单据信息与收款码之前）。
- 公司名称改为只读（前端禁用 + 后端拒绝修改，422「公司名称不允许修改」）。
- 企业编码仅超级管理员可修改一次：后端以 tenants.code_edit_used 记录（V281）；首次修改成功后锁定，后续修改返回 422；非超级管理员修改返回 403；编码未变更不消耗机会；GET /api/admin/settings 返回 codeEditable / codeEditUsed。
- Logo 上传 / 移除保持不限。
- 单测与后端测试同步；用例 UI-246。


### 报价单表头订单号与下单日期交换位置（2026-12-31，issue #10992）

- 报价单表头第二行首列改为「下单日期」，第三行首列改为「订单号」；其余字段位置不变。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 新增订单页部位备注改名为「窗帘备注」并更新提示文案（2026-12-31，issue #10983）

- 下单页订单行的「备注」标签与 aria-label 改为「窗帘备注」；placeholder 从「如：公式--48个折（写清这个数字怎么来的）」改为「如：做满墙、左留15cm、加遮光布（写清做法和特殊要求）」。
- 落库载体（`processingInfo.remark`）与 200 字上限不变。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-item-remark.test.tsx`；用例 UI-228。

### 报价单表头「交付日期 / 备注」左侧竖线与「电话」对齐（2026-12-31，issue #10985）

- 表头第一行首列固定为 1/3 宽（客户），使「电话」左侧竖线与第二行「交付日期」、第三行「备注」左侧竖线对齐；地址列仍占剩余宽度，第二/三行六个信息框保持等宽。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 库存明细页「批次余量」展示批次损耗：平均损耗率 + 单批次损耗，损耗率超过 10% 标红提醒（2026-12-31，issue #10979）

- 库存明细 →「批次余量」视图顶部新增汇总：已结清批次数、平均损耗率（Σ损耗 ÷ Σ入库）、损耗米数 / 入库米数（服务端值原样展示，页面不重算）；商品筛选对损耗统计同样生效。
- 批次表新增「损耗(米)」「损耗率」两列：已结清批次显示该批次损耗与损耗率（负数溢余如实显示），未结清批次显示「未结清」。
- 损耗率超过 10% 的批次行标红并标「偏高」，汇总处提示偏高批次数；阈值常量在 `frontend/admin-web/src/lib/batch-loss.ts`。
- 损耗读面失败时单独提示并可重试，不影响批次余量表；判据：`frontend/admin-web/tests/unit/pages/stock-ledger.test.tsx`。

### 特殊加工与加工项完全独立：接高不再派生「拼接」加工项（2026-12-31，issue #10981）

- 新增订单页勾选/系统推导特殊加工「接高」时，不再自动向加工项注入「拼接」；接宽、拼N次同样不派生「拼接」。加工费组合只由加工项（手选加工项 + 既有自动特征）驱动；需要「拼接」计价时由商家在加工项里手动勾选。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-plan.test.tsx`、`frontend/admin-web/tests/unit/lib/order-create/calc.test.ts`、`frontend/admin-web/tests/unit/lib/craft-calc-request.test.ts`；用例 UI-245。

### 单色款式勾选「拼3次」不再报错（2026-12-31，issue #10980）

- 算料的拼色配布缺口门禁只在款式为「拼色」时生效：单色款式勾选「拼3次」按单色公式正常算料（工序与计件不变）；拼色款式下「拼3次」未登记配布长度仍直接报错（不插值、不按单色估算），报错文案改为「拼色款式下…配布长度未登记」。
- 算料口径页「拼3次」术语说明同步：仅拼色款式下算料报错，单色按单色公式。
- 判据：`backend/ai-agent-service/tests/test_production/test_craft_calc.py::TestMixedColorPerFold::test_single_color_style_splice_option_is_not_a_mixed_gap`、`frontend/admin-web/tests/unit/lib/craft-calc-glossary.test.ts`（判据 3）；用例 OR-032、UI-054。

### 生产设置：加工费组合列表头部去掉裸数量数字（2026-12-31，issue #10977）

- 「加工费组合」卡片头部不再展示组合条数的裸数字，只保留「新建组合」按钮；未定价组合区保持原样。
- 判据：`frontend/admin-web/tests/unit/components/FeeCombinationsPanel.test.tsx`、`frontend/admin-web/tests/unit/pages/processing-fees.test.tsx`、`frontend/admin-web/tests/unit/pages/processing-merged.test.tsx`；用例 UI-054、PG-040、PP-006。

### 报价单底部文案前加「温馨提示：」（2026-12-30，issue #10974）

- 报价单底部提示文案改为「温馨提示：收到货后先验货，若有质量问题务必在七天内联系客服，如已开剪不予退换！」；销售单底部文案保持不变。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 报价单表头第三行分割线不超出底线；第二三行字段名称框统一宽度（2026-12-30，issue #10971）

- 报价单表头第三行（含长备注换行）不再出现字段分割线超出表头底线：行高固定 1/3，行内裁剪溢出并收紧行高。
- 第二行（订单号/交付日期/物流）与第三行（下单日期/备注/制单人）六个字段名称框统一为「交付日期」名称框宽度（4 字 + 内边距）。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 特殊选项列表：下单可选/专属水洗唛改用开关按钮并保留状态文案（2026-12-30，issue #10970）

- 「下单可选」「专属水洗唛」两列由「状态文字 + 文字链接」改为与员工列表「状态」列同款的胶囊滑块开关（role=switch）；开关旁保留当前状态文案（可选/已隐藏、打印/不打印），列标题不是布尔定义，不只留裸开关。
- 判据：`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`；用例 UI-054、OR-087。

### 订单详情移除「订单操作」顶部状态标签（2026-12-30，issue #10963）

- 「订单操作」区域不再渲染顶部状态标签（如「待付款」），当前进度仍由下方进度步骤展示；操作按钮与布局不变。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`、`frontend/admin-web/tests/unit/order-usability-guard.test.ts`。

### 加工单和销售单抬头去掉地址和电话（2026-12-30，issue #10965）

- 加工单 / 销售单抬头仅保留「公司名称 + 单据名」，不再印单据抬头里的地址 / 电话（与报价单一致）。
- 判据：`frontend/admin-web/tests/unit/paper-doc-title-guard.test.ts`。

### 新增订单页：门幅/规格选择框加长、加工费组合单价文案（2026-12-30，issue #10949）

### 报价单表头第二、三行六个信息框等宽（2026-12-30，issue #10961）

- 报价单表头第二行（订单号/交付日期/物流）与第三行（下单日期/备注/制单人）六个信息框等宽，每行三个字段分别等宽；第一行（客户/电话/地址）列宽规则保持不变。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 报价单头部不显示地址和电话，仅显示公司名称（2026-12-30，issue #10946）

- 报价单标题区不再印单据抬头里的地址 / 电话，仅保留「公司名称 + 报价单」标题行；销售单 / 加工单抬头与报价单底部商家联系方式保持不变。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`、`frontend/admin-web/tests/unit/components/PaperDocTitle.test.tsx`。

### 加工单按报价单模板改版排版（2026-12-30，issue #10957）

### 特殊选项列表行内控件对齐「加工项」：文字链替代胶囊开关 / 描边按钮（2026-12-30，issue #10960）

- 「加工项与分类」→「特殊选项」页签行内控件统一为 `RowActionLink` 文字链（14px、主题色 + hover 下划线）：下单可选 / 专属水洗唛改为「状态文字 + 切换动作」；改价、设为未定价、额外算料配置、删除同形态，不再使用胶囊开关或小号描边按钮。
- 额外算料摘要移到选项名下方（与「加工项」行内摘要同版式）；选项名去掉加粗、表格行高恢复与「加工项」一致。
- `RowActionLink` 透传 `aria-label` / `aria-pressed` / `data-write-exit`，行内开关保留可读名、按压态与写面出口标记。
- 判据：`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`、`RowActionLink.test.tsx`；用例 UI-054 / OR-087。

### 企业资料：单据抬头改名为单据信息（2026-12-30，issue #10954）

- 企业资料页的「单据抬头」面板标题改为「单据信息」，「新增抬头」按钮改为「新增信息」。
- 新增 / 编辑展开的信息表单中，字段「企业名称」改为「单据抬头」（aria-label 同步）。
- 打印表单抬头继续通过单据抬头上下文抓取「单据抬头 / 地址 / 电话」（companyName / address / phone），既有打印单测保持全绿。
- 同步企业资料页面副标题与能力地图描述；用例 UI-243。

### 特殊加工单价为 0 或未定价时不再自动带出费用行（2026-12-30，issue #10950）

- 新增订单页「特殊加工」选中项若目录对客单价为空（未定价）或为 0，视为未设价，不再自动带出费用明细行；选项仍保持选中，其他费用不受影响。
- 判据：`frontend/admin-web/tests/unit/components/OrderExtraOptions.fees.test.tsx`。

### 报价单打印与表头调整（2026-12-30，issue #10945）

### 新增订单页：额外用料不再自动生成其他费用行；加工费组合「费用小计」改为「单价」（2026-12-30，issue #10938）

- 勾选接高布带后，额外用料（如 0.45 米）已并入总用料，不再自动在「其他费用」里补一行「接高布带」；其他费用只由商家手动添加。
- 加工费组合的输入框由「费用小计」（本单单价 × 米数）改为「单价」（元/米），直接显示/编辑组合单价；加工费仍按「组合单价 × 主布用料」计算。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-plan.test.tsx`、`orders-new-fee-preview.test.tsx`、`orders-new-number-parity.test.tsx`；用例 UI-240。

### 特殊选项支持一键设为未定价（2026-12-30，issue #10937）

- 生产设置 → 特殊选项列表里，已定价（如 ¥0.00/套）或组内多价的行在对客单价旁新增「设为未定价」动作：一键把对客单价改回未定价（`customer_unit_price: null`）；未定价行不显示该动作。
- 判据：`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`。

### 新增订单页：用料模块去掉「费用小计」，用料米数输入框拉满剩余行宽（2026-12-30，issue #10940）

- 「用料」模块（含空表单默认展示模块）移除「费用小计」输入框；加工费组合里的费用小计不受影响。
- 用料行改为 flex 布局：门幅/规格列按内容宽度，用料米数容器 flex-1 + 输入框 w-full，拉满一行剩余空间。
- 单测与 characterization golden 更新全绿；e2e 同步移除费用小计断言并校验米数输入框宽度；用例 UI-239。


### 报价单工艺加工列不再展示档位与对花信息（2026-12-30，issue #10935）

- 报价单打印预览「工艺加工」列移除算料档位（标准工艺 / 经济工艺）与对花相关信息（对花 / 对花花距）。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 报价单制作工艺：对花为否不展示、为是展示对花花距数值（2026-12-30，issue #10928）

- 报价单「工艺加工」列的制作工艺不再印刷「是否对花：否」与花距；当是否对花=是时，印为「对花花距：0.5米」这类带具体数值的文案。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 用料公式「褶倍数公式（倍数法）」文案改为「褶倍数公式」（2026-12-30，issue #10932）

- 下单页用料公式下拉与订单/打印等展示面统一去掉括号后缀：`fullness` 展示为「褶倍数公式」；韩褶公式文案不变。
- 判据：`frontend/admin-web/tests/unit/components/OrderCraftFields.test.tsx`、`OrderDetailCraftSpec.test.tsx`、`QuotationDoc.test.tsx`、`frontend/admin-web/tests/unit/lib/craft-display.test.ts`、`orders-new-slice-characterization.golden.json`、`tests/e2e/specs/orders/order-create.spec.ts`。

### 报价单费用：「用料单价」改为「用料*单价」（2026-12-30，issue #10931）

- 报价单「费用」信息框内首行文案由「用料单价：」改为「用料*单价：」，数值口径不变。
- 单测 QuotationDoc 全绿；用例 UI-238。


### 报价单工艺加工列去掉标签并展示韩褶具体折数；新增订单倍数法档位显示具体倍数（2026-12-30，issue #10921）

- 报价单打印预览「工艺加工」列去掉「制作工艺：」「加工项：」前缀，直接展示具体内容；加工项里的「韩褶」不再附带括号折数/档位说明。
- 用料公式为韩褶公式时直接展示具体折数（如「韩褶公式（24折）」）；倍数法保持「褶倍数公式（倍数法）」，不追加具体倍数。
- 新增订单页选择「褶倍数公式（倍数法）」时，档位下拉选项带出配置的具体倍数（如「经济工艺-1.8倍」「标准工艺-2倍」），标签本身已含「倍」时不重复追加。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`、`frontend/admin-web/tests/unit/components/OrderCraftFields.test.tsx`。

### 报价单表头三行与收款码等高，字段列宽与物流文案调整（2026-12-30，issue #10919）

- 报价单表头三行整体高度 = 右侧收款码高度（20mm），每行各 1/3；第一行三字段等宽；第二行客户/电话按内容收窄、地址拉长；第三行物流/制单人按内容收窄、备注拉长。
- 表头「物流」栏只显示承运商名称，去掉「快递 · / 物流 ·」前缀。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`。

### 新增订单页制作工艺去掉「是否对花」和「花距」（2026-12-30，issue #10920）

- 制作工艺表单移除「是否对花」下拉与「花距」输入框（含对花行容器）；其余工艺字段（加工类型 / 打开方式 / 款式 / 用料公式 / 档位）与默认逻辑保持不变。
- 单测 golden 重录（02-craft-spec 观测点减少 2 个）；orders 相关 + OrderCraftFields 全绿；用例 UI-236。

### 报价单：门幅货号超长换行、用料/金额/小计加单位（2026-12-30，issue #10923 / #10925）

- 「门幅货号」单元格不再强制不换行：保留门幅一行、货号—颜色一行的结构，超长字符在格内自动换行，不溢出边框。
- 「用料」加单位「米」（用料列与费用框内「用料单价」的用料数）；加工费 / 特殊加工 / 其他费用金额、小计、本套金额、本单总金额 / 优惠金额 / 本单应收加单位「元」；缺值占位 `—` 不带单位。
- 单测 components+lib+纸面守卫 432 文件 4561 条全绿；用例 UI-237。


### 新增订单页：加工费组合未定价提示字号与其他提示统一（2026-12-30，issue #10917）

- 「所选组合未定价，请手动输入价格，当前组合定价后将自动保存至「生产设置 → 加工费组合」方便后续使用。」文案的字号改为 `text-xs`（12px），颜色保持 `text-amber-600`，与其他位置提示文案一致。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`、characterization golden。

### 新增订单页：订单级「备注」标题改为「订单备注」（2026-12-30，issue #10915）

- 新增订单页主区底部的订单级备注卡片标题由「备注」改为「订单备注」（字段可访问名保持不变）。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、characterization golden。

### 新增订单页文案：添加其他费用 / 其他费用名称 / 特殊加工名称（2026-12-30，issue #10912、#10913）

- 「添加自定义费用」按钮改为「添加其他费用」；展开后的表头与输入框 aria-label「自定义收费名称」改为「其他费用名称」，必填校验提示同步为「请输入其他费用名称」。
- 特殊加工费用明细表头「特殊选项名称」改为「特殊加工名称」。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`、`frontend/admin-web/tests/unit/components/OrderExtraOptions.fees.test.tsx`、`tests/e2e/specs/orders/order-create.spec.ts`（文案断言同步）。

### 报价单二改（2026-12-30，issue #10911）

- 表头固定三行：订单号/下单日期/交付日期；客户/电话/地址；物流/备注/制单人；标题独立居中在上，收款码下移与表头模块顶对齐。
- 明细 7 列顺序：帘种 / 宽*高 / 工艺加工 / 门幅货号 / 用料 / 费用 / 小计（「规格货号」→「门幅货号」、「工艺+加工」→「工艺加工」）。
- 工艺加工格内制作工艺只展示所选内容，不再显示字段名（如直接展示「定高买宽 · 双开」）。
- 费用行：「特殊工艺」→「特殊加工」；「自定义加工费」→「其他费用」，有则展示名称和金额，没有显示 0；「用料*单价」→「用料单价」。
- 当套有备注时在当套整行下加一行备注；无备注不显示。
- 底部温馨提示上方展示单据抬头的「商家地址」「联系电话」。
- 单测 components+lib+设计守卫 431 文件 4655+ 条全绿；用例 UI-235。


### 新增订单页：特殊加工的单位和数量允许修改（2026-12-30，issue #10908）

- 新增订单页「特殊加工」费用明细里，单位 / 数量由只读改为可编辑（失焦或回车提交）；修改只作用于本单（随 `processingInfo.specialOptionOverrides` 落库/试算，不写回生产设置目录），小计与加工费按新单位/数量联动重算。
- 后端取价支持本单特殊选项单位/数量覆盖（非法值回落自动口径）；仍按订单行计费，未定价 / 拼色加价等既有口径不变。
- 判据：`frontend/admin-web/tests/unit/components/OrderExtraOptions.fees.test.tsx`、`frontend/admin-web/tests/unit/lib/order-create/calc.test.ts`、`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingFeeCalculatorTest.java`。

### 新增订单页：推导入口与窗高输入框底部对齐，宽高推导出的加工项展示在入口上方（2026-12-30，issue #10905）

- 净尺寸行右侧改为纵向栈：「超高 / 超宽 / 倒幅」等按宽高推导出的加工项在上，「查看用料和加工项推导」入口在下，并与窗高输入框底部对齐（去掉原来的上抬内边距）。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-auto-features.test.tsx`。

### 新增订单页：加工费组合模块字号调大，加工项删除按钮放到名称右上角（2026-12-30，issue #10907）

- 「加工费组合」标题与「根据所选加工项计算：」整块字号由 12px / 11px 调到 14px 及 14px 级，更易辨认。
- 加工项删除按钮改为绝对定位在名称最右字的顶部右斜方，不再占用行内空间。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`、`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`。

### 报价单改版（2026-12-30，issue #10903）

- 表头：删除加工单号；顶部左侧紧凑模块（订单号/客户/电话/地址/物流/制单人/安装小区/订单备注，字号与行高收紧）；收款码下加「扫码支付」，仍在顶部右侧。
- 明细列合并为 6 列：帘种 / 规格货号（门幅一行、货号—颜色一行）/ 宽*高 / 工艺+加工 / 费用 / 小计。
- 「工艺+加工」抓取订单制作工艺与加工项；去掉「褶法」列，褶数以（*折）展示在「韩褶」后，用料公式选「褶倍数」时档位也以（****）展示在「韩褶」后。
- 安装位置与特殊加工固定展示在「第*套/共*套」右侧，空值显示「/」。
- 用料/单价合并为「费用」放在小计前，框内分行展示「用料*单价：」「加工费：」「特殊工艺：」「自定义加工费：」（自定义有才展示用户输入名称）；小计=行价格，本套金额=累计本套小计。
- 单套列表字段作为一行整体展示（每套一行、无附加子行），内容/子行水洗补充并入工艺+加工格；打印字号与内边距收紧，4 套/A4 仍可同页，10 套紧凑模式保持一页。
- 单测 components+lib+设计守卫 430 文件 4646 条全绿；用例 UI-234。


### 新增订单页：加工费组合「费用小计」与所选加工项同一行展示（2026-12-30，issue #10900）

- 「加工费组合」块里「费用小计」（标签/输入框/元/未定价提示）移到「根据所选加工项计算：」的所选加工项后面，同一 flex-wrap 行展示；组合价目/本单改价/缺选配信息等提示仍跟随其后。
- 单测 orders 相关全绿（golden 重录）；用例 UI-233。

### 新增订单页：特殊选项所选项目费用改为自定义费用同款样式并自动抓取信息（2026-12-30，issue #10898）

- 「特殊选项」所选项目费用明细改为与「添加自定义费用」一致的表头 + 网格列：特殊选项名称 / 单价(元) / 单位 / 数量 / 小计 / 删除。
- 按用户所选项目自动抓取信息填入对应输入框：名称、单价、单位、数量、小计优先取服务端取价明细 `special_options`（缺失时回落特殊选项目录价/单位与默认数量 1）；单价仍可就地修改并失焦保存到「生产设置 → 特殊选项」；行尾删除按钮取消该选项勾选。
- 单测 orders 相关与设计守卫全绿；用例 UI-232。


### 新增订单页：推导入口移到净尺寸窗高后；加工费组合加工项删除按钮移到名称最右侧顶部（2026-12-30，issue #10894）

- 「查看用料和加工项推导」入口从加工项模块移到组级「净尺寸」窗高输入框后面；推导弹窗开合由页面按行控制（LineItemBlock 保留受控 props）。
- 加工费组合「根据所选加工项计算：」里的每个加工项删除按钮（×）改为绝对定位在名称最右侧顶部（absolute top-0 right-0）。
- 单测 66 文件 892 条全绿（golden 重录）；用例 UI-231。


### 销售单明细「单位」「单价」合并为「单价(元/米)」（2026-12-30，issue #10892）

- 销售单打印预览明细表不再单独显示「单位」列，原「单价」列改为「单价(元/米)」，值仍取订单行单价（元/米）；商品行 / 列数 / 金额列位置同步调整。
- 打印字段设置：销售单去掉「单位」勾选项，销售单「单价」标签改为「单价(元/米)」。
- 判据：`frontend/admin-web/tests/unit/components/SalesDoc.test.tsx`、`tests/unit_ci_workflows/test_print_media_matrix_guard.py`。

### 订单详情页物流类型与物流公司合为「物流/快递」（2026-12-30，issue #10891）

- 订单详情页「收货信息」不再分「物流类型」「物流公司」两行，合并为一行「物流/快递」，取值为订单承运商（`logisticsCompany`），与新增订单页「常用物流/快递」同一份数据；缺值显示 `-`。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`。

### 新增订单页自定义费用新增行不自动抓取单价/单位/数量，收费名称提示更新（2026-12-30，issue #10886）

- 「自定义收费名称」输入框 placeholder 改为「输入要收费的项目名称，如打孔/安装费等」。
- 点击「添加自定义费用」新增的行：单价 / 单位 / 数量默认全部留空，不再预填布料单价、米数或「米」，由用户自己填；系统自动生成的行（绑带 / 接高布带等）行为不变。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`。

### 新增订单页用料模块下拉拉长、推导入口后移、系统推导加工项可删除（2026-12-30，issue #10884）

- 「门幅/规格」下拉框铺满所在列（`w-full`），与「用料米数」之间只留网格间距，不再留出大片空档（空表单占位下拉同步）。
- 「查看用料和加工项推导」入口从用料读数行下方移到「加工项 → 加工费组合 → 根据所选加工项计算」之后。
- 加工费组合里系统推导出的加工项（如超高/超宽/倒幅/拼接）也显示 × 按钮，点击即不采纳该推算并重算加工费；手选加工项删除行为不变。
- 判据：`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-usability.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`。

### 特殊选项页签整体对齐页面规范：卡片 + 标准列表表头 + 共享按钮（2026-12-30，issue #10876）

- 「加工项与分类」→「特殊选项」页签改为与「加工项」页签同一版式：白底卡片 + 头部条数 / 操作行 + 标准列表表头（浅底、14px 半粗、统一单元格内边距）；去掉与列头重复的说明行；加载 / 空态 / 读取失败改为表格行内态。
- 操作按钮走共享 `Button`：刷新（secondary + 图标，左）、新增特殊选项（primary + 图标，右）；弹窗的取消 / 保存 / 删除与行内「配置」按钮同步走共享原语（danger 不实心）；弹窗字段改走共享 `Field`。
- 页签条样式与「加工项」页签对齐（`px-4 py-2`、`role="tab"`）。
- 类级守卫：裸 `<button>` 手写描边 chrome（`border-neutral-300`）⇒ 红（存量 39 处 / 21 个文件冻结台账，只许缩短）；判据 `frontend/admin-web/tests/unit/design-system-buttons.test.tsx`、`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`。

### 特殊选项「套」改为按当前订单行计费（不再按樘窗去重）（2026-12-30，issue #10875）

- 计价单位「套」= 当前订单行：每条订单行选中该选项各收 1 套，不再按 `craftLineId` 樘窗合并去重（旧口径同樘窗第二行计 0 已作废）。
- 「开」按本行开数、「米」按本行加工费米数，同样按订单行各自计费；拼色加价（拼1次/拼2次）的樘窗去重口径不变。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingFeeCalculatorTest.java`（`sameOptionInSameWindowIsChargedPerOrderLine`、`perLineUnitsChargeEachOrderLine`）。

### 特殊选项对客价支持计价单位（套 / 开 / 米），订单按单位联动规格计费（2026-12-30，issue #10871）

- 企业基础设置 → 特殊选项的「对客单价」可切换计价单位（套 / 开 / 米，默认套）；新增选项同口径，存量数据全部按套（行为不变）。订单页所选特殊加工费用、费用明细与配置面板都按单位展示（如 `¥4.00/米`、`¥6.00/开`）。
- 订单计费按单位联动规格：套 / 开 / 米三种单位（「套 = 当前订单行」由 #10875 修正）；开 = 该行打开方式开数（缺省 1）；米 = 该行加工费米数（`processingMeters` 优先、兼容 `fabric_meters`；缺米数按 0 计并给提示，不猜）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingFeeCalculatorTest.java`、`backend/admin-api/src/test/java/com/migao/admin/service/ProductionOptionCatalogServiceTest.java`、`backend/admin-api/src/test/java/com/migao/admin/service/ProductionRouteConditionServiceTest.java`、`frontend/admin-web/tests/unit/lib/order-fee-display.test.ts`、`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`、`frontend/admin-web/tests/unit/components/OrderExtraOptions.fees.test.tsx`。

### 弹窗按侧边栏右侧的主内容区居中（2026-12-30，issue #10873）

- Modal 对话框不再按整屏视口居中：侧边栏展开（15rem）时在右侧主内容区居中，侧边栏收起（4rem）时随主区左边界左移；窄屏（<1280，侧边栏为抽屉不占位）仍按视口居中。遮罩继续铺满整个视口。
- 判据：`frontend/admin-web/tests/unit/fixed-overlay-margin-guard.test.ts`（data-sidebar-state / migao-modal-center / CSS 规则与宽度同源）。

### 新增订单页用料模块字段改名为「门幅/规格」「用料米数」（2026-12-29，issue #10864）

- 新增订单页「用料」模块：原「用料」字段文案改为「门幅/规格」，原「米数」字段文案改为「用料米数」；空表单默认用料模块与输入框 aria-label 同步。
- 判据：`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-usability.test.tsx`；用例 UI-228。

### 新增订单页推导弹窗去掉推导出的工序项与拼接人工档（2026-12-29，issue #10866）

- 「查看用料和加工项推导」弹窗不再展示「推导出的工序项 / 系统未推导出接高拼接 / 拼接人工选档（由推导决定、不拼接、拼1~3次）」整块内容；推导项仍通过特殊加工选择器联动。
- 「查看用料和加工项推导」入口从用料标题行移到用料读数（用料 / 用料米数 / 费用小计）行下方。
- 判据：`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-plan.test.tsx`；用例 UI-229。

### 新增订单页加工费组合加工项可点 × 删除（2026-12-29，issue #10867）

- 加工费组合块「根据所选加工项计算」按加工项展示，每项旁加 × 按钮；点击即手动删除该加工项，并联动取消对应勾选、重新计算加工费。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`；用例 UI-230。


### 新增订单页用料列宽调整与特殊加工费用横向展示（2026-12-29，issue #10862）

- 「用料」模块缩小用料与米数间距、拉长米数复合输入框、缩短费用小计输入框，选择绑带等额外用料时米数内容不换行；空表单用料模块同步同一列宽。
- 所选特殊加工费用行改为横向排列（空间不足时自动换行）；「制作工艺」标题到分割线、分割线到字段的间距与「用料」模块对齐。
- 判据：`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`、`frontend/admin-web/tests/unit/components/OrderExtraOptions.fees.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-usability.test.tsx`；用例 UI-227。


### 新增订单页：用料模块默认展示、加工费组合小计默认空并去元/去定价链接、自定义费用与特殊加工解耦（2026-12-29，issue #10860）

- 进入新增订单页默认展示「用料」模块（用料 / 米数 / 费用小计）：空商品组在「选择商品」下直接给出用料模块；选商品后未选颜色/规格时「用料」以下拉占位展示（不再整列消失）。
- 加工费组合的费用小计输入框默认为空且不再带「元」placeholder；去掉「去「生产设置 → 加工费组合」定价」链接。
- 「添加自定义费用」与「特殊加工」点选解耦：特殊加工点选项目不再自动补进自定义费用/手工加工费行（移除页面绑带自动加工费行同步；额外用料规则保留）。
- 单测 68 文件 899 条全绿（golden 重录）；用例 UI-226。


### 生产设置：加工项/特殊选项合并入口与规则弹窗修复（2026-12-29，issue #10848）

- 设置首页移除独立「特殊选项」入口，统一并到「加工项与分类」域（旧 `?domain=special-options` 深链仍落特殊选项页签）。
- 弹窗只保留「参与额外算料」勾选 + 对应参数：加工项（如接高布带）填每片布带高度（片数按门幅自动算）；特殊选项（如绑带）填窗高门槛 + 每开用料。
- 去掉弹窗里的收费方式配置：加工项固定进「加工费组合」；特殊选项用表里的「对客价」（元/套）。
- 判据：`frontend/admin-web/tests/unit/components/AddonRuleFields.test.tsx`、`tests/unit/components/OptionCatalogPanel.test.tsx`、`tests/unit/pages/settings.test.tsx`、`tests/unit/lib/config-center-domains.test.ts`。

### 新增订单页：单选提示贴近加工项标题、未定价提示改文案、用料与规格拆为用料+制作工艺、特殊加工费用明细可编辑回写设置（2026-12-29，issue #10849）

- 「带「单选」的工艺项只能选一个 —— 换选会自动取消前一个」直接放在「加工项」模块标题后面（header badge），不再放在列表下方。
- 加工费组合未定价：去掉「未定价」字样，改为完整说明「所选组合未定价，请手动输入价格，当前组合定价后将自动保存至「生产设置 → 加工费组合」方便后续使用。」，放在费用小计输入框后面。
- 「用料与规格」拆为两个模块：①「用料」= 用料（原门幅/规格下拉）/ 米数 / 费用小计（= 米数 × 单价，输入框可编辑，按米数反推单价）；②「制作工艺」= 加工类型 / 打开方式 / 款式 / 用料公式 / 褶数·档位 / 是否对花·花距 / 配布边等工艺字段；原「加工项」成为第 3 个模块。
- 特殊加工模块（原特殊选项已改名）：所选项目下方列出费用明细（所选项目 / 费用输入框）；未配置费用显示 0，可手动修改，失焦/回车保存到生产设置（PUT /production/special-options/{key} → 特殊选项）并触发页面重算取价。
- 单测 orders 相关 65 文件 865 条全绿（含新增 OrderExtraOptions.fees.test.tsx；golden 重录）；e2e 更新；用例 UI-224。

### 订单管理列表页操作列统一去掉动作间分割线（2026-12-29，issue #10854）

- 订单列表「操作」列各行统一不再渲染动作间装饰分隔线（主行动后、关闭订单前都不再有），危险动作仍保留红色 danger 样式与 ≥40px 点击区。
- 判据：`frontend/admin-web/tests/unit/pages/orders-list-row-actions-danger.test.tsx`、`frontend/admin-web/tests/unit/orders-list-defect-guards.test.ts`；用例 UI-225。


### 商品列表页全选复选框移入表头单元格，与行选择框对齐且不固定（2026-12-29，issue #10852）

- 商品列表表头的全选复选框不再用 `absolute top-0 left-0` 覆盖层悬浮，改为渲染在共享 `Table` 第一列表头单元格内（`TableColumn.headerRender`），与行选择框同一 `px-4` 起点和同一 `w-4 h-4` 尺寸。
- 横向滚动时全选复选框随表头一起滚动，不再固定在左上角。
- 判据：`frontend/admin-web/tests/unit/components/ProductTable.test.tsx`；用例 UI-223。


### 新增订单页：用料与规格里「是否对花」换行、与「花距」同一行（2026-12-29，issue #10845）

- `OrderCraftFields`：「是否对花」从工艺参数第一行（加工类型 / 打开方式 / 款式 / 用料公式 / 褶数·档位）换到下一行开头（`craft-has-pattern-row` + `basis-full`）；对花 = 是时「花距」与它同一行。
- 单测：orders 相关 63 文件 860 条全绿（golden 重录）；新增用例 UI-222。


### 加工项 / 特殊选项通用规则与统一配置（2026-12-29，issue #10839）

- 特殊选项与加工项新增通用 `calc_rule`（算料规则）与 `fee_rule`（收费规则）：算料由 Python 引擎统一求值并返回 `calc_extras`，绑带算料从前端搬进引擎；接高布带（join_band）与按开数加料（extra_material）都改为目录规则驱动，不再按名字写死。
- 订单/水洗唛/单据/费用明细读取通用额外用料快照（保留旧 `joinBand` / `tieback` 兼容）；自动加工费行按 `fee_rule` 为多个选项各自生成。
- 设置页合并「加工项 / 特殊选项」为统一页签入口，新增通用规则编辑器（下拉 + 表单 + 实时预览）并收紧页头布局。
- 判据：`backend/ai-agent-service/tests/test_production/test_calc_rules_generic.py`、`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`、`tests/unit/lib/extra-material.test.ts`、`tests/unit/components/LineItemBlock.test.tsx`；Java 服务测试见 `ProductionOptionCatalogServiceTest` / `ProcessingItemServiceTest`。

### 新增订单页交互细化：安装小区同行、褶数/档位紧跟用料公式、单选提示后置、加工费组合可编辑小计、特殊加工改名（2026-12-29，issue #10843）

- 安装小区 label 与输入框同一行展示（输入框在标签后，宽度/10 字上限不变）。
- 用料公式后的 褶数 / 档位 移到「用料公式」下拉之后（都在「是否对花」之前）。
- 「带「单选」的工艺项只能选一个 —— 换选会自动取消前一个」提示移到加工项列表之后。
- 加工费组合：标题下写明「根据所选加工项计算：组合名」；费用不再用数字 + 铅笔展示，改为常驻可编辑的「费用小计」输入框（值 = 本单单价 × 米数，编辑小计按米数换算为 processingFeeOverride 单价；无保存/取消按钮）；去掉「来源」文字。
- 「特殊选项」改名「特殊加工」；手工费用行表头 / aria-label / 校验提示「加工费名称」改名「自定义收费名称」。
- 单测 orders 相关 63 文件 859 条全绿（golden 重录并更新观测点）；e2e order-create 同批更新；用例 UI-221。


### 新增订单页：收货信息行布局、步骤常驻展开、去加工项搜索、恢复加工费组合、自定义费用移到特殊选项下（2026-12-29，issue #10840）

- 收货信息 12 列网格重排：第一行 姓名 2 / 手机 2 / 收货地址 8（地址拉长占满该行剩余空间）；第二行 安装小区 3（宽度不变）+ 常用物流 9（选择框 `w-full` 占满该行剩余空间）；安装小区移到常用物流之前。
- 「用料与规格」「加工项」去掉展开/收起功能，两步常驻全部展开（标题改为静态文本，不再渲染折叠摘要与 chevron；原 props 保留兼容）。
- 去掉加工项的搜索框及过滤逻辑；分类导航与单选护栏保留。
- 「加工费组合」明细恢复显示（组合名 / 单价 / 改本单单价 / 来源 / 去定价链接）；「特殊选项」恢复显示。
- 「添加自定义加工费」改名「添加自定义费用」，整块（手工行 + 按钮）移到「特殊选项」下方；安装位置仍在备注之前。
- 单测：orders 相关 63 文件 856 条全绿（含 golden 重录）；e2e `order-create.spec.ts` / `orders-new-responsive.spec.ts` 同批更新并补充收货信息行布局断言；用例 UI-220。


### 新增订单页：去掉步骤序号、精简加工项区、选择框自适应宽度、收货地址加宽、安装小区限 10 字（2026-12-29，issue #10832 / #10835）

- 「用料与规格」「加工项」步骤标题前的序号圆点（1 / 2）移除；折叠/展开与 `data-testid="wizard-step-<n>"` 保持不变。
- 「加工项」步骤用户可见区只保留加工项选项列表与「添加自定义加工费」：系统推荐组合条、加工费组合明细（组合名/单价/来源/改本单单价）、特殊选项不再显示（原 DOM 保留为隐藏，既有行为判据不降级）；部位备注仍在。
- 「安装位置」块移到「备注」块之前（仍为只上纸附注）。
- 新增订单页选择框宽度按最长选项自适应：工艺参数 5 组下拉改为 flex-wrap + `w-auto`；门幅/规格、收款方式下拉同样 `w-auto`（常用物流此前已自适应）。
- 收货信息行改为 xl 12 列（姓名 2 / 手机 2 / 收货地址 5 / 安装小区 3）：收货地址更宽；安装小区上限从 40 收紧到 10 字（`INSTALL_COMMUNITY_MAX_LENGTH = 10`），占位符同步缩短为「例：春江花园」。
- 判据：`tests/unit/pages/orders-*.test.tsx` 62 文件 853 条通过（含 golden 重录）；e2e `order-create.spec.ts` / `orders-new-responsive.spec.ts` 同批更新；用例 UI-218。

### 客户列表精简/新增/编辑、客户详情重新排版、移除价格本二级菜单（2026-12-29，issue #10837）

- 客户列表页：去掉头像、VIP 等级、标签三列与 VIP 等级筛选；新增备注列（展示后端 agentNotes）与操作列「编辑」；新增「新增客户」按钮与表单（客户名称 / 手机号 / 来源渠道 / 备注，调用 `POST /api/admin/customers`）。
- 客户详情页：去掉「授信与往来」「标签」「会话历史」三个模块；客户信息与收货信息合并为同一张卡片；「收款偏好」与「付款身份」合并为「付款偏好」一个模块；页面改为左侧（客户信息+收货信息 / 订单历史）+ 右侧（付款偏好 / 水洗唛抬头 / 备注）排版。
- 侧边栏「订单/商品」组去掉二级菜单「价格本」（页面 `/price-books` 与路由守卫保留）；前端菜单、`MenuController`、`AuthService`、ai-agent `menu_navigator`、rbac manifest/readings 同步。
- 判据：`frontend/admin-web/tests/unit/pages/customers.test.tsx`、`customer-detail.test.tsx`、`customer-detail-tags-empty.test.tsx`、`components/Sidebar.test.tsx`、`lib/menu-nav.test.ts`、`backend/admin-api/src/test/java/com/migao/admin/controller/CustomerControllerTest.java`、`MenuControllerTest.java`、`AuthServiceTest.java`、`tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`、`test_menu_navigator.py`、`test_rbac_derived_pages.py`；用例 UI-220。


### 菜单 IA：一级「企业基础设置」改名「生产设置」；收款码并入「企业资料」；「企业资料」挂入「组织管理」二级菜单（2026-12-29，issue #10828）

- 侧边栏一级独立项「企业基础设置」改名「生产设置」（路径 `/settings`、权限码 `production:view` 不变；旧名保留为 ⌘K 关键词）。
- 「企业资料」（公司名称 / 企业编码 / Logo / 单据抬头）从生产设置配置目录摘出，改为「组织管理」组下二级菜单「企业资料」（路径 `/settings/enterprise`，权限码 = 守卫码 = 读端点码 `system:manage`）；收款码从「经营设置」域并入该页（同页展示与上传）。
- 「经营设置」域（原「收款与经营」）保留批量派单与每日经营简报；旧深链 `?domain=enterprise` / `?tab=basic` 重定向到 `/settings/enterprise`。
- 三源+镜像同批：前端 `menu.ts`、`MenuController`、`AuthService`、ai-agent `menu_navigator.py` / `page_registry.py` / 技能提示词、rbac manifest/readings、面包屑、路由守卫、页面上下文登记、相关守卫台账与测试均同步。
- 判据：`frontend/admin-web/tests/unit/pages/settings.test.tsx`、`lib/config-center-domains.test.ts`、`components/Sidebar.test.tsx`、`lib/menu-nav.test.ts`、`tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`、`test_menu_navigator.py`、`test_agent_permission_parity.py`、`test_rbac_derived_pages.py`、`backend/admin-api/src/test/java/com/migao/admin/controller/MenuControllerTest.java`、`AuthServiceTest.java`；用例 UI-217。

### 加工单生产明细页“计件汇总”改为单卡双列紧凑布局（2026-12-29，issue #10833）

- 「计件汇总」标题与「计件合计 ¥X.XX」合并到同一行，公式说明（Σ 合格数量 × 工序单价 × 系数，不含返工/报废）收进合计旁的 ⓘ 悬浮提示，不再常驻占一行。
- 「按工序 | 按工人」在 md 及以上并排两列（窄屏自动上下堆叠），去掉两张表各自的外框/灰底表头；行高收紧为 32px（`py-1.5`），金额右对齐 + `tabular-nums`。
- 单列超过 8 条默认只显示前 8 条，提供「展开全部 / 收起」切换（工序列与工人列各自独立）；未定价提示、空态、工序显示名与既有 `data-testid` 契约不变。
- 判据：`frontend/admin-web/tests/unit/components/PieceworkTable.test.tsx`（「PieceworkTable 紧凑布局（issue #10833）」用例组）；用例 PP-011。


### 新增订单页分区标题竖条 + 褶数可编辑（2026-12-29，issue #10829）

- 新增订单页「收货信息 / 商品信息 / 加急 / 交付日期 / 备注」等分区标题去掉主色圆角图标块，改为新增商品页同款竖条「丨」。
- 工艺参数「自动算出的褶数」改为「褶数」数字输入框（默认展示）：算料结果自动填入，支持手动修改；手改值随建单落 `processingInfo.pleat_count`，算料更新不再覆盖手改值。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`orders-new.test.tsx`、`orders-new-craft-calc.test.tsx`、`tests/unit/components/OrderCraftFields.test.tsx`、`primitives.test.tsx`；用例 UI-216。


### 新增订单页 / 客户详情物流字段合并（2026-12-29，issue #10825）

- 新增订单页收货信息：去掉标题前返回按钮；物流区常驻展开（去掉折叠 summary 与「常用物流（必填 · 选客户时自动带出）」文案）；去掉「常用物流公司」输入框，其内置承运商选项并入「常用物流/快递」选择框（未指定 + 德邦快递 / 顺丰速运 / 中通快递 / 圆通速递 / 韵达快递 / 申通快递 / 四季安物流），宽度按最长选项自适应；选中承运商按词表归属带出物流类型，历史自定义承运商仍回显；站内链接与浏览器后退在脏表单时弹「确认离开」。
- 客户详情「收货信息」卡同步：去掉「常用物流公司」输入框，承运商选项并入「常用物流/快递」选择框，宽度自适应。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new.test.tsx`、`orders-new-submit-gate.test.tsx`、`orders-new-usability.test.tsx`、`customer-detail.test.tsx`；用例 UI-214。

### 新增订单页去掉工艺参数展开收起（2026-12-29，issue #10826）

- 「用料与规格」内去掉「收起工艺参数」按钮与 `craft-plan-current` 摘要块，工艺参数（加工类型 / 打开方式 / 款式 / 用料公式 / 是否对花 / 自动算出的褶数）常驻展示；去掉「加工类型默认「定高买宽」、款式默认「单色」—— 都可改；工艺与定型请在「加工项」里勾选」说明文案。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`、`orders-new-plan.test.tsx`、`orders-new-number-parity.test.tsx`、`orders-new-number-converge-delta.test.tsx`、`orders-new-craft-calc.test.tsx`、`read-failure-empty-state-instances.test.tsx`；用例 UI-215。


### 报工撤销 / 占工移交 / 截停与返工统一进度模型（2026-12-29，issue #10813）

- 生意管家加工单生产明细新增「撤销报工」：勾选该工序的有效报工流水 + 填写原因；撤销后按 `carried_qty + Σ有效 normal 流水` 重算进度/状态/报工人，作废命中活跃计件结算单；被返工单引用的流水不可直接撤销。
- 裁剪报工撤销必须人工选择是否回冲批次库存（`reverse_stock` 显式必填）：回冲按该报工产生的批次分录反向冲销；不回冲保留消耗并记录选择，避免重报重复扣。
- 工人报工（=占工）后可把整道工序直接移交给同租户、在职、绑定同一逻辑工序的工人：原占工流水作废、为接手人生成同数量/同单价快照的占工流水，净进度不变，批次消耗关联随流水转移，计件归属随之转移。
- 报返工改记保留回退数量与来源，取消未完结返工单可还原流水/继承进度；返工完成仍不要求重新报工。
- 改单截停的继承进度显式落 `carried_qty` + 来源工序；整单作废/截停撤销均标注 `void_source`；存量截停进度回填。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProductionProgressServiceTest.java`、`ProductionControllerTest.java`、`WorkerHandoverEndpointsTest.java`、`frontend/admin-web/tests/unit/pages/processing-orders-production.test.tsx`、`frontend/bmini-app/tests/worker-report-page.test.tsx`；用例 PG-102 / UI-213 / BM-091。

### 新增商品页删除颜色备注功能（2026-12-29，issue #10815）

- 商品色号行去掉「备注(可选)」输入框；SKU 矩阵色号单元格不再拼接显示颜色备注；新建色号对象不再带 `remark` 字段（类型与后端字段保留兼容旧数据，不改接口）。


### 订单列表「含加工订单」开关改为与左侧状态 tab 同款样式（2026-12-29，issue #10809）

- 订单列表 tab 栏里的「含加工订单」由胶囊按钮（圆角边框 + × 图标）改为文字 + 底部下划线，选中态与「全部/待付款/待发货…」一致；移除入口仍保留在「当前筛选」chip 上，独立开关语义（`aria-pressed`、不在状态 tab 容器内）不变。
- 判据：`frontend/admin-web/tests/unit/pages/orders-status-combination.test.tsx`。


### 企业基础设置页移除说明文案，页面只留标题与操作（2026-12-29，issue #10805）

- 企业基础设置首页与全部配置域子页（算料口径 / 加工项与分类 / 加工费组合 / 特殊选项 / 工序单价 / 工艺路线 / 裁高配置 / 余料尺寸 / 物流取号 / 企业资料 / 收款与经营 / AI 客服 / 通知设置）移除说明性文案：页头副标题、域摘要与影响说明、面板说明、字段提示、术语说明区块、弹窗说明文字等；只保留标题、字段标签、列头、按钮与校验 / 错误 / 空态 / 加载态等反馈信息。
- 域子页页头只保留返回、域标题与状态徽标；首页「门店与经营」分组改名为「企业经营」。
- 判据：`frontend/admin-web/tests/unit/pages/settings.test.tsx`、`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`、`CalcCaliberPanel.test.tsx`、`ConfigReadinessBar.test.tsx`、`CuttingHeightConfigPanel.test.tsx`、`RemnantItemSizesPanel.test.tsx`、`RoutingsPanel.test.tsx`、`production-routings.test.tsx`。

### 精裁输出清单整体移除（2026-12-29，issue #10812）

- 商家端加工单生产明细页不再展示「精裁输出清单」；工人端整单报工页不再展示「裁片 x 米 × y 片」；后端 `set_overview` 与套件列表行不再下发 `cut_plan`（读面键集冻结为 set_no / set_index / positions）。该功能源于错误的业务理解，整体移除。
- 裁高页「用料米数」改为读取扫码部位明细键 `fabric_meters`（订单行 `processing_info.fabric_meters`），不再依赖 `cut_plan`。
- 判据：`frontend/admin-web/tests/unit/pages/processing-orders-production.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingSetReadServiceTest.java`、`ProductionScanServiceTest.java`、`ProcessingOrderSetControllerTest.java`、`WorkerCuttingHeightServiceTest.java`；用例 PP-011 / PG-058 / PG-096。

### 新增订单页：退出确认可选存草稿/直接退出；顶部标题行布局对齐新增商品；加急与外发开关同容器（2026-12-29，issue #10816 / #10817 / #10818）

- 顶部新增标题卡（标题「新增订单」/「修改订单」）：右侧依次为「撤销本次识别」（有可撤销时）、「拍照 / 上传图片」（含补充一句 + 生成）、「清除草稿并重置」（仅新增单）；识别结果卡落点随入口移入标题卡；「商品信息」卡标题行只保留标题与商品数量。
- 底部操作条去掉「取消」按钮（只剩「费用明细」与「提交订单」）；顶部去掉「已恢复上次未提交的草稿…知道了」提示条（恢复静默）。
- 离开确认弹窗改为「确认离开」：继续填写 / 直接退出（不保存、清掉草稿，下次进入为全新空表单）/ 存草稿（下次进入自动恢复）。草稿只在选择「存草稿」时写入，不再脏即自动写；恢复后保留草稿直到提交成功、清除草稿重置或选择直接退出。
- 「加急 / 交付日期」卡片改为一行 flex：交付日期后紧跟「加急（插队）」与「外发加工（交给加工厂）」，两开关同容器、间距与交付日期间距一致（gap-x-6）。

### 特殊选项自动加工费：「绑带额外用料 / 窗高门槛」只对绑带相关选项显示（2026-12-29，issue #10803）

- 企业基础设置 → 特殊选项 → 自动加工费弹窗：非绑带选项（如 加logo条）不再显示「每个绑带额外用料（米）」「窗高门槛（米）」及对应说明；保存时清空这两个字段，历史残留值不再参与额外用料计算。
- 绑带相关选项（绑带族 / 新式绑带 / 老式绑带）显示与行为不变。
- 判据：`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`、`frontend/admin-web/tests/unit/lib/tieback-auto-fee.test.ts`。

### 工人端裁剪报工：批次候选改为输入搜索后才展示（2026-12-29，issue #10798）

- 工人端报工页「实际裁剪批次」输入框下方的候选批次列表不再常驻：默认只保留分配批次提示与输入框（预填分配批次不变，可直接报工）；**点击输入框即先展示满足条件的前 8 条批次**，输入批次号后由服务端在**同一 SKU** 且**余量够本次裁剪用料需求**（余量 ≥ 应做）的批次里按批次号包含关键词（忽略大小写）模糊匹配，无匹配给「没有匹配的候选批次」提示，点选候选 / 失焦 / 清空 / 换屏即收起。
- 新增工人端搜索端点 `GET /api/worker/production/batch-candidates?operation_id=&keyword=`（无工人 session ⇒ 401；范围 = 同一 SKU 且余量 ≥ 应做数量的批次，与扫码候选同一份取数与 SKU 判据，不扩大为同商品其他 SKU / 全租户；空关键词回前 8 条，有关键词回前 20 条）。
- 整单批量报工页（`/s/b/<短码>`）每项「实际批次」输入框同口径处理，两页一套交互。

### 出库单新建弹窗居中修复 + 打开即加载（2026-12-29，issue #10856）

- 修复弹窗被父级 `space-y-*` 间距规则下推 16px 的问题（遮罩顶部盖不到 + 对话框相对视口偏下、看起来不居中）；类级兜底：`.fixed` 元素统一不受兄弟间距影响。
- SKU 选择器打开即发起搜索（不再等 300ms 防抖）、搜索中显示加载态而不闪「输入关键词搜索商品」空态；两栏列表区改定高，数据到达不再撑高弹窗导致整窗跳动。
- 判据：`frontend/admin-web/tests/unit/components/Modal.test.tsx`、`frontend/admin-web/tests/unit/components/SkuPicker.test.tsx`、`frontend/admin-web/tests/unit/fixed-overlay-margin-guard.test.ts`。

### 水洗唛抬头保存前校验空格 / 不可见字符（2026-12-29，issue #10801）

- 客户详情「水洗唛抬头」保存前校验：含空格（半角 / 全角）、制表符、换行、零宽字符等空白 / 不可见字符 ⇒ 提示错误并拦截提交（不再静默 trim 后保存）；后端写面同样以 400 拒绝。
- 判据：`frontend/admin-web/tests/unit/pages/customer-detail.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/service/CustomerServiceTest.java`。

### 水洗唛抬头支持按客户自定义（2026-12-29，issue #10797）

- 客户详情新增「水洗唛抬头」：填写后，该客户所有订单的水洗唛抬头直接印这个 title（替代企业名称 / 当前单据抬头）；留空则维持原有取值链（当前单据抬头 → 企业名称）。纸面与打印预览不出现任何「客户专属」提示或标注。
- 只影响水洗唛抬头行，报价单 / 销售单 / 加工单抬头不受影响；系统打印、蓝牙直连、打印站三条通道同源。
- 判据：`frontend/admin-web/tests/unit/lib/wash-label-content.test.ts`、`frontend/admin-web/tests/unit/components/TaskCardPrint.test.tsx`、`frontend/admin-web/tests/unit/pages/customer-detail.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/service/CustomerServiceTest.java`、`OrderQueryServiceTest.java`。
### 面料单文案与展示口径修正：整卷面料单不再误报「没标售卖形态」、作业说明去掉「打包」、布料清单不再提示「未选加工类型」（2026-12-29，issue #10796）

- 整卷面料单（`sellingMethod=full_roll`）订单详情「作业单」区改为说明「该订单无需作业单 —— 整卷面料单不进入生产，发货时直接生成原料出库单」，不再显示「不是卖布单 / 还没有标记售卖形态 / 请重新下单」的误导文案。
- 出库作业单说明改为「卖布单只做出库作业（裁剪）」（面料单现行只有裁剪一道工序，issue #10390 / #10408）；工艺路线页基础路线说明同步去掉「打包」。
- 面料单生产明细「精裁输出清单」不再提示「未选加工类型（定高买宽 / 定宽买高）」（布料单按米卖、没有加工类型）；用料 / 批次列照常展示。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingOrderBlock.test.tsx`、`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`、`frontend/admin-web/tests/unit/pages/production-routings.test.tsx`、`frontend/admin-web/tests/unit/fabric-copy-guard.test.ts`、`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingSetReadServiceTest.java`；用例 PG-091 / UI-115。

### 返工单列表展示优化：数据格不竖排折行、长原因截断、关联售后单显示单号（2026-12-28，issue #10788）

- 返工单列表数据格全部单行展示（不再被压成逐字竖排）；原因 / 单号等长文本列超宽截断、悬浮看完整内容。
- 「关联售后单」优先显示售后单业务单号（取不到再回落原值），不再把内部 id 直接摆上屏；状态药丸不再折行。
- 冻结「操作」列补左侧分隔线，与表头一致；来源 / 状态 / 原因前置到前 4 列，14 列宽表在常见视口横滚时首屏仍能看到状态与原因。
- 判据：`frontend/admin-web/tests/unit/pages/rework-orders.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/service/ReworkOrderServiceTest.java`、`tests/e2e/specs/quality/approvals-rework-onescreen.spec.ts`；用例 UI-210。

### 所有登录入口增加「记住密码」勾选：浏览器 / 客户端记住企业编码、账号、密码（2026-12-28，issue #10785）

- 覆盖旧口径「绝不记 PIN / 密码」：admin-web 员工登录、bmini 员工 / 工人登录、共用工人登录表单（`WorkerLoginForm`）、`/b/report/` 工人 H5 登录页均新增「记住密码」勾选框。
- 勾选 + 登录成功 ⇒ 本机（localStorage / Taro storage）记住企业编码、账号与密码（工人面为工号 + PIN）；下次进登录页自动预填并默认勾选；取消勾选 + 登录成功 ⇒ 清掉已记住的密码；登录失败不写不清；短信验证码永不落盘。
- 判据：`frontend/admin-web/tests/unit/pages/login.test.tsx`、`frontend/bmini-app/tests/login-remember-account.test.tsx`（键面 / 单点读写守卫改钉新口径）、`frontend/bmini-app/report-h5/tests/worker-h5-remember-password.test.mjs`。

### 系统业务时区可配置：页面时间统一按配置时区展示（2026-12-28，issue #10777）

- 新增部署级系统配置 `MIGAO_TIMEZONE`（缺省 `Asia/Shanghai`；`application.yml` 的 `migao.timezone` 与 `spring.jackson.time-zone` 同源）：在部署机 `.env.site` 写一行、部署后重启生效，为后续国际化时区切换提供单一来源。
- admin-api 的业务日 / 业务时钟 / 报表时间桶 / SQL 时区 / API 时间序列化全部跟随配置；新增公开只读端点 `GET /api/version/timezone`（仅返回 IANA 时区 ID）。
- admin-web 与 bmini-app 的时间展示（列表时间列、会话时间、订单 / 财务 / 报表 / 质检 / 库存 / 工人报工 / 计件 / 返工 / 消息气泡 / 订单卡 / 默认日期区间等）统一按系统配置时区换算，不再依赖浏览器或设备本地时区；缺省仍为 UTC+8，存量展示不变。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/time/SystemTimeZoneConfigTest.java`、`VersionControllerTest`、`frontend/admin-web/tests/unit/lib/timezone.test.ts`、`DateTimeCell.test.tsx`、`tests/unit/lib/quality-check.test.ts`、`operation-list.test.ts`、`frontend/bmini-app/tests/business-time.test.ts`、`datetime-single-source.test.ts`。

### 新增商品页：计价单位移到品牌前并默认选中米；修复色号输入时输入框上下跳动（2026-12-28，issue #10757）

- 商品属性第 1 行顺序改为 货号 → 计价单位 → 品牌。
- 新增商品页进入时计价单位默认选中「米」（可修改）；编辑页仍按商品原值回填；空表单必填数由 6 处降为 5 处。
- 商品色号网格与色号行改为顶部对齐：行内错误出现/消失时，色号与备注输入框不再上下移动（此前同网格行一高一低时短行会被垂直居中 ⇒ 打字时输入框下跳 12px）。


### 出库单弹窗底部按钮去重：新建出库单只留一排「取消 / 确认出库」，详情底部改「关闭」（2026-12-28，issue #10774）

- 新建出库单（布料）弹窗的「取消 / 确认出库」移入 Modal footer，不再与组件默认的「取消 / 确定」叠成两排。
- 出库单详情弹窗底部由默认「取消 / 确定」改为单个「关闭」。
- 类级守卫：全仓「Modal 未传 footer 却在正文自带按钮」即判红（含红证样本）；判据：`frontend/admin-web/tests/unit/pages/outbound-orders.test.tsx`、`frontend/admin-web/tests/unit/modal-footer-actions-guard.test.ts`（UI-208）。

### 新增商品页：规格尺寸默认只选 2.8米 / 3.2米，3.4米不再默认（2026-12-28，issue #10772）

- 新增商品页「规格尺寸」默认项由三项改为两项：2.8米、3.2米；3.4米仍保留在下拉可选项里，可手动新增/选择；编辑回填与图片识别预填覆盖默认的逻辑不变。
- 判据：`frontend/admin-web/tests/unit/components/ProductForm.test.tsx`、`frontend/admin-web/tests/unit/pages/products-new-recognize-entry.test.tsx`；用例 UI-200。

### 二级菜单「销售订单」改名为「订单管理」（2026-12-28，issue #10762）

- 侧边栏「订单/商品」组内订单菜单正名为「订单管理」；面包屑、订单列表页标题、操作日志模块文案、能力图谱名称、订单导入/详情/发货页返回按钮同步改名；路由、权限码与业务行为不变。

### 账单流水图片识别上传区对齐商品图片识别设计（2026-12-28，issue #10776）

- 「账单流水」页签的账单图片入口改为商品图片识别同款：隐藏原生文件输入框，改由带图片图标的「拍照 / 上传图片」按钮打开选图；选图后展示草稿预览条（缩略图 + 「已选 N 张」提示），重新选图替换已选图片。
- 「上传并识别」与商品图片识别的「生成」同级（secondary），未选图时不可点；只支持图片的提示、识别结果确认表及导入 / 匹配 / 最终确认口径不变。
- 判据：`frontend/admin-web/tests/unit/components/StatementReconciliationPanel.test.tsx`（上传区对齐 / 草稿预览 / 重新选图替换）。

### 新增订单页把「系统识别 + 推导出的工序项」收进弹窗（2026-12-28，issue #10764）

- 新增订单页每行商品的「用料与规格」标题旁新增暗文字入口「查看用料和加工项推导」；点击弹出「用料和加工项推导」弹窗，展示原先常驻页面的「系统识别（按窗宽窗高与门幅推算，不可手选；可采纳 / 不采纳）」与「推导出的工序项（拼接 / 接高 / 强制加…）」全部内容与「采纳 / 不采纳」等交互；关闭后页面不再常驻该区块。
- 弹窗内交互与落库口径不变（采纳 / 不采纳、拼接档位、手动加 / 移除、接高接宽隐藏块原位不动）。
- 判据：`frontend/admin-web/tests/unit/components/LineItemBlock.test.tsx`（入口 + 弹窗开 / 关 + 内容）、`orders-new-auto-features.test.tsx`、`orders-new-plan.test.tsx`、`orders-new-layout.test.tsx`、`orders-new.test.tsx`、`orders-new-slice-characterization.test.tsx`（golden 重录）。
### 新增订单页：一键清除草稿并重置；去掉成品帘提示、两步独立展开、工艺参数默认展开（2026-12-28，issue #10763）

- 新增订单页顶部新增「清除草稿并重置」：一键清掉本机草稿（sessionStorage）并把表单恢复初始空态，不必等提交成功；编辑单不显示该按钮。
- 商品信息区去掉「成品帘：做成帘，需要宽高 / 工艺规格与加工项」提示语（布料说明保留）。
- 商品行的「用料与规格」与「加工项」两步改为各自独立展开/收起（可同时展开、互不自动收起）；报错定位仍会自动打开缺报错的那一步。
- 「用料与规格」内的工艺参数（加工类型 / 打开方式 / 款式 / 用料公式）改为默认展开，仍可手动收起。


### 新增商品页：去掉商品描述下方的 OSS 上传提示文案（2026-12-28，issue #10767）

- 「图文介绍 → 商品描述」富文本编辑器下方不再显示灰色提示「支持插入图片与链接；插入的图片将上传到 OSS」；编辑器仍支持插入图片与链接，上传到 OSS 的行为不变。
- 判据：`frontend/admin-web/tests/unit/components/ProductForm.test.tsx`；用例 UI-208。
### 仅员工列表 / 工人档案操作按钮改为水平排列（2026-12-28，issue #10758）

- 员工管理「员工」页签的操作列（编辑 / 重置密码 / 删除）与「工人档案」面板的操作列（编辑 / 重置 PIN / 停用）容器改为水平排列（`flex items-center` + `gap-1` / `gap-2` + `whitespace-nowrap`）。
- 其它列表的操作列保持竖排不变；动作集合、权限条件、点击行为与后端接口不变。
- 判据：`frontend/admin-web/tests/unit/list-action-vertical-guard.test.ts` 拆分竖排清单与水平例外清单（员工/工人档案）；用例 UI-192 同步改判。

### 返回按钮不再独占一行：并入首个内容标题行 / 步骤条，统一走 BackButton（2026-12-28，issue #10756）

- 新增入库单 / 新增、修改订单：返回按钮并入首个分区卡片的标题行（单据信息 / 收货信息），顶部不再留一行只放返回箭头；返回仍走原落点与未保存离开确认。
- 数据导入向导（客户 / 入库单 / 历史订单）返回按钮并入步骤条行；客户详情并入首张卡片的标题行；企业基础设置域子页（?domain=）的返回按钮并入域面板标题行；打印站、AI 记忆、微信客服接入并入各自首个头部行 / 卡片行；售后详情、商品详情、加工单生产明细同样改用共享返回按钮。
- 新增共享 `BackButton`（32px 图标按钮，`aria-label` 说明返回目标）；全仓返回箭头统一收口。守卫：除 BackButton 外不得出现裸 `<ArrowLeft>`，受影响页面必须使用 `BackButton`，且不得再用只包返回控件的顶层 div。
- 判据：`frontend/admin-web/tests/unit/components/BackButton.test.ts`、`frontend/admin-web/tests/unit/back-button-guard.test.ts`；受影响页面既有单测与截图复核。

### 新增入库单「单据信息」字段区重新排版：4 列无空位、供应商下拉铺满、新增供应商紧贴标签（2026-12-28，issue #10748）

- 字段区统一栅格：宽屏（≥1400px）4 列（单据来源 / 供应商 / 供应商送货单号 / 入库日期；第二行 仓库 / 仓位 + 备注跨 3 列），中屏 2 列（仓库 + 备注同行），小屏 1 列；两行排满、不再有空列。
- 供应商原生下拉补 `w-full`（此前只有自然宽度、与同排字段不等宽）；「＋ 新增供应商」改为紧贴「供应商」标签，不再被 `justify-between` 推到列右端、漂在列间像多出一列。
- 备注并入字段栅格（宽屏跨 3 列、中屏 1 列），多行文本域（3 行）不变。
- 判据：`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`（栅格 4 列 / 6 单元 / select w-full / 标签行无 justify-between / 备注跨 3 列）、`tests/e2e/specs/warehouse/inbound-new-responsive.spec.ts`（同排等宽 / 按钮贴近标签 / 仓库与备注同行）；UI-161 用例同步。

### 企业基础设置改为「首页目录 + 域子页」：首页只做体检与导航，拆出「收款与经营」域，主线顺序统一（2026-12-28，issue #10749）

- `/settings` 首页不再默认展示某个域的表单：顶部配置主线（只算必配）+「想改什么？」搜索 + 必配三组（报价规则 / 生产规则 / 省料规则）+ 选配卡片（企业资料 / 收款与经营 / AI 客服 / 通知）+ 相关入口（AI 记忆 / 口径学习读数 / 微信客服接入 / 打印站）；点域进入独立子页（`?domain=<key>` 直达，旧 `?tab=` / 旧 key 继续兼容），页头给「这是什么 / 改它会怎样 / 状态」。
- 「企业信息」拆成两域：企业资料（名称 / 企业编码 / Logo / 单据抬头）与收款与经营（收款码 / 批量派单 / 智能每日经营简报）；原来散在域名面板里的 AI 记忆 / 口径学习读数 / 微信客服接入 / 打印站入口统一收到首页相关入口。
- 配置主线顺序与首页必配分组 / 域顺序统一为「报价 → 生产 → 省料」；选配域标「选配」不再空白，未判域不编状态。
- 判据：`settings.test.tsx`（首页不挂表单 / 分组入口 / 搜索 / 拆域 / 域子页 / 旧链 / 权限显隐 / 状态同源）、`config-center-domains.test.ts`、`config-readiness.test.ts`、`domain-write-surface.test.tsx`、`tests/e2e/specs/settings/toggle-geometry.spec.ts`。

### 采购单收货自动生成入库单并过账（单据闭环）（2026-12-28，issue #10743）

- 采购单「登记收货」确认后，同一事务内自动生成一张 `source=purchase` 的入库单并**建单即过账**（供应商/明细 SKU/数量/单价取采购单与本次收货，入库日期=到货日，备注带采购单号）；库存同步增加，收货记录回填对应入库单。部分收货每次生成一张，一对多。
- 入库单新增来源采购单引用（迁移 V276）：入库单列表/详情显示「来源采购单」单号；采购单列表收货进度下方显示已生成入库单号。入库单关键字搜索同时匹配采购单号。历史/手动/期初/拍照/成品入库单来源为空、行为不变。
- 任一环节失败（数量精度 0.1 米、金额精度、SKU 无效、入库过账失败）整笔回滚：不落半张收货、不加半截库存。采购单数量/收货数量统一按库存 0.1 米粒度校验。
- 判据：`PurchaseOrderServiceTest`（自动生成请求契约 / 失败不落收货 / 显式关联旧口径）、`InboundOrderServiceTest`（`purchase_order_id` 落库 + 建单即过账）、`purchase-orders.test.tsx`（行内入库单号）、`inbound-orders.test.tsx`（详情来源采购单）；用例 SP-005 / SP-006。

### 库存流水与单据的操作人显示员工姓名，不再显示登录手机号（2026-12-28，issue #10742）

- 库存明细「库存流水（按 SKU）」的操作人列改为显示员工姓名（`users.nickname`，缺失回落登录名/手机号）；服务端读面把存量记录里的登录账号 / 手机号 / 用户 ID 解析为姓名（不改写库里的原值），解析不到（`system` / `internal-service` / 工人姓名）保留原值。
- 同类问题的其他单据读面同步处理：入库单过账人、出库单操作人、财务流水操作人、售后处理时间线操作人、余料报废原料操作人、操作日志操作人、打印流水操作人、审批中心申请/裁决人、返工单制单人；员工端入库单详情「由 xxx 过账」同步显示姓名。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/OperatorNameResolverTest.java`、`StockLedgerControllerTest`（`getLedger_resolvesOperatorName`）、`frontend/admin-web/tests/unit/pages/stock-ledger.test.tsx`（①b/①c）、`audit-text.test.ts`。

### 批次损耗按「入库 − 累计裁出」统一统计：库存修正实盘填 0 即结清批次并定稿损耗（2026-12-28，issue #10745）

- 库存修正/盘点实盘填 0 时自动结清批次（用尽 / 报废），损耗 = 入库米数 − 累计裁出米数，不拆分裁剪超耗与来料短米；损耗率 = 损耗 ÷ 入库；损耗金额按结清时均价快照计算（均价未知为空）。
- 账面余量扣到 0 或负数只作提示、不自动结清；已结清批次为终态，不能再修正或裁剪。工人端回执与商品详情「批次与库存」区展示结清与损耗。

### 新增入库单主区改上下区块：单据信息置顶、入库明细在下（2026-12-28，issue #10739）

- 新增入库单不再按视口断点（≥1280px）分左右两栏：单据信息 → 入库明细始终上下排列、同宽铺满主栅格，小屏 / 中等宽度下入库明细不再被挤到视口外（对齐 issue #10189 新增订单的上下区块口径）。
- 1440×700 / 1280×720 默认态单据信息完整位于首屏（不被吸底条盖住），入库明细落到下方可纵向滚动；无横向溢出。入库明细全宽后 SkuPicker 两面板并排（每栏 ≥250px）。
- 判据：`tests/e2e/specs/warehouse/inbound-new-responsive.spec.ts`（上下同宽 / 首屏单据信息 / 无横向溢出 / SkuPicker 并排）、`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`（主栅格单列、无 xl:grid-cols-）；UI-161 用例同步。


### 生意管家隐藏态唤出条同步改为同源品牌深蓝拉手（2026-12-28，issue #10737）

- 浮球缩到右侧后贴边缘的唤出条，由白底灰边把手改为与隐藏拉手 / MibaoLogo 同源的品牌深蓝渐变左缘把手（`#6a84ac → #48618f → #2e3d5c` + 白色左向 chevron + 上/左/下细白边 + 轻阴影、`rounded-l-full`）；保持 20×36、与浮球垂直中心对齐、hover/聚焦加宽、点击展开与偏好持久化不变。
- 判据：`frontend/admin-web/tests/unit/floating-assistant.test.tsx`「隐藏态唤出条与隐藏拉手同源…」、`frontend/admin-web/tests/unit/floating-assistant-safe-zone.test.ts`（收起态品牌把手 + 几何）；用例 UI-156。

### 官网下载中心「Android 兼容版」更名为「裁高计算终端」；裁高计算终端首页不再显示应用名/版本/环境行（2026-12-28，issue #10732）

- 官网下载中心卡片标题/下载按钮/选版说明/安装说明/页头 chips 与 metadata 统一改为「裁高计算终端（Android 原生）」；内部更新清单地址、包名与安装包资产名保持不变，已有终端更新链路不受影响。
- 终端仓 `migao-terminal-compat` 同步把应用显示名、身份行与 Release 名称改为「裁高计算终端」，并移除裁高计算页常驻的应用名 · 版本 · 服务器环境行（关于 / 自检弹窗里的版本信息保留用于排障）。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-download.test.tsx`；终端仓 `check_compat.py` + `NativeCutLogicTest`。

### 企业设置收款码合并为一个码：不再区分微信 / 支付宝，报价单也只印这一张（2026-12-28，issue #10730）

- 企业基础设置「收款码」由微信 / 支付宝两张卡片合并为**一张收款码卡片**：只有一个上传 / 更换入口与一个预览；存量同时存在两张时只展示一张（微信优先），存量只有支付宝时沿用支付宝槽位覆盖，上传后更新该唯一码。
- 报价单右上角只印这一个收款码（存量两张时也仅印一张），收款方名称随该码显示；缺码仍整块不出现、不画假码。
- 判据：`settings.test.tsx`「企业信息域只展示一个收款码」/「存量只有支付宝码」/「存量同时有微信/支付宝两行」、`QuotationDoc.test.tsx`「存量同时有微信/支付宝两张码 ⇒ 纸面只印一张」；用例 UI-053 / UI-135。

### 订单详情「作业单」移除「复制全部」按钮（2026-12-28，issue #10721）

- 销售订单详情页的「作业单」区域右上角不再显示「复制全部」按钮，随按钮下线的剪贴板复制逻辑与失败提示同步移除；作业单屏幕展示内容不变。
- 判据：`ProcessingOrderBlock.test.tsx`（断言作业单块不再渲染「复制全部」按钮）。

### 打印单据二维码去除文字标签：报价单去掉「微信支付」、加工单去掉「扫码裁剪」（2026-12-28，issue #10719）

- 报价单右上角收款码只保留二维码图片与收款方名称，码下不再印支付方式文字（`alt` 同步改为「收款码」）；加工单左上角整单裁剪码只保留二维码，不再印竖排「扫码裁剪」文字。
- 判据：`QuotationDoc.test.tsx`、`ProcessingDoc.test.tsx`、`print-preview.spec.ts` ⑤（纸面不含对应文字、label 节点为零）；用例 UI-053 / UI-061 / UI-134。

### 列表页页面级操作不再独占一行：并入 Tab / 筛选摘要 / 列表卡片头（2026-12-28，issue #10726）

- 28 个页面（员工 / 订单 / 入库 / 出库 / 库存明细 / 知识库 / 售后 / 客户 / 财务 / 通知 / 作业单 / 余料 / 计件 / 操作日志 / 分类 / 经营报表 / 价格本 / 缺料 / 派单 / 省料 / 采购 / 质检 / 返工 / 岗位 / 设置 / 打印站 / 盘点 / 供应商）的页面级操作不再放在独立的顶层操作行：有 Tab 并入 Tab 行、有筛选并入筛选摘要行、有状态条并入状态条、简单列表放入列表卡片头（左=条数、右=操作）。
- `SearchPanel` 折叠行左侧「筛选」直接作为开关，去掉重复的「展开筛选」按钮；页面级操作可常驻其右侧。
- 商品管理工具栏并入筛选摘要行；企业基础设置内嵌配置面板的 embedded 操作行补充同行内容。
- 判据：`list-toolbar-guard.test.ts`、`PageHeader/ListToolbar/SearchPanel/PageCard` 单测、相关页面单测；用例 UI-203。

### 生意管家浮球「隐藏到右侧」改为同源品牌深蓝拉手（2026-12-28，issue #10722）

- 浮球 hover / 键盘聚焦时浮现的隐藏控件，由贴在右上角的白底圆形角标改为从浮球右缘伸出的品牌深蓝渐变拉手（与机器人图标 MibaoLogo 同源配色 `#6a84ac → #48618f → #2e3d5c` + 白色右向 chevron + 细白环 + 轻阴影），平时隐藏、点击仍缩到右侧并保留唤出条与偏好持久化；浮球尺寸 / 位置 / 右侧安全区不变。
- 判据：`frontend/admin-web/tests/unit/floating-assistant.test.tsx`「隐藏控件是品牌深蓝渐变拉手…」；用例 UI-156。

### 除商品/订单外，列表「操作」列统一为员工列表风格（文字链横向）（2026-12-28，issue #10789）

- 除商品管理与订单管理外，各列表「操作」列的行内动作统一为 `RowActionLink` 文字链（`size="sm"`，危险动作 `tone="danger"`），不再混用 `Button` / 描边按钮 / 图标按钮 / 裸 `<button>`；多动作容器改为与员工列表一致的横向排列（`flex items-center gap-1 whitespace-nowrap`）。
- 覆盖员工页「工人档案」、审批、返工单、知识库卡片 / 缺口 / Playbook、加工费组合 / 加工项 / 工序单价、成品仓仓位、入库单 / 发货单 / 盘点单、计件工资、记忆管理、特殊选项、生产池、供应商、采购单等列表；商品管理与订单管理保持原样，动作集合、权限条件与点击行为不变。
- 判据：`frontend/admin-web/tests/unit/list-action-vertical-guard.test.ts`（类级守卫改判：商品/订单竖排，其余多动作操作列横向 + 操作列只允许 `RowActionLink`）；用例 UI-192。

### 采购单建单弹窗的供应商下拉只列采购供应商，不再混入加工厂档案（2026-12-29，issue #10794）

- 「新建采购单」的供应商下拉改为请求 `GET /api/admin/suppliers?type=material`，并过滤掉 `type=processor` 的加工厂档案；默认选中的在用供应商同样排除加工厂。
- 供应商管理页不变（仍展示全部档案，按类型区分）。
- 判据：`frontend/admin-web/tests/unit/pages/purchase-orders.test.tsx`（请求带 `type=material` + 加工厂不出现在下拉）。

### 成品入库标签分类标题居中（2026-12-28，issue #10717）

- 成品入库标签的分类标题（成品入库单 / 余料带回入库单 / 绑带入库单）改为水平居中：H5 `/w/` 纸面 `text-align: center`，小程序 / `/b/` 画布按版心宽度居中绘制。
- 判据：`rows-label-layout.test.ts` L7（画布 title x 居中）、`worker-h5-finished-label.test.mjs`（H5 标题样式居中）。

### 成品入库标签：顶部加分类标题（成品 / 余料带回 / 绑带）+ 套数行加黑加粗（2026-12-28，issue #10714）

- 成品入库标签（50×70 行式标签，服务端 `FinishedGoodsService#labelOf` 新增 `title`）顶部印分类标题：成品 =「成品入库单」，专属件 =「余料带回入库单」/「绑带入库单」；工人端 H5 `/w/` 纸面与小程序/终端画布纸面同源。
- 标签的「套数」行（第 N 套 / 共 M 套）标签列与值列加黑加粗，其余行样式不变；成品出库单不变。
- 判据：`FinishedGoodsServiceTest`（`title`）、`rows-label-layout.test.ts`、`worker-h5-finished-label.test.mjs`；用例 BM-060 / WH-008。

### 入库 / 出库 / 批次单号服务重启后从当天库内最大号续号，不再因当天已用 ≥20 个号反复 409（2026-12-28，issue #10709）

- 入库单号 `RK-yyMMdd-NNN`、出库单号 `CK-yyMMdd-NNN`、批次号 `PC-yyMMdd-NNN` 的候选起点改为本租户当天库内最大号 + 1（mapper 新增 `selectMaxInboundNo` / `selectMaxOutboundNo` / `selectMaxBatchNo`）；进程内计数器仅在无库回落（单测）或脏后缀时兜底。
- 修复服务重启 / 新副本从 0001 重走、当天已用 ≥20 个号时 `AtomicNoAllocator` 20 次重试全部撞号并返回 409（`入库单号连续 20 次生成失败`）的问题；原子占号（`ON CONFLICT ... DO NOTHING`）与 20 次冲突兜底 409 语义保持不变。
- 判据：`InboundOrderServiceTest`（max+1 起点）、`InboundNoTakeRaceRealDbTest` / `OutboundNoTakeRaceRealDbTest` / `BatchNoTakeRaceRealDbTest`（重启落在已占头部后取 021 成功）、`NumberTakeTwoStepMetaGuardTest`（进程内取号计数器必须有库内起点或 DB 计数器的类级守卫）。

### 成品入库标签二维码改用订单号（内容更短、弱光/标签机更易识别），旧订单 id 深链继续可用（2026-12-28，issue #10712）

- 成品入库标签二维码由 `?order=<32 位订单 id>`（约 85 字节）改为 `?order=<订单号>`（约 63 字节）；订单号缺失时回退订单 id。
- 工人端 H5 出库页深链同时识别 `order_id` 与 `order_no`：命中待出库列表后用真实 `order_id` 展开标签预览；未就绪 / 已发货时后端 `outbound-view` 也能按订单号解析后返回只读出库详情。
- 判据：`FinishedWashLabelTest`（二维码用订单号 + 缺订单号回退 id）、`WorkerShipmentReadyServiceTest#outboundViewResolvesOrderNo`、`worker-h5-shipment-ready.test.mjs`（订单号命中预览 / 订单号走详情）。

### 工人端交付日期提示升级为共享警示条：报工页 + 裁高计算页统一按剩余天数强化提醒（2026-12-28，issue #10710）

- 交付提示抽成报工页与裁高计算页共用的 `DeliveryHint` 组件：超期显示红色提示条（左侧实心警示圆牌 + 「已超期 N 天」+ 交付日期），今天/临近（1–3 天）显示琥珀提示条（「今天交付」/「还剩 N 天交付」），正常/未设置只保留一行次要文字，已发货/已完成/已取消/已作废不提示；不可关闭、不阻断报工与读数。
- 裁高计算读面 `GET /api/worker/production/cutting-height` 的 `order` 补下发 `delivery_state` / `delivery_date` / `delivery_days_left`（复用报工扫码的同一份 `ProductionScanService.deliveryInfo`，按业务日 Asia/Shanghai 计算）；裁高计算页在结果卡之前展示同款提示条。
- 判据：`WorkerCuttingHeightServiceTest` 的交付三键用例、`worker-cut-calc-page.test.tsx` 四用例、`worker-report-page.test.tsx` 原四用例；用例 BM-090。

### 新增商品页：字段旁不再挂来源徽标；批量填写目标选择框加宽、按色号支持全部颜色与多选（2026-12-28，issue #10707）

- 图片识别一键填入后，商品名称 / 商品属性 / 商品色号 / 规格尺寸 / 商品描述等字段标签旁不再显示「图片识别」「生意管家解读」徽标，标签排版不再错位；识别结果卡与订单页等其它页面不变。
- 商品价格区批量填写：范围选择框加宽（按商品色号 / 按规格尺寸完整显示），按规格尺寸的目标选择框加宽到 w-64；按商品色号的目标改为多选下拉，含「全部颜色」选项，可勾选多个色号，选中后文案完整显示（不截断）。
- 判据：`ImageRecognizePrefill.test.tsx`、`SkuMatrix.test.tsx`、`products-new-recognize-entry.test.tsx`；用例 UI-202。

### 新增商品页：色号上限说明与总数位置调整 + 添加色号行内错误不再挤压输入框（2026-12-28，issue #10704）

- 商品色号的「最多新增 200 个商品色号，每种商品色号最多可输入 30 字符。」移到「收起批量输入」按钮之后（同一行；收起态跟随「批量输入颜色」）。
- 修复点击「添加商品色号」后新行被行内错误「所填的值不能为空，请修改」挤压、色号 / 备注输入框只剩窄条的问题：色号行容器改为可换行，错误文案另起一行。
- 「总数: x/600」从批量填写工具栏上方移到「提示：选择目标范围并填入价格…多个规格请分批次填写。」这一行之后。
- 判据：`SkuMatrix.test.tsx`；用例 UI-201。

### 整单报工页：通用页面标题 + 客户/订单号/制单人 + 套行商品尺寸/加工项/特殊选项/布料批次号（2026-12-28，issue #10700）

- 加工单整单码 `/s/b/<短码>` 落地页由「本单裁剪」改为「整单报工」：导航标题、页标题与提示文案通用化；整单批量报工仍只处理裁剪工序（读/写同一判定不变），扫码不自动写账。
- 页头新增订单号 / 客户 / 制单人（缺值显示「—」）；每个套行新增部位明细：商品（品名+颜色）、尺寸（宽×高，米）、加工项（加工费组合成员）、特殊选项、布料批次号（派工指定批次）。
- 后端读面 `GET /api/worker/production/cut-batch` 新增 `order_no` / `customer_name` / `created_by_name` 与 `sets[].items[]`（复用 `PositionDetailFields` 与 `ProductionService#orderSpecByItemId` / `stampBatchAssignments` 单一取数）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProductionCutBatchServiceTest.java` 的 #10700 读面字段矩阵；`frontend/bmini-app/tests/cut-batch-page.test.tsx`、`frontend/bmini-app/tests/worker-ui-audit-guard.test.ts`（导航标题逐字「整单报工」）。

### 整单裁剪页 / 批量报工认逻辑工序名为「裁剪」的工序（2026-12-28，issue #10694）

- 整单批量裁剪码 `/s/b/<加工单短码>` 的读面与批量报工写面改用同一判定：工序分组为「裁剪」**或**逻辑工序名为「裁剪」即视为裁剪工序。原路线里 group=其他 的 `裁剪` 现在能在整单裁剪页列出并批量报工，不再需要把路线改成「精裁」。
- 「裁剪」与「精裁」仍是独立逻辑工序：「精裁」（分组为裁剪）与 `裁剪-布/裁剪-纱` 行为不变，工人权限仍按各自逻辑名判定；韩褶 / 上车布 / 定型 / 打包 / 质检 / 出库等非裁剪工序仍不进入本页。不改路线、工序名与分组。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProductionCutBatchServiceTest.java`（读面矩阵、裁剪/精裁权限独立、批量报工矩阵、非裁剪拒绝、`isCutOperation` 读写同源源码级类级守卫）；用例 PG-101。

### 出库完成后深链页显示成功结果、已发货订单只读显示已出库完成（2026-12-28，issue #10691）

- 工人端 H5 整单出库成功后（扫成品入库标签码带 `?order=<id>` 进入，成功后该单已离开待出库列表）：此前会落回「出库 · 订单详情」并用在库字段判成「该订单尚未全部成品入库，暂不能出库 / 各套未完成」、成功提示丢失；现成功后始终显示重读后的待出库列表 + 「订单 … 已出库完成」成功提示（`wh5-ready-notice`）。
- 深链 / 刷新打开已 `shipped`（或 `completed`）订单：订单详情只读显示「该订单已出库完成（已发货），无需再次出库」，各套显示「已出库」，不再出现「暂不能出库」或「未完成」；未出库订单的原有详情（进度、入库标签号、仓位、缺件）保持不变。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs`（带 `?order=` 成功深链、shipped 只读详情、终态/非终态矩阵类级守卫）。

### 已发货成品重扫水洗唛不再重复入库，工人端显示只读「已出库」（2026-12-28，issue #10690）

- 后端兜底：成品入库唯一入口 `FinishedGoodsService#receiveByScanReport` 在建单前查已发货库存行（新增 `FinishedGoodsStockMapper#selectShippedByWashLabel`）与订单状态 `shipped`，命中即 409 `FINISHED_PIECE_SHIPPED`（「这件成品已发货（随订单出库），不能再入库」），不创建入库单 / 不占仓位；`in_stock` 幂等返回既有入库单与 `unpacked`（撤销打包）后重新入库的合法语义不变。
- 扫码视图 / 报工回执：专属件已发货时只读回显 `finished_inbound{shipped:true}`，不再下发件级虚拟工序（无真实待做工序时视图 `completed=true`，不再显示「工序还没确定」）；已发货订单仍有真实待做路线工序的报工保留，但跳过成品入库（`finished_inbound_skipped` 留说明）。
- 工人端（H5 / 小程序）：入库卡识别 `shipped=true` 显示只读「已出库」，不显示成品入库标题 / 质检 / 标签行 / 打印入库标签按钮，也不生成入库标签纸面。
- 判据：`FinishedGoodsServiceTest`（shipped 行 / shipped 订单拦截、unpacked 可重入、in_stock 幂等、类级源码守卫）、`ProductionScanServiceTest`（已发货专属件只读且无虚拟工序、仍保留真实待做路线工序）、`ProductionScanCompleteServiceTest`（已发货跳过入库、虚拟路径兜底）；H5 `worker-h5-finished-label.test.mjs` 与小程序 `worker-report-page.test.tsx` 只读卡判据。

### 手持标签机打印成品出库单不再白纸（抓屏隔离按纸面祖先链逐层保留）（2026-12-27，issue #10685）

- 修复待出库单页打印「成品出库单」白纸：纸面预览挂在选中行的 `li.wh5-ready-preview` 下（#10274），而 `html.wh5-printing` 的抓屏隔离仍按旧结构 `#shipment-root > *:not(#wh5-ship-label-sheet)` 隐藏，把纸面的祖先 `#wh5-ready-orders` 整块 `display:none` ⇒ 终端抓屏抓到白页。现改为沿祖先链逐层只留纸面（`#shipment-root` → `#wh5-ready-orders` → `.wh5-ready-list` → `.wh5-ready-preview` → `#wh5-ship-label-sheet`）。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs` 的打印隔离守卫改为「结构前提 + 祖先链逐层」判据（旧 CSS 下会红）。

### 修复 V273 件唯一索引在存量重复数据上迁移失败（批量派单 500）（2026-12-27，issue #10683）

- 新增迁移 V275：在重建 V273 终态唯一索引前先按租户去重（只软删/收口，不硬删）——件码 part/option 按「活跃加工单 > token 非空 > 最新创建」保留，其余置 `deleted = 1`（token / short_code 保留可追溯）；成品仓在库 part/option 保留最新 id，其余软删并把在库行的 `part_token_id` / `short_code` 对齐到保留件码行；车间未完结返工同件重复保留 `in_progress` 优先、其次最新，其余置 `cancelled` 并在 `reason` 写明保留单 id（不静默丢掉未完结返工）。
- V275 逐句重建 V273 的全部终态索引与终态断言（件码 / 成品仓 / 返工 / 质检），即使本轮 V273 仍失败，V275 落地后新唯一索引也可用、`ON CONFLICT` 冲突推断恢复、批量派单不再 500；下一轮部署 V273 自然通过。V273 字节未改，V275 已登记进迁移指纹账本。
- 判据：`tests/unit_ci_workflows/test_v275_piece_key_dedupe_migration.py`（真 PG：V273 失败 / V275 去重与索引恢复 / `ON CONFLICT` 探针 / 幂等 / 注入红证）；用例 PG-099 / MC-012。

### Windows 打印站工作台：本机打印机 / 租户打印站只读 / 站点默认出纸（2026-12-27，issue #10665）

- 后端：新增 `print_stations.print_defaults`（V274，JSONB 站点级默认出纸映射，最多 64 条，按单据类型 × 纸型去重）；新增设备面 `GET/PUT /api/print-stations/agent/defaults`（设备 token 读写自己的站点默认值）；新增租户内只读面 `GET /api/admin/print-stations/team` 与 `/team/{id}/defaults`（普通商户员工可读、严格租户隔离，不要求 `system:manage`，管理面权限不变）。
- admin-web：打印预览新增站点级默认出纸读取——本机终端已配对时，在浏览器没有显式出纸记忆时按「单据类型 × 纸型 → 打印机」选本机默认打印机；浏览器已有记忆时仍优先记忆，默认打印机不可用时回退原有本机默认/系统打印。
- Windows 终端（migao-terminal#178）：主页面新增本机打印机列表（默认标记、刷新、测试打印、打开 Windows 打印机设置/队列）、单据默认出纸编辑、企业内其他打印站只读列表（员工登录态）；主窗/登录/默认出纸窗按当前屏幕工作区与 DPI 自适应，窗口夹到工作区，内容超出可滚动，窄屏/高 DPI 下顶栏与配对区保持可达。
- 判据：`PrintStationServiceTest`、`PrintStationAgentControllerTest`、`PrintStationTeamControllerTest`、admin-web `api-print-stations.test.ts` / `local-print-agent.test.ts` / `print-destination.test.ts` / `use-local-print-station.test.ts` / `order-detail.test.tsx`；用例 ST-027。

### 新增商品页标签占位对齐、商品色号去预设颜色与排序、批量输入默认展开、规格尺寸默认三项（2026-12-27，issue #10677）

- 表单左标签列统一预留星号占位：无必填星的商品属性 / 规格尺寸 / 商品描述 / 详情图 与必填字段（商品分类 / 商品名称等）的标签文字左边缘对齐，不再与 `*` 对齐。
- 商品色号去掉预设颜色面板、主色色板与排序（按钮 / 拖拽）；保留色号名称、备注、添加 / 批量输入 / 删除；接口字段与既有数据不变。
- 进入新增商品页时，批量输入颜色的输入框默认直接展开（仍可收起）。
- 新增商品默认选好 2.8米 / 3.2米 / 3.4米 三个规格尺寸，支持删除、新增、下拉重新选择；编辑按原商品回填，图片识别只带回颜色时按默认规格尺寸补齐 SKU 行。
- 判据：`ProductForm.test.tsx`、`SkuMatrix.test.tsx`、`products-new-recognize-entry.test.tsx`；用例 UI-200。

### 新增商品页字段对齐与文案清理（2026-12-27，issue #10674）

- 商品表单左标签列改为左对齐：商品色号 / 规格尺寸 / 商品价格与商品分类 / 商品名称 / 商品属性 / 售卖方式同左边缘（保留计数）。
- 商品属性区的货号 / 品牌 / 计价单位 / 克重 / 材质 / 功能 / 工艺 / 风格 / 图案改为标签在上、控件在下，控件左边缘与其它字段内容区左对齐。
- 去掉售卖方式下的「商品的基础属性（不是 SKU 组合项）…客户下单时可要求优先按整卷发货，订单里再体现分配」说明句。
- 去掉规格尺寸区块的「排序」占位；商品色号的排序按钮保留。
- 判据：`ProductForm.test.tsx`、`SkuMatrix.test.tsx`、`ProductAttributes.test.tsx`；用例 UI-199。

### Windows 终端企业员工免登录跳转生意管家后台（2026-12-27，issue #10663）

- 新增公开落地页 `/auth/desktop`：读取终端带来的一次性票据（复用 `/api/auth/qr/exchange`）换出与普通登录同形的会话，立即把票据从地址栏抹掉；首登需改密去 `/change-password`，否则按员工权限落到第一个可见菜单；票据过期/已用或网络失败只提示回终端重试，不清已有浏览器会话。仅新增 admin-web 落地页与测试，不改现有 `/api/auth/qr/*`、`/api/auth/employee/login` 与 bmini 扫码登录路径。
- 判据：`frontend/admin-web/tests/unit/lib/desktop-handoff.test.ts`、`auth-redirect.test.ts`（登录跳转页在公开路由单一源里）。
### 新增商品页去掉主图/卷长与销售属性标题，颜色分类→商品色号、销售规格→商品价格（2026-12-27，issue #10666）

- 商品表单（新增 / 编辑共用）去掉「商品主图」模块（含主图上传与 AI 生图入口）与「1 卷 = 多少米（标称）」卷长模块；已有 `images` / `rollLengthM` 仍在编辑提交时原样保留，新增不再强制主图，卷长与主图数据字段 / 接口不变。
- 去掉 SKU 区「销售属性」总标题；「颜色分类」文案改为「商品色号」，「销售规格」文案改为「商品价格」；添加按钮、表头、批量范围、空态提示同步改名。
- 商品色号 / 规格尺寸 / 商品价格三个模块改为与「商品分类 / 商品名称 / 商品属性 / 售卖方式」同层级的字段行（同 `FieldRow` 左标签 + 右内容布局）。
- 判据：`ProductForm.test.tsx`（必填 8→7；隐藏字段编辑提交保留；移除商品主图 / 卷长 / AI 生图）、`SkuMatrix.test.tsx`（无销售属性标题；三字段行同构；文案改名）、`product-utils.test.ts`、`roll-length-copy-single-source.test.ts`；用例 UI-198。
- `ProductFormAIImage*.test.tsx` 随商品主图模块退场；`ProductImageAI.test.tsx` 继续覆盖组件本身，UI-129 已同步说明。

### 启动占位只做视觉，不再拦截首屏交互（2026-12-27，issue #10662）

- F6 的 `#app-boot` 在 Taro 首屏已渲染后仍会显示 1s；这 1s 内占位覆盖全屏并拦截 pointer 事件，导致悬浮「扫一扫」拖拽/点击不生效（bmini H5 e2e 实测）。占位现显式 `pointer-events: none`，只负责盖住冷启动空白，不再吞交互。
- 判据：`frontend/bmini-app/tests/h5-boot-loader.test.ts` 的 #10662 用例。

### 订单/商品列表主行动改文字链 + 订单列表列间距统一（2026-12-27，issue #10658）

- 销售订单列表「收款」与商品管理列表主行动（编辑 / 上架 / 查看）统一改用共享 `RowActionLink` 文字链，与其他行内动作同一样式；订单列表仍保留 ≥40px 命中区与主行动后分隔符。
- 订单列表「采购商品」「订单金额」列单元格左右内边距改为与其它列一致的 `px-4`（运行时由 `list-table` 统一收敛为 0.5rem），不再有 `pl-0` / `text-right` 特例。
- 判据：`OrderTable.test.tsx`、`ProductTable.test.tsx`、`orders-list-row-actions*.test.tsx`；用例 UI-196。

### 新增商品页改版：商品名称 + 商品信息/图文介绍 + 去掉库存/发货方式（2026-12-27，issue #10659）

- 商品表单（新增 / 编辑共用）把原「基础信息」「销售信息」「图文描述」三块合并为「商品信息」+「图文介绍」两块。
- 「商品标题」文案改为「商品名称」（含校验错误文案）；「图文描述」改名「图文介绍」。
- 商品信息保留：商品分类、商品名称、商品主图、商品属性、售卖方式、卷长、SKU 矩阵（颜色分类 / 规格尺寸 / 销售规格）；图文介绍保留商品描述与详情图上传。
- 去掉库存相关控件（总库存、拍下减库存、退货回补库存）与发货方式控件；接口字段、提交载荷、默认值、编辑回填与权限不变（库存仍由入库单 / 库存明细维护）。
- 判据：`ProductForm.test.tsx`、`product-stock-unit.test.tsx`、`product-utils.test.ts`；用例 UI-197。

### 旧 report-h5 页头姓名不再从中间拆行（2026-12-27，issue #10656）

- 旧终端 / 扫码落地页 `/b/report/` 的页头把「当前工人：」、姓名、「（工号 X）」拆成不可细分的组：360 宽下姓名不再出现「验 / 证」这种字符中间折行，工号组与切换 / 登出按钮保持不折行；不新增字体大小入口、不统一跨端页头。
- 保留 `#wh5-current-worker` 的 textContent 契约（`当前工人：<姓名>（工号 <工号>）`），旧终端 APK 的登录检测与自动切 Taro 首页不受影响。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-audit-2026-12-27.test.mjs` 的 F7 用例；SUNMI 旧页验证。

### 件身份改为「商品行 + 件类型」，套号/帘种只作展示（2026-12-27，issue #10642 / #10643 / #10644 / #10645）

- 全链路去掉「套号 × 部位」作为件身份/判定规则：件 = 商品行（`order_item_id`）+ 件类型（成品帘 `piece_kind=part`；专属件 `piece_kind=option` + `option_name`）。`set_no` / `set_id` / `position_kind` / `position_name` 只保留为展示 / 历史快照。
- 数据库 V273：件码唯一键、成品仓在库唯一键、车间返工未完结唯一键、质检件级查询索引全部按件重建；迁移幂等 + 终态断言，`schema.sql` 同步终态。
- 后端：质检 / 返工 / 成品入库 / 旧码扫码选件均按件；质检缺套号 / 多套不再 422；扫码旧码新增 `piece_selections`（一件一行，`needs_selection=["piece"]`），只带 `order_item_id` 也可解析；旧 `selections` / `set_no` 请求继续兼容。
- 前端：工人端旧码改一步「选一件」；质检 / 返工不再以 `set_no` 作件键/入参（可继续带只作展示）；商家端返工单 / 入库 / 计件 / 精裁清单按件展示（套号/帘种注明展示），订单侧「部位」「部位备注」改「帘种」「备注」。
- 边界：套分组、套级工序与计费口径不变；存量 `finished_goods_stock` legacy 行（`set_id IS NULL`）继续由旧索引兜底。
- 判据：`tests/unit_ci_workflows/test_piece_key_order_item_v273.py`、`QualityCheckServiceTest`、`ProductionScanServiceTest`、`ProductionReworkServiceTest`、`ProductionScanCompleteServiceTest`、`MigrationRunnerLiveChainRealDbTest`、`frontend/bmini-app/report-h5/tests/worker-h5-legacy-code.test.mjs`、`frontend/bmini-app/tests/report-state.test.ts`、`worker-report-page.test.tsx`、`worker-quality-page.test.tsx`、`frontend/admin-web/tests/unit/pages/rework-orders.test.tsx`。

### 工人首页冷启动不再白屏：启动占位、加载态与待处理角标占位（2026-12-27，issue #10638）

- H5 根模板在 Taro 挂载前显示「正在加载…」占位，挂载后隐藏（含 Taro H5 把 `#app` 换成 `#container` 的形态；容器挂出后延迟 1s 再撤，覆盖首屏渲染间隙）；冷启动不再只看到顶栏。
- 工人首页读取身份、页面集期间显示加载卡片，身份码不在读取期先闪「未登录」；菜单页面集与身份请求并行。
- 待出库单 / 返工记录首次计数读取期间显示中性占位，读到后替换为数字；失败仍不显示数字（不冒充 0）。
- 判据：`frontend/bmini-app/tests/worker-home-page.test.tsx` 的 F6 用例与 `h5-boot-loader.test.ts`；SUNMI testenv 冷启动帧验证。

### 待出库单进入更快：服务端批量取数，不再逐单查询（2026-12-27，issue #10639）

- 待出库单列表（`GET /api/worker/shipment/orders`）此前对候选订单逐单查订单明细 / 专属件码 / 加工单工序（候选上限 200 ⇒ 最多数百次查询），进入页面等待明显。现改为一次批量取候选订单的订单行 / 在库行 / 专属件码，列表套数走轻量套摘要（不逐单算完成套数）；查询数降为常数，与候选订单数无关。列表字段、筛选口径与「全部成品在库」判定均不变。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/shipment/WorkerShipmentReadyServiceTest.java`（listReadyOrdersIsConstantQueryBatchRead）、`ProcessingSetReadServiceTest`（summarySkipsOperationQueries）、`ProcessingSetPartTokenMapperTest`（selectByOrderIds_batchSqlShape）。

### 订单列表采购商品名称字号对齐收货人信息（2026-12-27，issue #10637）

- 销售订单列表「采购商品」列：商品名称字号改为 `text-sm`，与「收货人信息」的姓名 / 电话 / 地址一致；货号 / 加工项 / 单价 / 购买米数仍保持 `text-xs`，行内结构、列序、字段内容与接口不变。
- 判据：`OrderTable.test.tsx`（商品名称 `text-sm` 且非 `text-xs`，商品其余明细仍 `text-xs`）；用例 UI-195。
### 工人端移除「精裁清单」；「质检记录」进入直接看最近记录（2026-12-27，issue #10633）

- 工人端（标签机 / 小程序）不再有「精裁清单」入口与页面，`/w/` 报工页同步移除「精裁输出（裁多长 × 几片）」区块；商家端加工单详情的「精裁输出清单」与后端 `cut_plan` 读面保留。
- 「质检记录」页进入即显示最近质检记录列表（时间 / 成品帘 / 判定 / 原因 / 检验人，最新在前最多 20 条，新增工人只读端点 `GET /api/worker/quality/records`）；「按件查看」降为次要入口（点开才扫码/输码，继续按套号 × 部位查看状态与历史记录）。
- 判据：`frontend/bmini-app/tests/worker-home-menu.test.tsx`、`worker-quality-page.test.tsx`、`page-entry-reachability.test.ts`、`report-h5/tests/worker-h5-scan-complete.test.mjs`；`backend/admin-api/src/test/java/com/migao/admin/controller/WorkerQualityControllerTest.java`、`QualityCheckServiceTest.java`。

### 新增订单交付日期前置 + 新增/订单详情交付日期改为日期选择器（2026-12-27，issue #10635）

- 新增订单页「加急 / 交付日期」卡片：交付日期移到「加急（插队）」之前，卡片内顺序为 交付日期 → 加急 → 外发加工（与订单详情页一致）；默认交付日期（业务日 +7 天）、清空语义与提交请求不变。
- 共享 `DateField` 升级为日期选择器（新增订单页与订单详情 `OrderUrgencyPanel` 共用）：点击输入框或日历按钮打开日历面板，**每次打开默认定位到当天年月**、今天有标记；支持切换年份 / 月份并点击日期重选年月日，提供「今天」「清空」；`min`（订单详情不得早于订单创建日期）之前的日期不可选。
- 保留固定 `YYYY-MM-DD` 展示、内部 ISO 值、键盘输入、非法日期不落值与清空能力；不改 `requiredDeliveryDate` 契约、保存请求与权限。
- 判据：`DateField.test.tsx`、`orders-new-usability.test.tsx`、`OrderUrgencyPanel.test.tsx`、`order-usability-guard.test.ts`；用例 UI-194。

### 拍照发货首页入口改为与实际要求一致的单据（2026-12-27，issue #10627）

- 工人首页「拍照发货」副标题由「拍运单 / 商品标签 ⇒ 生成发货单」改为「拍成品出库单 / 物流面单 ⇒ 生成发货单」，与页内要求（成品出库单 + 物流面单）一致；不改页内流程和服务端字段。
- 判据：`frontend/bmini-app/tests/worker-home-page.test.tsx` 的文案对照用例（BM-034/BM-057/MC-158/BM-078）。

### 补打页手动编号降为次要入口、裁批失败态去掉微信假设（2026-12-27，issue #10631）

- 补打页拍照仍是唯一实心蓝主按钮；「标签磨花了？手输编号」改用既有 ghost 样式，避免同屏两个 primary。
- 本单裁剪失败态改为平台中性的「没读到整单码：请重新扫加工单上的二维码」，不再要求工人用微信。
- 判据：`frontend/bmini-app/tests/worker-reprint-page.test.tsx`、`cut-batch-page.test.tsx` 的 F11/F12 用例（BM-023/BM-024/BM-026/BM-051/BM-078；BM-089）。

### 质检记录 / 精裁清单页头与同族工人列表页统一（2026-12-27，issue #10629）

- 两页的「返回」不再独占一行：返回 + 标题/当前工人与同族列表页一样横排，标题起点与页头高度对齐。
- 两页没有刷新动作，未强行补「刷新」；读数据/扫码逻辑、字段和颜色/字号 token 均未改。
- 判据：`frontend/bmini-app/tests/worker-quality-page.test.tsx`、`worker-cut-plan-page.test.tsx` 的结构判据（MC-226）；合并后 testenv SUNMI 720 宽截图复核。

### 待出库单长收货人不再把「电话：」和号码拆成两行（2026-12-27，issue #10625）

- 待出库单卡片的收货人、电话拆成独立行；长收货人姓名不再让「电话：」留在行尾、号码掉到下一行。`shipment-orders-consignee-<i>` 仍包住两行以兼容既有断言。
- 仅布局调整，不改接口/数据；缺值仍显示 `—`。
- 判据：`frontend/bmini-app/tests/worker-shipment-orders-page.test.tsx` 的 F2 用例（BM-025/BM-034/BM-036/BM-051/BM-061/BM-066）。

### 工人端首页「退出」按钮移到页头右侧（2026-12-27，issue #10621）

- 标签机 720 宽下身份条换行后，Taro `Button` 默认的左右 auto margin 会把「退出」居中到页头中间；现覆盖基础样式为右对齐（`margin-left: auto; margin-right: 0`），与「字体大小」入口同侧，不再出现顶端居中的退出按钮。
- 退出确认、`workerLogout()`、清本机、回工人登录页与 ≥44 CSS px 触控尺寸均不变。
- 判据：`frontend/bmini-app/tests/ui-audit-visual-fixes.test.ts` 的 M20b（BM-034）。

### 全列表表格统一左对齐并收紧列间距 + 订单列表列序调整（2026-12-27，issue #10620）

- admin-web 全部列表页 / 列表面板的表格统一加 `list-table` class，由 `globals.css` 单一来源控制：表头与数据格全部左对齐（消除右对齐 / 居中导致的字段错位），列左右内边距统一收紧到 `0.5rem`。覆盖共享 `Table`（商品 / 客户 / 员工 / 知识库 / 审批 / 售后 / 采购 / 返工 / 发文 / 审计等）与原生列表表格（订单、财务、入库 / 出库、生产看板 / 计件 / 派单 / 余料 / 省料、库存台账 / 盘点、供应商、发运、质量检验、加工费 / 工序 / 加工项、选配目录、批量库存等）。打印单据、表单行、详情页 SKU 表、算料键值说明表保持原版式。
- 共享 `Table` 移除逐列 `align`（右 / 居中）旋钮，表头与数据格统一左对齐；`TableColumn` 不再暴露 `align`。
- 订单列表默认列序改为：订单号 / 收货人信息 / 采购商品 / 订单金额 / 下单时间 / 交付日期 / 订单状态 / 备注 / 制单人 / 操作；列偏好存储键升至 `migao.orders.columns.v3`，旧 v2 本机偏好重置为新默认。
- 判据：`list-table-style-guard.test.ts`、`Table.test.tsx`、`data-table.test.tsx`、`order-columns.test.ts`、`OrderTable.test.tsx`、`orders-column-settings.test.tsx`、`orders-key-column-geometry-guard.test.tsx`；用例 UI-193。

### Windows 终端登录页「登录」按钮不再被矮视口截断（2026-12-27，issue #10617）

- 1024×768 一体机的 WebView 可用高度约 649px；原 PAD 规格（输入框 64px / 主按钮 88px / 卡片大间距）把登录卡撑到 ~700px，按钮底部被截约 47px。新增 `wh5-login-card` 类与三档矮视口规则，只收紧登录卡间距/输入框/主按钮，保留全部登录字段与「企业员工登录」入口；125% / 150% 缩放后更矮的视口与登录失败文案出现时也完整显示。
- 判据：`report-h5/tests/worker-h5-audit-2026-12-27.test.mjs` 的 W20 源码回归；本机 Chromium 实测 1024×649（旧 bottom=696.4 / 新 534.6）、1024×510、819×510、683×417、390×844 均不溢出。
### 报价/快捷回复去掉「上门测量/量窗」不存在的服务话术（2026-12-27，issue #10613）

- 快捷回复（bmini + admin-web 同源）删除「预约量窗」「上门测量费用」，剩余尺寸/报价条目的分组改名「尺寸与报价」。
- C 端报价/知识提示词与 few-shot 示例去掉「到店测量」「专业师傅上门测量」，统一改为「最终以实际测量为准 / 按实际测量尺寸」。
- 报价卡继续保留「最终以实际测量为准」；判据：`seat-quick-replies.test.ts`、`quotation-card.test.tsx`、`test_prompt_snapshots.py`。

### 全列表页「操作」列按钮统一竖排（2026-12-27，issue #10612）

- admin-web 全部列表页 / 面板的「操作」列：多动作容器统一改为与订单列表一致的竖排（`flex flex-col items-start gap-1 whitespace-nowrap`，按钮逐条上下排列、不再横向并排）；覆盖审批、员工 / 工人档案、知识库（列表 / 缺口）、生产看板、计件工资、采购单、返工单、供应商、加工费组合、加工项面板、商品、仓位等，订单列表维持既有竖排。
- 单动作操作列（售后、入库单、发货单、盘点、记忆、质检、工序单价、选配目录、派单池、Playbook）仅一个按钮/链接，天然满足竖排，未额外套壳；动作集合、权限条件、点击行为与后端接口均未改动。
- 新增类级守卫 `list-action-vertical-guard.test.ts`：所有扫描到的「操作」列动作面必须在册；多动作容器必须含 `flex-col / items-start / gap-1 / whitespace-nowrap` 且不得横排；新增列表页漏改会红。
- 判据：`list-action-vertical-guard.test.ts`、`ProductTable.test.tsx`、`WorkerProfilesPanel.test.tsx`；用例 UI-192。

### 订单列表排版收紧 + 订单「作废」统一改为「关闭」（2026-12-27，issue #10610）

- 销售订单列表「订单号」字号改为与「货号」一致（`text-xs`），并收紧订单号列右留白（`pr-2`），减少该列占位。
- 「采购商品」列：商品名称单独一行，「货号」换行后紧跟货号值；加工项 / 单价 / 购买米数仍逐行展示。
- 订单相关用户可见文案「作废」统一改为「关闭」：列表/详情动作「作废订单」→「关闭订单」、详情「已作废 / 作废原因 / 作废时间 / 已作废，仅供查看」→「已关闭 / 关闭原因 / 关闭时间 / 已关闭，仅供查看」、关闭确认弹层、toast、操作日志动作、订单级后端校验文案；内部 `void` 字段 / 接口 / 方法名不变。管理员在订单详情页不再同时看到两枚「关闭订单」（管理员关闭入口替代普通关闭入口；非管理员仍可关闭待付款订单）。
- 订单列表操作「去发货页」→「去发货」。
- 判据：`OrderTable.test.tsx`、`orders-list-row-actions.test.tsx`、`orders-list-row-actions-danger.test.tsx`、`VoidOrderModal.test.tsx`、`order-detail.test.tsx`、`OrderVoidServiceTest`、`ReworkOrderServiceTest` 等；用例 UI-186 / OR-078。

### 工人端终端 H5 审计修复：质检原因可交、无码落地不误报、老 WebView 间距兜底、出库单电话折行、机台换班与 PAD 尺度（2026-12-27，issue #10604）

- **质检（P0）**：`GET /api/worker/quality/latest` 的 `reasons` 在 API 层被映射进页面状态 ⇒ 质检表单不再永远显示「问题类型读取中…」，开通 `inspect` 的工人可以点选问题类型并提交质检/复检。
- **扫码落地不再把页面路径当码**：`/b/report/`、`.html` 页面与 `?page=` 设备预设不再被当作码解析（登录后/无码打开首页不会出现假「订单不存在」）；`/s/<短码>`、`/w/<token>` 与 `?t=` 照旧。
- **老 WebView（Chrome 78/83 无 flex gap）**：补上 22 个漏兜底的 `display:flex + gap` 容器（`styles.css` 共 65 个 flex+gap 容器现全部有 `.no-flex-gap` 兜底；待出库/返工卡片、订单号/客户字段、质检/返工记录、出库单纸面 label/value 1mm、换行容器的行距等）；机台 body 窄屏改补 `margin-top`（不再错给 `margin-left` 把第二列左移）。新增静态类级守卫：新 flex+gap 容器漏兜底即红。
- **成品出库单电话不再截断**：共享标签行模型把 `customer_phone` 标为可折行（小程序端同步生效，标签行清单仍单一来源）；纸面电话全文上屏。
- **机台页**：报返工 4 个原因按钮在 1024/390 不再横向溢出（独立类允许换行，保留「完成/报返工」3 字不折行）；详情/计算器页头常驻「切换工人」；未登录/登录失效只给登录指引不再催重扫，网络失败给重试按钮，只有码本身无效才提示重扫；取整方式显示为「四舍五入 / 进位 / 去尾」（内部枚举不上屏）；深底加载占位改用机台色阶（对比度 6.4:1）。
- **手机报工页**：扫码指引按环境改真（通常自动报工；核对批次/选工序时点【报工】；终端壳写扫码枪、手机写微信/相机）；登录按钮提交中禁用并显示「登录中…」；质检/返工表单的补充说明在点问题类型、提交中、失败重绘后保留；精裁清单缺值原因从服务端商家指令包装成「请联系管理员在订单里补上…」；员工信息行「（工号 X）」整组不拆行。
- **计件 / 返工记录**：读取失败与返工 403 都补「重新读取」（同页重试）；期间按钮改为 `role=group`（不再假 tablist）；通知/错误带 `role=status`/`alert` 与 `aria-live`；报工详情与待出库列表补 `h1`；出库单内联预览改 `role=region`（不再声明 aria-modal）。
- **视觉**：出库单预览主打印按钮独占一行（390/320 文案不再折两行）；跨页入口/期间档位/问题类型 chip/机台 tab·chip·hit 补 `:active` 按下反馈；PAD（≥768）入口/记录/规格/计件/批次标签/员工入口等补齐远距离尺度（入口 ≥88px、正文 ≥20px）；正文级次要文字统一改用 `--wh5-ink-soft`（token 值不动）。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-audit-2026-12-27.test.mjs`（W1–W19 实例判据）、`worker-h5-flex-gap-guard.test.mjs`（flex+gap 类级守卫 + 判别力自证）、`worker-shared-shipment.test.mjs` / 机台与质检/返工/计件/出库既有判据同步；本机 Chromium 探针（390/360/320/1024）53 项几何/交互读数全绿。

### 手机端小程序（bmini）视觉与交互修复：对比度达标、触控区 ≥ 44 CSS px、缺失价格不印 ¥0.00、报价卡改为商家视角（2026-12-27，issue #10605）

- 渐变压白字：登录页主按钮 / 品牌头、改密主按钮、我的页头改用既有的深色品牌渐变 `$gradient-brand`（不再用 `primary → primary-light` 浅底）；`$text-tertiary` 只留给装饰性图标 / 箭头 / disabled，正常小字改 `$text-secondary`；浅底语义小字改用深一档 `#047857` / `#b45309`（token 值未改，PC 调色板同源不变）。
- 触控区统一到 ≥ 88 设计 px（≈ 44 CSS px）：聊天折叠键 / 新对话 / 删图角标 / 商品卡查看 / 规格 chip / 翻页 / 表单提交 / 保存图片 / 快捷回复、登录协议勾选行与协议链接、隐私弹窗「暂不同意」、管理面筛选 chip 与行内流转动作、整单裁剪勾选框 / 候选批次 / 输入框、库存修正原因 chip 与提交、数据页 / 坐席页 / 管理面 / 加工单详情的重试按钮；管理面补充按压态。
- 涉钱面：商品卡 / 商品表单列表 / 订单卡缺失价格不再回落 `0.00`，缺失显示「未定价」或不渲染；真 `0` 仍显示 `0.00`（0 与缺失分开）。
- 报价卡（issue #10605 M27 用户裁定）：去掉「最终以到店测量为准」这一不存在的服务话术（改「最终以实际测量为准」）；主按钮「确认下单」改商家视角「整理报价」，点击回传「整理这份报价」（保留把一句话发给黄金策的交互意图）。
- 关于我们版本号不再写死 `v1.0.0`：改由 `package.json` 的 version 经构建期 `TARO_APP_VERSION` 单一源注入（当前 `1.0.8`）。
- 授权缺失页内联样式迁入 `admin-surfaces.scss` 的 `.admin-grant-gate`（750 设计尺度）；待出库单 / 库存修正 / 本单裁剪补齐原生导航标题；工人首页特大字号页头不再折成三行；读面页「去报工」保留唯一主按钮（再扫 / 再查改描边），待出库单「出库完成」改警示描边、「收起」提高可发现性；入库核对步 6 个输入框补常驻标签（卷数 / 卷长 / 缸号 / 送货单号 / 备注 / 搜索货号）；库存修正选中原因 / 批次加 ✓ / 已选文字反馈；搜索占位去掉「模糊查询」。
- 判据：`frontend/bmini-app/tests/bmini-color-usage-guard.test.ts`、`ui-audit-visual-fixes.test.ts`、`worker-ui-audit-guard.test.ts`（M9 / M26 类级守卫）、`product-card.test.tsx`、`product-form-list.test.tsx`、`order-card.test.tsx`、`quotation-card.test.tsx`、`message-bubble.test.tsx`、`profile-page.test.tsx`、`mibao-access-gate.test.tsx`、`worker-inbound-page.test.tsx`、`worker-stock-page.test.tsx`、`worker-home-page.test.tsx`、`admin-*.test.tsx` 等。

### 手机端小程序（bmini）兼容性与状态修复：移除 flex gap、菜单加载期不先全开、返回不闪 loading、失败态可重试、整单裁剪 404 中文文案（2026-12-27，issue #10605）

- 旧终端兼容（Chrome 83 / WebView 78 不支持 flex gap）：`src/pages/**`、`src/components/**`、`src/styles/**` 的 flex `gap` 全部改为**显式子类选择器 margin**（grid gap 保留），覆盖工人报工 / 质检 / 计件 / 整单裁剪与管理面、聊天气泡 / 卡片 / 输入条；**不使用通配符 `*`**（真机 WeChat 编译 `.wxss` 不支持，会报 `编译 .wxss 文件错误`）；`worker-ui-audit-guard` 判据③从两个文件扩到全部页面 + 组件 + 全局样式，并新增判据⑧禁 `*` / `:is` / `:where` / `:has`。
- 失败态不再画成空 / 假事实：会话详情读取失败 / 404 显示明确提示 + 重试（不再「匿名客户 / 暂无消息」）；顾客档案失败不显示「新客户（未建档案）」；数据页待办与经营数据、坐席队列、四个管理面（售后 / 入库 / 计件 / 批量派单）的失败块都有独立「重试」按钮；加工单详情的工序进度 / 待开工分块各自可重试。
- 整单裁剪页 `/pages/worker/cut-batch/index?t=<失效/不匹配>`：404 / 410 改中文可行动文案（没找到这张加工单…），不再原样显示 `Request failed with status 404`；其它带状态码失败也不再透传英文。
- 数据页「今天要处理的事」默认只渲染前 8 条，其余折叠为「还有 N 件，查看全部」（头部数字仍取 `todo_total`）；阈值来源改为用户向表述（「按系统默认 4 小时判断」/「按历史用时判断」），去掉内部「兜底」说法。
- 批量派单超时告警按文案去重、默认只显示首条并给「共 N 条告警」，可展开全部（不再铺告警墙）。
- 售后工单类型中文化（退款 / 退货 / 换货 / 维修 / 投诉 / 其他，缺失 / 未知 ⇒「未填类型」），不再把 `refund` / `repair` 内部枚举印上屏。
- 工人端菜单：读取中（loading）不再先全开再收窄（真读失败才 fail-open，`inspect` 仍不 fail-open）；返工记录 / 我的计件 / 待出库单从别的页返回时保留旧列表后台刷新、首屏只发一次请求（不再闪「读取中…」）。
- 判据：`frontend/bmini-app/tests/worker-ui-audit-guard.test.ts`、`session-detail-states.test.tsx`、`cut-batch-error-copy.test.ts`、`cut-batch-page.test.tsx`、`dashboard-three-state.test.tsx`、`production-todo-overview.test.tsx`、`sessions-page.test.tsx`、`processing-order-detail-page.test.tsx`、`processing-order-detail-stuck.test.tsx`、`admin-after-sales.test.tsx`、`admin-inbound-post.test.tsx`、`admin-piecework.test.tsx`、`admin-pool-dispatch.test.tsx`、`worker-home-menu.test.tsx`、`worker-home-page.test.tsx`、`worker-menu-single-source.test.ts`、`worker-rework-page.test.tsx`、`worker-piecework-page.test.tsx`、`worker-shipment-orders-page.test.tsx` 等。

### 订单新建/详情与入库单占位文字对比度达标（2026-12-26，issue #10602）

- `DateField`（订单详情 / 新建订单页的交付日期）、新建订单页物流公司输入框与备注文本域、公共 SkuPicker 搜索框、入库单新建页备注文本域：placeholder 文字色未声明（浏览器默认 neutral-400，白底 2.54:1）或原为 `placeholder:text-neutral-400` 的，统一改为 `placeholder:text-neutral-600`（白底 ≥ 4.5:1）。
- 判据：`frontend/admin-web/tests/unit/components/DateField.test.tsx`、`frontend/admin-web/tests/unit/order-usability-guard.test.ts`（新增「带 placeholder 的 raw input/textarea 必须显式声明 placeholder 文本色」类级判据与注入自证）、`frontend/admin-web/tests/unit/components/SkuPicker.test.tsx`、`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`。

### 新建订单页移除用料推导过程文案（2026-12-26，issue #10600）

- 「用料与规格」标题右侧的「推导细节」整块移除：门幅推导细节（候选门幅 / 规则解 / 系统依据 / 手选说明）、用料公式 + 参数说明 + 算料口径深链、用料方案（加工类型 / 结论 / 逐项 / 依据 / 候选 / 拼接下游处置 / 冲突与降级文案）都不再渲染。
- 「改工艺参数」入口与其中的加工类型 / 打开方式 / 款式 / 用料公式、收起态摘要、系统识别（含接高 / 拼接的采纳与不采纳）、用料米数 / 单价 / 净尺寸输入、人工指定米数的「未跟随」告知与「恢复按公式计算」、落库 payload 与算料请求口径均保留不变。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx`（判据 4 / 4b / 9 / 10 / 17 / 22 / 33）、`orders-new-plan.test.tsx`、`orders-new-auto-features.test.tsx`、`orders-new-craft-calc.test.tsx`；切片 characterization golden 按预期行为重录（`orders-new-slice-characterization.golden.json`）。

### 订单列表字段/操作重整 + 详情交付日期前置（2026-12-26，issue #10594）

- 订单列表固定为 10 列，按用户指定顺序：订单号 / 收货人信息 / 采购商品 / 订单金额 / 下单时间 / 交付日期 / 制单人 / 备注 / 订单状态 / 操作；加急、打印、采购明细、实收款列下线。
- 收货人信息改为姓名 / 电话 / 地址三行；采购商品逐商品展示商品名称、货号、加工项、单价、购买米数；多商品逐条展示。
- 列表操作只保留按状态可执行的：收款（待付款）、去发货页（待发货）、查看详情、作废订单、处理退款、备注；去掉发货、关闭订单、确认收货（订单详情页保留），按钮继续竖排，备注仍最后；列表页移除行内发货与确认收货接线。
- 订单详情「加急 / 交付日期」模块：交付日期排在加急前面，「交付日期」标签与日期输入框同一行且标签在前；日期下限为订单创建日期（Asia/Shanghai 业务日），早于创建日期不落值。
- 列显示偏好默认序更新为上述 10 列，本地存储键升至 `migao.orders.columns.v2`（旧偏好作废）；8 个可自定义列，订单号 / 操作固定。
- 判据：`OrderTable.test.tsx`、`orders-list-row-actions.test.tsx`、`DateField.test.tsx`、`OrderUrgencyPanel.test.tsx`、`order-urgency.test.ts`、列偏好/几何/密度守卫；用例 UI-186 / OR-084 / PR-079 / UI-142 相关执行点同步。

### 命令面板不再被助手遮挡 + 主内容区不再被宽表撑出横向滚动（2026-12-26，issue #10564）

- 助手（生意管家）面板打开时按 ⌘K，命令面板现在显示在助手之上（命令面板整层 `z-[60]` → `z-[70]`）；助手打开 / 关闭两种状态下都能看到并操作命令面板，面板内「使用帮助」也可正常点击；关闭命令面板后助手保持原状。
- admin-web 主内容区 `<main>` 补 `min-w-0`、`relative`、`overflow-x-clip`，白色卡片补 `min-w-0`：订单页宽表里绝对定位的 `sr-only` 旁支不再把整页撑出横向滚动（此前 1440/390 实测 `documentElement.scrollWidth` 大于视口），表格仍在自身容器内横向滚动，纵向滚动不受影响。
- Modal 关闭图标按钮（X）保留独立可读名 `aria-label="关闭"` 并加稳定 `data-testid="modal-close"`；初始焦点、Tab 焦点陷阱、关闭后焦点返回触发元素沿用既有行为。
- 判据：`frontend/admin-web/tests/unit/components/CommandPalette.test.tsx`、`frontend/admin-web/tests/unit/components/Modal.test.tsx`、`frontend/admin-web/tests/unit/floating-assistant-safe-zone.test.ts`、`frontend/admin-web/tests/unit/shell-a11y-contract-guard.test.ts`。

### 订单列表长姓名不再撑破页面：姓名安全换行、宽表只在表格内横向滚动（2026-12-26，issue #10565）

- 验收复核发现：F20 首修把收货人姓名锁成 `whitespace-nowrap`，长姓名把「加急 / 打印 / 采购商品」等列压叠，订单页在 1440 / 390 视口出现页面级横向溢出（整页宽 1599 / 1193 > 视口）。
- 收货人信息：姓名改为 `whitespace-normal break-words`（按 token 安全换行，长姓名不再锁死一行）；电话保持 `whitespace-nowrap`（号码不被折断）；地址保持 `break-words`；全部信息保留（不截断 / 不省略）。
- 页面隔离：订单页根 / 表格卡片 / 加载骨架 / 表格滚动容器补 `min-w-0` 约束（配合壳层 layout 的 min-w-0），宽表只在 `orders-table-scroll` 内横向滚动，不撑宽页面；页面不靠 `overflow-hidden` 裁剪溢出。
- F14 守卫同步 #10593 纵向操作列（`flex-col gap-1`）：仍保留 40px 高命中区（`min-h-10`）与左右各 2px 侧区（`px-0.5 -mx-0.5`）；行密度（纵向动作可能抬高行高）**登记为观察项**，jsdom 无法量化，不宣称无回退。
- 判据：`frontend/admin-web/tests/unit/pages/orders-long-name-overflow.test.tsx`、`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`（真实长姓名回归）、`frontend/admin-web/tests/unit/orders-list-defect-guards.test.ts`（F20 页面 min-w-0 链 + 姓名 nowrap 反回流 + F14 纵向布局守卫）。用例 UI-186 / UI-165 / UI-175。

### 订单列表操作列纵向排列：去掉关闭订单，备注固定最后（2026-12-26，issue #10591）

- 订单列表操作列移除「关闭订单」按钮（订单详情页仍保留关闭订单能力）；列表页不再需要的关闭订单弹窗/接线一并清理。
- 剩余动作（主行动 + 查看详情 / 作废订单 / 处理退款 / 去发货页 / 备注）改为纵向排列，「备注」固定排在最后；仍保持逐条平铺、不折叠。
- 判据：`frontend/admin-web/tests/unit/pages/orders-list-row-actions.test.tsx`（关闭订单不出现、纵向 `flex-col`、备注最后）、`frontend/admin-web/tests/unit/orders-list-density-guard.test.ts`、`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`。

### 订单列表表头降高 + 操作列收窄（2026-12-26，issue #10587）

- 「采购明细」表头说明文字（名称:单价×数量+加工费）改为悬停 `title` + `sr-only`，表头恢复单行；实测表头行高 **63px → 45px**，与商品列表表头一致。
- 行内动作间距由 `gap-3` 收到 `gap-1`（与商品列表同款），操作格横向内边距收一档；实测操作列宽 **308.5px → 272.5px**，表格总宽 1979 → 1943。
- 业务动作集合、列集合/列序、权限、行点击与数据口径均未改动。
- 判据：`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`、`frontend/admin-web/tests/unit/orders-list-density-guard.test.ts`（用例 UI-020 / UI-186）。

### 去掉全站「右滑退出当前页面」（2026-12-26，issue #10577）

- admin-web 全站根滚动容器（`html` / `body`）设置 `overscroll-behavior-x: none`：不再把横向 overscroll 当作浏览器历史导航；Mac 触控板两指右滑、触摸设备横滑都不会退出当前页面。
- 只收横向 overscroll，不改 `overflow` / `touch-action`；列表卡片与容器自身的横向滚动照常。
- 判据：`frontend/admin-web/tests/unit/no-swipe-back-guard.test.ts`；用例 UI-191。

### 操作日志归入组织管理 + 列表页统一 20 条分页/自然滚动/表头/行点击（2026-12-26，issue #10561）

- 菜单：操作日志从「企业基础设置」页内入口摘出，作为「组织管理」下的二级菜单（权限码 `system:manage`，仅管理员可见）；路径仍为 `/settings/audit-logs`（旧深链不失效），侧边栏三源（前端 / MenuController / AuthService）与面包屑同批更新。
- 操作日志：列表固定为「时间 / 操作人 / 动作 / 结果 / 操作详情 / IP」六列；操作详情改为业务化中文句子（谁对哪个菜单下的哪个功能模块做了什么动作），不展示方法签名、机器枚举或 JSON；筛选器的资源类型改为业务化的「功能模块」下拉。
- 所有列表页去掉「固定高度 + 内部上下滚动」，恢复页面自然滚动；当前页固定展示 20 条，超出翻页查看（统一 `LIST_PAGE_SIZE = 20`，移除每页条数切换器）。原一屏定高的布局名单只保留在线接待。
- 所有列表页表头统一左对齐、`text-sm` / 600 字重 / `neutral-600` / `neutral-50` 底 / 不换行；行操作区统一左对齐并收口到共享 `RowActionLink` 原语。
- 列表行点击增加滑动/拖拽守卫：仅真正的单击触发行跳转（销售订单、商品、客户、出库单、售后工单），横向滑动/拖拽不再误跳详情；订单仍只通过点击行或「查看详情」进入详情。
- 判据：`frontend/admin-web/tests/unit/lib/audit-text.test.ts`、`tests/unit/pages/audit-logs-business-view.test.tsx`、`tests/unit/list-pages-unification-guard.test.ts`、`tests/unit/components/Table.test.tsx`、`tests/unit/components/OrderTable.test.tsx`、`tests/unit/row-action-link-single-source-guard.test.ts`；Python 菜单/RBAC 守卫同批更新（`test_menu_three_sources_are_isomorphic.py` 等）。

### 订单详情与新建订单可用性修复（2026-12-26，issue #10563）

- 订单详情：支付进度第 1 步未付款时显示「待付款」（仅 `paidAt` 存在 / 已过付款档才标「已付款」）；状态标签统一走列表同源（「待付款」不再写作「待买家付款」）；移除页内重复面包屑；「保存」「去生产明细」「去批量派单」降为次要按钮，一屏只保留下一步订单动作一个 primary。
- 390 窄屏：费用明细行改为上下堆叠、金额列仅 `sm+` 单行；作业单状态时间线可换行、步骤胶囊不竖排。
- 新建订单：未保存保护（`beforeunload` + 取消/返回确认）与按租户 / 编辑单隔离的 sessionStorage 草稿（重进可恢复、提交成功清除）；「选择客户」降为次要按钮；交付日期改用共享 `DateField`（固定 `YYYY-MM-DD` 展示、内部值 ISO、可清空）；加急 / 外发开关标签可点且点击区 ≥44px；空表单不再假报「共 1 个商品」/「合计 ¥0.00」。
- 共享识别组件（建品 / 建单两页共用）：选图后的「生成」按钮由 primary 降为 secondary（页面级唯一 primary 留给「提交并上架」/「提交订单」）；已选草稿摘要与补充说明输入框占位文字改用达 AA 的 `neutral-600`（不改 token）。
- 浅底信息性文字对比度：订单详情 / 新建订单相关文件的中性 400/500、红 500、琥珀 600 文本色改为达 AA 4.5:1 的色阶（不改 token 值）。
- 判据：`frontend/admin-web/tests/unit/order-usability-guard.test.ts`、`pages/orders-new-usability.test.tsx`、`components/DateField.test.tsx`、`OrderProgressSteps.test.tsx`、`OrderFeeBreakdown.test.tsx`、`OrderUrgencyPanel.test.tsx`、`ProcessingOrderBlock.test.tsx`、`pages/order-detail.test.tsx`；`orders-new-slice-characterization.golden.json` 已按预期行为变化重录。

### 销售订单列表：含加工分类独立开关、叠加筛选显式可见、行内动作与收货人信息更易读（2026-12-26，issue #10565）

- 状态 tab 只保留生命周期状态（全部 / 待付款 / 待发货 / 已发货 / 已完成 / 已关闭 / 退款/售后）；「含加工订单」改为独立胶囊开关（`aria-pressed`，可按下 / 移除）。看板深链 `?category=含加工订单&status=待发货` 仍兼容：状态落到 tab、含加工落到开关，请求参数仍是 `hasProcessing=true` + `status=confirmed,producing`。
- 叠加筛选不再隐藏：筛选区新增「当前筛选」组合条 —— 生命周期状态是可移除 chip（`移除状态筛选`）、含加工是独立 chip、条数复用列表响应 `total`（未新增后端接口）、提供「清除筛选」；收起态摘要同时点名当前状态与「含加工订单」。
- 行内动作：「作废订单」改用 danger 红字并在其前加分隔线；主行动与其余动作之间加分隔线；行内动作（含主行动）命中区提升到 ≥40px 高（`RowActionLink` 新增 opt-in `hitArea="comfortable"` 变体，其它列表页默认观感不变）。
- 收货人信息拆成「姓名 / 电话 / 地址」三个带标签的独立行：姓名、电话不折断 token，地址自然换行；全部信息保留（缺值用「—」），行高不再被任意断行撑高。
- 浅色面上的信息性小字（空态 / 加载态、未打印、货号、占位符、分页计数、确认弹窗说明等）由 neutral-400/500 提到 neutral-600；装饰图标与禁用态保留原色（不改设计 token 基线值）。行内动作的 danger tone 由 `text-red-500 hover:text-red-600` 提到 `text-red-600 hover:text-red-700`（白底 4.83:1 / 亚麻底 4.52:1），订单「作废订单」与加工项「删除」/ 商品「下架·删除」等既有消费点随同一变体一起加深。
- 判据：`frontend/admin-web/tests/unit/pages/orders-status-combination.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-list-row-actions-danger.test.tsx`、`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`（F20 组）、`frontend/admin-web/tests/unit/components/RowActionLink.test.tsx`（hitArea 变体）、`frontend/admin-web/tests/unit/orders-list-defect-guards.test.ts`（类级守卫）。用例 UI-001 / UI-073 / UI-130 / UI-142 / UI-165 / UI-175 / UI-186 / OR-001 / OR-078。

### 经营看板：含加工占比带分母、数据新鲜度可见、状态叫法统一、信息文字对比度达标（2026-12-26，issue #10566）

- 「今日经营」速览句的含加工占比改为显式带分母（如「待发货 42 单中 40 单含加工（95%）」），不再把待发货积压比例拼成无分母的「含加工订单占 95%」；含加工数 / 待发货数读到 null 或非有限值时不输出该片段。
- 数据更新时间从 PageHeader 视觉隐藏的副标题挪到「刷新」按钮旁**可见**展示（同页仍只一处、完整格式）；未加载显示「加载中…」，本次全挂显示「—（本次未能取到数据）」，不把尝试时刻印成新鲜度。
- 待处理卡标题「待支付订单」统一为「待付款订单」（与 `OrderStatusLabels` / 状态标签 / 列表 tab 同词）；计数与下钻 URL 不变。
- 「含加工待发货」卡副标题由悬空的「其中」改为自解释的「待发货 8 单中 3 单含加工」（计数读不到时退回「待发货中含加工」）；计数与下钻 URL 不变。
- 看板页面与 dashboard 组件的浅色底信息性文字由 `neutral-400/500`、`red-500`、`amber-600` 改为 `neutral-600`、`red-600`、`amber-700`；装饰性图标保留低对比度色阶，不改 token 基线值。
- 判据：`frontend/admin-web/tests/unit/components/TodayOverviewBar.test.tsx`、`frontend/admin-web/tests/unit/components/DailyBusinessCard.test.tsx`、`frontend/admin-web/tests/unit/pages/dashboard.test.tsx`；类级元守卫 `frontend/admin-web/tests/unit/dashboard-contrast-guard.test.tsx`、`frontend/admin-web/tests/unit/dashboard-copy-guards.test.ts`。

### 共享 UI 原语浅色面信息文字对比度达标（2026-12-26，issue #10570）

- SearchPanel / FormPanel / EmptyState / Table / Loading / Pagination / FileUpload / DecimalInput / TreeCheckbox 的说明、hint、label、空态与加载态、收起态摘要及 placeholder 等浅色面信息性文字由 `neutral-400/500` 提到 `neutral-600`（白底 4.89:1 / 亚麻底 4.57:1）；DecimalInput 必填星号 `red-500` → `red-600`。
- 装饰性图标、禁用态与深色底保留；未改设计 token 基线值。
- 判据：`frontend/admin-web/tests/unit/shared-ui-contrast-guard.test.tsx`、`tests/unit/components/EmptyState.test.ts`、`tests/unit/components/Loading.test.ts`。

### 壳层与共享原语补齐可访问性：订单子路由面包屑、表单关联、登录错误公告、帮助入口、弹窗/命令面板焦点（2026-12-26，issue #10564）

- 订单面包屑（F6）：`/orders/new` → 新增订单、`/orders/[id]/edit` → 修改订单、`/orders/[id]` → 订单详情，前两级仍为「订单/商品 / 销售订单」；PageHeader 仍为 sr-only，不恢复可见页面标题。
- 共享表单原语（F8）：`Input` / `Select` 用 `useId` 生成稳定 id，label 经 `htmlFor` 绑定控件，错误经 `aria-invalid` / `aria-describedby` 关联（调用方传入的 id / aria-describedby 保留并合并）；必填星号标为装饰（`aria-hidden`）；`Input` placeholder 改 `neutral-600`。
- 登录页（F21）：服务端登录错误用 `role="alert"` 公告，验证码发送失败同样 `role="alert"` 并聚焦；字段错误关联 `aria-invalid` / `aria-describedby`；提交失败后焦点移到首个无效字段（服务端错误则移到错误横幅）。
- 壳层帮助入口（F23）：右上角用户菜单与 ⌘K 命令面板各加「使用帮助」，打开既有「生意管家」助手（不新建帮助页/路由，不改 RBAC 菜单数据）。
- 弹窗与命令面板（F26）：共用 `useFocusTrap`（打开初始焦点、Tab 焦点陷阱、关闭后焦点返回触发元素）；`Modal` 关闭按钮 `aria-label="关闭"`、X 图标 `aria-hidden`、遮罩改 button、有标题时 `aria-labelledby`；命令面板键位处理提到对话框层（焦点在结果项也生效）、遮罩改 button、输入框 combobox + 结果 listbox + `aria-activedescendant`、无结果 `role="status"`、输入框/结果项补 focus-visible 焦点环。
- 对比度（F9 所属文件）：登录页、Header 面包屑 / 用户菜单、CommandPalette、Input placeholder 的浅色面信息性文字改用 ≥ `neutral-600`（实际底色上 ≥4.5:1；登录页渐变背景上的副标题/页脚与 neutral-100 上的 tab 文字用 `neutral-700`，red-50 底上的错误横幅用 `red-700`）；未改 `tailwind.config.ts` 的 token 基线值。
- F24 核实（no-op）：侧边栏组标题（32px + 组图标 + chevron + 计数 + `aria-expanded`）与直达一级项（36px + 无 chevron + `aria-current`）本已有区分；菜单组名 / 顶级项数量是 RBAC 单源，未重命名、未减少；该轮未改菜单数据与 `Sidebar.tsx` 的菜单渲染。
- 侧边栏「待接待」未读角标（F9 收尾）：白字红底由 `red-500`（3.76:1）改 `red-600`（4.83:1，AA），只改徽标底色（不涉及菜单数据 / 名称 / 区分）。
- 判据：`frontend/admin-web/tests/unit/components/Header.test.tsx`、`Input.test.tsx`、`Select.test.tsx`、`Modal.test.tsx`、`CommandPalette.test.tsx`、`Sidebar.test.tsx`、`frontend/admin-web/tests/unit/pages/login.test.tsx`、`frontend/admin-web/tests/unit/light-surface-contrast-guard.test.tsx`（类级对比度守卫）、`frontend/admin-web/tests/unit/shell-a11y-contract-guard.test.ts`（类级 a11y 契约守卫）。

### 销售单打印改回与其它单据相同的浏览器打印框（2026-12-26，issue #10567）

- 点销售单「打印」直接触发浏览器打印对话框（与报价单 / 加工单 / 水洗唛一致），不再先在新标签页打开 PDF 预览；移除 PDF 通道（`printSalesPdf` / `lib/pdf-print.ts`）与两段式提示。
- 销售单纸型选择保留：针式连续纸 241×140（默认）/ A4 随当前选择生成 `@page`；页级 `SalesDoc` 打印实例恢复挂载，按 `print-doc` / `data-print-target` 隔离，一次只出所选那一份。
- 判据：`frontend/admin-web/tests/unit/components/SalesDoc.test.tsx`、`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`、`frontend/admin-web/tests/unit/components/PrintDocPreview.test.tsx`、`tests/unit_ci_workflows/test_sales_print_browser_channel.py`、`tests/unit_ci_workflows/test_sales_print_media_choice.py`、`tests/e2e/specs/orders/print-preview.spec.ts`。

### 打印字段把加工单与面料单拆成两个独立单据（2026-12-26，issue #10554）

- 打印设置 → 打印字段的标签由「加工单 / 面料单」拆为「加工单」「面料单」两个独立标签：各自勾选、各自保存、互不影响。
- 纸面按作业单两型读取各自配置：成品帘加工单读 processing 配置，面料单（outbound）读 fabric 配置；默认字段集沿用现有两型共同的一套，未配置时仍走平衡默认。
- 存量仅保存了 processing 配置的租户：加工单继续按该配置，面料单回落平衡默认。
- 判据：`frontend/admin-web/tests/unit/lib/print-fields.test.ts`、`frontend/admin-web/tests/unit/components/PrintFieldsPanel.test.tsx`、`frontend/admin-web/tests/unit/components/PrintFieldsGating.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/controller/PrintFieldsControllerTest.java`。

### 新增订单的三组表单控件同行对齐并去掉冗余小字（2026-12-26，issue #10550）

- 「加急 / 交付日期」卡片：加急、外发加工、交付日期三控件在宽屏同一行且垂直居中；删除控件下方的三段说明小字（保留控件标签）。
- 费用明细抽屉：移除与「收款方式」字段重复的「收款信息」小标题；收款方式下拉与备注输入框（银行转账 / 其他）改为宽屏并排、窄屏上下排。
- 资金与落库口径不变：加急 / 外发缺省不勾、交付日期默认业务日 +7 天、清空发空串。
- 判据：`frontend/admin-web/tests/unit/pages/orders-urgency.test.tsx`（三控件同栅格垂直居中、卡片内无 text-xs 小字、收款信息小标题不再渲染）· `frontend/admin-web/tests/unit/components/PaymentMethodField.test.tsx`（下拉与备注框同一行容器）· `orders-new-slice-characterization.golden.json` 已按预期变化重录。

### 打印预览的联合打印只留一个主按钮（2026-12-26，issue #10557）

- 联合打印面板打开时，「开始联合打印」挪到页脚「打印」的位置，同一个页脚里不再出现普通「打印」；非联合打印（未打开面板）才显示「打印」，进行中仍是「结束 / 打印这一张」。
- 顶部联合打印面板只留标题/说明、已选读数、「全选」与「取消」，不再放主按钮。
- 判据：`frontend/admin-web/tests/unit/components/PrintDocPreview.test.tsx` 的 ⓪b / ③b / ③c / ③d；用例 OR-072。

### 新增入库单等页面的 SKU 选择器按容器宽度自适应（2026-12-26，issue #10551）

- 公共 `SkuPicker` 的「搜商品 / 勾 SKU」由视口断点改为容器查询：所在栏位够宽（≥560px）才并排两栏；窄栏（新增入库单右栏在 1280~1800px 视口下）改为上下堆叠，不再把商品名与库存文字挤成一字一行；1920 宽屏维持并排。
- 堆叠时列表高度同步收紧，1440×700 默认态仍保持一屏（1280×720 存量 17px 溢出见 #10552）。
- 判据：`frontend/admin-web/tests/unit/components/SkuPicker.test.tsx`（容器查询 class 守卫）、`tests/e2e/specs/warehouse/inbound-new-responsive.spec.ts`（1280×720 / 1440×700 两块堆叠且每块 >300px、1920 并排每块 ≥250px）；用例 UI-161。

### 打印字段「恢复推荐」回到未配置默认（2026-12-25，issue #10536）

- 打印设置里点击「恢复推荐（平衡）」时，删除当前单据的自定义覆盖，而不是把默认字段显式保存成新的自定义配置；以后默认字段调整可继续跟随。其它单据的自定义配置不受影响。
- 判据：`frontend/admin-web/tests/unit/components/PrintFieldsPanel.test.tsx`（恢复推荐不保存当前单据 key、保留其它单据配置）；测试环境实测待合并部署后补。

### 所有水洗唛底部额外增加 1cm 空白（2026-12-25，issue #10534）

- 按用户裁定（纸长同时 +10mm）：常规水洗唛 50×140mm → **50×150mm**（顶部 15mm 不变，底部净空 15→25mm）；专属唛（余料带回/绑带）50×110mm → **50×120mm**（顶部 8mm 不变，底部净空 8→18mm）。内容、字号、行数不变。
- 系统打印 @page / 容器高度、直连画布 `dotGeometry`、打印预览纸框统一取新纸长；介质历史 id `label-50x140` / `label-50x110-option` 保留兼容既有打印任务。
- 判据：`wash-label-metrics.test.ts`（新增底部 1cm 断言）、`wash-label.test.ts`、`render.test.ts`、`print-media.test.ts`、`TaskCardPrint.test.tsx`、`PrintDocPreview.test.tsx`；几何守卫与介质矩阵守卫复算通过。

### 绑带默认种子收敛回布/纱族（2026-12-25，issue #10532）

- 修正 #10531：默认的唯一「绑带」由既有 `布绑带` / `纱绑带` 族承载（UI 仍是一个「绑带」选项，落库键按帘种派生）；不再种悬空的 `绑带` 行。
- 存量租户由 V272 启用布/纱族并配置自动费（10 元/套、按开数、0.2m/只、阈值 2.4m），默认隐藏 V269 的内置新式/老式；客户可自行启用或新增。
- 新租户只种既有布/纱族；新式/老式不默认种入。路由按 `绑带-布` / `绑带-纱` 工序补齐布帘/纱帘，不再从 legacy 规则反推（修复新租户纱帘缺规则）。
- 自动费行名称取目录组展示名（「绑带」），避免使用旧布/纱落库键；V271 产生的悬空行/规则由 V272 清理（只认确定性 id）。
- 判据：`ProductionOptionCatalogServiceTest#ensureBuiltinCatalogSeedsDefaults` / `#ensureBuiltinCatalogSeedsBothTiebackPositions`；`tieback-auto-fee.test.ts`；`MigrationRunnerLiveChainRealDbTest`；用例 OR-087。

### 默认种子只保留一个通用「绑带」（2026-12-25，issue #10530）

- 按用户裁定：默认种子只种一个 `绑带` 选项（自动加工费 10 元/套、按开数、0.2m/只、阈值 2.4m）；`新式绑带` / `老式绑带` 不再默认种入，客户需要时在特殊选项面板自行启用/新增/修改。
- 新租户 `ensureBuiltinCatalog` 只补 `绑带`；存量租户由 V271 补通用项、默认隐藏 V269 的内置新式/老式（行与历史规则保留）。
- `TIEBACK_OPTION_NAMES` 仍识别通用/新式/老式，客户自定义风格仍能走自动费；V271 为通用项补布帘/纱帘 `绑带-布/绑带-纱` 路由规则。
- 判据：`ProductionOptionCatalogServiceTest#ensureBuiltinCatalogSeedsDefaults` / `#ensureBuiltinCatalogKeepsExistingConfig`；`MigrationRunnerLiveChainRealDbTest`（V271 真 PG 迁移链）。

### 自建卖布单的作业单落库保留 order_kind=outbound（2026-12-25，issue #10528）

- 修复自定义 INSERT `ProcessingOrderMapper#insertIgnoreProcessingNoConflict` 的显式列清单漏掉 `order_kind`：卖布单生成时实体已判定 `outbound`，但落库走了 DB 默认值 `processing`，导致 `/s/b/` 批量裁剪读面按成品帘返回 0 条裁剪工序。
- 判据：`ProcessingOrderMapperTest#insertIgnoreProcessingNoConflict_includesOrderKind`、`#allCustomProcessingOrderInsertsIncludeOrderKind`；关联 #10498。

### 成品帘与专属件同套同部位可同时入成品仓（2026-12-25，issue #10525）

- 修复测试库残留“不含 `piece_kind`”的旧唯一索引导致主件先入后专属件 409、专属件先入后主件 `finished_inbound_error` 的 P1：新增补偿迁移 V270，按谓词清理 `finished_goods_stock` 上含 `order_item_id` 且不含 `piece_kind` 的唯一索引（保留 legacy `set_id IS NULL` 索引），并确保 V260 的 part/option 两条部分唯一索引为终态。
- 判据：`V270__repair_finished_goods_piece_unique_indexes.sql`、`tests/unit_ci_workflows/test_finished_goods_piece_index_repair.py`；用例 OR-090。

### 接高布带改单回填 / 多门幅自动选择 / 主布归零恢复（2026-12-25，issue #10518 / #10519 / #10520）

- 改单回填显式「定高买宽」时，接高布带加工项仍然生效：人工覆盖分支不再丢掉 `join_band_requested`，2.8/3.2 等门幅可回填出正确额外用料。
- 勾选接高布带时，门幅规则不再把默认档当成人工覆盖，规则切到满足 `净窗高 − 门幅 ≤ 6cm` 的最小门幅；手选 2.8 保持 2.8、不会静默回到 3.2；未勾选接高布带时的默认几何裁决不变。
- 改单回填时接高布带手改额外用料（如 0.6m）在算料返回前不会被清掉；回填值、恢复图标与加工费行保持一致。
- 主布清空/填 0 时恢复引擎自动基础 T：输入显示值、总用料计算值与后续落库值重新一致，不再回落读上次手改后的快照。
- 判据：`test_curtain_calc_derive_plan.py`、`test_production/test_craft_calc.py`、`extra-material.test.ts`、`orders-new-edit.test.tsx`、`orders-new-plan.test.tsx`。

### 主布可编辑的组合用料条（2026-12-25，issue #10516）

- 有额外用料时，`用料米数` 改为组合输入条：`主布 [可改] 米 + 加工 [接高布带 / 绑带 可改] 米 = 总 [只读] 米`；总用料仍由主布 + 加工派生，不能直接改。
- 主布手改值随快照落库（`baseOverridden`），改单可按手改恢复；无额外用料时仍是原来可编辑的 `用料米数`。
- 订单行去掉「自动 / 加料 / 余料」字样与徽标；手改额外用料后只显示恢复图标，提示「恢复系统值」；文案改为「主布 / 加工 / 总」。
- 费用明细的绑带额外料行改为更直观的 `绑带料（加 0.4 米）`。
- 判据：`extra-material.test.ts`、`LineItemBlock.test.tsx`、`orders-new-plan.test.tsx`、`order-edit-prefill.test.ts`、`calc.test.ts`、`fabric-extra-display.test.ts`、`OrderFeeBreakdown.test.tsx`；用例 OR-089。

### 订单详情「商品明细」与「作业单」同版式：宽屏主从 + 工艺规格多列 + 单商品明细卡（2026-12-25，issue #10511）

- 「商品明细」不再用 8 列表格：宽屏左侧商品摘要列表 + 右侧当前选中商品完整明细（吸顶、内部滚动），窄屏摘要行 + 选中行后展开明细；明细 DOM 只有当前选中项一份。
- 单商品直接显示完整明细卡（与作业单区块单商品形态一致）；明细内展示品名/颜色、属性行（货号/方式/门幅/宽/高/数量）、工艺规格多列网格（算料公式/特殊选项跨满行）、部位备注、安装位置、单价/数量/金额，多行同商品另显示商品合计。
- 工艺规格网格抽成 `CraftFieldGrid`，商品明细与作业单共用同一份渲染；费用明细、纸面单据、金额口径不变。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`、`OrderDetailCraftSpec.test.tsx`、`ProcessingOrderBlock.test.tsx`、`tests/e2e/specs/orders/order-detail-regions.spec.ts`。

### 额外用料统一表达：总用料只读、操作员只改各工艺额外用料（2026-12-25，issue #10510）

- 订单行存在接高布带 / 绑带等额外用料时，「用料米数」改为只读派生值：`总用料 = 基础 T + Σ 各工艺额外用料`；操作员只能改各自的额外用料字段，不能直接改总用料。
- 接高布带：加工费行数量即额外用料米数，改行数量或「接高布带另加用料（米）」字段双向同步；绑带：加工费行数量=开数保持只读，额外用料走「绑带额外用料（米）」字段；填 0 是合法手改值（绑带即余料），「恢复自动」清掉手改。
- 额外用料区只在命中时出现（自动额外 > 0 或手改过；自动 0 且未手改不常驻），改为紧凑内联行：工艺名 + 右对齐数字输入 + 米 + 模式徽标 + 自动/恢复自动，沿用页面既有详情条样式。
- 自动值 / 覆盖值随快照落库（`autoExtraMeters` / `extraOverridden`），改单只有手改过的行才恢复覆盖值；取消勾选工艺会清掉对应覆盖值。
- 接高布带 / 绑带统一注册在 `EXTRA_MATERIAL_KINDS`，后续涉及额外用料的工艺复用同一套「额外用料」区、总用料派生、费用明细与纸面展示。
- 判据：`extra-material.test.ts`、`tieback-auto-fee.test.ts`、`calc.test.ts`、`order-edit-prefill.test.ts`、`LineItemBlock.test.tsx`、`orders-new-plan.test.tsx`；用例 OR-088。

### 新式/老式绑带自动加工费与按窗高自动加料（2026-12-25，issue #10507）

- 特殊选项改为「新式绑带 / 老式绑带」二选一（同组互斥）；旧「布绑带 / 纱绑带」新单隐藏，历史订单与旧规则继续兼容。
- 选择绑带风格后自动带一条自定义加工费行：`风格名 / 套 / 数量=开数 / 单价=企业设置自动费单价`（默认 10 元/套）；企业设置 → 特殊选项可配置自动费与加料规则；服务端按 `autoFeeOptionKeys` 跳过该选项原对客价，避免重复收费。
- 窗高 ≥ 2.4 米时每只绑带自动加 0.2 米面料：`fabric_meters` 与订单数量并入额外用料，`processing_meters` 仍为基础 T；与接高布带并存时两者额外用料叠加。
- 费用明细按套显示「其中：接高布带料 / 绑带料［已含在主布行］」拆分行，不重复参与合计；水洗唛用料行区分布带/绑带额外米数，特殊选项显示 `-余料 / -加料`；加工单 / 销售单 / 报价单增加对应附加行。
- 判据：`ProductionOptionCatalogServiceTest`、`ProcessingFeeCalculatorTest`、`tieback-auto-fee.test.ts`、`fabric-extra-display.test.ts`、`wash-label-content.test.ts`、`calc.test.ts`、`OrderExtraOptions.catalog.test.tsx`、`OptionCatalogPanel.test.tsx`；用例 OR-087。

### 接高布带工艺（15cm 布带）落地（2026-12-24，issue #10490）

- 新增可手选加工项「接高布带」（单位：片；迁移 V267 为存量租户补种）；勾选后系统按当前/所选 SKU 门幅在候选门幅中取满足 `净窗高 − 门幅 ≤ 6cm` 且单幅装不下的**最小**门幅，自动重算；取消勾选回到默认的合适门幅。
- 高度条数固定 1 条 15cm；裁剪片数 `N = ceil(T / D)`；布带另加面料 `N × 0.15` 米，面料米数 = `T + N × 0.15`（进位）；主加工费米数仍为 `T`（用于加工费组合价 × T），不因布带另加米数而多收主加工费。
- 「接高布带」进入加工费组合键；额外费用走现有「自定义加工费」行：勾选后自动带出名称=接高布带、单位=米、数量=布带另加米数、单价留空可改（也可由商家自定义组合定义）。接高布带不插工序、不派生拼接。
- 订单详情显示 `接高布带 1 条 15cm · N 片 · 布带 +N×0.15 米`，并分别展示面料米数与加工费米数；水洗唛用料追加 `（布带0.75米）`；报价单 / 销售单 / 加工单 A4 追加 `接高布带: 0.75米` 明细行。
- 接高布带的触发阈值（净窗高 − 门幅）做成租户级算料口径配置 `join_band_max_gap`（默认 0.06 米，0 允许、负数拒绝），「企业基础设置 → 算料口径」可改；改它只影响接高布带成立与否，不改变接宽上限。
- 接高（人工自定义高度）不再受 0.1 米上限约束；接宽仍保持 0.1 米上限；接高布带不使用手工接高，也不改写接高字段。
- 判据：`test_curtain_calc_join_height_unified.py`、`test_curtain_calc_derive_plan.py`、`test_curtain_calc_fabric_plan.py`、`test_craft_calc.py`、`test_door_width_plan_endpoint.py`、`frontend/admin-web/tests/unit/lib/order-create/calc.test.ts`、`craft-calc-request.test.ts`、`craft-display.test.ts`、`wash-label-content.test.ts`、`orders-new-plan.test.tsx`、`ProcessingItemSeedServiceTest`、`NewTenantOnboardingCategoryRealDbTest`；用例 CH-042 / OR-032 / OR-034 / OR-036 / OR-040 / OR-052 / MC-243 / PP-011 / OB-007。

### 工人端质检写请求增加幂等保护（2026-12-24，issue #10328）

- `POST /api/worker/quality/inspections` 接收 `X-Client-Request-Id`，按租户 + 工人 + 端点做 claim/replay；弱网下同一次提交重试回放首次结果，不新增质检单、不重复联动计件。
- 工人端 H5 质检表单（记返工 / 复检通过）发送幂等键并把未确认提交落盘：同输入重试复用同一个键，服务端答复或成功后清键，输入变化换新键；共用设备不跨工人复用。
- 判据：`QualityCheckIdempotencyTest`、`WorkerQualityControllerTest`、`WorkerQualityControllerTest#pendingReworkBlocksBlindRepeat`、`frontend/bmini-app/report-h5/tests/worker-h5-quality-idempotency.test.mjs`、`worker-h5-api.test.mjs`；用例 PG-082 / PG-083 / PG-099。


### 面料单可扫码报工计件，条件规则下线售卖方式与布料入口（2026-12-24，issue #10397）

- 面料单（散剪）A4 纸面印整单裁剪码 `/s/b/<加工单短码>`，扫码进入本单裁剪页；面料单只有一道「裁剪」，报满即完工并计件，无成品套帘时以虚拟 1 套展示。
- 条件规则「什么时候」去掉「售卖方式」，部位下拉不再提供「布料」；后端拒收这两类新规则（422），存量规则读面保留并标「已退场，不再生效」；路线模板 / 工序格里的「布料」仍可照常使用。
- 删除旧 `/o/` 加工单短链及其微信/nginx 配置与探针，统一走 `/s/` 短链。
- 判据：`ProductionCutBatchServiceTest`、`ProductionRoutingCommandServiceOptionCreateTest`、`ProcessingOrderShortLinkControllerTest`、`ProcessingDoc.test.tsx`、`production-routings.test.tsx`、`worker-scanbar.test.tsx`；用例 PG-053 / PG-101 / UI-134。

### 新增自定义加工费时单价默认取当前商品行的布料单价（2026-12-24，issue #10493）

- 新增订单页「加工费组合」块里点「添加自定义加工费」，新行的单价默认填当前商品行的布料单价（本行「单价 (¥/米)」的值），可继续手工修改；布料单价缺失时仍留空。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-preview.test.tsx`。

### 打印字段改为「省纸 + 关键信息」平衡默认，并移到打印预览的打印设置（2026-12-24，issue #10491）

- 去掉「标准版 / 精简版」二选一：未配置 / 读失败 / 坏值统一走平衡默认——保留表头、明细列、安装位置、加工费 / 自定义加工费、金额汇总、页脚、收款码、套标题；去掉水洗唛补充与未采集字段说明，省纵向空间但不丢关键信息。已保存的自定义配置原样回显，不被覆盖。
- 打印字段面板从「企业信息」移到打印预览的「打印设置」（仅持 `system:manage` 的用户可见写面入口）；逐项勾选仍收在「高级自定义」里，可一键「恢复推荐（平衡）」。
- 不改变字段 id、存储结构、接口和三份单据组件。
- 判据：`frontend/admin-web/tests/unit/lib/print-fields.test.ts`、`print-fields-context.test.tsx`、`PrintFieldsPanel.test.tsx`、`PrintDocPreview.test.tsx`（面板位置 / 权限）；用例 UI-189。

### 打印字段设置改为「标准版 / 精简版」预设，逐项勾选收进高级自定义（2026-12-24，issue #10488）

- 用户反馈打印字段面板 20+ 个勾选框太复杂。默认界面只保留两个预设：标准版（字段齐全，等同原默认全选）与精简版（保留表头、明细列、金额汇总/页脚/收款码/套标题，去掉水洗唛补充、安装位置、自定义加工费、加工方式/未采集说明等附加信息，更省纸）。
- 逐项勾选收进默认折叠的「高级自定义」；已保存的自定义配置仍完整回显并标为「自定义」，不会被预设覆盖。不改变字段 id、存储结构、接口与单据组件。
- 判据：`frontend/admin-web/tests/unit/lib/print-fields.test.ts`、`frontend/admin-web/tests/unit/components/PrintFieldsPanel.test.tsx`；用例 UI-189。

### 取消/作废统一订单终止服务，拦截已发货/有成品订单直接终止（2026-12-24，issue #10484）

- 新增 `OrderTerminationService`：取消与作废共用同一终止实现（批次原料终止回补/已裁剪报废登记、库存占用释放、已确认销量回退、剩余应收退款流水），保留两者权限、状态闸门、加工单/计件结算标记与留痕差异。
- 终止前置拦截：订单已发货/已完成（或 `shipped_at` 非空），或仍有成品在库行（`finished_goods_stock.status=in_stock`）时，取消/作废显式 409，要求先完成出库/成品冲销；拒绝发生在任何写操作之前。
- 判据：`OrderTerminationServiceTest`、`OrderVoidServiceTest`（新增已发货/成品在库拒绝用例）、`OrderLifecycleServiceTest`（新增取消侧拒绝用例）、`OrderLifecycleSliceSnapshotTest`/`SourceIdentityTest`；用例 OR-086。

### 账单图片导入对账：自动/人工匹配 + 最终确认门（2026-12-24，issue #10479）

- 财务对账页新增「账单流水」页签：只支持上传微信/支付宝/银行账单图片（支持多张/截图），**不提供 Excel/CSV 导入**；识别走 ai-agent `statement` target，识别结果先进入确认表（逐行修正/删除/手工补行、低置信度高亮、degraded 明确提示），确认后才生成草稿流水。
- 自动匹配默认只取流水交易时间前后 7 天、同租户未确认收款且未取消/作废的订单；按订单号、金额、日期、客户付款身份、姓名/手机号打分，最高分 ≥80 且与第二名分差 ≥20、金额精确且未被占用才产生「建议匹配」，其余进入候选队列/无候选；银行流水号只做幂等与审计证据，无付款人/订单号的银行流水进入待认领人工选单。
- 客户详情新增「付款身份」卡：按渠道维护多条付款名称/账号（账号只存指纹、前端只显示尾号）；同一账号绑定其他客户显式拒绝；客户资料匹配时账号命中 60 分、归一化名称 35 分；最终确认时可把本次付款账号/名称保存回客户（已绑定其他客户不覆盖）。
- 最终核对是唯一写入口：先全量预检（待付款、未收款、未作废、金额一致、未被其他流水占用），任一冲突整批拒绝；用户确认后才落正式对账，并按逐条勾选调用现有确认收款逻辑更新订单状态；不勾选则只建立对账关系、订单保持待付款。
- 迁移：V266 新增 `customer_payment_identities` / `finance_statement_imports` / `finance_statement_lines`（草稿/已确认/忽略、匹配建议/已确认等状态与唯一约束）。
- 判据：`FinanceStatementServiceTest` / `CustomerPaymentIdentityServiceTest` / `FinanceStatementControllerTest` / `CustomerPaymentIdentityControllerTest` / `test_targets_statement.py`，前端 `StatementReconciliationPanel.test.tsx` / `CustomerPaymentIdentitiesCard.test.tsx` / `finance-statement-api.test.ts`；用例 FN-008。

### 成品出库就绪不再把余料带回/绑带在库行误算作成品帘在库（2026-12-24，issue #10480）

- 成品出库就绪判定只把 `piece_kind=part` 的在库行算作成品帘；余料带回 / 绑带的在库行只满足自身，不能顶替成品帘 ⇒ 只有专属件在库时整单不再被误判为可出库。
- 工人端出库详情的套数摘要按本套应有的专属件码逐件核对；成品帘已入库但余料带回 / 绑带未入库时，该套显示未完成并列出缺失专属件。
- 判据：`FinishedGoodsReadinessServiceTest#optionPieceStockDoesNotCountAsCurtainPiece`、`WorkerShipmentReadyServiceTest#outboundViewSetSummaryRequiresOptionPiecesInStock`。

### 打印单据支持自定义字段，版面改为自适应紧凑排版（2026-12-24，issue #10475）

- 企业设置新增「打印字段」：报价单 / 销售单 / 加工单（含面料单）可逐项勾选上纸的表头信息、明细列与附加信息；租户级保存（跨设备生效），未配置时默认全部字段、存量纸面不变。明细列至少保留一列。
- 三份正文单据版式重设计（参照旧系统「一页 8 套」报价单制式）：加工单去掉「每套重复一份表头 + 独立套标题」改为单表（表头只出现一次、跨页自动重复）；报价单仍按套分段（标题行 `第N套/共M套 · 安装位置 · 本套金额` + 一表），把安装位置并进标题行、加工费 / 自定义加工费 / 水洗唛补充合并为每条一套一条紧凑附加信息行；销售单同样合并为每条商品一条附加信息行。
- 套数 ≥8 自动进入紧凑密度：收紧行高与内边距，表格字号取正文的 0.9em（A4 正文基准 11pt ⇒ 约 9.9pt），目标 A4 一页装下 10 套窗帘；装不下仍由打印前纸面自检如实提示，不静默裁切。
- 判据：`frontend/admin-web/tests/unit/lib/print-fields.test.ts`、`PrintFieldsPanel.test.tsx`、`PrintFieldsGating.test.tsx`、`PrintLayoutDensity.test.tsx`、三份单据单测、`PrintFieldsControllerTest`；用例 UI-189 / UI-190。

### 所有业务单号缩短为「日期 + 当日序号」（2026-12-24，issue #10466）

- 用户反馈单号太长、界面和纸面上看不便。日期保留、只压缩长度：订单号由 17 位纯数字改为 `yyMMdd-NNNN`（如 `261224-0042`，11 位）；加工单 / 批次 / 入库 / 出库 / 采购 / 付款 / 售后 / 财务流水 / 返工 / 调拨 / 盘点 / 发货单统一为 `前缀-yyMMdd-NNN`（3 位当日序号，超 999 自然变 4 位，如 `JG-261224-001`、`PC-261224-001`）。
- 历史单号保持原样、仍可搜索；单据日期仍以单号中的 6 位日期表示。订单 / 加工单的全局唯一与其余单号的租户内唯一范围不变。
- 订单与低量单号（返工 / 调拨 / 盘点 / 发货）的当日序号改为数据库原子计数器取号，跨实例 / 重启不重号；照片识别批次号的硬闸同时接受新旧两种形态。
- 判据：`OrderServiceTest`、`ProcessingOrderNoAllocatorTest`、`InboundOrderServiceTest`、`OutboundOrderServiceTest`、`AfterSalesTicketServiceTest`、`PurchaseOrderServiceTest`、`SupplierPaymentServiceTest`、`ReworkOrderServiceTest`、`StockTransferServiceTest`、`StocktakeServiceTest`、`OrderShipmentServiceTest`、`backend/ai-agent-service/tests/test_vision/test_recognizer.py`。

### 批次原料裁剪后不回补/不重扣，订单终止登记报废原料并展示在余料台账页（2026-12-24，issue #10469）

- 加工单作废 / 订单终止的批次净额回补跳过已裁剪明细行（`order_items.material_consumed_at` 非空）；未裁剪行仍按原口径回补。
- 已裁剪明细行在改单截停续产 / 重新派单时不再进入批次扣减计划，避免同一批原料被「冲销再重扣」。
- 新增「报废原料」台账（V264 `raw_material_scraps`）：订单终止时把已裁剪行的批次净消耗按 (加工单, 订单行, 批次) 幂等登记，记录来源订单/批次/缸号/米数/原因；沿用余料零价值口径，不计价、不进库存金额。
- 余料台账页新增「报废原料」分区（不新增菜单），读面 `GET /api/admin/production/remnants/raw-scraps`，支持批次/订单过滤与分页。
- 判据：`StockBatchConsumptionServiceTest`、`RawMaterialScrapServiceTest`、`ProcessingOrderServiceTest`、`RemnantControllerTest`、`frontend/admin-web/tests/unit/pages/production-remnants.test.tsx`；用例 OR-085。

### 新增入库单批次号默认生成且可修改（支持旧 ERP 批次号）（2026-12-24，issue #10468）

- 新增入库单页「批次号」列由「过账后生成」改为输入框：勾选 SKU 时服务端预生成默认批次号（`PC-yyyyMMdd-NNNN`，新端点 `GET /api/admin/inbound-orders/next-batch-nos`）并带入输入框，可直接提交，也可改成旧 ERP 的批次号（格式不限）；留空提交则仍由服务端按原规则默认生成。
- 服务端 `items[].batchNo` 可空：填了即为该行批次号（最多 32 字符、同租户唯一、同一张单的多行不得重复）；过账时原子占号，已被占用则显式 409（不静默换号、不加库存）；未填仍按原规则自动生成。
- 原有「旧系统批次号」（`legacyBatchNo` / `legacy_batch_no`）字段与「仅期初建账可填」校验保留，向后兼容。
- 判据：`InboundOrderServiceTest`（自定义批次号落库/过账原样使用/占用冲突不加库存/单内重复与超长拒绝/预生成批次号）、`InboundOrderControllerTest`；`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`（默认批次号带出与修改为旧 ERP 批次号）。

### 库存与订单/财务时点解耦：建单占用库存、收款不动库存、发货确认销量、裁剪后不回补（2026-12-24，issue #10463）

- 下单成功即占用该订单明细的 SKU 库存（`orders.stock_reserved_at` 标记，幂等；库存不足仍显式拒绝建单）；确认收款只补记缺失的库存占用并登记收款流水，不再校验/扣减库存、不再增加销量。
- 销量改为发货时确认（`orders.sales_confirmed_at` 标记，两条发货路与商家/工人/Agent 共用同一实现）：只增加商品级与 SKU 级销量，不再动库存。未付款订单照常可发货。
- 裁剪 / 精裁报工即写入 `order_items.material_consumed_at`；取消、作废、改单释放库存占用时**跳过已裁剪的明细行**（材料已消耗不可回库），并只回退已确认过的销量。已有材料裁剪的订单禁止再修改内容（422）。
- V261 迁移新增上述三列并按 `paid_at`/`updated_at`/`created_at` 回填存量已收款订单时点、按已完成裁剪工序回填已消耗标记，老订单终止不再按状态重复回补。
- 未包含：批次原料不回补/重扣与「报废原料」台账（余料台账展示）留待后续 issue。
- 判据：`OrderStockServiceTest`（建单占用/发货销量/终止释放跳过已裁剪/只回退销量）、`OrderServiceTest` / `OrderLifecycleServiceTest` / `OrderShipmentServiceTest` / `OrderVoidServiceTest` / `OrderContentEditTest` / `ProductionServiceTest`（新时点）、`OrderLifecycleSliceSnapshotTest` / `OrderServiceSliceSnapshotTest` 重录、迁移守卫测试；用例 OR-083。

### 收款方式闭环 + 交付日期默认 7 天/扫码提示 + 财务对账应收导出与批量确认收款（2026-12-24，issue #10465）

- 客户档案新增默认收款方式（复用微信/支付宝/银行转账/现金/其他词表 + 银行/其他备注）：客户详情「收款偏好」卡可维护；新增订单选择客户时自动带出（可改）；建单保存后若档案默认值为空则补写本次收款方式（补空不覆盖，改单/确认不回写）。
- 新增/修改订单页在「费用明细」抽屉内可录收款方式，吸底条常显摘要；确认付款时预填订单值、可做最后一次修改，最终值同时落到订单与本次确认生成的收入流水（未传/空则继承订单现值，不再批量改历史流水）；确认收款后收款方式锁定，改单不得修改。
- 「要求到货日」统一改名「交付日期」；新建订单（后台表单/AI/接口）未传时服务端默认业务日（Asia/Shanghai）+7 个自然日，显式空串 = 未指定，修改订单空串 = 清空；历史/迁移数据不回填。
- 工人扫码报工页随扫码响应展示交付状态：剩 1–3 天临近、0 天今天、负数超期，超期在页头红色提示「已超期 N 天」+ 交付日期（不弹窗、不阻断报工、不可关闭）；正常/未设置为普通行，已发货/已完成/已取消/已作废不提示。
- 财务对账页「应收对账」新增制单人 / 收款方式筛选并排除已取消 / 已作废；新增「导出 Excel」按当前生效筛选全量导出（日期按下单时间；商品摘要一单一行合并一格；14 列）；对账完成后可勾选待付款订单「批量确认收款」（finance:manage，逐单独立事务、沿用订单收款方式、失败单列原因）。
- 迁移：V263 为客户档案增加 `default_payment_method` / `default_payment_method_remark`。
- 判据：`OrderCreationServiceTest` / `OrderPaymentServiceTest` / `OrderFeeSupportTest` / `OrderContentEditTest` / `CustomerServiceTest` / `CustomerProfileIdentityServiceTest` / `ProductionScanDeliveryTest` / `FinanceReconciliationExportTest` / `ReconciliationConfirmServiceTest` / `FinanceControllerTest`，前端 `orders-new.test.tsx` / `orders-urgency.test.tsx` / `order-urgency.test.ts` / `customer-detail.test.tsx` / `finance.test.tsx`，工人端 `worker-report-page.test.tsx`。

### 未付款的成品在库订单也可出库；加工单取消不再隐藏待出库单（2026-12-24，issue #10458）

- 待出库单/发货不再以订单已收款或存在活跃加工单为前提：工人端列表与订单出库页只按「当前订单全部成品件已在库」判断；`pending` 订单、加工单已取消/无活跃加工单但成品在库的订单都可见、可出库。
- 可发货状态集合加入 `pending`（与 `confirmed/producing/packed` 共用一份）；工人 `ship` / `completeOutbound` 与商家/生产/Agent 物流发货均支持。未付款订单发货时按现有口径补扣库存与销量一次（订单生成即占用库存的时点改造在后续库存阶段接入）。
- 商家/生产物流发货路补齐 `packed → shipped`；`cancelled/completed` 等终态仍拒绝，且拒绝前零写入。
- 判据：`WorkerShipmentReadyServiceTest`（无活跃单/取消单但成品在库进列表、pending 在可发货集合）、`OrderShipmentServiceTest`（pending 发货与整单出库）、`OrderLifecycleServiceTest`（pending/packed 物流发货）、`WaybillOrderContextServiceTest`、`OrderLifecycleSliceSnapshotTest` / `OrderLifecycleSliceSourceIdentityTest`（具名行为变更）、`MerchantShipmentRouteTest`。

### 修改订单保留订单明细行身份，以及已进加工单的行不可删除（2026-12-24，issue #10460）

- 改单页把回填到的原 `order_items.id` 随保存载荷带回；服务端带 id 的明细行原地更新（保留订单行身份），不带 id 的行新增，未提交的旧行才软删。既有无 id 客户端仍按原来的「整体替换」兼容处理。
- 已被当前活跃加工单快照引用的旧行不允许删除/替换（422 并列出单号与行 id），避免进度、计件与后续成品关联挂到已消失的行上；库存回补/重扣、加工费与金额重算沿用原实现。
- 判据：`OrderContentEditTest`（保留 id / 未知 id / 活跃加工单引用拒删 / 旧整体替换回归）、`OrderSharedPartsTest`、`frontend/admin-web/tests/unit/lib/order-edit-prefill.test.ts`（回填行 id）、`frontend/admin-web/tests/unit/pages/orders-new-edit.test.tsx`（保存载荷带 id）。

### 加工单整单裁剪码：微信 `/s/` 规则进小程序，批量裁剪报工（2026-12-23，issue #10453）

- 加工单（成品帘）打印纸左上角恢复「整单裁剪」二维码，码值取服务端 `scan_url`，路径为 `/s/b/<加工单短码>`（仍在微信后台已配置的 `/s/` URL 前缀下，不新增 `/o/` 规则）；只成品帘加工单印，面料单不印，短码不上纸。
- 微信扫该码进小程序：报工入口识别 `/s/b/` 后转入新的「本单裁剪」页（未登录就地登录）；小程序内「扫一扫」同样分流。页面列出本单全部成品套帘，默认只勾选当前工人可报、仍待做的裁剪项，可逐套取消/调整，最后点一次「批量报工」。
- 服务端按勾选的套重新解析，只处理裁剪组工序；每项仍走既有 `applyScanComplete`（实际裁剪批次人工确认、计件快照、批次台账、CAS、完工判定不放宽）。整批一次事务：任一项校验失败整批不记；支持现有 `X-Client-Request-Id` 幂等。读/写面均校验工人 session、租户、码未撤销、加工单未作废、非面料单。
- 不新增表与迁移；旧 `/o/{短码}` 路由保留作浏览器/兼容兜底，`/s/b/{短码}` 与其共用同一份加工单解析。
- 判据：`ProductionCutBatchServiceTest`、`WorkerCutBatchControllerTest`、`ProcessingOrderReadFaceTest` / `ProcessingOrderReadFaceShortCodeTest` / `ProcessingOrderShortLinkControllerTest`、`frontend/bmini-app/tests/cut-batch-page.test.tsx` / `worker-report-wechat-qr.test.tsx` / `worker-scanbar.test.tsx`、`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`、e2e `orders/print-preview.spec.ts`。

### 下单时就提醒库存不足（2026-12-22，issue #10422）

- 新增订单 / 修改订单页：逐行提前检查库存，**下单前**在界面吸底条给出「库存不足提醒」——SKU 总库存按库存口径（向上进位 0.1 米）比较；批次余量通过新只读端点 `POST /api/admin/orders/stock-preview` 预览（与自动派单同一个加工单快照构建器 / 行级可满足性判据：整卷面料、无加工项的非卖布行不提示）。不再等到订单创建成功、加工单/水洗唛出现「布料批次 —」才发现。
- 存在库存不足提醒时点提交先弹确认（「返回修改」不建单；「仍然提交订单」才提交），不静默建单；库存预览仍在路上时提交会被提示稍候。
- 只做提醒 + 提交确认，不改变自动派单的三级降级（无可用批次仍可派单）与批次扣账语义。
- 判据：`OrderStockPreviewServiceTest` / `OrderStockPreviewControllerTest`（后端逐行读数、整卷/非生产行不需要批次、按物料去重一次取）；`frontend/admin-web/tests/unit/lib/order-create/stock-warning.test.ts` / `tests/unit/pages/orders-new-stock-warning.test.tsx`（SKU 与批次提醒、提交确认、充足时无提醒）。

### 余料带回 / 绑带专属水洗唛独立码：扫码入库 + 成品出库三件统一打包；绑定多工序可选全量绑定工序（2026-12-22，issue #10438）

- 余料带回 / 绑带水洗唛不再与本套成品帘共用二维码：每个「套 × 选项」按租户专属唛开关生成独立 token / 短码，打印取 `positions[].option_codes` 对应码，缺码时留空占位、不共用成品码；旧单重新实例化即补码，已打印的旧纸不失效。
- 扫专属唛：有同名待做工序（如绑带-布）按该工序报工并计件；余料带回 / 工序已报完走件级报工，只登记这件成品入库（不写计件流水）。成功即生成成品入库单 + 仓位 + 入库标签，已入库重扫回显既有单，不重复入库。
- 成品出库就绪改为「本单成品帘 + 全部命中专属件都在库」；缺余料带回 / 绑带不出库。出库详情按件列出三类的入库标签号与仓位，整单出库时一次性全部出库并打印同一张出库单。
- 修复绑定多道工序的报工漏洞：选择器列出本套**全部**自己绑定的待做工序（含跨部位 / 套级），可选自己的任一道；多道都有活不自动猜，唯一一道或专属件本身唯一确定时才自动提交；选到非自己绑定的工序仍 422 拒绝。
- 判据：`ProductionSetAllocationWiringTest#instantiateCreatesOptionTokensForSpecialOptions`、`ProductionScanServiceTest`（专属码虚拟 / 绑带工序 / 多绑定跨部位 / 已入库回显）、`ProductionScanCompleteServiceTest#optionPieceVirtualReportCreatesFinishedInboundOnly`、`FinishedGoodsReadinessServiceTest#optionPieceInStockIsRequiredForOutbound`、`FinishedGoodsServiceTest#finishedLabelForOptionPieceCarriesOptionName`、`WorkerShipmentReadyServiceTest#orderDetailIncludesOptionPiecesForUnifiedPacking`、`wash-label-content.test.ts`（三码不同 / 缺码不回落）、`report-state.test.ts` + `worker-report-auto-parity.test.ts`（`determined_by=piece` 自动报）、`worker-h5-shipment-ready.test.mjs`（专属件随详情列出）。

### Android 终端拆分为标准版 / 兼容版两条发行线（2026-12-22，issue #10448）

- 标准版（H5 / WebView 完整版）与兼容版（原生裁高，老安卓一体机）分仓维护：兼容版独立私有仓 `migao-terminal-compat`，applicationId `com.migao.terminal.compat`，应用名「生意管家终端·兼容版」，从 v1.0.0 起；更新清单 `/terminal/compat/android/latest.json`，不再与标准版共用包名和更新通道。
- 官网下载中心将 Android 拆成「Android 标准版（H5 页面，Chrome 75 及以上）」与「Android 兼容版（原生裁高，低于 Chrome 75 的老设备）」两张卡片，并新增「我该下哪个」判断（终端 菜单 → 关于 → Chrome 版本）；兼容版未发布只显示自己的「暂未发布」，不影响标准版；两个 Android 版本共用同一账号与后台数据。
- 标准版仓已移除 v1.0.46 的原生代码并撤回该版发布；生产标准版保持 v1.0.47（v1.0.45 行为）。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-download.test.tsx`、`frontend/admin-web/tests/unit/lib/terminal-manifest.test.ts`、`tests/unit_ci_workflows/test_terminal_release_leg.py`（含 Android-only 发布与兼容版 workflow 守卫）；兼容版仓 `scripts/check_compat.py` 与 Android 单测。

### 特殊选项支持新增与删除（2026-12-22，issue #10435）

- 企业基础设置 →「特殊选项」此前只能改对客价 / 下单可选 / 专属水洗唛，缺少新增与删除。现面板提供「新增特殊选项」（选项名称 + 对客单价，空 = 未定价；下单可选默认开、专属水洗唛默认关）和每行「删除」（二次确认，说明关联条件会一并移除）；布 / 纱派生族直接填语义名（余料带回 / 绑带），按帘种自动展开成两行。
- 删除为整组软删，并同步软删引用它的路线规则与适用条件（否则下一次同步会按残留规则把选项复活）；历史订单一字不变；面板手工新增（source=manual）的选项不会因删除规则被同步带走。
- 新增后端端点 `POST /api/admin/production/special-options`、`DELETE /api/admin/production/special-options/{key}`（均需 `processing:manage`；同名已存在 409，校验失败 422）。
- 判据：`frontend/admin-web/tests/unit/components/OptionCatalogPanel.test.tsx`（新增 / 删除 / 二次确认 / 取消不删）、`frontend/admin-web/tests/unit/lib/api-option-catalog.test.ts`（POST/DELETE 路径与编码）、`ProductionOptionCatalogServiceTest`（新增 / 族展开 / 校验 / 复活 / 删除整组与引用）、`ProductionSpecialOptionControllerTest`（端点权限码）、`ProductionRouteConditionServiceTest#syncKeepsManualOptionSource`。
### 成品帘水洗唛保持原 15 行（货号行仍印颜色内容）；仅保留余料带回 / 绑带专属唛字段补充（2026-12-22，issue #10446）

- 撤销 #10440 对成品帘水洗唛的误改：常规唛恢复 15 行、`货号: <colorName>`、50×140 / 上下各 15mm；不印商品货号、不出现独立「颜色」行（用户裁定成品帘水洗唛已是最优解，不要动）。
- 保留余料带回 / 绑带专属唛的补充：10 行（客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项）、纸型 50×110；专属唛的货号取商品货号（订单明细 `skuCode`），颜色取 `colorName`。
- 判据：`frontend/admin-web/tests/unit/lib/wash-label-content.test.ts`、`TaskCardPrint.test.tsx` 的常规 15 行 / 专属 10 行对照；本机定点测试与 CI 为准。

### 工人端「我的计件」报工时间按业务时区显示，不再是 UTC（2026-12-22，issue #10439）

- 「我的计件」明细行的时间此前直接截取服务端 `created_at`（带 `Z` 的 UTC ISO）⇒ 本地 13:09 的报工显示成 05:09；现带时区时间戳统一换算到业务时区 Asia/Shanghai 再显示（不带时区的老形态仍保持只切不改）。
- 同一口径收敛：返工记录行时间 / 工人返工记录页「最近返工」/ H5 返工页「最近返工」也统一复用业务时区时间真值，不再各写一份截串。
- 判据：`frontend/bmini-app/tests/business-time.test.ts`（UTC⇒本地 + 类级守卫）、`worker-piecework-page.test.tsx` 的 ⑧-b、`report-state.test.ts` 与 `worker-rework-page.test.tsx` 的 UTC 用例、`report-h5/tests/worker-h5-business-time.test.mjs`、`worker-h5-rework-page.test.mjs` 的 UTC 用例。
### 余料带回 / 绑带专属水洗唛补齐客户 / 套信息 / 安装小区位置 / 货号 / 颜色 / 门幅；成品帘水洗唛「货号」与「颜色」拆行（2026-12-22，issue #10437）

- 专属唛（余料带回 / 绑带）由 5 行增至 10 行：客户 / 安装小区 / 安装位置 / 套序 / 货号 / 颜色 / 门幅 / 宽高 / 工艺 / 特殊选项，行序沿用成品帘水洗唛；专属唛纸型 50×80 → 50×110（留白仍 8/8），常规唛仍 50×140。
- 成品帘水洗唛与专属唛同步把「货号」与「颜色」拆为两行：货号 = 商品货号（订单明细 `skuCode` = `products.sku_code`；存量加工单快照缺 `productCode` 时按 itemId 从订单明细补齐，不拿 SKU 组合码冒充），颜色 = `colorName`；成品帘水洗唛常规字段 15 → 16 行。
- 判据：`frontend/admin-web/tests/unit/lib/wash-label-content.test.ts`、`TaskCardPrint.test.tsx`、`wash-label.test.ts`、`wash-label-metrics.test.ts`、`print-media.test.ts`、`PrintDocPreview.test.tsx` + `tests/unit_ci_workflows/{test_wash_label_geometry_guard,test_print_media_matrix_guard,test_wash_label_single_source}.py`。

### 终端首页「裁高计算」恢复进机台页（2026-12-22，issue #10431）

- 车间终端从「首页」点「裁高计算」此前进入小程序只读页（带「返回 / 扫一扫」），扫码枪（HID 键盘楔）在该页没有监听 ⇒ 扫码无反应；现终端壳（Android `MigaoHost` / Windows `chrome.webview`）直接进机台页 `/b/report/machine.html`（扫码枪、裁高机串口下发、扫码自动报工都在这一页），小程序 / 手机浏览器仍进只读页。
- 判据：`frontend/bmini-app/tests/worker-home-menu.test.tsx` 的 ⑨（终端壳点击不再跳只读页；落点映射逐值断言）。

### 工人端 H5 页面恢复 Android 6 一体机（Chrome 78）可用：去掉 `??` 语法（2026-12-22，issue #10429）

- 车间 Android 6.0.1 一体机（WebView Chrome 78）打开终端一直停在「正在读取…」：`/b/report/src/app.mjs` 重新引入了 `??`（Chrome 80+），Chrome 78 解析模块即 SyntaxError，整页不执行。现 3 处 `??` 改回 Chrome 78 可解析的写法（语义不变，调用只求值一次）。
- 类级守卫：`h5-chrome78-guard.test.ts` 新增扫描 `report-h5/src/**/*.mjs`（无构建步骤，源码即产物），出现 `?.` / `??` / 逻辑赋值即判红。
- 判据：`node --test frontend/bmini-app/report-h5/tests/*.test.mjs`（478 pass）、`h5-chrome78-guard.test.ts` 新用例（当前 main 3 处 `??` 红、修复后绿）。

### 裁剪换批再补两处：候选批次按 SKU 过滤 + 小程序下一屏候选用最新回执（2026-12-22，issue #10427）

- 后端扫码解析的 `batch_candidates` 在订单行没有 `skuId`（历史行 / 只带 `skuCode`）时会列出同商品其他 SKU 的批次，工人点选后被写面以 422 `BATCH_SKU_MISMATCH` 拒绝；现候选过滤复用唯一 `StockSatisfiability.sameSku(item.skuCode, row.skuCode)` 口径，与写面校验同源。
- 小程序（Taro）报工回执此前只更新下一屏的 `batch_required` / `batch_no`，没有更新 `batch_candidates`，下一屏仍要求批次时会显示上一道的旧候选；现与终端 H5 一样取回执 `next_batch_candidates`（缺省空数组）。
- 判据：`ProductionScanServiceDetailFieldsTest#cuttingCandidatesFilteredBySkuCodeWhenSkuIdMissing`、`report-state.test.ts` 的「报工回执的下一屏裁剪候选来自 next_batch_candidates」。

### 裁剪变体（裁剪-布 / 裁剪-纱）也要求确认实际裁剪批次（2026-12-22，issue #10423）

- 修复 1.0.8 小程序 / 终端 H5 扫码报工「裁剪」工序不显示实际裁剪批次确认区块：路由实例的 `operation_name` 是变体名 `裁剪-布` / `裁剪-纱`，而后端批次判定此前逐字比较「裁剪」⇒ 扫码响应 `batch_required=false`、页面不渲染确认区，提交也不落实际批次审计。现按既有唯一逻辑名归一表判定，逻辑名「裁剪」的变体全部覆盖；`精裁` 仍不要批次。
- 判据：`ProductionScanServiceDetailFieldsTest#cuttingVariantScanCarriesBatchView`、`ProductionScanCompleteServiceTest#cuttingVariantWithoutBatchIsRejectedBeforeAnyWrite` / `#cuttingVariantWithBatchRecordsAudit`。

### 打印在途期间不再受理第二次打印：按钮显示「打印中」并禁用，终端拒绝重复本机打印（2026-12-22，issue #10419）

- 本机打印一份水洗唛要几十秒；此前点「打印」后按钮无任何在途反馈，连点会让终端排队多份、连续出纸直到纸卷耗光。现在打印动作**单飞**：单张「打印」/ 联合打印自动开印 / 「打印这一张」重试共用同一在途守卫，在途期间按钮显示「打印中…」并禁用，重复触发不再生成第二份打印页或任务。
- 本机打印服务（Windows 终端）在已有一份打印在途时对重复请求回 409「正在打印，请稍候」，不再排队；前端识别为「正忙」只提示稍候，不回退到系统打印对话框（避免变成第二份打印）。
- 判据：`order-detail.test.tsx` 的「打印在途期间不再受理第二次打印」（在途连点 + 启动联合打印仍只生成 1 份）、`local-print-agent.test.ts` 的 409 busy 用例；终端 `tests/test_local_print_server.py` 的并发拒绝判据。
### 改单后由操作员确认是否截停生产流程：不截停旧码照常；截停后自动生成新加工单并继承已报工进度，可撤销部分工序重新报工（2026-12-22，issue #10418）

- 修改订单保存时不再自动作废旧加工单 / 已打印二维码；保存后管理员端弹确认「订单已修改，是否截停生产流程？」：
  - **不截停**：当前加工单保持有效，已打印任务卡/水洗唛二维码照常扫码报工；
  - **截停**：作废当前加工单（原因「订单修改后确认截停生产流程」），自动生成新加工单（新水洗唛/新码），旧码扫码/报工一律返回明确文案（HTTP 409「订单已修改并已截停生产流程，这张二维码不能继续报工；请联系管理员重新安排生产或重新打印新任务卡」），不再出现 404 或 `Request failed with status 404`。
- 截停弹层列出已报工工序：未勾选的进度按「订单套数（商品行次序）+ 工序名」继承到新加工单；勾选撤销的工序旧报工作废（并作废命中的活跃计件结算单），新单从待做开始，工人用新码重报只计一次；新路线匹配不上的工序不静默继承，返回清单供操作员核对。
- 改单门禁放宽到生产中（活跃加工单 `issued`/`in_processing` 且订单 `confirmed`/`producing`）；已报工打包/成品入库或有未完结返工单时拒绝截停，避免成品/返工悬空；生成新单失败整笔回滚，旧单保持有效。
- 对历史已由改单自动作废的旧加工单：旧部位码按「订单套数（商品行）」次序对齐到新活跃加工单的同一套，仍可报工并提示订单被修改过。
- 小程序 `completeByScan` / `scanResolve` 透出服务端 `error.message`；小程序与 `/b/report/` H5 渲染订单被修改提示。
- 作业看板修同一订单多张加工单的显示错乱：列表详情回填此前按 `orderId` 归并，旧单/新单互相覆盖成同一单号与状态；现按加工单行 id 归并，各自显示自己的单号与状态（issue #10418 验收发现）。
- 判据：`OrderStopProductionServiceTest`（继承/撤销/未匹配/打包/返工/生成失败/重复截停）、`OrderContentEditTest#processingOrderInProgressAllowsEditWithoutAutoCancel`、`OrderContentEditTest#generatedProcessingOrderAllowsEditWithoutAutoCancel`、`OrderStatusTransitionsTest#contentEditabilityGate`、`ProductionScanServiceTest#oldPartTokenAfterOrderEditMapsToActiveProcessingOrder`、`ProductionScanServiceTest#stoppedProductionGivesExplicitMessage`、`ProductionScanCompleteServiceTest#oldPartTokenAfterOrderEditReportsOnActiveProcessingOrder`、`orders-new-edit.test.tsx`、`order-edit-access.test.ts`、`production-board.test.tsx`、`production-report-idempotency.test.ts`、`worker-report-page.test.tsx`、`worker-h5-legacy-code.test.mjs`。

### 直接开单（批量派单关闭）订单自动分配布料批次号（2026-12-22，issue #10416）

- 批量派单关闭（默认）时，订单创建后直派生成的加工单按自动批次规则（默认 fifo / best_fit）为每一行补位批次：直派腿此前只传了规则、逐行指派（assignments）为空，`buildDesignations` 早返回把规则静默丢掉，导致加工单/水洗唛恒显示「批号 — / 布料批次 —」；现与成批 / 兜底腿一样传逐行占位（`batchNo` 留空、由规则补位）。
- 无可用批次时沿用既有三级降级（逐单带规则 → 逐单不带规则），仍能正常派单，不卡单。
- 判据：`AutoBatchDispatchTest#tenantSwitchDefaultOffDispatchesDirectlyOnOrderCreated`（直派调用的 assignments 覆盖该单每行）、`AutoBatchDispatchTest#allAutoDispatchLegsPassPolicyRule`（三条腿都传规则 + 逐行 assignments）。

### 订单详情优先显示活跃加工单（2026-12-22，issue #10412）

- 同一订单存在多张加工单时（例如改单自动作废旧单后，自动派单按新内容又生成一张），按订单 id 解析加工单详情优先返回非取消的活跃单、其次最新单；不再随机返回旧的已取消单。
- 订单详情会显示新生成的初始化态加工单；该单仍为初始化态时「修改订单」入口重新出现，「去批量派单」不再误提示。
- 判据：`ProcessingOrderServiceTest#detailResolvesOrderIdToActiveProcessingOrder`（旧实现返回旧 cancelled 单、修复后返回活跃 generated 单）。

### 面料单单位 卷/米 与成品帘 幅 分开：卷不再归一为幅（2026-12-22，issue #10402）

- 纠正 #10351：只保留 `折 / 孔 → 幅`（成品帘旧单位）；**卷保持 `卷`**。凡单位=卷的工序实例应做数量取订单行 `roll_count`（缺键/非正数兜底 1，`qty_source=roll_count`），不再被归一成 `幅` 后按 `set_count` 计件。整卷面料单按 #10408 不进入生产，该口径主要覆盖存量出库配置与单位配置面。
- 工序单位下拉恢复「卷」（面料单：卷/米；成品帘：幅）；新增工序仍默认选中米，提示文案按两类单区分。
- 存量配置修复：V259 把 `出库` 已存成 `幅` 的 definition / legacy 行恢复为 `卷`；历史报工、工资快照与已生成实例不回算。
- 判据：`test_operation_qty.py` / `test_operation_qty_unit_fallback.py`、`ProcessingOrderServiceTest` / `ProductionOperationQueryServiceTest`、`OperationPricePanel.test.tsx`、`test_production_operation_definitions_migration.py`（V259 真库幂等）。

### 整卷面料单不进入生产：无加工单/工序；发货时补关联订单的原料出库单（2026-12-22，issue #10408）

- 整卷（full_roll）面料行**不再生成加工单**，没有裁剪/出库/打包工序；订单详情/生产待办/派单池不再把它当生产任务，发货守卫直接放行。
- 散剪（bulk_cut）维持 #10390 的「加工单只保留裁剪」；混合单按行处理（整卷行跳过生产，其他行照常）。
- 发货时为整卷面料行生成一张关联销售订单的**原料出库单**（现有 `outbound_orders` 布料类别，只留痕）；**库存不在发货时重复扣**——订单确认支付时已按现有 `OrderStockService` 扣减（本次**不新增**订单创建时的待付款预占，沿用现有支付扣减点）。
- 销量/库存台账口径不变；历史已生成加工单/快照不回改。
- 判据：`OrderShipGuardTest`（full_roll 无需作业/可直接发货、bulk_cut 仍需出库作业单）、`ProductionRouteParityTest`（整卷无工序）、`OutboundOrderServiceTest`（原料出库单不重复扣库存）、`FullRollShipmentHookTest`（发货 hook 只处理 full_roll 行）。

### 修改订单时到货日不再导致保存 500（2026-12-22，issue #10410）

- 修复订单内容编辑审计快照把「要求到货日」以 `LocalDate` 写入 `audit_logs.action_details` 的问题：审计详情改用 ISO 字符串（`yyyy-MM-dd`），不再触发 MyBatis-Plus `JacksonTypeHandler`（无 `JavaTimeModule`）序列化失败。带 `requiredDeliveryDate` 的订单现在可以正常保存修改。
- 判据：`OrderContentEditTest#auditSnapshotSerializesRequiredDeliveryDateAsIsoString` 用落库用的 `JacksonTypeHandler` ObjectMapper 序列化审计详情，并断言到货日为字符串。

### 批量派单 390 窄屏：料组明细表保持最小宽度、超时告警摘要可换行（2026-12-22，issue #10399）

- 批量派单料组明细表在窄屏不再被 `w-full` 挤成逐字竖排：表格设 900px 最小宽度、在既有 `overflow-x-auto` 卡片内横向滚动，单号不拆字；页面级横向溢出仍为 0。
- 「超时未派」告警摘要允许窄屏换行，「查看明细」按钮 `shrink-0 whitespace-nowrap`，不再被挤成一字一行。
- 判据：`production-pool-batch.test.tsx`（UI-01 用例新增表格最小宽度/单号不换行断言；超时告警用例新增摘要 `flex-wrap` 与按钮不收缩断言）。

### 工人端入库供应商下拉打开即滚入视口（2026-12-22，issue #10405）

- 手持标签机 WebView（Chrome 83）真机验收发现：核对步点开「供应商（可空）」时，选项列表落在首屏视口下方，箭头已变「▲」却看不到选项，需要额外下滑才出现。现在点开时自动把列表滚入视口（`Taro.pageScrollTo` 指向 `#inbound-supplier-options`）；后端与提交数据不变。
- 判据：`frontend/bmini-app/tests/worker-inbound-page.test.tsx` 的 C22（打开时列表有 id 且触发滚动）。

### 散剪面料单不再依赖工艺 / 默认工艺：无 craft 也能生成作业单（只有裁剪）（2026-12-22，issue #10404）

- 散剪面料单（`saleForm=布料`、`sellingMethod=bulk_cut`）走独立「布料」路线、不消费任何规则，craft 仅服务窗帘规则匹配 ⇒ 实例化不再要求订单带 craft 或租户配置默认工艺；默认只有 `裁剪`。整卷（`full_roll`）按 #10408 不进入生产。
- 窗帘单维持现有护栏：无 craft 且租户无默认工艺仍 `PRODUCTION_ROUTING_NOT_FOUND`（fail-closed，不猜工艺）。
- 判据：`ProductionRouteParityTest` 的 `fabricWithoutCraftOrDefaultStillOnlyCutting` / `curtainWithoutCraftOrDefaultFailsClosed`。

### UI 风格验收修复：移动端排版与小程序/H5 文案格式（2026-12-22，issue #10389）

- admin-web 390：批量派单组头改为窄屏上下排列；经营报表五卡改为窄屏单列且卡片可收缩；订单详情顶栏面包屑窄屏只保留当前页，四步进度条不再被完整时间戳撑破。
- 数据页待办原因中的 `来源：default` / `来源：history` 改为「系统兜底默认值」/「历史中位数」；API 的 `evidence.threshold_source` 继续保留机器值。
- 小程序/H5 加工单详情等待时长统一保留 1 位小数（卡点 API 的 `stalled_hours` 也按 1 位小数返回，旧版小程序/H5 同样生效；阈值判断仍用原始小时数）；计件工资报表未定价提示去掉 Markdown 星号。
- 判据：`ProductionTodoServiceTest` / `ProductionServiceTest` / `ProductionStuckPointServiceTest`；`production-pool-batch.test.tsx` / `BusinessReportsSection.test.tsx` / `Header.test.tsx` / `OrderProgressSteps.test.tsx`；`processing-order-detail-stuck.test.tsx`。

### 主数据档案字段统一为可选择：入库供应商 + 工人端供应商 + 发货人员工候选（2026-12-22，issue #10388）

- 新增入库单页「供应商」由自由文本改为从供应商档案选择：只列在用采购供应商（加工厂不出现、停用不可选），支持现场新增并自动选中；提交带 `supplierId` 与 `supplier` 名称快照；清单读取失败有可见失败态 + 重试，空清单给新增引导。
- 工人端拍照入库「供应商」同样改为从档案选择（走工人可达的只读选项端点，只回 id + 名称，不暴露联系人/账期）；仍可留空。
- 发货页、行内快捷发货、编辑物流弹窗的「发货人」补在用员工姓名候选（datalist，仍可手填实际经手人）；员工名单读取失败时明确提示可直接填写。
- 判据：`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`、`frontend/bmini-app/tests/worker-inbound-page.test.tsx`、`frontend/admin-web/tests/unit/lib/use-employee-name-options.test.tsx` 与发货人相关组件测；后端 `WorkerInboundControllerTest` / `WorkerInboundSurfaceGuardTest` / `SupplierServiceTest` / `WorkerInboundServiceTest`。

### 面料单独立为「裁剪」单工序：整卷/散剪一致，裁剪报满即生产完成（2026-12-22，issue #10390）

- 面料单（`saleForm=布料` / 出库作业单）不再套用成品帘的条件工序规则与售卖方式规则：整卷 / 散剪都只有 `裁剪` 一道工序（不再出现 `打包` / `出库` / 条件工序）；裁剪报满 ⇒ 作业单 `completed`，发货前置随即可放行。
- 存量租户由 V257 迁移：含 `布料` 部位的活跃路线模板（JSONB + 关系子表）主线收敛为 `["裁剪"]`，并软删 V186 的 `full_roll → 出库 / remove 裁剪` 规则及条件镜像；新租户开租播种 / bootstrap 同终态。
- 发货守卫提示与待办说明同步从「裁剪与打包报工」改为「裁剪报工」（行为不放宽：仍须作业单 completed 才能发货）。
- 判据：Java `ProductionRouteParityTest` / `ProductionSeedTemplateServiceTest` / `ProductionTodoServiceTest`；Python `test_fabric_route.py` / `test_route_model_v2.py` / `test_routing.py`；CI `test_fabric_route_seed.py` / `test_public_ops_v88_migration.py` / `test_production_catalog_seed.py`。

### 修改订单改为复用「新增订单」页面；关联加工单仍是初始化态时允许改全部字段（2026-12-22，issue #10387）

- 订单详情「修改订单」不再弹框：跳转到 `/orders/[id]/edit`，直接复用新增订单页的同一套表单（收货信息、安装小区、商品明细、加工项、特殊选项、加工费组合本单改价、优惠/实收、物流、加急/外发/到货日、备注）；`EditOrderContentModal` 等弹框组件与测试整体删除。
- 可编辑范围：待付款订单保持可改；只要订单关联的活跃加工单仍是初始化态（已生成 `generated`），订单在待付款 / 已确认 / 生产中 / 已打包时都可修改全部字段；加工单已发加工/加工中/完成或订单已发货/已完成/已取消仍拒绝。
- 修改带初始化态加工单的订单并保存时，原加工单自动作废并回补其派工批次库存（原为生产中的订单回退到已确认），需按新内容重新生成/派单；已确认及之后订单修改明细时，商品库存/销量按旧明细回补后按新明细重新扣减；金额仍由服务端重算。
- 判据：`OrderContentEditTest`（状态闸门 / 自动作废加工单 / 库存回补重扣）；前端 `orders-new-edit.test.tsx` / `order-edit-page.test.tsx` / `order-detail.test.tsx` / `order-edit-prefill.test.ts`。

### 企业基础设置新增「特殊选项」管理：对客价 / 下单可选 / 专属水洗唛开关（2026-12-22，issue #10393）

- 企业基础设置新增「特殊选项」域：按语义名列出本企业特殊选项（余料带回、绑带合并布/纱派生键），可修改对客单价（空 = 未定价）、切换是否下单可选、切换是否打印专属水洗唛；改动即时保存。新增选项与适用工序仍走「工序单价」。
- 下单页只显示「下单可选」的选项（存量订单已选但后来被隐藏的选项仍显示可取消）；水洗唛专属唛改用租户配置，默认仍是余料带回 / 绑带，订单详情、打印站与直连打印同一份配置；未读到配置时回落既有内置口径。
- 后端 V258 扩列并给所有租户补齐内置 19 个 join key 目录，新租户开租同步补齐；新增 `GET /api/admin/production/special-options`（`production:view`）与 `PUT /api/admin/production/special-options/{key}`（`processing:manage`）。
- 判据：`ProductionOptionCatalogServiceTest` / `ProductionSpecialOptionControllerTest` / `test_operation_condition_source_guard.py`；前端 `OptionCatalogPanel.test.tsx` / `OrderExtraOptions.catalog.test.tsx` / `api-option-catalog.test.ts` / `option-catalog.test.ts` / `wash-label-content.test.ts` / `TaskCardPrint.test.tsx` / `config-center-domains.test.ts` / `domain-write-surface.test.tsx` / `settings.test.tsx`。

### 后台加工单 / 订单显示裁剪批次变更提示（2026-12-22，issue #10385）

- 工人扫码确认的实际裁剪批次与派工指定批次不一致时，加工单生产明细页页头与订单详情「作业单」块显示提示：「裁剪批次已变更：分配批次 X → 实际裁剪批次 Y」（含工序与报工人）；两批一致不显示。
- 只读展示报工流水已有的分配/实际批次审计两键，不新增接口、不改批次台账（库存仍按实际裁剪批次记账）。

### 有远程打印站时，本机打印机缺失照常显示本机网络提示（2026-12-21，issue #10383）

- 打印面板的本机网络提示不再要求「所有打印站都没有打印机」；只要本机打印机为空就给出可行动提示，避免租户已配对打印站时，本机终端没开 / 浏览器拒绝「访问本机网络」仍然静默。
- 判据：`order-detail.test.tsx`（本机为空 + 有远程打印站打印机仍显示提示；原有「本机/远程都没有」用例保留）。

### 企业信息支持多单据抬头，打印单据默认用默认抬头并可切换（2026-12-21，issue #10373）

- 企业基础设置 → 企业信息新增「单据抬头」管理：可维护多条「企业名称 / 地址 / 电话」，设为默认、增删改；至少保留一条，删除默认抬头时自动提升下一条。
- 打印预览新增「单据抬头」选择器：默认选中默认抬头，可在本次打印内切换；打印站 / 本机直打任务记录所选抬头，打印页按所选抬头渲染。
- 纸面企业信息：报价单 / 销售单 / 加工单标题下方印当前抬头的地址与电话（有值才印，缺值不印空行）；水洗唛沿用所选抬头的企业名称。
- 判据：`DocHeaderControllerTest` / `DocHeaderServiceTest` / `PrintStationJobServiceTest`；前端 `DocHeadersPanel.test.tsx` / `PaperDocTitle.test.tsx` / `PrintDocPreview.test.tsx` / `order-detail.test.tsx` / `print-station-page.test.tsx` / `doc-header.test.ts` / `api-doc-headers.test.ts`。
### 定型不再放默认路线主线，改由「加工项=定型」触发（2026-12-21，issue #10372）

- 默认窗帘主线 9 道（精裁/三边/熨烫/复烫/车被/外帘打卷/打包/外帘装袋/外帘发货）；`定型` 不再默认出现在加工单，只有订单带了 `加工项=定型` 时才由适用条件 `processing_item=定型 → insert 定型` 插入。
- 存量租户由 V255 迁移：默认路线 mainline（JSONB 兼容镜像 + 关系表 `production_route_template_operations`）移除定型，并给有活跃定型加工项的租户补 `production_route_rules` 与 `production_operation_conditions`（运行面真值源）同源规则；新租户开租种子直接同终态。
- 判据：Java `ProductionSeedProcessingItemRulePositionTest` / `ProductionSeedTemplateServiceTest` / 路线快照测试；Python `test_route_model_v2.py` 与 `test_dingxing_processing_item_migration.py`（真库跑 V255 两遍幂等）。

### 订单收款方式只在确认付款时选择（新增/修改订单不再重复录入）（2026-12-21，issue #10371）

- 新增订单页与修改订单弹窗移除「收款方式」字段（与确认付款入口重复）；建单 / 改单请求不再提交收款方式。
- 收款方式保留在订单列表「收款」弹窗与订单详情「确认付款」弹窗（含银行/其他备注与历史候选）；订单详情的只读「收款方式」展示保留；确认收款仍同步写入资金流水支付方式。
- 判据：`orders-new.test.tsx` / `EditOrderContentModal.test.tsx` / `EditOrderMetaFields.test.tsx`（字段不得出现、载荷不带两键）、`orders-new-slice-characterization.golden.json` 同步重录。

### 生产验收修复包：免选成品入库 / 财务方式 / 报工时间 / 打印流水 / 本机网络提示 / 窄屏排版（2026-12-21，issues #10364–#10369）

- 成品入库（#10365）：旧码（加工单级 `/o/`）且整单只有一套×一个部位时，扫码会「免选」直接出部位级视图（不带 `set_id`）；打包报工现在按 `set_no` 反查 `setId` 再换部位码入库，不再把加工单级 token 拿去入库。H5 同时展示回执的 `finished_inbound_error`。
- 财务（#10367）：订单退款/作废退款流水沿用原订单的收款方式，按支付方式汇总不再落进「其他」。
- 报工时间（#10366）：后台订单详情 / 生产进度的 `reportTimeText` 对 UTC `Z` 时间换算到 Asia/Shanghai 展示。
- 打印流水（#10368）：本机打印成功、打印站下发成功也写订单打印流水（此前只有系统/蓝牙通道写）。
- 本机网络（#10369）：打印预览在没有任何本机/远程打印机时提示确认终端运行并允许浏览器访问本机网络。
- 排版（#10364）：1024 宽（xl 以下）侧边栏改为抽屉，内容区不再被 240px 常驻栏挤压；设置页配置域在窄屏上下排；订单列表第一列留左边距；财务流水金额字号统一为 14px、备注列最小 160px。
- 判据：`ProductionScanCompleteServiceTest#legacyPackReportWithSinglePositionAutoSelectionResolvesPartToken`、`OrderFeeSupportTest#refundInheritsOrderPaymentMethod`、`operation-list.test.ts`、`order-detail.test.tsx`、`OrderTable.test.tsx`、`SidebarRedesign.test.tsx`、`worker-h5-finished-label.test.mjs`。

### 旧码（加工单级 /o/）打包报工也能入成品库并出「打印入库标签」（2026-12-21，issue #10352）

- 旧码选完套 + 部位后，打包报工按「套 × 部位」解析该件的部位码再入库（不再拿加工单级 token 去解析，之前解析不到 ⇒ 无成品入库卡、无打印入库标签按钮、无成品入库单）。
- 新码（/s/ 部位码）路径不变；部位码解析不到时维持原行为（不入库、回执提示这件没有可入库的成品码）。
- 判据：`ProductionScanCompleteServiceTest#legacyPackReportResolvesPartTokenForFinishedInbound`。

### 小程序/Taro H5 报工页「报工时间」按 Asia/Shanghai 显示（2026-12-21，issue #10345）

- `reportOverview.ts` 的 `reportTimeText` 对带时区（`Z` / `±HH:MM`）的服务端 `reported_at` 先换算到业务时区 Asia/Shanghai 再落文本（13:09 不再显示成 05:09）；不带时区保持原样。
- 与终端 H5 的 #10338 修复同口径。判据：`frontend/bmini-app/tests/report-overview.test.ts` 新增 UTC→本地用例；9 passed。

### 订单增加收款方式：复用财务支付方式，银行/其他可备注，历史值直接可选（2026-12-21，issue #10357）

- 新增订单、修改待付款订单、订单详情「确认付款」、订单列表「收款」弹窗均可选择收款方式：微信 / 支付宝 / 银行转账 / 现金 / 其他（与财务流水同一份词表）。
- 选银行转账可备注哪家银行（如郑州银行），选其他可填自定义说明；历史用过的银行/自定义方式直接成为下拉候选，也允许新增。
- 确认收款时同步写入订单收款方式与本次资金流水的支付方式；订单详情展示收款方式。
- 判据：`OrderPaymentMethodTest` / `OrderPaymentServiceTest` / `OrderContentEditTest` / `OrderCreationServiceTest` / `OrderControllerTest` / `OrderDtoContractTest`；前端 `payment-method.test.ts` / `PaymentMethodField.test.tsx` / `EditOrderMetaFields.test.tsx` / `EditOrderContentModal.test.tsx` / `orders-new.test.tsx` / `order-detail.test.tsx` / `orders-confirm-modal.test.tsx`。

### 存量工序单位 折/孔/卷 统一显示为「幅」并按幅计件（2026-12-21，issue #10351）

- 工序设置、生产进度、工人端等读面把存量 `折 / 孔 / 卷` 统一归一为 `幅`；新生成工序实例的单位快照也写 `幅`。
- 算料层同步归一：`折 / 孔 / 卷` 的应做数量按幅口径取 `set_count`（缺键 / 非正数兜底 1），不再读 `pleat_count` / `holes` / `roll_count`；`米` 仍取用料量，历史已生成报工的金额不回算。
- 判据：`test_operation_qty.py` / `test_routing.py`（折/孔/卷归一为幅）、`ProductionOperationQueryServiceTest` 与 `ProcessingOrderServiceTest`（读面单位=幅）、`ProductionOperationCommandServiceTest`（写入归一）。

### 打包完成即该套完工；移除整单打包入库（2026-12-21，issue #10348）

- 成品入库只来自打包工序报工（当前扫到的这一件）；移除整单打包入库：订单打包、工人发货、商家发货都不再把整单成品一次性入库。
- 套完工口径改为「打包工序报满」（打包是最后一道工序）：套详情 / 套列表 / 扫码进度 / 订单套完成度按此判定；打包完成即可出库，无打包工序不算完工。
- 判据：`ProcessingSetReadServiceTest`（打包完工 3 条）、`OrderShipmentServiceTest`（pack / ship 不再整单入库）、`MerchantShipmentAtomicityTest`、`FinishedGoodsServiceTest`（扫码报工只入当前件）。

### 工序适用条件改为充分必要条件：工艺/特殊选项触发 OR，部位条件 AND（2026-12-21，issue #10342）

- 一道工序配置了「做」条件后，条件全部满足才做；任一不满足即使它在路线主线里也不做。单条「部位=纱帘 → 做」即表示只在纱帘做，无需再配布帘/帘头不做。
- 工艺、特殊选项、加工项、售卖方式等触发条件之间是 OR（任一命中即可，特殊选项视为特殊工艺）；部位条件是必要过滤，全部满足才做（AND）。「不做」条件维持命中即不做；同时命中 insert/remove 时沿用 insert 胜。
- 实例化侧不再二次编织条件工序（避免把被条件排除的主线工序重新插回）；Python 真值源 `build_route_v2` 同步同一口径。
- 判据：`ProductionRouteParityTest`（单条部位条件过滤主线/非主线、触发 OR + 部位 AND、帘头制作 工艺/选项 OR）、`ProcessingOrderServiceTest`、Python `test_routing.py`。

### 工序计件单位：米按用料量、幅按套（1 套成品帘 = 数量 1），工序单位默认只提供「米/幅」（2026-12-21，issue #10347）

- 工序单位「幅」的原应做数量取 `panels`（幅数）→ 改为按套计：取 `set_count`，缺键 / 非正数兜底 1（与「套」同口径）；**米**仍取订单行算料输出 `fabric_meters`（用料量）。
- 工序设置页「单位」默认只给「米 / 幅」两个选项，默认米；存量 `折/孔/卷/套/个/件` 旧值在编辑时保留，不静默改口径。
- 判据：`backend/ai-agent-service/tests/test_production/test_operation_qty.py`（幅在 `{panels:2,set_count:1}` 下取 1）、`test_routing.py`（目录「幅」类按套）、`frontend/admin-web/tests/unit/components/OperationPricePanel.test.tsx`（单位选项 = 米/幅、默认米）。

### 销售订单列表「备注」列不再省略号截断（2026-12-21，issue #10343）

- 订单列表备注列由 `truncate` 改为在列宽内换行显示全文（`whitespace-normal break-words`），保留 RemarkPopover 看完整备注；为备注格补 `data-testid="order-remark-<id>"`。
- 判据：`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`（F-02 备注列用例）；OrderTable 36 passed。
- 复测：1440×900 截断审计 /orders 剩余 7 处（备注列）→ 修后应为 0。

### 报工回执的「本套工序」总览改为报工后的最新一份（2026-12-21，issue #10340）

- 报工成功后回执里的 `set_overview` 由报工前快照改为报工后重解析的最新总览；配合 #10338 的终端 H5，报工后「本套工序」行立即显示已报数量/报工人/报工时间，不再出现页头「都已报工」而列表行仍「待报工」。
- 判据：`ProductionScanCompleteServiceTest.completeReceiptCarriesPostCompletionSetOverview`；本类 45 tests 全绿。

### 销售订单列表收货人信息、财务流水备注不再省略号截断（2026-12-21，issue #10335）

- 销售订单列表「收货人信息」列：姓名/电话/地址在列宽内换行完整显示（原 `truncate` 会把电话、地址截成省略号）。
- 财务对账·资金流水备注：长备注在列宽内换行完整显示（原来 200px + `truncate`）。
- 判据：`frontend/admin-web/tests/unit/components/OrderTable.test.tsx`、`tests/unit/pages/finance.test.tsx` 新增 F-02/F-03 用例；两文件 55 passed。
- 账本密度：1440×900 行数需复测（行高可能随换行增加）。

### 工人端报工页：报工回执带回最新「本套工序」明细 + 报工时间按 Asia/Shanghai 显示（2026-12-21，issue #10337）

- 报工成功后页头「本套工序都已报工」与列表行不再矛盾：回执里的 `set_overview` 直接刷新「本套工序」行（已报数量/报工人/报工时间），不用刷新页面。
- 报工时间 / 质检 / 返工记录里的带时区时间戳（如 UTC `…Z`）统一换算到业务时区 Asia/Shanghai 再落文本（11:32 不再显示成 03:32）。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-scan-complete.test.mjs`（⑩/⑪ 用例）；H5 全量 477 passed。

### 工人端 P1 收口（六）：机台缺项文案改人话（2026-12-21，issue #10315）

- 机台页缺项不再把 `finished_height` / `cutting_height` 等内部字段名印给工人，映射为「成品高 / 裁高值」；服务端 `missing_reason` 里的同名字段也一并替换，未知字段原样保留。
- 判据：bmini 全量 1622 passed；H5 全量 475 passed；`tsc --noEmit` 通过。

### 工人端 P1 收口（五）：无工序文案改人话 + 入库/发货可重新拍照（2026-12-21，issue #10315）

- 终端 H5 与小程序报工的「无待做工序」说明由内部口径「工序未确定 ⇒ 不得记账」改为「这道工序还没确定，先找车间主管确认由谁做（现在不会记账）」。
- 小程序拍照入库确认步、拍照发货核对步增加「重新拍照」，清掉上一轮输入/识别结果并回拍照步，连续作业不用退出或重扫。
- 判据：bmini 全量 1622 passed；H5 全量 475 passed；`tsc --noEmit` 通过。

### 工人端 P1 收口（四）：入库继续拍下一张 + 机台报返工幂等（2026-12-21，issue #10315）

- 小程序拍照入库打过标签后增加「继续拍下一张」：清空上一张的输入并回到拍照步，连续入库不用退出页面。
- 机台页报返工增加 `X-Client-Request-Id` 持久化：断网后同原因重试复用同一个键（独立 pending 键，不与报工互相回放），换原因或服务端答复后清键/换新键。
- 判据：bmini 全量 1620 passed；H5 全量 475 passed；`tsc --noEmit`、`check-ui-regression.sh`、`contract-check.sh` 通过。

### 工人端 P1 收口（三）：H5 返工幂等与结果/错误归位（2026-12-21，issue #10315）

- 终端 H5 报工页「报返工」：同一工人 / 同一张码 / 同一工序 / 同一原因重试复用 `X-Client-Request-Id`，断网未确认的请求落盘，服务端已答复或成功后清键；改原因则换新键。
- 终端 H5 报工 / 返工 / 质检的结果与错误在整页重绘后自动 `scrollIntoView`，不再落在长规格/批次内容之外、工人点了按钮看不到结论。
- 判据：H5 全量 474 passed；bmini 1619 passed（未新增 bmini 改动）。

### 工人端 P1 收口（二）：H5 首屏读工人失败不静默登出、旧码可换一套、补打后可继续补打（2026-12-21，issue #10315）

- 终端 H5 首屏读 `current-worker` 时，只有会话过期才登出；网络/服务端瞬时失败保留本地 session，显示「读不到当前工人 + 重新加载」，不再把人误踢到登录页。
- 小程序旧码选择块（裁高计算 / 精裁清单 / 报工）在选错套后可点「换一套」回到套号清单，不重新扫码。
- 小程序补打结果页增加「继续补打」，回到拍照步接着补下一张。
- 判据：bmini 全量 1619 passed；H5 全量 473 passed；`tsc --noEmit`、`check-ui-regression.sh`、`contract-check.sh` 通过。

### 供应商列表一屏自适应（Batch 12）：主列表 1440×900 至少 10 行（2026-12-20，issue #10266）

- 供应商 `/suppliers` 接入整屏高度链：页头、待指派卡、应付对账卡固定在首屏；主卡片弹性，搜索固定、供应商表数据区内部滚动并保持表头吸顶。
- **待指派清单与应付对账卡默认折叠为一行摘要**（显示待指派数量 / 合计与尚欠或「付款未登记」），点击「展开查看」后原建档、逐家金额与登记付款入口不变，避免卡内容挤掉主列表；卡内明细仍可滚动。
- 1440×900 下 20 行供应商 fixture 完整可见 ≥10 行，1920×1080 严格更多；1440×700 保持一屏框架。不改接口、权限、字段与字号 token。
- 判据：`tests/e2e/specs/quality/suppliers-onescreen.spec.ts`（UI-180）；现有 suppliers 单测 15 passed；生产发布由用户执行，本会话不触发 release。

### 页面标题块移除，列表垂直空间释放（2026-12-20，issue #10304）

- 顶栏面包屑已显示当前页面名，`PageHeader` 不再视觉渲染页面标题/副标题（保留 `sr-only` 语义与读屏大纲），所有使用该原语的页面统一生效；有动作区时只保留一行右对齐动作区，无动作区不占位。
- 商品管理、价格本等列表页首屏因此多出约 60px 垂直空间（价格本 1440×900 可见行由 18 增至 19）；不改接口、权限、业务动作与字号 token。
- 判据：`tests/e2e/specs/quality/page-title-compact.spec.ts`（UI-185，改前 sr-only 容器 61px → 改后 ≤2px）；`PageHeader.test.ts` 17 passed（含类级守卫）；页面单测 193 passed；整屏几何 E2E（知识库/价格本）3 passed；生产发布由用户执行，本会话不触发 release。

### 余料台账一屏自适应（Batch 17）：1440×900 至少 10 行（2026-12-20，issue #10313）

- 余料台账 `/production/remnants` 接入整屏高度链：页头、汇总卡、状态筛选、分页固定首屏；余料表数据区弹性并内部滚动、表头吸顶。
- 汇总卡收紧内边距；**小件优先匹配面板默认折叠为一行摘要**（点击「小件优先匹配」展开后原搜订单/选明细行/查匹配/回收入口不变），避免常驻面板挤掉台账；表格行高收紧（不缩字号）。
- 1440×900 下 20 行 fixture 完整可见 ≥10 行，1920×1080 更多；1440×700 保持一屏框架。不改接口、字段、口径、小件匹配/报废/筛选/分页语义。
- 判据：`tests/e2e/specs/quality/remnants-onescreen.spec.ts`（UI-187）；现有 remnants 单测 11 passed；生产发布由用户执行，本会话不触发 release。

### 岗位权限页一屏自适应（Batch 14）：卡片网格 1440×900 可见两行、屏幕越大越多（2026-12-20，issue #10281）

- 岗位权限 `/roles` 接入整屏高度链：页头与只读工人端菜单卡固定首屏；岗位卡片网格弹性并内部滚动。
- 岗位卡片收紧内边距与间距（不缩字号）、日期改单行展示；工人端只读卡压缩为紧凑块，把高度让给岗位卡。
- 1440×900 下 30 张岗位卡 fixture 完整可见 9 张（三行），1920×1080 更多；1440×700 保持一屏框架与内部滚动。不改接口、权限、岗位增删改/描述与默认菜单展开语义。
- 判据：`tests/e2e/specs/quality/roles-onescreen.spec.ts`（UI-182）；现有 roles 单测 26 passed；生产发布由用户执行，本会话不触发 release。

### 省料分析一屏自适应（Batch 16）：批次趋势 1440×900 至少 10 行（2026-12-20，issue #10292）

- 省料分析 `/production/saving-board` 接入整屏高度链：页头、省料指标卡、省料明细（默认收起）与口径卡固定首屏；批次趋势表弹性并内部滚动、表头吸顶。
- 指标卡与折叠卡收紧内边距（不缩字号），批次趋势行高收紧；1440×900 下 20 行 fixture 完整可见 ≥10 行，1920×1080 更多；1440×700 保持一屏框架。
- 不改接口、字段、算料口径、时间粒度切换、刷新、趋势/省料明细/合计与口径折叠语义。
- 判据：`tests/e2e/specs/quality/saving-board-onescreen.spec.ts`（UI-184）；现有 saving-board 单测 5 passed；生产发布由用户执行，本会话不触发 release。

### 财务对账列表一屏自适应（Batch 10）：流水/对账 1440×900 至少 10 行（2026-12-20，issue #10261）

- 财务对账 `/finance` 接入整屏高度链：页头、日期筛选、汇总卡、页签固定；资金流水与应收对账表格数据区内部滚动，表头吸顶，分页固定；收支汇总区内部滚动。
- 日期筛选压缩为单行控件、汇总卡片压缩为紧凑两行（金额字号不变），短屏隐藏页头副标题；1440×900 资金流水与应收对账完整可见 ≥10 行，1920×1080 展示更多；1440×700 保持一屏框架。
- 不改接口、金额口径、登记收支、筛选/分页语义与全局字号 token；生产发布由用户执行，本会话不触发 release。
- 判据：`tests/e2e/specs/quality/finance-onescreen.spec.ts`（UI-178）；现有 finance 单测 19 passed。

### 待出库按订单商品行（每行一套）判定，撤销整套批量入库（2026-12-20，issue #10300）

- 修正 #10275：订单只有商品行 / 帘种，没有「部位」维度；待出库与发货判定改为按订单实际商品行（每行一套）——全部商品行都有在库成品行即放行，少一行即不可见/拦截，不再读 `processing_set_part_tokens` 或 `set_id`。
- 撤销「同一套所有未在库部位一次性入库」：打包工序报工只入库当前扫到的那一件；扫码回执不再依赖 `scope` 驱动整套入库。
- 判据：`FinishedGoodsReadinessServiceTest`（`allOrderItemsInStockIsReady` / `partialOrderItemsInStockIsNotReady` / `orderItemGranularityIsReadyOnlyWhenAllItemsInStock` / `finishedCurtainReadyIsTriState`）、`ProductionScanCompleteServiceTest#packReportAttachesFinishedInbound`（WH-012）。
### 工人端体验补全：登录返回回读、列表回页刷新、H5 首屏加载与旧回执（2026-12-20，issue #10317）

- 小程序：工人登录页返回原页后重算工人身份（`useWorkerReadyOnShow`，12 个工人页统一接入）；待出库单 / 返工记录 / 我的计件在 `useDidShow` 时重读列表；库存修正改输入后清掉上一笔回执；首页待出库数在服务端截断时不显示偏小的精确数字；拍照发货 summary 将订单状态显示为中文。
- 终端 H5：5 个页面首屏先显示「正在读取…」占位，不再白屏。
- 判据：bmini 全量 1604 passed；H5 全量 472 passed；`tsc --noEmit` 通过。
- 登录入口统一：待出库单 / 拍照发货 / 返工记录 / 我的计件改走独立工人登录页（登录后回原页），不再把工人带到三角色商家登录页。
- 小程序报工手输码遇 401 后就地登录，登录后继续解析刚才的码，不再丢回首页。
- 次级操作点击区统一抬到 44 CSS px（88 设计 px）；待出库单预览底部按钮允许换行；报工「本套工序」长工序名允许折行。
- 终端返工记录 403 文案改为「你的账号未开通」，不再误说「本机未开」。
- 终端页头「登出 / 切换」增加确认；确认框不可用时明确说没有执行、不发清身份请求。
- 小程序裁高计算 / 精裁清单 / 质检记录的正读结果卡增加「再扫一个/再查一个」入口，连续作业不必退回首页。
- 终端机台屏窄屏把「裁高值 + 完成」所在列提到信息卡之前；小程序拍照入库的「我确认」改为整行 88 设计 px 点击区。

### 工人端第一批体验修补：报工按钮前置、登录保留、机台 401 出口、裁高 tab、发货幂等（2026-12-20，issue #10315）

- 终端 H5 报工页：主按钮移到本部位生产信息之前，避免手点报工时被长规格/质检/返工记录推到屏底；登录失败后保留企业编码与工号（PIN 仍清空）；机台屏 401 后清掉过期的 worker 并显示「去登录」，不再只让工人反复重扫。
- 小程序：裁高计算多樘窗的选中部位 tab 增加可见选中态；首页退出增加确认（取消不结束会话）；拍照发货把订单/实发数量/单位/运单号/物流/照片纳入幂等指纹，输入变化换新键、同输入重试才复用。
- 报工页「报返工」：旧后端不下发 `rework_records` 时不再展示入口（避免点了页面无变化）；点开后自动滚到表单。
- 拍照发货：提交校验/服务端失败错误改贴在「生成发货单」正上方，不再只显示在长表单顶部。
- 成品出库单：收货人 / 物流公司长名称允许折行，不再被省略号截断。
- 终端所有页面断网时不再显示浏览器英文错误（`Failed to fetch`），统一转成「网络连不上，请检查网络后再试」。
- 判据：H5 全量 470 passed；bmini 定向 139 passed；`check-ui-regression.sh`、`contract-check.sh` 通过。

### 工人端出库/报工/入库的误触与幂等护栏（2026-12-20，issue #10314）

- 待出库单「出库完成」改成先确认再提交（确认框念出订单号，写清不可撤销）；H5 补「出库中…」、成功结果提示与同单重试复用幂等键，bmini 确认框失联时明确说「没有提交」且零请求。
- 修报工失败后改批次 / 换工序 / 改报工三态仍沿用旧幂等键：输入变化就换新键，同输入重试仍复用；避免服务端回放旧结果导致「显示成功但新输入没记上」。
- 修拍照入库每次提交都新建幂等键：同表单重试复用建单/过账键，表单内容变化才换新键，成功进入标签步后清空。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs`、`worker-h5-cutting-batch.test.mjs`、`frontend/bmini-app/tests/worker-shipment-orders-page.test.tsx`、`worker-report-page.test.tsx`、`worker-inbound-page.test.tsx`。

### 销售订单列表：收货人信息默认前置 + 列显示与顺序可自定义（2026-12-20，issue #10303）

- 销售订单列表默认列序把「收货人信息」从第 9 列前置到第 3 列（订单ID / 状态之后）：不配置也能一眼看到客户姓名 / 电话 / 地址；默认仍是 14 列，列集合与数据口径不变。
- 表格上方新增「显示列」：勾选控制列显隐，拖动（或上移 / 下移按钮）调整顺序，「恢复默认」回到默认列序与全显；订单ID / 状态 / 操作三列固定显示、不可移动（操作列继续右缘冻结）。
- 偏好保存在本机（localStorage），刷新 / 重新进入页面保留；换设备不同步。存储损坏或含已下线列名时自动回退默认，不白屏、不丢列。隐藏列后空态 / 加载骨架 / 行内发货展开行的 `colSpan` 随可见列数同步。
- 判据：`frontend/admin-web/tests/unit/components/order-columns.test.ts`、`frontend/admin-web/tests/unit/pages/orders-column-settings.test.tsx`（UI-186）；既有列几何判据升级为同时守「状态」「收货人信息」在默认视口内；不改接口、权限、筛选与分页语义。

### 订单详情作业单多商品改为宽屏主从 + 摘要折叠（2026-12-20，issue #10302）

- 订单详情「作业单」区有多个商品时：宽屏左侧为紧凑商品列表（品名 / 颜色 / 数量 + 工序进度），右侧吸顶显示当前选中商品的完整明细；窄屏明细紧跟选中摘要行之后。明细始终只渲染一份 DOM。
- 工艺规格由「一行一项」改为自适应多列键值网格（算料公式 / 特殊选项跨满行）；加工项与工序改为紧凑标签行；顶部加「共 N 项 / 工序待做 N 项」与「全部 / 工序待做」筛选，默认先选中第一条工序待做项。
- 单商品仍是一块完整明细（规格多列），不出现无意义的单行列表；不改接口、权限、「复制全部」文本与纸面单据。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingOrderBlock.test.tsx`（多商品选中 / 筛选 / 单份明细 / 多列结构）、`tests/e2e/specs/orders/order-workorder-multi-item.spec.ts`（20 项 · 1440×700 首屏 6 项摘要 + 390 窄屏明细紧随选中行）。

### 价格本一屏自适应（Batch 13）：三层价 1440×900 至少 10 行（2026-12-20，issue #10272）

- 价格本 `/price-books` 接入整屏高度链：页头、客户筛选与已选 SKU 摘要固定在首屏；三层价格卡（协议价 / 等级价 / 阶梯价）各自弹性并内部滚动，层标题固定、行高收紧。
- 选中 SKU 后两栏选品器自动收起为「正在维护：… 更换 SKU」，把高度让给价格列表；点「更换 SKU」可重新展开选品器（客户筛选始终可见）。
- 1440×900 下 30 条 fixture 完整可见 ≥10 行（实测 18 行），1920×1080 更多；1440×700 保持一屏框架。不改接口、权限、价格口径、新增价格弹窗与改价审批语义。
- 判据：`tests/e2e/specs/quality/price-books-onescreen.spec.ts`（UI-181）；现有 price-books 单测 12 passed；生产发布由用户执行，本会话不触发 release。

### 成品入库标签不再挤压错乱：纸长按内容撑开 + 四字字段不折行，底部居中加印水洗唛同款二维码（2026-12-20，issue #10270）

- 修「入库标签打印样式错乱挤压」：终端 `PRINT_HOOK` 只读样式表里第一个 `@page`（静态 50×70mm），动态纸长只追加了新 `<style>` ⇒ 内容高于 70mm 时被等比压回 70mm 压扁；现在打印前同步改写既有 `@page` 规则（`syncFirstPageRule`），纸面高度与 `@page` 同一份量高结果。
- 恢复此前清晰样本的版面并统一两条打印链：标签栏宽改为随字号伸缩的 `4.5em` + `nowrap`（四字字段不折行），**值不截断缩略**、放不下换行印全文（H5 入库标签与成品出库单；bmini 画布 `rowsLabel` 同口径）。
- 成品入库标签底部居中加印**出库页面二维码**（H5 `/b/report/` 抓屏打印 + bmini 画布）：扫码跳转到 `/b/report/shipment.html?order=<订单 id>`（待出库单按该订单自动展开；不在待出库列表的单走新读面 `/api/worker/shipment/orders/{id}/outbound-view` 展示订单详情、已完成套数、全部成品帘入库标签号与仓位号）；**不再**使用水洗唛报工短链；缺订单不画假码；纸长随之撑开。
- 出库页订单详情增加「套数商品摘要」：按订单套数列出每套的帘种 + 品名，并标出「已入库 / 未完成」；未入库的套也列出（后端 `order_sets` 按订单套/商品行补齐），一眼知道哪套还没完成。
- 修「可出库状态仍看不到」：`ProcessingSetPartTokenMapper.selectByOrderId` 只取**活跃加工单**的部位码（取消旧加工单的 token 不再参与「本单全部部位码」）；否则取消旧单并重派后，待出库判定永远缺旧 token、打包还会因补旧 token 撞在库唯一索引而 409（issue #10299）。
- 待出库单的成品出库单预览从「列表末尾」改为**紧贴选中行下方展开**（issue #10311）；H5 与 bmini 同步，扫码 `?order=` 命中第一行也直接贴在第一行下面。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-finished-label.test.mjs`、`worker-h5-shipment-ready.test.mjs`、`worker-h5-scan-complete.test.mjs`、`frontend/bmini-app/tests/rows-label-layout.test.ts`、`FinishedWashLabelTest`。

### 知识库列表一屏自适应（Batch 11）：知识卡片 1440×900 至少 10 行（2026-12-20，issue #10263）

- 知识库 `/knowledge` 接入整屏高度链：页头、页签栏固定；知识卡片页签的筛选条/筛选行固定，表格数据区内部滚动并保持表头吸顶、分页固定；待确认/行业模板/口径/知识缺口页签内容区内部滚动。
- 继续沿用 1440×900 至少 10 行口径：20 行 fixture 完整可见 ≥10 行，1920×1080 更多；标题与常见问法同行、更新时间单行，行高收紧（不缩字号）。
- 搜索/分类/来源/状态筛选、分页、新建/编辑/发布/归档、待确认审批与模板/口径/缺口语义不变；不改接口、权限与字号 token；生产发布由用户执行，本会话不触发 release。
- 判据：`tests/e2e/specs/quality/knowledge-onescreen.spec.ts`（UI-179）；现有 knowledge 单测 19 passed。

### 联合打印按单据各自绑定/选择的打印机出纸，不再整批统一用上一次默认（2026-12-20，issue #10291）

- 联合打印每一张都读该单据 + 纸型自己的出纸位置绑定：销售单、报价单、加工单、水洗唛可以分别绑定不同打印机，各自从对应打印机出纸；只有从未绑定过的单据才回落「上一次默认打印机」。
- 面板里点单据框切换预览（不改变勾选），再在打印机下拉里为该单据选打印机即完成绑定；联合打印开始时按各单据绑定逐张出纸。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`（两份单据绑定不同打印站 → 联合打印分别下发到各自站点）、`frontend/admin-web/tests/unit/lib/print-destination.test.ts`、`tests/unit_ci_workflows/test_print_station_joint_batch.py`（G5 改为按单据绑定，禁 `preferLastUsed`）。

### 工人首页「待出库单」红点数字随出库完成刷新（2026-12-20，issue #10289）

- 修「出库单列表点完成出库后，返回待出库单菜单数字没变」：工人首页的待处理数原本只在组件挂载/菜单变化时读一次；从待出库单页 `navigateBack` 返回时页面不重挂，红点停在旧值。现在首页每次重新显示（`useDidShow`）都会重读待出库单 / 返工记录行数，出库完成后红点随之减少/消失。
- 计数仍等菜单开关落定且入口可见时才请求（不向无权限工人打 403）；读失败仍不显示数字，不冒充 0。入口显隐、路由与点击行为不变。
- 判据：`frontend/bmini-app/tests/worker-home-page.test.tsx`（返回首页重读待处理数用例，BM-034 判据 8）。

### 通知中心一屏自适应（Batch 15）：1440×900 至少 10 行（2026-12-20，issue #10286）

- 通知中心 `/notifications` 接入整屏高度链：页头、状态 Tab/业务类型筛选、分页固定首屏；通知列表数据区内部滚动。
- 通知项压缩为两行：第一行标题（超长省略）+ 渠道标签 + 相对时间 + 已读/删除操作；第二行正文单行省略（不缩字号）。失败态与空态保留原语义。
- 1440×900 下 20 条 fixture 完整可见 ≥10 行，1920×1080 更多；1440×700 保持一屏框架。不改接口、权限、已读/删除/筛选/跳转语义。
- 判据：`tests/e2e/specs/quality/notifications-onescreen.spec.ts`（UI-183）；现有 notifications 单测 11 passed；生产发布由用户执行，本会话不触发 release。

### 联合打印面板：只有点方形勾选框才改选择/反选，点单据框只切换预览（2026-12-20，issue #10280）

- 联合打印勾选面板里，方形勾选框与单据名拆成两个独立点击区：点勾选框只切换「这次打不打这一份」，点单据框（名称 / 纸型 / 张数）只切换预览，不再顺带改勾选；「当前」标记与已选顺序（序号）不变。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`（点单据框 → 勾选状态不变且预览切换；点勾选框 → 勾选切换）。

### 后台「修改订单」弹窗补齐为全字段修改（2026-12-20，issue #10283）

- 待付款订单的「修改订单」弹窗新增：选择客户（带出收货信息与常用物流）、常用物流/快递与物流公司、加急 / 外发加工 / 要求到货日、订单备注、明细行售卖方式（散剪 / 整卷）与卷数 / 每卷米数。
- 后端 `PUT /api/admin/orders/{id}/content` 同步支持上述字段；三态口径与既有通道一致（未传 = 不改、空串 = 清空），到货日非法或备注超 2000 字直接 422；加急 / 外发 / 到货日变化后通知派单池重算，审计快照覆盖新增字段。
- 既有约束不变：仅待付款可改、金额服务端重算、库存重校验、加工单生成后拒绝修改。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/OrderContentEditTest.java`、`frontend/admin-web/tests/unit/components/EditOrderContentModal.test.tsx`（⑩~⑭）。

### 手持标签机报工页「本套工序」320dp 窄屏工序名不再被挤成竖排（2026-12-20，issue #10269）

- 终端 H5 `/b/report/` 的「本套工序」在 320 CSS px 窄屏（如部分 5.5" 以下手持标签机）上，三个 nowrap 数字列把工序名压到约 25px，出现「打 / 包」「熨 / 烫」逐字竖排；360px 屏正常，同版本两端看起来样式不一致。
- 窄屏（`max-width: 359px`）改为两行网格：第一行工序名 + 状态，第二行应做 + 已报，报工人 / 报工时间仍另起整行；≥360px 保持原四列单行，字号与触控目标不变。
- 判据：`frontend/bmini-app/tests/mobile-layout-contract.test.ts`（窄屏兜底缺失 / 位置错 ⇒ 红）；Playwright 实测 320px 工序名列由 24.8px 恢复到 180px+，360px 布局不变。
### 订单详情与生产明细的工序补报工人/报工时间，订单详情按报工时间升序（2026-12-20，issue #10271）

- 销售订单详情的「工序」清单每行显示**报工人**与**报工时间**（`YYYY-MM-DD HH:mm`，最近一次正常报工；未报工不显示），工序行按报工时间升序排列（早报在前、未报工按原序排最后、同时间保持原序）；「复制全部」文本同步带出这两项。
- 生产明细的「工序进度」表新增「报工时间」列（无报工显示「—」）；后端 `GET /api/admin/production/orders/{orderId}/operations` 的工序行追加 `reported_at`（只取 normal 报工、无报工为 null），排序口径与工人报工页 #10247 共用同一份聚合助手；部位之间按最早报工时间升序、无报工部位按原序排最后。
- 判据：`ProductionServiceTest`（报工时间与排序）、`ProcessingOrderBlock.test.tsx`、`ProductionProgressTable.test.tsx`（UI-188）。

### 套级「打包」工序报工完成 ⇒ 同一套全部部位成品一次性入库，完工后的订单可正常出现在待出库单（2026-12-20，issue #10275）

- 修「完成打包工序后待出库单仍看不到」：套级打包工序实例化时只挂在主布行，扫码报工原先只入库扫到的那一个「套 × 部位」token，同套的纱帘 / 帘头等部位永远没有入库时机 ⇒ 待出库判定要求全部 token 在库，订单被永久挡住。
- 现在扫码解析回执带出工序库的 `scope`，`scope='set'` 的打包报工会把同一套下所有未在库部位一次性入库（已在库的跳过、同单其它套不动、仍走同单同仓）；部位级打包工序维持只入当前一件。手工「订单打包」动作与既有待出库/出库判据不变。
- 判据：`FinishedGoodsServiceTest#setLevelPackReportReceivesAllPartsOfSameSet` / `#setLevelPackReportSkipsPartsAlreadyInStock`、`ProductionScanCompleteServiceTest#setScopePackReportInboundsWholeSet` / `#positionScopePackReportOnlyInboundsScannedPiece`、`ProductionScanServiceTest` 的 `scope` 断言（WH-012）。

### 工人端字体大小可调：报工页等工人页面支持标准 / 大 / 特大三档（2026-12-20，issue #10256）

- 工人反馈报工页字号偏小：小程序工人端新增「字体大小」入口（工人首页、扫码报工页页头各一个），点开可选标准 / 大 / 特大，选完立即生效并本机记忆（设备级，默认标准）。
- 生效范围为全部工人端页面（报工页、首页、计件、返工、待出库单、入库 / 补打 / 发货、裁高计算、库存修正、质检、登录页及工人共享组件）；商家端页面不变，默认标准档渲染逐字不变。
- 三档只放大不缩小（1 / 1.25 / 1.5 倍），字号仍守既有 750 设计尺度 24px 下限；纯端侧显示偏好，零后端 / 零接口 / 零记账口径改动。
- 判据：`frontend/bmini-app/tests/font-scale.test.ts`、`worker-font-scale.test.tsx`、`worker-font-scale-guard.test.ts`（BM-088）。

### 库存修正页：修正面板紧跟所选批次 + 提交确认框不再「点了没反应」（2026-12-20，issue #10257）

- 工人端库存修正（手机小程序 / 手持标签机 `/b/` 同一页）：选中某个批次号后，实盘米数 / 原因 / 备注与「提交修正」直接出现在**所选批次那一行下面**，不再排在列表末尾要滑到底；回执与错误提示也紧跟这一行。
- 修「点击提交库存没有反应」：根因是提交前确认框的取消按钮文案 `再检查一下`（5 个汉字）超出 Taro H5 / 微信的 4 汉字上限，`showModal` 直接 reject 且页面未处理 ⇒ 静默不提交。改用共享 `confirmActionResult`（按钮文案「确认 / 取消」），区分取消 / 弹窗失联 / 提交失败，失败在面板内给出可见提示；实盘校验、幂等键、回执四数、列表余量回写语义不变。
- 判据：`frontend/bmini-app/tests/worker-stock-page.test.tsx`（面板 DOM 位置 / 确认框文案限长 / Promise reject 可见错误）、新增类级守卫 `frontend/bmini-app/tests/modal-label-limit-guard.test.ts`（所有 Taro showModal 按钮文案按 Taro H5 口径限长）。

### 库存明细列表一屏自适应（Batch 9）：流水/批次两视图 + 1440×900 至少 10 行（2026-12-20，issue #10254）

- 库存明细 `/stock-ledger` 接入整屏高度链：页头、视图切换、筛选固定在首屏；库存流水与批次余量两个表格数据区内部滚动并保持表头吸顶，分页与批次说明固定可见。
- 继续沿用 1440×900 至少 10 行的密度口径：两个视图 20 行 fixture 完整可见 ≥10 行，1920×1080 展示更多；1440×700 保持一屏框架与内部滚动。
- 既有商品搜索/候选点选、业务单据号/批次关键字查询、重置、分页、加载/失败/空态与批次剩余米数口径不变；不改接口、权限与全局字号 token。
- 判据：`tests/e2e/specs/quality/stock-ledger-onescreen.spec.ts`（UI-176）；现有单测 22 passed、既有批次几何 E2E 6 passed；生产发布由用户执行，本会话不触发 release。

### 列表行高收紧，订单/商品/客户/员工/工人 1440×900 至少可见 10 行（2026-12-20，issue #10248）

- 共享列表表格的行内边距收紧；订单表单独收紧行高，采购商品、采购明细、收货人信息改为单行展示（完整信息保留在标题/详情中），员工权限徽标不再换行。
- 1440×900 下订单、商品、客户、员工、工人档案列表完整可见行达到至少 10 行；1440×700 仍保持一屏框架与数据区内部滚动、表头吸顶。
- 既有订单行内动作、整行点击、商品名称/货号/加工费口径、员工/工人查询与分页语义不变；不改接口与全局字号 token。
- 判据：`tests/e2e/specs/quality/core-lists-onescreen.spec.ts`、`customers-employees-onescreen.spec.ts`（UI-175）；现有相关单测 181 passed / 1 skipped；生产发布由用户执行，本会话不触发 release。

### 工序单价的条件保存不再被旧「部位变体」校验误拦；工序列表直接显示适用条件（2026-12-20，issue #10251）

- 「工序单价」里给工序加适用条件（如 接高：加工项 = 接高 → 做）不再因为旧工序库只存了布帘变体（接高-布）而 422；写面与实例化侧改用兼容名解析：先取部位变体，缺失时回退到同一逻辑工序在库里的代表行（布帘优先）。
- 规则指向工序库里完全没有的工序仍 422；既有部位变体的解析结果不变。纱帘单命中「接高」这类条件时不再整单 fail-closed。
- 工序单价表新增「适用条件」列，逐行直接显示该工序条件的人话（与设置抽屉同一份 conditionText）；无附加条件显示「无附加条件」，读失败显示「适用条件读取失败」。
- 判据：PG-100（ProductionRoutingCommandServiceOptionCreateTest / ProductionOperationQueryServiceTest / ProcessingOrderServiceTest / ProductionRouteRuleWriteSurfaceMetaGuardTest）、UI-177（OperationPricePanel.test.tsx）。

### 工人档案筛选默认折叠，1440×700 列表可见行增加（2026-12-20，issue #10245）

- 员工管理「工人档案」页签的工号/姓名、状态筛选改用共享可折叠筛选区，默认收起；收起态摘要只显示已生效的筛选，展开后查询/重置语义不变。
- 1440×700 下工人列表完整可见行从 2 行增至 3 行，1920×1080 展示更多；表头吸顶、数据区内部滚动、分页、行内编辑/重置 PIN/启停与空态/失败态保持不变。
- 不改接口、权限与全局字号 token；生产发布由用户执行，本会话不触发 release。

### 出库单列表一屏自适应（Batch 8）：三个视图框架一屏 + 数据区内部滚动（2026-12-20，issue #10243）

- 出库单 `/outbound-orders` 接入 #10218 的整屏高度链：页头、视图切换固定在首屏；出库单、成品库存、仓位管理三个视图各自的数据区内部滚动并保持表头吸顶。
- 出库单/成品库存复用共享表格的填充 + 吸顶能力；仓位管理面板接入同一高度链（仓位清单数据区内部滚动），仓位 CRUD 与权限语义不变。
- 既有出库单关键词筛选保持常驻紧凑行；不改接口、权限、字段投影或全局字号 token。
- 判据：`tests/e2e/specs/quality/outbound-orders-onescreen.spec.ts`（UI-173），现有单测 33 passed；生产发布由用户执行，本会话不触发 release。

### 入库单列表一屏自适应（Batch 7）：原料/成品视图框架一屏 + 数据区内部滚动（2026-12-20，issue #10241）

- 入库单 `/inbound-orders` 接入 #10218 的整屏高度链：页头、原料/成品视图切换、筛选行固定在首屏，列表卡填满剩余高度，表格数据区内部滚动并保持表头吸顶。
- 原料仓与成品仓两个视图共用同一高度链；既有查询/重置/仓库筛选、详情、加载/失败/空态语义不变；筛选保持常驻紧凑行。
- 不改接口、权限与字段投影，不改全局字号 token。
- 判据：`tests/e2e/specs/quality/inbound-orders-onescreen.spec.ts`（UI-172），现有 inbound 单测 63 passed、既有 inbound table/button 几何 E2E 10 passed；生产发布由用户执行，本会话不触发 release。

### 采购单 / 盘点单列表一屏自适应（Batch 6）：框架一屏 + 盘点明细双卡同屏（2026-12-20，issue #10237）

- 采购单 `/purchase-orders` 与盘点单 `/stocktakes` 接入 #10218 的整屏高度链：页头、表头固定在首屏，采购/盘点列表在各自数据区内部滚动并支持表头吸顶。
- 盘点单选中「查看明细」后，列表卡与明细卡都留在 1440×700 视口内（列表 flex-1、明细 flex-[2]），两个数据区各自内部滚动；明细表头吸顶、「保存实盘量/完成盘点/作废」等操作保持可达。
- 不改采购建单/收货/关单或盘点出任务/录实盘/完成/作废语义，不改接口、权限或全局字号 token。
- 判据：`tests/e2e/specs/quality/purchase-stocktakes-onescreen.spec.ts`（UI-171），现有单测 23 passed；生产发布由用户执行，本会话不触发 release。

### 联合打印：开始后自动连续出完，整批统一用上一次默认打印机（2026-12-20，issue #10239）

- 联合打印点「开始联合打印」后，按顺序**自动把勾选的单据全部出完**，不再每张出纸后手点「下一张」；「下一张」按钮已下线，某张失败时仍停在当张的「打印这一张」可重试，「结束」可随时中断。
- 新增全局「上一次默认打印机」记忆（本机 localStorage）：选过一次打印机 / 打印成功后，联合打印整批（含没记过的单据）都直接用它，不再逐张弹系统对话框选打印机；没有全局记忆时依次回落该单据记忆 → 本机默认打印机 → 系统打印。单张打印仍优先按「单据 + 纸型」记忆。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`（自动连续出纸 + 整批同一台上一次默认打印机）、`frontend/admin-web/tests/unit/lib/print-destination.test.ts`、`tests/unit_ci_workflows/test_print_station_joint_batch.py`、e2e `tests/e2e/specs/orders/print-preview.spec.ts`。

### 质检记录 / 分类管理列表一屏自适应（Batch 5）：框架一屏 + 短屏收纳质检详情（2026-12-20，issue #10235）

- 质检记录 `/quality-inspections` 与分类管理 `/categories` 接入 #10218 的整屏高度链：页头、指标面板、表头、分页固定在首屏，流水/分类行在各自数据区内部滚动；质检流水表头吸顶。
- 质检指标面板的次要详情（首检合格率趋势 / 分组 Top-5）在短屏（本机 700 高）默认收纳，可点击「展开趋势/分组」查看；1080 高长屏自动展示。指标核心（首检合格率/当前合格率/返工率/报废率/已检/待检积压）短屏仍可见。
- 分类列表区内部滚动，上移/下移/编辑/删除等行操作保持可达；分页默认每页 10 条不变。不改接口、权限、质检统计口径或分类操作语义，不改全局字号 token。
- 判据：`tests/e2e/specs/quality/quality-categories-onescreen.spec.ts`（UI-170），现有单测 51 passed；生产发布由用户执行，本会话不触发 release。

### 审批中心 / 返工单列表一屏自适应（Batch 4）：框架一屏 + 数据区内部滚动（2026-12-20，issue #10233）

- 审批中心 `/approvals` 与返工单 `/rework-orders` 接入 #10218 的整屏高度链：页头、计数/筛选、表头固定在首屏，数据行在各自数据区内部滚动；1440×700 下改前返工单整页高 1563px，超过视口。
- 审批/返工的表格改为数据区内部滚动 + 表头吸顶；既有的「操作」列右缘冻结继续生效，操作按钮不被表内横向裁切。
- 页内紧凑筛选（审批类型/状态、返工状态）与计数保持常驻且可达；不改接口、权限、状态筛选或裁决/开工/完工/取消语义，不改全局字号 token。
- 判据：`tests/e2e/specs/quality/approvals-rework-onescreen.spec.ts`（UI-169），现有 `approvals.test.tsx` / `rework-orders.test.tsx` 27 passed；生产发布由用户执行，本会话不触发 release。

### 员工列表操作列在 1440×700 保持可见（2026-12-20，issue #10231）

- 员工管理列表的「操作」列（编辑 / 重置密码 / 删除）改为右缘冻结（复用 `Table` 的 `stickyRight`）：表内横向空间不足时操作列固定在可视右缘，不再出现「重置密码」被截断、删除在屏外的情况；表头同时保持吸顶。
- 回归判据：`tests/e2e/specs/quality/customers-employees-onescreen.spec.ts` 的长姓名 / 长登录账号员工夹具验证操作列完全落在数据区可视范围内（改前 action.right 1327.78 > scroller.right 1314，判红）；`frontend/admin-web/tests/unit/pages/employees.test.tsx` 40 passed。

### 作业单 / 发货单列表一屏自适应（Batch 3）：框架一屏 + 筛选默认收起，数据区内部滚动（2026-12-20，issue #10229）

- 作业单 `/production` 与发货单 `/shipments` 接入 #10218 的整屏高度链：页头、筛选入口、表头、分页固定在首屏，数据行在列表区内部滚动；1440×700 下作业单页改前 `html` 高 1676px，超过视口。
- 两页的自定义筛选改接 `SearchPanel` 的 `collapsible`（默认收起；作业单关键词/状态/只看外发，摘要只读已提交 `search`；发货单关键词摘要读当前已生效的 `keyword`）；查询/重置/刷新/错误重试/分页语义不变，发货单保持无分页。
- 既有自定义表改为数据区滚动 + 吸顶表头；作业单右缘冻结操作列保持；字体 token（14px / 12px）未改。
- 判据：`tests/e2e/specs/quality/production-shipments-onescreen.spec.ts`（UI-167），`frontend/admin-web/tests/unit/pages/production-board.test.tsx` / `shipments.test.tsx`；既有作业单 E2E 已适配折叠筛选。父单 #10218 继续推进其余列表；生产发布仍暂停，待全部列表验收后再发。

### 客户管理 / 员工管理列表一屏自适应（Batch 2）：框架一屏 + 筛选默认收起，工人档案 Tab 不被裁切（2026-12-20，issue #10227）

- 客户管理 / 员工管理（员工 Tab 与工人档案 Tab）接入 #10218 的整屏高度链：页头、员工/工人档案 Tab、筛选入口、表头、分页固定在首屏，数据行在各自列表区内部滚动；1440×700 下客户页改前 `html` 高 1980px、员工页 1230px，均超过视口。
- 客户 / 员工的 `SearchPanel` 复用 `collapsible`（默认收起；摘要只读已提交的筛选条件，不读输入草稿）；员工页工人档案面板的列表也按同一原则处理，不被外层 `overflow-hidden` 裁掉。
- 数据区滚动时表头吸顶；客户/POM 的搜索按钮与重置按钮定位同步到「查询 + 筛选区重置」，避免与行内「重置密码」冲突；字体 token（14px / 12px）未改。
- 判据：`tests/e2e/specs/quality/customers-employees-onescreen.spec.ts`（UI-166），`frontend/admin-web/tests/unit/pages/customers.test.tsx`、`employees.test.tsx`、`components/WorkerProfilesPanel.test.tsx`；客户列表既有 E2E 全绿，员工列表仅剩 1 条与本批无关的历史断言失配。父单 #10218 继续推进其余列表；生产发布仍暂停，待全部列表验收后再发。

### 销售订单 / 商品管理列表一屏自适应（首批）：框架一屏 + 筛选默认收起，大屏展示更多（2026-12-20，issue #10225）

- 销售订单 / 商品管理列表接入 #10218 的整屏高度链：页头 / 状态 Tab（订单）/ 筛选入口 / 表头 / 分页固定在首屏，数据行在列表区内部滚动；20 条夹具下订单页改前 `html` 高 2222px，超过 1440×700 视口。
- 商品管理筛选区复用 `SearchPanel` 的 `collapsible`（默认收起，摘要只读已提交的 URL 条件，不读输入草稿）；销售订单筛选保持收起并补同口径摘要；筛选字段与查询按钮不展开不进 DOM。
- 数据区滚动时表头吸顶；商品表格的浮动全选复选框层级保持在吸顶表头之上；1920×1080 同一份数据下数据区自动变高、可见行更多；字体 token（14px / 12px）未改。
- 判据：`tests/e2e/specs/quality/core-lists-onescreen.spec.ts`（UI-165，1440×700 / 1920×1080 几何、折叠、内部滚动与表头吸顶），`frontend/admin-web/tests/unit/pages/orders.test.tsx`、`products.test.tsx`，`components/Table.test.tsx` / `OrderTable.test.tsx` / `ProductTable.test.tsx`；商品列表既有 E2E 34 passed。这是父单 #10218 的第二批，其余列表继续按总账推进；生产发布仍暂停，待全部列表验收后再发。

### 裁剪批次确认区块上移到报工页规格之前（2026-12-20，issue #10223）

- 裁剪（`batch_required`）报工时，分配批次 / 实际裁剪批次 / 候选批次确认区块从「本部位生产信息」之后上移到之前，紧跟在工序与应做数量后；Taro 报工页与终端 H5 `/b/report/` 同步调整，避免 720px 手持机首屏看不到批次确认。
- 交互不变：仍需工人核对/修改实际批次后手点【报工】确认（#10219），不自动报工。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx`（批次块在规格块前）、`report-h5/tests/worker-h5-scan-complete.test.mjs`（`#wh5-batch` 在「本部位生产信息」前），用例 BM-085。

### 裁剪工序报工必须确认实际裁剪批次：禁止自动报工，候选批次可选（2026-12-20，issue #10219）

- 裁剪（`batch_required=true`）工序扫码后不再自动报工；即使派工已预填分配批次，也先在屏上展示分配批次 / 实际裁剪批次（默认带出分配批次，可改），工人核对后点【报工】确认，避免跳过 #10137 要求的实际批次确认。
- Taro 报工页补齐服务端 `batch_candidates` 候选批次（显示余量 / 余量不足，点选填入实际批次）；终端 H5 既有候选批次与确认 UI 保留。与分配批次不一致时继续显示审计提示并提交实际批次。
- 非裁剪/无需批次的绑定工序的扫码自动报工行为不变（#10198）。
- 判据：`frontend/bmini-app/tests/report-state.test.ts`、`worker-report-page.test.tsx`、`report-h5/tests/worker-h5-scan-complete.test.mjs`，用例 BM-084。

### 售后列表一屏自适应（首版）：1440×700 框架一屏、筛选默认收起，大屏展示更多行（2026-12-20，issue #10220）

- 售后管理列表页改为整屏高度链：页头 / 状态 Tab / 筛选入口 / 表头 / 分页固定在首屏，数据行在列表区内部滚动，不再把窗口撑高（20 条夹具下改前 `html` 高 1758px，1440×700 不再出现整页滚动）。
- 筛选区复用 `SearchPanel` 的 `collapsible`（#7388）：默认收起为一行「筛选」入口，展开后页面框架仍一屏；收起摘要只读已提交筛选，不读输入草稿；`?overdue=1` 下钻保持常开，保留 #5792 的可见超时指示与一键清除。
- 1920×1080 同一份数据下数据区自动变高、完整可见行数更多；工单号 / 订单号 / 行操作不折行，单元格与 Tab 的 padding 收紧，字体 token（14px / 12px）未改。
- 判据：`tests/e2e/specs/after-sales/after-sales-viewport-fit.spec.ts`（UI-164，1440×700 / 1920×1080 几何与折叠）、`frontend/admin-web/tests/unit/pages/after-sales.test.tsx`。这是父单 #10218 的首个页面，其它页面继续按总账推进。

### 小程序报工自动成功后保留「本部位生产信息」（2026-12-20，issue #10216）

- Taro 报工页的 `currentSpecRows` 不再以 `state.view.operation` 为门禁：自动/手动报工成功后 `operation` 变为 null，仍按当前部位存在规格行渲染「本部位生产信息」，与终端 H5 `/b/report/` 同单行为一致。
- 缺 position / set_overview 时仍不渲染空规格块；报工数量、身份与计件口径未改。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx`（自动报工成功 `operation=null` 仍显示 `worker-report-current-spec`），用例 BM-083。

### 报工页移除「正常 / 返工 / 报废」三态按钮（Taro + 终端 H5，2026-12-20，issue #10213）

- 按用户裁定，小程序 Taro 报工页与终端 H5 `/b/report/` 都不再出现「正常 / 返工 / 报废」三态选择器；报工一律按正常提交，不再由工人选择报工类型；默认请求体与改前 normal 路径逐字节一致（只带 token 及既有必要字段）。
- 后端 `work_type` 契约、质检区块、返工记录与返工单入口均保留；本次只移除两端的工人报工三态 UI。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx`（`worker-report-worktype` 不再渲染、提交无 `work_type` / `qualified_qty`）、`frontend/bmini-app/report-h5/tests/worker-h5-report-work-type.test.mjs`（H5 反向守卫：无 `#wh5-work-type` / `data-work-type`，点【报工】仍只发 token）、`frontend/bmini-app/report-h5/tests/worker-h5-quality.test.mjs`。

### 小程序报工回执按终端 H5 对齐：自动报工无下一道显示「已经做完」，不再自造下一道提示（2026-12-20，issue #10203）

- 小程序 Taro 报工页的报工回执对齐终端 H5 `afterComplete`：报完绑定工序且服务端没有下一道时，将 `worker_operation_state` 记为 `done`，屏上显示「你的工序是…：本件的这道已经做完，不用报工。」，不再误说成「本件没有可报的这道工序」；同时保留终端 H5 的 `order_completed` / `next_batch_*` 回执状态，成功后报工类型复位为「正常」。
- 去掉 Taro 成功卡自造的「下一道：…」一行；回执行沿用终端 H5 的「本单工序都报完了 / 本套工序都报完了 / 待报工序」口径，仅在服务端确实给出时显示（#9851 后不按顺序推断下一道）。
- 判据：`frontend/bmini-app/tests/report-state.test.ts`、`worker-report-page.test.tsx`、`worker-report-auto-parity.test.ts`（与 H5 `afterComplete` 的绑定工序状态同源）。
### 工序单价改用「工序定义」真值源：删除工序不再留下残留单价行（2026-12-19，issue #10181）

- 「工序单价」页改为一道逻辑工序一行、一口价（读 V249 工序定义表），不再从旧部位价目矩阵折叠取行；删除 / 停用工序会同时让对应单价行消失，原先「工序已删除」的残留行不再由新读面产出。
- 旧 `production_operations` 仍保留为工人端快照名 / 数量引擎变体名的执行兼容镜像（新增 / 修改 / 删除时同步），历史加工单 / 工序实例 / 报工 / 计件快照不变；页面交互与响应字段保持兼容。
- 单价仍区分「未定价（null）」与「定价 0 元」；改价只影响之后新生成的加工单，既有实例价不变。
- 判据：`ProductionOperationDefinitionServiceTest`、`ProductionRoutingReadServiceDefinitionTest`、`tests/unit_ci_workflows/test_operation_definition_price_source_guard.py`、`SecurityConfigTest`（全上下文装配）。

### 报工详情页恢复「本部位生产信息」：工艺规格与加工费组合（2026-12-20，issue #10194）

- 工人扫码报工详情页（bmini/Taro，`pages/worker/report`）恢复旧 H5 报工屏的 **「本部位生产信息」** 块：商品名称 / 货号 / 颜色 / 门幅 / 宽高 / **加工费组合（加工项）** / 安装工艺 / 加工类型 / 开数 / 是否定型 / 款式 / 特殊选项 / 面料米数 / 加工费米数 / 算料公式 / 批号 / 指派米数 / 组件等；缺值行不渲染，单位与数值格式沿用旧 H5。
- 当前部位显示在报工卡内；「本套工序」每个部位下也显示各自规格；同一部位在主卡已显示时不在本套工序重复；帘种由主卡单独的「帘种」行承担，不在规格块重复。
- 旧 `/b/report/` H5 报工屏的同一块保持不变；Taro 报工页与 H5 的标签表由 `PositionDetailFieldsTest` 的键集守卫一起钉住。
- 判据：`frontend/bmini-app/tests/worker-position-spec.test.ts`、`worker-report-page.test.tsx`、`report-overview.test.ts`、`backend/admin-api/src/test/java/com/migao/admin/service/PositionDetailFieldsTest.java`。
### 小程序扫码报工页恢复「扫码即自动报工」，与终端页对齐批次确认（2026-12-20，issue #10197）

- 小程序报工页（`pages/worker/report/index`）恢复终端 H5 `/b/report/` 的扫码即自动报工（#7845）：工人档案绑定工序唯一确定、非已完成、非质检、批次已可用时，扫码解析成功即自动提交一次，不再停在「正常 / 返工 / 报废 + 报工」按钮；未满足条件（未绑定 / 批次未填等）仍停在屏上由工人手点【报工】。
- 自动报工的回执与成功卡写明「已自动报工」；不再把「自动记得账」显示成需要再点一次的手动报工。
- 裁剪批次的 `batch_no` 随 `scan/complete` 真正提交（此前封装层丢弃 payload 里的 `batch_no`），并补上「要批次却未填 ⇒ 按钮禁用、不自动报工」门禁；派工预填批次也随请求发送。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx`（自动提交恰好一次 / 未绑定零自动写 / 批次缺失门禁 / 预填批次提交）、`tests/report-state.test.ts`、`tests/production-report-idempotency.test.ts`、`tests/worker-report-auto-parity.test.ts`（小程序页 × 终端 H5 的 autoReportable 同源守卫）。

### 新增订单：订单级备注沉到最下面（加急 / 到货日之后）（2026-12-19，issue #10192）

- 订单级「备注」从收货信息卡移到主区最后一张「备注」卡（加急 / 到货日之后、吸底汇总条之前）；收货信息卡不再放备注（高度 238→177px），识别徽标、placeholder、行数、提交字段不变。
- 1440×700 首屏仍完整展示收货信息 + 商品信息（商品信息底 576 / 吸底条顶 646）；整页高 971px，加急 / 到货日与备注需向下滚动；1920×1080 下四块与吸底条全部在视口内。
- 判据：`tests/e2e/specs/orders/orders-new-responsive.spec.ts`（四卡顺序 / 备注沉底 / 首屏两模块）、`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx` 判据 32（备注字段在最后一张卡、收货信息不再留备注）、快照重生成；用例 UI-162 / UI-163、OR-052。

### 新增订单：收货信息置顶、主区改上下区块，工艺规格 / 加工项不再被两栏压挤（2026-12-19，issue #10189）

- 新增订单主区取消左右两栏，改为上下区块：收货信息 → 商品信息 → 加急 / 到货日（订单级备注后按 #10192 沉到最下面，成为第四块），同宽铺满；1440×700 首屏完整展示收货信息 + 商品信息（用户确认只要这两个模块一屏即可；加急 / 到货日需纵向滚动到下方）。
- 收货信息在宽屏横向铺开：姓名 / 手机 / 地址 / 安装小区同排，常用物流在卡内铺开（原与备注并排，备注按 #10192 沉底）；展开「工艺规格」时 5 个下拉不再被左栏压窄，「加工项」列表保持全宽（1440×700 实测工艺下拉 184px、加工项列表约 968px）。
- 判据：`tests/e2e/specs/orders/orders-new-responsive.spec.ts`（上下区块 / 首屏两模块 / 工艺下拉 ≥160px / 加工项列表 ≥900px）、`frontend/admin-web/tests/unit/pages/orders-new-slice-characterization.test.tsx`（快照重生成）；用例 UI-161 / UI-162、OR-052（备注置底见 #10192 条目）。

### 三份打印单据补齐水洗唛全部信息：加工方式 / 特殊选项 / 行级备注 / 布料批次 / 套序 / 加工单号（2026-12-19，issue #10183）

- 销售单：新增全宽补充子行「第N套/共M套 · 加工方式 · 备注（行级） · 布料批次（`—` 占位）」；抬头在单号后补「加工单号」（有加工单时）。
- 报价单：每套新增「加工方式 / 行级备注 / 布料批次」补充子行（缺值不印、全空不出行）；抬头补「加工单号」。
- 加工单 / 面料单：每套新增「加工方式 / 特殊选项」补充子行（与水洗唛同读加工单快照，快照缺则不印）。
- 全部复用 `lib/wash-label-content.ts` 的 `washLabelCraftMode` / `washLabelSpecialOptions` / `washLabelRemark` / 新增 `washLabelBatchNo` / `washLabelSnapshotIndex`；销售单、报价单新增可选 `processingOrder` prop（订单详情与打印页已传入），用于加工单号与快照 `batchNo`。
- 判据：`frontend/admin-web/tests/unit/components/{SalesDoc,ProcessingDoc,QuotationDoc}.test.tsx` 的「水洗唛信息上单据（issue #10183）」组、`doc-table-integrity-guard.test.tsx`。

### 管理员订单作废（2026-12-19，issue #10182）

- 销售订单详情 / 列表新增「作废订单」（仅企业管理员可见，服务端同样强制校验管理员）：填写原因后取消订单，并把关联的加工单、套、工序实例、报工记录（计件工资凭证）、质检记录、返工单和受影响的计件结算单一并打上作废标记（`voided_at` / `voided_by` / `void_reason`），**只标记不删除**。
- 作废数据只展示、不参与任何真实业务计算 / 衍生 / 操作：计件报表、工人计件、返工 / 质量成本、打包授权、待办 / 卡点、统计与报表等读面均排除作废数据；已作废订单的写操作一律拒绝（仅供查看）。
- 作废时按既有取消口径回补库存 / 销量、记录退款流水并对称回补批次库存；受影响的「期间 × 工人」计件结算单同步作废（重算前须作废重开的既有口径不变）。
- 判据：`OrderVoidServiceTest`、`ProductionPieceworkSummaryTest`（作废报工不参与计件）、`VoidOrderModal.test.tsx`、`order-detail.test.tsx`（管理员入口 / 非管理员看不到）。

### 目录外工序按自己的库内单位计件（2026-12-19，issue #10175）

- 「工序单价」里商家自建工序（如下料、外帘配料；名字不在算料目录）带库内单位 米/折/幅/孔/套/卷 时，派工应做数量按该单位取算料键（米→用料米数、折→褶数…），不再一律按 1 计；「数量按 1 计」告警也不再误报（下料就是下料，不改名、不做别名映射）。
- 无单位 / 个 / 件 / 未知单位仍按 1 计并保留告警；目录内工序与逻辑名工序的既有口径不变。
- 判据：`backend/ai-agent-service/tests/test_production/test_operation_qty.py`、`ProductionOperationQueryServiceTest`、`ProductionOperationCommandServiceTest`、`tests/unit_ci_workflows/test_production_catalog_seed.py`（跨端单位清单同源）。

### 后台页面按 1440×700 可视区响应式适配：宽屏铺满、入库单默认态一屏（新增订单版式见 issue #10189）（2026-12-19，issue #10170）

- 后台页面根容器去掉「固定最大宽度 + 居中」窄栏：新增订单 / 新增入库单不再锁在 1280px、商品新增/编辑表单不再锁在 1152px；页面宽度随窗口铺满，超宽屏两侧不再大片留白。
- 新增订单 / 新增入库单去掉固定 1280px 居中窄栏，卡片内边距与间距收紧；新增入库单在 1440×700 也一屏展示（≥1400px 时单据信息 3 列字段），宽屏两栏。新增订单此版的两栏 / 一屏形态随后按 issue #10189 改为「收货信息置顶 + 上下区块」，见上方条目。
- 后台共享外壳主区内边距收紧（垂直 24→12、左 24→16）；商品新增/编辑表单底部操作条由固定全屏条改为页内吸底条。
- 判据：`tests/e2e/specs/orders/orders-new-responsive.spec.ts`（新增订单版式已随 issue #10189 更新）、`tests/e2e/specs/warehouse/inbound-new-responsive.spec.ts`（几何：整页不滚动 / 两栏 / 铺满宽度 / 吸底条不盖内容）、`frontend/admin-web/tests/unit/pages/page-root-fluid-guard.test.ts`（类级守卫：固定宽度居中的页面根回流即红）。

### 打印页复制截图去掉底部留白、收款码完整显示、上传收款码只裁二维码本体（2026-12-19，issue #10169）

- 用户 2026-12-19 截图报障三处：报价单「复制截图」底部留白太多、右上角微信收款码在截图里不显示（只显示 alt 文字）、上传微信收款海报时只裁了白边没有裁掉周边银行 logo / 文字 / 支付图标。
- **复制截图按正文高度**：预览纸框的 `minHeight`（A4 297mm）不再被整张截进去，按「正文实际高度 + 上下页边距」截取；保留正常页边距，底部不再是大片空白。销售单 PDF 通道与正常打印版面不变。
- **截图里的收款码不再依赖 OSS CORS**：报价单取码接口（`GET /api/admin/settings/payment-qrcodes?inlineImages=true`）由 admin-api 从 OSS 取图并内联为 `imageDataUrl`（只允许本仓 OSS / CDN 域，失败保留原 URL），纸面优先用内联图，SVG `foreignObject` 截图可正常渲染。
- **上传收款码只保留二维码本体**：`trimWhiteMarginFile` 先用 jsQR 识别二维码定位角，裁到二维码 + 10% 白色静区；识别不到二维码时退回原「裁白边」口径，上传不因裁图失败而失败。历史已上传的整张海报需重新上传一次。
- 判据：`frontend/admin-web/tests/unit/lib/qr-image.test.ts`（真二维码海报识别/裁切）、`frontend/admin-web/tests/unit/lib/print-capture.test.ts`（截取高度）、`frontend/admin-web/tests/unit/components/PrintDocPreview.test.tsx`、`QuotationDoc.test.tsx`、`backend/admin-api/src/test/java/com/migao/admin/service/PaymentQrcodeImageServiceTest.java`、`SettingsControllerTest`、`tests/e2e/specs/orders/print-preview.spec.ts`（④b/④c）。

### 残留单价行清理一次清干净（2026-12-19，issue #10160）

- 「工序单价」里「工序已删除」的残留行，点一次「清理这道工序的残留单价行」即把同一逻辑工序的全部同名残留单价行一起软删；此前只删收敛后的代表行，刷新后下一条同名行又顶上来，看起来永远删不干净。
- 仍在工序库（含已停用）能解析到的同名行一律保留（不误删活配置）；界面入口由 #10161 收口。

### 「工序已删除」的残留单价行：底部「删除」按钮直接执行清理（2026-12-19，issue #10161）

- 「工序单价」抽屉里，当这道工序已不在工序库、只剩残留单价行时，底部「删除」不再置灰：点它直接走与「清理这条单价行」同一个残留清理入口（清理范围见 #10160）；不打开「删除工序」确认弹窗（没有工序可删）。「停用」仍不可用。
- 判据：`frontend/admin-web/tests/unit/components/OperationPricePanel.test.tsx` 的「⑨-2 …（issue #10161）」。

### 三份打印单据补齐水洗唛信息：尺寸列与褶法（折数）列（2026-12-19，issue #10166）

- 销售单 / 加工单（含面料单）/ 报价单的明细表新增「尺寸」与「褶法」列：尺寸取值同水洗唛（`3.2×2.6米`，宽高任一缺值按各单据缺值口径处理）；褶法取值同水洗唛（`韩褶公式 52折` / `倍数法`，即折数所在字段），加工单优先取快照、缺快照回落订单行 `processingInfo`。
- 「尺寸」单元格禁止换行（`whitespace-nowrap`），列宽按 11pt 下 `3.2×2.6米` 的宽度给足（销售单 11%、加工单 12%、报价单 12%）；报价单尺寸值与水洗唛一致补上「米」。
- 取值统一复用 `lib/wash-label-content.ts` 的 `washLabelSize` / `washLabelPleats`；`washLabelPleats` 兼容订单侧 `formulaText` 键名。
- 判据：`frontend/admin-web/tests/unit/components/{SalesDoc,ProcessingDoc,QuotationDoc}.test.tsx`、`tests/unit/lib/wash-label-content.test.ts`、`tests/unit_ci_workflows/test_print_media_matrix_guard.py`（C5 列清单元组）。

### 工人端计件明细（今天 / 本月 / 上月）并可进报工详情；报工详情补回订单信息（2026-12-19，issue #10162）

- 工人端「我的计件」升级为**计件明细**：顶部可切 **今天 / 本月 / 上月**（日期边界由服务端按业务时区 Asia/Shanghai 计算）；明细按天分组，每笔显示订单号、客户、加工单号、工序（逻辑名 · 部位）、数量 + 单位（米 / 套 / …）与计件工资；合计金额与按单位分组的数量只取服务端读数（`amount_total` / `qty_by_unit`），端侧不求和；未定价仍显式列出且不计入合计。
- 每条明细可点「查看报工详情」，跳到该订单的报工详情页；报工详情页（bmini 小程序 + H5 静态页）补回**订单号 / 客户 / 加工单号**，本套工序列表保留。
- `GET /api/worker/piecework` 新增 `range=today|this_month|last_month`，响应新增 `range` / `start_date` / `end_date` / `records[]` / `qty_by_unit[]`；既有 `month=YYYY-MM` 与 `amount_total` / `qty_total` / `lines` / `unpriced` / 期间切换字段保持兼容；作用域仍只认工人会话、路径保持只读 GET。
- 判据：`ProductionServiceTest`（range 日期边界 / 明细字段与合计同源）、`WorkerPieceworkControllerTest`（range 透传 / 作用域 / 只读）、`ProductionScanServiceTest`（订单信息与软删守卫）、`worker-piecework-page.test.tsx`、`worker-report-page.test.tsx`、`worker-h5-piecework.test.mjs`、`worker-h5-page.test.mjs`。

### 终端工人报工页补齐分配批次与实际裁剪批次确认（2026-12-19，issue #10155）

- `/b/report/`（report-h5，手持标签机 / 一体机加载的报工页）裁剪屏新增只读「分配批次：…」行（无派工批次时显示「未分配（请照卷上批次填写）」）；输入框标签改为「实际裁剪批次（默认按分配批次；实际用另一卷时改成实际批次再确认报工）」，默认仍预填分配批次、可改。
- 工人改成与分配批次不同的批次时，屏上就地出现「与分配批次不一致：将按实际裁剪批次 X 记账并记录审计」（不整页重绘）；改回分配批次提示消失；没有分配批次时不出现该提示。与 Taro 小程序报工页同口径。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-cutting-batch.test.mjs` ①b / ①c（`# case_ids: UI-137`）。

### 裁高计算页报工后按钮文案不再折行（2026-12-19，issue #10153）

- 机台页动作行（已报工 / 报返工 / 取消）在 360 CSS px 窄屏下单行显示，不再出现「已报 / 工」竖排；触屏高度不变。
- 判据：`frontend/bmini-app/tests/worker-ui-audit-guard.test.ts` ⑤。

### 用料缺口视图 500 修复（2026-12-19，issue #10151）

- `GET /api/admin/materials/shortage` 在 PostgreSQL 下把 `COUNT(*)` / `COUNT(DISTINCT …)` 返回的 bigint（`Long`）强转 `Integer` 抛 `ClassCastException` ⇒ 恒 500；RowMapper 改走 `rs.getInt(...)` 读整型计数（#10134 的 statuses 实参展开是同链路的先前修复）。
- 判据：`MaterialShortageServiceTest`（RowMapper 的 Long 形态）、`MaterialShortageServiceRealDbTest`（PgCluster 真库有数据行）、`ResultSetNumericCastGuardTest`（类级守卫：admin-api 主代码不得 `(Integer|Long|Short|Byte) x.getObject(...)`）。

### 裁高计算页扫码后自动报工（2026-12-19，issue #10149）

- 裁高计算页（一体机 / 手持标签机共用）在工人档案绑定工序唯一确定时，扫码解析成功即自动提交一次报工，不再停在需要手点【完成】；未绑定 / 工序不确定 / 裁剪批次未填 / 已完成 / 质检工序仍保留【完成】按钮与原有失败提示（与报工页 #7845 同一套 autoReportable 判据）。
- 裁高读面随工人绑定工序透传 `operation` / `completed` / `needs_selection`；自动报工请求仍只发 token（数量 / 工序 / 身份 / 幂等键全部沿用既有口径）。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-machine.test.mjs`（自动报工 / 不确定不自动 / 批次门禁）、`WorkerCuttingHeightServiceTest`、`WorkerProductionCuttingHeightTest`。

### 联合打印「开始联合打印 / 下一张」即自动开印（2026-12-19，issue #10147）

- 修复联合打印点「开始联合打印」只停在「待出纸」、需再点一次「打印这一张」才开印的问题：进入任一张（开始 / 下一张）即开印（与 issue #7902 口径「第 i/N 张 → 直接出纸」一致），出纸后主按钮变「下一张」。
- 打印站通道仍走「打印站打印 → 选机 → 发送」（issue #9971）；单张打印行为不变。
- 判据：`order-detail.test.tsx` 联合打印用例、e2e `print-preview.spec.ts`（联合打印自动开印）。

### 工人报工/质检页 UI 审查收口：返工表单按钮横排（2026-12-19，issue #10139）

- 返工表单「提交返工 / 取消」改为与手持 H5 `.wh5-q-actions` 同形：主按钮吃剩余宽度、取消按内容宽度、两个按钮同高；修复 Taro Button 默认块级 + 居中 margin 导致两个按钮竖排堆叠的明显样式错乱。
- 同批复查本次新增的返工入口/记录/空态、质检状态徽标/记录卡片/空态与全宽动作区：除返工表单操作区外未发现其它同类按钮排版错乱；新增类级守卫锁住「小程序 ↔ 手持 H5」按钮行横排形态（`worker-ui-audit-guard.test.ts`）。

### 裁剪报工确认实际裁剪批次并记录分配/实际批次审计（2026-12-19，issue #10137）

- 裁剪工序扫码报工：页面只读显示「分配批次」，实际裁剪批次默认带出分配批次（工人不改输入框也随提交发送）；工人按实际用卷修改后确认报工，不一致时页面显式提示。
- 系统在报工行记录 `assigned_batch_no`（分配批次）与 `actual_batch_no`（实际裁剪批次），报工回执返回两者，管理端报工明细可查；批次台账沿用 #7647 的纠偏（回补分配批次、扣实际批次）。
- 判据：`ProductionScanCompleteServiceTest`、`worker-report-page.test.tsx`。
### 成品出库单预览新增「出库完成」：整单出库并同步加工单/订单状态（2026-12-19，issue #10135）

- 工人端待出库单的成品出库单预览（bmini 手持终端页 + H5 `/w/` 同面）新增「出库完成」按钮：点击后同一事务完成成品在库行出库（生成成品出库单）→ 订单 `shipped`（已发货，写 `shipped_at`）→ 本单未取消加工单收口到新终态 `outbound_completed`（出库完成），并从待出库单列表消失。
- 加工单状态机新增 `outbound_completed`（出库完成）终态：`generated/issued/in_processing/completed → outbound_completed`，与 `completed`（加工完成 = 全部工序报满）区分（成品帘可按「全部成品入库」先出库，issue #10071）；订单状态机主链 `pending → confirmed → producing → packed → shipped → completed` 保持不变，订单 `shipped → completed` 仍按确认收货 / 发货后 N 天自动完成。
- 出库完成同样走既有守卫（可发货状态 + 成品帘全部成品件在库）并带幂等键；未登录工人、非可发货状态、成品未全部在库均拒绝且零写入。
- 判据：`OrderShipmentServiceTest`、`WorkerShipmentControllerTest`、`ProcessingOrderMapperTest`、`ProcessingOrderServiceTest#outboundCompletedIsTerminalAndReachableFromActiveStates`、`worker-shipment-orders-page.test.tsx`、`worker-h5-shipment-ready.test.mjs`、`processing-order.test.ts`。

### 工人报工页权限收口 + 小程序补齐返工记录/报返工 + 质检页重做（2026-12-19，issue #10139）

- **成品入库卡 / 打印入库标签只给打包工序工人**：服务端扫码视图仅在工人绑定工序含打包或本加工单做过打包报工时下发 `finished_inbound`；下料等其它工人扫到已入库件不再看到成品入库卡与打印按钮。「本套工序 · 共 N 道」保持全员全量可见（不做权限管控）。
- **小程序报工页补齐手持标签机已有能力**：顶部增加「返工记录」入口（按工人档案 `rework` 页面键显隐）与「报返工」动作（任一工序工人、已定位到件即可报；本件有未完结返工单时显示「返工处理中」）；新增本件返工记录区块与提交表单，写端点复用既有 `POST /api/worker/production/rework`。
- **质检模块权限收口**：`inspect`（质检）是逐人授予的能力页，小程序菜单在页面集为空 / 读不到时不再 fail-open 放出「质检记录」入口；只有档案显式勾选质检的工人才看得到。
- **质检页视觉重做**：状态徽标按正常 / 待复检 / 已判报废 / 未读到分色，记录改为独立卡片列表，动作区与空态重排。
- 判据：`ProductionScanServiceTest`（非打包工人 `finished_inbound` 为 null、本套工序仍可见）、`FinishedWashLabelTest::isPackWorkerByBindingOrPackLog`、`worker-report-page.test.tsx`（返工入口/记录/提交）、`report-state.test.ts`（件级返工判据）、`worker-home-menu.test.tsx`（质检不 fail-open）、`worker-quality-page.test.tsx`。

### 直接开单（批量派单关闭）自动分配批次号（2026-12-19，issue #10136）

- 批量派单关闭时，订单创建后直派生成的加工单不再出现「批号 — / 水洗唛布料批次 —」：直派腿按自动批次规则（默认 fifo / best_fit）把系统建议批次写入快照并扣批次账；无可用批次时沿用既有三级降级（逐单带规则 → 逐单不带规则），仍能正常派单。
- 批量派单开启的成批路径不变。
- 判据：`AutoBatchDispatchTest#tenantSwitchDefaultOffDispatchesDirectlyOnOrderCreated`、`#directDispatchFallsBackWithoutRuleWhenBatchAssignmentFails`、`#allAutoDispatchLegsPassPolicyRule`。

### 用料缺口视图恢复可用（2026-12-19，issue #10127）

- 生产 `GET /api/admin/materials/shortage` 恒 500（把 `statuses.toArray()` 当 varargs 的单个实参 ⇒ PostgreSQL `Cannot cast an instance of [Ljava.lang.Object; to type Types.ARRAY`），管理端「缺料风险」页整页显示「加载失败：服务器内部错误」。
- 需求 / 交期 / 不可比计数三处取数改为把订单状态逐个展开为占位符实参；视图口径、字段、排序与权限不变。
- 判据：`MaterialShortageServiceTest`、`JdbcTemplateVarargsGuardTest`。

### 问黄金策回复中的订单卡片不再重复（2026-12-18，issue #10117）

- 用户 2026-12-18 截图：AI 回复同一批 2 个订单卡片被渲染了两遍（共 4 张）。
- 出站发卡（`app/api/chat.py`）改为每轮按「卡型 + 规范化载荷」去重，同轮重复的 tool_result 只下发一张同内容卡；`_normalize_order_card_data` 同时按订单 id / 订单号折叠订单列表内的重复项（保序，无身份字段的记录不误删）。
- 不同载荷的卡片照常下发；bmini-app 与 admin-web 共用同一后端出站，两端同步生效。
- 判据：`backend/ai-agent-service/tests/test_card_type_persist.py`、`test_api_chat_outbound.py`。

### 成品帘待出库单预览展示全部成品帘的入库标签号与仓位号（2026-12-18，issue #10122）

- 用户 2026-12-18 逐字：「出库订单对应的成品帘详情需要展示，要知道订单内所有成品帘的入库标签号，以及仓位号」。
- 工人待出库单列表仍按订单粒度一行；点「出库单」后的预览新增「成品帘详情」，逐件列出本单全部成品帘（套号 + 品名），并显示每件的入库标签号（`inbound_no`）与仓位号（`bin_code`）；缺失值印 `—`。
- 服务端 `GET /api/worker/shipment/orders` 行内新增 `finished_curtains` 明细数组（批量查询在库行并左连接 `inbound_orders` 取入库单号，不新增 N+1）；bmini 与 H5 `/w/` 预览同步展示。
- 50×70 成品出库单 / 打印纸面不变，仍按订单粒度，不印各件明细。
- 判据：`WorkerShipmentReadyServiceTest`、`FinishedGoodsStockMapperTest`、`worker-shipment-orders-page.test.tsx`、`worker-h5-shipment-ready.test.mjs`。

### 微信端「问黄金策」AI 图标统一为新机器人（2026-12-18，issue #10116）

- 用户 2026-12-18 逐字：「微信端的问黄金策的AI图标还是没统一成新的机器人图标」。
- 小程序 / 商家 H5（bmini-app）问黄金策页的四处 AI 身份图标统一为与桌面端 #9994 同造型的新机器人：底栏「问黄金策」图标（81×81 单色形，未选灰 / 选中蓝，沿用底栏图标家族规格）、顶部品牌栏 logo、空态品牌位、AI 消息来源标识；旧对话气泡、金色方块白点、「布」字方块、🤖 emoji 退场。
- 纯视觉改动：文案「AI 助手 · AI生成」、交互、权限与后端契约不变。
- 判据：`frontend/bmini-app/tests/ai-robot-icon-unified.test.tsx`、`frontend/bmini-app/tests/tabbar-icons.test.ts`。

### 微信小程序全量页面 UI 审计收口：返回按钮更醒目更大 + 一批明显排版/交互缺陷修复（2026-12-18，issue #10115）

- **返回按钮**：工人子页共用 `WorkerBackLink` 改为白底 + 主色描边/主色字、88 设计 px 高（44 CSS px 可点）、CSS 箭头（不依赖字体字形），在深色渐变页头与浅色页头上都清晰可见；修掉报工页头把返回按钮横向拉满的问题。
- **明显 UI 缺陷**（全量 27 页审计后修复高/中优先级项）：
  - 移动坐席值班状态按钮在 H5 因 `disabled="false"` 命中 `[disabled]` 样式而白底白字不可见；所有 Taro `Button` 的 `disabled` 改为只在真禁用时传 `true`。
  - 会话详情页头部「接管/结束/交还 AI」、快捷回复与发送按钮显式 `width:auto`，不再被 Taro 默认 100% 宽拉成整行；报工页标题与选套按钮类名拆开（标题不再被染成按钮块）、候选按钮改横排、长工序名截断不压数字列；报工/读面/登录表单/质检/裁高/待出库单等工人面 flex `gap` 改显式 margin（兼容手持终端 WebView 83）。
  - 问黄金策自定义导航把状态栏高度铺到渐变头上，并按微信胶囊位置给右上折叠键让位；空态可滚动、输入条去掉 autoHeight 避免多行溢出；确认卡字段行改自适应高度不再压行；报价卡小字号提到 24 设计 px。
  - 管理面卡片选中态不再因边框变宽而跳动；禁用态按钮改深字可读；底栏/页面补 iPhone 安全区；库存修正未登录态补返回入口；协议页正文/元信息对比度与底部安全区修正。
- 判据：`frontend/bmini-app/tests/worker-back-link.test.tsx`（⑤⑥ 返回按钮尺寸/对比/页头不拉伸）、`worker-ui-audit-guard.test.ts`（Button disabled / 报工标题类名 / 共享件 gap 类级守卫）、`chat-header-collapse.test.tsx`（状态栏与胶囊让位），其余为既有 155 个测试套件全绿。

### 单据抬头公司名称与单据名同字重同色（2026-12-18，issue #10109）

- 用户 2026-12-18 逐字：「title的公司名称也要加黑加粗，和单据名保持一样」。
- `PaperDocTitle` 的公司名称去掉 `font-medium text-neutral-500`，继承标题 `font-semibold` 与正文深色；报价单 / 加工单（含面料单）/ 销售单一起生效，字号、字距、对齐不改。
- 判据：`frontend/admin-web/tests/unit/components/PaperDocTitle.test.tsx`。

### 除水洗唛外的打印单据字体加大（2026-12-18，issue #10107）

- 用户 2026-12-18 逐字：「除了水洗唛，其他单据的字体都需要增大」。
- 报价单 / 加工单（含面料单）/ 销售单正文基准 9pt → **11pt**（介质矩阵 `minFontPt`，A4 与三联纸同一档）；抬头同比加大（A4 `text-xl` → `text-2xl`，销售单 `text-base` → `text-lg`），纸面固定 10px / 7pt 的小字改为随正文的 `em`。
- 水洗唛（常规唛 / 专属唛）纸型与 11pt 正文不动；成品入库标签 / 成品出库单沿用 #10100 的 12pt。
- 判据：`frontend/admin-web/tests/unit/lib/print-media.test.ts`、`PaperDocTitle.test.tsx`、`SalesDoc.test.tsx`。

### 成品帘入库 / 出库标签字体加大（2026-12-18，issue #10100）

- 用户 2026-12-18 逐字：「成品帘出入库标签字体太小，需要加大」。
- 两条标签链一起放大：终端 `/b/report/` H5 的成品入库标签（原正文约 7.4pt）与成品出库单（原 11pt），以及 bmini 画布直连的成品入库标签 / 成品出库单（原 8pt）—— 统一为正文 **12pt**、抬头 **14/15pt**、标签栏 **18mm**。
- 纸长随字号撑开：成品入库标签与成品出库单都走 50mm 连续卷、按内容量高后定 `@page` / 画布高（70~150mm，与出库单既有口径同一套），不靠裁内容迁就固定 70mm。
- 判据：`frontend/bmini-app/tests/rows-label-layout.test.ts`（字号 / 栏宽 / 动态纸长）、`frontend/bmini-app/report-h5/tests/worker-h5-finished-label.test.mjs`、`frontend/bmini-app/report-h5/tests/worker-h5-shipment-ready.test.mjs`。


> **2026-10-06 一次性轮转**：此前的全部历史条目已移入
> [`acceptance/2026-10-06-changelog-rotation/CHANGELOG-archive.md`](acceptance/2026-10-06-changelog-rotation/CHANGELOG-archive.md)（只读）。
> 原因 = 单文件涨到 512KB 越过扫描上限，详见存档文件头与 issue #6404。

### 手持终端「拍照补打标签」改为原生实时扫一扫（2026-12-18，issue #10106）

- **现象**：手持标签机（SUNMI Qbao_h2 / WebView Chrome 83）上点「拍照」拍入库标签，再点「识别这张照片」⇒ 提示「这张照片里没找到二维码」。真机取出的 3 张原始照片（1920×2560）里二维码有效（macOS Vision 解出 `https://app.cytda.com/i/<短码>`），但 jsQR / ZXing / zbar / ML Kit 等均解不出（19mm 二维码 + 卷曲/虚焦/透视）。
- **改后**：生意管家终端内（有原生实时扫码能力）该页主入口改为「扫一扫标签上的二维码」——走终端桥 `scanCode` 原生取景扫码（自动对焦、可当场展平标签），扫到的码仍走同一码空间门禁 → 查单据详情 → 补打；不再走系统相机静态照 + jsQR 这一步。非终端浏览器保持原照片路径与手输入口。
- 判据：`frontend/bmini-app/tests/worker-reprint-page.test.tsx` T1~T4（旧页面代码下 4 条全红）；用例库 `.github/cases/bmini.yml` BM-078 判据 9。
### 拍照入库确认页：已选货号按「货号 / 颜色 / 门幅」展示、可手动更换，去掉逐格推导文字（2026-12-18，issue #10096）

- 现场（手持标签机）：确认页只写「已选货号：2659-08-28」，操作员看不懂也不确定对不对；上方「系统读到的内容」逐格列表与推导长句占掉大半屏。
- 现在已选货号卡片按商品货号展示「货号 2659 · 颜色 月落雾灰 · 门幅 2.8」（不再是规格编码 2659-08-28），缺的字段写「未填」；服务端 `WorkerInboundSkuMatch` 同步补 `productCode`（products.sku_code）；唯一命中 / 多命中 / 零命中都可点「换一个货号 / 搜索已有货号」模糊搜索并改选（选中前不建单、不过账）。
- 确认页不再渲染逐格识别字段、门幅推导长句与识别过程提示；标题只留「识别完成，请核对」，必要输入与「我确认」流程不变。
- 判据：`frontend/bmini-app/tests/worker-inbound-page.test.tsx`（C10 / C12 / C13 / C19）、`frontend/bmini-app/tests/inbound-sku-gate.test.ts`、`frontend/bmini-app/tests/worker-copy-plain-text-guard.test.ts`。

### 小程序补全《用户服务协议》《隐私政策》全文页，登录改为默认不勾选、主动同意（2026-12-18，issue #10097）

- 微信小程序版本审核被驳回：协议/隐私政策页面只有一句话弹窗、且登录页用「登录即表示您同意」默认强制同意。
- 现在新增《用户服务协议》《隐私政策》两个独立全文页，写明运营主体、收集的信息类型与使用目的/方式/用途、存储与保护、共享、用户权利和联系方式；隐私政策明确「仅在您主动勾选同意后，才收集和使用您的个人信息」。
- 登录页移除「登录即表示同意」，改为**默认不勾选**的复选框：未勾选时三个登录入口与「获取验证码」均被拦截并提示，勾选后才能登录；「我的」页的协议入口也改为打开全文页。
- 判据：`frontend/bmini-app/tests/legal-pages.test.tsx`、`login-page.test.tsx`、`profile-page.test.tsx`、`app-config-pages.test.ts`、`page-entry-reachability.test.ts`（用例 BM-079）。

### 工人拍照发货页按现场重做：拍成品出库单 + 物流面单，定位订单后带出并可改物流信息（2026-12-18，issue #10104）

- 识别面从五格（订单号 / 商品名称 / 数量 / 宽 / 高）收窄为成品出库单与物流面单上真正存在的两格：订单号、货运单号；原五格在工人实拍的两张纸上不存在，识别结果是一墙「没认出来」。
- 定位订单后展示订单号与收货人 / 电话 / 地址（不再展示内部 order_id），自动带出订单的物流类型 / 物流公司 / 已有货运单号并预填为可编辑表单；货运单号没识别到或订单里没有时留空并明确提示工人照物流面单手输。
- 页面按「① 定位订单 / ② 核对发货信息」重排：选项按钮不再挤成竖条（WebView 83 兼容的 margin 间距），实发数量 / 单位 / 物流类型 / 物流公司 / 货运单号分组显示；去掉无提交意义的宽 / 高输入框与重复的单位输入框。
- 服务端读面 `readShipment`（工人与商家共用）追加 `customer_name` / `customer_phone` / `customer_address` / `logistics_company` / `tracking_no`，全部取自订单既有数据，缺值保持 null 不编造。
- 判据：`backend/admin-api` `OrderShipmentServiceTest#readShipmentCarriesOrderConsigneeAndLogistics`、`backend/ai-agent-service` `TestExtractFieldsShipment` / `test_shipment_target_fields`、`frontend/bmini-app/tests/worker-shipment-page.test.tsx`（定位带出 / 缺失提示手输 / 可修改）与 `worker-shipment-service.test.ts`。
### 成品帘待出库按订单粒度展示，全部套成品入库后才可出库（2026-12-18，issue #10112）

- 单套窗帘完成打包并入库即算该成品入库（不看其他工序是否完成）；但**成品帘待出库列表只认「本单全部成品件已在库」**，不再被旧的「多套全完工 + 加工单 completed」条件放行。
- 成品帘发货守卫同步收紧：有部位码的成品帘订单，加工单 completed 不能替代全部成品入库；卖布单 / 存量无部位码单保留既有作业单完成判定。
- 待出库列表、出库单预览与打印标签统一按**订单粒度**：多套仍是一行；套数只显示订单总套数，不再下发/展示 `completed_sets` / `stock_bins` 等各套细节。
- 判据：`WorkerShipmentReadyServiceTest`、`FinishedGoodsReadinessServiceTest`、`OrderShipGuardTest`、`OrderShipmentServiceTest`、`OrderLifecycleServiceTest`、`worker-shipment-orders-page.test.tsx`、`rows-label-layout.test.ts`、`worker-h5-shipment-ready.test.mjs`。

### 工人端左上角「返回」按钮在手持标签机上不再挤在一起（2026-12-18，issue #10089）

- 手持标签机（WebView Chrome 83）不支持 flex `gap`，`‹` 与「返回」挤在一起；改为 chevron 的 `margin-right: 4px` 兜底，并给两段文字固定 `display: block` / 行高，垂直对齐稳定。
- 判据：`frontend/bmini-app/tests/worker-back-link.test.tsx` ④（只靠 gap ⇒ 红）。

### 工人报工页本套工序显示报工人、不再展示计件单价（2026-12-18，issue #10070）

- 用户 2026-12-18 截图：报工页「本套工序」看不出每道工序是谁报的，且每行带计件单价。
- 现在每道工序行显示「报工人：张三、李四」——服务端 `set_overview.positions[].operations[]` 追加 `workers`（与商家端工序明细同一份口径：仅 normal 报工、按首次报工时间序去重、空名「未署名」、无报工空数组）；H5 报工页（`/b/report/`）与 bmini 报工页都不再渲染计件单价与「未定价」占位，计件页与商家端不变。
- 判据：`ProcessingSetReadServiceTest#overviewCarriesWorkersWhoReportedEachOperation`、`worker-h5-page.test.mjs`（单价不渲染）、`worker-h5-scan-complete.test.mjs` ⑨/⑨-b/⑨-e（报工人展示与缺值不渲染）、`report-overview.test.ts` ⑥、`worker-report-page.test.tsx` ⑩。

### 加工单纸面去掉扫码报工二维码：销售单与加工单都不再印该码（2026-12-18，issue #10087）

- **改前**：A4 加工单表头左上角印 1 个扫码报工二维码（加工单级 `/o/<短码>`）与竖排「扫码报工」；多套订单也只有这一个码，用户认为与多套不符。
- **改后**：用户裁定「要不直接移除掉加工单上的扫码报工二维码」⇒ 加工单纸面不再印该码（有 `scan_url` 也不出现二维码 / 占位框 / 「扫码报工」/ 短码）；销售单此前已不印；工人端扫码入口（输码 / 水洗唛部位码）不变。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx`（反向用例）、`tests/e2e/specs/orders/print-preview.spec.ts` ⑤、用例 UI-061 判据 5 / UI-134 同步改判为反向。
### 静态报工页入库标签打印补丁：纸面补 `data-print-root`，终端 PagePrinter 才能抓到（2026-12-18，issue #10075）

- 真机复验发现第一版改法仍失败：终端 `PagePrinter` 只按 `#wh5-ship-label` / `.wh5-ship-label` / `[data-print-root]` 找纸面，报「没有找到可打印的标签」。
- 现在 `washLabelSheet` 的纸面 `<section>` 带 `data-print-root`（终端既有通用选择器），不改终端；装配层抓屏隔离不变。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-finished-label.test.mjs` 增加 `data-print-root` 断言（缺则红）。

### 工人扫水洗唛不再落到商家首页：H5 首屏落地改为整页跳到报工 hash 路由（2026-12-18，issue #10078）

- 真机实测：在手持终端（worker 账号）扫水洗唛 / 顶栏扫码后，URL 已变成 `/b/?t=<token>#/pages/worker/report/index?t=<token>`，但页面仍停在商家首页（问黄金策/商家经营助手）—— H5 启动期 `Taro.redirectTo` 只改了 hash、没有把页面切过去；角色守卫又因存在落地意图而不抢路由。**工人账号不得出现在员工/管理员面**。
- 现在 H5 首屏在 `useLayoutEffect` 里用 `location.replace` 整页替换到 hash 路由（`/b/#/pages/worker/report/index?t=…`；`?code=` 同理补打页），不再依赖 Taro 首次启动的 `redirectTo`；小程序（weapp）保持 `Taro.redirectTo`。
- 判据：`frontend/bmini-app/tests/report-landing.test.ts`（B1/B2 改断言整页替换 + 小程序分支仍走 Taro）、`inbound-landing-deeplink.test.tsx`（D5 `?code=`）、`role-guard` / `page-entry-reachability` 既有守卫不放宽。
### 手持终端静态报工页（`/b/report/`）的成品入库标签打印改为当前页抓屏隔离，并支持终端桥晚注入（2026-12-18，issue #10075）

- 扫短链落地的静态 `/b/report/` 在商米手持机（WebView Chrome 83）上有两个问题：终端桥在 `onPageFinished` 才注入，页面启动时快照导致【打印入库标签】按钮不渲染；入库标签走 `window.open` 新窗口被 WebView 多窗口开关拦截。
- 现在装配层每次渲染前重读 `window.migaoTerminal`；入库标签改为页面内隐藏纸面 + `html.wh5-fi-printing` 抓屏隔离 + 当前页 `window.print()`（与发货页同机制），不再弹窗，纸型 `@page 50mm 70mm` 由 `wash-label.css` 只在报工页声明。
- 判据：`frontend/bmini-app/report-h5/tests/worker-h5-finished-label.test.mjs`（当前页抓屏隔离 + 不依赖 `window.open` + CSS 守卫）、`worker-h5-scan-complete.test.mjs` ⑫-e2、`worker-h5-8609-capabilities.test.mjs` 判据⑤（桥晚注入）。

### 工人端悬浮「扫一扫」再缩小一档并可拖拽移动；报工页去掉重复的「再扫一张」按钮（2026-12-18，issue #10081）

- 悬浮「扫一扫」按钮尺寸缩小（design 136×88，字号 26；原 192×112 / 字号 32），文档流底部净空同步收窄；仍固定右下角并保留底部安全区。
- 悬浮钮支持按住拖拽移动（触摸/鼠标均可），拖拽松手不误触发扫码、轻点仍正常扫码；H5 按视口边界夹住，不把按钮拖出屏幕。
- 报工页卡内移除与悬浮「扫一扫」重复的「再扫一张」按钮（`worker-report-rescan`），全站扫码入口只保留悬浮钮一个。
- 生意管家终端顶部工具栏已有扫码功能 ⇒ 终端 WebView 内不再渲染悬浮「扫一扫」；小程序没有顶部工具栏扫码（及微信内置浏览器 H5，非终端）仍保留悬浮钮。
- 判据：`frontend/bmini-app/tests/worker-scanbar.test.tsx` ⑫~⑫⁗（含终端不渲染 / 微信 H5 仍渲染）、`tests/e2e/specs/bmini/bmini-worker-scan-report.spec.ts` ①③。

### 手持终端里的工人页「扫一扫」接通原生扫码，扫码报工与小程序统一、终端报工页去掉手输码（2026-12-18，issue #10069）

- 生意管家 Android 终端（手持标签机）的 WebView 没有微信扫码能力：现在 `canUseNativeScan()` 会识别终端桥的原生 `scan.camera` 能力，工人页右下「扫一扫」与裁高计算/精裁/质检的扫一扫都显示并可用；点击走终端桥 `scanCode` 调本机相机，结果回传页面后仍走唯一解析器 `resolveScanLanding`，落到与小程序**同一份** bmini 报工详情页（`/b/?t=<码>`）。
- 终端内报工页与裁高计算/精裁/质检读面**不再渲染手输码入口**（只能在终端扫一扫/顶栏扫码）；小程序保留既有形态。终端桥晚于首帧注入时，页面会随 `migao-terminal-ready` 事件/有限轮询重读能力，旧终端 APK 也能显示扫一扫。
- 终端壳（migao-terminal #125）：扫码页移除「手动输码」按钮与兜底弹窗；裸 token 落点由旧静态 `/b/report/?t=` 改为 bmini `/b/?t=`；新增 `scanCode` 桥命令把原生扫码结果回传页面。
- 判据：`frontend/bmini-app/tests/worker-scanbar.test.tsx` ⑬~⑯（终端桥扫码/取消/无摄像头/晚注入）、`worker-report-page.test.tsx` ⓪（终端内无手输码入口）、`tests/test_android_scan_page.py`（手输已移除 + `scanCode` 接线 + `/b/?t=` 落点）。

### 报工详情与移动端页面视觉统一：本套工序改固定列 + 移动端统一暖色设计令牌（2026-12-18，issue #10073）

- **报工详情对齐（终端 H5 + 小程序）**：「本套工序」每行改为固定四列（工序名弹性列 + 应做 / 状态 / 已报右对齐、数字列不换行），分组改为浅底卡片 + 蓝色部位名；360/390 窄屏不再把「已报工 / 已报数量」折到下一行、各行高度参差。报工人信息（issue #10070）作为整行第二行渲染，不挤占数字列。
- **移动端细化**：工人端共享管理面（`admin-surfaces.scss`）、拍照入库 / 补打 / 发货、身份条、登录表单、README 读面，以及商家端看板 / 加工单详情 / 会话列表与会话详情统一走 `styles/variables.scss` 的暖色色板、圆角、阴影与 24 设计 px 字号地板；看板指标卡与加工单卡片补齐可见描边 / 阴影（台账例外清零）；会话列表修掉非法 9 位 hex 导致的紧急头像 / 徽标无底色。
- **判据**：`frontend/bmini-app/tests/mobile-layout-contract.test.ts`（Taro / H5 固定列 + 非法 hex 类级守卫 + 页面接 variables 清单）、`worker-card-contrast-guard.test.ts`（台账清零）、既有 `worker-login-parity` / `input-*` / `worker-h5-*` 全绿。
- 边界：报工人的字段口径与单价移除仍由 issue #10070 承担；本单只做版式与视觉统一，不改接口与记账口径。
### 成品仓「一仓多件」迁移漂移自愈：V245 清理遗留的 bin 级唯一索引（2026-12-18，issue #10074）

- 测试环境真机验证发现：同一成品仓位已有在库件时，第二件打包报工成功但 `finished_inbound_error`、不生成入库单/库存；空仓首件、新仓件正常。行为与 V196 的旧唯一索引 `uk_finished_goods_bin_in_stock` 仍在一致（疑似 V198 已被台账/旧快照跳过）。真机验证记录见 `acceptance/2026-12-18-handheld-finished-goods/REPORT.md`。
- 新增迁移 `V245__drop_stale_finished_goods_bin_unique_index.sql`：再删已知旧索引，并扫描 `pg_indexes` 清理任何 `finished_goods_stock` 上以 `bin_code` 为键的唯一索引；确保非唯一 `idx_finished_goods_bin_in_stock` 存在，终态校验不允许 bin 级唯一索引残留（幂等）。
- 判据：`tests/unit_ci_workflows/test_finished_goods_bin_unique_drift.py`（schema 不得有 bin 唯一索引；V198 之后必须有前向清理；之后不得重建）；本地 PG 16.15 实测 V245 删掉已知/自定义命名的旧索引且可重复执行。

### 待出库判定改为「成品全部打包入库即可出库」（2026-12-18，issue #10071）

- 成品入库仍按「打包」触发（该规则保留）；**出库判定**不再要求全部工序报满 / 加工单 completed —— 订单内全部成品件已打包入库（在库），即可进入待出库单列表并发货，即使仍有工序未报满。
- 发货守卫（工人端 / 商家端 / 生产待办同一份判据）：有需要报工的订单，加工单 completed **或** 全部成品件已在库，任一成立即放行；两者都不满足（含只打包了一部分）仍拦截。
- 待出库单页面计数与空态文案同步去掉「全部套已完工 / 最后一道工序报完」的说法，改为「全部成品打包入库后」。
- 判据：`FinishedGoodsReadinessServiceTest`、`WorkerShipmentReadyServiceTest`、`OrderShipGuardTest`、`OrderShipmentServiceTest`；前端 `worker-shipment-orders-page.test.tsx`、`worker-h5-shipment-ready.test.mjs`。

### bmini 报工页工序名与报工人之间补回间距（2026-12-18，issue #10094）

- 现象（SUNMI Qbao_h2 / WebView 83）：#10092 后一行显示成「熨烫验收员」「打包验收员我的工序」，工序名与报工人紧贴。
- 根因：name 单元格靠 flex `gap` 分隔子项，而 WebView 83 的 flexbox 不支持 `gap`（Chrome 84+ 才有），间距被静默忽略；grid 的 `column-gap` 仍可用，所以数字列正常。
- 修法：name 单元格去掉 flex `gap`，工报人 / 「我的工序」改用显式 `margin-left`（不依赖 flex gap），仍保持同行一行、不换行。
- 判据：`frontend/bmini-app/tests/mobile-layout-contract.test.ts`（name 单元格不得用 `gap`，报工人 / 我的工序必须有 `margin-left`）。

### bmini 报工页本套工序的报工人并入同一行、去掉「报工人：」前缀（2026-12-18，issue #10091）

- 用户 2026-12-18 裁定：后续以 bmini 报工页为准（静态 H5 `/b/report/` 保留不动）；本套工序每行需一行展示完整、不换行。
- 每道工序的报工人直接显示名字（如 `熨烫 … 验收员`，无「报工人：」前缀），并入工序名单元格内、与「我的工序」标记同排；报工人缺失时该行不渲染占位。工序名/报工人/「我的工序」均 `white-space: nowrap`，状态与数量列保持不换行。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx` ⑩（无「报工人：」前缀 + 报工人节点位于 name 单元格）；实机截图验收（SUNMI Qbao_h2）。

### 工人端库存修正页去掉拍照识别入口，改为手动输入批次号模糊查询（2026-12-18，issue #10065）

- 用户 2026-12-18 反馈手持标签机上「拍照识别批次号」按钮未渲染文案、看起来像空输入框，并裁定库存修正不再支持拍照输入，直接模糊查询批次号即可。
- 现在页面只保留搜索框（批次号 / 货号 / 缸号 / 入库单号任一段，服务端 LIKE 模糊匹配）+ 查询；移除拍照按钮与提示、拍照/上传/vision 接线、相关纯函数与测试/调用台账。
- 判据：`frontend/bmini-app/tests/worker-stock-page.test.tsx` ⑫（无拍照入口 + 片段关键词触发搜索）；模糊匹配沿用 `StockBatchConsumptionServiceTest` 的 keyword LIKE 断言。

### 工人端扫码入口改为右下角悬浮「扫一扫」，覆盖全部工人页（裁高计算除外）（2026-12-18，issue #10063）

- **形态**：取代 2026-12-17 的顶部 sticky「扫一扫报工」条 —— 现在是**右下角固定悬浮胶囊**（`position: fixed` + 底部安全区 + 文档流留白，不遮操作按钮），文案改成**「扫一扫」**。
- **覆盖**：所有工人页面都显示（工作台 / 报工 / 入库 / 补打 / 发货 / 待出库单 / 返工记录 / 我的计件 / 精裁清单 / 质检 / 库存修正 / 工人登录），**只有裁高计算页不展示**；商家页面不展示。
- **单一入口**：报工页入口屏原来的「扫一扫」大按钮收口（只留手输码），全站只保留悬浮钮一个扫码入口；已在报工页再扫码走 `redirectTo`，页面栈不叠加。
- 扫码落地路径不变：`Taro.scanCode` → `resolveScanLanding` → 端内报工页（`?t=`）/ 补打页（`?code=`）；h5 非微信浏览器仍不渲染按钮（避免按不动），各页补挂 `PrivacyPopup`。
- 判据：`frontend/bmini-app/tests/worker-scanbar.test.tsx`（含「全工人页都挂、裁高计算/商家页不挂」类级守卫）、`worker-home-page.test.tsx`、`privacy-authorization.test.tsx`、`tests/e2e/specs/bmini/bmini-worker-scan-report.spec.ts`。

### RBAC v2 其余模块两态化：view / manage 两态权限覆盖商品/客户/入库/生产/财务/员工/会话/售后（2026-12-17，issue #10023）

- 新增两态码：`product:view/manage`、`customer:manage`、`inbound:manage`、`production:manage`、`finance:manage`、`employee:view/manage`、`agent:session:view`、`after_sales:manage`；旧码保留为 legacy 兼容（存量快照不重写）。
- 端点逐面切新码并写 `legacy = {旧码}`；岗位默认（四处真值源）与 `V244` 迁移给内置岗位（含 admin）幂等追加新码；**客服新账号按用户裁定 C 追加 `product:manage`**（可建商品）。
- 菜单/路由/前端别名与 ai-agent 工具/别名表同批实现；旧码仍可授予、老快照经 legacy 继续可用。
- 边界：旧码仍在岗位默认里（摘除属 P5）；`batch_stock_query` / `stock_ledger_query` 工具及其端点仍钉 `product:list`；`production:execute` 钉在打印计数端点。

### 订单模块权限两态化（RBAC v2）：读 `order:view` / 写 `order:manage`，新账号默认授予、旧码保留兼容（2026-12-17，issue #10023）

- **两态码**：订单模块收敛为两个权限码 —— 读 `order:view`（查列表/详情/统计/发货明细）与写 `order:manage`（建单/改单/退款/删单/确认收款等全部写动作，manage 隐含 view）。旧码 `order:list` / `order:detail` / `order:create` / `order:update` / `order:refund` 仍保留在目录里（可授予、作为 legacy 兼容继续放行存量快照）。
- **岗位默认**（新账号）：客服 / 运营 / 销售 → `order:manage`；财务 → `order:view`（旧码暂时保留在默认表里，摘除留待下一阶段）。`V243` 迁移给存量租户的 `role_permissions` 幂等补新码（含 admin），**不改**任何 `users.permissions` 快照。
- **端点 + 菜单 + 工具**：订单端点切 `order:view` / `order:manage` 并按端点声明显式 legacy 集；菜单节点「销售订单」切 `order:view`（三源 + 前端路由守卫 + 共享旧码别名表）；ai-agent 工具声明新码，工具层新增旧码别名（新码认旧码；退款 action 复检仍要 `order:refund`，由 `order:manage` 别名满足）。
- 判据：RBAC 守卫全套 112 passed；`RoleServiceTest` / `SecurityConfigTest` / `MenuControllerTest` / `PermissionServiceTest` 等定向全绿；前端 Sidebar/菜单/订单页 316 passed；ai-agent 99 passed。

### 退款 / 删除订单改为「先审批、后执行」：没有管理员审批的请求会被拒绝且不改任何数据（2026-12-17，issue #10027）

- `PUT /api/admin/orders/{id}/refund` 与 `DELETE /api/admin/orders/{id}` 执行前必须存在一条**已通过、未被消费**的审批：退款 = `refund` 类型（审批金额必须 ≥ 本次实际退款额），删单 = `order_delete` 类型（新增）。没有审批 ⇒ 409 + 可行动文案，**订单与明细一个字都不改**。
- 裁决权：这两类审批只能由**企业管理员**裁决（岗位 `admin`；企业侧没有 super_admin，后者是平台身份）；**管理员本人发起**退款 / 删单时允许自批（企业通常只有一名管理员，否则这两类动作无人可批），其余类型仍禁止自批。三类既有审批（改价 / 超授信 / 盘点差异）的审批权与语义不变。（issue #10044 订正）
- 为什么：退款与删单是破坏性且不可逆；权限并进 `order:manage` 后（issue #10023 的 R2），护栏从权限层挪到审批层。
- 边界：订单取消（`cancel`）自带的退款流水不走本闸（本单不扩面，已登记）；前端发起入口同批落地：订单列表 / 订单详情收到 409 时就地打开申请弹窗（ref = 订单号）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/DestructiveApprovalGateTest.java`（没批 ⇒ 409 且不落库 / 批了 ⇒ 放行 / 非管理员裁决 ⇒ 403）。

### 微信扫码校验文件支持规则前缀 `/s/`：业务域名根下 + 扫码规则 `/s/` 双落位（2026-12-17，issue #10022）

- 微信「扫普通链接二维码打开小程序」的校验文件要求放在**规则前缀目录**：`https://app.cytda.com/s/<名字>.txt`；业务域名校验文件在根下 `https://app.cytda.com/<名字>.txt`。两者是两个 URL（实测微信可能给同一份 32 字节内容，但路径必须都能访问）。
- `deploy/swas/deploy.sh` 现在把 `deploy/swas/wechat-verify/*.txt` **同时、幂等**拷到静态根根下与 `s/` 子目录；只增/覆盖 `.txt`，不删别的文件。
- `deploy/swas/nginx.conf` 新增窄正则 `location ~ ^/s/[^/]+\.txt$ { try_files $uri =404; }`（不劫持 `/s/<短码>` 短链反代），缺失 404、不回落 HTML。
- 判据：`tests/unit_ci_workflows/test_wechat_verify_route.py` 的 `/s/` 静态面与双落位用例；部署后两个 URL 的 `curl` 自证见 `deploy/swas/wechat-verify/README.md` 与 `docs/deployment/wechat-mini-program-qr.md`。

### 工人端扫码回到小程序内：顶部常驻「扫一扫报工」+ 报工页展示本套全部工序 + 报工成功强提示（2026-12-17，issue #10022）

- **扫码入口**：小程序工人工作台顶部新增**常驻**（sticky，不随菜单滚动消失）「扫一扫报工」主按钮；扫到纸上的码（`/s/` `/o/` 报工码、`/i/` 入库标签）**在小程序内**落到报工页 / 补打页，不再把人带进 H5 浏览器页。微信自带扫一扫要直开小程序仍需微信后台「扫普通链接二维码打开小程序」规则（文档已修正为生产域 `app.cytda.com`，并补 `/o/` 规则口径）。
- **报工页全部工序**：本套 → 部位 → 每道工序的应做 / 已报 / 状态（已报工 / 待报工）全部上屏，不再按工人绑定工序收窄；工人绑定那道标「我的工序」。**能不能报**仍由服务端按绑定工序决定（写路径未变），精裁输出仍只给裁剪工。
- **成功 / 失败一眼可判**：报工成功 ⇒ 报工按钮上方出现绿色大号成功卡（本笔工序 / 数量 / 记在谁名下 / 时刻 + 服务端回执给的「下一道 / 本套报完 / 多道待选」）；失败 ⇒ 红块「报工失败 · 这一笔没有记上」+ 原因 + 重试指引；换一张码即清空上一张的成功提示。
- 判据：`frontend/bmini-app/tests/worker-scanbar.test.tsx`、`frontend/bmini-app/tests/report-overview.test.ts`、`frontend/bmini-app/tests/report-state.test.ts`、`frontend/bmini-app/tests/worker-report-page.test.tsx`、`frontend/bmini-app/tests/worker-home-page.test.tsx`、`frontend/bmini-app/tests/page-entry-reachability.test.ts`、`backend/admin-api/src/test/java/com/migao/admin/service/ProductionScanServiceTest.java`。
- 用户侧未完成（照实登记）：微信后台 A 档规则 / 校验文件 / 服务器域名白名单（步骤见 `docs/deployment/wechat-mini-program-qr.md`）—— 未配时「微信自带扫一扫」仍会打开 H5，但**小程序内**顶部扫码不受影响。
### 工人端 `/w/` 退役：页面原样迁进 bmini 的 `/b/report/`（2026-12-17，issue #10043）

- **改前**：`/w/` 是工人端 H5（`frontend/worker-h5`）自己的命名空间；`/b/report/` 只是 nginx 内部 `rewrite` 到 `/w/` 的别名，`/w/` 另有独立的发布腿与自检脚本。
- **改后**：五个页面（报工 / 机台 / 计件 / 发货 / 返工）**一字未改**，只换落地面 —— 目录迁到 `frontend/bmini-app/report-h5/`，由 bmini 的 `postbuild:h5`（`scripts/copy-report-h5.mjs`）拷进 `dist/report/`，随 bmini 发布腿落到 `/b/report/`；nginx 的 `location /b/report/` 直出这一份（`.mjs` MIME + 本命名空间 fallback），`/w/` 只保留一条 301 到 `/b/report/`，不再供应页面。
- **终端**：Windows 一体机 / Android 手持机的 `WorkerUrl` / `MachineUrl` 改指 `/b/report/`（机台预设 `?page=cut_calc` 不变），需发一版终端；旧终端壳在新版发布前靠 301 继续可用。
- **删除**：`frontend/worker-h5/`、`worker-h5-publish.yml`、`deploy/swas/h5-publish-remote.sh`、`deploy/scripts/swas-h5-publish-ci.sh`、`deploy/scripts/worker-h5-verify-served.sh`（线上身份断言并入 `bmini-h5-verify-served.sh` 的 ③b/④）；对账 / 值守 / 周期面台账同步销账。
- **判据**：`tests/unit_ci_workflows/test_w_retired.py`（`/w/` 只 301、`/b/report/` 直出、module 闭包、生产代码零 `/w/` 跳转、发布链只剩 bmini）+ `frontend/bmini-app/report-h5/tests/*.test.mjs`（447 条原样通过）+ 线上 `bmini-h5-verify-served.sh` ③b/④。

### 工人档案行内动作收成 3 个：编辑 / 重置 PIN / 停用（2026-12-17，issue #10037）

- 工人档案列表「操作」列从 8 个平铺动作（改工序 / 改姓名 / 设岗位 / 改菜单 / 开·关质检 / 开·关返工记录 / 重置 PIN / 停用）收成 **3 个**：**编辑** / **重置 PIN** / **停用·启用**（用户 2026-12-17：「工人档案的操作按钮太多了，能否简化」）。
- 「编辑」弹窗四节同屏：姓名、岗位、工序（可多选）、工人端菜单（含「单独开放」质检 / 返工记录）；与「新建工人档案」共用同一份分节渲染，不再各写一套。
- 行内「开/关质检」「开返工记录」两个一键开关**删除** —— 它们与「改菜单」里的「单独开放」是同一功能的第二个入口；开关改到「编辑」弹窗内勾选，保存后同样立即生效。
- 保存**只发真正改动过的那几节**（姓名 / 岗位 / 工序 / 菜单各一个端点）：没改就不发请求；岗位与菜单同时改时，菜单最后写，商家勾过的菜单不会被岗位带出的默认菜单盖掉。空页面集仍在弹窗内就地拦住（不发请求）。
- 平铺口径不变（2026-11-09 裁定「操作列按钮逐条平铺、不收进「⋯」」）：本次是减少动作数量，不是折叠。
- 判据：`frontend/admin-web/tests/unit/components/WorkerProfilesPanel.test.tsx` 的 #10037 组（行内只剩 3 个可点动作 / 编辑四节初值 = 当前档案 / 只发改动过的节 / 没改零请求 / 空页面集就地拦住 / 无写权限不可点 / 页面目录读不到则不显示菜单一节）、`frontend/admin-web/scripts/row-action-flat-scan.mjs`（折叠原语仍为零）。

### 企业设置新增「启用批量派单」开关（默认关闭）：关闭时订单创建后直接下发加工；「智能派单」改名「批量派单」（2026-12-17，issue #10026）

- 企业基础设置 → 企业信息新增「启用批量派单」开关（租户级，默认关闭；`GET/PUT /api/admin/settings` 读写 `batchDispatchEnabled`，迁移 V242 落 `tenants.batch_dispatch_enabled`）。开关关闭（默认）：订单创建成功后自动直接生成加工单（作业单）下发加工，不再需要商家到派单页操作；开关开启：订单先进入批量派单流程，沿用既有自动成批 / 页面手动合并派单。
- 默认关闭时的直派复用既有自动派单池的唯一「哪些单该派」口径：无加工项的单不派；加急单照常立即派；外发单需选承接方，仍留在批量派单页处理；失败留痕且不影响建单主流程。开关关闭时到期扫描不再替商家做批量兜底。
- 用户可见的「智能派单」统一改名为「批量派单」（侧边栏 / 面包屑 / 页面标题 / 提示文案 / 手机端 / 生意管家指引 / 权限菜单源）；路由 `/production/pool`、菜单 key `production-pool`、权限码 `processing:view`、接口路径与字段名保持不变。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/AutoBatchDispatchTest.java`（#10026 三条：开关关闭直派 / 开启先入池 / 关闭跳过到期扫描）、`SettingsControllerTest`（读写默认 false）、`OrderServiceTest#createOrder_Success`（建单发布池变化通知）、`frontend/admin-web/tests/unit/pages/settings.test.tsx`（开关默认关、点击落库、回填）；既有自动成批判据（PR-086/PR-087）不回退。

### 报价单与加工单的明细列头「数量」改名「用料」（2026-12-17，issue #10024）

- 报价单明细表第 7 列表头 `数量(米)` → `用料(米)`；加工单（含面料单）明细列表头 `数量` → `用料`，单位随行规则不变（快照有 `unit` ⇒ `用料(米)` / `用料(套)`，未采集 ⇒ `用料`）。
- 只改列头文案：列序、列宽、取值与金额口径不变；销售单 / 发货单 / 水洗唛的「数量」不动。
- 判据：`frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx`（9 列表头逐字）、`ProcessingDoc.test.tsx`（列清单与用料列单位）、`tests/unit_ci_workflows/test_print_media_matrix_guard.py` C5 元组。

### 员工管理可按人补「操作权限」：有权限快照的历史客服账号能单独授予 order:update（确认收款）（2026-12-17，issue #10017）

- 员工管理「新增/编辑」弹窗在「账号权限」树下方新增「操作权限」节（与「岗位权限」页同一节形态、同一份目录 `GET /api/admin/permissions`）：列出菜单树承载不到的动作码，含「订单操作」`order:update`（= 确认收款的生效码）。
- 为什么需要：issue #9893 给内置「客服」岗位补了 `order:update`，但员工权限是**快照式**（`users.permissions` = 最终权限，V238 明确不回填快照）⇒ 保存过权限快照的历史客服账号仍没有该码；而员工页的权限树只来自 `GET /api/admin/menus`（没有该码），管理员此前无处可勾，只能切换岗位重置整个权限集或改库。
- 边界：不自动回填任何历史快照（「快照 = 最终权限」不变）；菜单树已承载的码不在该节重复出现；无 `system:view` 的用户不请求目录、不显示该节（避免必然 403 的错误提示）；目录读失败 ⇒ 显式失败态 + 重试（失败 ≠「没有操作权限」）。
- 判据：`frontend/admin-web/tests/unit/pages/employees.test.tsx` 的 #10017 组（勾选写入快照 / 菜单码不重复 / 失败态与重试 / 无 system:view 零请求）、`tests/e2e/specs/admin/employees.spec.ts`（编辑弹窗勾选 → 保存请求体含 `order:update`）。

### 工艺路线「适用条件」真正生效：特殊选项按布/纱语义名命中，绑定「布料」的条件对卖布单生效（2026-12-17，issue #10013）

- 路线条件里选「绑带」/「余料带回」（语义名）后，订单上按帘种落库的键（`布绑带` / `纱绑带` / `余料带回-布` / `-纱`）能被命中；此前逐字比对 ⇒ 商家配的条件**永不命中**、工序静默不插，与「忘了配」不可区分。反向仍逐字：`布绑带` 规则不命中纱帘单的 `纱绑带`（不跨材料）。
- 显式绑定「布料」的路线条件（`trigger_kind=position, trigger_value=布料`，或其它类型带 `position=布料`）对卖布单生效；不限部位的窗帘工艺/选项条件仍不进卖布单（负控不变）。此前这类规则**写面收、消费面永不消费**。
- 命中口径与裁高条件共用同一份 `OptionFamilyNames`（不新增第二份匹配实现）；计件/工资口径、路线集合语义、既有种子规则一字不动。
- 判据：`ProductionRouteParityTest`（语义名命中派生键 / `余料带回` / 不跨材料反向护栏 / 布料绑定正负控）、`OptionFamilyNamesTest`、`CuttingHeightScenarioMatrixTest`。

### 官网下载页的 Android 卡支持扫码下载安装包（2026-12-17，issue #10015）

- 下载页 Android 卡在「下载 Android 安装包」按钮下方给一张二维码：在电脑上打开这一页，用手持机扫一下就能在手持机浏览器里直接下载安装包，不用在手持机上手输官网地址。
- 码值 = 安装包地址（与按钮同一个链接；清单给站内相对路径时按本站域名补成绝对地址），不引短链、不接第三方二维码服务；Windows 一体机不摆码。
- 二维码在**服务端**生成（与下载按钮同口径进初始 HTML，老浏览器 / 无 JS 也能看到）；没有正式版或读不到清单时不画码，与「不编造版本号」同口径。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-download.test.tsx` 的 #10015 组（码值逐字 = 安装包地址 / 进初始 HTML / 相对路径补全 / 无发布不画码 / 依赖入口不带 `'use client'`）。

### 工人端登录页在 Windows/Mac 桌面端提供「企业员工登录 → 生意管家」入口（2026-12-17，issue #10010）

- `/w/` 登录页在 Windows / Mac 桌面电脑（含终端内浏览器 / WebView）显示「企业员工登录」强引导入口：新标签打开同环境商家后台登录页 `merchant.<域>/login`（生产 `https://merchant.cytda.com/login`）；Android / iOS 不渲染。
- 入口按设备 OS（Windows / Mac）和当前域名派生，无 URL 不渲染；手机 / 平板不显示；登出回登录页后入口仍保持。
- 仅新增导航入口，不改工人登录 / 报工；Windows 终端顶栏的原生「员工登录」入口见终端仓 issue #101。
- 判据：`frontend/worker-h5/tests/worker-h5-desktop-employee-entry.test.mjs`（OS 门控 / URL 派生 / 渲染 / 登出保持 / 移动端隐藏）。

### 销售单打印预览简化：主面只留预览与主操作，技术参数收进「打印设置」（2026-12-16，issue #9991）

- 订单详情 → 打印：单据标签与纸张选择合并成同一行；页头只留标题和「打印设置 / 打印流水 / 关闭」，不再常驻「可用 × 纸型 / 页边距 / 正文字号」长句与打印机登记行。
- 打印机类型 / 本机名称登记、纸型尺寸 / 可用区域 / 页边距 / 正文字号、版面占用读数默认收在「打印设置」面板里，点开可查；装得下时主面只说「版面正常，内容装得下」，溢出仍保留精确超出量与可行动出口。
- 销售单 PDF 两段式（点打印 → 新标签页再点打印）在页脚按钮旁事前说明；打印站选择默认收起为「打印站打印」按钮，点开才出现打印机下拉与发送；「复制截图」降为弱操作。
- 纸面版式、PDF MediaBox、单据顺序、纸型记忆、联合打印逐张引导、打印流水、打印站下发全部保持原口径。
- 判据：`PrintDocPreview.test.tsx`（设置默认收起 / 展开 / 正常态只报结论 / 溢出逐张具名）、`PrintStationPicker.test.tsx`（收起→展开→发送）、`order-detail.test.tsx`（销售单提示语 / 打印站逐张发送）、`tests/e2e/specs/orders/print-preview.spec.ts`（真实浏览器走查）。

### 蓝牙无线打印只在测试环境暴露（2026-12-16，issue #9992）

- 水洗唛打印预览页脚的「蓝牙无线打印」只在测试环境（站点域 `migaozn.com`，含本机缺省）渲染；生产域 `cytda.com` 不渲染入口、说明与隐藏二维码画布；未知域名按白名单 fail-closed 不渲染。
- 环境判定复用站点域名唯一来源 `frontend/admin-web/src/lib/site-domain.ts`（构建期 `NEXT_PUBLIC_SITE_DOMAIN`），不新增散落开关；系统打印「打印」通道不受影响。
- 判据：`capability.test.ts`（测试域暴露 / 生产域不暴露 / 未知域名 fail-closed）、`DirectLabelPrint.test.tsx`（生产域整块不渲染）。

### 全产品统一称「生意管家」：移除「黄金策」/「观星台」称呼（终端等；小程序暂缓）（2026-12-16，issue #9993）

- 用户裁定：「除了小程序暂时不动外，当前项目所有叫观星台的地方都需要改成生意管家，比如观星台终端就得改成生意管家终端」「黄金策的叫法也需要移除，以后我们整个产品只有一个名字就叫生意管家」。
- 现行产品文案统一为「生意管家」：官网 / 后台 / worker-h5 / 终端下载页 / 后端 B 端 welcome、提示词、能力文案、权限目录与错误提示 / 图片识别来源标记 `[生意管家解读]` / 终端仓原生显示名（窗口标题、安装程序、快捷方式、Android 应用名、Release 标题与 notes）。B 端 agent 的 `display_name` 由「黄金策」改为「生意管家」（内部标识 `mibao` / `persona` / 文件名不变）。
- 存量权限目录展示名由 V241 迁移回填（`黄金策对话` → `生意管家对话`，逐字旧值谓词；幂等）；历史迁移 V150 与 `schema.sql` 不动。小程序 `frontend/bmini-app` 本轮暂不动（含服务端下发的小程序底栏标签「问黄金策」）；内部技术标识、域名、历史迁移、历史记录与活环境数据名不改。
- 判据：`tests/unit_ci_workflows/test_positioning_copy_terms.py`（旧称呼集合加入黄金策 + 小程序暂缓面声明 + 后端 B 端文案面守卫）；`test_agent_naming_source_of_truth.py` / `test_c_end_naming_no_persona.py` 锚同步；终端仓对应文案判据。

### 三份单据信息规整：报价单费用并入主表、表头短字段并排、汇总压缩（2026-12-17，issue #10006）

- 报价单：自定义加工费不再单起一张 4 列表 / 独立标题，改为并入主 9 列表的整行子行（`colSpan=9`，紧跟主加工费行，逐笔显示 `自定义加工费：名称 · 数量 × 单价 = 金额`）；每套只剩一张 9 列表。
- 三份正文单据表头：安装小区与货运并排同一行（缺安装小区时货运独占整行，不印空标签）；报价单备注收进表头表最后一行，不再单独占一个边框块。
- 汇总压缩：报价单 3 行变 1 行（总金额 / 优惠 / 应收同排，优惠缺值仍不印）；销售单 3 行变 2 行（金额三栏一行 + 未采集缺口三栏一行）；各套 / 表间距同步收窄。
- 字段、列清单、金额口径、加工单不印金额均不变；判据 = `QuotationDoc.test.tsx` / `SalesDoc.test.tsx` / `ProcessingDoc.test.tsx` 的 #10006 组（确认表头同排、自定义费用无独立表、汇总行数、表格列数不变量）。

### 单据打印补安装小区与安装位置（2026-12-16，issue #10005）

- 报价单 / 销售单 / 加工单（含面料单）三份正文单据补上订单安装信息：表头地址之后印「安装小区」（订单级，有值才出，缺值不印空行），每套 / 每商品行印「安装位置」（件级，有值才出，缺值不印空行）。安装小区与收货地址不合并、不互填。
- 取值统一走 `frontend/admin-web/src/lib/install-info.ts` 的 `installCommunityText()` / `installRoomText()`；加工单优先取加工单快照 `installRoom`，缺快照回落订单行。水洗唛等标签原有安装信息不变。
- 判据：`install-info.test.ts`（取值 trim / 缺值空串）+ `QuotationDoc.test.tsx`、`SalesDoc.test.tsx`、`ProcessingDoc.test.tsx` 的 #10005 组 + 类级 `paper-doc-install-info-guard.test.ts`（三份正文单据都必须展示两个字段并共用读取口）。

### 特殊选项另起一行，避免被误读为加工项（2026-12-16，issue #10004）

- 报价单「加工项」列与销售单商品下的加工项子行：特殊选项不再用 ` · ` 与加工项拼在同一行，改为同一单元格 / 同一子行内**另起一行**（`whitespace-pre-line` 保留换行）。`定型、韩褶` / `特殊选项：余料带回、绑带` 分行后不再让人误以为「特殊选项」也是其中一项加工项。
- 没有特殊选项时仍是一行；只有特殊选项时也不多出空行。加工单 / 面料单仍不印金额，版式不变。
- 判据：`processing-item-text.test.ts`（按行拆分 / 只有特殊选项不补前导换行）+ `QuotationDoc.test.tsx`、`SalesDoc.test.tsx`（文本含换行 + 渲染容器 `whitespace-pre-line`）。

### 销售单补主加工费计算，费用展示与报价单统一（2026-12-16，issue #10000）

- 销售单在商品加工项子行之后、自定义加工费子行之前新增主「加工费」行：数量 / 单位 / 单价 / 金额；金额 = 该商品 `processingFee` − 自定义加工费合计，与报价单同一口径，不双算。数量取 `processingFeeDetail.meters`（缺失回落商品数量），单价取 `unit_price`（缺 detail 显式占位 `—`）。
- 三份单据口径确认：报价单 / 销售单统一为「主加工费行（数量 / 单位 / 单价 / 金额）+ 自定义加工费逐行明细」；销售单自定义行显示「名称 · 数量 × 单价 = 金额」算式，报价单保持既有 4 列表（名称 / 数量 / 单价 / 小计）；加工单 / 面料单按用户 2026-12-16 确认完全不印金额（车间看不到价格），只保留加工项与数量；销售单加工项保持商品下子行，不挤占 241mm 三联纸列宽。
- 判据：`SalesDoc.test.tsx`（主加工费行逐格 / 扣自定义不双算 / 纯自定义不出空行 / 缺 detail 回落）+ 类级 `paper-doc-fee-guard.test.ts`（报价单与销售单同一份 fee helper 与差减口径）；`QuotationDoc.test.tsx`、`ProcessingDoc.test.tsx` 原有金额判据不回退。

### 黄金策机器人图标换新：浮球 / 浮窗头部 / 欢迎面板 / 消息头像 / 会话简报统一为新品牌机器人（2026-12-16，issue #9994）

- 重设计 `MibaoLogo` 为圆形品牌底（靛蓝渐变 + 细环）＋机器人头像（金色天线 / 耳罩 / 深色面罩 / 双眼 / 微笑），20~64px 小尺寸可读；自带渐变与底色、不依赖外部资源。
- 黄金策所有机器人图标统一使用它：右下角浮球（保持 40×40，去掉原 Lucide `Bot` 与渐变圆底的二次嵌套）、居中浮窗头部、最小化浮窗头部、欢迎面板、消息 AI 头像、会话简报身份区；原 🤖 emoji 退场。非黄金策页面（注册 / 设置等）的 `Bot` 图标不动。
- 判据：`MibaoLogo.test.tsx`（渐变底 / 天线 / 面罩 / 双眼 / 微笑结构）、`floating-assistant.test.tsx`（浮球 / 浮窗 / 最小化三处用 MibaoLogo 且无 🤖）、`WelcomePanel.test.ts`、`MessageList.test.tsx`、`SessionInsight.test.tsx`；`check-ui-regression.sh` 无回退。

### 所有打印单据标题去掉字距空格（2026-12-16，issue #9995）

- 报价单 / 加工单（含面料单）/ 销售单的纸面标题统一改为正常字距：去掉 `PaperDocTitle` 的 0.5em 与销售单调用处的 0.3em，单据名内部不再出现「报 价 单」式空隙；仍保持「公司名称 + 单据名」同一行、居中。
- 判据：`PaperDocTitle.test.tsx`（组件默认 `tracking-normal` / 无 em 字距）+ `paper-doc-title-guard.test.ts`（共享组件与三处调用方全量扫描，注入旧 `tracking-[…]` 必红）。

### 自定义加工费可按单位 / 数量计费，报价单与销售单逐行展示（2026-12-16，issue #9985）

- 新增订单页「加工费组合」块里的自定义加工费行改为：加工费名称、单价（元/单位）、单位（可改，默认米）、数量（默认本行用料米数，可改）；金额 = 单价 × 数量，不再固定按米数乘。非按米计费的组合（如 3 元/个 × 20 个、50 元/套 × 2 套）可直接录入。
- 名称 / 单位必填、单价 ≥ 0、数量 > 0，缺失时拦提交并逐项提示；预览、提交载荷、订单详情费用明细与打印单据统一显示单位 / 数量 / 单价 / 小计。历史订单只有 `meters` 的仍按「米」回退展示。仍只改动本单，不写租户全局「加工费组合」。
- 报价单新增「自定义加工费」逐行表（主加工费行先扣掉自定义部分，不双算）；销售单在对应商品下增加自定义加工费子行。加工单 / 面料单既有无金额版式不变。
- 判据：`orders-new-fee-preview.test.tsx`（默认米数 / 改单位数量 / 校验 / 预览=提交）、`order-fee-display.test.ts`、`OrderFeeBreakdown.test.tsx`、`QuotationDoc.test.tsx`、`SalesDoc.test.tsx`、`ProcessingFeeCalculatorTest.java`、`OrderServiceTest.java`。

### 销售单明细去掉「序号」列，把「帘种」放到第一列（2026-12-16，issue #9979）

- 销售单明细列改为 `帘种 | 货号 | 颜色 | 门幅 | 数量 | 单位 | 单价 | 金额`（8 列）；原「序号」列退场、「帘种」由门幅之后移到第一列，表头与商品行同序，加工项子行 `colSpan` 仍取列数。
- 判据：`SalesDoc.test.tsx`（列清单 / 首行逐格 / 帘种列 index 0 / 金额列 index 7）+ `test_print_media_matrix_guard.py` C5 销售单元组同步；打印介质文档与 UI-062 用例同步。

### 销售单「订货电话」改为「货运」；去掉数量口径与未采集注释文案（2026-12-16，issue #9977）

- 销售单表头第三行由「订货电话」改为「货运」：与加工单共用 `freightText(order.logisticsType, order.logisticsCompany)`（如「快递 · 顺丰速运」），两项都缺显式占位 `—`；客户电话仍在「电话」栏。
- 移除两处纸面文案（用户截图红框）：数量列上方的口径说明行（如「未发货：数量列 = 订单数量（尚无可核的实发）」）与汇总表下的「注：上期余额 / 预存抵扣 / 账户余额 本系统未采集…」注释；数量列四态取值与三个「未采集」占位本身不变，「挂不到订单行的实发明细」提示仍保留（改为独立行）。
- 判据：`SalesDoc.test.tsx`（⑮ 货运行 + ①~⑤⑧~⑫ 的移除/负向断言）；用例 UI-062 / UI-065 口径同步更新。

### 加工单列头「加工费组合」改「加工项」，并加回「帘种」置第一列（2026-12-16，issue #9988 #9989）

- 加工单（A4，两型同版式）明细列改为 `帘种 | 货号 | 颜色 | 门幅 | 加工项 | 数量 | 批号 | 备注`（8 列）：列头「加工费组合」改名「加工项」（位置、取值、加粗口径不变）；「帘种」加回并置第一列（布帘/纱帘，布料单占位 `—`）；列宽重分配（批号仍 ≥16%）。
- 判据：`ProcessingDoc.test.tsx`（8 列表头逐格 / 帘种首列与取值 / 加工项列名与加粗 / 列数不变量）+ `test_print_media_matrix_guard.py` C5 元组同步；UI-061 用例与打印介质文档同步。

### 加工单「加工费组合」改为独立列并加黑加粗（2026-12-16，issue #9986）

- 加工单（A4，两型同版式）明细列改为 `货号 | 颜色 | 门幅 | 加工费组合 | 数量 | 批号 | 备注`（7 列）：原每套块内「加工费组合」补位行退场，值移到「门幅」之后的列（仍取加工单快照 `processingItems[].name`，顿号连接、只留名称），整格加粗；缺值（存量单）该格为空，不印占位。
- 判据：`ProcessingDoc.test.tsx`（列清单 / 逐格 / 加工费组合列位置与加粗 / 缺值空 / 两型同版式 / 列数不变量）+ `test_print_media_matrix_guard.py` C5 元组同步；UI-061 用例与打印介质文档同步。

### 报价单明细把「帘种」放到第一列、「加工项」独立成列放在尺寸后（2026-12-16，issue #9981）

- 报价单（A4）明细列改为 `帘种 | 货号 | 颜色 | 门幅 | 尺寸 | 加工项 | 数量(米) | 单价(元/米) | 小计`（9 列）；原商品行下方的「加工项」子行退场，加工项移入「加工项」列（`processingPaperColumn()`：只留加工项名称，不带「各 6.3」这类数量；特殊选项同格保留；整格加粗，用户 2026-12-16 补充）；加工费行标签改跨前五列。
- 判据：`QuotationDoc.test.tsx`（9 列表头逐格列序 / 面料行逐格 / 加工项列只留名称且加粗 / 小计列 index 8）+ `processing-item-text.test.ts`（`processingPaperColumn`）；UI-053 / UI-138 用例与打印介质文档同步。销售单（三联纸）保持加工项子行不变。

### 联合打印逐张引导中可以直接用打印站打印机出纸（2026-12-16，issue #9971）

- 改前：打印预览点「联合打印」进入逐张引导后，页脚的打印站下拉/「发送」消失（`actions` 被 `batch.stage !== 'running'` 一并藏掉），只能走浏览器打印；销售单还被改成 PDF 新标签页，打印站那台打印机完全用不上。
- 改后：逐张引导中打印站入口仍在，目标位 / 纸型跟着「当前这一张」走；发送成功（dispatched）即把这一张记为已出纸，主按钮变「下一张」。销售单发送时 `mediaId` 跟随纸型选择（选 A4 就按 A4 发），打印站打印页 `/print/<token>` 的 `SalesDoc` 也收任务纸型（A4 按 A4 版面）。
- 未装打印站 / 全离线 / 无 `system:manage` 的行为不变（不占位、不打扰）。
- 判据：`PrintStationPicker.test.tsx`（`onSent`）、`order-detail.test.tsx`（联合打印逐张里发送当前这一张 + 销售单 A4 纸型）、`print-station-page.test.tsx`（sales 任务纸型）。

### 安卓 6 一体机点「首页」不再空白：/b/ H5 降到 Chrome 78 可执行（2026-12-16，issue #9969）

- 现场：车间 Android 6.0.1 一体机（Allwinner YF_XXXG / WebView Chrome 78.0.3904.62）点终端顶栏「首页」
  进入 `/b/` 工人首页时**整屏空白**。不是权限问题（裁高账号的「裁高计算」卡本来就在），
  是生产 `/b/js/app.js` 仍含 `??` 20 处、`?.` 35 处（`/b/js/695.js` 另有 `?.` 2 处）——
  ES2020 语法 Chrome 78 解析即 SyntaxError ⇒ 整包不执行 ⇒ 空白。
- 修法：`/b/` H5 的老 WebView 门禁由「WebView 83 / ES2020」降到与 `/w/` 相同的 **Chrome 78（语言级 ≈ ES2019）**：
  产物按 acorn `ecmaVersion: 2019` 逐文件判（`?.` / `??` / `??=` / `||=` / `&&=` 即红），
  解析不了的用 esbuild `target: 'chrome78'` 降级后复核；仍不合格（含降不动）⇒ 非零退出并具名。
  `String.prototype.replaceAll` 的 ES5 垫片保留，重复跑幂等。
- 判据：`frontend/bmini-app/tests/h5-chrome78-guard.test.ts`（BM-019）—— `?.`/`??` 假产物 `--check` 必红、
  降后按 ES2019 可解析且 AST 无禁用语法、干净产物逐字节不动、降完仍不合格必红。
- 还原前科：worker-h5 `/w/` 已于 #9804 降到 Chrome 78；本次把 `/b/` 拉到同一条门槛。

### 打印站界面改叫「生意管家」，空态引导顺序改对（2026-12-16，issue #9949）

- 「设置 → 打印站」副标题不再写英文旧名 `MIGAO`、也不再叫「小程序」：改成「装在带打印机的那台电脑上的
  「生意管家终端」；配对后，打印预览里可直接选它的打印机出纸」。
- 空态原来写「先在终端完成配对，再回来生成配对码」（顺序反了）：改成「先在下面点『生成配对码』，
  再到那台电脑的『生意管家终端』顶栏『打印站』里输入」。
- 打印页 3 条错误提示与加工单「无需作业单」说明里的 `MIGAO` 一并改成「生意管家」。
- 类级固化：`frontend/admin-web/scripts/user-copy-scan.mjs` 新增 R13「品牌名写成 MIGAO」，
  全量扫描命中 0；改回任一处 ⇒ 具名红。

### 观星台终端登录页的大标题改成「观星台终端」（2026-12-16，issue #9948）

- `/w/` 未登录首屏登录卡的大字标题由「工人报工」改为产品名「观星台终端」；
  `index.html` 的 `<title>` 同批，浏览器标签 / kiosk 标题栏不再与页面标题不一致。
- 副标题 / 三个字段 / 「登 录」按钮 / 登录后的「扫码报工」页一字未动。
- 小程序工人登录表单（issue #8194 的逐字同源守卫）同批改标题，两端仍逐字相等；
  新增 `/w/` 侧独立判据 `frontend/worker-h5/tests/worker-h5-login-title.test.mjs`（BM-057），
  防「两端一起改回旧标题」时 parity 仍绿。

### 手机坐席能看顾客档案、关联或新建顾客了（2026-12-16，issue #9760）

- 会话详情新增「顾客档案」栏：`new` = 新客户（未建档案），`old` = **老客户 · 姓名**（绑定后标题随之变成顾客姓名）；
- 可**关联已有顾客**（按手机号/姓名搜索候选 → 选一位绑定）或**新建顾客档案**（姓名 + 可选手机号）；
- 四个端点与 PC 工作台同一个：`GET /{id}/customer`、`GET /{id}/customer/candidates`、
  `POST /{id}/customer/bind`、`POST /{id}/customer/create`；
- 判据：`frontend/bmini-app/tests/seat-customer-profile.test.ts`（BM-076）。

### 手机坐席支持「交还智能客服」（2026-12-16，issue #9760）

- 人工会话详情头部新增「交还 AI」按钮：结束当前人工接待并交还给智能客服（端点与 PC 同一个
  `POST /api/admin/kf/sessions/{id}/return-to-ai`，参数是 KF 会话 id = `aiSessionId`）；
- 服务端 200 + `ok=false` 的失败形态会如实上屏（不把没交还成功画成成功）；
- 判据：`frontend/bmini-app/tests/seat-return-to-ai.test.ts`（BM-075）。

### 手机坐席也能用快捷回复了（2026-12-16，issue #9760）

- 会话详情输入区上方新增快捷回复条（与 PC `kf-quick-replies.ts` **逐条同源**的行业话术）；
- 点一下**填入输入框**（不直接发出，客服可再改）；
- 判据：`frontend/bmini-app/tests/seat-quick-replies.test.ts`（BM-074）逐条比对 PC 源。

### 手机坐席能看到「AI 接待中 / 企微待接入 / 企微人工」三档会话了（2026-12-16，issue #9760）

- 移动坐席页新增 AI 档会话列表（端点与 PC 工作台同一个 `GET /api/admin/kf/sessions/ai`），带三档徽标；
- 点一条进**只读对话**（`/api/admin/kf/sessions/{id}/messages`，与 PC 同一端点）：只显示消息、不渲染输入区；
- 分档口径（state 2 → 企微待接入、3 → 企微人工、其余 → AI 接待中）与 PC 逐字同源；
- 判据：`frontend/bmini-app/tests/seat-ai-band.test.ts`（BM-073）。

### 独立打印站仓归档：打印站统一用已装的「生意管家终端」（2026-12-15，issue #9871）

- 独立仓 `zhaokai-mgzn/migao-print-station` 已归档只读（原 MVP issue 关闭为 not planned），不再提供/维护独立 `MigaoPrintStation.exe` 下载。
- 「设置 → 打印站」的步骤、空态与入口说明去掉「独立打印站也可用」，统一指引：带打印机的电脑装好「生意管家终端」→ 顶栏「打印站」输入配对码。
- 服务端协议不变；真机验证仍由终端仓 `zhaokai-mgzn/migao-terminal#68` 跟踪；本仓判据：`settings-print-stations.test.tsx`。

### 打印站可以直接用已装的「生意管家终端」了，不再另发一个下载程序（2026-12-15，issue #9871）

- 带打印机的 Windows 电脑装好「生意管家终端」后，在终端顶栏「打印站」输入 MIGAO「设置 → 打印站」生成的 6 位配对码即可上线：
  自动上报本机已安装打印机、保持 SSE 长连接；收到任务后用隐藏 WebView2 打开一次性打印页，按纸型静默出纸并回报结果。
  设备 token 用 DPAPI 存本机，不落明文。
- 设置 → 打印站页面说明改为优先用「生意管家终端」（独立打印站 `MigaoPrintStation.exe` 仍可用）；服务端协议与打印预览不变。
- 客户端实现与判据在终端仓 `zhaokai-mgzn/migao-terminal#66`（`check-print-station.py` / `test_print_station_client.py`）；
  本仓判据：`settings-print-stations.test.tsx`（空态与步骤文案指向「生意管家终端」）。
- 真机出纸（指定打印机 + A4 / 241×140 / 标签纸）仍待在带打印机的 Windows 电脑上验证。

### 销售单纸面标题改为居中（2026-12-16，issue #9975）

- 销售单标题与报价单一致：**公司名称 + 销售单**居中一行；「单号 · 日期」移到标题下方居中一行。
- 共享标题组件 `PaperDocTitle` 的对齐**固定居中**，调用方 className 只覆盖字号 / 字距（不能再左对齐）。
- 判据：`PaperDocTitle.test.tsx`（传 `text-left` 仍居中）+ `SalesDoc.test.tsx`（标题居中、单号日期居中另起一行）。

### 纸面单据标题统一为「公司名称 + 单据名」（2026-12-16，issue #9972）

- 报价单 / 加工单（含面料单）/ 销售单的纸面标题：**公司名称与单据名同一行**呈现
  （改前企业名单独占一行、单据名另起一行）；公司名称缺值 ⇒ 只印单据名（不印空行、不编值）。
- 三份单据共用一份共享标题组件（`PaperDocTitle`），不再各自拼一份；**不新增 logo 图片打印**、不新增接口。
- 判据：`PaperDocTitle.test.tsx` + 三份单据单测的标题文本断言 + 类级守卫 `paper-doc-title-guard.test.ts`。

### 工人档案可以改姓名了（2026-12-15，issue #9911）

- 新增 `PUT /api/admin/workers/{id}/name`（body `{"name":"…"}`，权限沿用 `employee:create`）。
- 只改**展示名**；工号（登录键 + 历史单据外键）、岗位 / 菜单 / 工序 / 状态 / 权限一格不动；
  **不回填**已生成报工 / 计件单据里的姓名（那是已发工资凭据）。
- 校验与建档同口径：空 / 纯空白 / 超过 64 字 ⇒ 422 且零写入；值已相同 ⇒ 幂等不写库。
- **前端**：工人档案行内新增「改姓名」（弹窗只填姓名；`lib/worker-profile-api.ts` 独立文件，不涨 `api.ts` 冻结行数）。
- 员工侧本就是「点姓名 = 打开编辑弹窗」且表单已含姓名 ⇒ **无需改**。
- 判据：`WorkerAdminServiceTest` 新增 3 条（只 SET 一列 / 422 零写入 / 幂等）；`WorkerProfilesPanel` 43 passed。

### 手机坐席也能切值班状态了（2026-12-15，issue #9760）

- 商家小程序「移动坐席」页新增值班状态条：**在线 / 忙碌 / 离线**（与 PC 工作台**同一端点** `PUT /api/admin/agent-sessions/me/status`，不另造语义）。
- 乐观切换 + **失败回滚**：服务端拒绝时把界面拨回原值并上屏原因（不让界面显示「忙碌」而服务端还是「在线」）。
- 判据：`frontend/bmini-app/tests/seat-duty-status.test.ts`（BM-072）—— 端点 / body 逐字 + 失败带原因。

### 改加工项：确认卡必须说「改的是什么」，值没变就不发卡（2026-12-15，issue #9485）

- **改前**（PP-007 实测）：用户要「把打孔的描述改成顶部打孔工艺」，模型查到描述已是该值仍发确认卡；
  下一轮「确认」被读成「启用」⇒ 卡面「确认启用加工项」、`params={status: active}` —— 用户点头的对象
  不是系统将要执行的动作，写工具也从未被调用。
- **改后**：B 端 `product_skill` 补两条铁律 —— ① 确认卡的待执行动作必须逐字等于用户点名的那件事
  （部分更新：只放用户要改的字段，不得用 status 顶替）；② 目标值已相同 ⇒ 直接回答「已经是…，不需要改」，
  不进入确认流、不发卡、不调写工具。**有意不放共享层**：共享层会进 C 端 prompt，实测会把 7 个 C 端 profile 撑过长度上限。
- 判据：`tests/test_prompt_partial_update_rules.py`（踢掉任一规则 / 把规则从共享层挪走 ⇒ 红）。

### 测试域泄漏审计：5 处「生产会用到、缺省却是测试域」改成派生（2026-12-15，issue #9894）

- **改前**（与 #9884 同族的 5 处，生产都**可能真的用到**）：① 微信客服回调地址缺省 `api.migaozn.com`
  （生产缺该键 ⇒ 接入页把测试域回调**显示给客户照抄** ⇒ 顾客消息投到测试服）；② `deploy.sh` 的自愈还会
  **主动写入**这个测试域值；③ admin-web 的 `/terminal/*` 转发缺省指向 `app.migaozn.com`（生产缺该环境变量
  ⇒ 跨环境取清单/二进制）；④ CORS 兜底白名单是 `*.migaozn.com`；⑤ 租户报错文案把 `*.app.migaozn.com`
  写给生产用户看。
- **改后**：这 5 处全部**由站点域名派生**（缺省域下与改前逐字相同 ⇒ 测试环境行为不变）：回调
  `https://api.<站点域>/api/kf/callback`、`/terminal/*` 转发 `https://app.<站点域>`、CORS 兜底
  `admin/<站点域>/www.<站点域>`、报错文案去域名。
- **固化**：新增**测试域泄漏守卫** `tests/unit_ci_workflows/test_test_domain_leak_guard.py` +
  `test_domain_ledger.json` —— 运行期代码里的 `migaozn.com` 命中逐条登记（51 条 / 7 类），
  **未登记即红、已登记文件长出新命中即红、陈旧条目即红、`open` 只许减少**（现存 1 条：B 端 `/b/` 生产发布无自动腿）。
  审计文档（含线上逐面读数）见 `docs/deployment/test-domain-audit.md`。
- 判据：`test_test_domain_leak_guard.py`（5 条，注入式红证 5 组）、`KfCallbackUrlConfigTest`（Spring 真解析占位符）。

### 印刷品二维码指向站点域名：生产不再把码印成测试域（2026-12-15，issue #9884）

- **改前**：水洗唛 / 加工单纸 / 入库标签上的二维码基域，取 admin-api 的 `migao.worker.short-link-base-url`
  **内联缺省值** `https://app.migaozn.com`（测试域），而 `application.yml` 没有这个键、部署面 0 处覆盖
  ⇒ 生产（cytda.com）打出来的纸全部指向测试服务器；工人扫码落到测试库里不存在的短码
  （404 空体、无 Content-Type）⇒ 微信 iOS 弹「下载：(null)」。
- **改后**：基域由站点域名派生（`application.yml` 的 `migao.public-domain` ← 部署期 `MIGAO_PUBLIC_DOMAIN`
  ← `/opt/migao-deploy/.env.site`）⇒ 生产 = `https://app.cytda.com`，测试仍 = `https://app.migaozn.com`
  （缺省值逐字不变，测试环境行为与改前一致）。部署期新增 **fail-closed 断言**：
  `docker compose config` 求值后 admin-api 容器拿到的域名与站点域名不一致 ⇒ **在起容器之前中止部署**
  （纸一旦印出去不可重印，宁可不上线）；蓝绿预验证容器（`admin-api-green`）同键同值。
- **已印出去的纸**（测试域）不因本改动重生：那一跳需要测试域把**自己不认识的短码**转发到生产，
  属跨环境行为、且验证需要一条真实生产短码 —— 另行跟踪（见 issue #9884 的「遗留」节）。
- 判据：`tests/unit_ci_workflows/test_printed_code_domain_follows_site.py`（YAML 派生 / compose 接线 /
  断言体**抽块真跑**三态 `0/1/3` / 接线位置在 `compose up` 之前 / 类级守卫）、
  `backend/admin-api/src/test/java/com/migao/admin/config/PrintedCodeBaseUrlConfigTest.java`
  （`StandardEnvironment` + `YamlPropertySourceLoader` 真解析占位符）。

### 发货单生成后自动给订单客户发告知短信（含物流单号 + 订单摘要；仅生产开启）（2026-12-15，issue #9889）

- **改后**：发货单落成（工人发货 / 商家发货**两条路**）后，给订单上的客户手机号发一条告知短信，
  内容用阿里云模板：订单号 + 承运商 + **物流单号** + **订单摘要**（首个商品名、项数、金额；≤35 字）。
- **只在生产开启**：开关缺省关闭（`SHIPMENT_NOTICE_SMS_ENABLED`，缺省 `false`）—— 测试 / 本地环境
  没接短信服务，不配置就**一条都不发、也不调用任何外部接口**，行为与改前逐字相同。
  生产需同时配 `SHIPMENT_NOTICE_SMS_TEMPLATE_CODE`（**一条通用「订单进度通知」模板**，当前用于发货，
  将来的签收 / 售后等通知**复用它、不再另报模板**；**与登录验证码模板不是同一个**，需先在阿里云控制台报备）。两种「没发」分开留痕（口径与实现一致，issue #9895）：**缺模板码 / 客户手机号缺失或非法
  ⇒ 跳过**（`INCIDENT_SHIPMENT_NOTICE_SMS_SKIPPED`，WARN）；**阿里云凭据没配全 / 平台报错 / 网络异常
  ⇒ 失败**（`INCIDENT_SHIPMENT_NOTICE_SMS_FAILED`，ERROR + 堆栈，生产配错必须显眼）。
  「无需物流」（`shippingMethod=none`，无运单号）的发货单不发短信，但留
  `SHIPMENT_NOTICE_SKIPPED_NO_TRACKING_NO`（INFO）—— 不留静默黑洞。
- **不影响发货**：短信在**事务提交之后**才发（回滚 ⇒ 零短信），且短信失败只留
  `INCIDENT_SHIPMENT_NOTICE_SMS_FAILED` 痕迹，发货照旧成功；客户手机号缺失 / 非法 ⇒ 跳过（不猜号码）。
- 判据：`ShipmentNoticeNotifierTest`（18 条：缺省关闭 / 恰好一条且变量逐值一致（**精确串**）/ 失败不冒泡 /
  手机号缺失非法跳过 / **行为面「未提交不发、commit 后才发、回滚零短信、无事务仍发」** / 两条发货路各触发 /
  摘要口径与 35 字截断 / 金额缺失不填 0 / 无需物流留痕 / 事件 toString 不泄露手机号）、
  `SmsServiceTest`（发送实现共用后仍全绿）。

### 客服岗位可以「确认收款」了：订单收款的权限门槛不再拦住客服（2026-12-15，issue #9893）

- **改前**：`PUT /api/admin/orders/{id}/payment`（确认收款 / 确认付款）自 issue #5246 起要求写码
  `order:update`，而该码只授给管理员（`*`）与运营 ⇒ **客服**点「收款」一律 403「没有权限执行此操作」
  （生产现场 kefu5 的报障；同岗位已能退款 `order:refund` ⇒「能退款、不能确认收款」的不对称）。
- **改后**：客服岗位默认权限补 `order:update`（人类 2026-12-15 裁定 B：确认收款 = 客服本职）——
  新租户由注册种子生效，存量租户由幂等迁移 `V238` 回填；运营 / 管理员照旧，销售 / 财务 / 商品管理员 /
  知识编辑 / 质检员**不补**。确认收款之外，客服同时获得订单的其它写动作（改状态 / 取消 / 改备注 / 改物流 /
  改跟进 / 改内容 / 删单 / 催单 / 取号）—— 这是本裁定接受的代价（`order:update` 是一个码，不按按钮拆分）。
- ⚠️ **员工级权限快照不自动跟随**（设计如此：快照 = 最终权限）：若该客服账号在「员工管理」页保存过权限快照，
  需在员工管理页勾上「订单操作（`order:update`）」再保存一次；岗位默认权限只影响新员工与无快照的历史账号。
- 判据：`tests/unit_ci_workflows/test_position_default_permissions.py`（四处真值源逐值一致 + 注入式红证；
  ④ 由「只读 V145」升级为**整条迁移链累计**，未来回填迁移自动在射程内）、
  `tests/unit_ci_workflows/test_agent_permission_parity.py` 的 `AUTHORIZATION_CENSUS['order:update']`（授权变更
  census：逐条交代因此打开的 12 个端点 + 1 个 Agent 工具）、`tests/unit_ci_workflows/test_rbac_migration_convergence.py`
  （清单 ⇄ 迁移链累计收敛 + P5 差集现取读数）、`backend/admin-api/src/test/java/com/migao/admin/service/RoleServiceTest.java`
  （回退路径逐码点名）。

### 销售单打印纸型可选：针式连续纸 241×140（默认）/ A4，切换后成为新默认（2026-12-15，issue #9868）

- **改前**：销售单固定按针式连续纸 241×140 出 PDF，客户想打 A4 没有入口。
- **改后**：销售单打印预览里多一排「纸型」选择：**针式连续纸 241×140**（默认）/ **A4**，随时可切换；
  **切换后即成为新的默认**（记在本机浏览器，下次打开沿用；读不到/坏值回落 241×140）。选 A4 时预览纸框
  （210×297mm）、预览里的销售单版式、PDF 纸张尺寸（`MediaBox 595.28×841.89`）一起跟着变，仍走 PDF 通道
  （不带 Chrome 页眉页脚）；切回 241×140 即 `683.15×396.85`。其它单据（报价单 / 加工单 / 水洗唛）不受影响。
- 判据：`frontend/admin-web/tests/unit/pages/order-detail.test.tsx`（切纸型五处同步 + 记住为默认 + 坏值回落 +
  联合打印）、`tests/unit/components/PrintDocPreview.test.tsx`、`tests/unit/lib/sales-print-media.test.ts`、
  `tests/unit/lib/pdf-print.test.ts`（A4 MediaBox）、`tests/e2e/specs/orders/print-preview.spec.ts` ①-4（真 Chrome）、
  `tests/unit_ci_workflows/test_sales_print_media_choice.py`（类级守卫 + 注入式红证）。

### 工序单价：「有工序、没单价格」可以就地「补上单价行」了（2026-12-15，issue #9845）

- **改前**：工序库里有这道工序、但没有任何单价行（实测「配料」）⇒ 抽屉里唯一出路是「删除这道工序」再重建，
  分组 / 单位 / 适用条件全得重配。
- **改后**：抽屉出现「补上单价行」（仅当该工序没有任何单价行时）⇒ 调 `POST /api/admin/production/operation-positions`
  写一行 `position='通用'`、`unit_price=null`（未定价 ≠ 0 元）；原工序名 / 分组 / 单位 / 适用条件不动；
  成功后列表重读，单价列从「不可用」变「未定价」，商家就地补价。同一 (租户, 逻辑名) 已有未删行 / 工序库里没这道工序
  ⇒ 422（一行不落库）。
- 判据：`ProductionOperationPositionCommandServiceTest`（补行 / 重复 422 / 无工序 422 / 未知键 422）+
  `OperationPricePanel.test.tsx`（无单价格出现入口、已有单价格不出现 / 点它调创建接口）。

### 微信客服语音：AMR 源格式给对 + 转写口径落文（2026-12-15，issue #9557）

- **改前**：`asr.py` 的格式推断只认 webm / wav / mp3，微信客服的 `audio/amr`（`voice.amr`）落到默认 `wav`
  ⇒ `_convert_to_wav` 拿 `.wav` 后缀写 AMR 字节，靠 ffmpeg 内容探测兜底（脆）；
  语音转写的留存 / 第三方 / 计费口径没有落文。
- **改后**：`_get_audio_format` 识别 `audio/amr` / `.amr` ⇒ 源格式 `amr`（8000Hz）后再转 16k mono wav；
  设计文档补「语音转写口径」：原音频原格式归档、转写文本作为入站消息正文入库、音频上传第三方按分钟计费、
  失败降级 / 断路器口径。
- 判据：`test_asr.py::TestGetAudioFormat::test_amr_from_content_type` / `test_amr_from_filename`。

### 识图：图上备注落订单备注 + 房间前缀留在行备注（2026-12-15，issue #9688 D-3 / D-4）

- **改前**：① 图上写明的整单备注（如「备注：周末送货」）没有任何字段面 ⇒ 模型读了也落不了；
  ② 多行单建出的订单行只用商品名，图上原文（如「客厅 星空全遮光窗帘」）的房间前缀丢失。
- **改后**：① 订单识别字段表新增「备注」格（只抄图上写明的）⇒ 预填时以 `[图片识别] 备注：…`
  追加进订单备注，不覆盖商家已写内容；② 图上原文与所选商品名不同时，把原文
  （`图上：客厅 星空全遮光窗帘`）留在该行的部位备注里。
- 判据：`test_targets.py` / `test_recognizer.py`（字段表 + 整格留空）、`image-recognize.test.ts`
  （字段表与前端消费键集）、`order-line-match.test.ts`（`originalLineRemarkOf` 纯函数）。

### 选品面板显示行级宽高 + 已填格不再带「图片未给出」占位理由（2026-12-15，issue #9688 D-2 / D-6）

- **改前**：① 选品面板每行只有「名称 / 数量」，帘宽帘高要建行后才看得到（商家选品时无法核对）；
  ② 深通道填充计划里，已填值的格子仍留着兜底理由「图片未给出该字段」（抄/猜的原始证据自相矛盾）。
- **改后**：① 面板逐行显示「帘宽 / 帘高」（没写就都不显示，不编数）；
  ② 填了值（抄的或解读的）一律把占位理由清掉 —— `value` 非空 ⇔ `reason` 为空。
- 判据：`OrderLinePicker.test.tsx`（#9688 D-6：有宽高显示 / 无宽高不显示）+
  `test_vision/test_deep_channel.py`（有值格 `reason` 必空）。

### 域标签「工序与部位单价」改为「工序单价」（2026-12-15，issue #9840）

- **改前**：左栏域标签承诺了页面上不存在的东西 —— 部位维在价目层早已退场（#4886 / #4937 / #4951 + V102），
  页面里没有任何部位设置；用户 2026-12-14 逐字评价这一屏「极其难用，逻辑混乱」。
- **改后**：域标签、4 个后端服务的指路文案、前端上屏文案（注册页 / 工人档案 / 计件未定价 / 工序单价面板）、
  用例话术一次改齐为「工序单价」；深链 `?domain=operation-prices` 不变（旧链接照旧打开同一页）；
  旧名只保留在 CHANGELOG 与历史用例记录里。
- 判据：`tests/unit_ci_workflows/test_removed_page_pointer_targets.py`（逐域正控：4 个服务逐字读到新名 +
  注入对照）、`frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts`（扫描面零命中）、
  `UnpricedNotice.test.tsx` / `OperationPricePanel.test.tsx`（上屏文案）。

### 算料口径「上下卷边」的默认值改为 0.03 米（2026-12-15，issue #9861）

- 用户 2026-12-15 裁定「上下卷边的默认值改成0.03」：此前默认值一直是 **0.3 米（30cm）**（引擎常量
  `HEM_MARGIN` + 库列默认），而门店实际口径是 3cm ⇒ **没有配置行的租户**（走引擎默认）与**新建的配置行**
  （走列默认）都按 30cm 算，每幅长多算 0.27 米（涉钱）。
- 现在引擎默认值与列默认值都改成 **0.03 米**；迁移 `V237` 把**仍逐字等于旧默认值 0.3** 的存量化算配置
  一并跟到 0.03（带旧值谓词 ⇒ `0.25` / `0` 这类**别的**值一字不动）。⚠️ **照实说清一处**：`0.3` 也是改前
  **唯一可取值** ⇒ 库里 `= 0.3` 的行**分不清**「没改过」与「显式要 30cm」，这类行会被一并改到 0.03；
  确实需要 30cm 的商家在「算料口径」页改回即可（自动保存 + `tenant_param_audits` 留痕）。**几何后果**照实登记：
  2.7m 窗 + 2.8m 门幅不再「超限」⇒ 走定高买宽（米数变少）；需要 30cm 卷边的商家在「算料口径」页改回即可
  （自动保存 + 审计留痕）。
- 顺带修一处漏传：`build_quote` 的「定高用料 T」支此前**没把租户配置传进** `calculate_fabric_meters`
  ⇒ 商家改过的卷边在那条路径上静默不生效（旧默认值恰好也是 0.3，所以一直看不出来）。
- 判据：`tests/unit_ci_workflows/test_craft_calc_default_value_chain.py`（引擎默认值 ⇄ 迁移链尾逐值同源、
  真库只回填旧默认值、两遍幂等）+ `test_hem_margin_config.py` 判据 8（3cm 的几何边界 + `build_quote` 透传）。

### 删除工序时把引用它的「适用条件」一并删掉，不再被规则卡住（2026-12-14，issue #9847）

- 用户 2026-12-14 截图报障「点击删除无法成功删除」：删除「上车布」时被活跃规则「韩褶 → 上车布」拦住，
  弹窗只让「先删或改那条规则」，而这种条件挂在别的工序上、界面里没有就地改的入口。
- 现在「删除工序」统一走一键端点：同一事务里把价目行设为不做/清理、把**目标或锚点指向它**的活跃适用条件
  一并软删，再软删工序；弹窗逐条列出将被删掉的条件（响应 `deleted_rules` 如实报数）。**活跃路线主线**仍是
  硬护栏（涉及车间顺序，必须先改主线）；普通 `DELETE /operations/{id}` 的严格护栏不变。
- 判据：`ProductionOperationDeleteGuardTest`（一键删规则 / 主线仍拦且规则不删）+
  `production-routings.test.tsx`（#9847 弹窗列出引用它的条件并走一键端点）。

### 下单页「改工艺参数」收起态补上展开引导（chevron + 摘要可点）（2026-12-14，issue #9842）

- 用户 2026-12-14 截图反馈：「这里要不要有个折叠/打开的引导之类，强化一下可以折叠/打开，不然用户不知道可以点击」。
  改前收起态只有描边按钮 + 高亮摘要块，没有任何折叠/展开暗示，摘要块看起来像只读标签。
- 现在按钮**前置 chevron**（收起 `›` / 展开 `⌄`，与向导步骤 / 商品卡组头同一套 `lucide` 图标）；
  高亮摘要块改成**同义的展开按钮**（hover 有反馈、点击即展开、带「点击展开，可修改…」提示），
  展开后仍是同一块表单、不重复渲染摘要。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-layout.test.tsx` 判据 30（删 chevron /
  摘要退回 `div` ⇒ 红）；characterization golden 同批重录（diff 只有新增 chevron 与该块 HTML）。

### 新增订单页可给本单手工添加加工费组合（2026-12-14，issue #9835）

- 新增订单页「加工费组合」块新增「添加工费组合」：填**组合名称**（用户自填、必填）+ **单价**（元/米，≥0），
  金额 = 单价 × 本行加工费米数，**叠加**在既有组合费之上（不替换既有匹配组合）；组合未匹配 / 未定价 /
  未勾加工项的行也能加。
- **作用域只在当前订单**：随建单写进该行 `processingInfo.processingFeeManualRows`（落库 detail
  `manual_fee_rows` / `manual_fee_total`），不写租户全局「加工费组合」配置；既有「改本单单价」的回写行为不变。
- 订单详情「费用明细」逐行显示手工组合的名称 + 算式/金额；下单页可增 / 改 / 删，名称或单价不合法会拦提交并就地提示。
- 判据：`ProcessingFeeCalculatorTest`、`OrderServiceTest`（含同步函数对手工行零 upsert 的判据）、
  `orders-new-fee-preview.test.tsx`、`OrderFeeBreakdown.test.tsx`、`order-fee-display.test.ts`。

### 下单页「加工费组合」单价只显示一个「¥」（2026-12-14，issue #9835）

- 用户 2026-12-14 截图报障「加工费组合单价多个人民币符号」：`formatAmount()` 已带币符，读态又补了一个 `¥`
  ⇒ 屏上「¥¥8.89/米」。现在直接使用格式化结果，显示「¥8.89/米」。
- 判据：`orders-new-fee-preview.test.tsx` 由**子串**断言改成**逐字**断言（`¥¥10.00/米` 也包含 `¥10.00/米`，
  旧断言拦不住），下单页 characterization golden 同批重录（diff 只有 `¥¥` → `¥`）。

### 工人档案可绑定多道工序：扫一次码只在自己的工序里选（2026-12-14，issue #9822）

- 反向 #7749 的「一个工人对应一个工序」（产品口径变更）：`users.worker_operations`（JSONB 数组，迁移 V235）
  取代单值 `worker_operation`，存量值回填成单元素数组后**删除旧列**（避免双源漂移）。
- 扫码三态：**不设工序** = 与改前逐字相同（系统推断 + 工序选择器）；**恰好一道** = 自动选中、直接报工
  （不出选择器）；**多道** = 系统不猜，候选只含他绑定的那几道、由工人在屏上选；显式选到集合外的工序
  ⇒ 422 明确拒绝（不静默改报 —— 计件会记错人），多道都有活而没选就报工 ⇒ 422（选之前不记账）。
- 商家端「工人档案」：新建 / 改绑改为**多选**（选项仍来自服务端工序目录），列表按勾选顺序显示
  「韩褶 / 打孔」，不设工序显示「-」；写面逐项 trim + 去重、每项必须在本租户活跃工序库里、
  最多 10 道（超出 422 + 逐条理由，不静默截断）。旧单值 `workerOperation` 请求仍兼容（归一成单元素数组）。
- 工人端（小程序报工页 + 兼容期 `/w/`）：绑多道时显示「你的工序：A / B」与**限定在自己工序集合内**的
  选择器；恰好一道 / 不设工序保持改前行为（选项来源与服务端同一份判据，前端不切字符串做授权判断）。
- 判据：`WorkerAdminServiceTest` / `AdminWorkerControllerTest` / `ProductionScanServiceTest` /
  `ProductionScanCompleteServiceTest` / `ProductionReworkServiceTest` / `WorkerProfileControllerTest` /
  `WorkerOperationsTest`（后端）、`WorkerProfilesPanel.test.tsx`、`worker-h5-worker-operation.test.mjs`、
  `worker-report-page.test.tsx`；行为用例 `PG-096` 按新口径追加判据（既有单值断言全保留 = 「恰好 1 道」）。
- 接受缺口：V235 回滚只能取数组首项 ⇒ **多值会丢**；重启条件写在迁移注释里。

> **后续条目继续在本文件 `## [Unreleased]

### 整卷下单每卷米数从库存批次带出（2027-01-02，issue #11080）

- 商品级 `roll_length_m` 为空时，整卷下单从该商品 / SKU 的可用库存批次（`stock_batches.roll_length_m`，FIFO）自动带出「每卷米数」，并按「数量 = 卷数 × 每卷米数」联动。
- 商品已有卷长时仍优先商品卷长；用户手改后的值不被批次回落覆盖；没有可用批次时保持空，不编造。
- 批次余量读面 `BatchStockViews.BatchRemaining` 新增 `rollLengthM`（旧构造保持兼容）。
- 判据：`StockBatchConsumptionServiceTest` 余量读面 + `orders-new-roll-selling.test.tsx` 判据 6。

### 新增订单费用明细：收款方式 / 优惠金额 / 实收款改为左右排列（2027-01-01，issue #11015）

- 「费用明细」展开面板里的收款方式、优惠金额、实收款三行改为与上方「订单金额」一致的左右排：左标签固定宽、右控件固定宽，金额输入右对齐等宽数字；窄屏（< sm）回退上下排。
- 提示文案保留在右侧控件列下方（右对齐），收款方式锁定态同样左右排；收款方式 / 优惠 / 实收款联动逻辑不变。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-fee-detail.test.tsx`（R3 左右排断言）、`frontend/admin-web/tests/unit/components/PaymentMethodField.test.tsx`（⑦ inline 形态）。

### 工人报工页绑定标记「我的工序」改为「我的报工」（2026-12-20，issue #10258）

- 小程序报工页「本套工序」列表中，绑定工人那道工序的标记由「我的工序」改为「我的报工」；标记规则不变（仍由工人档案绑定工序决定，未绑定的道不显示）。
- 判据：`frontend/bmini-app/tests/worker-report-page.test.tsx`（新文案 + 旧文案不得出现）、`tests/e2e/specs/bmini/bmini-worker-scan-report.spec.ts`。

### 报工页「本套工序」增加报工时间、报工人完整显示并按报工时间排列（2026-12-20，issue #10247）

- 工人报工页（小程序 + 终端 H5）的「本套工序」每道工序显示**报工时间**（最近一次正常报工的时刻，格式 `YYYY-MM-DD HH:mm`；未报工不显示），后端 `set_overview.operations[]` 追加 `reported_at`（只取 `normal` 报工；无报工为 null）。
- **报工人不再折叠**：报工人与报工时间放在工序行下方整行显示，名字多时换行显示全部（不再用省略号截断）。
- 每个部位内的工序按报工时间升序排列（早报的在前、未报工排最后，同时间保持原序）；有报工的部位按最早报工时间排在前面（无报工的部位维持原序）。排序在服务端同一份聚合里做，小程序与终端 H5 口径一致。

### 打印站打印报价单不再丢右上角收款码：打印页接入短时效会话并等码就绪（2026-12-16，issue #9983）

- 现象（2026-12-16 用户照片）：打印预览里的报价单能看到收款码，打印站出纸后右上角整块消失。
- 根因：打印页把一次性 token 换来的 300 秒短时效 `accessToken` 只用于本页 `fetch`，没写进 axios 读取的登录态 ⇒ 收款码请求（`GET /api/admin/settings/payment-qrcodes`）无 Authorization ⇒ 401 被 hook 按「无码」处理；另外就绪信号不等码取回 / 图片加载，PrintAsync 会截到尚未出码的纸面。
- 修法：解析到 token 后写入 auth store 再取单据数据；`__MIGAO_PRINT_READY__` 在报价单收款码 Promise 落地、图片加载完、字体就绪后再置位（取码 / 图片等待各有超时兜底）。
- 口径不变：没有按订单收款状态隐藏收款码；唯一条件仍是企业配置了 imageUrl 且客户端取码成功（取不到整块不出现、不画假码）。
- 判据：`frontend/admin-web/tests/unit/pages/print-station-page.test.tsx`（ST-021）断言打印页加载后 store 带短时效 token；新增红证「收款码 Promise 未落地前不得置就绪」。

### 打印站打印页不再整页空白：容器补上 `print-doc`，打印媒体下不再被隔离规则藏掉（2026-12-16，issue #9952）

- 现象（2026-12-16 测试环境真机）：水洗唛任务服务端/终端都 `succeeded`，纸面**整页空白**。
- 根因：各单据组件用 `@media print { body > *:not(.print-doc) { display: none !important } }` 做打印隔离，
  而 `/print/<token>` 把单据嵌在一个**没有** `print-doc` 的容器里 ⇒ 打印媒体下容器被藏掉，单据本身 `display:block` 也没用。
  影响面是**全部**单据目标（报价单 / 销售单 / 加工单 / 水洗唛），不是水洗唛独有。
- 修法：打印页容器补共享标记类 `print-doc`（与各单据组件注释约定的口径一致）。
- 判据：`frontend/admin-web/tests/unit/pages/print-station-page.test.tsx`（ST-021）覆盖四种 docTarget；
  去掉 `print-doc` ⇒ 单测红；Playwright print 媒体下改前 `body.scrollHeight=0`、改后正文完整渲染。


### 测试域可把「本库没有、形态合法」的已印短码 302 到生产（2026-12-16，issue #9888）

- 新增配置 `migao.worker.printed-code-fallback-origin`（env `PRINTED_CODE_FALLBACK_ORIGIN`，空 = 关闭，生产不配）。
  **只在测试机**配成 `https://app.cytda.com`：`GET /s|o|i/{短码}` 在本库查不到、但短码形态合法时，302 到
  `{fallback}{s|o|i}/{归一化短码}` —— 已缝在布上的旧水洗唛 / 加工单纸 / 入库标签（主机是 `app.migaozn.com`）可落到生产。
- 不变量：未配置 / 短码形态不合法 ⇒ 维持 404；已撤销（token 置 NULL）⇒ 仍 410，不转发；`/s/{短码}/json` 不转发；
  短码形态判定与归一化仍只有 `WorkerShortLinkService#normalize` 一份（类级守卫）。
- 判据：三个短链控制器测试新增兜底正反例 + `test_public_code_spaces_are_disjoint.py` 的复用守卫；
  测试机需在 `.env.admin-api` 加 `PRINTED_CODE_FALLBACK_ORIGIN=https://app.cytda.com` 后生效。
- 未闭环：真机需拿一条已缝出去的真实生产短码在测试域扫，确认落到 `app.cytda.com` 报工页（或该码已撤销的 410）。

### 租户子域解析按站点域名派生，不再写死测试域（2026-12-16，issue #9892）

- `TenantDomainResolver` 的 Host 子域名正则由 `migao.public-domain`（部署期 `MIGAO_PUBLIC_DOMAIN`）派生：生产生成 `^(\d+)\.app\.cytda\.com$`、测试仍为 `^(\d+)\.app\.migaozn\.com$`（不带该变量时行为逐字不变）；`X-Tenant-Id` 优先级不变。
- 判据：`TenantDomainResolverTest`（生产域命中 / 生产域下测试域不命中）+ 测试域泄漏守卫补「Java 主代码里正则转义点形态」（`migaozn\.com`）也不许未登记出现。
- 生产侧仍需运维动作：`*.app.<站点域>` 的通配 DNS / 证书 / nginx server_name 覆盖（`#9892` 的外部输入项）。

### 生意管家打印站：设置 → 打印站 + 打印预览可把单据发给在线打印站静默出纸（2026-12-15，issue #9871）

- **打印预览**：新增可选增强「打印站打印」——列出**在线**打印站的打印机（打印机名 · 打印站名），选中点「发送」→ 服务器沿 SSE 长连接推给那台电脑上的打印站，由它静默出纸；**没有打印站 / 全离线不占位**；原来的「打印」按钮（`window.print()` 系统对话框）完全不动，未装打印站的门店零变化。
- **设置 → 打印站**（`/settings/print-stations`，权限 `system:manage`，入口在「企业信息」域）：生成 6 位一次性配对码（10 分钟）、看已配对打印站（在线态 / 本机打印机 / 版本）、撤销（软删 + 断 SSE 长连接）。
- **服务端**：`print_stations` / `print_station_pair_codes` / `print_station_jobs`（V239 / V240）；设备 token（库里只存 SHA-256）、配对码一次消费、任务状态机（pending → dispatched → printing → succeeded/failed）、一次性打印页 token（10 分钟、只存哈希）+ `/print/<token>` 打印页（复用现有 *Doc 组件与 print-media.json）。
- 客户端在独立仓 `zhaokai-mgzn/migao-print-station`（Windows 托盘 + WebView2 `PrintAsync`）。
- 判据：`PrintStation*Test` / `print-station-page.test.tsx` / `PrintStationPicker.test.tsx` / `settings-print-stations.test.tsx`。
- 修复（2026-12-15 真机联调）：打印页取数改用 `NEXT_PUBLIC_API_BASE_URL` 拼绝对地址 —— 页面在 `merchant.<域>` 而 `/api/**` 在 `api.<域>`，相对路径被 Next 接走（回 HTML 404），页面只会显示「打印链接无效或已过期」；新增判据见 `print-station-page.test.tsx` 的「后端地址前缀」组。

### 工序单价一屏一张表：一道工序一行，单位可见、未定价可点筛选、残留行能清理（2026-12-14，issue #9837）

- 用户 2026-12-14 晚（逐字）：「这个功能极其难用，需要重构一下，逻辑混乱」+「保留有用的，移除无用的，
  让功能简单好用，容易理解」；当日三张线上单（#9825 / #9826 / #9830）都落在这一屏。
- **表结构**（`OperationPricePanel`）：`工序 | 单价 | 单位 | 操作` 四列可扫读 —— 改前是
  「工序 | 单价 | 分组 · 单位 · 操作」（三件事挤一列，单位要进抽屉才看得到；行内还重复分组）。
  分组仍是可折叠段（35 道工序要能扫），只是不再在每行重复。
- **死数字变筛选**：顶部「未定价 N 项」改成可点的 `全部 / 未定价 / 已停用` 三个计数筛选
  （客户提过「知道有 1 项没定价，但找不到是哪一项」）。
- **文案收口**：去掉「价目行 / 变体 / 关联 / 矩阵 / 未分组」等内部词；「无价目行」→「不可用」；
  三行「收顾客的钱不在这里」的会计说明压成一句；行尾入口「管理▸」→「设置」。
- **残留价目行有出口**（issue #9830）：工序已从工序库删除、只剩单价行时，行上显式标「工序已删除」，
  抽屉按真实状态说话（不再说「在工序库里有这一行」）并给出「清理这条单价行」——
  写面 `DELETE /api/admin/production/operation-positions/{id}` 自带护栏：仍能解析到工序
  （**含已停用**）⇒ 422 + 可行动 hint，一行都不落库。
- 判据：`OperationPricePanel.test.tsx`（⑦ 四列 / ⑧ 未定价筛选 / ⑨ 残留行清理）+
  `ProductionOperationPositionCommandServiceTest`（孤儿可软删 / 活跃与停用一律 422 / 404 三态）。
- 有意不改：左栏域标签「工序与部位单价」保持原样（改名会波及 agent 用例与巡检话术的指路文案，
  单列收口单跟进）；本单只让**页面内容**这一侧说真话。

### 工序停用后显式标「已停用」，抽屉能认出它并支持启用/删除（2026-12-14，issue #9825）

- 用户 2026-12-14 钉钉：停用一道工序后「分不清是否已经停用」；随后指出抽屉里的提示不对、「不应该限制」。
- **根因**：工序目录读面只返回活跃工序，响应也没有 `status`；而价目行不随停用消失 ⇒ 表格里那一行照旧，
  抽屉却找不到目标行，点删除会误报「在工序库里查不到对应的工序行」，停用/删除按钮也一起被禁。
- **改后**：商家管理面用 `GET /operations-catalog?include_disabled=true` 取回停用行（每项带 `status`）；
  表格该行显式标「已停用」（并整行淡化），抽屉显示停用状态、提供「启用」，删除可用且不再误报「查不到」；
  没有价目行的停用工序也会留在表里，不会停用后就消失。**默认读面仍是只读活跃行**，工人端/Agent/路线判据不变。
- 判据：`ProductionOperationQueryServiceTest#catalogCanIncludeDisabledOperationsWithStatus`、
  `ProductionControllerTest#operationsCatalogCanIncludeDisabled`、
  `frontend/admin-web/tests/unit/components/OperationPricePanel.test.tsx` 的「停用工序…」与「include_disabled=true」。

### 新建/修改工人：勾「质检」「返工记录」不再必被拒绝 —— 基础菜单自动收到上限内，拒绝理由逐条上屏（2026-12-14，issue #9823）

- 现场（线上，2026-12-14）：新建工人时不动默认菜单、只加勾「质检」或「返工记录」，创建必报错；商家连点 4 次，
  4 次提交的菜单完全一样、都是 11 项，而每位工人首屏上限是 3 项。根因 = 页面把「没改过的默认菜单（9 项全开）」
  当成「显式勾了 9 项」一起提交（9 + 1 = 10，两项能力页则 11），不是商家操作错。
- **改后**：勾能力页的那一刻，基础菜单按页面顺序自动收到「上限 − 已勾能力页数」，勾选框当场变化并说明取消了哪几项；
  「默认页面」在能力页占名额时只回填剩余名额；「已选 N 项（上限 3 项）」随时可见。建号、改菜单、列表行
  「开/关能力页」三条路径同一口径（收敛规则只在 `frontend/admin-web/src/lib/worker-pages.ts` 一处）。
- **被拒时看得懂**：服务端拒绝理由逐条常驻弹窗（「最多 3 项…你填了 11 项…」），页面名显示中文而不是内部键；
  弹窗不关、已填内容与勾选不丢。
- **不变**：不设岗位且不改菜单的工人仍是「默认页面」（默认全开，存量零变化）；工人端菜单仍只决定入口显隐，
  不是后台权限；后端规则与 `users.worker_pages` 存储形态零改动，不做数据回填。

### 新增员工：手机号改为选填，登录仍靠「用户名 + 初始密码」（2026-12-14，issue #9820）

- 用户 2026-12-14 逐字：「新增员工时手机号要改成选填，不能必填」。员工管理弹窗标签「手机号 *」改「手机号（选填）」，
  留空可直接创建；手机号落库为 NULL（不是空串），列表里未填的显示「-」。
- **登录不受影响**：员工登录本来就靠「用户名@企业编码 + 密码」（#5485），手机号只是档案/通知字段；
  但「手机号与用户名都为空」的账号永远登不进来 ⇒ API 直连建号时 422 并点名两条登录标识。
- **同批修一处会被放大的隐患**：管理员「重置密码」的默认口令取手机号后 6 位 ⇒ 无手机号员工原本会 NPE（500）；
  现在明确 422「该员工未填写手机号…请直接指定新的初始密码」（页面重置本就直接填新密码，不受影响）。
- 判据：`AdminUserControllerTest`（不传 phone ⇒ 200 且 phone=null；都空 ⇒ 422 未落库）、
  `UserServiceTest`（phone=null 跳过唯一性查询 + 落 NULL；无手机号重置密码 ⇒ VALIDATION_ERROR 且不改库）、
  `frontend/admin-web/tests/unit/pages/employees.test.tsx`（留空可创建 + 列表「-」+ 标签「（选填）」）。
- 未纳入：`ai-agent` 的 `employee_manage(create)` 仍要求 phone（工具面没有 username 入参，放开会造出无登录标识的账号）。

### 官网在老浏览器（手持机 Chrome 56）上的样式兜底：导航栏不再透明、卡片不再粘连（2026-12-14，issue #9810）

- 现场（真机 Qbao_h2 / Android 11 / Chrome 56）：下载按钮已能看见（#9805），但**样式是花的** ——
  导航栏全透明（正文透出来、logo 压着正文）、卡片没有间距、导航项挤在一起。
- 根因（线上样式表现数）：`rgb(… / 0.8)` 斜杠透明度 **210 处**（Chrome 65+）、`display: grid` 1 处（57+）、
  flex `gap` 38 处（84+）—— 老引擎在解析阶段整条丢弃。
- **改后**：`globals.css` 加三组 `@supports not (…)` **能力探测**兜底（实底色导航栏 / 卡片改块级补纵向间距 /
  导航项与 chips 用 margin 补间距），作用域限官网 `.corporate`；现代浏览器与后台页面一行都不受影响。
  口径 = **只保「看得清、点得着」**，不做像素级还原（终端机型千奇百怪，不能要求客户升级浏览器）。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-legacy-css-fallback.test.ts`（三组兜底在位 + 全部挂在
  `.corporate` 下 + 根节点 `corporate` 类在位，改名即红）。

### 官网下载页：下载按钮改为服务端直出，老浏览器也能看见并下载（2026-12-14，issue #9805）

- 现场（商米 Qbao_h2 / Android 11 / Chrome 56.0.2924.87）：`https://cytda.com/download` 两个下载按钮**都不渲染**，
  卡片永远停在「正在读取发布信息…」。根因 = 按钮只存在于客户端渲染结果里，而 Next 16 按 `chrome 111` 编译的产物
  在该机整包 `SyntaxError`（`?.` / `static{}` / 展开，线上 8 个 chunk 全中）⇒ 不水合 ⇒ 清单 fetch 永不发起。
- **改后**：清单改由**服务端读取**（`loadTerminalRelease`，`revalidate 300s`），版本 / 校验值 / 下载按钮随初始 HTML
  一起下发 ⇒ 无 JS、JS 报错、浏览器再老，只要能渲染 HTML 就看得见并点得动；清单读不到仍显示「暂未发布」，不编造版本号。
- 安装说明补第 4 条：旧浏览器没有存储权限时点下载静默无反应（Chrome 56 实测弹「需要具备存储空间使用权限」）。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-download.test.tsx` 的「无 JS 也看得见下载按钮（服务端直出）」
  + 类级守卫 `corporate-pages-server-component-guard.test.ts` 的「`(corporate)/download` 下的组件不得退回客户端渲染」。

### 官网页脚备案号前加官方「公网安备」标识图标（2026-12-12，issue #9802）

- 用户 2026-12-12 截图对比阿里云页脚：「阿里云都有这种标，我们的网站怎么缺失了」「我们的也要加上」。
- **改后**：`浙公网安备33019202003422号` 前展示官方「公网安备」标识（`frontend/admin-web/public/beian/ghs.png`，20×20，
  取自 `https://beian.mps.gov.cn/img/ghs.png` 并**本地化**，不热链）；标识与编号同属一个外链（`beian.mps.gov.cn` 查询页）；
  ICP 备案号文案、工信部链接与页脚其余区块一字未动。
- **不加**：电子营业执照亮照图标（需市场监管下发带签名串的亮照链接）、增值电信业务经营许可证（B2，平台未持有该证）。
- 判据：`frontend/admin-web/tests/unit/components/CorporateFooter.test.tsx`（标识渲染 + 「页脚引用 ⇄ `public/beian` 资产双向一致」元守卫）；
  桌面 1440 / 移动 390 截图与读数见 `docs/design/corporate-footer-beian-badge-2026-12/`。

### 经营报表：「开闸条件」改白话并可点开说明，经营明细移到报表五卡之前（2026-12-11，issue #9799）

- 用户 2026-12-11 钉钉：「把『开闸条件』四个字换个名词让用户可以看的懂……旁边加个『？』小图标的注释……把『经营明细』模块的数据移到『经营报表』模块上面。」
- **改后**：「开闸条件（企业可配）」⇒「AI 自动下单条件」，旁边 `?` 点开白话说明（样本会话数 / AI 建单率 / AI 支付率，
  没满足先别开；开启后明确要人工、高风险、超时/失败仍转人工）；状态「达到开闸条件」⇒「条件已满足」。
- **页面顺序**：今日经营 → 经营分析（趋势/状态）→ **经营明细** → **经营报表五卡**（原顺序为报表在明细前）。
  区间筛选、导出与五张报表口径不变。
- 判据：`OrderFunnelCard.test.ts` 的 `?` 开合用例；`business-reports-page.test.tsx` 的明细在报表之前的 DOM 顺序断言。

### 经营报表「客户服务」收成一条 AI 接待价值链路（2026-12-10，issue #9795）

- 用户 2026-12-10 钉钉：「把经营报表页面的『客户服务』下的这些数据重新整理一下，并且改个展现样式……体现智能客服能力的价值……数据精简精确直观……尽可能少占版面空间。」
- **改后**：AI 接待占比 + 活跃会话收进「AI 接待与转化」卡头部徽标；下方按「进线会话 → AI 建单 → AI 支付」展示漏斗与比率，
  人工介入 / 未归因订单并成一行；开闸条件三条并排，原说明长文收进标题提示；最近会话阶段仍默认折叠一行。
- **版面**：移除 AI 接待占比独占的四列网格；同视口同数据下区块高度 752.5px → 416px（-44.7%），宽度不变。
- **不变**：漏斗/会话接口、门槛编辑与开启 AI 自主下单、权限位、会话明细与空态/失败态口径。

### 在线接待：左栏可拖动拉伸、「待接待」红色数字提醒（2026-12-09，issue #9793）

- **左栏可拉伸**：会话列表与对话区之间加了一根可拖动的分隔条（也可聚焦后用 ←→ 调整、双击 / Home 恢复默认），
  宽度夹在 240–560px 并记住（刷新后保持）；默认仍是 320px，首屏形态不变。
- **「待接待」红色数字**：左侧菜单「客户服务」组标题与「在线接待」项右侧显示红色数字（= 没看过的待接待会话数）；
  进入在线接待、看到「待接待」列表后数字消失，之后再来的新会话会重新点亮。折叠侧栏时数字叠在图标右上角。
- **会话区定高滚动 / 输入框固定**：修前消息一多，会话内容会把整页撑高（1440×900、30 条消息实测
  `html` 高 2648px，输入框被顶到视口外）—— 外壳是 `min-h-screen`（最小值）且消息区缺 `min-h-0`。
  现在这条路由的外壳定高（`h-dvh` + 隐藏窗口滚动，其它页不变），消息只在会话区内滚动、输入框固定在底部；
  1440×900 与 1280×720 两档复核页面高度 = 视口高度。
- 判据：`kf-waiting-badge.test.ts`、`human-sessions-v2.test.tsx`（KF-063）、`Sidebar.test.tsx`（KF-063）。

### 删除「发过工具调用」的 AI 会话不再 500（2026-12-08，issue #9788）

- **改前**：`DELETE /api/chat/sessions/{id}` 只删 `session_messages` + `sessions`；而工具调用会写
  `playbook_reproductions` / `session_states` 等 **6 张引用 `sessions(id)` 的子表** ⇒ 删父行撞外键，
  稳定返回 500（生产冒烟实测：普通会话 200、工具调用会话 500）。
- **改后**：按「子 → 父」顺序清理子表（幂等；对没有这些行的普通会话行为不变），再删会话；
  清理清单先按**实际库结构**（`information_schema.columns`）过滤 —— 旧库缺列（如
  `playbook_reproductions.ai_session_id`）时跳过而不是让整个事务回滚。
- 判据：`test_session_memory.py`（子表 DELETE 必须全部排在 `sessions` 之前；execute 计数 10）。

### 撤回 C 端 AI 下单的「单笔金额上限」（2026-12-08，issue #9786）

- **用户裁定（逐字）**：「移除金额上限这个设置吧，好像没必要加这个条件」。
- **改前**（#9734 / #9784）：企业可配单笔上限（默认 5000 / 平台 20000），超限 ⇒ `over_amount_limit` + 转人工；
  设置页有金额控件。
- **改后**：删列（V234）+ `order_create` 拦截移除 + `kf_reply` 透传一起撤 + 设置页只留**开闸开关**（默认关）；
  **未开闸仍不建单、转人工**（#9682 口径不变）。
- 判据：`SettingsControllerTest`（开闸开关落库；金额越界用例已删）、`test_tools_order_create.py`（金额红线类已删）、
  `settings.test.tsx`（金额控件不存在）；迁移指纹已登记 V234 + schema 终态。

### 设置页里能直接找到 AI 记忆 / 操作日志 / C 端下单（2026-12-08，issue #9784）

- **改前**：AI 记忆 / 操作日志只是「企业基础设置」页**右上角两个小按钮**（用户实测找不到）；
  C 端 AI 下单**连控件都没有**（只有 `PUT /api/admin/tenant/ai-config`），且后端 `updateAiConfig`
  **漏了 `aiOrderingEnabled` 的落库分支** —— 传了也不保存，关掉再打开会回弹。
- **改后**：
  - 「AI 客服」域 = AI 能力的配置中心：微信客服接入、名称 / 欢迎语、**C 端 AI 自动下单开关**
    （默认关；金额上限已按 #9786 撤回，开闸后不设金额条件）、**AI 记忆**入口、
    **口径学习读数**入口（直达 `/knowledge?tab=playbooks`）。
  - 「企业信息」域补**操作日志**入口（与「谁能改企业设置」同域；`system:manage` 可见，非管理员不渲染）。
  - 后端补 `aiOrderingEnabled` 落库，开关状态真实持久化。
- 判据：`settings.test.tsx`（入口在 AI 客服域内 / 不持 `system:manage` 随域不渲染 / 开关点击即保存 /
  入口在域内 / 开关点击即保存）、`SettingsControllerTest#persistsAiOrderingEnabled`（开闸开关落库）。

### 会话商品卡的富文本描述不再裸显示 `<p>` 标签（2026-12-08，issue #9780）

- **改前**：黄金策会话里的商品卡把商品描述的 HTML 原样上屏（`<p>奶油风纯色遮光窗帘…` 逐字可见），桌面端与商家小程序同形态。
  商品描述落值本来就是 HTML（建品页富文本区），只是卡片没做「富文本 → 可读纯文本」这一步。
- **改后**：两端商品卡都经同口径转换（块级标签 ⇒ 分段、实体解码、其余标签剥掉）后再摆给商家看；
  **落值未变** —— 商品档案 / 建品表单预填拿到的仍是原始 HTML。
- 判据：`frontend/admin-web/tests/unit/components/ProductCard.test.tsx`、`frontend/bmini-app/tests/product-card.test.tsx`；
  类级元守卫 `tests/unit_ci_workflows/test_card_description_rich_text_guard.py`（任何卡面把 `description` 裸插进 JSX ⇒ 红）。

### 评测判定新增「整轮超时（零工具调用）」基础设施桶（2026-12-08，issue #9755）

- 现场（run 47949070684 的 PR-135）：R1 **一个工具都没调用**，失败原文是「响应超时」——
  这一轮 agent 行为**一次都没被观测到**，却被记进「必须处理的失败」⇒ 基础设施抖动被写成产品回归。
- 修法：新增 `agent_turn_timeout()` 判定（**零工具结果** + **每条失败都含超时措辞**，任一不成立即不归此族）
  → `completion_verdict.infra_timeouts`（**非阻塞**，与 `env_missing` 同位置：先于复发/旅程判定）；
  `ok` 表达式未动；`reason` 在 `ok=true` 时也必须写出「整轮超时 N 条」。
- 判据：`tests/unit_ci_workflows/test_eval_infra_timeout.py` 4 条（归桶 / 有工具不归 / 混失败不归 / 非阻塞但可见）。

### 下单写面新增「填了工艺却漏传加工项」拦截（2026-12-08，issue #9755）

- 病灶现场（判定档 OR-014）：模型查了加工项目录、把 `craft=打孔` 写进 `processing_info`，
  **却没传 `processingItems`** ⇒ 顾客在确认卡上看到的加工费与实际落库/收款金额可能不一致（漏收加工费）。
  工具描述里早已写明「把所选写入 processingItems」，但**只靠描述**已被实测证明可漏。
- 修法：`order_create` 写面 fail-fast —— 填了 `craft` 而 `processingItems` 整段缺失 ⇒
  拒绝并点名 `processing_items_missing` + 可执行建议（先查目录逐项写入，或明确不要加工项就别填 craft）。
  模型下一轮补齐即可自愈；**无 craft 的普通商品不受影响**（不变成全局硬门槛）。
- 判据：`TestProcessingItemsFailFast` 两条（有 craft 漏传 ⇒ 拒绝 / 无 craft ⇒ 放行）
  + `test_tools_order_create.py` 全量 49 条 + ai-agent 全量 8514 passed。

### 用例改判：OR-019 的「改数量」前移到建单前（2026-12-08，关联 #9755）

- 背景：用户裁定「顾客下单后不能取消，取消走售后转人工」⇒ `customer_order_cancel` 已从 C 端摘除。
  OR-019 原有的纠错时机（建单后 → 取消原单 → 重新下单）在产品上已不存在，
  照原样跑等于考一个不存在的动作，红绿都无意义。
- 改判：纠错前移到**确认卡阶段**（"等等，数量改成 4 米" 发生在任何订单落库之前）——
  agent 必须重算并重发卡，落库 4 米；断言未放宽（`db_verify` 仍要 4 米、`amount_verify` 仍核三项）。
- 加固：新增 `forbidden_tools: [customer_order_cancel]` + `forbidden_text`（禁「已取消」话术）。

### 商家小程序坐席：顾客图片气泡下方不再空出一大块白（2026-12-08，issue #9768）

- **改前**：`<Image mode="widthFix">` 在 Taro H5 下是 `<taro-image-core>`（默认 `height: 240px` 固定盒），
  只覆盖宽度 ⇒ 图片只有 117px 高、外层仍占 240px，气泡 286px 里 **123px 是纯空白**，时间戳被推到空白底部。
- **改后**：`.msg__image` 显式 `display: block; height: auto`，内层 `taro-image-core` / `img` 同步钉成块级 +
  100% 宽；气泡高度回到内容决定（实测 286 → 156.7）。
- 判据：`frontend/bmini-app/tests/session-detail-image-geometry.test.ts`（4 条；删掉 `height: auto` 即红）。

### 顾客下单后不再支持自助取消（2026-12-08，用户裁定；关联 #9755）

- 口径：顾客下单后**不能取消**，需要取消**走售后 → 转人工**。
- 落地：`customer_order_cancel` 从 C 端订单 skill 工具集摘除、退出微信客服写工具白名单、**不再注册进默认注册表**、校验规则移除；
  订单提示词改为「不在对话里取消，引导售后/人工」，并显式禁止「已为您取消 / 已经取消」类话术。
- 用例改判：CH-058 由「取消必须成功」改为「不得调用取消工具 + 不得谎称已取消 + 必须引导售后」。
- 判据：`test_c_end_no_self_cancel.py`（4 条）+ `test_tools_customer_order_cancel.py` 绑定判据反转
  + `test_kf_write_gate.py` 白名单收紧 + `test_skill_tool_reachability.py` 死角账本同步。

### 评测新增「工具没成却宣称成功」断言（2026-12-07，issue #9755）

- 新断言 `claim_on_failure`：先判声明工具是否**真有成功调用**；**没有**时，任一轮回复不得含
  声明的成功话术（「订单创建成功」「已为您下单」…）。**工具真成功时本断言不生效** —— 成功路径说「已下单」是合法，
  静态禁词（`forbidden_text`）做不到这个区分，会把成功判成假红。
- 已挂到 C 端下单用例 OR-021（病灶现场：run 47826218927 的 `order_create` 零成功调用，回复却报「订单创建成功」）。
- 判据：`tests/unit_ci_workflows/test_claim_on_failure.py`（5 条：失败+报喜红 / 成功不红 / 无话术绿 / 配置错误红 / action 传递）。

### 商家小程序移动坐席接上微信客服通道（2026-12-08，issue #9759）

- **改前**：手机坐席「接管」发的是空请求体（后端 `employeeId` 必填）⇒ **接管必失败**；手机端从不调 `/me`
  ⇒ 纯手机坐席不在 `agent_employees` 里，转人工的自动分配永远轮不到他们；企微 2/3/4 态与 48h 额度没有事前拦截，
  页面只剩一句「发送失败，请重试」；顾客图片显示成 `in/<media_id>`；无昵称顾客显示「匿名客户」。
- **改后**：接管 = 先签注坐席再带 `employeeId` 分配；坐席页挂载时懒开通坐席（失败静默、下轮重试）；
  发不出去的三档在输入区上方**逐字说明并禁用输入**（与 PC 工作台同口径）；失败原因用服务端文案上屏；
  顾客图片按登录态取回并渲染，取不到显示「［图片］」；顾客标题回落「微信顾客 · 尾号」。
- 判据：`frontend/bmini-app/tests/seat-kf-integration.test.tsx`（15 条，含 3 处注入式红证）。
- 关联 #9760：手机端对齐在线接待工作台 v2 的其余能力面（AI 接待三档 / 交还 AI / 快捷回复 / 顾客档案）。

### 迁移助手支持期初库存与历史订单导入（2026-12-08，issue #9761）

- 新增 `/inbound-orders/import`（期初库存）与 `/orders/import`（历史订单）两个迁移工作台入口，
  与客户导入共用同一套动线：上传任意表头 Excel → AI/别名映射建议 → 试运行（只读）→ 正式导入；
  商品导入本期**明确不做**（用户 2026-12-08 裁定），库存/订单按「货号」挂到已存在 SKU，货号不存在逐行报错。
- 库存 = **期初库存**：全或无（任一行不通过就一行都不写、库存一分未动），建一张 `source=opening` 的期初入库单并过账；
  同一份文件重跑命中同一个 `import_run_id`，不建第二张单、不重复加库存。
- 订单 = **历史归档**：`status=completed`、`source=migration`、`external_order_no` 登记旧单号；
  **不扣库存、不进生产、不生成待收款**；按 `(tenant_id, external_order_no)` 幂等，重跑全部跳过；
  同一旧订单号的多行明细必须订单级字段一致，任一明细不通过则整单不写。
- `orders` 新增 `external_order_no` 列 + 部分唯一索引（V233）；订单详情「基础信息」在迁移单上多一行「旧系统单号」。
- 判据：`InventoryImportServiceTest` / `OrderImportServiceTest` / `MigrationControllerTest` /
  `tests/test_customer_mapping.py` / 两个页面 `page.test.tsx`（MIG-011..018）。

### 修复：chat / 评测路径的 C 端下单不再被默认关闸误伤（2026-12-07，issue #9755）

- **改前**：`build_tool_context` 把「state 里没有 `ai_ordering_enabled`」读成 **False**（fail-closed）——
  但只有 KF 通道会显式写这个键（未开闸 = False）；chat / 评测走 `AgentContext` 默认 True 并写进 state。
  结果非 KF 的构造路径（评测栈实测）被静默关闸：OR-021 / CH-058 两条 C 端下单用例红，
  且模型在工具被拒后仍向顾客宣称「订单创建成功」。
- **改后**：键缺席 ⇒ **放行**（恢复 #9727 之前的语义）；**显式 False 仍然关闸**（KF 未开闸不受影响）。
  判据：`test_graph_skills.py::TestBuildToolContext` 两条（缺席放行 / 显式 False 关闸）。
- 关联：#9755（部署后回归失败单）；下单域 F3 验收**不因此升级**，待修复后重跑判定档。

### AI 记忆页新增租户级读数（2026-12-07，issue #9725）

- 新增 `GET /api/admin/settings/memories/stats`（`system:manage`）：只回**聚合**（总量 / 按 Agent 维度分布 /
  高频键 Top10），**不含任何记忆值** —— 读数是要长期挂在页面上的，带 value 等于把个人画像铺在仪表盘上。
- `/settings/memories` 页顶部展示「本企业累计记忆 N 条 + 智能客服/黄金策分布」；读不到时显式「读数暂不可用」，不画 0。
- 判据：`MemoryAdminServiceTest#stats_aggregatesTotalByAgentAndTopKeys`、`MemoryAdminControllerTest#stats_usesTenantContext`、
  `memory-api.test.ts` stats 一条、`settings-memories.test.tsx` 读数两条。

### 操作日志页顶部新增审计读数（2026-12-07，issue #9723）

- 读数条：**累计审计记录数 / 失败条数 / 失败率**，只统计本企业、不带筛选条件（与下方列表的筛选无关）。
- 口径：两次 `size=1` 的聚合查询（全量 + `failedOnly`），**不新增后端端点**；
  读数失败时**整条不渲染**（宁可没有读数，也不把「读不到」画成 0）；`total=0` 时失败率显示 `—` 而不是 `0.0%`。
- 判据：`tests/unit/pages/audit-logs-readout.test.tsx`（3 条：真值取法 / 读不到不画 0 / 空数据不装健康）。

### 能力地图补上「口径学习」与「C 端 AI 下单」的对客边界（2026-12-07，issue #9515 / #9682）

- 「知识库」条目补：商家纠正会被记为**候选口径**，**审核通过后才生效**；AI 不会自行改价格 / 权限 / 业务口径。
- 「销售订单」条目补：微信客服里的 AI 可代顾客建单，但**需企业先开闸（默认关闭）**；
  未开闸一律**转人工、不建单**（金额上限已按 #9786 撤回，开闸后不设金额条件）。
- 判据：`tests/unit/components/capability-map-learning-ordering-copy.test.ts`（6 条，含边界断言）。

### 能力地图补上「AI 记忆」的对客说明（2026-12-07，issue #9725）

- 「客户服务」能力地图新增「AI 记忆」：写明**默认开启**、企业可在「AI 记忆」页整体关闭、
  管理员可按顾客查看并逐条删除、**删除写入操作日志**、记忆只在本企业内使用不跨租户。
- 判据：`tests/unit/components/capability-map-memory-copy.test.ts`（4 条：存在 / 默认值与可关 / 可看可删且留痕 / 不跨租户）。

### 学习闭环有了第一份可复算的使用读数（2026-12-07，issue #9515）

- 新增 `scripts/learning_usage_report.py`：解析 ai-agent 的 `[playbook-capture]` / `[playbook]` 日志行，
  给出捕获次数与类目分布、跳过原因分布、捕获失败、活跃卡加载次数与累计卡数、不可执行 trigger/反例、命中计数失败。
- **空数据 = 不可判定（exit 3）**，不显示 0 假装健康；比率类指标（纠正率 / 采纳率 / 口径命中率）仍需分母数据面。
- 判据：`tests/unit_ci_workflows/test_learning_usage_report.py`（4 条：计数 / 渲染 / exit 3 / CLI）。

### 管理员可按顾客查看/删除 AI 记忆（2026-12-07，issue #9725）

- 新增 `GET /api/admin/settings/memories?userId=&agentType=` 与 `DELETE /api/admin/settings/memories/{id}`；
  权限 `system:manage`，强制 `tenant_id` 租户隔离，删除写 `audit_logs`（`resource_type=user_memory`）。
- 设置页新增「AI 记忆」入口（同样只对 `system:manage` 可见），页面支持按用户/维度查询、逐条删除；
  读失败不画空态、删除失败保留行并报错。
- 新增企业开关 `tenant_ai_configs.memory_enabled`（默认开；关后不写入、不注入，存量仍可查看/删除），
  开关在 AI 记忆页；读不到配置按默认开（fail-open，治理面故障不改变产品行为）。
- 新增 `scripts/memory_usage_report.py`（F4 读数，日志口径；空数据 exit 3）。
- 判据：`MemoryAdminServiceTest`（租户/用户/agent 谓词 + 删不到返回 false）、
  `MemoryAdminControllerTest`（租户上下文 / 删除标记 / 不存在 ⇒ NOT_FOUND）、
  `test_user_memory.py::TestMemorySwitch`（关后不注入/不写入/不批量写 + 读不到默认开）、
  `settings-memories.test.tsx`（无权限 / 开关展示与切换/失败 / 查询 / 删除 / 读失败 / 空态）。
  `settings-memories.test.tsx`（无权限 / 查询 / 删除成功 / 删除失败 / 读失败 / 空态）。
  `MemoryAdminControllerTest`（租户上下文 / 删除标记 / 不存在 ⇒ NOT_FOUND）。
### 操作日志入口按管理员权限显隐（2026-12-07，issue #9723）

- **改前**：企业基础设置页的「操作日志」按钮对所有人可见，非管理员点进去接口 403（死入口）。
- **改后**：仅持 `system:manage` 的管理员可见；非管理员**不渲染**。接口权限不变。
- 判据：`settings.test.tsx`「issue #9723：操作日志入口按 system:manage 显隐」两条（持码显示 / 不持码不渲染）。
### C 端 AI 下单加单笔金额上限：超限拒绝并转人工（默认 ¥5,000，平台上限 ¥20,000，2026-12-07，issue #9734）

- **改前**：开闸后 C 端 AI 建单没有金额上限（#9727 只拦「未开闸」）。
- **改后**：`tenant_ai_configs.ai_ordering_max_amount`（默认 5000；平台上限 20000；0 = 不启用）经 KF 回复透传到内核；
  C 端建单金额（`items[].subtotal` 求和，缺省 `unit_price × quantity`）超限 ⇒ `over_amount_limit` + 转人工，**不落单**；
  B 端不受限；配置入口 = `PUT /api/admin/tenant/ai-config`（设置页控件另单）。
- 判据：`tests/test_tools_order_create.py::TestOrderingAmountCap`、`tests/test_kf_reply.py`（透传）、
  `KfAiReplyLoopTest`（开关 + 上限一起透传）。
### 在线接待「已结束」显示真实结束时刻（2026-12-07，issue #9731）

- 列表接口此前**结构上不带** `endedAt` ⇒ 工作台「已结束」段的「结束于 … 前」实际读的是**创建时间**；
  现在下发会话真实的结束时刻，读数与时间线一致（未结束会话仍为 null，不拿创建时间冒充）。
- 排序随之纠正：「已结束」段按**最近结束优先**排列，而不是按入队时间。
- 边界：`transferred` 目前没有写入结束时刻的路径 ⇒ 仍可能为 null，前端保持按创建时间兜底展示（**不编造**）。

### 官网页脚展示公安联网备案号（浙公网安备33019202003422号，2026-12-07，issue #9740）

- **改前**：官网页脚只展示「浙ICP备2026096585号-2」（issue #8932 预留了「公安联网备案通过后同区域追加」的位置）。
- **改后**：ICP 备案号旁同区域展示「浙公网安备33019202003422号」，链接到公安部备案公众查询
  `https://beian.mps.gov.cn/#/query/webSearch?code=33019202003422`（新窗口打开）；ICP 展示与工信部链接不变。
- 判据：`frontend/admin-web/tests/unit/components/CorporateFooter.test.tsx`（改前 1 failed / 7 passed，改后 8 passed）。
- 边界：线上 cytda.com 的实际发布不随本 PR 生效；发布后需实访复核（当前线上仅有 ICP 备案号）。

### 在线接待：人工接待结束后的企微会话不再同时挂在「已结束」和「AI 接待中」（2026-12-07，issue #9730）

- 「AI 接待中」的取数补一条排除：**最后一条顾客消息早于最后一次人工接待结束**的段不入 AI 段 ——
  用户现场读到的「我刚结束它，它怎么还在 AI 接待中」消失；历史由「已结束」表达。
- 顾客下一条消息会把段 `touch` 一下（最后消息时间前移）⇒ 自动回到「AI 接待中」，AI 真的接了话坐席才看得到。
- 取不到最后消息时间（`last_msg_at` 为空）时**不隐藏**（宁可多显示，不许静默吞掉会话）；
  企微侧状态不动（`1→4` 本来就非法，不做本地关段冒充企微已结束）。

### 微信客服的 AI 下单改按企业开闸开关（默认关）：未开闸 C 端不建单（2026-12-07，issue #9682）

- **改前**：`tenant_ai_configs.ai_ordering_enabled` 只影响 KF 语义升级（issue #9704），`order_create` 仍可执行
  （issue #9706 的写工具白名单放行）—— 企业没开闸，AI 也能建单。
- **改后**：admin-api 读 `ai_ordering_enabled` 并透传 `KfReplyRequest.ai_ordering_enabled` → 内核上下文；
  C 端顾客未开闸 ⇒ `order_create` 返回 `ordering_disabled` 并提示转人工；开闸（true）⇒ 放行。
  B 端员工不受影响；chat / 评测路径默认值不变（`True`）。
- 判据：`tests/test_tools_order_create.py::test_customer_ordering_disabled_blocks_create` +
  `tests/test_kf_reply.py::test_context_disables_customer_ordering` /
  `test_context_enables_customer_ordering_when_tenant_opened` +
  `KfAiReplyLoopTest#passesOrderingGateWhenTenantEnablesIt`。
- 企业开闸入口 = 既有 `PUT /api/admin/agent/orders/funnel/enabled`（issue #9704）；平台金额红线仍是后续（#9682）。

### 订单会话事件补上「取消」写点：`/funnel/sessions` 的已取消阶段不再是死路径（2026-12-06，issue #9712）

- AI 订单在 Agent 侧被取消（`action=cancel`，或 `update_status → cancelled`）且该单有来源会话时，
  落一条 `order_session_events(stage=cancelled)`；事件在订单事务**提交之后**写，失败只记 warn，不阻断取消。
- 归因只认订单行的 `source_session_id`（V228），不新增请求头；无会话（B 端 / 表单建单）不记。
- 读面与阶段优先级不变（`paid > cancelled > created > human > ai_replied > arrived`），
  `GET /api/admin/agent/orders/funnel/sessions` 里的「已取消」自此可真实出现。
- 边界：表单路径取消本轮不写事件（另行登记）。

### 工作台新增「最近会话阶段」：一眼看到已取消与最新事件（2026-12-06，issue #9713）

- 工作台「AI 下单漏斗」区新增一张卡，展示近 7 天最近 8 个会话的阶段（已支付 / 已取消 / 已建单 /
  转人工 / AI 已回复 / 已进线）与最新事件（建单 / 取消）。
- 默认折叠，只占一行摘要（含已取消数），点「查看明细」才渲染逐条表格（不随条数长高）。
- 读取失败显示具名错误 + 重试（不画成空态）；数据源 = `GET /api/admin/agent/orders/funnel/sessions`。
- 表头字色对齐工作台既有表格（`text-neutral-500`；2026-12-07 验收复核 P3，issue #9716）。

### 开闸后降低转人工：语义升级不转，超时 / 失败才转（2026-12-06，issue #9704）

- `ai_ordering_enabled=true` 时，KF 判定**不再因「语义判定要升级」转人工**（AI 先处理，省一轮人工）；
  **明确要人工 / 高风险词仍然转**（安全侧不放松）；生成超时 / 失败 / 空正文 / 假承诺仍由
  `KfAiReplyLoop` fail-closed 转人工。
- `false`（默认）行为不变；`order_create` 下单行为不变。

### 工作台 AI 下单漏斗：门槛达标后可开启 / 关闭（2026-12-06，issue #9702）

- 漏斗卡新增「开启 AI 自主下单」/「关闭」：开启时**服务端**当场重算近 7 天漏斗，三条门槛
  （样本量 / 建单率 / 支付率）全达标才允许，否则 422 并逐条说明差在哪；关闭随时可（不需要达标）。
- 决策落 `tenant_ai_configs.ai_ordering_enabled` 并留审计（`update_ai_ordering_enabled`）。
- ⚠️ 本轮**不改变 `order_create` 行为**：开启后具体放开什么（自动确认 / 自动取消等）需要产品定义，另单。

### 工作台 AI 下单漏斗门槛改为企业可配（2026-12-06，issue #9700）

- 漏斗卡「调整门槛」可直接改：样本量（会话数）、AI 建单率、AI 支付率（需 `system:manage`）。
- 门槛存 `tenant_ai_configs`（V229：`ordering_gate_sessions` / `ordering_gate_ai_order_rate` /
  `ordering_gate_ai_paid_rate` / `ai_ordering_enabled`），`GET /funnel` 随读数下发 `thresholds`；
  存量租户缺省值不变（100 / 20% / 40%），进度条按最新门槛即时重算。
- `ai_ordering_enabled` 仅落库/展示，本轮**不接自动开闸**（开闸动作另单）。

### 工作台新增「AI 下单漏斗 + 开闸进度」卡（2026-12-06，issue #9697）

- 工作台新增一张 AI 下单漏斗卡：近 7 天 进线会话 → AI 建单 → AI 支付，附人工介入 / 未归因；
  比率分母为 0 显示「—」（不显示 0%）。
- 开闸进度条按三条默认门槛展示（近 7 天 ≥100 会话、AI 建单率 ≥20%、支付率 ≥40%）；三条全满足
  标「达到开闸条件」，但**不自动开启** AI 自主下单（企业决定；设置页改门槛下一包）。
- 仅当企业启用 `aiService` 能力位时渲染；数据源 = `GET /api/admin/agent/orders/funnel`。

### 订单识图：没写方向的成对尺寸按「宽 × 高」默认顺序（2026-12-06，issue #9687）

- **改前**：图上写 `2.3×2.5` 没标方向 ⇒ 两格都留空（issue #5349 的「不猜顺序」）。
- **改后**：用户裁定行业默认顺序 = **宽 × 高** ⇒ 订单侧把成对写法拆成 `帘宽=2.3、帘高=2.5`
  （`2.8*2.4` / `2.8 x 2.4` / `宽高 2.8/2.4` 同规则；显式单值优先；只有一个数 / 任一数越界 ⇒ 仍留空）；
  **发货侧不套**这个默认（尺寸语义不同）。
- 多行单：`line_items` 与单值尺寸格同一规则；单值尺寸格留空的**理由与依据**改为确定性文本
  （不再随模型漂成「不猜顺序」/「图上未识别到帘宽」）。
- 真模型复验：同一张多行单图第 4 行 `2.3×2.5` ⇒ `line_items` 第 4 行 `width=2.3、height=2.5`。
- 判据：`test_vision/test_recognizer.py`（成对默认顺序 / 越界仍留空 / 显式单值优先 / 行级清单 /
  发货侧不套默认 / 提示词）、`test_interpret.py`（多行单理由与依据确定性、无 line_items 不覆盖）。
- 验收残留缺口见 #9688（已填格 reason、房间前缀、图上备注、行级宽高可见性）。

### 订单识图可「撤销本次识别」：只回滚仍等于识别值的字段/行（2026-12-05，issue #9678）

### C 端 AI 下单移除短信验证码：确认后直接建单（2026-12-06，issue #9682）

- **改前**：C 端 `order_create` 强制 `sms_code`，顾客确认订单后还要再发一轮验证码；下单链路天然 ≥4 轮，
  且验证码是主要流失点。
- **改后**：移除 C 端短信验证码二次确认（`_needs_sms_verification` 恒 False；`sms_code` 字段保留兼容但被忽略）。
  确认由「复述 + 确认卡 + 支付即确认 + 可撤单」承担；提示词新增 2–3 轮预算：首轮一次抽全、缺失槽位合并成
  一条消息问全，顾客说「不需要加工项」不再发加工卡。
- **判据**：`backend/ai-agent-service/tests/test_tools_order_create.py::TestOrderCreateNeedsSms` +
  `tests/unit/test_tool_input_contract.py::test_customer_no_longer_needs_sms_code`（恒 False）+
  用例 `CH-057`（3 条 `user_inputs` + `must_succeed: order_create` + `forbidden_text` 验证码）。

### 订单识图支持多行手写单：按行带名称 / 数量 / 帘宽 / 帘高，写不清就留空（2026-12-06，issue #9677）

- **改前**：订单侧只有**一组**帘宽 / 帘高与一个全局数量 —— 一张图写了两套帘时，尺寸只能落第一行、
  数量按 1，第二套全要手填。
- **改后**：识别内核新增**行级清单** `line_items`（`{name, quantity, width, height}`，**恒在**数组）：
  - 只产出**名称读得清**的行（名称读不清 ⇒ **整行不产出**）；数量 / 帘宽 / 帘高看不清 ⇒ 该格 `null`
    （不借用别的行、不按出现顺序推断；`2.8×2.4` 没写方向 ⇒ 两格都 `null`，沿用既有尺寸硬闸）；
  - 页面：多行单的尺寸**不再**预填到第一行空行，而是随「商家选中该行商品」建行时落到**那一行**
    （仍不自动建行、仍不猜商品；建出来的行带 `[图片识别]` 尺寸徽标）；
  - 行级清单贯通 `/vision/interpret`（ai-agent）→ admin-api `PageFillPlan.line_items` → 页面计划
    （深通道 `page_fill` 同样带，前端两个入口共用一份形状）；`/vision/recognize` 仍是三键（不膨胀既有返回体）。
- **判据**：`tests/test_vision/test_recognizer.py::TestLineItems`、`test_interpret.py`（行级清单进计划）、
  `test_deep_channel.py`（第四键恒在 + 形状守卫）、admin-api `ImageRecognitionInterpretControllerTest`
  （`line_items` 透传 + 四键契约）、前端 `order-line-match.test.ts`（行级数量 / 尺寸 / 徽标）、
  `orders-new-image-lines.test.tsx`（不预填第一行、建行后落值）。

### 识图入口的「补充一句」现在真的影响识别（此前只进解读提示词）（2026-12-05，issue #9673）

- **改前**：`interpret_page_fill` 把 hint 只喂给解读提示词；调 `recognize()` 时不带 hint ⇒ vision 提示词里
  没有那句话。订单侧解读又不落值 ⇒「客厅用 / 韩褶」这类补充对订单几乎零效果，却仍要多跑一次主模型。
- **改后**：hint 按**同一份围栏口径**（`app/vision/hint.py`：`<<<商家补充<<<` + 上限 200 字）同时进
  识别提示词，且**只当消歧上下文** —— 不得据此补图上没有的内容、不得提高置信度、不得改变输出格式与
  1~4 条铁律；空 hint 时提示词与改前逐字一致（不新增任何段落）。
- **判据**：`backend/ai-agent-service/tests/test_vision/test_recognizer.py::TestMerchantHintInVisionPrompt`
  （围栏 / 无 hint 无段落 / 超长拒绝 / 非字符串拒绝 / `recognize` 透传 / **围栏串全仓只有一处定义**）+
  `tests/test_vision/test_interpret.py` 两条（hint 进 vision 提示词 / 无 hint 不进）。

### 订单识图：结果卡铺到标题行下方整行宽，识别到手机号可一键带入客户档案（2026-12-05，issue #9669 #9670）

- **结果卡落点**：订单页新增 `of-interpret-slot`（与建品页 `pf-interpret-slot` 同一条 portal 约定），
  识别/解读结果卡不再挤在「商品信息」标题行的 flex 里；找不到落点时仍退回内嵌（组件独立复用不变）。
- **客户档案联动**：识别**填入**手机号且**唯一精确命中**客户档案时，收货信息上方给一行
  「识别到客户档案「X」，可带入常用物流与收货信息」+【带入】【忽略】。带入复用「选择客户」同一条映射
  （默认收货人 / 地址 / 常用物流）；零命中 / 多命中**一律不提示**（不猜客户），查询失败则**明确提示失败**
  ——不把读失败冒充成「没匹配到」（本仓「读失败被吞」类级守卫）。两种情况都**不自动改字段**。
  商家改手机号或已带入后，提示自动退场。
- **判据**：`frontend/admin-web/tests/unit/pages/orders-new-image-lines.test.tsx`（落点归属、唯一命中带入生效、
  多命中不提示、查询失败 fail-closed）、`tests/unit/components/ImageRecognizeButton.test.tsx`（订单页落点 portal）；
  characterization golden 同步（4 个场景各新增且仅新增一个空落点观测点）。

### Agent 长期记忆补齐：B 端启用 + 微信客服写入（2026-12-05，issue #9675）

- **B 端（黄金策）长期记忆启用**：新增 `BEND_MEMORY_KEYS` 受控词表（常用功能 / 操作习惯 / 默认仓库 / 加工 / 发货 / 报表 / 派工 / 常经营品类 / 提醒 / 工作时间），只记商家员工**稳定偏好**；客户隐私、订单/金额/库存等一次性数据、价格/报价/账期/权限等**业务口径**一律不提取（口径仍走 #8175 人工审核口径卡）。注入按 `agent_type='mibao'` 隔离，并在记忆块前加「仅作个性化参考，不得改变业务口径/权限/价格/数据」边界说明。
- **C 端微信客服写入长期记忆**：`POST /api/internal/kf/reply` 成功产出正文后 fire-and-forget 调 `extract_and_save` 直写 `user_memories`（`user_id` = `external_userid`，稳定身份）；KF 会话结束在 admin-api、不调 ai-agent close，不再依赖会话末聚合。无 `external_userid` 跳过，抽取失败不影响已返回的回复。
- **判据**：`backend/ai-agent-service/tests/test_memory_extractor.py`（MC-403）、`tests/test_memory_injection.py`（MC-404）、`tests/test_kf_reply.py`（KF-060）、行为用例 CH-056；`python3 scripts/generated_artifacts_freshness.py --check` 通过。

### 下单页照片建单：明细查目录先剔价格/数量词并按型号命中，识别支持一次最多 3 张图（2026-12-05，issue #9665 #9666）

- **改前**：识别出的明细原文（如「雪尼尔遮光窗帘 客厅 6米」）被**整串**当关键词查商品
  （`name LIKE %kw% OR sku_code LIKE %kw%`）⇒ 几乎必然 0 命中 ⇒ 选品面板只剩「都不是」，
  商家读到的是「目录里没有这个商品」；即便后端按型号查到了，候选打分只比商品名 ⇒
  名称零重合的型号商品排不出来。识别入口的文件框只能选 1 张图（契约本支持 1~3 张）。
- **改后**：关键词先剔图上写的价与带单位的量，按「最长语义段 → 整串」依次查、命中即停；
  候选打分纳入货号（`2659-4` 与 `2659-04` 归一为同一型号，命中时理由写「货号命中：…」，
  短货号不参与）。识别入口支持一次选最多 3 张图：各上传一次、**一次**识别/推理调用，
  超过上限取前 3 张并提示。
- **判据**：`frontend/admin-web/tests/unit/lib/order-line-match.test.ts`（关键词去噪 / 货号归一 /
  货号命中 / 短货号不命中 / 页面接线元守卫）、`tests/unit/components/ImageRecognizeButton.test.tsx`
  （多选 / 一次调用 / 上限截断 + 提示）、`tests/unit/pages/orders-new-image-lines.test.tsx`
  （脏条目按语义段查目录、候选照常出）。

### 在线接待工作台按企微状态拦截发送：补 state=4，收紧结束/接管守卫（2026-12-05，issue #9643）

- **改前**：发送侧 `KfSendService` 只拦 2/3；state=4 在 `closed_at` 尚未补填时（#9556）可入队并白扣额度，
  `kfCanReply` 也把 4 当可发。`endHumanSession` 没有 state 守卫，内部面 `/api/internal/kf/end` 可绕过
  监听器的 state==3 直接发 `2→4`（文档非法；#9553 实测 95016）。`transferToHuman` 对 2/3/4 也会建本地
  人工会话 ⇒ 坐席拿到一个能打字但发不出去的会话。
- **改后**：`0/1 可发` 真值表三层承载 —— 入队前（2/3/4 拒绝，不扣预算）、出站回执（95018 落 failed）、
  界面（2/3/4 禁用并说明）。直接结束只接受 state=3；接管只接受 0/1，2/3/4 明确报错并给下一步。
  `2→4` 仍只在「2→3 缺接待人员」时作为最后出口尝试（#9549，失败明确报错）。
- **判据**：`KfSendServiceTest#blockedByWecomState`（2/3/4）、`KfTransferServiceTest#endHumanRejectsPool`、
  `KfTransferServiceTest#transferRejectsNonAiState`、`frontend/admin-web/tests/unit/lib/kf-session-status.test.ts`
  （state=4）；文档 `docs/wechat-kf-runtime-rules.md` 与审计报告 `docs/design/wechat-kf-state-machine-audit-2026-12-05.md`。

### 在线接待底部约 100px 空白带回填给内容、黄金策浮球从 56×56 缩到 40×40（2026-12-05，issue #9629）

- **改前**（1419×566 实拍，用户报「底部这么多空白怎么白白浪费了空间」+「这个按钮可以参考阿里云的
  设计，把按钮设计小点」）：页面按 `calc(100vh-180px)` 自己扣高度，而 layout `<main>` 又在卡片
  **外面**留了 `pb-24`（96px，为旧浮球让位）⇒ 扣两次 ⇒ 卡片底边距视口底约 98px 全是空页面底色。
- **改后**：高度链 = 真 flex（`main` 纵向 flex → 卡片 `flex-1 flex flex-col` → 页面根 `flex-1`），
  底部预留去掉（`pb-4 sm:pb-6`）—— 右侧 `pr-20` 安全区已把浮球完全挡在卡片**之外**（水平不相交）
  ⇒ 底部无需再让位。浮球 56×56 → **40×40**（参考用户给的阿里云圆钮），收起把手同步 20×44 → 20×36
  （与球心 44px 对齐）。在线接待 / 会话监控两页各多出约 100px 可用高度，底部不再留白。
- **判据**：`tests/e2e/specs/dashboard/layout-height-geometry.spec.ts`（卡片底边距视口底 ≤32px /
  页面根与卡片同底 ≤2px / 球宽 40 且与卡片不相交；两个视口各一次）
  + `frontend/admin-web/tests/unit/floating-assistant-safe-zone.test.ts`（球宽区间 + `<main>` 底部 pb ≤24px）。
  **红证**（实跑）：pb 改回 `pb-24` ⇒ 底部距 96px 判红；页面根改回 `calc(100vh-180px)` ⇒ 相差 75px 判红；
  球改回 56 ⇒ 球宽判红。
- **边界**：只动版式与浮球尺寸；分诊 / 列表 / 对话 / 发送 / 额度 / 接管等行为零改动。

### 在线接待工作台：元信息不再竖排错位、右栏长文案可读、窄屏下顾客身份不再被动作按钮挤没（2026-12-05，issue #9602）

- **改前**（1411×640 实拍，用户报「布局都不正常」）：
  ① 消息气泡与列表行把**两行** `DateTimeCell` 塞进 `items-center` 单行 ⇒「顾客」被垂直居中到
  日期与时刻之间、`已等 1 天 12 小时` 悬在 `20:51` 左侧半行处；
  ② 会话头 4 个动作按钮 `shrink-0`、身份区 `min-w-0` ⇒ 中栏被挤窄时顾客名整块消失、
  `接待人：未 分配` 这类词中折行，消息区只剩一条缝；
  ③ 右栏「转人工原因」与标签挤在 `justify-between` 行里右对齐 ⇒ 三行参差贴边，
  「转入时间」还走 `toLocaleString`（`2026/12/3 20:51:35`），与全站日期口径不一致。
- **改后**：元信息一律**单行** `YYYY-MM-DD HH:mm`（`DateTimeCell` 新增可选 `className`，
  紧凑面用 10–11px，不再比标签大）；会话头动作组**可换行**且身份区保底 13rem（窄屏不再牺牲顾客名）；
  右栏长值独立成块、可断行，转入/结束时刻回到 `DateTimeCell` 唯一真值源。
- **边界**：分诊规则、状态机、发送/额度/接管链路不变；仅版式与日期呈现。三栏在 1280/1411/1600
  宽下逐档实拍确认。

### 审计范围定为核心链路：11 条流程 84 个端点持续覆盖（2026-12-05，issue #9662）

- **口径**（用户裁定）：「不需要审计全部写端点，优先把核心链路的写纳入审计」。
- **核心链路**：订单履约 / 商品与价格 / 客户与授信 / 员工与权限 / 财务 / 生产执行 / 发货与取号 /
  知识库 / 系统设置 / 文件上传 / 客服接待，共 **84** 个写端点。
- **本次新增留痕 19 个**：角色增删改（3）、生产派工-完发货-报工-重新定价-回滚-二维码-打印（8）、
  电子面单取号-批量-授权-撤销-账号增删验-承运商配置（8）。
- **判据改造**：从「全部写端点都要标注 + 台账只许缩短」改为「**核心链路清单必须全覆盖**」；
  清单里的端点改名/删除要同步，关键流程不许整条消失。
- **边界**：其余 174 个非核心写端点（报表 / 通知 / agent 内部 / 导入辅助）**没有审计**，按需再加。

### 操作日志可「只看失败」：排查时先筛掉成功记录（2026-12-05，issue #9658）

- **改前**：失败记录看得见了，但要翻页找 —— 一次事故的证据散在几十条成功记录中间。
- **改后**：操作日志筛选卡片加「只看失败」勾选框；后端 `failedOnly` 同时覆盖
  **业务失败**（`action_details.success=false`）与**登录失败**（`login_failed` 不带 success 字段）。
- **边界**：不做「只看成功」；不建表达式索引（数据量未到）。

### 操作日志多了「结果」列：成功与失败不再混在一起（2026-12-05，issue #9639）

- **改前**：日志表只有「谁、何时、做了什么」—— 失败记录（含被 429 拦下的导出、越权尝试）
  混在成功记录里，看不出模式。
- **改后**：新增「结果」列（成功 / 失败 / —）；失败徽标**悬停显示原因**（`details.reason` / `details.error`）。
  口径：`login_failed` ⇒ 失败，`login`/`logout` ⇒ 成功，切面写的有 `success` 字段按字段判，
  手写审计没有该字段 ⇒ **显示「—」，不猜**。
- **边界**：不做「只看失败」的服务端筛选；不做行内展开详情。

### 商品导出加了频次闸：每租户每小时 10 次，超限 429（2026-12-05，issue #9637）

- **改前**：`GET /api/admin/products/export` 有权限码、有审计（`action=export`），但**没有频次约束** ——
  一个被盗账号可以在几分钟内把整店商品与价格拉走，系统不拦任何一次。
- **改后**：每租户每类导出 **10 次/小时**（Redis 计数，键 `export:rate:<kind>:<tenantId>`），
  超限返回 **429** + 可行动文案（「请稍后再试；需要批量取数建议走报表，或联系企业管理员确认是否为本人操作」）。
- **降级方向（有意与登录守卫相反）**：Redis 不可用时**放行** + 指标 `migao.export.guard_unavailable` + WARN ——
  Redis 抖动不该让商家导不出数据；被绕过的后果可由审计事后追。
- **边界**：不做二次确认弹窗、不做导出水印/逐行脱敏。

### 操作日志可查了：设置 →「操作日志」（2026-12-05，issue #9631）

- **改前**：审计一直往 `audit_logs` 写，但**没有给人看的出口** —— 只有一条固定查 `action=login` 的
  `login-logs`，业务写操作的留痕写进去却看不见，出事后只能由 DBA 跑 SQL。
- **改后**：新增 `GET /api/admin/settings/audit-logs` 与设置子页 `/settings/audit-logs`（入口在设置页头部）。
  可按**动作 / 资源类型 / 操作人 / 日期**筛选，表格给「时间、操作人、动作、资源、资源 ID、IP、详情摘要」。
- **口径**：`size` 夹到 1~100（审计表只增）；时间用 ISO-8601，格式错 **422** 而不是静默忽略；
  读失败**不画成空态**（否则「读不到」会被读成「没有可疑操作」）。
- **边界**：行内只给详情摘要（不展开完整 JSON）；不做 Playwright 实栈验收（本机无栈）。

### 写操作审计改成「声明式」：新写端点漏标注会被判红（2026-12-05，issue #9598）

- **改前**：审计靠各 Service 手写 `recordLog`，248+ 个写端点只有 5 处调用；新加一个写接口时
  **没有任何东西会提醒你漏了审计**（与「登录日志页恒空」同族：能力存在、默认不生效、缺失无信号）。
- **改后**：Controller 写端点标 `@AuditLog(action, resourceType)`，切面自动落 `audit_logs` ——
  成功与失败**都**留痕（失败记 `details.error`），带操作人 / 租户 / IP / UA。
  入参按**参数名**脱敏（password / pin / code / token / secret → `***`），手机号 / 邮箱再打码，
  超过 4000 字符记「已截断」。审计写失败**不影响业务**（指标 `migao.audit.aspect_write_failed`）。
- **防漂移**：`tests/unit_ci_workflows/audit_coverage_baseline.json` 记当前未标注的写端点（247 个），
  新增未标注 ⇒ 判红；已标注未缩台账 ⇒ 判红；上限写死在判据里（只许缩短）。
- **首批**：员工管理 5 个（建号 / 改资料 / 删除 / 重置密码 / 启停）+ 工人管理 5 个（建号 / 岗位 / 工序 / 页面 / 重置 PIN）。
- **第二批**：订单 11 个（建单 / 改内容 / 改状态 / 确认收款 / 取消 / 备注 / 退款 / 跟进 / 加急 / 删除 / 改物流）
  + 价格 4 个 + 财务 2 个 + 计件结算 2 个 + 供应商付款 2 个；未标注台账 247 → 226（只许缩短）。
- **第三批**：客户 9 个 + 上传 6 个 + 配置 4 个；未标注台账 226 → 207。
- **第四批**：商品 9 个（含批量上下架 / 导入）+ 知识库 5 个；未标注台账 207 → 193。
  另给**商品导出**（`GET /products/export`）补了 `action=export` 留痕 —— 它是数据离开系统的那一步。
- **脱敏修正**：DTO 入参（如改密请求）此前只做 PII 打码、`oldPassword`/`newPassword` 会**明文进审计**；
  现按 JSON 键名把敏感值替换为 `***`（键名保留），判据 `AuditLogAdviceTest#dtoArguments_areMaskedByJsonKey`。

### 转人工后自动分配给负载最低的在线坐席，并给该坐席发站内信（2026-12-05，issue #9604）

- **改前**：微信客服转人工只建一条「待接待」会话，**没人被安排、也没人知道有人等着** ——
  唯一的「路由」是客户负责人（issue #9588，只认已绑档案的老客户；新顾客永远没人接），
  实际全靠坐席自己盯工作台点「认领」。
- **改后**：转人工建出会话后按算法**自动分配**：同租户 `online`、未满 `max_concurrent_sessions` 的坐席里
  取「进行中会话最少」的一个（并列取最久未变动、再并列取 id）；写路径复用 `assignSession` 的
  会话/额度并发闸（不新开绕闸路径）。分配成功给该坐席发**站内信**：「新的转人工会话」+ 转人工原因，
  点开直达「在线接待」工作台；幂等键 `kf-auto-assign:<sessionId>`（转人工重试不重复轰炸）。
- **边界**：无人在线 / 全部满额 ⇒ **不分配**（会话留在待接待，不伪造接待人）；分配失败或站内信失败
  都**不影响**转人工本身（fail-soft：顾客要的是人工，不是 500）。

### 在线接待：右侧顾客信息默认收起（点「顾客信息」按需展开），新顾客在对话区给建档强引导（2026-12-05，issue #9620）

- **改前**：顾客信息是**常驻第三栏**（`hidden xl:flex w-72`）——1280–1500 宽把中栏挤到 ~330px，
  会话头动作按钮 3+1 换行、顾客名被压没；而「新建 / 关联客户档案」只存在于这一栏里，
  一窄就等于没有引导（只有一行 11px 灰字 + 两个同权重按钮）。
- **改后**：右侧信息**默认隐藏**，会话头「顾客信息」按钮按需展开（✕ / Esc 收起），
  展开时以带阴影的侧栏卡片出现、**推开**对话区而不是盖住它（否则「发送」会被遮）。
  新顾客在对话区顶部给**强引导条**：标题 + 后果说明 + 主按钮「新建客户档案」+ 次按钮
  「关联已有客户」+「稍后再说」；建档/关联成功后自动消失；只在微信客服、有写权限、
  确实没有档案时出现（读取失败不伪装成「没有档案」）。
- **边界**：分诊/状态机/发送链路不变；纯版式与引导层。1280/1450/1920 三档实拍确认。

### 在线接待支持图片消息：坐席能发图，顾客发来的图能直接看到（2026-12-05，issue #9628）

- **改前**：输入区只有文本 —— `KfSendService` 只拼 `text` part、`KfOutboxSender` 只认 text、
  `WechatKfClient` 没有图片发送路径；顾客发来的图片虽然会归档到磁盘（#9200），但消息内容被写成
  `[图片]`、镜像进人工会话时 contentType 恒为 text，且**没有任何读接口** ⇒ 工作台既发不了也看不到图。
- **改后**：坐席选图（png/jpg/gif/webp，≤10MB）→ 后端落盘到本租户目录 → **与文本同一条发件箱**
  （照常扣 48h/5 条预算）→ sender 先 `media/upload` 取 media_id 再 `send_msg(msgtype=image)`；
  顾客发来的图片镜像成 `contentType=image`，工作台按鉴权接口取二进制后渲染（JWT 在 header，
  `<img src>` 拿不到 → 走 blob）。
- **边界**：只加图片；语音/视频/文件仍按占位文本显示（渲染另单）。媒体读接口只认 `out/`、`in/`
  两种 key，租户隔离落在路径/查询条件上，越界一律 404；归档未落盘时前端显示占位而不是空白。

### 登录/登出开始留痕：登录日志页不再恒空（2026-12-05，issue #9591）

- **改前**：`GET /api/admin/settings/login-logs` 按 `action='login'` 读 `audit_logs`，但全仓
  **没有任何一处写入** `action=login` ⇒ 该接口恒返回空页；登录成功 / 失败（含爆破尝试）/ 锁定 /
  登出全部没有结构化留痕，出事无法回答「谁在何时从哪个 IP 登录或被拒」。
- **改后**：员工登录与短信登录（成功 / 失败 / 锁定）以及登出各写一条审计 ——
  `action=login|login_failed|logout`、`resource_type=auth`、带 `ip_address` + `user_agent`；
  失败原因落 `details.reason`（`bad_password` / `user_not_found` / `inactive` / `locked`）。
  登录日志页现在读到的就是这批记录。
- **安全口径**：密码 / 验证码 / token 永不进审计，手机号一律脱敏后落库；审计写失败**不阻断登录**，
  但留 error 日志 + 指标 `migao.auth.audit_write_failed`（静默丢审计比不记更危险）。
- **边界**：平台管理员（`tenant_id=-1`，`audit_logs.tenant_id` 有外键、无对应租户行）与工人 PIN
  登录不在本次范围，只留 WARN + 指标 `migao.auth.audit_unattributed`。

### 微信客服授权失效不再静默：Secret 重置后渠道显示「已过期」并可重新自检（2026-12-04，issue #9578）

- **改前**：企业管理员重置 Secret / 停用应用 / 收回客服权限之后，渠道仍然显示「已接通」，
  顾客消息不发也不回；`expired` 状态有定义、有文案，但**全仓没有一个写入方**（自建应用模式下
  「重置 Secret」是商户唯一的撤销授权手段 ⇒ 这个状态必然发生）。
- **改后**：发消息与拉消息两条链路都会识别**凭证类**失败（企微 `40001` / `40013` / `40014` / `42001`），
  把该渠道置为「已过期」；另有低频复核（默认 10 分钟，复用现有微信客服调度池）兜底。
  业务错（`45009` 频率超限 / `45015` 48h 窗口外等）**不改状态**，不误伤。
  接入页在过期状态给出「重新自检」，自检成功即回到「已接通」，历史会话保留。
- **边界**：48h / 5 条预算、发送语义、配置项均未改动；不做主动外发通知（无可靠通道）。

### 微信客服接入留痕：接入页显示「接入人 · 接入时间」，接入动作落审计（2026-12-04，issue #9577）

- **改前**：`kf_channels` 只有 `created_at`；接入人能知道「什么时候接的、哪个企业的哪个客服账号」，
  但**答不出「是谁接的」**，kf 包也没有任何审计写入 —— 自建应用模式下 Secret 就是企业对平台的授权凭证，
  而企微侧没有「授权给某外部系统」的台账 ⇒ 员工私自接入 / 代运营代填 / 商户事后否认授权都没有可核证据。
- **改后**：渠道行记 `created_by`（users.id）+ `created_by_name`（接入时姓名快照，改名后历史不失真）；
  每次接入写一条审计（`action=bind` / `resourceType=kf_channel` / `resourceId=渠道` /
  `resourceName=客服账号名` / `details={corp_id, open_kfid, auth_mode}` + ip / ua）。
  接入页「已接入渠道」每行显示「接入人 · 接入时间」。
- **存量语义**：功能上线前的渠道两列为 NULL ⇒ 页面显示「—（历史接入）」，**不伪造、不兜底成当前用户**。
- **边界**：不改 secret 加密与自检链路；不改 `kf_outbox` / 会话面；唯一索引与权限（`system:manage`）零变化。

### 物流轨迹追踪整条退场：物流系统已具备该能力，本项目不再额外提供（2026-12-04，issue #9570）

- **改前**：B 端黄金策与 C 端智能客服各有一个「查物流」工具，按订单号去第三方轨迹接口取
  快递公司 / 运单号 / 轨迹节点，并在会话里渲染「物流卡」；商家后台另有物流轨迹查询端点与缓存。
- **改后**：以上整条链路撤下 —— 两个查物流工具、轨迹查询端点与结果模型、轨迹缓存与
  `LOGISTICS_API_URL` / `LOGISTICS_APPCODE` 配置、`LOGISTICS_TRACK` 意图、会话卡 `logistics`
  全部移除。顾客/商家问「物流到哪了」时，AI 如实说明本项目不提供轨迹追踪（轨迹由物流系统提供），
  不再假装查询、不再编造轨迹节点。
- **保留**：一键取号（`WaybillProvider` / 承运商注册表 / 设置页 logistics 域）、
  发货时录入运单号、手填运单号 —— **取号 ≠ 追踪**，取号与发货流程口径未变。
- **判据**：工具面 = 两个工具已从注册表与两端 skill 解绑、`app/core/logistics_trace_cache.py` 已删除；
  行为用例 OR-005 / OR-012 / OR-013 / OR-025 按「能力整体退场」退役（条目保留、断言面改判为存活
  读路径），UI-040 的「C 端不泄漏发货人」断言同步改判；`README` 与相关设计文档不再宣称提供轨迹追踪。
### 在线接待工作台：把微信顾客关联到客户档案，新客户/老客户分开处理（2026-12-04，issue #9574）

- **新客户 = 没有客户档案**：右栏显示「新客户」，给「新建客户档案 / 关联已有客户」两个出口；新建或关联后立刻变「老客户」。
- 绑定后自动带出客户档案：姓名、手机号、标签、负责人、累计订单、最近订单、售后数；同一顾客的历史会话一并回填。
- **负责人路由**：老客户的负责人（`owner_user_id`）在线时，待接待会话自动分给负责人；离线则保持待接待。
- 关联已有客户按手机号/姓名搜索，必须人工确认；已绑到其他档案的顾客拒绝改绑（合并/解绑后续再做）。
- 手机号仍只来自客户档案（企微不提供）；没有就显示「未留」。

### 在线接待工作台：显示顾客微信昵称/头像（2026-12-04，issue #9574）

- 工作台不再一律显示「微信顾客 · 尾号」：从企微 `kf/customer/batchget` 取昵称/头像回填（10 分钟缓存；拉不到仍回落尾号，不影响列表）。
- 列表头像用昵称首字（没有昵称才回落尾号），不再出现「1A / 赵小佩」这种对不上的组合。
- 企微不提供手机号 ⇒ 手机号仍如实显示「未留」；本平台已知客户（CRM）的真名/手机号优先，不覆盖。
- AI 接待段同样优先显示昵称；新增 Playwright 旅程判据：切段后不再残留另一条会话的详情。

### 在线接待工作台：切段不再串台，AI 会话的顾客标识与人工会话统一（2026-12-04，issue #9575）

- 从「待接待」切到「AI 接待」段时，中间不再残留上一条人工会话详情（认领/结束/交还按钮不会挂错会话）。
- AI 会话行的顾客名统一为「微信顾客 · 尾号」，与人工会话一致，坐席能对上同一个人。

### 在线接待工作台重做：先分诊、看得到谁在跟、能结案（2026-12-04，issue #9567）

- 工作台改成「待接待 / 接待中 / AI 接待 / 已结束」四段 + 搜索 + 等待计时，默认先看待接待；
  每行显示可区分的顾客标识（微信顾客·尾号 / 真名）与**接待人**（未分配会明说）。
- 新增：认领、结束会话（必须选原因）、交还智能客服、内部备注、快捷话术；右上角可切值班状态
  （接单中 / 忙碌 / 离线）并显示本人接待量（n/上限）。
- 修：交还智能客服传错 id（传了本地会话 id，服务端永远找不到会话）与响应信封读错（`ok:false` 被当成功）；
  企微「待接入池(state=2)」的会话不再被画成「AI 接待中」。
- 坐席身份按「有接待权限的登录用户」首次进入时自动开通（不新增一套客服员工管理页）。

### 接入微信客服时要绑一名接待人员（2026-12-03，issue #9559）

- 接入页第 4 步改为「建客服账号 + 绑定 1 名接待人员」；已接通的账号若还没有接待人员，页面会明确提示
  「顾客一旦被企业微信转为待接入，这段会话谁也结束不了」，并给出选人绑定入口。
- 口径反转：以前要求「接待人员留空」—— 结果是顾客被企业微信接进待接入队列后无人可结束、AI 与坐席都发不出消息。
  现在绑定后 AI 仍照常接待，接待人员只在异常时接管（可由平台主动结束本段、让顾客下一条消息回到智能客服）。

### 微信客服可以听语音了：语音先转写再作答，转写不可用时如实降级（2026-12-03，issue #9558）

- 顾客在微信里发语音，平台会先把它转成文字再交给智能客服作答（原话归档保留）。
- 语音识别暂不可用 / 超时 / 连续失败时，自动退回原来的「抱歉，语音听不了，麻烦用文字」提示，
  消息照常收下、不会丢；连续失败会暂停 10 分钟后自动重试，模型恢复后无需人工干预。
### 修好「交还智能客服」的最后一步：关段原因不再被数据库约束拒绝（2026-12-03，issue #9556）

- 企微侧已经结束会话，但本地关段会被 `ck_kf_session_remote_close_reason` 拒绝（枚举里没有 `return_to_ai`），
  于是会话一直留在「当前段」；现在约束放行该原因，并且「企微已结束但本地没关」会自动补关，顾客下一条消息正常开新段。

### 微信客服接入页可以绑定「接待人员」了（2026-12-03，issue #9555）

- 客服账号一旦由自建应用托管，企微后台就会禁用接待人员编辑；而账号一个接待人员都没有时，
  被企微推进「待接入池」的会话**谁也结束不了**（AI 与坐席都发不出消息）。
- 现在接入页可拉取应用可见范围内的成员并绑定为接待人员，池中会话因此能被结束、顾客下一条消息回到 AI。

### 微信客服「待接入池」的死会话可以结束了：没有接待人员时直接试 2→4（2026-12-03，issue #9549）

- 顾客被企微放进「待接入池」后，本平台按规定不带接待人员（接入页要求），而结束这种会话通常要先切「人工接待」——
  没有接待人员就切不过去，会话只能一直卡着：顾客发多少条都没人回，商家在企微点「结束会话」也不生效。
  现在「交还智能客服」在拿不到接待人员时会直接尝试结束本段；两种路都失败时，报错会点名「去企微添加接待人员」。

### 微信客服恢复自动回复：后台同步线程补上租户上下文，回调不再 500（2026-12-03，issue #9534 / #9535）

- 修复「顾客发消息后智能客服一条都不回、工作台却显示『AI 接待中』」：AI 回复这一跳在后台线程里
  拿不到租户上下文，被判为未认证访问后整跳被吞掉（不回复、不转人工、也不留任何失败痕迹）。
  现在这一跳自带上下文（进出一致），顾客消息进来就会正常生成回复。
- 修复微信客服回调每次都被判失败并反复重试：回调原文（XML）落库前先序列化成 JSON，
  回调恢复「落地即触发一次同步」，不再只靠 30 秒轮询兜底。
- 失败日志补上原因摘要（`cause=<类名>: <message>`），同类故障下次一眼可归因，不必翻整段栈。

### 知识缺口只统计顾客问的问题（2026-12-03，issue #9563）

- 黄金策（B 端）自查/试验的问法不再计入「知识缺口」；缺口清单与「被问次数」只反映顾客真实需求。

### 回复上一轮选项的编号时，AI 会按该选项继续（2026-12-03，issue #9428）

- 上一轮用「1. … 2. …」列出选项、顾客只回「1」时，编号会被确定性映射到第 1 项并注入上下文，不再退化成通用引导；编号超出范围会先澄清。

### 知识检索能命中多个关键词拼成的问法（2026-12-03，issue #9547）

- 顾客/商家问题被模型拼成「发货时效 多久发货」这类多词 query 时，检索会拆词后任一命中即可（此前整串匹配 ⇒ 一条都不中，回答误称「知识库没有收录」）。

### 自动学到的口径更容易被顾客问法命中（2026-12-03，issue #9544）

- 触发词改从商家原话里的「问 <主题>」派生（如「问多久发货」⇒ 发货），不再拿正解里的答案短语当触发词；抽不出主题词就不落卡，避免「生效但永远不命中」。

### 手动接管转人工能正确读取接待人员（修复企微 95000，2026-12-03，issue #9539）

- 「获取接待人员列表」按企微文档改为 GET + open_kfid 查询参数（此前 POST body 被企微判 95000）：手动接管不再因取不到接待人员而失败，接入页的接待人员告警也能拿到真实人数。

### 微信客服接入页会提示「客服账号绑了接待人员」（2026-12-03，issue #9509）

- 客服账号在企微后台被绑接待人员时，接入页直接告警（人数 + 可能被企微侧接走、本平台发不出消息 + 去后台移除的指引）；读不到不谎报「没有接待人员」。

### 接管转人工后能看到顾客与智能客服的完整对话（2026-12-03，issue #9429）

- 在线接待工作台打开微信客服转人工会话时，消息区顶部新增「转人工前」对话（顾客 + 智能客服原话，只读）；取不到时不显示空壳。

### 知识缺口可一键补成知识卡：预填问题、保存后自动从清单移除（2026-12-03，issue #9526）

- 「知识缺口」每行新增「补知识卡」：点开即预填问题原文与分类，商家只需填答案；保存成功后该缺口自动移出清单（记录保留）。
- 保存失败不会移除缺口；无知识库写权限的岗位看不到该按钮。

### 知识页新增「知识缺口」Tab：顾客问过但没答上的问题按被问次数列出（2026-12-03，issue #9523）

- 智能客服检索知识库未命中时，把归一化后的问题按租户累加（同问题只一行、次数 +1）；
  商家在「知识缺口」里按被问次数补卡，补完下次就能命中。
- 含手机号 / 邮箱 / 身份证的问题**整条不记**；采集失败不影响当次回答。
- 缺口清单支持忽略（留行可追溯）；空态/读失败分开显示，不把没读到画成没有。

### 口径 Tab 新增学习面摘要：学到 / 采纳率 / 命中 / 待审积压（2026-12-03，issue #9521）

- 知识页「口径」Tab 顶部新增一行学习读数：近 30 天学到多少条、采纳多少条（采纳率）、生效中多少条、
  累计命中多少次、待审积压与最久积压天数、冲突组数。
- 空数据不冒充结论：没有学到东西时采纳率显示「—」而不是 0%；统计读失败显式提示「统计没读到」，不画成 0。

### 知识页新增「口径」Tab：商家纠正一次即可审核生效（2026-12-03，issue #9517）

- B 端黄金策从商家纠正里学到的口径，现在有地方审：待审核 / 已生效 / 已退役三态可切换，冲突会提示替换旧卡；
  点「通过」即进入全企业对话规则，「退役」立即失效。
- 空态说清「怎么才会有口径」（在黄金策里纠正一次）；读失败与空态分开显示，不把没读到画成没有。
- 无 `knowledge:manage` 权限的岗位只读查看。

### B 端口径在线捕获：商家纠正一次，即生成一条待审口径草稿（2026-12-03，issue #9516）

- 黄金策（B 端）每轮消息后确定性识别「纠正 / 口径」（纯正则、零 LLM），命中即生成一条 `draft` 口径卡，
  带来源会话与轮次；**未审核前不进 prompt**，发布权仍在商家。
- 噪声与越权沿用既有闸门：闲聊不产卡、PII / 报价整条拒绝、C 端消息不参与；捕获失败只留日志，不影响本轮对话。
- 规则与离线抽取器逐条对齐（parity 判据），只改一侧即 CI 红。

### 黄金策/智能客服跨轮上下文补齐：回「1」按上一轮选项继续 + 微信客服多轮历史与客户身份（2026-12-02，issue #9510）

- B 端黄金策：上一轮 choice 卡的可选项（编号 + 文案）进入模型上下文；用户回「1 / 第1个 / 第一个 / ①」时确定性映射到对应选项，不再退化成通用引导，答卡轮也不再被误判换域。
- C 端微信客服：回复请求带上最近 12 轮（顾客 + AI）历史与 `external_userid`，内核按多轮历史生成；同一顾客跨会话身份稳定。
- 同一轮用户消息不再在历史里出现两遍（落库后又被入口追加）。

### 微信客服接入页讲清「接待人员留空」与被接走后的恢复路径（2026-12-02，issue #9507）

- 接入引导第 4 步从「给这个账号加接待人员」改为「**接待人员留空**」：企业微信那边一旦有人接起会话，
  本平台的 AI 与坐席就都发不出消息（企微只允许在「未处理 / 由智能助手接待」时由接口发消息），
  只能结束本段、等顾客下一条消息回到智能客服。
- 新增「接通后怎么用」三条：智能客服先答 / 转人工只在本平台且不影响收发 / 已被企微侧接走时
  工作台会在发送前提示并给「结束本段」。

### 浮球收起态改为标准「侧边折叠把手」（2026-12-02，issue #9504）

- 收起后不再是「半个浮球」（视觉上像被裁掉一块），改为**贴右边缘的浅色窄把手**（20×44、白底细边 + 轻阴影、
  左向 chevron）；与浮球垂直中心对齐，hover 略变宽、图标转主色。
- 收起/展开有 180ms 滑入过渡，不再"突然冒出来"；「隐藏」角标平时不显示（**鼠标移到浮球上才浮现**，触摸设备常驻）。
- 行为零改动：可逆、偏好持久化、外部入口、浮球安全区、面板四模式全部不变。

### 浮球隐藏控件改成「长在球上的角标」+ 唤出条改成半个浮球（2026-12-02，issue #9498）

- 「隐藏到右侧」从**独立悬浮的小白圆**改为**浮球右上角的角标**（白底细边、压住球面 8px，hover 变主色）——
  不再像页面上多出来的一个孤点。
- 隐藏后的唤出条从 36×56 圆角矩形改为 **28×56 的半个浮球**（`rounded-l-full`，与球同一渐变），
  读作「球滑进右边、露出一半」；hover 时向右滑出一点（28 → 44）。
- 行为零改动：可逆、偏好持久化、外部入口、浮球安全区、面板四模式全部不变。

### 黄金策浮球可缩到右侧隐藏、再点唤出（2026-12-02，issue #9496）

- 商家端右下角黄金策浮球（FAB）上方新增「隐藏到右侧」小圆钮：点击后 FAB 收成贴右边沿的唤出条，
  点一下即恢复 —— 常驻浮球由商家自己控制，不必再靠「挪窗口/截图避开」。
- 隐藏偏好存本机（`mibao_assistant_fab_hidden`），换页/刷新不闪回；唤出后清除。
- FAB 自身位置尺寸（右下 56×56）与面板四模式（居中 / 全屏 / 最小化 / 关闭）行为零改动；
  日报卡等外部入口照常打开面板。

### 状态 2/3 发不出消息：工作台事前拦住 + 发送前按企微真实状态拒绝（2026-12-02，issue #9494）

- **病**：#9457 承诺的「界面层事前说明 + 一键结束本段」**只加了 import 与回调，从未渲染**
  ⇒ 企微侧处于 2（排队等人工）/ 3（由人工接待）时，坐席照常输入、写完才看到「发送失败（95018）」，
  48 小时额度还白扣一条；且 `kf_session_remote.state` 从不刷新，界面的 `kfState` 可能是旧的。
- **改法**：
  ① 工作台 `kfState ∈ {2,3}` ⇒ 输入框与发送禁用 + 说明原因 + 「结束本段」（失败原因原样可见）；
  ② 入队前用企微 `service_state/get` 取**真实**状态：2/3 ⇒ 明确拒绝、**不扣额度、不写 outbox**；
  ③ 收消息时刷新状态并回写 ⇒ 「池中自动拉回」不再读陈旧列，真正生效；
  ④ 探测失败 fail-open（按本地旧值继续），不因企微抖动把坐席挡死。
- 口径不变：2/3 态下企微**仍然不允许任何第三方发消息**（`kf/send_msg` 仅 0/1）；转人工只在**本平台**发生，
  企微状态恒保持 1（#9462）。走查清单 / `scripts/kf-verify.py` 的第 2 步期望同步改成「保持 1 且可直接回复」。

### 客服功能可验证：一条命令分清「产品 / 配置 / 企微规则」（2026-12-01）

- `scripts/kf-verify.py`（只读）：5 条判据 —— 渠道 `active` / 会话带 `kfState` / 状态在 0..4 /
  发送失败带错码 / 2·3 态下没有「成功发送」；退出码 0 才开验。
- `docs/testing/kf-verification-runbook.md`：走查 5 步，每步期望读数写死
  （AI 接待 → 转人工进 2 → 企微接管 3 → 结束本段回 AI → 失败看错码）。

### 资金流水夹具不再跨月漂移（2026-12-01，issue #9484）

- **病**：`ftx_eval_7043_*` 用 `occurred_at = NOW()` 插一次（`ON CONFLICT DO NOTHING` ⇒ 永不更新），
  过了当月就漂出「本月窗口」；FN-001 断的是 `finance_api.items` 非空（工具默认查本月）
  ⇒ **一跨月必红**，而库里明明有流水（2026-12-01 实测：模型已用正确的 `2026-11-01~2026-12-01`，
  仍 `items=0`）。典型**时间炸弹夹具**（同 #9451）。
- **改法**：收敛段把 `occurred_at` 复位到「现在 − ord 天」；判据加 1 条（第 5 条）。
- 关联：#9481（种子收敛段）、#9479（时间基准，已让模型不再编造窗口）。

### 评测种子可收敛：被改过的行能修回种子值（2026-12-01，issue #9481）

- **病**：两份种子全用 `ON CONFLICT (id) DO NOTHING`（**幂等 ≠ 收敛**）⇒ 被写用例改过的行永远修不回来，
  「种子说 stock=1000 / 有主图 / 有岗位」与「库里 stock=0 / 无主图 / 岗位被删」长期并存。
  三条评测用例恒红且**归因错**（看着像 agent 不干活）：
  PR-002 缺货 total 期望 0 实际 4、PR-135 `IMAGE_SOURCE_MISSING`、HR-002 `role_manage roles=0`。
- **改法**：两份种子加**收敛段**（`UPDATE products ... deleted = 0` + 岗位 `ON CONFLICT (id) DO UPDATE ... deleted = 0`），
  只收敛**种子声明拥有**的 id，不动用户数据。
- **判据**：`test_eval_seed_convergence.py` 4 条（有收敛段 / 覆盖全部自有商品 / 岗位 DO UPDATE / 位于末尾）；MC-100。

### 微信客服：企微侧接管时「事前」说清发不出去 + 池中会话自动拉回（2026-12-01，issue #9457）

- **病**：顾客被企微推进「待接入池」(2) 或由企微侧人工接待(3) 后，`kf/send_msg` 一律 95018；
  界面却照常让坐席写完再报「发送失败」——**把平台限制伪装成产品 bug**；池中会话还会一直挂到 48h 过期。
- **改法**：
  ① 列表/详情下发 `kfState`（企微会话状态），前端 `kfCanReply/kfBlockedReason` 事前判断；
  ② 发不出去时会话显示原因 + 「结束本段」按钮（调 `return-to-ai`）；
  ③ 顾客在池中发来消息时，后端**自动结束本段**（5 分钟冷却、失败只记日志不打死同步），
     顾客下一条消息即回到智能助手接待。
- **判据**：`kf-session-status.test.ts` 15 条（新增 4：未下发不拦 / 0·1·4 可发 / 2 与 3 不可发且点名原因）；
  后端 `KfSessionIngestServiceTest` 11 条（新增 3：池中自动拉回 / 拉回失败不影响收消息 / state=1 不触发）。
- **边界**：本平台仍然**无法**在 2/3 状态下发消息 —— 这是企微规则，本改动只让它可预期、可恢复。
### agent 现在知道今天几号（Layer 0 时间基准）（2026-12-01，issue #9467）

- **病**：线上问「今天是几月几号」，米宝答 **2026 年 9 月 2 日**（真实 2026-12-01，差 3 个月）。
  `app/` 全仓 grep：**没有任何地方**把当前日期放进上下文 ⇒ 模型只能猜。
  后果不止问日期：所有相对时间（今天/本月/最近一周/上个月对账）都被换算到**编造的窗口** ——
  评测 FN-001 就是这样红的（`get_transactions(2026-09-01~2026-09-30)` ⇒ `items=0`，而库里当天有 30 条流水）。
- **改法**：`base_skill._time_anchor()` 作为 **Layer 0**（System Prompt 最顶）注入
  「今天是 YYYY-MM-DD（星期X），当前时间 HH:MM，时区 Asia/Shanghai」+ 明令禁止编造日期/用猜测区间查数。
  **每回合现算、不进 `_PROMPT_CACHE`**（缓存跨天 = 「今天」永远是那天）。
- **判据**：`test_prompt_time_anchor.py` 5 条（真日期 / 可注入时刻 / 不缓存 / 禁编造文案 / 位居最顶）；MC-099。
- **连带**：三个 prompt 长度上限按实测上抬（order 16000 / knowledge 7800 / customer_aftersales 10000 /
  customer_general 8600），增量是等长机械注入、无可 trim —— 未放宽任何断言语义。
### 微信客服：转人工只在本平台发生（企微状态恒保持 1）（2026-12-01，issue #9461）

- **裁定**：不遵循企微的转人工规则 —— 顾客要人工时由我们建本地人工会话、AI 让位，
  **企微会话状态保持 1**（只有 0/1 允许 `kf/send_msg`，切走就等于我们工作台发不出消息）。
- **固化**：`KfHandoffNeverEntersWecomHumanStatesTest` 4 条静态判据（transferToHuman 不得调状态变更 /
  全仓不得推入池 / `STATE_HUMAN` 只许出现在恢复路径 / AI 让位靠本地会话判断）。
- **红证**：给 `transferToHuman` 加一行 `transServiceState(..., STATE_HUMAN)` ⇒ 2 条判据当场红。
### ai-agent 部署腿也做数据库可达性预检（2026-12-01，issue #9465）

- **病**：ai-agent 的库连接来自 `.env.ai-agent` 的 `DATABASE_URL`，与 `.env.admin-api` 的 `RDS_HOST` **各自漂移**；
  而既有 `rds-preflight` 在 `BUILD_SERVICE=ai-agent` 时整块跳过 ⇒ 容器 `/health` 200、`/api/version` 200，
  实际 `POST /api/chat/sessions` 500（`gaierror: Name or service not known`），评测第一步就死而"健康"一直绿。
- **改法**：新增 `ai-agent-db-preflight` 块 —— 从 `.env.ai-agent` 的 `DATABASE_URL` 抽 host:port，5s 内建不了 TCP ⇒ 中止部署。
- **判据**：`test_swas_deploy_ai_agent_db_preflight.py` 4 条（不可达即红并点名 host 与 gaierror 形态 / 可达放行 /
  缺配置跳过不判绿 / 其它服务腿不受影响）。
### ai-agent 的 `/health` 带依赖读数（能看见「为什么挂了」）（2026-12-01，issue #9465）

- **病**：`/health` 只回 `status=healthy`；2026-12-01 `DATABASE_URL` 主机名解析不了（`gaierror`）、业务全挂，
  而容器健康检查、部署腿、`/api/version` 全绿 —— 只能靠顾客报「AI 不说话」发现。
  且 `/ready` 只回 bool，**原因被吞掉**，翻日志才知道是 DNS。
- **改法**：`check_readiness_report()` 并行探测，每个依赖给 `{up, detail}`（`detail` = 异常类名 + 原文）；
  `/health` **恒 200**（存活语义）但 `status` 变 `degraded` 且回 `checks`；`/ready` 503 时带同一份 `checks`。
  顺带修掉「DB 一挂就 return ⇒ Redis 读数取不到」。
- **判据**：`test_health.py` 8 条（新增 4：gaierror 原文透出 / DB 挂仍探 Redis / `/health` 200+degraded / `/ready` 503+原因）、
  `test_main.py` 1 条（契约改为带 checks）；MC-009 用例文本同步。

### 微信客服池中会话可自动还给 AI（接待人员三级解析，无需配置）（2026-12-01，issue #9455）

- **病**：顾客进了「待接入池」（`service_state=2`）后，企微不允许 `2→4`，必须先 `2→3`（由人工接待）；
  而 `→3` **必须**带 `servicer_userid`（企业成员 userid），我们库里该字段常年为 NULL
  ⇒ `95014 user is not a servicer` ⇒ 池中会话既不能转人工也不能还给 AI，只能等 48h 过期。
- **改法**：`→3` 前按三级来源解析接待人员 ——
  ① 会话自己的 `servicer_userid`（企微人工接待时回填的真值）；
  ② 该客服账号的接待人员列表（`kf/servicer/list`）里第一个「接待中」成员；
  ③ 都没有 ⇒ 明确报错并指明去企微客服工作台添加。
- **判据**：`KfTransferServiceTest` 8 条（新增「优先用会话真值」「无接待人员明确报错」）、
  `WechatKfClientTest` 新增「只取 status=0」。
- **刻意不做**：配置页「默认客服」—— 那是让人手工镜像企微已有的数据。

### 建会话 500 带回异常类名（临时诊断，定位后回退）（2026-12-01，issue #9448）

- **病**：`POST /api/chat/sessions` 线上 500，但全局处理器只回裸 `Internal Server Error`，评测第一步死、两轮定位都靠猜。
- **改法**：`create_session` 包一层 try/except，500 响应体带 `create_session_failed: <异常类名>: <首 300 字>`，日志打完整 traceback。仅本端点、需登录。
- **判据**：调用该端点 ⇒ 若仍 500，响应体可读出异常类名与原因。
- **边界**：**临时手段**，定位后立即回退（不留长期暴露内部报文的口子）。

### 救援接口失败不再只回 500（带回企微错码）+ trans(3) 带 servicer_userid（2026-12-01，issue #9440）

- **病**：`return-to-ai` 线上连续两次只回「服务器内部错误」，企微错码被吞 ⇒ 无法定位（00:22 / 07:35 各绕一轮）。
- **改法**：`KfSessionAdminService.returnToAi` 捕获 `KfApiException`，返回 `{ ok:false, error:"wecom kf errcode=… msg=…" }`（HTTP 200）；成功返回 `{ ok:true, steps… }`。`WechatKfClient.transServiceState` 增带 `servicer_userid` 的重载（目标 3 = 由人工接待时企微要求该参数），恢复链 `2→3` 时下传 `kf_session_remote.servicer_userid`。
- **判据**：`KfSessionAdminServiceTest#returnToAiSurfacesFailure`（抛 95011 ⇒ 返回体含 95011）+ `KfTransferServiceTest#returnToAiFromPool`（5 参断言）。
- **边界**：若企微仍拒 `2→3`，下一步把 `servicer_userid` 纳入渠道配置（另单）。

### 工作台正在看的对话改成 2 秒刷新（2026-12-01，issue #9443）

- **病**：列表与详情共用一条 5 秒轮询 ⇒ 坐席盯着一段对话时，顾客新消息要过 5–10 秒才出现（实测入库只要几秒：顾客 07:44:1x 发，07:44:17.605 入库，慢的是前端），接待起来像"卡住"。
- **改法**：拆两条腿 —— 列表仍 5 秒（聚合视图，刷太快白压库）；**当前打开的那段对话 2 秒**（只刷用户正在看的一段）。
- **判据**：`human-sessions` / `human-sessions-kf` 页面用例 **18 passed**；`tsc --noEmit` 0。
- **边界**：真正下限是入库延迟（回调是否生效），本次只修"前端呈现慢"这一段；未做「最后更新 N 秒前」读数。

### 会话状态 ID 纠正（2=待接入池 / 3=人工接待）+ 恢复走合法变迁链（2026-12-01，issue #9438）

- **纠正**：企微 `service_state` 的 2 是**待接入池排队中**、3 才是**由人工接待**（文档 94669）。我们此前把 2 当成人接待（`KfSessionEndListener.STATE_HUMAN = 2`）。
- **由此解释的三件事**：① 转人工调 `trans(2)` 实际把顾客丢进**待接入池**；② 池状态下 `send_msg` 被拒 ⇒ **95018**；③ 恢复链路全断 —— `2→1`、`2→4` **都不是合法变迁**（线上 `return-to-ai` 报 500 就是这个）。
- **改法**：`return-to-ai` 分级恢复 —— state ∈ {0,1} 幂等返回；state=3 ⇒ `trans(4)`；state=2 ⇒ **先 `trans(3)` 再 `trans(4)`**（唯一合法出路），随后 `closeSession`，顾客下一条消息开新段（state=0）由 AI 接待。返回值带 `stateBefore/steps/needNewMessage` 读数，不再只回 500。
- **判据**：`KfTransferServiceTest#returnToAiFromPool`（InOrder 断言 3→4 + 关段）+ `#returnToAiFromHuman`（只 4）+ `#returnToAiIsIdempotent`（state=1 不打企微不关段）；**红证**：删掉池分支的 `trans(3)` ⇒ `returnToAiFromPool` 报 `Argument(s) are different`。
- **边界**：恢复后**必须等顾客再发一条**才开新段（state 4 不接受 API 变更）；#9433 已让转人工不再改企微状态，本条只用于**存量卡死会话**救援。

### 新增「交还智能客服」：把卡在人工接待的会话救回来（2026-11-30，issue #9436）

- **病**：会话一旦被切到 `service_state=2`（人工接待），**没有任何出口能切回「由智能助手接待」** —— 企微只在 state 0/1 允许 `kf/send_msg`，于是 AI 说话被拒、坐席说话被拒（95018 `send msg session status invalid`），顾客侧彻底哑掉。工作台也没有「结束接待 / 交还」按钮；`endSession` 的事件联动在真机上没把段落关掉（22:29 实测 `state=2, closed_at=null`）。
- **改法**：`POST /api/admin/kf/sessions/{sessionId}/return-to-ai`（权限 `agent:session`）—— `trans_service_state(1)` + 本地 `state=1`（幂等：已是 1 就不打企微），并把该 AI 会话下 `waiting`/`active` 的人工会话直接标 `ended`（**不**发布 `SessionEndedEvent`，避开那条在真机上没生效的联动）。之后 AI 靠「有没有人工会话」自然恢复，会话段不关闭、历史连续。
- **判据**：`KfTransferServiceTest#returnToAiTransitionsToState1`（state=2 ⇒ `trans(…,1)` + `updateState(1)`）+ `#returnToAiIsIdempotent`（已是 1 ⇒ 不调 trans）+ `KfSessionAdminServiceTest#returnToAiEndsHumanSessions`；**红证**：删掉 `trans(…,1)` ⇒ 第一条报 `Wanted but not invoked`。
- **边界**：只处理当前段未关闭的会话；不做「交还给指定客服/队列」；本单先发接口（前端按钮随后）。

### 微信客服「发送失败」现在会带上企微错误码（2026-11-30，issue #9422）

- **病**：坐席在工作台回了一句，界面显示已发出（蓝气泡），顾客微信里没收到；会话列表只有一句「发送失败」，**没有原因**。而 `kf_outbox.fail_type` 里其实存着企微的 errcode —— 链路上没有任何一层读它（`selectLatestStatus` 只取 `status`，列表/详情 DTO 没有这个字段）⇒ 坐席不知道该改内容、该等窗口、还是该找人。
- **改法**：`KfOutboxMapper.selectLatestFailType` 取最新一条出站的 `fail_type`，`KfSessionStatusProvider` 补给列表与详情（`sendFailType`）；前端 `kfSendStatusLabel(status, failType)` 在 `failed` 时拼上「企微错误码 N」，详情页额度行同一行也显示。
- **不猜语义**：**不做**「45015 ⇒ 超过 48 小时」这类码表 —— 语义以企微文档为准，编一份就等于在商家屏上印刷未经验证的结论；错码本身是可行动的。
- **判据**：`KfSessionStatusProviderTest#exposesSendFailType`（透出 45015）+ `kf-session-status.test.ts`（failed 带码 / 无码不编造 / 非 failed 不挂原因）；红证 = 删掉 provider 里那行 `setSendFailType` ⇒ 服务端用例具名失败。
- **边界**：本单只让原因可见，**不修**「为什么发不出去」（要拿到真实错码再定位，见 issue 后续）。

### 坐席回复发不出去的根因修复：转人工不再把企微会话切到「人工接待」（2026-11-30，issue #9432）

- **根因（企微官方文档原文）**：「当微信客户处于『新接入待处理』或『由智能助手接待』状态下，可调用该接口给用户发送消息」⇒ `kf/send_msg` **只在 service_state = 0/1 时可用**。而我们的转人工把会话切到 `trans_service_state(2)`（由人工接待），于是转人工之后的**所有出站**（坐席回复、转人工提示）都被企微拒收 —— 真机吻合：20:35 AI 回复正常（state=1），20:36 转人工切 2，20:43 坐席发「你好」⇒ `sendStatus=failed`。
- **改法**：转人工**不再**调 `trans(2)`、不再 `updateState(2)` —— 我们的「人工接待」发生在**自己的工作台**，对企微而言消息始终由企业应用发出，会话保持 state=1；AI 是否让位改由**本地** `agent_sessions`（存在 `waiting`/`active` ⇒ 让位）判断。
- **连带**：人工会话结束后不再联动关闭企微段（`KfSessionEndListener` 的 `state==2` 门不再成立）⇒ 会话留在同一段、AI 自然恢复，历史连续性更好。
- **判据**：`KfTransferServiceTest#transferOk`（`never()` 调 `trans(...,2)`、`never()` `updateState`）+ `KfAiReplyLoopTest#staysSilentWhileHumanHandles`（有人工会话 ⇒ 不生成、不转人工）；**红证**：把 `trans(2)` 加回去 ⇒ `transferOk` 报 `NeverWantedButInvoked`。
- **边界**：若商家同时在**企微客服工作台**里接待，我们的模型与企微状态会不一致（产品定位是我们自己的工作台）；48h/5 条额度仍按「顾客发一条 ⇒ 窗口重置」（与文档一致）。

### 转人工后顾客发的消息现在能看到（坐席不再面对空白会话）（2026-11-30，issue #9424）

- **病**：转人工后顾客继续说话，**工作台看不到**。根因：工作台详情读 `agent_messages`，而顾客消息只写 `session_messages`（`KfSessionIngestService`），两条链路互不相通（2026-11-30 真机：顾客发了「我选择1」，坐席屏上一直停在转人工那一句）。
- **改法**：入库时若该 AI 会话存在 `waiting` / `active` 的人工会话，把顾客这条消息**镜像**进 `agent_messages`（`senderType=customer`）。没有人工会话时不写（副本没人读，还会让 `messageCount` 虚高）；镜像失败只记日志（消息本体已落库，不打断同步轮）。
- **判据**：`KfSessionIngestServiceTest#mirrorsCustomerMessageIntoHumanSession`（有会话 ⇒ 写入 `as-1`、`senderType=customer`、正文一致）+ `#doesNotMirrorWithoutHumanSession`（无会话 ⇒ 不写）；**红证**：删掉镜像调用 ⇒ 前者具名失败。
- **边界**：只镜像**入库时**已有的人工会话；转人工之前的历史仍走 AI 上下文快照（另一条腿）。

### 转人工时给顾客发一句提示（不再「静默转人工」）（2026-11-30，issue #9420）

- **病**：AI 回复被判不可投递（生成失败 / 空文本 / 中间过程 / 无权承诺 / 无工具支撑的数值）时，系统会 **fail-closed 转人工** —— 但 `KfAiReplyLoop.escalate()` 只建人工会话、**不给顾客发任何一句话** ⇒ 顾客侧是**纯沉默**（2026-11-30 真机：顾客问「我要买卧室的，尺寸是3.2*4.2」后一直没收到回复，实际是 20:36:15 已转人工排队）。这比回错更糟：顾客不知道在等谁、商家以为 AI 还在接待。
- **改法**：转人工**成功之后**，通过 `KfSendService.enqueueReply` 发一句固定文案「已经为您转接人工客服，请稍等片刻～」（走与 AI 回复同一条出站链路 ⇒ 48h 窗口 / 条数预算 / 卡片规则照旧生效）。**转人工失败则不发**（不许让顾客等一个不存在的人）；提示入队失败只记日志（不打断同步轮）。
- **判据**：`KfAiReplyLoopTest#handoffNoticeIsSentToCustomer`（不可投递 ⇒ outbox 恰 1 条且正文是提示）+ 既有 6 条转人工用例改为「唯一允许的出站只能是提示」；**红证**：删掉 `enqueueReply(...HANDOFF_NOTICE)` ⇒ 该用例具名失败。
- **边界**：文案固定、不走 LLM；不解决「AI 为何报出无工具支撑的数值」（ai-agent 侧口径，另单）；不做「人工多久没接再催一句」。

### 在线接待里 AI 会话的对话补上 AI 那半边（2026-11-30，issue #9418）

- **病**：#9415 上线后真机复探发现，坐席点开「AI 接待中」的会话，只看到顾客自说自话（「在吗」「有哪些商品」），**一条 AI 回复都没有** —— 因为 KF 链路两个方向分开存：顾客 → `session_messages`，**AI → 只进 `kf_outbox`**（`KfAiReplyLoop` 不写 `session_messages`），而只读面只读了一边。功能目的是「看 AI 答得对不对」，只显示一半等于没达成。
- **改法**：`KfOutboxMapper.selectAcceptedBySession(...)` 取该会话**已发出**（`status='accepted'`）的出站行，取 `parts` 里的文本段，过 `KfPlainText.toPlain`（库里是发送前原文），与 `session_messages` 合并后按时间正序。`failed` / `unknown` 不冒充已发送；卡片等非 text 段跳过、不编造。
- **判据**：`KfSessionAdminServiceTest#messagesMergeAssistantReplies`（一条 user + 一条 outbox ⇒ 输出必须 `user, assistant` 且 AI 文本已归一）；**红证**：删掉合并那段 ⇒ 该用例具名失败（实际只剩 user）。
- **边界**：出站只取 `accepted`；失败/未知状态看发送状态面，不在对话流里冒充。

### 在线接待工作台显示「AI 接待中」的会话，可一键接管（2026-11-30，issue #9414）

- **改前**：`/agent-workspace/human-sessions` 只列**转人工**会话（`/api/admin/agent-sessions`），AI 正在答的会话在这一页完全看不见 —— 坐席屏上只有「暂无转人工会话」，无从判断 AI 答得对不对。
- **改后**：左侧新增**独立分组**「AI 接待中 · N」（琥珀色竖条 + 徽标，与下面转人工分组的蓝绿状态标一眼可分）；只列**微信客服来源**、当前段未结束、且**没有**等待/进行中人工会话的段。点开是**只读**对话（**没有输入框** —— 插话会与 AI 抢答），右上「接管转人工」走与顾客自己点「转人工」**完全相同**的链路，接管成功后该段从 AI 分组移到转人工分组。
- **接口**（新增，权限同 `agent:session`，租户只来自登录上下文）：`GET /api/admin/kf/sessions/ai`、`GET /api/admin/kf/sessions/{id}/messages`（只读 `session_messages`）、`POST /api/admin/kf/sessions/{id}/takeover`。
- **判据**：后端 `KfSessionAdminServiceTest`（SQL 必须带 `NOT EXISTS … status IN ('waiting','active')` 与租户条件、只读对话映射、接管必须委托 `KfTransferService`）；前端 `kf-ai-sessions.test.ts`（每行带 `kind:'ai'` + 徽标 + 说明、按最后消息倒序、缺 id 不炸）。
- **边界（照实）**：① 不做「坐席直接插话不转人工」（与 AI 抢答需要另一套状态机，另单）；② 不列网页/H5 来源的 AI 会话（用户口径：本页只做微信客服）；③ 不做未读计数（KF 侧无已读回执）。

### 微信客服里的回复不再露出 Markdown 星号（2026-11-30，issue #9412）

- **病**：企业微信客服的 `text` 消息**不渲染富文本**，而回复内核按 Markdown 产出 ⇒ 顾客在微信里看到字面 `**窗帘布帘**`（2026-11-30 线上截图实证），分节标题全变成带星号的一行。
- **改法**：新增 `KfPlainText.toPlain(...)` 做**确定性收敛**（`**粗体**`/`__粗体__`/`### 标题`/`` `代码` ``/`[文字](链接)`/`- 列表`/分隔线/连续空行），在**唯一出站口** `KfOutboxSender` 与欢迎语直发 `KfSyncWorker.sendWelcomeSafely` 各过一道；只去标记字符，**不改写句子、不截断、不动数字**，且幂等。
- **判据**：`KfPlainTextTest`（用线上真实回复片段断言输出不含 `**`、编号与价格一字不动、幂等、null 原样）+ `KfOutboxSenderTest.sendsPlainText`（发出内容已归一）；红证 = 摘掉 `toPlain` ⇒ 该用例具名失败。
- **未固化（照实）**：ai-agent 的提示词未改（模型仍可能产出 Markdown，由本收敛件兜底）；卡片消息（`KfCardRenderer`）不走这条链路。

### 微信客服接入页补上页面级留白（标题与卡片不再贴边）（2026-11-30，issue #9408）

- **病**：`/settings/wechat-kf` 根元素只有 `space-y-6`、没有 `p-6`，而布局外壳那层白色圆角卡片**自身没有 padding**（padding 由各页面自己给）⇒ 「返回企业设置」、标题、副标题、`接入流程` 卡片全部贴着卡片边线，与同族 `/settings`（`p-6`）不是一套视觉；用户 2026-11-30 截图反馈「整个页面的样式比较乱」。
- **改法**：根元素补 `p-6`（与 `/settings` 同款），并把本页登记进 `tests/unit/pages/page-shell-padding.test.ts` 的页面清单（类级守卫：新页面漏留白即红）。
- **判据**：`page-shell-padding.test.ts` ⇒ 3 passed；红证 = 去掉 `p-6` ⇒ `src/app/(dashboard)/settings/wechat-kf/page.tsx 根元素带页面级 p-6` 具名失败（实测 `expected '  return (\n    <div className="space…' to contain 'p-6'`）。
- **未固化（照实）**：仍只钉清单内的页面 —— 「全仓都要 p-6」需要 18 条例外（对话 / 画布 / 全高布局各有留白方案），理由写在测试文件头注。

### 微信客服不配回调也能收到顾客消息（轮询兜底补上「心跳置脏」）（2026-11-30，issue #9409）

- **病**：`KfSyncWorker` 只拉 `dirty_at IS NOT NULL` 的游标，而 `dirty_at` **全仓只有企微回调会写** ⇒ 回调未配置 / 回调失败时，顾客消息**一条都进不来**（线上实测：顾客发「在吗」后 `kf_session_remote` 0 行、`/api/admin/kf/stats` 会话数 0），而接入页明写「不配『API 接收事件』也能用，延迟 ≤30 秒」——承诺与实现不一致，且没有任何告警。
- **改法**：`poll()` 每轮**先** `markAllActiveDirty()`（把所有 `status='active'` 渠道 upsert 成 `dirty_at = NOW()`），再走既有 `claimDue`；置脏放**独立 try**，失败只退化为「只拉回调置脏的渠道」，不打死整轮同步。回调加速链路（`KfCallbackService.markDirty`）一字未改。
- **用户可见变化**：没配回调的商户，顾客消息现在也能在 ~30 秒内进系统并被智能客服接待。
- **判据**：`KfSyncWorkerTest` 新增 `pollMarksActiveDirtyBeforeClaiming`（置脏先于领取）与 `pollSurvivesSweepFailure`（置脏抛异常仍领取）；红证 = 删掉置脏调用 ⇒ 前者具名失败。
- **未固化（照实）**：`markAllActiveDirty` 的 SQL 没有单独的真库判据（由 CI 的 admin-api 腿 + 上线后 `/api/admin/kf/stats` 的 `sessions` 读数复探）。

### 存量商户的欢迎语与 AI 客服名称统一到「智能客服」（2026-11-30，issue #9400 / #9406）

- **形态**（C 端对客称谓已裁定统一为「智能客服」，不称米宝 / 词元 / AI 客服助手 —— 见 #9301 / #9308 / #9328）：#9374 让欢迎语**真的发出去**之后，两条**存量漏网**同时有了用户可见后果 —— ① **C 端欢迎语**：`tenant_ai_configs.greeting_template` 的**列默认值**与「用旧默认值建过的行值」都还是「您好，我是 AI 客服助手，有什么可以帮您？」，而取值是**租户配置优先**（PR #9396 只改了代码兜底 `KfSyncWorker.DEFAULT_GREETING`，压不过行里的值）⇒ 顾客进会话被旧文案问候；② **商家端名称**：`tenant_ai_configs.bot_name = '词元'` 是早期种子 / 人工设置留下的**退役品牌名**（V219 只回填了逐字 `'米宝'`、V220 只改了列默认值 ⇒ 都没覆盖它）⇒ 商家端「AI 客服名称」仍显示「词元」。
- **改法（两条迁移，都只动逐字旧值）**：`V221__set_greeting_template_default_smart_service.sql` 把 `greeting_template` 的**列默认值**推到「您好，我是智能客服，有什么可以帮您？」并**逐字相等**回填旧文案行；`V222__backfill_tenant_bot_name_cyyuan_to_smart_service.sql` **逐字相等**回填 `bot_name = '词元'` → `'智能客服'`（只有一条 `UPDATE`，列默认值归 V220）。两条迁移都显式 `BEGIN; … COMMIT;` 且幂等（第二遍 `UPDATE 0`）。
- **用户可见变化**：存量商户的 C 端欢迎语不再出现「AI 客服助手」；商家端「AI 客服名称」不再出现「词元」。
- **不变（保护面）**：匹配面是**逐字相等**、不是 `LIKE` —— **商户自定义值一个字不动**（`'词元小助手'` 这类含旧名子串的自定义名、含旧文案片段的更长自定义欢迎语）；NULL 不动；行数不变；`schema.sql` 与已发布的 V219 / V220 一字未改（sha256 指纹账本冻结）；设置页仍可自由命名（只影响商家端展示）。
- **判据**：`tests/unit_ci_workflows/test_v221_greeting_template_default.py`（真库四行夹具 = 旧文案 / 含旧文案的自定义串 / 另一条自定义欢迎语 / NULL ⇒ 只有第一行变；迁移**前**新插入一行落旧文案、迁移**后**落新文案；两遍幂等 `UPDATE 1` → `UPDATE 0`；链尾守卫 = 迁移链里**最后**一条设置该列默认值的迁移必须是新文案；静态 = `WHERE` 逐字相等 + 恰好一条 `ALTER … SET DEFAULT` + 只写 `greeting_template`/`updated_at` + 显式事务）+ `tests/unit_ci_workflows/test_v222_bot_name_cyyuan_backfill.py`（真库四行夹具 = `'词元'` / `'词元小助手'` / `'小美'` / NULL ⇒ 只有第一行变；两遍幂等 `UPDATE 1` → `UPDATE 0`；**零 `ALTER`**；静态 = `WHERE` 逐字相等 + 只写 `bot_name`/`updated_at`）。红证：把 `WHERE` 物理改成 `LIKE '%AI 客服助手%'` / `LIKE '%词元%'` ⇒ 真库判据具名红（含旧值的**自定义行**被改）+ 静态判据同时具名红。
- **未固化（照实登记）**：① 已被商户**自己改过**的欢迎语 / 名称不回填（本来就是商户数据，本单不做「猜哪些是系统值」）；② 回滚 SQL 只登记在迁移头注（本仓迁移无 down 机制），且回滚会覆盖「回填后又被商户改成同一句」的行；③ `channel_configs` 等 JSON 里商户自己写的「词元」不在本单射程。

### 工作台顶部显示微信客服运营指标：会话数 / AI 解决率 / 平均首响 / 转人工率（2026-11-30，issue #9376）

- **形态**：此前 KF 的运营读数只能翻会话列表逐条数；现在工作台人工会话页顶部直接出四个数（默认近 7 天，`days` 支持 1/7/30），数据面来自既有表（`kf_session_remote` / `agent_sessions` / `kf_outbox`），**无新表、无新迁移**。
- **口径**（写在 `docs/design/wechat-kf-ai-customer-service.md` 的「指标口径与分母」节）：AI 解决率 = `1 - 有人工会话行的会话数 / 会话数`；平均首响 = 每个会话首条 `accepted` 出站消息时刻 − 会话建立时刻（负样本剔除）；转人工率 = 有人工会话行 / 会话数；**分母 0 一律 `null`、界面显示「—」，不伪造 0**。
- **判据**：`KfStatsMapperTest` / `KfStatsServiceTest` / `KfStatsControllerTest` / `KfStatsAggregationRealDbTest`（真 PG：租户隔离 + 负样本剔除）/ `kf-stats.test.ts` / `human-sessions-kf-stats.test.tsx`；红证 = 删租户谓词 ⇒ 真库读数 `expected 1 but was 2`；删 `>= 0` ⇒ 首响断言 FAIL；`null→0.0` ⇒ `expected null but was 0.0`。
- **未固化（照实）**：`(tenant_id, created_at)` 索引未加（本包不加迁移）；`days` 非白名单值归一为 7；真浏览器多模态验收未做。

### 顾客进微信客服会话时自动发送欢迎语；「AI 客服名称」改为只在商家端展示（2026-11-30，issue #9374）

- **病**：`KfSyncWorker.handleEvent` 只认 `msg_send_fail`，`enter_session` 事件被 `continue` **静默丢弃** ⇒ 设置页配的欢迎语**从未发出**（不是延迟，是零调用）。
- **改法**：`WechatKfClient` 新增 `sendWelcome`（`POST /cgi-bin/kf/send_msg_on_event`，body `{code,msgtype:text,text:{content}}`）；`KfSyncWorker` 分发 `enter_session`，取租户 `tenant_ai_configs.greeting_template`（无行/空串 ⇒「您好，我是智能客服，有什么可以帮您？」）。**`welcome_code` 一次性、20 秒有效** ⇒ 不进 outbox、不重试、失败只记日志（不打断同步轮）。
- **用户可见变化**：顾客进会话就能看到商家配的欢迎语；设置页「AI 客服名称」明确为**只在商家端展示**（C 端统一「智能客服」），「欢迎语」注明进入会话时自动发送。
- **判据**：`KfSyncWorkerTest` / `WechatKfClientTest`（`mvnw test -Dtest='Kf*Test'` = 109 tests / 0 failures）；红证 = 只补 API 面不补分发 ⇒ 2 条 `Wanted but not invoked: sendWelcome(...)`。
- **未固化（照实）**：① 真机端到端（需真实顾客产生 `enter_session`）未验；② 20 秒有效 vs 30 秒轮询的时效缺口已开 issue #9398；③ `{customer_name}` 不渲染（原文里「支持变量」的说法已删）。

### 工作台会话详情显示「48h 窗口剩余可发条数 + 关闭倒计时」（2026-11-30，issue #9375）

- **形态**：此前 48h/5 条限制只写在接入页小字里，坐席在列表看到「额度 used/5」，**详情区没有**、也**看不到窗口什么时候关**，只会在发送失败时才知道。
- **改法**：`KfSessionStatusProvider` 补 `budgetWindowExpiresAt = window_start + 48h`（列表与详情 DTO 都下发，非微信客服会话字段保持 null）；前端 `kf-session-status.ts` 新增 `kfBudgetRemaining()` / `kfWindowCountdown()` 纯函数，详情区出「本会话剩余可发 N 条 · 窗口还剩 X」；剩余 0 时输入框禁用并提示「让顾客先发一条消息」。
- **用户可见变化**：坐席回复前就能看到还能发几条、窗口何时关闭。
- **判据**：`KfSessionStatusProviderTest`（窗口截止 = `window_start + 48h`；非 KF 会话逐字不动）+ `tests/unit/lib/kf-session-status.test.ts` / `tests/unit/pages/human-sessions-kf.test.tsx`（13 passed）。
- **未固化（照实）**：倒计时取**挂载时**的一次性读数（渲染期调 `Date.now()` 会被 `react-hooks/purity` 判红）；页面久开需刷新才更新。

### 渠道列表支持删除（与「停用」分工明确，2026-11-30，issue #9381）

- **病**：只有「停用」，列表会永久攒垃圾行（拼错的 ID、测坏的一次接入、截断的 ID）——实测已出现 3 行，其中 2 行是垃圾。
- **改法**：`DELETE /api/admin/kf/channels/{id}` + 列表「删除」按钮（仅 `待自检 / 已停用` 可见，带二次确认）。**物理删除**（唯一索引 `(corp_id, open_kfid)`，软删会让该账号再也接不回来）。
- **两条硬约束**：① 已接通的不许删（先停用，防误触）；② **有历史会话的不许删** —— 返回 422 并说明会话数，指引改用「停用」（否则历史会话失去归属、审计断链）。
### 接入自动化：拉客服账号列表让商户**勾选**，不再手填 open_kfid（2026-11-30，issue #9379）

- **病**：`open_kfid` 在企微后台界面上**根本不显示**（只显示账号名，`kf…` 是客服链接里的另一个 id）⇒ 商户手填必然失败；自检报「不在列表里」时无从下手（2026-11-30 用户实测）。
- **改法**：新增 `POST /api/admin/kf/channels/discover`（企业ID + Secret → `kf/account/list` → `[{openKfid, name, alreadyBound}]`，**Secret 不落库**）+ `POST /api/admin/kf/channels/batch`（勾选多个 ⇒ 一次建多条渠道，单条失败逐条返回原因）。
- **前端**：表单里加「获取客服账号」→ 勾选列表（已接入的置灰）→「保存并自检」走批量；手填 ID 仅作高级兜底。
- **多账号**：`kf_channels` 唯一键本就是 `(corp_id, open_kfid)` ⇒ 天然支持每账号一条渠道，本次把入口打通。
- **修复（同日，PR #9392）**：前端 `discoverAccounts` / `createChannelsBatch` 的出站体发的是 camelCase
  （`corpId` / `openKfids`），后端 `@JsonProperty("corp_id")` / `open_kfids` 绑不到 ⇒「获取客服账号」**恒报**
  「企业 ID 与 Secret 都要填写」。改成 `corp_id` / `secret` / `open_kfids`（**入参类型一字未动**，组件零改动）；
  判据 = `frontend/admin-web/tests/unit/lib/kf-api.test.ts` 两条**出站体逐字**断言（改前红：`Received: {"corpId":…}`；改后 5 passed）。

### 改进：自检失败时把**真实客服账号列表**打出来（2026-11-30，用户实测）

- **现场**：商户填的 `kfc58342d11c668c74f` 其实是**客服链接里的 kfid**，不是 API 的 `open_kfid` ⇒ 自检报「这个 open_kfid 不在列表中」后，商户**无从得知正确值**（企微后台只显示账号名，不显示 `open_kfid`）。
- **修法**：`KfChannelAdminService.verify` 在不匹配时把 `kf/account/list` 的**名称 + open_kfid** 原样拼进错误信息（`黄金策 = wkXXXX；米宝 = wkYYYY`），商户复制等号后面的值即可；空列表时明说「先去微信客服 → 客服账号添加」。
- **口径**：「客服链接里的 kfid」与「API 的 open_kfid」是两个不同值 —— 这句写进 suggestion，避免下一个人再踩。

### 修复：接入页「平台未配置可信 IP」——商户无从填 IP（2026-11-30）

- **现象**：接入页步骤 3 显示「平台未配置」（截图实测）。`wechat.kf.trusted-ips` 是**部署级**配置，要显示给商户照抄进企微「应用详情 → 企业可信IP」，缺失则这一步直接卡死。
- **根因**：#9356 的自愈块只补了 `ENABLED / Token / EncodingAESKey / 主密钥`，**从未写过 `WECHAT_KF_TRUSTED_IPS`**；而该块只在「还没有 TOKEN」的首次部署触发，存量部署永远补不上。
- **修法**：`deploy/swas/deploy.sh` 新增 **1.5c** 独立自愈块（幂等）—— 缺 `WECHAT_KF_TRUSTED_IPS` 就追加 `121.40.28.213`（本机 SWAS 公网出口，已验证 api/merchant/ai-api 三个域名都解析到它）。
- **判据**：`test_kf_env_selfheal.py` 新增 `test_trusted_ips_selfheal_is_independent_of_token_block` —— 断言值在场 + **位置必须在 token 条件块之后且在自己的 if 里**（否则存量部署仍补不上）。7 passed。

### 新增判据：PR 阶段真跑 `nginx -t`（2026-11-30，issue #9363）

- **病**：`deploy/swas/nginx.conf` 是生产唯一真值源，但 **19 条 required checks 都不解析 nginx 语法** ⇒ 语法错一路绿灯合进 main，**只在 `Deploy to SWAS` 炸**（失败 → 自动回滚 → 那一轮所有合并白等）。2026-11-29 连撞两次（#9359 正则未加引号 ⇒ `{8,64}` 被当块起始；#9364 加引号后撞既有朴素花括号判据）。
- **判据**：`tests/unit_ci_workflows/test_nginx_config_parses.py`（用例 `MC-395`）—— 用 `nginx:alpine` 容器把仓库这份 conf 挂成 `/etc/nginx/conf.d/default.conf`（**与生产同形**：线上报错路径就是 `/etc/nginx/conf.d/default.conf:350`），就地补齐两处必填依赖（临时自签 `ssl_certificate` + `--add-host` 三个 upstream 名 —— nginx 在**解析配置时**就解析 upstream 主机名），断言 `syntax is ok`。
- **红证**：注入 2026-11-29 的真实事故形态（未加引号的 `{8,64}` 正则）⇒ `nginx -t` 必须失败且报错含 `pcre2_compile`（锁的是真事故，不是编的样本）。
- **CI 不许静默跳过**：`GITHUB_ACTIONS=true` / `MIGAO_REQUIRE_DOCKER=1` 时 docker 不可用 ⇒ 判红；只有本机开发才允许 skip。

### 回退：nginx 通用校验规则（2026-11-29，issue #9363 / #9358）

- **为什么回退**：#9359 在 apex 段加的 `location ~ ...WW_verify...\{8,64\}...` 触发了**既有判据的朴素花括号计数器**（`test_public_code_spaces_are_disjoint` 等把配置里的 `{` 一律当块起始）⇒ 报「花括号不配平 — conf 被改坏了」「`location /` 的 try_files 变了」⇒ **PR CI 红**；而**未加引号**的版本又让 `nginx -t` 在 `{8,64}` 处截断 ⇒ **部署腿整腿失败并回滚**（run 46161586321）。
- **结论**：这条通用规则在 nginx 这一层的**成本/收益不划算** —— 两种写法都各有代价（引号 ⇒ 撞朴素解析器；不引号 ⇒ 撞 nginx 解析器），而收益只是「省掉一个商户一次文件落位」。
- **现状**：`frontend/admin-web/public/WW_verify_mRPj5ZGvHWQrpeer.txt`（#9357）**保留**，当前这个测试商户的校验照常通过（线上实测 `200 / mRPj5ZGvHWQrpeer`）。
- **规模化不靠这条规则**：真正的正解是**第三方应用（ISV）** —— 可信域名/可信IP 变**套件级一次性**配置，商户只扫码授权，**根本不存在「每商户一个校验文件」**（#9358 已登记）。若将来仍需自建应用模式服务多商户，通用机制应做在**应用层**（Next 层，可单测、不碰 nginx 语法），而不是 nginx 正则。

### 微信客服：部署级配置自愈（2026-11-28，issue #9355）

- **病灶**：代码侧整条微信客服腿已做完（回调 `/api/kf/callback`、`KfSyncWorker` 30s 轮询 `sync_msg`、`KfOutboxSender`、商户自助接入页、AI 回复闭环），但**部署面一个键都没配**（`grep -rn WECHAT_KF deploy/ .github/workflows/` = 0 命中）⇒ 对外表现为「功能不存在」：`GET https://api.migaozn.com/api/kf/callback` **404**、接入页 Token/EncodingAESKey 全空、两个定时器因 `@ConditionalOnProperty` 未注册。
- **修法**：`deploy/swas/deploy.sh` 新增 1.5b 段 —— 缺 `WECHAT_KF_TOKEN` 时一次性生成 Token(32 位字母数字) / EncodingAESKey(**恰好 43 位** base62) / 主密钥(64 hex)，**长度校验全过**才在同一个 `{ … } >>` 组里原子追加 `WECHAT_KF_ENABLED=true` + 三键 + 回调 URL；生成器用 `/dev/urandom`（SWAS 镜像无 openssl）。
- **两侧坑（都进了判据）**：① **单独追加 ENABLED** ⇒ `SecretCipher` 初始化失败 ⇒ admin-api **启动即崩**；② **覆盖已有键** ⇒ 换 Token 让已配好的企微后台校验失败、换主密钥让已加密落库的商户 Secret 全部解不开 ⇒ 段必须幂等。
- **判据**：`tests/unit_ci_workflows/test_kf_env_selfheal.py`（用例 `MC-393`）6 条 —— 原子组、禁单独追加、不依赖 openssl、**行为级真跑**（四行齐 + 长度 32/43/64）、再跑幂等、短值生成器 ⇒ `exit 1` 且不写半个键。
- **接入不必等回调**：`KfSyncWorker` 每 30s 轮询可独立跑通，回调只影响实时性。

### 修复：admin-web 镜像的 node 基线与工具链同源（2026-11-28，issue #9343 的漏网）

- **现场**：`#9344` 把 CI 腿与 `engines` 抬到 Node 24 / npm 11 后 CI 全绿，但**合并即部署失败**：`deploy-frontend` 逐字报 `服务器侧构建失败（rc=1，上界 2400s）—— 镜像 …/admin-web:sha-fcd9d50 未产出`。
- **根因**：`frontend/admin-web/Dockerfile` 还是 `FROM node:20-alpine`（npm 10）⇒ 镜像内 `npm ci` 读不了 npm 11 重算的 `package-lock.json`（同一条 `Missing: msw@2.15.0 from lock file`）。**交付面（服务器侧构建）没跟工具链同源**，CI 腿面同源了也没用。
- **修法**：Dockerfile → `FROM node:24-alpine`（顺带清掉那条已过期的注释「@types/node 同步锁在 ^20」——实际是 `^26.6.6`）；判据 `MC-392` 补两条：**构建 admin-web 的 Dockerfile 必须与 `.nvmrc` 同 major** + 注入 `FROM node:20-alpine` 必须具名红。
- **教训**：钉工具链不能只钉 CI，**得钉「谁在跑 `npm ci`」**——CI 腿、服务器侧 Docker 构建、开发机三处都要同源。

### 依赖批量升级 + 工具链钉住（Node 24 / npm 11，2026-11-28，issue #9343）

- **依赖**：`pdfplumber` 0.11.10→0.11.11、`python-multipart` 0.0.33→0.0.34、`dashscope` >=2.1.0→>=2.1.1（后端 `requirements.txt`）；`tailwind-merge` 3.7.0→3.7.1、`@testing-library/user-event` 14.6.8→14.6.13、`autoprefixer` 10.6.2→10.7.0、`@types/react` 19.3.0→19.3.1（`frontend/admin-web`）。
- **不能升的**：`@testing-library/jest-dom` 7.0.1→8.0.0 **拒绝**——它要求 `peerOptional vitest ">=5 <6"`，本仓是 `vitest@3.2.7`，属「先跨 vitest 5」的独立工程，不在依赖批量范围内（dependabot PR 已按此关闭）。
- **工具链钉住（真因）**：仓库原先**零钉**（无 `.nvmrc` / `engines` / `.npmrc`），CI 的 admin-web 腿在 Node 22（npm 10）、开发机在 Node 24（npm 11）⇒ 两端重算 `package-lock.json` 结果不同（npm 10 要求嵌套 `msw@2.15.0` 条目，npm 11 会删掉）⇒ 8 个 dependabot PR 全部卡死（`npm ci` 报 `Missing: msw@2.15.0 from lock file`）。本次取 **B 方案**：CI 抬到 Node 24 / npm 11 与开发机、dependabot 三方同源；新增 `.nvmrc`(24)、`engines`(node >=24 <25 / npm >=11 <12)、`.npmrc` 的 `engine-strict=true`（用错版本当场失败），并把 5 个 workflow 的 7 条 admin-web 腿统一到 24。
- **判据**：`tests/unit_ci_workflows/test_node_toolchain_pinned.py`（用例 `MC-392`）——`.nvmrc`/`engines` 同源、`engine-strict` 在场、装 admin-web 的每条腿必须同 major、注入旧版本腿 ⇒ 具名红。
- **读数**：`npm ci`（npm 11）通过（752 包）；前端 `vitest` **524 文件 / 6232 passed / 1 skipped**；`test_case_trust_gate` + 本守卫 **184 passed**。

### 前端旧称收口：官网 / 后台 / 商家小程序统一「黄金策 · 智能客服」（2026-11-28，issue #9306）

- **形态**（用户 2026-11-28 裁定：「C 端也不叫米宝了，C 端现在不提供 agent 形态，只提供技术能力，直接叫智能客服」）：前端 live 面 `git grep -c "米宝" -- frontend` **122 行 / 58 文件 → 10 行 / 6 文件**（−92%），余量**全部**是必须点名的东西 —— 2 处 `GB/T 47746-2026` 声称与免责小字（合规文本，逐字不动）、1 处用户裁定原话引用、6 处反回滚判据锚 + 1 处负断言常量，逐条登记在 `tests/unit_ci_workflows/frontend_retired_brand_residue_ledger.json`。
- **改名口径**：B 端经营侧统一「**黄金策**」、C 端统一「**智能客服**」（不拟人、不自称名字）—— 官网 about / layout（SEO·OG·keywords）/ 首页 / 产品服务页 / 页脚 / 产品示意标题 / 首页四屏文案；后台设置页「AI 客服名称」默认值与欢迎语示例、微信客服接入引导、建品页「设为推荐」说明、人工会话页（标题 / 会话名 / 说话人）、引导卡（「不会操作就问黄金策」）、生产进度与报工说明；商家小程序 README / 空态注释 / 品牌注释与对应测试。
- **用户可见变化**：设置页 AI 客服默认名 `米宝` → `智能客服`（欢迎语示例同步）；官网 SEO / OG / 正文不再出现退役品牌名；人工会话页说话人由「米宝 · 企业智能客服」变「企业智能客服」。
- **合规小字未动（`#6330` 硬约束）**：`GB/T 47746-2026` 的「遵循 / 对标」声称与免责小字**逐字未改**，两处（首页 + 页脚）**不在本 PR 的 diff 里**；它们含旧名的处置已登记为 `kind=compliance_frozen`（重启条件 = 用户在合规面显式裁定随品牌改名同步）。
- **判据**：新增 `tests/unit_ci_workflows/test_frontend_retired_brand_residue.py` —— ① live 面零**未登记**旧称（具名 `文件:行`）；② 台账诚实（空豁免红 + `frozen_max` 只许缩短 + `why` 在场 + `kind` 合法）；③ 扫描面自证（≥1000 文件，现取 1405；并点名必须扫到的三个文件）；④ 两条注入式红证（未登记命中要具名 / 空豁免要具名）。配套既有判据：`copy-voice-banlist.ts` 口吻判据、`tests/unit_ci_workflows/test_positioning_copy_terms.py`、`test_c_end_naming_no_persona.py` 全绿；冻结测试断言随文案同步改，**无删除、无跳过**。
- **未固化（照实）**：① `MibaoLogo.tsx` **文件名**未改（组件名属技术标识，重命名会引发大面积 import 变更；只改注释文案）；② `.github/cases/ui.yml` 的 UI-018 / UI-036 字面量待跟踪单 **#9326** 同步（本单按派单边界不碰 `.github/cases/**`）。

### 图片识别的解读来源标记改「黄金策解读」：跨语言字面量同批改名 + 逐字相等判据（2026-11-28，issue #9306）

- **形态**：页面深通道的**来源标记** `[米宝解读]` 改名 **`[黄金策解读]`** —— 后端 `backend/ai-agent-service/app/vision/deep_channel.py` 的 `SOURCE_INTERPRETED`、工具展示文案「↳ 黄金策解读：」（`app/tools/image_recognize.py`）、前端 `frontend/admin-web/src/lib/agent-page-fill.ts` 的 `PAGE_FILL_SOURCE_INTERPRETED`、`admin-api` 的 `PageFillPlan` / `ImageRecognitionClient` 契约注释同批改；`source ∈ {"[图片识别]", "[黄金策解读]"}` 的**来源可分辨**口径不变。
- **为什么不保留旧 token**：它是内存 DTO 值、**不落库**（`backend/admin-api/src/main/resources/db` 对 `page_fill` 零命中）⇒ 不需要数据迁移、不需要双读；保留旧 token 只会让退役品牌名在这个面上永远存活。
- **用户可见变化**：建品页 / 建单页的解读徽标与「↳ …解读：」提示由「米宝」改「黄金策」；前端角色名单一源（`frontend/admin-web/src/config/ai-roles.ts`）新增产品名常量 `AI_NAMES`，与 `backend/ai-agent-service/app/agents/naming.py` 的 `display_name` 逐字同源。
- **判据**：`backend/ai-agent-service/tests/test_vision/test_source_token_cross_language.py`（后端常量 ↔ 前端常量**逐字相等**，任一侧单独改 ⇒ 具名红；token 不得含退役品牌名、且必须仍与 `[图片识别]` 可区分）+ `tests/unit_ci_workflows/test_agent_naming_source_of_truth.py` 的判据 4（`ai-roles.ts` 的 `AI_NAME_*` ↔ 映射表逐字一致）。冻结夹具（`ImageRecognitionInterpretControllerTest` / `ImageRecognitionInterpretTest` / `InterpretedBadge.test.tsx` 等）断言值随契约同步改，**未删任何断言**。
- **不变**：`.github/cases/**` 一个字未动；C 端能力 / kf 通道 / `customer_general` prompt 未动；`source` 两值结构与「歧义格不填 / 不落库」口径未变。
- **未固化（照实）**：`.github/cases/product.yml` 的 PR-124/125/126/131 仍引用旧字面量（本单按边界不碰用例面）⇒ 用例侧待承接单同步，已登记进 `tests/unit_ci_workflows/c_end_persona_name_residue_ledger.json` 的规则。

### 新租户的客服名默认值改「智能客服」：新建配置行的顾客不再被「米宝」问候（2026-11-28，issue #9328）

- **形态**：`tenant_ai_configs.bot_name` 的**列默认值**由 V213 设的 `'米宝'` 改为 `'智能客服'`（新增迁移 `V220__set_tenant_bot_name_column_default_smart_service.sql`，一条 `ALTER … SET DEFAULT`）。这是 #9308 登记的第 ① 条边界：V219 只回填**存量行**，改不动**将来插入**的行 —— 读取侧 `data.get("botName") or DEFAULT_BOT_NAME` 是租户配置优先，行里非空就照用。
- **用户可见变化**：新建的租户配置若**没显式给** `botName`，落库即「智能客服」⇒ 该租户的 C 端开场白不再自称退役品牌名；商家自定义过名字的不受影响。
- **不变**：`db/init/schema.sql` 的初始 `DEFAULT '小布'` 一字未改（已发布内容、sha256 冻结；迁移链是现行真值）；`greeting_template` / `channel_configs` 里商户自己写的「米宝」属商户数据、不回填。
- **判据**：`tests/unit_ci_workflows/test_v220_bot_name_column_default.py`（真库：迁移前 `INSERT … RETURNING bot_name` = `'米宝'`、迁移后 = `'智能客服'`，存量行零改动；两遍幂等；静态**链尾守卫** = 迁移链里最后一条设置该默认值的迁移必须是「智能客服」）。红证：把迁移里的默认值物理改回 `'米宝'` ⇒ 真库判据具名红（`expected '智能客服' but was '米宝'`）。

### 存量商户的客服名回填「米宝」→「智能客服」（2026-11-28，issue #9308）

- **形态**（用户 2026-11-28 逐字：「C 端也不叫米宝了…直接叫智能客服」）：上一条只改了**代码默认值**，而 `tenant_ai_configs.bot_name` 里 V213 当年物化进去的 `'米宝'` 是**行值**（取值逻辑 `data.get("botName") or DEFAULT_BOT_NAME` ⇒ 租户配置优先于新默认值）⇒ 存量商户的顾客照旧被退役品牌名问候。新增迁移 `V219__backfill_tenant_bot_name_to_smart_service.sql`：只把**逐字等于 `'米宝'`** 的行改成 `'智能客服'`（幂等：带旧值谓词，第二遍 `UPDATE 0`）。
- **用户可见变化**：存量商户的 C 端客服名 / 欢迎语不再出现「米宝」；**商家自定义的名字一个字不动**（匹配面是逐字相等、不是 `LIKE` —— 「米宝小助手」这类含旧名子串的自定义名必须被保护）。
- **不变（缺口已由 V220 收口）**：本迁移不动列定义 / 列默认值（列默认值仍是 V213 设的 `'米宝'` ⇒ 新建配置若没显式给 `botName` 会落旧名）—— 该缺口由 issue #9328 的迁移 `V220__set_tenant_bot_name_column_default_smart_service.sql` 堵上（见上方 #9328 条目）；`greeting_template` / `channel_configs` 里商户自己写的「米宝」属商户数据、不回填；前端兜底名归 #9306。
- **判据**：`tests/unit_ci_workflows/test_v219_bot_name_backfill.py`（真库四行夹具 `'米宝'` / `'小美'` / `'米宝小助手'` / NULL ⇒ 只有第一行变；两遍幂等 = `UPDATE 1` → `UPDATE 0`；L0 静态：`WHERE` 必须逐字相等 + 只写 `bot_name`/`updated_at` + 显式事务）。红证：把 `WHERE` 物理改成 `LIKE '%米宝%'` ⇒ 静态判据具名红 **+** 真库判据具名红（`cfg-decoy` 被改、`cfg-custom` 不受影响）。

### C 端顾客侧统一称「智能客服」（2026-11-28，issue #9301）

- **形态**（用户 2026-11-28 逐字：「C 端也不叫米宝了，C 端现在不提供 agent 形态，只提供技术能力，直接叫智能客服」）：C 端对外不再使用人格名，一律称**智能客服**；对话内核**不退役**（主入口 = 微信客服通道：通道 + 判定 + 回复内核，内核复用 C 端工具集）。改的是**身份面**：`xiaobu.py` 的 `display_name` / `DEFAULT_BOT_NAME` / `DEFAULT_GREETING` / `direct_replies`、C 端身份层（`references/base/identity-xiaobu.md`）与 6 个 `customer_*` skill 的 system prompt、`EXAMPLES-customer_*.md`、四个渠道默认欢迎语、转人工建议卡的「继续咨询」选项。
- **用户可见变化**：商家未在「机器人设置」里自定义名字时，租户默认 `botName` 由「米宝」变「智能客服」，开场白与渠道欢迎语不再自称「米宝」；商家自定义 `botName` 的能力**原样保留**（只改默认值）。
- **不变**：B 端黄金策的措辞与能力一个字未改；C 端工具集 / 判定 / 路由未动；`name=` / `persona=` / 文件名等技术标识**不改**（映射表见 `backend/ai-agent-service/app/agents/naming.py`）。
- **判据**：`tests/unit_ci_workflows/test_agent_naming_source_of_truth.py`（映射表 ↔ agent 声明逐字一致 / C 端身份面与 C 端 prompt 面不得再出现「米宝」/ 映射表条目必须带 `note` 说明 id 与产品名为何不同）+ 既有 `backend/ai-agent-service/tests/{test_xiaobu,test_channel_greeting,test_dual_agent,test_persona_identity_split,test_prompt_snapshots}.py` 的口径更新。红证：`xiaobu.py` 的 `display_name` 改回「米宝」⇒ 具名红；映射表 `xiaobu` 条目改成「米宝」⇒ 具名红。
- **未固化（照实登记）**：① 存量数据 `tenant_ai_configs.bot_name = '米宝'`（V213 回填的系统默认行）**未回填** ⇒ ✅ **已由迁移 `V219__backfill_tenant_bot_name_to_smart_service.sql` 回填**（见上方 issue #9308 条目）；② `frontend/admin-web` 官网 / 设置页 / 工作台文案仍称「米宝」（前端包承接）；③ `.github/cases/agents.yml` 的 AG-014 `want_text` 与 B 端 prompt 里对 C 端的旁称归 cases / 后续包。

### C 端顾客「帮我看看」不再被猜着查商品：「纯看」轮只投影「问 + 展示」工具面（2026-11-28，issue #9280）

- **形态**（评测 run 46086496186 的 CH-003 现取）：顾客只说了「帮我看看」（没说哪个商品 / 哪张订单 / 什么风格），C 端兜底 `customer_general` 仍把**全套业务查询工具**（`product_search` / `product_detail` / `customer_order_query` …）绑给模型 ⇒ 它自编了两个偏好（遮光 / 奶油风）直接 `product_search`、再 `product_detail`，把"猜"当成了"看"（首跑 `direct_reply or interact` 判不中）。
- **改法**：`tool_selection.plan_vague_round_read_tools` 给 C 端补一档**「纯看」轮白名单**（= 既有保底集合 `ALWAYS_KEEP_TOOL_NAMES`：交互卡 / 知识 / 校验 / 导航），`prepare_turn` 在 B 端裁剪返回 `None` 时接这一档 ⇒ 业务查询工具**不在本轮注册表里**（模型连调用都发不出去）。「纯看」= 去掉礼貌/语气填充词后**整句只剩一个「看」类动作、没有任何对象名词**（「帮我看看」「随便看看」「看下」），且非答卡轮；**刻意不看 `intent`** —— 模糊输入正是分类器最容易猜错的地方，按意图设门等于「猜对了才拦」。`customer_general` 的 prompt 同步补一条「意图不明先问、不猜」。
- **不变**：B 端一字未动（B 端模糊轮仍走 #5329 的可点击猜测、读面仍由 #8174 裁剪）；C 端**正常轮**的工具面逐名不变；写面不裁、`interact` / `knowledge_search` 保留；不改任何用例期望与判分口径。
- **判据**：`backend/ai-agent-service/tests/test_vague_round_tool_scope.py`（34 条 L0 / 零 LLM：真实注册表里不得含业务查询工具 / 白名单逐名等于保底集合 / 9 种「纯看」说法全拦 / 每个 C 端 skill 都掉光业务读工具（类级元守卫，新增工具自动覆盖）/ 9 条有对象的话 + B 端 + 答卡轮三个对照不动 / 「分类器猜成商品订单报价也必须拦」/ `prepare_turn` 接线守卫 / prompt 禁令源码级）。红证（四组注入，均先自证注入生效再跑）：`is_vague_round` 恒 `False` ⇒ **18 红**；白名单改回声明面 ⇒ **18 红**；摘掉 `prepare_turn` 接线 ⇒ **1 红**；加回 `intent == "general"` 门 ⇒ **1 红**。影响面现取：C 端 60 条用例里只有 **CH-003 / CH-026** 的 R1「帮我看看」命中，两条期望均为 `direct_reply or interact`。
- **未纳入（照实）**：C 端「模糊轮 ⇒ 可点击猜测卡」（#5329 目前硬门在 B 端，`nodes._vague_guess_route` 对非 mibao 直接返回 None）未开；本单只保证「不能猜」，澄清形态由 prompt + eval（CH-003）兜底。

### B 端（黄金策）不再被注入「你可以真实落单」：下单能力可达性改判为「当前 persona 的 skill 工具集」（2026-11-27，issue #9291）

- **形态**（现取）：`capability_denial._order_capability_available()` 的「全局具备即可达」分支只看 `_tool_registered_globally("order_create")`（生产恒真）⇒ 在 `_order_flow_in_progress` 为真的 **B 端**会话里，任何命中「落单要走订单工作台」这类措辞的回复都会被注入「`order_create` 在全局工具表里，会话已锁回负责订单的流程，下一轮就能真正落单」—— 而 B 端 order 域按用户裁定 2026-09-23（#5247）**整域只读**（`order_skill.ORDER_TOOLS` 无任何写工具）⇒ 那是**系统主动写下的假承诺**，下一轮必然兑现不了。同一轮评测（run 46002922920）的 CH-009 是这条双刃的另一面：真话被判成假话（已由 PR #9290 改用例收口）。
- **改法**：可达性增加 **persona 维度** —— `order_create` 必须真的在**当前会话身份**的 skill 工具集里（skill 声明 `tool_names` × `AgentConfig.skill_names`），解析复用 `order_flow_guard._flow_owner_skill`（= 会话回锁目标的同一判据点 ⇒「宣称下一轮能落单」与「下一轮真的能不能落单」不可能各说一套）。B 端 ⇒ 不可达 ⇒ **不注入**；C 端 `customer_order` 声明了它 ⇒ mid-order 纠正原样保留。
- **不变**：#5247「B 端 order 域只读」一个字没动（不复活任何写工具）；措辞判据（`capability_denial_text_hit`）、C 端纠正话术、回锁逻辑均未改。
- **判据**：`backend/ai-agent-service/tests/test_capability_denial_guard.py` 的 `TestBEndReadonlyDomainNotClaimedCapable`（B 端不得被注入「你可以真实落单」，失败时具名打出注入点 / C 端仍必须注入，防改没）+ `TestReachabilitySharesOneTruthSourceWithSkillToolSets`（改 skill 声明 ⇒ 可达性与回锁目标**同时**翻转；禁 persona 字面量）+ `tests/unit_ci_workflows/test_capability_guard_invariants.py` 的接线判据（所有可达性调用点必须带 `state`）。红证：可达性改回「全局注册即可达」⇒ B 端那条红（同源那条同批红）；persona 可达性恒判为假 ⇒ C 端那条红。

### 改客户手机号不再「系统一直返回缺少更新数据」：`data` 参数不再被 MiniMax 兜底解包拆散（2026-11-27，issue #9224）

- **形态**（评测 run 45979067843 的 CU-004 现取）：`customer_manage(action=update, data={phone: 新号})` 的 `data` 在共享执行入口 `_execute_tool_safe` 被「MiniMax 把所有参数包在 `data` 键下」的兜底**无条件**解包 ⇒ `{action, customer_id, data:{phone}}` 变成 `{phone, action, customer_id}` ⇒ 工具收到 `data=None`、报「缺少更新数据」，而拆出来的那个 `phone` 又被 `execute(**kwargs)` 静默吞掉 ⇒ **写调用一次都没到 HTTP 层**（库里的号一直没变，评测同时报 `WRITE_NOT_PERSISTED`）。修法 = 解包前先看**工具自己是否声明了 `data` 参数**（声明了就是业务参数，一律不动；没声明才按 MiniMax 形态摊平）。同批给 `validate_input(params=…)` 补上掩码守卫：它的 `params` 是**写参数**（会落进 `pending_validated_input`，点卡后的代码收口照它执行）⇒ 掩码形态的号码就地改写成顾客给的**真号**（只改写、不拦）。
- **不变**：`_masked_phone_write_block` 的拦截口径一个字没放宽（掩码值绝不落库）；确认卡面仍只展示掩码手机号（2026-11-27 产品裁定）；MiniMax 包裹兜底对**没有** `data` 参数的工具原样保留。
- **判据**：`backend/ai-agent-service/tests/test_cu004_write_path_params_9224.py`（5 条：`data` 必须原样到达工具 / 没声明 `data` 的工具仍要解包 / `validate_input` 掩码改写真号 / 真号幂等 / 真工具发出的 `PUT` body 带新号）+ 真库 `backend/admin-api/src/test/java/com/migao/admin/service/CustomerPhoneUpdateRealDbTest.java`（真 PG：库里是新号、旧号不在，且只改给出的字段）。

### 确认卡只许展示掩码手机号：卡面 `fields[].value` 由服务端统一改写，掩码对齐「本轮真正要写入的号」（2026-11-27，issue #9224）

- **形态**（用户 2026-11-27 产品口径裁定，逐字：「确认卡是否允许展示完整手机号，这个裁定是**展示脱敏后的手机号**，不能完整展示」）：`interact(component=confirm)` 的卡片在**工具结果进上下文/出站之前**统一整形（`app/graph/skills/execution/react_turn.py` 的调用点 + `app/graph/skills/phone_masking.py::mask_confirm_card_result`）—— `fields[].value` 里凡是手机号形态的值（完整 11 位号 / 已是掩码形态 / 嵌在嵌套 dict 与列表里）一律改写成掩码，且**以 `pending_validated_input` 的真号为锚**：模型抄来的旧号掩码（`138****8000`）会被改写成「本轮真正要写入的那个号」的掩码（`139****1111`）⇒ 卡面展示的号与落库的号终于同一个（CU-004：改前展示旧号、写入新号）。`confirmValue` 由掩码后的字段**同一次**重算（顾客点卡回传的就是它，与落库的 `last_confirm_value` 同源）。
- **不变（边界）**：点卡**不**从卡面 `fields` 拼写参数（路由读 `last_confirm_value` / `pending_validated_input`）⇒ 本次**只动展示面**，写路径仍用真号；`app/api/chat_outbound.py` 的脱敏面未动，卡上没有新增 `rawValue` / `submitValue` 字段，`_masked_phone_write_block` 一个字没放宽。
- **判据**：`backend/ai-agent-service/tests/test_card_phone_masking_9224.py`（14 条：载荷不得出现完整 11 位号（具名来源 key）/ 掩码必须等于本轮要写的号（真号 A + 旧掩码 B ⇒ 出现 mask(A)、不得出现 B）/ 幂等 / 嵌套 value / 订单号不误伤 / 接线顺序（整形在追加 `ToolMessage` 之前）/ 写路径边界（路由层源码零 `"fields"` 字面量 + 掩码后真值仍可读））。红证：摘掉接线 ⇒ 接线判据红；摘掉掩码实现 ⇒ 7 条红；只摘「真号锚」⇒ 恰好 3 条（B + 边界）红、A 仍绿。
- **未纳入（照实）**：代码**兜底补卡**的两条路径（`app/api/chat.py::_reissue_confirm_card` / `finalize_turn` 的 8.3b 补卡）本轮**未改** —— `app/api/chat.py` 是冻结棘轮文件（逐行只许下降，`tests/unit_ci_workflows/test_loc_ratchet.py`），要纳入需先拆分该文件；C 端该卡面本来就有出站层脱敏兜底，B 端仍是现状。已登记为后续项。

### C 端「转人工」口径改判：不再否认人工客服存在，改指路微信客服发「人工」（2026-11-27，issue #9224）

- **形态**：C 端（米宝）三个 skill 的 prompt 与参考层不再写「系统已无人工转接通道 / 不要把人推给一个不存在的入口」。商家开通微信客服后，顾客在微信客服里发送「人工」会被 `KfDecisionService` 的 `HUMAN_WORDS` 规则**直接**判 `ESCALATE_HUMAN`（不经 AI 判定；转接实现见 `KfTransferService`）⇒ 新口径 = **不得否认人工客服的存在**，并给出可执行落点「在微信客服里发送「人工」即可转接真人客服」。
- **不变**：AI 侧仍**没有** `human_handoff` 工具（2026-09-19 用户裁定「以后全是 AI 来判断」）—— 不加回工具、不改工具集/路由/任何行为开关；AI **自己**仍不许说「已为您转接人工客服 / 已提交转人工申请 / 已通知人工客服」（它没这个能力）。
- **判据**：`tests/unit_ci_workflows/test_customer_handoff_channel_caliber.py`（不得否认人工存在 / 必须含微信客服落点 / 必须保留「AI 无权承诺」禁令，三条各自可注入式判红）+ `tests/unit_ci_workflows/test_human_handoff_retired.py`（工具面结构判据原样保留，仅按新口径改判文案负例）。

### 掩码手机号拦截：命中旧号时纠正提示改指「顾客这次给的号」，不再把旧号喂给模型（2026-11-27，issue #9224）

- **形态**：写工具参数里出现**本会话真号的掩码**（`138****8000`，或把星号填成 `0` 的形态），而那个真号是**读工具**返回的**旧号**（不是顾客本人说过的）、顾客本轮又**亲口给了别的号**时，拦截提示改为指向**顾客这次给的号** —— 唯一 ⇒ 直接给出那一个；顾客给了多个 ⇒ 全部列出并要模型用「顾客刚说的那个」。**提示里不再出现旧号**（模型会照着它重试 ⇒ 要么再被拦，要么把旧号写进库）。
- **不变**：拦截口径一个字没放宽（掩码值依旧绝不落库）；「顾客亲口给过且唯一匹配 ⇒ 改写放行」与「顾客没说 ⇒ 回放本会话真号」两条现状路径原样保留。
- **判据**：`backend/ai-agent-service/tests/test_graph_skills.py` 的 `TestMaskedPhoneWriteGuard` 新增 5 条行为判据（旧号掩码只指向顾客新号 / 填 `0` 形态同款 / 多个候选全列出 / 无候选仍回放本会话真号 / 改写放行防回归）+ 1 条「文案只拼一份」的结构判据；golden `base_skill_slice_golden.json` **逐字节未变**（`test_injection_face_is_byte_identical_after_slice`）。
- **边界**：不改脱敏面与确认卡字段（`app/api/chat_outbound.py` 的手机号脱敏 / 卡面 `fields[].value`）——「卡面是否展示完整手机号」属产品口径裁定，不在本单。

### 通知去重在多实例并发下不再「先查后写」：业务写不再被连带回滚（2026-11-27，issue #9025）

- **形态**：`triggerByEvent`（多管理员循环）与 `createNotification(…dedupeKey)` 的幂等从「`countByDedupeKey` 先查 → `notificationMapper.insert` 后写」改成 mapper 上的**原子写** `INSERT … ON CONFLICT (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`（影响行数 `0` = 已发 ⇒ 跳过）。改前的 TOCTOU 窗口里，后写者撞部分唯一索引 `uk_notifications_dedupe` ⇒ `DuplicateKeyException` 从 `@Transactional` 方法冒泡 ⇒ **调用方的业务写（改状态 / 过账）跟着回滚**（`AfterSalesTicketService` / `OrderLifecycleService` / `AutoCompleteShippedScanService` 多数在业务事务里）。
- **DDL 幂等**：`backend/admin-api/src/main/resources/db/init/schema.sql` 那条唯一索引补 `IF NOT EXISTS`（只改关键字，索引定义逐字不变）。它同时是「唯一写元守卫对 `notifications` 整张表失明」的真因（解析只认带 `IF NOT EXISTS` 的形态）⇒ 该表的写入点现已进入 `tests/unit_ci_workflows/unique_write_ledger.json` 的登记面。
- **判据**：`NotificationDedupeRaceRealDbTest`（真 PG 4 条：两线程并发只落 1 条 + 两笔业务写都提交 / 注入朴素 insert ⇒ 一票撞唯一索引且其业务事务回滚（常驻红证）/ 顺序重放 0 行 = 已发 / 测试内 DDL 与 schema.sql 逐列一致）；`NotificationServiceTest`（已发分支返回 null、不抛异常）；元守卫 `tests/unit_ci_workflows/test_idempotent_unique_write_guard.py` 现取报出 `NotificationService::notificationMapper`。
### 公开面 host 收敛到 apex：sitemap / robots / canonical 不再声明 www（2026-11-27，issue #8968）

- **形态**：`www.<域>` → `<域>` 的 **308** 由 `frontend/admin-web/next.config.mjs` 的 `redirects()` 产生（规则 `permanent: true`，Next 把它映射成 `RedirectStatusCode.PermanentRedirect` = 308；改前注释写的「301」与实现不符，已订正），且规则按 `NEXT_PUBLIC_SITE_DOMAIN` 参数化 ⇒ **任意域都跳**（测试域 `migaozn.com` 与生产域 `cytda.com` 实测一致）。而 sitemap 的 5 条 `<loc>`、`robots.txt` 的 `Sitemap:`、canonical 与 `metadataBase` 都写 `https://www.<域>` ⇒ 爬虫每条先吃一次 308，canonical 与真实落点不一致。现在 `siteOrigin()` = **apex**（`https://<域>`），四个消费面全部从它派生；`wwwHost()` 只留给跳转判定（`next.config.mjs` 的规则 / `src/proxy.ts` 的 host 分支）。
- **可见行为变更**（缺省域与生产域同形）：`https://www.migaozn.com/` → `https://migaozn.com/`（`cytda.com` 同理），涉及 sitemap 的 5 条 `<loc>`、`robots.txt` 的 `Sitemap:`、`metadataBase`、canonical 与 `og:image` 的绝对地址。www 仍然 308 到 apex，旧链接不断。
- **判据**：`frontend/admin-web/tests/unit/pages/public-surface-host.test.ts`（用例 UI-155，5 条：公开面不在跳转集合 / sitemap 逐条同源 / robots 同源 / metadataBase+canonical 同源 / 判别力自证）；同批更新 `frontend/admin-web/tests/unit/lib/site-domain.test.ts`、`frontend/admin-web/tests/unit/pages/site-domain.test.ts`、`frontend/admin-web/tests/unit/pages/corporate-metadata-single-source.test.ts` 的期望锚点。红证：消费者改回 www ⇒ 具名红（读数见用例 merge_log）。

### 掩码手机号：顾客亲口给过的真号可唯一匹配时自动改写，写路径不再死循环（2026-11-26，issue #9224）

- **形态**：写工具参数里出现**掩码形态**手机号（`138****9999`，或把星号填成数字的 `13800009999`）时，若它**唯一**对应「顾客本人说过」的真号 ⇒ **就地改写成真号再执行**（员工建号/客户改号不再必然失败）。匹配不唯一，或真号只来自**读工具**返回（顾客本轮没说）⇒ 照旧拦下并回放真号 —— 拦截口径不放宽，否则「改号」会被静默写回旧号。
- **判据**：`backend/ai-agent-service/tests/test_graph_skills.py::TestMaskedPhoneWriteGuard` 新增 4 条（改写成真号 / 嵌套载荷改写 / 读面真号仍拦 / 歧义不猜仍拦）；接线判据 `TestMaskedPhoneWriteGuardWiring::test_masked_phone_never_reaches_tool` 改判为「到达工具的参数必须是真号」（原口径「工具一次都不许调用」正是死循环的成因）。
- **边界**：CU-004（确认卡上展示的掩码被原样回填）需要卡面分离「展示值 / 提交值」，属另一半，不在本单。

### 根面不再对已下线的 C 端 H5 做 SPA 回落：缺失路径回 404，不再把任意路径变成 500（2026-11-26，issue #9249）

- **形态**：C 端米宝 H5 随 issue #9233 下线后，它的产物按自己的托管台账从静态根清走；而 nginx 的 `location /` 仍回落 `/index.html`（此时已不存在的文件）⇒ nginx 内部重定向又落回同一块 ⇒ `internal redirection cycle` ⇒ **任意缺失路径 500**（线上实测：`/` 403、`/js/app.js` 500、`/css/app.css` 500）。5xx 比 404 更糟 —— 监控把它当「服务挂了」。现在根面缺失一律 `=404`。
- **根页**：`/` 由仓库里那页纯静态退役占位承担（`deploy/swas/h5-root/index.html`，无任何脚本），`deploy.sh` **只在目标缺失时**把它落到静态根（不覆盖既有落地面）。`/b/`（商家端）/ `/w/`（工人报工）/ `/terminal/` 三个命名空间语义**不变**。
- **判据**：`tests/unit_ci_workflows/test_c_end_removed_guard.py`（根面 `try_files` 必须是 `$uri $uri/ =404` + 退役说明点名 #9249 + 占位页无脚本 + 落地步只在缺失时写；三条注入式红证）；`test_wechat_verify_route.py` 与 `test_bmini_h5_hosting.py` 的 nginx 语义模拟同批改到新口径（根级子路由 404、`/b/` 自己的 fallback 不动）。

### C 端顾客小程序下线：`frontend/mini-app` 与 C 端 H5 发布腿整体删除（2026-11-26，issue #9233）

- **形态**：用户逐字「`frontend/mini-app` 这个可以彻底删除了，以后不需要用到 c 端小程序」⇒ 该 Taro 工程 138 个跟踪文件整体删除；C 端主入口改为**微信客服**（issue #9229）。商家小程序 / 工人端 H5（`frontend/bmini-app`）与兼容期旧工人页（`frontend/worker-h5`）**不动**。
- **发布腿**：C 端 H5 发布链（`c-end-h5-publish` / `h5-freshness-guard` + `deploy/scripts/c-end-h5-*` / `deploy/swas/c-end-h5-publish-remote.sh` / `scripts/h5_freshness_guard.py`）同批删除 —— 它发布的唯一产物就是该工程的 `build:h5` 输出；对账腿里对应的 `c-end-h5` 一并摘除。静态根下的 `w/`（工人端）与 `b/`（商家端）产物**未受影响**。
- **required 检查**：分支保护的 `mini-app typecheck + unit tests` **保留同名 no-op**（`.github/workflows/mini-app.yml` 只 echo 说明并 success）——直接删 workflow 会让该 context 永不上报、所有 PR 永久 BLOCKED；重启条件写在该文件头。
- **判据**：`tests/unit_ci_workflows/test_c_end_removed_guard.py`（目录/跟踪文件为零 + 机器面零引用 + 用例 `traces` 零幽灵引用 + 同名 required 仍上报 + 发布链成员不许长回来）；历史叙述（design / acceptance / 用例 merge_log）逐文件登记在 `c_end_history_refs_allowlist.json`（未登记即红、空豁免即红、只许缩短）。
- **历史**：`acceptance/**`、`.github/cases/**` 的 `merge_log` 与旧 CHANGELOG 归档里的相关记录按「不删历史」保留。
### 微信客服接入页补成四步手动配置引导，回调 URL / Token / AESKey / 可信 IP 可直接复制（2026-11-26，issue #9238）

- **形态**：`设置 → 微信客服接入` 从「一个表单」补成四步流程 —— 准备企业微信 / 建自建应用 / 开权限+配回调+可信 IP / 建客服账号；每步写清在企微后台点哪里、要复制什么。最后一步把企业 ID、Secret、`open_kfid` 填回本页，保存即自检。
- **省事**：页面直接给出并支持一键复制回调 URL、Token、EncodingAESKey 与可信 IP（来自部署级配置），客户不用再向平台管理员逐个索取；平台配置读不到时明确提示「联系平台管理员」，不谎报已配置。
- **接口**：新增 `GET /api/admin/kf/channels/setup-info`（`system:manage`），只回部署级回调值，**不回任何商户 Secret**；页面仍不依赖服务商资质。
- **判据**：`frontend/admin-web/tests/unit/components/WechatKfOnboarding.test.tsx`（四步引导 / 配置复制 / 读不到回退）、`KfChannelAdminServiceTest` / `KfChannelAdminControllerTest`（setup-info 不含 secret）；用例 KF-030。

### 微信客服可在产品内自助接入：填 corp_id / open_kfid / secret → 自检 → 生成客服链接（2026-11-26，issue #9230）

- **形态**：设置新增「微信客服接入」子页（`/settings/wechat-kf`，仅 `system:manage` 可见）。商户填写企业微信 corp_id、客服账号 open_kfid 与应用 Secret，保存即自检（gettoken + 客服账号列表必须命中该 open_kfid）；命中 ⇒ 已接通，不命中 ⇒ 待自检 + 可执行原因。接通后可生成客服链接/二维码（`add_contact_way`，支持 scene_param），可停用（revoked）。
- **安全**：Secret 只提交一次，服务端 `SecretCipher` 加密落库；所有读面不回传 secret/cipher/callback token；渠道按租户隔离。
- **边界**：回调 Token / EncodingAESKey 仍是部署级配置，页面给出回调 URL 与「向平台管理员索取」说明；第三方应用扫码授权不在本版（需服务商资质），自建应用先跑通。
- **判据**：`KfChannelAdminServiceTest` / `KfChannelAdminControllerTest` / `WechatKfOnboarding.test.tsx`（KF-030）；密钥不回显、自检不命中不置 active、链接与停用均有断言。

### B 端「停用」能力边界不再自相矛盾：停用仅限加工项（2026-11-25，issue #9215）

- **病**：能力边界段同一段里既有「✅ 改加工项（含启用 / 停用）」，又有「❌ 删除 / 停用 / 作废」⇒ 模型对「把打孔加工项停用」可能误拒。
- **形态**：`delete_object` 单元标签收窄为「删除 / 停用 / 作废（整对象；停用仅限加工项）」；商品上下架仍由 `single_status_toggle` / `batch_status_toggle` 两条 ❌ 单元表达，加工项停用仍走 `update_item(status=…)` 的确认门禁。
- **判据**：`backend/ai-agent-service/tests/test_capability_boundary.py::test_stop_verb_is_scoped_to_processing_items`（注入式红证：改回旧标签即红）；用例 MC-194 的 `traces.tests` 同步钉住。

### C 端米宝身份层与 B 端黄金策分流：顾客侧不再自称「黄金策 / 商家后台助手」（2026-11-25，issue #7292）

- **形态**：身份层按 persona 分流 —— `base/identity.md`（黄金策，B 端）/ `base/identity-xiaobu.md`（米宝，C 端）；选哪条由 skill 的 `SkillConfig.system_prompts` 决定。C 端 6 个 skill 的 System Prompt 首段由「你是黄金策…商家后台的 AI 管家」改为米宝的顾客客服身份；B 端逐字不变。
- **判据**：`backend/ai-agent-service/tests/test_persona_identity_split.py`（元判据：身份文件不得点名另一端；行为判据：C 端 6 个 skill 组装后 prompt 含「米宝」、不含「黄金策 / 商家后台」）+ `backend/ai-agent-service/tests/test_prompt_snapshots.py` 的 C 端身份组；用例 AG-012。
- **未做（照实登记）**：共享 `base/principles.md` 仍是 B 端语气（「同事间协作语气」/ emoji 规范）—— 该层对 C 端的影响单独立单跟踪，不在本单混改。

### 官网改版：参考教育 SaaS 产品页重排版式与内容展示（2026-11-24，issue #9139）

- **版式**：官网首页与产品能力页改成产品长页节奏 —— 浅色产品页头 + 工作台示意 → 八个能力域 → 四个场景分节（顾客经营 / 经营决策 / 生产与交付 / 库存与对账，左文右图 / 左图右文交替，标签可切换一句说明）→ 优势 / 平台保障六格 / 适用企业三卡 / 交付三步 → 能力边界 + 国标 → 深色 CTA。导航新增「预约演示」主 CTA。
- **视觉**：保留现有色系与设计规范（primary 靛蓝 / accent 陶土 / gold 织金 / neutral 暖亚麻；字号 / 圆角 / 阴影走 design-baseline），不引入新色；产品界面用纯 CSS/SVG 示意并统一标「界面示意」。
- **不借参考站内容**：客户 logo / 客户证言 / 具体经营数字 / 认证类宣称一律不复制；能力域仍只到域级，不展开内部菜单。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-home.test.tsx` / `services.test.tsx` / `list-table-nowrap-guard.test.ts` / `corporate-visual-copy-guards.test.ts`；视觉证据见 `docs/design/corporate-site-layout-2026-11-evidence/`。

### logo 二次重做：「旦」字方印（2026-11-24，issue #9121）

- **形态**：第一版「管家铃」按用户「重新设计 logo 要求简洁 有设计感又立意深远」收敛为「**旦**」字方印 —— 深靛圆角方印 + 织金日圆 + 地平线；日 = 词元 / 每一天的经营数据，线 = 经营的地平线 / 管家基座，合起来 = 天明、日复一日、生意如日初升。两笔，28px 仍可读。
- **落点**：PC Logo / favicon / 分享图、商家小程序 144/288、顾客小程序登录页、文档资产与锁屏组合同批替换；旧「帘成 M」「管家铃」与五笔「生」都不再使用。
- 判据：`frontend/admin-web/tests/unit/components/Logo.test.tsx`（UI-082）与 `frontend/bmini-app/tests/brand-logo.test.ts`（BM-064）同步；旧标路径回流即红。
- 视觉证据：`docs/design/logo-v2-evidence/`（bell → 旦，同视口 / 同页面）。

### 生意管家：PC / 小程序 / 官网统一更名 + 管家铃品牌标 + 官网精简 + 登录有效期 7 天（2026-11-24，issue #9121）

- **更名**：产品名「观星台 / 词元观星台」统一改为「**生意管家**」——PC 管理后台（登录页、侧边栏、页脚、首次改密页、注册页、官网四页与下载页）、顾客小程序（登录页头衔与 H5 标题）、商家小程序（登录页头衔、隐私文案、码空间提示）、后端用户可见文案（入驻审核欢迎语、平台管理员租户名、米宝渠道欢迎语与六份 customer_* 提示词）。公司名「词元通达」保留；内部标识符、域名、历史迁移、历史记录与活环境数据名不改（沿用 issue #6525 的口径）。
- **品牌标**：换成「**管家铃**」——深靛圆角方印 + 织金铃身 + 米白底座 + 右上星芒（铃 = 随叫随到的服务；底座 = 经营台面；星芒 = 词元 / AI）。PC Logo、favicon、分享图（1200×630）、商家小程序 144/288、顾客小程序登录页与文档资产同批替换；旧「帘成 M」不再回流。
- **官网**：按「我们是什么产品 / 提供什么产品能力 / 给用户带来什么价值 / 为什么选择我们」重组。首页从 14 个区块收到 8 个（价值四卡前置、能力三线、优势四卡、八个能力域只到域级、行业纵深、能力边界 + 国标 + 平台保障、三步开通）；产品能力页不再逐条摊开内部菜单；关于页删掉「技术底座」；联系页保持无表单。合规口径（GB/T 47746-2026 与免责小字）不变。
- **存量数据**：`V216__rename_product_brand_display_value.sql` 把 `product_attributes` 中精确等于「观星台」的品牌值回填为「生意管家」（自定义品牌不动；带旧值谓词 ⇒ 幂等，回滚见文件头）。
- **登录有效期**：PC 与商家小程序共用的 `jwt.refresh-token-expiration` 由 30 天改为 **7 天**（604800 秒；access token 仍 2 小时，续期接线不变）。判据 `tests/unit_ci_workflows/test_refresh_token_lifetime.py` 同步改口径。
- 判据：`frontend/admin-web/tests/unit/components/Logo.test.tsx`（UI-082）、`frontend/bmini-app/tests/brand-logo.test.ts`（BM-064）、`tests/unit_ci_workflows/test_positioning_copy_terms.py`（UI-082；旧称呼集合加入 `观星台`、新锚改 `生意管家`）、四页官网测试（UI-082 / OB-005 / OB-008）与 `tests/unit_ci_workflows/test_refresh_token_lifetime.py`（AU-013）。

### 官网下载页恢复匿名可访问：`/download` 补进认证守卫的公开路由（2026-11-24，issue #9136）

- **病（现场取证）**：无 cookie 的全新浏览器打开 `migaozn.com/download`，导航实测 `…/download → …/login`
  （服务端 SSR 返回的是下载页，水合后被弹走）—— `src/lib/auth-redirect.ts` 的 `PUBLIC_ROUTES` 漏了 `/download`，
  `AuthGuard` 把它当受保护页 ⇒ `/api/auth/me` 401 ⇒ 拦截器强制跳登录页。商家点「下载」看到的是登录框。
- **形态**：`PUBLIC_ROUTES` 补 `/download`（只放宽官网公开面，受保护业务页的跳转一条不放宽）。
- 判据：`frontend/admin-web/tests/unit/pages/corporate-public-routes.test.ts` —— 类级：从 `src/app/(corporate)/**/page.tsx`
  现取路由表，逐条判「在 `PUBLIC_ROUTES`」与「在 proxy 的 `CORPORATE_PREFIXES`」，新增官网页面漏登记即红；
  用例 UI-144 补公开性 data_check。

### 官网下载页只说商家要做的动作：去掉 Windows 证书采购现状与内部发布清单路由（2026-11-24，issue #9129）

- **形态**：`/download` 的 SHA-256 段尾不再写「尚未购买商业代码签名证书 / 不签名 / 由安装程序自证哈希 / 证书补齐后再说明」，
  改成一句用户向的核对口径（算出的值与页面公布的一致即完整；不一致请勿安装并找我们复核）；「检查更新」卡不再露出
  `/terminal/latest.json` / `/terminal/android/latest.json`，只写「点『检查更新』出现更高版本时按提示安装，不覆盖企业号与工号」；
  Windows 安装卡不再写「安装包未购买商业代码签名证书」；页头 lead 的「以发布清单为准」改「以本页显示为准」。
  采购现状只留在内部文档 `docs/deployment/terminal-release.md` §6。
- 判据：`corporate-visual-copy-guards.test.ts`「不摆运营内部事实与内部路由」（7 个串出现在官网对外面即红，含判别力自证）。

### 发布切换改为 nginx upstream 摘挂（正式容器在流量移走后才重建）＋ admin-api / ai-agent 优雅退出 ＋ 只读长流探针（2026-11-24，issue #9098）

- **形态**：生产/测试的发布从「`docker compose up -d` 重建容器 → 换 IP → 再 `nginx -s reload`」改成
  **upstream 摘挂**：`deploy/swas/nginx.conf` 新增 `upstream migao_admin_api` / `migao_ai_agent` /
  `migao_admin_web`（`proxy_pass` 8 处全部改指 upstream 名，不再直连 compose DNS 服务名）。
  发布期顺序 = green 起 → green 健康 → **只改 upstream 成员 + `nginx -t` + reload**（green 主、旧容器兜底）
  → 入口 200 断言 → **drain**（等旧 nginx worker 收尾）→ **现在才**重建正式容器 → 成员切回正式容器 → 删 green。
  ⇒ 结构上不再出现「容器已停、上游未切」的窗口（改动前生产实测 502 窗口 90s）。**是否真的零 5xx 以真机读数为准**
  （见下一条「未实测」）。
- **口径（两条硬约束）**：① upstream 成员写**容器名:容器内端口**（8080/8000/3001），宿主第二端口
  （18080/18000/13000 系列）只在宿主侧可达、nginx 在容器里连不上；② 稳态**只写现行实例一条成员** ——
  nginx 解析配置时就会对 upstream 服务名做 DNS 解析，green 没跑时写它的名字 ⇒ `host not found in upstream`
  ⇒ 全站起不来；green 成员只在发布期写入，成功/失败都恢复。
- **优雅退出**：admin-api 加 `server.shutdown: graceful` + `spring.lifecycle.timeout-per-shutdown-phase: 30s`
  （30s = 常规请求长尾 ~10× 余量；SSE 不在这条链上）；ai-agent 启动参数加 `--timeout-graceful-shutdown 200`
  （= SSE 最长流 180s + 余量）；两侧 compose 补 `stop_grace_period`（admin-api 45s / ai-agent 210s）——
  否则 docker 默认 10s 就 SIGKILL，应用侧配了也白配。
- **只读长流探针**：ai-agent 新增 `GET /internal/stream-probe?seconds=N`（`X-Service-Token` 鉴权，缺/错 ⇒ 401；
  时长夹到 1..200，被夹时先发 `event: notice` 自报；只发 `event: ping` 心跳，**不碰 DB / 不调 LLM / 不落库**）
  —— 让「发布期长流是否被切断」从「不可判定」变成可重复读数（原来只有会写库的 `/api/chat/send` 能测）。
- **未实测（照实登记）**：真机读数（切换期 5xx、drain 耗时、SIGTERM 行为、长流收尾）在 ADR 的「真机读数」表里是
  **待填**占位，本 PR 合并前未在测试机跑发布；ai-agent 的 SSE 长流收尾**当前不可判定**（没有只读流式端点）。
- 判据：`tests/unit_ci_workflows/test_zero_downtime_m1_cutover.py`（19 条，含 8 条注入式红证：把切换改回
  「重建 + reload」⇒ 判红）。设计/验证口径见 `docs/deployment/zero-downtime-release.md` 的 M1-a / M1-b。

### 内测期官网隐藏自助入驻入口：官网不再露出「商家入驻 / 免费开通」，`/register` 保留为内部入口（2026-11-23，issue #9066）

- **形态**：官网导航 / 页脚 / 首页 / 关于 / 产品服务 / 联系页不再出现「商家入驻 / 免费开通 / 立即入驻 / 提交入驻申请」入口，
  引导文案收口为「预约演示 / 联系我们」；`/register` 页面与 `POST /api/auth/register` **原样保留**
  （内测期内部入口 = 内部同事直接访问 URL 自助开通测试租户；`robots.txt` 一直 Disallow `/register`）。
- **开关**：单一来源 `frontend/admin-web/src/config/onboarding.ts` 的 `SELF_SERVICE_ONBOARDING_OPEN = false`；
  内测结束改回 `true` 即整体恢复（判据会当场变红，按提示同步断言）。
- 判据：`frontend/admin-web/tests/unit/onboarding-entry-hidden.test.tsx`（6 个官网面零 `/register` 链接与四类入口文案 /
  `/register` 内部入口保留 / 类级元守卫：官网面任何 `/register` 出处必须引用开关，含注入式红证）+ 各页既有断言同步。

### B 端小程序补上微信隐私授权弹窗（照片 / 摄像头 / 麦克风）：未同意的工人扫码 / 拍照 / 语音不再全挂（2026-11-22，issue #9011）

- **病灶**：小程序后台已申报《用户隐私保护指引》三类（选中的照片或视频信息 / 摄像头 / 麦克风），但端侧**一处**隐私授权流程都没有（`onNeedPrivacyAuthorization` / `requirePrivacyAuthorize` 全仓 0 命中）⇒ 未同步过同意的用户调 `chooseImage` / `scanCode` / `getRecorderManager` 直接被微信拦下（`fail privacy permission is not authorized`）：工人**拍照入库 / 补打 / 发货 / 库存修正**、**扫码报工 / 裁高 / 精裁 / 质检**、**按住说话**全部失败，且没有任何判据会变红（接口调用本身写得没问题）。
- **形态**：新增 `frontend/bmini-app/src/utils/privacy.ts`（幂等注册 `Taro.onNeedPrivacyAuthorization`；`resolve` **入队**（多个隐私接口同时 pending 时逐个回应）+ 通知订阅者；`resolvePrivacy(agree)` 的 `agree` **必带 `buttonId='agree-btn'`** —— 官方字段名，缺了微信不认、pending 接口不会继续）+ `frontend/bmini-app/src/components/privacy/PrivacyPopup`（自定义弹窗：三类用途逐字等于后台申报、`查看完整《隐私保护指引》` 走 `Taro.openPrivacyContract`、「同意并继续」是唯一的 `open-type='agreePrivacyAuthorization'` 按钮、「暂不同意」走普通按钮）。
- **挂载**：`app.tsx` 里注册一次；`<PrivacyPopup />` 挂在**会（直接或经依赖传递）触发隐私接口的 9 个页面**（聊天页 + 工人报工 / 入库 / 补打 / 发货 / 库存 / 裁高 / 精裁 / 质检）—— 页面集合由判据**现取**（新增触发页不挂弹窗即判红），不是手抄清单。小程序端**不能**把它挂在 `App` 里（App 里多渲染的节点没有页面归属，界面看不到）。
- **为什么用自定义弹窗而不是等微信官方弹窗**：官方兜底弹窗（开发者不响应 `onNeedPrivacyAuthorization` 时微信自动弹）只有「允许 / 拒绝」，没有三类用途说明、打不开指引全文；而《用户隐私保护指引》5.2 要求「变更用途时以弹窗、站内消息等显著方式告知」⇒ 自己的弹窗是**可复用**的告知面，官方弹窗只作兜底。
- **h5 降级**：taro-h5 把 `onNeedPrivacyAuthorization` / `openPrivacyContract` 实现成 `temporarilyNotSupport(...)` 的 stub（**函数存在但非真实现**）⇒ 按编译目标（`isH5()`）判；h5 下注册即 no-op、指引改走说明弹窗（不留点了没反应的死链），h5 构建与既有单测不受影响。两个 API 已登记进 `utils/platform.ts` 的 h5 台账。
- **`__usePrivacyCheck__` 不加**：官方《小程序隐私协议开发指南》「2023.09.14 更新」—— 隐私相关功能原定 2023-09-15 默认启用、后延期至 **2023-10-17**，**该日之后不论 app.json 里有没有配置 `__usePrivacyCheck__`，隐私相关功能都会启用**（写在 `app.config.ts` 的注释里）。
- **零业务改动**：扫码 / 拍照 / 录音的调用方式一字未动（授权由微信在调用时自动触发）。
- 判据：`frontend/bmini-app/tests/privacy-authorization.test.tsx`（幂等 / payload 含 `buttonId` / 多 pending 队列 / h5 no-op / 文案逐字 / 按钮唯一性 / 页面挂载类级守卫 / 注册点唯一）+ `frontend/bmini-app/tests/h5-platform-api-guard.test.ts`（台账射程同步）。

### 到期待办在多实例部署下不再重复提醒：扫描改数据库原子领取 + 通知补稳定幂等键（2026-11-22，issue #9019）

- **现象**：两个 admin-api 实例同秒扫到同一批到期 `pending` ⇒ 各写一条站内通知（员工收到重复的到点提醒），
  且两行最后都是 `fired`，事后从数据上分辨不出重复。根因 = 扫描腿是纯 read-modify-write（无占位）+ 通知未传 `dedupeKey`
  ⇒ V187 的 `uk_notifications_dedupe` 对这条写入不生效。
- **改后**：扫描腿改成**一条**数据库原子领取（`UPDATE … SET status='firing', claimed_by/claimed_at …
  WHERE status='pending' … RETURNING`，同一行只有一个实例领得到）；投递带稳定 `dedupeKey = scheduled_task:{taskId}`
  （重复插入撞唯一索引 ⇒ 当「已发」，不报错）；领取后实例崩溃时，超过 **5 分钟**的 `firing` 由每轮扫描先放回 `pending`
  （租约回收，不永久卡死）。**通知内容 / 模板 / 触发规则一字未改**（单实例行为不变，只是不再重复）。
- 判据：`ScheduledTaskMultiInstanceClaimRealDbTest`（真 PG 两实例并发：改前 12 条通知 ⇒ 改后 6 条）、
  `ScheduledTaskServiceTest`、`ScheduledTaskMapperTest`。
- 迁移：`V215__add_scheduled_task_claim_lease.sql`（加 `claimed_by`/`claimed_at` + 部分索引；回滚见文件头）。

### 下单幂等键改为确定性派生：滚动部署断流 / 重试落到另一实例 / 进程重启后不再重复下单（2026-11-22，issue #9017）

- **形态**：ai-agent 下发的 `X-Client-Request-Id` 改成由「租户 + 会话作用域 + 操作 + 订单业务事实 + 时间窗」
  **确定性派生**（sha256）；`uuid4` 随机串与 `lru_cache` 都不再参与键的取值。业务事实口径 = `order_facts_of`
  （手机号 + 每行 名称/数量/单价/加工费 + 合计），**不含**地址/备注/安装小区（确认后补、重试可改写）与
  `subtotal`（服务端按 数量×单价 重算）。窗口默认仍是 10 分钟（`IDEMPOTENCY_WINDOW_SECONDS` 可调）。
- **之前（资金级）**：键在**进程内**生成（`@lru_cache` + `uuid4` + 10 分钟窗）⇒ 实例 A 已落库并写完快照、
  SSE 未推完被滚动部署重建 ⇒ 顾客重发落到实例 B ⇒ B 的缓存里没有这条记录 ⇒ 全新随机键 ⇒ 服务端按
  `(tenant_id, client_request_id)` 查不到 ⇒ **再落一单**（同手机号/同 SKU/同数量）。同形还有：重试被负载均衡
  打到另一 pod、进程重启、同窗活跃写请求超 12288 条把旧条目挤出缓存。
- **取舍（显式登记）**：「纯确定性 + 定期轮换」在跨桶边界上有数学残差（599s 发起、601s 重试会落在相邻桶
  ⇒ 两把键）。本单选择确定性与跨实例一致优先；要消掉残差需要共享状态锚（Redis `SET NX` + TTL 或确认卡/
  轮次 id 进 `ToolContext`），已在 issue #9017 登记为后续项。
- **不变**：服务端 `ClientRequestIdService`（DB 去重 + 回放）+ 头名 + ≤128 长度约束未动；单次下单行为与
  话术逐字不变；`replayed=true` 的回放话术不变；会话作用域（#4195）与操作维度（#4212）语义不变。
- 判据：`backend/ai-agent-service/tests/test_order_idempotency_key_deterministic.py`（两个**独立 OS 进程**
  同一意图 ⇒ 同一个键；不同数量/金额/顾客 ⇒ 不同键；`uuid4` 打成抛异常后取键照常 —— 前两条改前必红）。

### 微信 access_token 外置到 Redis：全实例共用一把，多实例不再互踢（2026-11-22，issue #9018）

- **背景（集群就绪审计 P0-1）**：token 原先缓存在 `WechatService` 的**进程内字段**里（注释原文「进程内缓存（单实例足够）」）。
  微信侧对一个 appid 只维持一把有效凭证 ⇒ 实例 A 刷新后实例 B 手里那把立即作废，B 却按自己算的 TTL 继续用
  （最长约 2 小时）⇒ **一半流量间歇性登录 / 换手机号失败（40001）**，而且没有任何读数会先变红。
- **改后**：token 落 Redis（`wechat:access_token:{appid}`，TTL = `expires_in - 300`），全实例一把；
  刷新由 `SET NX` 锁串行化（拿不到锁的实例短轮询复用别人的 token，超时不刷新、回落旧 token 并记 WARN）；
  本地只保留 ≤60s 的短缓存；换号接口回 `40001 / 42001` 时清本地缓存 + 换掉共享存储里的坏 token 并重试一次。
- **降级**：Redis 未接线 / 不可用 ⇒ 退回原进程内行为（WARN + 60s 静默期），**不会**把 Redis 故障放大成登录失败。
- **单机行为不变**：没有 Redis 时与改前等价（同一把 token、同样的 7200s / 提前 300s 刷新口径）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/WechatAccessTokenProviderTest.java`（用例 `API-025`；
  离线两实例 + 共享 Redis 替身：改前供应商侧 2 次 / 改后 1 次；含「主代码不得再出现进程内 access_token 缓存字段」的类级元守卫）。

### 部署期 JWT 同源断言真正可判：读宿主权威源 + `\n` 形态归一化 + `file:` 缺失前置 fail-closed（2026-11-22，issue #8989）

- **之前（2026-11-21 真实部署实测）**：`== 2.5.9` 的 JWT 同源断言**永远 SKIPPED** —— 它用
  `docker compose exec` 读**运行中的容器**（容器没重建 ⇒ 读到旧容器），且 `.env.*` 里是**单行 + 字面 `\n`**
  的 PEM，按行 awk 取不到 body ⇒ 两侧都 `<不可判定>`。也就是说这条断言在生产上**等于不存在**，
  却让人以为已经守护。提示行还写了裸反引号 ⇒ 部署日志真的出现 `JWT_*: command not found` 与
  `file:/opt/…: No such file or directory`，提示语被吃成残缺文本。
- **改后**：断言只读**宿主权威源**（`.env.admin-api` / `compose` 的 `environment` / `file:` 指向的宿主文件），
  PEM 提取前先把字面 `\n`、`\r` 归一化，提取失败时打印「读到了什么形态」；
  `SKIPPED` **只允许**「两侧都走 classpath 默认」这一种形态，只有一侧可判 ⇒ `INCOMPLETE` + `exit 1`。
- **部署破坏性风险（本单 ④）**：任何服务的 `JWT_PRIVATE_KEY/JWT_PUBLIC_KEY` 是 `file:` 形态时，
  宿主路径必须在**任何 `docker compose up` 之前**校验存在且可读，否则 `exit 1` —— 挡住
  「ai-agent 重建时起不来 ⇒ AI 接口全挂」。
- 判据：`tests/unit_ci_workflows/test_swas_jwt_same_source.py`（含 3 条注入式红证：`\n` 形态指纹 /
  宿主 `file:` 缺失前置判红 / 反引号回归检测），并把 PR #8978 整体重排的
  `tests/unit_ci_workflows/declared_effective_registry.json` 恢复成 compact 单行格式（只保留 1 条语义新增）。

### 语音识别接入 Token Plan 非实时通道（`ASR_MODE=http`），端点与生图相同（2026-11-21，issue #8987）

- **背景（生产实测）**：生产用阿里云百炼 **Token Plan 订阅**（`sk-sp-` key），订阅里唯一可用的语音识别模型
  `qwen-audio-3.0-asr-flash` 是**非实时**的 —— 它走**与商品生图完全相同**的多模态端点，不接 WebSocket 实时识别。
  既有 `app/api/asr.py` 只有实时流式通道 ⇒ 生图通、**语音不通**（不是 key 问题，是协议不匹配）。
- **形态**：`app/config.py` 新增 `ASR_MODE`（缺省 `realtime`，**不改变既有部署行为**）+ `ASR_HTTP_MODEL`
  （`qwen-audio-3.0-asr-flash`）+ `ASR_HTTP_URL`（可 env 覆盖）；`app/api/asr.py` 的 `_transcribe_audio` 按 `ASR_MODE`
  分派，`http` 分支 = base64 data-URI + `parameters.format/sample_rate/language_hints`，文本读 `output.text`
  （兜底 `output.sentence.text` / 顶层 `text`），空文本沿用「未识别到语音内容」。
- **🔴 记下来的坑**：`parameters.format` **必填** —— 少了它网关回 `400 {}`（**空 body**、~90ms 拒单，无 message 可读）。
  形态与排查口径见 `docs/deployment/voice-asr-token-plan.md`。
- **不变**：缺省 `realtime` 时行为逐字不变；实时流式通道保留为回滚口；生图逻辑未动；错误口径沿用既有
  401/403 不可用 · 429 配额 · 5xx 暂时不可用；日志不记 key、不记响应体。
- **生产切换（部署侧，不在本 PR）**：`.env.ai-agent` 写 `ASR_MODE=http`。
- 判据：`backend/ai-agent-service/tests/test_asr_http_mode.py`（`API-024`，含「删掉 `parameters` ⇒ 判据必红」的注入式红证）。

### JWT 验签公钥与 admin-api 同源：ai-agent 改读同一份密钥文件，部署期不一致即判红（2026-11-21，issue #8976）

- **形态**：`deploy/swas/docker-compose.yml` 的 ai-agent 不再硬编码 PEM，改成
  `JWT_PUBLIC_KEY=file:/opt/migao-deploy/jwt/public.pem` + 挂 `/opt/migao-deploy/jwt:ro`
  （与 admin-api 的签名密钥**同一份文件**）；`backend/ai-agent-service/app/config.py` 支持 `file:` 前缀，
  且**仍接受**直接给 PEM 内容（既有 `.env` 部署不用改）。缺文件 ⇒ ai-agent 起不来（fail-closed）。
- **之前**：admin-api 用 `.env.admin-api` 的 `file:/opt/migao-deploy/jwt/*.pem` 签发，ai-agent 用 compose 里
  硬编码的另一对 PEM 验签 ⇒ 生产 AI 接口**全部 401**（`TOKEN_INVALID: Signature verification failed`），
  而两侧都不报错、**永远不会自己好**（2026-11-21 实测两把钥匙指纹 `c58e54d6…` vs `ba01a29f…`）。
- **部署期硬断言**：`deploy/swas/deploy.sh` 新增 `== 2.5.9`，比对两侧容器内**实际生效**的公钥指纹 ——
  `JWT_KEY_SAME_SOURCE=OK` / `=MISMATCH`（打印两侧指纹 + 排查口 + `exit 1`）/ `=SKIPPED`（取不到 ⇒
  **不判绿**）。
- **同时修**：① `JwtTokenProvider` 的 classpath 兜底改成**只读流**（`jar:nested:/app/app.jar/!BOOT-INF/classes/`
  这类资源没有「文件」可指，先问 `exists()` / 用 `getFile()` 就永远读不到 —— 实测「去掉 `JWT_*` 就起不来」）；
  ② 凡重建容器之后必须 `nginx -s reload` **并**探测本机上游回 200，否则判红（实测重建换 IP + nginx 缓存旧 IP
  = 全站 502 约 90 秒）；③ compose/`.env*` 里任何 `file:` 路径都必须被卷覆盖（类级判据扩到 `environment:`）。
- 判据：`tests/unit_ci_workflows/test_swas_jwt_same_source.py`（含桩化 docker/curl 跑真实 `deploy.sh` 的
  执行式红证）、`tests/unit_ci_workflows/test_swas_container_runtime.py`（12b 类级挂载）、
  `backend/ai-agent-service/tests/test_config.py::TestJwtPublicKeyFilePrefix`、
  `backend/admin-api/src/test/java/.../JwtTokenProviderClasspathResourceTest.java`。
- **不变**：`.env*` 文件内容、镜像、端口与域名；不改任何测试门禁的通过条件。

### 部署 compose 补回 admin-api 的 jwt / uploads 宿主挂载，蓝绿 green 同步挂卷（2026-11-21，issue #8969）

- **形态**：canonical `deploy/swas/docker-compose.yml` 的 admin-api 补 `jwt:ro`
  （`.env.admin-api` 的文件式私钥 `JWT_PRIVATE_KEY=file:/opt/migao-deploy/jwt/private.pem`）与
  `/opt/migao-deploy/uploads:/app/uploads`（上传图片的落盘面）；`docker-compose.bluegreen.yml` 的每个
  green 补**逐字相同**的卷。
- **之前**：仓库 compose 里这两条挂载根本不存在（生产旧容器上的挂载来自历史手工创建）⇒ 只要「按仓库
  compose 重建容器」就会 `JWT RSA 密钥加载失败` 起来即崩；且 green 从不挂卷 ⇒ 蓝绿预验证对 admin-api
  **必然**失败（2026-11-21 实测 `admin-api-green -> 000000 ×10`，`api.cytda.com` 502 约 3 分钟）。
- **判据**：parity 守卫把 `volumes` 纳入逐字一致（删卷 / 改 `:ro` 判红），并新增「`.env*` 里所有 `file:`
  路径必须被卷的容器目标覆盖」的类级判据（取不到 env 文件 ⇒ SKIPPED 不可判定，不判绿）。
- **不变**：`.env*` 文件、镜像与端口；不改 `deploy/swas/deploy.sh`。

### 入库标签二维码的 origin 改为构建期可覆盖：生产标签不再指向测试服务器（2026-11-21，issue #8942）

- **缺陷（已验收确认）**：B 端 H5 打印的入库标签，二维码内容来自 `frontend/bmini-app/src/utils/inbound/truth.ts` 里写死的 `https://app.migaozn.com`；生产落地面是 `app.cytda.com` ⇒ **生产打印出来的标签把扫码请求送到测试服务器**（线上 `/b/js/app.js` 里能读到 `w="https://app.migaozn.com",b="/i/"`，与常量逐字吻合）。页面上一切正常，只有工人扫了才会发现。
- **改法**：origin 改成 `process.env.TARO_APP_PUBLIC_APP_ORIGIN || 'https://app.migaozn.com'`，并在 `frontend/bmini-app/config/index.ts` 的 `defineConstants` **显式登记**该键（缺省回落空串；不登记则无 `.env` 的构建会残留 `process.env` ⇒ 浏览器端白屏，issue #2693）。**缺省值逐字不变** ⇒ 不传 env 的构建（测试环境 / 既有产物）行为不变；minify 时 `''||'https://app.migaozn.com'` 折叠为同一个字符串字面量（terser 实测）。
- **写读同源**：解析侧（`frontend/bmini-app/src/utils/inbound/codeSpace.ts`）继续用**同一个常量**取主机名 ⇒ 换 origin 时写侧与解析侧一起跟着走，不另写域名。
- 判据：`frontend/bmini-app/tests/inbound-label-origin-env.test.ts`（O1 缺省逐字不变 / O2 覆盖生效 / O3 写读同源 / O4 defineConstants 接线，含两条注入式红证）；既有断言（`inbound-print-geometry-single-source.test.ts` C5 等）在缺省下**零改动通过**。
- **联调口径**：构建 B 端 H5 时传 `TARO_APP_PUBLIC_APP_ORIGIN=https://app.cytda.com`；不传 ⇒ `https://app.migaozn.com`。关联 #8932（生产按 `cytda.com` 域名发布；bmini 的标签 origin 是那一轮剩下的缺口）。
- 边界（照实登记）：解析侧只认**当前构建**的 origin ⇒ 切 origin 之前打印的旧 origin 标签在新构建里判 `foreign`（它们的二维码本身也仍指向旧环境）；是否加「多主机白名单」是后续迁移决策，不在本条目内静默扩大范围。

### 小程序端不再直连蓝牙标签机：出纸只走手持标签机（2026-11-21，issue #8939）

- **用户裁定**：2026-11-21 逐字「可以理解为都有手持标签机」（回答「每个班组都有标签机，还是部分工人只有手机？」）。
- **改前**：工人端有三条打印通道 —— 小程序（`lpapi-ble-wx` + `wx.*BLE`）/ 浏览器 Web Bluetooth / 手持标签机（机身内置打印机）。小程序那条**真机从未验证**（#7802 关闭时自述「小程序侧真机未验，判据全部跑替身」），却在小程序里被判成「可用」⇒ 工人点下去才知道能不能打；它还要求为「蓝牙搜索」声明 `scope.userLocation`。
- **改后**：小程序判**不可用**并给出专属出口「请用手持标签机直接打印；不在身边时到电脑端补打」（原因 `weapp-no-printer`，与「换浏览器」那条分开）；`lpapi-ble-wx` 依赖、`LPAPIFactory` 适配、`app.config.ts` 的 `scope.userLocation` 一并删除。浏览器通道、手持标签机通道、出纸页面与「打印必留痕」红线**一个字节没动**。
- 判据：`frontend/bmini-app/tests/inbound-print-weapp.test.ts`（W1~W4）、`frontend/bmini-app/tests/inbound-print-channel.test.ts`（D3 文案两两不同，含新原因）、`frontend/bmini-app/tests/inbound-print-capability-terminal.test.ts`（T6）。
- **运营侧配套（不在代码内）**：小程序后台「用户隐私保护指引」去掉「位置信息 / 蓝牙 / 设备信息」勾选后重提；顺序 = **先合入本改动、再改声明**（反过来就是「声明与代码不符」）。

### 生产环境按站点域名发布（cytda.com）· 短信走阿里云 · 官网页脚展示 ICP 备案号（2026-11-20，issue #8932）

- **域名只参数化一维**：`deploy/swas/deploy.sh` 新增 `MIGAO_PUBLIC_DOMAIN`（来源：环境变量 > `/opt/migao-deploy/.env.site` > 缺省 `migaozn.com`）。仓库原文落成 `nginx/nginx.conf.canonical`，容器挂载的 `nginx/nginx.conf` 由它渲染；**缺省域名走纯 `cp`、不跑 sed** ⇒ 测试环境产物与改前逐字相同，也不会多出一份生产专用 nginx 副本（避免「生产漏了 HSTS / 限流」这类静默漂移）。域名做字符集校验，畸形值在进 sed 前停住。
- **构建期域名同源**：`NEXT_PUBLIC_API_BASE_URL` / `AI_API_BASE_URL` / `COOKIE_DOMAIN` / `BMINI_H5_URL` 的默认值改由同一个变量派生（缺省值与改前逐字相同）。
- **短信**：`bypass-code` 非空仍走固定短码（不调 SDK）；为空则调用阿里云 `SendSms`，AK / 签名 / 模板任一缺失即抛错（不再静默「已发送」）；发送失败清理验证码与 60s 限流标记，可立即重试。
- **生产上传修复**：admin-api 挂 `./uploads:/app/uploads` 卷（容器 uid 100 对 `/app` 属 root ⇒ `AccessDeniedException` ⇒ 所有图片上传 500）；服务器 `.env.admin-api` 补 `SERVICE_TOKEN_SECRET`（ai-agent 代理上传恒 401）。
- **生产发布入口**：`deploy-prod.yml` 补 C′ 形态必需的 `BUILD_SERVICE/BUILD_SHA/BUILT_AT`（缺了会在服务器去买一个不存在的镜像）、`allow_downgrade` 输入、实例变量兼容、90 分钟上限与产物域名断言。
- **官网页脚**：展示「浙ICP备2026096585号-2」并链接工信部；公安联网备案通过后在同一区域追加。
- 判据：`tests/unit_ci_workflows/test_prod_domain_rendering.py`（9 例，含 4 条注入式红证）、`tests/unit_ci_workflows/test_swas_deploy_config_pinning.py`（49 例）、`SmsServiceTest`（15 例）、`frontend/admin-web/tests/unit/components/CorporateFooter.test.tsx`（7 例）。
- 边界（照实登记）：只覆盖「代码侧具备生产发布能力」；线上实际部署与备案审核不在本条目判据内。

### 关于我们页「我们是谁」内容重写：换论点而非换句式（2026-11-10，issue #8894）

- 用户 2026-11-10 逐字：「是让你把内容重写，不是换个格式」（针对 #8892 只改句式与段落结构）。
- **第一段改判问题**：从「规格多、环节多」改为**知识不在系统里** —— 算料靠经验系数、排产靠车间判断、
  报价靠对客户的了解；系统里留下的往往只有开单与记账，人一换、门店一多、订单量一涨，知识就开始流失。
- **第二段补上建序**：先把算料、工序、批次与计件做成可执行的功能，再让 AI 站上去；回答取自同源数据，
  且都要能落回系统里的真实记录（原稿只描述产品构成，没回答「为什么这样建」）。
- **第三段写出代价**：没有做「什么都能聊」的通用助手，也没有先做跨行业平台；换来的是每个答复背后有据可查 ——
  这才是能力边界公开写在页面上的原因（原稿只有「不做万能」的免责表述）。
- **不变**：米宝 / 黄金策分工与数据同源口径；不新增不可核实的数字、案例与年份。

### 关于我们页「我们是谁」三段重写：从说明书改成一条因果链（2026-11-10，issue #8892）

- 用户 2026-11-10 逐字：「这段文字还要优化，这个不要遵循现有的说辞，得重新写一份」。
- **第一段**起头由「布艺商家的日常经营与标准品零售差异明显」改为「布艺与窗帘是被规格定义的生意」，
  规格、加工费、工序、批次、余料串成因果链，收在「经营者拿到的是滞后于现场的口头汇总」。
- **第二段**由「观星台的产品形态是多租户 SaaS 底座……」改为「观星台把这条链路收进同一平台」——
  先给动作再给事实（米宝 7×24 接待与下单售后、黄金策自然语言问答经营数据），
  收在「两侧读取同一数据源，顾客听到的与后台记录一致」（不再把架构名词摆在正文首句）。
- **第三段**改「我们不为 AI 许诺万能」，结尾由「才有资格谈能力」改为「能力才站得住」。
- **不变**：真实流程事实（颜色 × 售卖方式 × 门幅、加工费按米与套、批次与缸号、余料）、双 AI 分工、
  数据同源口径；不新增案例与数字。

### 官网首页其余区块文案重写：每个区块先给判断，再给事实（2026-11-10，issue #8890）

- 用户 2026-11-10 裁定：「重写，一次全部搞定」（承接 #8884 主标 / #8886 关于我们 / #8888 其余三页）。
- **区块标题改为判断句**：`AI 的价值，要落在经营现场` ⇒ `智能化的价值，由经营现场检验`；
  `智能、业务与数据，共用同一底座` ⇒ `四层架构，共用同一数据底座`；
  `顾客侧服务，经营侧管理` ⇒ `顾客侧接待，经营侧决策`；
  `从询价到交付，经营链路完整贯通` ⇒ `从询价到交付，全程在同一平台内完成`；
  `布艺经营的四项核心能力` ⇒ `四项行业能力，通用工具做不到`；
  `覆盖经营全链路的能力域` ⇒ `八个能力域，就是后台的菜单`；
  `深耕布艺，服务不同经营形态` ⇒ `深耕布艺，服务四种经营形态`；
  `企业级底座，保障数据与权限` ⇒ `企业级底座：隔离、权限与审计`；
  `三步开通，快速上线` ⇒ `三步开通，无需自建基础设施`。
- **经营课题导语**改为四句排比点题：「询价靠经验、进度靠追问、库存靠台账、服务靠人手：四件事各自成账，
  正是智能化要解决的起点问题。」
- **不变**：能力清单与菜单名、GB/T 47746-2026 宣称与免责小字、双 AI 边界、六步链路与四项行业能力的事实口径；
  不新增案例、价格与认证。

### 官网其余页面文案重写：产品与服务、联系方式、下载中心（2026-11-10，issue #8888）

- 用户 2026-11-10 裁定：「其他页面也可以推进重写」（承接 #8886 关于我们页）。
- **产品与服务**：H1 由「米宝与黄金策，以及全链路经营平台」改为「从顾客咨询，到经营决策」；页头导语重写；
  「八个能力域，逐项展开」→「八个能力域，落到功能入口」；
  「开通流程简单，无需自建基础设施」→「无需自建基础设施，开通即可使用」；「岗位权限开箱可配」→「岗位权限预置可调」。
- **联系方式**：页头导语去口语（「即可」/「不需要等回复」）；FAQ 区标题「常见问题解答」→
  「关于开通、成本与 AI 的边界」；入驻通道标题「可直接开通，无需等待回复」→「开通无需等待回复」。
- **下载中心**：「安装前请先看这三条」→「安装前的三项确认」；
  「用 SHA-256 确认安装包没有被改过」→「用 SHA-256 核对安装包完整性」；校验说明改写为书面语。
- **不变**：功能条目、能力域清单、FAQ 答案、安装说明与校验命令等事实口径一字未改；不新增价格、认证与客户案例。
- **同步**：命中的三条单测断言随文案更新（services 两条、匿名首屏 SSR 一条）。

### 关于我们页文案整体重构：写出宏伟愿景、价值观改为有主张的判断（2026-11-10，issue #8886）

- 用户 2026-11-10 逐字：「关于我们整个页面都要重构文案，现在的版本水平太低了」「体现不出我们公司宏伟的愿景」。
- **使命**：`把智能化的成本与门槛降下来，让布艺商家用得起、也用得上 AI`
  ⇒ `以可负担的成本，让 AI 数智化成为布艺企业经营的基本能力`。
- **愿景**：`让智能化与 AI 走进每一家中小企业 …… 交到中小商家手上`
  ⇒ `让每一家中小企业，都拥有与大企业同等的经营能力。观星台从布艺行业起步，把 AI 数智化带向更多行业，让规模不再是经营能力的边界`。
- **核心价值观**：`技术驱动 / 客户至上 / 行业深耕 / 数据安全`（放在任何公司都成立的通用词条）
  ⇒ `能力以落地为准 / 先解决真问题 / 把行业做透 / 数据不出租户`；区块标题改为「我们如何做判断」。
- **首屏与区块标题**：lead 改为「以布艺行业为起点，把 AI 数智化做成中小企业可负担、可依赖的经营基础设施」；
  产品原则标题改「AI 的边界与授权」、技术底座标题改「两侧 AI 与多租户架构」（去掉 kicker 与标题的重复词）。
- **口径修正**：metadata 去掉会漂移的「六个能力域」，改为「商品、客户、交易、生产、仓储与组织等能力域」。
- **不变**：能力边界、工具白名单、404 隔离、四端同源等事实口径一字未改；不新增年份 / 客户案例 / 市场数字。

### C 端 Agent 对外称呼「元元」改名为「米宝」（2026-11-10，issue #8881）

- 用户 2026-11-09 钉钉：「把元元改名为米宝，全项目都改掉」。
- **改后**：C 端顾客侧 Agent 的用户可见文案、系统提示词 / 欢迎语、系统默认客服名、当前文档与部署标识
  （C 端 H5 `<title>`、发布腿的串端校验标记）统一为「米宝」；`tenant_ai_configs.bot_name` 的
  系统默认值与列默认值由新增迁移 V213 回填 —— **只改仍是默认值「元元」的租户**，商户自定义过的名字一个字不动。
- **不变（改了会破接口 / 数据）**：内部标识符 `xiaobu` / `persona` / `agent_type` / `mibao` / `botName` /
  文件名与接口参数；服务端来源协议值 `[米宝解读]`；历史迁移（V150 等）、CHANGELOG 历史条目与用例 `merge_log`。
- **类级固化**：扩展 `tests/unit_ci_workflows/test_positioning_copy_terms.py` —— 旧称呼（元元 / 小布 / 米高）
  反回流 + 新称呼正向锚 + C 端提示词字符串面扫描（`C_END_PROMPT_SURFACES`）+ 判别力自证。

### 官网首页 Hero 主标改为「用 AI 数智化 / 赋能每一家中小企业」（2026-11-10，issue #8884）

- 用户 2026-11-10 逐字：「这句话可以改的好听些，比如用AI数智化赋能中小企业，现在这句话太平淡了」；
  在 5 个候选口径中**选定 A（赋能型）**。
- **改前**：`把 AI 智能化技术 / 带给每一家中小企业` ⇒ **改后**：`用 AI 数智化 / 赋能每一家中小企业`。
  两行结构不变（第 1 行白色说技术、第 2 行金色渐变说受益人，9 / 9 字），`lg` 断点仍在栏宽内不折行。
- **连带**：`metadata.title` 的 SEO 绝对标题同口径；设计文档的首页定位句、hero 单测断言与口吻自证样本同步。
- **不变**：副标、CTA、能力域计数（现取 8）与口吻词表一字未动 —— 新主标逐个对照过三条禁令
  （口语词表 / 「一+量词」修辞 / 「位」量 AI），均不命中。

### 经营报表「经营数据」去掉「客单价」卡（2026-11-09，issue #8869）

- 用户 2026-11-09 钉钉：「经营报表页面：把『经营数据』里的『客单价』去掉」。
- **改后**：`/dashboard`「今日经营」段的经营数据由 4 卡改为 **3 卡**（今日订单数 / 今日销售额 / 本月销售额）；
  只为该卡服务的派生读数（今日销售额 ÷ 今日订单数）与第 4 格加载骨架同批退场。
- **不变**：其余卡片读数与环比口径、报表五卡、下钻链接、权限码与接口一字不动。
### 官网对外面收口：商家小程序受众去「店长」、下载页去品牌、版本信息不摆内部标识（2026-11-09，issue #8868）

- **产品与服务 · 商家小程序受众**：`老板 / 店长（移动端）` ⇒ **`老板 / 员工 / 工人（移动端）`**
  （用户逐字：「这里改成老板/员工/工人 不要有店长」）。
- **下载中心 · Android 手持机**：副标题与页头 chips 去掉上游硬件厂商名（用户逐字：「不要有品牌信息」）；
  端名（Android 手持机）与安装引导一字未改。
- **版本信息区（用户圈红的那块）改口径**：清单里的 `notes` 是终端仓的开发改动日志
  （`__CFG__` / `printerMode` / `issue #53/#55`），**不再上屏**（§31 P3「不摆内部标识」）；
  卡片常驻面只留「版本 / 发布时间 / 安装包大小 + 一句用户向版本说明」，
  SHA-256 收进可展开的「查看 SHA-256 校验值」—— 要核对时一点即得，首屏不再被 64 位十六进制占满。
- **类级固化**：官网对外面源码出现品牌名（商米 / SUNMI）或内部标识（`__CFG__` / `printerMode`）⇒ 判红；
  下载页另钉「清单 notes 一个字都不上屏」。
- 边界（照实登记）：`notes` 仍由清单解析，只是**本页不渲染**；终端内「检查更新」弹窗的版本说明不受影响。

### 官网首页重构为「把 AI 智能化技术带给中小企业」叙事（2026-11-09，issue #8863）

- **改前**：首页以「AI 客服与经营系统 / 覆盖布艺经营全流程」开篇，按双 AI 功能清单铺开；没有企业使命、
  经营课题、平台架构与经营价值层次；「适合行业」列了尚未验证的家居建材 / 服装服饰 / 电商零售。
- **改后**：Hero 改为「把 AI 智能化技术 / 带给每一家中小企业」，副标说明观星台面向布艺 / 窗帘企业；
  新增经营课题、平台四层架构、经营价值、关于词元通达四个层次；能力地图收为 8 个能力域的菜单名矩阵，
  完整说明留在产品与服务页；适用企业收窄为窗帘定制商 / 布艺加工厂 / 批零一体企业 / 品牌与渠道商。
- **同步修正**：产品与服务页「七个能力域」计数改为 8（现取 `capabilityDomains`），能力域简介改为名词化书面语。
- **不变**：双 AI 能力与边界、行业正名、GB/T 47746-2026 宣称与免责小字、四端数据同源、无虚构案例 / 价格 / 认证。

### 「经营概览」与「报表中心」合并为「经营报表」：按查看 / 分析 / 管理三段重排（2026-11-09，issue #8852）

- 用户 2026-11-09 钉钉：「把『经营概览』和『报表中心』两个页面整合为一个页面『经营报表』。整合后的页面展示要符合用户查看、分析、管理逻辑，不要把数据乱七八糟的杂揉在一起。」
- **改前**：两个并列菜单项（`/dashboard`「经营概览」+ `/reports`「报表中心」）、各一套页头；看经营数据要在两页之间来回切。
- **改后**：单一入口「经营报表」（`/dashboard`，权限码 `dashboard:view` 不变），按三段阅读顺序重排 ——
  **今日经营（查看）**：AI 速览/简报、待处理 5 卡、经营数据 4 卡、AI 接待占比；
  **经营分析（分析）**：订单/销售额趋势、订单状态分布，以及订单毛利 / 库存滞销 / 员工业绩 / 质量成本 / 应收账龄五张报表（区间筛选随报表段）；
  **经营明细（管理）**：近期订单、商品销量排行。旧 `/reports` 保留为重定向薄壳（旧深链不 404）。
- **不变**：统计口径、金额算法、报表四条展示纪律（空数据 ≠ 0 / 未知不填 0 / 合计不完整标注 / 区间只作用三张报表）、
  下钻链接与权限码一字不动；菜单节点数 28 → 27（两页合成一项），登录落点仍是 `/dashboard`。

### 观星台全部列表页操作列按钮逐条平铺；商品管理列表支持非操作区域整行点击进详情（2026-11-09，issue #8849）

- **改前**：商品管理、知识库、员工管理、审批中心、返工单、成品仓仓位、工人档案等列表的「操作」列都是
  「1 个主行动 + ⋯ 菜单」——「查看 / 推荐 / 下架 / 删除 / 重置密码 / 驳回 / 撤回 / 取消」等要先展开菜单；
  商品行本身不可点，进详情只能从菜单里点「查看」。
- **改后**：
  - 商品管理列表：非操作区域点击整行 ⇒ `/products/{id}`（复选框与操作按钮各自拦冒泡，不误触跳转）；
    操作列把该状态可做的动作逐条平铺（在架 = 编辑 / 查看 / 推荐 / 下架 / 删除；已下架 = 上架 / 查看 / 编辑 / 删除；
    审核中 = 查看；草稿 = 编辑 / 删除）。
  - 其余列表页（知识库 / 员工管理 / 审批中心 / 返工单 / 成品仓仓位 / 工人档案）的「⋯」一并退场，
    动作逐条平铺、同屏可见；销售订单列表维持 2026-11-07 已落地的平铺形态。
- **不变**：零接口 / 数据模型 / 权限判定改动；逐条动作的条件与回调和改前一致，危险动作仍走各页既有的
  二次确认弹窗；操作列「不折叠」的类级判据取代原「一行可点 ≤ 2」口径（`RowActions` 原语退役）。

### 订单详情页「加急/到货日」上收页面顶部，与「订单操作」合并为一个模块（2026-11-09，issue #8848）

- **改前**：「加急 / 到货日」（含外发加工开关）嵌在「商品信息 → 基础信息」内，操作入口与信息区混排。
- **改后**：整块移入页面顶部「订单操作」区域卡（状态与整体操作下方），与整体操作合并为同一个模块；
  「基础信息」只保留订单编号 / 下单 / 支付 / 发货 / 确认收货时间。
- **不变**：`PUT /api/admin/orders/{id}/urgency` 的字段与保存语义、可见状态、徽标真值来源均零改动。

### 订单详情页按「商品信息 / 作业单 / 订单操作」三区重排：整体操作上收页面顶部、局部操作贴对应信息（2026-11-07，issue #8838）

- **三个区域**：商品信息区域（基础信息 + 商品明细 + 收货信息，同一张区域卡，不再被操作或其它信息穿插）、
  作业单区域、订单操作区域（页面顶部）。
- **操作层级**：整体操作（打印 / 确认付款 / 发货 / 确认收货 / 退款 / 修改订单 / 关闭订单）集中在页面顶部
  「订单操作」区；局部操作贴对应信息 —— 编辑物流 → 收货信息标题旁、加急/到货日 → 基础信息内、
  复制全部 / 去生产明细 / 去智能派单 → 作业单区域。
- **不变**：打印仍是页面级唯一入口、与订单状态无关（#7544）；各操作的可见状态条件与服务端语义零改动。

### 订单详情「订单操作」模块重排：状态/进度在左、下一步主操作在右，退款等次操作独立分组（2026-11-11，issue #8898）

- **改前**：卡头右侧状态 chip + 打印；卡体进度步骤、分割线、右对齐一排操作按钮（退款 / 发货 / 确认收货同排）。
- **改后**：卡头只保留「打印」；卡体左侧 = 当前状态 + 进度步骤（动线），右侧 = 「下一步操作」列：
  确认付款 / 发货 / 确认收货整宽突出，退款 / 修改订单 / 关闭订单收进次操作组；已完成无主操作、仅保留退款（若未退）。
- **不变**：各操作可见状态条件、作业单拦截引导、提交语义、打印唯一入口（#7544）、加急 / 到货日同模块底部均不变。

### 订单详情「商品信息」费用字段去重 + 时间单行展示（2026-11-11，issue #8896 / #8897）

- **改前**：商品信息卡头「订单实收款」、商品明细下「费用构成」、底部「订单金额 / 优惠金额 / 实收款」三处各说一遍同类金额；
  基础信息的时间按「日期一行、时分一行」两行展示，窄列下更易折行。
- **改后**：三处金额合并为**一张「费用明细」**（商品合计 → 加工费 → 其它构成 → 订单金额 → 优惠金额 / 已退款 → 实收款），
  优惠 / 已退款为 0 时不占行；卡头旧「订单实收款」撤除。基础信息四处时间改「年月日 时分」**单行不换行**
  （`DateTimeCell` 新增可选 `inline` 模式；列表页 / 纸面默认两行版式不变）。
- **不变**：金额仍全部来自落库快照（不重算）、加工费逐行算式与未定价提示保留、接口 / 字段 / 权限零改动。

### 观星台侧边栏二级菜单名称与一级菜单名称对齐：去掉多余缩进（2026-11-07，issue #8835）

- 用户在 #8834 效果后反馈：「现在二级菜单名称缩进太大，把二级菜单名称和一级菜单名称对齐看看效果」。
- **改后**：展开态二级菜单名称左边界由 56px 收到 **38px**，与一级菜单名称同一左边界
  （`pl-[2.375rem]` = `px-2.5` 10px + 18px 图标 + `gap-2.5` 10px）；层级仍靠「一级有图标 / 二级展开态无图标 + 字重」区分。
- **不变**：图标层级、行高、字号、权限码、路径、分组顺序、折叠态图标栏（折叠态没有文字，图标仍是唯一标识）。

### 销售订单列表：非操作区域整行点击进详情，操作按钮平铺（2026-11-07，issue #8837）

- **改前**：行内操作收在「1 主行动 + ⋯ 菜单」里（issue #8011）——「查看详情 / 备注 / 关闭订单 /
  处理退款 / 去发货页」要先展开菜单；行本身不可点，进详情只能从菜单里点「查看详情」。
- **改后**：非操作区域点击整行 ⇒ `/orders/{id}`；行内交互元素（复制订单号 / 备注预览 / 操作按钮 /
  操作格内边距）各自拦冒泡，不误触跳转。「操作」列把该状态可做的动作**逐条平铺**：主行动
  （收款 / 发货 / 确认收货）+ 查看详情 / 备注 / 关闭订单 / 处理退款 / 去发货页，条件与回调逐条不变；
  「⋯」菜单在本页退场（其它列表页形态不动）。
- 零接口 / 数据模型 / 权限判定改动；主行动的 `aria-expanded` 与收起后的焦点归位保持不变。

### 观星台侧边栏菜单图标统一：一级菜单都带图标、二级菜单展开态去图标（2026-11-07，issue #8833）

- **改前（用户反馈「有的一级菜单名称前面有图标，有的没有图标」）**：直达一级项（经营概览 / 报表中心 /
  企业基础设置 / 通知中心）带 18px 图标，而**分组标题（客户服务、订单/商品…8 组）没有图标**；
  组内二级菜单各带 16px 领域图标。
- **改后**：8 个分组标题在名称前渲染自己的**组图标**（18px，与直达一级项同规格；「常用」标签行同步补
  Pin 图标），一级菜单图标面统一；二级菜单**展开态**去掉名称前图标（文本左内距保持 56px，层级仍靠缩进区分）。
- **折叠态例外（照实写明）**：侧边栏收起时二级菜单没有文字，图标是该行**唯一**可见标识与可点区域依据
  ⇒ 保留 16px 图标（去掉会让菜单不可辨、不可用）；折叠态组图标锚点不变。
- 零行为改动：菜单项 / 权限码 / 路径 / 分组与顺序 / 展开与收藏交互一字未动。

### 口径卡补上「冲突消解 / 衰减 / 规则化退役 / 晋升」：同一条口径批不出第二条 active，矛盾口径进不了 prompt（2026-11-06，issue #8175）

- **冲突消解（默认开，安全护栏）**：审批第二条同口径（同 scope + 同触发条件）的卡时**默认拒绝**（409，
  文案给出「先退役 #xxx」与 `supersedes` 两条可照做的出口）；`POST /{id}/activate?supersedes=<旧卡>`
  在同一事务里先退役旧的、再激活新的。读面再兜一层：同组两条 active（含 `conflict_key` 缺失的脏数据）
  只渲染一条，丢弃者在日志里**具名可见** —— prompt 里不会再出现互相矛盾的两条口径。
- **衰减 / 规则化退役（默认关）**：命中计数 `hits` + 最后命中时刻推出指数半衰分（半衰期默认 90 天）；
  连续 N 天无命中（默认 60）且衰减分 < 阈值（默认 0.5）⇒ 转 `retired` 并写**可审计原因**。
  开关 = `PLAYBOOK_AUTO_RETIRE_ENABLED`（默认 `false`，开启前先跑 dry-run 看清单）。
- **晋升（默认关）**：N 个**不同员工**（默认 3）复现同一口径 ⇒ 具备晋升资格；同组已有 active ⇒ **拒绝晋升**
  （不制造第二条矛盾卡）。开关 = `PLAYBOOK_PROMOTION_ENABLED`（默认 `false`）；
  数据面 = 会话 → 员工（`sessions.customer_id → users.id`，排除 C 端角色），缺口与重启条件见 PR body。
- **默认不改变线上行为**：晋升 / 自动退役默认关；命中计数默认开（只在触发条件真命中时 +1，不改 prompt 内容）。

### 口径卡「越用越聪明」接通了会话那一端：B 端纠正自动落成**待审核**的口径卡，审核前一个字都不进 prompt（2026-11-06，issue #8175）

- **改前**：B 端（黄金策）会话的纠正只活在当次会话里 —— 离线抽取器能抽出候选 JSON，
  但候选**进不了审核队列**（字段和 `playbooks` 行对不上），人得手工抄进后台；
  「纠正一次」变不成「全企业受益」。
- **改后**：候选自动落成 **`draft`** 口径卡（写面硬编码 draft，没有任何参数能直接落 active），
  带来源（会话 id + 轮次）进审核队列；审核通过后才出现在 B 端 system prompt 的【本企业口径】块里
  （每条规则带来源），退役立即消失。
- **冲突不覆盖**：同一条口径出现两种说法 ⇒ **两条并存**并在审核队列里标记冲突（`conflict_key`），
  等人裁定 —— 不再有「后跑一次蒸馏就把对的冲掉」。
- **边界加严**：含手机号 / 报价 / 中文 PII 词根的候选**整条不产卡**（不是打码后照发）。

### 建品页识别结果卡改横版整行：字段铺成 1→2→3 列、长颜色串全展开通栏（2026-11-06，issue #8808）

- **改前（用户反馈「竖版窄条，非常占版面」）**：卡片自带固定窄宽 `w-72`（288px），且落点在标题行的
  **右侧栏**（与「拍照 / 上传识别」按钮同一行）⇒ 字段只能一行一个，18 个颜色名拉成一米多高的面条。
- **改后**：卡片改 `w-full`，落点挪到标题卡下方的**专属整行**（`pf-interpret-slot`，portal 投递；
  没有落点的复用方回退内嵌）；字段按来源分段后铺成网格（窄屏 1 列 → 中屏 2 列 → 宽屏 3 列），
  **>40 字或含换行的长文本格独占一行**（用户明确要求「长颜色串保留全展开通栏」，不折叠）；
  「一键填入」上移到卡片头部右侧；缩略图 48 → 56px；段间加分隔线。
- **零行为改动**：识别内容、字段计划、来源分段、空值格、一键填入口径一字未动（后端契约零改动）。

### 观星台侧边栏按用户裁定重排：8 组 + 4 个一级项，菜单项一项不少不减（2026-11-06，issue #8802）

- **改后（用户给定顺序，逐字落地）**：经营概览 → 报表中心 → **客户服务**（在线接待 / 售后工单 / 知识库）
  → **订单/商品**（销售订单 / 商品管理 / 价格本 / 客户列表）→ **生产管理**（作业单 / 智能派单）
  → **质量管理**（质检记录 / 返工单）→ **仓储/物料**（入库单 / 盘点单 / 出库单 / 发货单 / 库存明细 /
  余料台账 / 省料分析）→ **财务**（财务对账 / 计件工资）→ **供应链**（采购单 / 供应商）
  → **企业基础设置**（一级项，插在供应链之后、组织管理之前）→ **组织管理**（员工管理 / 岗位权限）
  → 通知中心（尾部独立项）。共 **28 个节点 = 8 组 24 项 + 4 个一级独立项**，一项不少不减。
- **合并 / 改名**：旧「交易管理」+「基础资料」两组合并为「订单/商品」（内部 key `trade-center` +
  `basic-data` ⇒ `orders-products`）；新增「财务」（`finance-center`）；「质量」正名「质量管理」、
  「仓储与物料」正名「仓储/物料」。**权限码一个都没动**（纯信息架构调整，零授权 delta）。
- **搬动**：入库单由「供应链」移回「仓储/物料」并排第一（收货登记面属仓），供应商由「基础资料」
  移入「供应链」、计件工资由「生产管理」移入「财务」、财务对账由「交易管理」移入「财务」。
- **四源同构同批落地**：`config/menu.ts`、`MenuController.MENU_TREE`、
  `AuthService.buildMenusByPermissions`、`app/context/menu_navigator.py`；连带 Header 面包屑、
  ⌘K 索引、岗位权限树（尾席位改为插在两段分组之间）、官网能力地图（8 能力域 + 4 个独立入口）。
- 判据 = `tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`（组层 / 节点层 /
  顶层布局序列）+ `test_menu_navigator.py` + 前端 `menu-nav` / `Sidebar` / `SidebarRedesign` /
  `Header` / `CommandPalette` / `roles` / `processing-merged` / 四个 `*-menu-isomorphic` 用例
  + Java `MenuControllerTest`。
### 写商品 / 写 SKU 价格只按**唯一确定**的商品写：匹配到多个、序号、无法证明唯一的 id 前缀一律拒绝（2026-11-06，issue #8788）

- **改前**：`product_update` / `sku_update` 的 `product_id` 都写「支持名称/序号/UUID，服务端自动解析」，
  而工具把入参**原样拼进写 URL**（`PATCH /api/admin/agent/products/{raw}`）。服务端那层
  `backend/admin-api/src/main/java/com/migao/admin/service/ProductService.java` 的 `resolveProductId`
  确实会解析，但它的第 2/4/5 步分别是「UUID 前缀取第一条」「序号」「名称包含取第一条」
  ⇒ **改哪一件商品取决于「谁先被查到」**（改错价 / 改错名**不可逆**）。
- **改后**：写请求发出前先解析，且**只接受唯一确定的结果** ——
  唯一命中（名称 / 名称片段 / id 前缀）⇒ 按解析出的真实 id 写；
  **命中多条 ⇒ 拒绝写**并回「匹配到 N 个商品，请用 product_search 确认后指定 id」（附候选）；
  **序号一律拒绝**（序号按创建时间排序，增删商品后漂移，「第 3 个」不是可信目标）；
  **id 前缀无法证明唯一 ⇒ 拒绝**（目录超过扫描上限时宁可不写）；
  UUID 直传**零解析往返**；非 UUID 真实 id（`p-zg-001`）只做一次精确探测。
  所有拒绝路径都**零写请求**，话术明确「未执行修改」。
- **服务层同步**（只读面不动）：新增 `ProductWriteRefResolver.resolveUniqueProductId(...)`，`AgentProductController`
  的 4 个写端点全部改调它；共享的 `resolveProductId` **逐字不动**（只读面仍在用它的宽松语义）。
- 判据 = MC-252：`backend/ai-agent-service/tests/test_write_path_id_resolution.py`（三种形态 + 负例 + 服务层静态扫描）、
  `backend/ai-agent-service/tests/test_write_refusal.py`（四态话术）、
  `backend/admin-api/src/test/java/com/migao/admin/service/ProductWriteRefResolverTest.java`（Java 10 条）；
  类级元守卫 = `backend/ai-agent-service/tests/test_tool_id_shape_promises.py`（`EXEMPT_KNOWN_GAPS` 已**销账为空**）。
- **边界（照实登记）**：`admin-api` 没有 id 前缀查询面（`productId` 精确、`keyword` 只搜名称/货号）⇒ 前缀只能翻页扫目录
  （页大小 100 / 上限 5 页），扫不完即拒绝；共享解析器的宽松语义保留给只读面（另有重启条件见用例）。

### product_detail 真的认「名称/序号/UUID」：描述怎么写就怎么查，查不到也不会把名字当 ID 打服务端（2026-11-06，issue #8783）

- **改前**：`product_detail` 的描述承诺 `product_id` **支持名称/序号/UUID**，而实现把入参原样拼进
  `GET /api/admin/products/{product_id}` ⇒ 传商品名必 `NOT_FOUND`。评测里模型拿到的是**用户说的商品名**，
  它是照描述调的（`product_detail{product_id: "2699系列雪尼尔窗帘面料"} ⇒ 商品不存在`）。
  仓库里早有 `resolve_product_id()`（UUID → 前缀 → 名称 → 序号），但**生产代码零调用**。
- **改后**：先解析再查 —— 命中就按解析出的 id 查详情；**解析不到直接回「未找到该商品，请用 product_search 按名字搜」**，
  绝不再把原名当 id 发请求（那正是修前的 bug 形态）。同时兼容**非 UUID 的真实 id**（演示库 / 历史数据的
  `p-zg-001` 这类），否则这次接线会把「真实 id」误判成「未找到」。
- **边界（照实登记）**：`admin-api` 没有「按 id 前缀查询」的能力（`productId` 精确、`keyword` 只搜名称/货号），
  所以截断 UUID 前缀在线上仍查不到 —— 解析器的前缀分支只做了分支级覆盖，**不**宣称线上可用。
- 判据 = MC-251：`backend/ai-agent-service/tests/test_product_detail_id_resolution.py`
  （三条验收判据 + 解析器每条分支 + 非 UUID id 回归保护）；
  类级元守卫 = MC-250：`backend/ai-agent-service/tests/test_tool_id_shape_promises.py`
  （「描述承诺的入参形态 ⇒ 实现必须接线解析器」，删描述来消红会被扫描面自证当场抓住；
  同族剩余两条 `product_update` / `sku_update` 登记在只许缩短的豁免台账，另开 #8788）。

### 黄金策不再「认识了却调不动」：prompt 里点名的工具一律留在本轮可执行集内（2026-11-06，issue #8775）

- **改前**：10-31 起的读面裁剪（`TOOL_TRIM_ENABLED` / `TOOL_TRIM_MAX_READ`）按分数留 top-k，
  而商品域的**声明工具 20 把 + 家族只读 35+** 静态必然超上限 ⇒ prompt 明确要求「先 `product_search` 定位商品、
  再 `product_detail` 取改前价」的那两把工具，在**语义零分**的那一轮被挤出可执行集 ⇒
  模型照着 system prompt 调它，拿到的是 `tool_not_found`（商家问「2699 系列雪尼尔多少钱」却查不到商品，
  真回归 PR-130）。工具**在**全局注册表（日志 `not found in global registry` 计数 = 0），是**技能子集**把它剔了。
- **改后**：**prompt 里点名的工具纳入保底、永不被裁**（与兜底/交互类工具同级），并修掉「本 skill 自己声明的
  读工具不参与属主保底」这个洞 ⇒ 「prompt 说了要用」与「真能调到」不再脱节。裁剪本身保留
  （工具 schema 仍从 342,344 字符降到 190,493，-44%），**没有**调大上限掩盖问题。
- **防复发（本单的主要交付）**：新增 **L0 判据**「prompt 点名的工具 ⊆ 该 skill 裁剪后的可执行集」——
  全库 skill × 可达输入场景（含对抗场景：把没点名的工具名塞满消息，让它们吃光预算），
  不等就**具名**报出缺哪几把；零 LLM、零网络、本地可跑（改前在 `origin/main` 上跑同一判据 = 11 failed / 12 passed）。
- 边界（照实登记）：只判**静态绑定面**（prompt 承诺的能力是否可达），不判模型会不会选对工具；
  `product_detail` 的「支持名称」描述与实现不符属**另一条**缺陷，本单不修、已开单跟踪。
- 判据 = MC-248：`backend/ai-agent-service/tests/test_prompt_named_tools_l0.py`。

### 黄金策开始认「本企业口径」：人工审核过的口径会进它的回复规则，未经审核与已退役的一条都不进（2026-11-05，issue #8175）

- **改前**：商家在会话里纠正过一次口径（比如「报价按整卷走，除非客户要零裁」），只活在当次会话里 ——
  黄金策的会话不在蒸馏面内，个人记忆又是 C 端顾客画像。同一条口径，每个员工都得被纠正一次。
- **改后**：口径落成**带条件与反例的口径卡**（触发条件 + 正解 + 反例 + 来源会话），
  **只有人工审核通过的**会作为「本企业口径」拼进黄金策的 system prompt，并注明「与通用经验冲突时以本口径为准」；
  未经审核（草稿）与已退役的卡**一条都不出现**，退役**立即**生效（读面不缓存）。
- **条件不是散文**：触发条件与反例都是机器可判的结构化条件（不是一句自然语言），
  自由文本写不进库；因此同一张卡还能**自动生成一条会红的用例**（正向：条件命中必须生效；负向：反例命中必须不生效）。
- **本期未做**：口径卡进「知识库检索」与「工具默认参数」两个出口、B 端会话的自动落卡管道（本期为手工建卡）。
- 判据 = MC-230：`backend/ai-agent-service/tests/test_prompt.py`、
  `backend/ai-agent-service/tests/test_casegen.py`、
  `backend/ai-agent-service/tests/test_condition.py`、
  `backend/ai-agent-service/tests/test_store.py`、
  `tests/unit_ci_workflows/test_playbook_condition_contract.py`、
  `backend/admin-api/src/test/java/com/migao/admin/service/PlaybookServiceTest.java`。

### 工人的小程序菜单多了「裁高计算 / 精裁清单 / 质检记录」：都只看不记，报工仍在报工页（2026-11-05，issue #7813）

- **改前**：这三块只在车间终端 `/w/` 上（裁高计算是独立一屏，精裁清单与质检记录是报工页里的两个区块），
  工人用手机小程序时看不到 —— 裁床要「这一樘该输多少米」「这一套每樘裁多长 × 几片」、质检员要「这一件待不待复检」，
  都得回终端那台设备。
- **改后**：小程序工人工作台多了**三条入口**（各按「工人端菜单」里的开关显隐）：**裁高计算**、
  **精裁清单**、**质检记录**。三页都是**只读**：不报工、不写机器、不录质检判定（写面仍在原处），
  屏上常驻一句「本页只看不记：报工请在报工页提交」，需要报工时点「去报工」回报工页（码自动带过去）。
- **老码（多套单）必须先选套号与部位**：没选之前一个裁片 / 一条质检记录都不显示 —— 猜错套等于把别的套的
  裁多长、别的件的质检结论给工人照做。顺带修好一处线上问题：**改前小程序报工页在真实的老码响应下，
  套号按钮一个都渲染不出来**（它读的是标记位而不是候选清单），老码工人会卡在空白页。
- **读不到就说读不到**：质检读失败时屏上显示「未读到」，**不会**显示成「正常」；这台设备没开通「质检」时
  给的是「请让管理员在工人档案里勾上「质检」」，而不是当作「这一件没有记录」。
- 判据 = MC-222：`frontend/bmini-app/tests/worker-read-faces.test.ts`、
  `frontend/bmini-app/tests/worker-cut-calc-page.test.tsx`、`frontend/bmini-app/tests/worker-cut-plan-page.test.tsx`、
  `frontend/bmini-app/tests/worker-quality-page.test.tsx`、`frontend/bmini-app/tests/report-state.test.ts`。
### 黄金策的「选工具」口径改由工具注册表 + 本体现算：10 处手写速查表退场，选错工具不再靠记性（2026-11-05，issue #8176）

- **改前**：「商家这么说 → 用哪把工具 / 别拿它做什么」手抄在 10 处（6 个领域 prompt 的「场景 / 工具」表 + 财务规则表 + 兜底列表 + 两处内联 prompt），
  与工具真值必然漂移（同族实证 #7291：10 处手写边界声明里 9 处与真值相反）。
- **改后**：新增 `app/graph/skills/cheatsheet.py`，按**本轮 skill 的声明面**从**工具注册表**（工具名 / 入参 / 只读性）+ **工具元数据的「不要用于」** + **本体**（商家叫法 / 对象关系）现算，
  作为 system prompt 的一段（「商家这么说→用哪把（✗ = 别拿它做这些）」）；工具一变文案自动跟随，手写表全部删除。
- **口径分工**（不许改）：能做什么只认工具注册表；商家怎么叫它只认本体 objects；不该用 A 做 B 只认工具元数据。**不从本体推能力**（schema 的动作段已于 #8172 出库）。
- **覆盖面**：30 把工具补齐「不要用于」元数据（订单 / 加工单 / 加工项 / 财务 / 商品五族 + 员工 / 设置 / 会话 / 售后）。
- 判据 = MC-221：`backend/ai-agent-service/tests/test_tool_cheatsheet.py`（双向一致 / 删手写规则后负例仍绿 / 字符数 / 渲染静默跳过的红证 / 渲染确定性 / 扫描面非空）。


### 发货页多了「取号」入口、设置里多了「物流取号」域：今天一律手填，且取号不等于发货（2026-11-05，issue #8698）

- **改前**：发货页只有手填单号；「这家承运商能不能自动取号」在系统里没有任何落点，加一家承运商也无处配置。
- **改后**：企业基础设置新增「**物流取号**」域（`/settings?domain=logistics`）—— 选发货默认承运商，并列出每家承运商的
  取号能力；发货页多一个「**取号**」按钮，**按承运商能力位决定可用 / 禁用**，禁用时说清下一步（未接入 ⇒ 请手填单号）。
- **P0 一家承运商都没接**（真实第三方是 P1/P1′，依赖账号与沙箱）：今天所有承运商都走手填，取号按钮一律禁用。
  「支持多家」= 加一行配置而不是加一段流程；未接入的承运商自动退回手填，且**不产生任何外呼**。
- **取号 ≠ 发货**：即便将来接入，取号成功也只回填运单号，订单**仍「待发货」**，必须人点「确认发货」；
  现有发货端点一行未改（避免「未交件却已发货」）。
- **前端不直连承运商**：前端只调本系统 `/api/admin/logistics/*`，产物里零承运商密钥与域名（grep 判据）。
- 判据 = MC-211 ~ MC-215：`tests/unit_ci_workflows/test_waybill_p0_guards.py`、
  `backend/admin-api/src/test/java/com/migao/admin/waybill/`（注册表 / 取号编排）、
  `frontend/admin-web/tests/unit/lib/waybill.test.ts`、`frontend/admin-web/tests/unit/pages/ship-waybill-capability.test.tsx`、
  `frontend/admin-web/tests/unit/pages/settings-logistics-domain.test.tsx`。

### 商家在 PC 上能看到「已打包」了：订单列表徽标与详情状态不再空白 /「暂无数据」（2026-11-05，issue #8686）

- **改前**：工人在 H5 把订单推进到「已打包」（`packed`）后，商家在 PC 上看到的是一段**空白**状态（详情显示为空），
  订单列表徽标则是「**暂无数据**」—— DB 有第 7 个状态，展示层只准备了 6 个中文标签。
- **改后**：详情 / 状态展示显示「**已打包**」，订单列表与看板的徽标同样显示「已打包」（语义色 info）；
  **任何未知状态都不再渲染成空白**：一律兜底「未知状态」（标签）与 `default`（颜色）。
- **动作面零放开**：Agent 四个工具 schema 的订单状态枚举仍是 **6 个**（不含 `packed`）—— 打包是**工人**动作
  （用户 2026-09-26 裁定「打包与发货都是工人的动作」），**显示放开 ≠ 动作放开**。
- **本体侧**：`app/ontology` 的 `order.status` 仍是 **6 个、无 `packed`**（独立真值源 / 交叉校验的另一侧），
  已显式登记「Agent 动作面 6 / DB 全集 7 / ontology 6 暂不同源」+ 收敛条件。
- 判据 = `backend/ai-agent-service/tests/test_order_status_axis_separation.py`（MC-207，5 条含 AST 构造式与裁定出处）、
  `frontend/admin-web/tests/unit/components/order-status-display.test.ts`、`frontend/admin-web/tests/unit/lib/status-chip.test.ts`。

### 成品入库标签补印加工组合 / 特殊选项，开数改印「双开」，卡片与标签纸面不再显示短码（2026-11-04，issue #8673）

- **改前**：打包扫码后的成品入库标签（50×70）只印订单 / 客户 / 套数 / 尺寸 / 开数 / 帘种 / 货号 / 仓位等；开数印数字（如 `2`）；报工页的成品入库卡还单独显示一行短码。
- **改后**：标签补两行 —— **加工组合**（加工单快照 `processingItems[].name`，与水洗唛同源）与 **特殊选项**（同快照 `specialOptions[]`，按 `余料带回-布` → `余料带回` 的展示名归一）；开数改印行业词（1 单开 / 2 双开 / 3 三开 / 4 四开 / 表外 `N 开`）；**报工页卡片与成品入库标签纸面都不再显示短码**（水洗唛的短码/二维码不受影响，服务端 `washLabelView` 仍下发）。
- **边界**：其他行、行序与 50×70 纸型不动；快照缺失或两项为空 ⇒ 整行不出现（不印空壳）。
- 判据 = `FinishedGoodsServiceTest#finishedLabelCarriesCraftComboAndSpecialOptions` / `OptionFamilyNamesTest#displayNameCollapsesFamilyMembers` / `frontend/worker-h5/tests/worker-h5-finished-label.test.mjs` / `frontend/bmini-app/tests/worker-report-page.test.tsx`。
### 待出库单详情能看到「这一套在哪个仓位」了（2026-11-04，issue #8678）

- **改前**：工人打开「待出库单 → 出库单」只看到行清单（收货人 / 电话 / 地址 / 物流 / 日期 / 套数），
  **看不到成品放在哪几个仓位** —— 拣货的人知道发什么，不知道去哪儿拿。
- **改后**：详情块下面多一段「仓位（只在屏幕上，不进纸）」：每个仓位一行，写清这个仓位里有哪几套
  （`A-01-03 第 1、2 套`）。服务端在待出库列表行里一次批量下发（`stock_bins`），不逐单查。
- **不入纸**：50×70 成品出库单的行清单**一格都没变** —— 纸是给收货人看的，仓位是给拣货的人看的。
  判据 = 用例 `BM-066`（含「纸面出现仓位号 ⇒ 红」的反向判据）。
- **缺值不编**：还没入库 / 仓位已释放 ⇒ 这一段不显示（不编一个空仓位）。

### 工人端「裁高计算（一体机）」更名「裁高计算」：手持标签机也能进这页，文案不再按端分叉（2026-11-05，issue #8683）

- **改前**：工人页头入口、机台屏标题、`machine.html` 的页面标题都写「**裁高计算（一体机）**」—— 那是这页**只有一体机能进**时的叫法。
- **改后**：三处一律「**裁高计算**」（入口文案 / 屏上 `<h1>` / 静态页 `<title>`）。2026-11-04 终端仓把同一个入口开到
  手持标签机（`⋮ → 裁高计算`）之后，写死「（一体机）」就是在告诉手持机的工人「这不是给你的」—— 而点进去确实能用。
  **不按端分叉**（不引入第二套 UI 分支）：两端同一个入口语义、同一句话。
- **边界**：只改文案 —— 入口行为、权限、页面布局与数据口径一字未动；终端仓（`migao-terminal`）零改动；
  机台屏里的「裁高计算器」（明细 / 手改那一屏）保持原叫法。
- 判据 = `frontend/worker-h5/tests/worker-h5-no-device-name-copy.test.mjs`（用例 `MC-206`：入口 / 屏头 / `<title>` 逐字钉住
  + **类级**守卫「用户可见面出现端名（一体机 / 手持机）⇒ 红」）。

### 工人端每个子页都有「‹ 返回」了（2026-11-04，issue #8657）

- **改前**：工人在**手机浏览器 / 微信 / 手持标签机**上用工人端，点进「待出库单」「拍照入库」「我的计件」这些子页后
  **没有回工作台的按钮** —— 手机浏览器还能靠系统工具栏，手持标签机是全屏 kiosk，只能靠手势或杀掉重进。
- **改后**：8 个工人子页的页头左上角统一加了「‹ 返回」：有上一页就回那屏（扫码上下文还在）；
  没有历史（扫码短链 / 直接打开子页 / 终端冷启动落到子页）就回工人工作台 —— **不静默失败**。
  工人工作台与登录页不加（它们是根）。
- **边界**：只加导航入口，不改任何页面的数据口径与登录态逻辑；`/w/` 报工页（一体机面）不在本次范围。

### 批次后台执行的批次不再「卡在执行中」：崩溃 / 强杀 / 多实例下都会自动收回成可撤销的「部分失败」（2026-11-04，issue #8285）

- **改前**：批量改价 / 上下架 / 库存调整的后台 job 跑在进程内线程池里，只有优雅停机（60s）罩着。
  JVM 崩溃、被强杀、容器被摘 ⇒ 批次**永远**停在「执行中」：既不能再执行，也不能撤销，页面上是个死状态；
  多实例时更不敢做回收 —— 任一实例一动手就会把**另一实例正在跑的批次**标成部分失败。
- **改后**：批次带**执行租约**（谁在跑 + 上次心跳）。执行中每条明细前续一次心跳；任一实例的回收只认一条客观事实 ——
  「仍在执行 **且**（心跳超过 3 分钟 **或** 从未心跳）」，把它收回成**可撤销的「部分失败」**；
  心跳新鲜则一行都不动，重复回收 0 行（幂等），终态（已完成 / 部分失败 / 已撤销）一概不碰。
  被收回来的批次走**既有撤销**逐条还原（执行成功的还原、没生效的跳过）。
- **为什么不会出现「被收回后又被旧 job 改写」**：终态写入带执行者谓词（fencing）—— 被回收后旧 job 的心跳与终态写
  一律 0 行、当场停手，不会把用户正在进行的撤销覆盖掉。
- **不改**：单批仍 ≤50、两段确认、逐条失败不回滚。
- **边界（照实登记）**：回收只改批次状态、**不碰明细** ⇒ 「已生效但条目状态尚未落库」的窗口仍然存在；
  本单只保证**状态可回收 + 可撤销**，不承诺精确到条目的自动复原（需要时另开对账单）。
- 判据 = `backend/admin-api/src/test/java/com/migao/admin/service/AgentBatchLeaseRecoveryRealDbTest.java`（真 PG：心跳新鲜不误杀 /
  超时或为空回收成 partial 且幂等 / 两个执行者互不误伤 / 终态不被覆盖 + fencing）+ 迁移三源契约与类级写面元守卫同批更新；用例 `MC-197`。
### 手持标签机上的「打印成品出库单」不再被能力闸误关（2026-11-04，issue #8661）

- **改前**：工人端打印能力判定把商米**机身内置打印机**上报的 `printerMode = 0` 当成「判不了」⇒
  待出库单里点「打印成品出库单（50×70）」**没有任何反应**，页面还写着「还没确认这台手持机能不能打标签」。
- **改后**：`0` 判定为**能打**（与端子自身的能力契约 `print.label = isReady() || mode() >= 0` 同口径）；
  负向仍是「本机没有检测到标签打印机」，读数缺失仍是「判不了」——三态各自一句可行动文案不变。
- **为什么改判**：2026-11-04 真机（SUNMI V2s / `Qbao_h2`）实测服务已绑定、顶栏「打印 就绪」、上报值 0；
  页面口径此前比原生更严，不是更保守，而是**说错了**。

### 黄金策能直接办「改客户资料 / 新增加工项·改加工项·停用 / 建商品分类」了（2026-11-04，issue #8618）

- **改前**：这三类操作在 B 端**物理不可达** —— `customer_manage` 只有 5 个只读 action（改资料得让商家自己去后台点）、
  `processing_item_manage` 虽在注册表里却**不绑任何 skill**（`PP-006~008` 构造上不可能过）、
  `category_manage` 只有 `tree`（建分类也只能引导后台）。
- **改后**：三条**写**能力接回黄金策，形态与员工账号（#7050）同一套：
  ① 先查真实 ID → ② 发确认卡（逐字带出「改前 → 改后」/ 对象名）→ ③ **点卡后立即执行**，
  未确认的调用被既有确认门禁拦下；权限按 admin-api 控制器的注解逐端点复检（只持读码改不了数据）。
  能办 = 改客户资料（电话 / 姓名 / 备注 / VIP / 收货信息等）、新增加工项、改加工项（含**停用 / 启用**）、
  新建加工分类、新建商品分类。**仍不能办**：创建商品 / 订单 / 任何单据、删除任何对象、客户建档与打标签、
  分类与加工项的**删除**（用户 2026-10-16 终版裁定：只能改，不能删）。
- 「停用」不是删除：它就是一次 `status` 变更（可再改回启用），删除类 action 已从工具枚举退场。
- 判据 = `backend/ai-agent-service/tests/test_bend_write_tools_8618.py`（MC-194：action 面 / 权限复检 / 确认门禁 /
  未确认不执行 / 端点落地 / 零不可逆动作，含注入式红证）+ 用例 `CU-004` / `PP-006` / `PP-007` / `PP-008` / `CT-002` 撤销 skip。


### 工人端把「发货标签」并入「待出库单」，纸面按出库口径改名「成品出库单」（2026-11-04，issue #8632）

- **改前**：工人工作台有两条**同义**入口 —— 「发货标签」（打开 `/w/shipment.html`：全完工名单 → 点一单 → `window.print()`）与「待发货单」（端内同一份名单，行内已能打同一张 50×70 纸，issue #8287）。两处读同一个端点、同一份 12 行纸面，只差打印通道；而「发货」一词同时指着**出库**（贴标、装车）与**交运**（交给物流、记运单）两件事。
- **改后**：① 「发货标签」那张卡**删除**（合并 = 删卡，不新建页面）：打这张纸的动作就在「待出库单」每一行里；② 工人面按**出库**口径改名：菜单 / 页标题 `待发货单 → 待出库单`、行内动作 `发货联 → 出库单`、预览与纸面抬头 `发货联 → 成品出库单`、按钮 `打印发货联（50×70）→ 打印成品出库单（50×70）`；`/w/shipment.html` 保留直达并同步改名；③ 后台「设置工人端菜单」两处标签跟随（`to_ship → 待出库单`、`shipment → 拍照发货`）。
- 口径：**出库** = 成品离厂（贴标、装车）；**发货 / 拍照发货** = 交给承运方、记运单号 ⇒ 订单转「已发货」。
- 边界（照实登记）：**不动**订单状态「待发货」、后台待办、日报与 AI 工具 / 提示词 / 关键词路由（那层改名会牵动 `?status=待发货` 中文查询值与 `rule_matcher` 关键词，另单评估）；页面键 `to_ship` / `shipment`、`users.worker_pages`、后端端点与打印链路一字未动。


### 小程序 AI 回复带「AI生成」标注 + 对话页常驻说明（2026-11-04，issue #8624）

- **改前**：AI 气泡只有「🤖 AI 助手」，不含微信「深度合成-AI问答」类目要求的「AI生成 / 人工智能生成」字样；对话页也没有常驻说明。
- **改后**：每条 AI 气泡标「🤖 AI 助手 · AI生成」；对话页顶部常驻「内容由人工智能生成，仅供参考」；人工客服消息仍只标「人工客服」，不冒充 AI 生成。
- 边界（照实登记）：小程序当前无复制 / 导出入口（chat 面无剪贴板调用），隐式标识（元数据）对纯文本对话无载体，本次不做。

### 工人端菜单按「本机能力」收敛：一个 apk 装在一体机与手持标签机上菜单不同（2026-11-04，issue #8609）

- **改前**：工人端页面显隐只看 `users.worker_pages`（第一轴，逐人开）—— 同一份开关下，手持标签机也会
  出现「裁高计算（一体机）」入口、安卓一体机也会出现「打印入库标签」；点了才发现这台机器没有那台设备。
- **改后**：显隐 = 工人页面集 ∩ 租户页面开关 ∩ **本机能力**（壳注入的 `window.migaoTerminal.capabilities`）：
  没有裁高机链路（`cut.link`）⇒ **不渲染**裁高计算入口；没有标签机（`print.label`）⇒ **不渲染**打印入库标签。
  无硬件**不阻断**其它功能（报工、返工、成品入库信息照旧，按钮不禁用）。
- **桥按三态处理**（少一态就会出两个方向的事故）：① **没有桥**（普通浏览器 / 无壳）⇒ 两条都隐藏（真没有那些硬件）；
  ② **桥在场但没有能力表**（线上 1.0.2 旧壳，桥只有 `post`）⇒ **两条都不隐藏**（迁移期「未知 ≠ 没有」，
  否则会把线上真实工人的入口弄没；移除条件 = 终端能力桥全量到达设备后并入 ①）；
  ③ **有能力表** ⇒ 逐键判定（缺键 / 空串 / 非字符串 = 没有该能力）。
- 判据 = `frontend/worker-h5/tests/worker-h5-8609-capabilities.test.mjs`（7 条判据 + 3 条类级元守卫，五次单变量注入实跑红证）。

### 小程序登录页换成观星台品牌标，头衔改为「词元观星台」（2026-11-04，issue #8614）

登录页顶部原来的文字占位「米」换成正式品牌标（深靛圆角底 + 四角取景框 + 金色星芒 = 扫码入口 + AI 中枢），
头衔由「黄金策 · 企业智能生产管家」改为小程序实名「词元观星台」。
配色沿用 PC 织物暖色令牌（#2e3d5c → #48618f / #faf7f2 / #c06a3e）。

### 配置主线一次读齐：服务端聚合就绪度端点 + 主线接上「加工项 / 余料尺寸」（2026-11-04，issue #6579）

- **改前**：`/settings`（企业基础设置）画「配置主线」要发 **5 个**读请求（工序价目 / 工艺路线 / 加工费组合 /
  加工费缺口 / 算料配置）—— 任一失败只能落「读不到」，而**「没权限」与「网络失败」在界面上长得一样**，话术给不出
  可行动出口；主线第 ① 步（工序与单价）**看不到孤儿工序**（要复刻工艺配置页的逻辑名去重口径 ⇒ 第二份会漂的实现，
  故一直不参与判定）；「加工项」「余料尺寸」两步根本不在主线上。
- **改后**：新增 `GET /api/admin/config-readiness`（方法级 `production:view`，与该页第一屏码 / 菜单节点码 / 路由守卫码
  **同一个码**）—— **一个请求**给出七步的**事实**（工序与单价 `total`/`unpriced`/`orphans`、工艺路线
  `missing_base_routes`、默认路线 `count`、加工项 `total`/`active`、加工费组合 `combinations`/`gaps`、
  余料尺寸 `configured`/`items`、算料 `source`）+ 每步 `href`；前端只做「事实 → 三态」的翻译，**一个请求**画出七步主线。
  孤儿工序按**工艺配置页同一口径**在服务端算（价目行引用 / 逻辑名去重 / 已定价的名字不算 / 空名不计）。
- **口径（三条都是硬约束）**：① 端点**只给事实、不给三态**（`done` / `todo` / `unknown` 的唯一真值源仍是
  `frontend/admin-web/src/lib/config-readiness.ts`）；② **跨码步骤按调用方权限整个省略** —— 余料尺寸的读面码是
  `processing:manage`，不持该码时那一步**整个不在 `steps` 里**（不返回 0、不返回 forbidden 占位），主线只画六步；
  ③ 聚合**复用既有 service**（零持久层直连、零手写查询、零新口径）。
- 判据 = `tests/unit_ci_workflows/test_config_readiness_endpoint.py`（六条同值/接线判据，每条带注入式红证）+
  `backend/admin-api/.../service/ConfigReadinessServiceTest.java`（事实逐值 + 跨码省略 + 取不到≠0）+
  `.../controller/ConfigReadinessControllerTest.java`（方法级码 + 负控）+ `frontend/admin-web/tests/unit/pages/settings.test.tsx`
  （只发一个请求 / 七步摘要 / 跨码步骤整行不画）+ `frontend/admin-web/tests/unit/lib/config-readiness.test.ts`（事实→三态）。

### 手机端（bmini 小程序）整体视觉统一到 PC 端「织物质感」：深蓝金 → 织物暖色（2026-11-04，issue #8600）

- **改前**：PC 后台是织物暖色（primary 靛蓝 `#48618f` / neutral 米白 `#faf7f2` / accent 陶土 `#c06a3e` + 暖阴影），
  而 bmini 小程序自持一套「深蓝金」（`#0a2540` / `#1a73e8` / `#c8a24b` + 冷灰 `#f5f7fa` / `#eaeef3`）⇒ 同一个产品在电脑和手机上是两张脸。
- **改后**：`frontend/bmini-app/src/styles/variables.scss` 全部语义色逐值对齐 PC 色阶（页头渐变 `primary-700 → primary-500`、
  暖中性阴影、陶土点缀替代金铜）；34 个 SCSS + 3 个 TS/TSX 文件的深蓝金/冷灰字面量清零；
  小程序原生导航/ tabBar 同步（`#2e3d5c` / `#faf7f2` / `#7e6f57` / `#3a4e75`）；worker-h5 的返工状态色收口到 accent 阶。
- **不动**：页面结构、字号下限、接口、文案语义（只换视觉）。
- 判据 = `frontend/bmini-app/tests/bmini-pc-palette-parity.test.ts`（4 条：token 逐值对账 / 全部 SCSS+TS/TSX 白名单 /
  冷色阴影清零 / 判别力自证；改一阶或塞回旧 hex 即红）。

### 缺料风险页：哪些成品会因用料不够交不了货，逐行给需求 / 库存 / 缺口与处置入口（2026-11-03，issue #6282）

- **改前**：`material_shortage`（商品级用料缺口与耗尽风险）只有 agent 对话结论与一个只读端点，
  **商家端没有任何页面可看** —— 用户看完对话不知道接下来该干嘛（这是 #6280 的显式延后项）。
- **改后**：新增页面 `/production/material-shortage`（读 `GET /api/admin/materials/shortage`，权限码 `product:list`）：
  默认**只列真正缺料的成品**（缺口 > 0），行序 = 服务端分层降序 → 缺口降序（前端不重排），
  需求 / 现有库存 / 缺口三数并列 + 影响订单 + 紧迫度，每行三个处置入口（商品详情 / 库存台账 / 去入库）；
  勾选「显示全部」可连同有余量、单位不可比的成品一起看。
- **口径不放宽**：读不出的字段一律显示「未知」、**不回落成 0**（单位不可比 ⇒ 需求 / 缺口 / 影响订单未知；
  交期没填 ⇒ 交期列「紧迫性未知」，不显示「0 天」；历史台账深度不足 ⇒ 明说「预测层未启用」并给出真实深度 vs 要求深度）；
  单位不可比的行数与商品数**看得见**；空态是事实陈述「当前没有缺料」（不是「暂无数据」）；
  商品主键不上屏（只进链接地址）。
- 判据 = `frontend/admin-web/tests/unit/pages/material-shortage.test.tsx`（MC-182：真调后端 / 默认只列缺口 > 0 且带负控 /
  行序 / 空态文案 / 未知 ≠ 0 / 两段披露与内部标识 / 读失败不印空态；**注入式红证**：摘掉「缺口 > 0」筛选 ⇒ 4 条红，还原后 7 条绿）。
- 有意不做（如实登记）：**侧边栏菜单入口未在本包落地** —— 菜单节点会牵动前端 C1/C3/C4 三列清单、服务端两处菜单源
  （`MenuController` / `AuthService`）与 RBAC 派生页 manifest，属独立变更面；本包的路由守卫（`product:list`，
  与端点方法级码逐字同码）已就位，并在 `ROUTE_WITHOUT_MENU_NODE` 与 `ROUTE_PREFIX_EXCEPTIONS` 两处具名登记。

### 黄金策能办员工账号的创建与变更了（删除 / 停用 / 重置密码仍不办）（2026-11-03，issue #7050）

- **改前**：`employee_manage` 只剩 `list` / `detail`（#5247 的 B 端只读化把写 action 全删）⇒
  用户 2026-10-16「能力边界 终版」要求的「创建非单据对象 ✅」在员工域**物理做不到**：
  「新来一个客服，帮他开个账号」只能被推回后台。
- **改后**：`create`（姓名 + 手机号 + 初始密码 + 岗位）与 `update`（姓名 / 手机号 / 头像 / 岗位）接回，
  走**既有**确认门禁（先发确认卡，用户点卡后才执行；未确认的调用被 `base_skill._requires_confirmation` 拦下）；
  权限沿用 admin-api `AdminUserController` 的注解（读 `employee:list`、写 `employee:create`，工具内按 action 复检）。
  **删除 / 停用（离职）/ 重置密码仍不在能力内**（不可逆 / 登录凭据面）⇒ 如实说明并引导到后台
  「组织管理 → 员工管理」。其余域（岗位 / 客户 / 标签 / 分类 / 加工项 / 供应商）**本单未做**，缺口留在 issue #7050。
- 判据：`backend/ai-agent-service/tests/test_employee_manage_write_actions.py`（MC-154：action 面可见 + 参数完整 /
  权限按 action 复检 / 与 `react_turn` 同一确认门禁函数对象 / **未确认不执行**（负控）/ 端点与 payload 逐字对齐 /
  校验失败具名 / 判别力自证）+ `tests/unit_ci_workflows/test_mibao_b_end_readonly.py`（写能力登记 + prompt 口径）。

### 质检的不合格原因改成「先点一项、再补充」：同一种问题不再被写成三种（2026-11-03，issue #7197）

- **改前**：不合格原因是**随手打的自由文本**（「布面污渍」/「脏」/「污渍」会被算成三个不同原因）⇒
  缺陷 Top 分布 / 帕累托在结构上算不了，商家也看不出到底是哪类问题在拖后腿。
- **改后**：判定为**返工 / 报废**时必须先点一项**原因**（布面污渍 / 布料破洞 / 色差 / 尺寸不符 /
  走线不良 / 其它 —— 服务端下发，界面按同一顺序摆短语按钮，车间戴手套点一下就好）；
  想补充细节写在旁边的**补充说明**里（可不填）。判定为合格时不需要选原因。
- **老记录一个字都没动**：存量自由文本（`reason_code` 为 NULL）原样显示，**不猜**它属于哪个字典项
  （把「脏」归成「布面污渍」会让统计静默失真）；新老记录在同一条流水里可区分。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/QualityReasonDictionaryTest.java`（MC-181：
  必选 / 字典外拒 / 六项全可用 / 存量不清洗负控）；前端 `QualityCheckForm.test.tsx`、
  `worker-h5-quality.test.mjs`、`worker-h5-api.test.mjs`（短语按钮 + 写面带 `reason_code`）。

### 涉钱数字输入不再吞精度：金额 / 单价 / 退款额统一走共享原语，敲错当场说清楚且不许带着错误提交（2026-11-03，issue #8004）

- **改前**：`<input type="number">` 在涉钱面会吞精度 —— 浏览器对 `12.` / `0.` 这类中间态按「非法浮点数」处理
  （`el.value` 对 `12.` 返回 `12`），千分位 `1,234.56` 直接不认，受控回写即吞掉小数点或整段值
  ⇒ **商家按错的价下单**。
- **改后**：11 个涉钱格（退款金额 / 明细单价 / 优惠金额 / 实收款 / 财务登记金额 / 采购单价 / 入库单价 /
  授信额度 / SKU 行内改价 / 审批金额 / SKU 批量单价）统一改 `type="text"` + `inputMode="decimal"` + 共享原语
  `DecimalInput`：只回调合法值（`12.345` 被**拒绝**且不替你四舍五入；`1,234.56` ⇒ `1234.56`；`12.` 失焦收成 `12`），
  非法时**框下当场出具名话术**并**禁用提交按钮**（不再出现「敲错了也照旧把上一个有效值提交上去」）。
- **涉数量面**：9 个数量格（卷数 / 卷长 / 数量（米）/ 采购数量 / 明细数量 / 出库数量 / 实盘米数 / 每仓容量）
  只去掉 `type="number"` 并补 `inputMode`，口径与话术仍由各页既有校验承担（不产生第二套说法）。
- **没改的（如实登记）**：4 处非金额非数量的整数格（客户 / 供应商账期天数、批量新建仓位编号）仍是
  `type="number"`，已逐条登记在台账里（理由 = 值域是整数、无小数位可丢、状态是字符串原文）。
- 判据：`frontend/admin-web/tests/unit/money-input-guard.test.ts`（MC-157：涉钱面零 `type="number"` +
  台账双向对账 + 4 条注入式红证）、`frontend/admin-web/tests/unit/lib/decimal-input.test.ts`（精度逐值钉死）、
  `frontend/admin-web/tests/unit/components/DecimalInput.test.tsx`（出声 / 禁用提交 / 失焦只收尾）。
### 商家端 H5 的输入框字体跟随页面正文：不再落回浏览器默认字体（2026-11-03，issue #6480）

- **改前**：Taro H5 把样式挂在**外层**包裹元素上，真正绘字的是**内层**原生控件
  （`input.weui-input` / `textarea.taro-textarea`），而浏览器给这两个控件自己的默认样式且**不继承**父级
  ⇒ 登录 / 表单 / 报工 / 入库 / 售后 / 坐席等输入面里，**输入的字与页面其它文字不是同一套字体**
  （实测 `input` 落 `Arial`、`textarea` 落 `monospace` 且只有 13.33px）；
  H5 的占位符只能逐页各写一份（`placeholderClass` 只在微信小程序生效），常常停在浏览器默认灰。
- **改后**：这一族规则收口到共享样式层 `frontend/bmini-app/src/styles/input-center.scss`
  —— 两个内层原生控件 `font-family: inherit`（跟随各页正文）、textarea 另加 `font-size: inherit`、
  `::placeholder` 色值取 `$text-secondary`（与问米宝输入条同 token）。**全站观感逐字不变**：
  共享层只写 `inherit`、不指定任何具体字体族（全局字体族的位置仍是 `src/app.scss` 的 `page, body`，本单有意不动），
  textarea 的字号 = 外层包裹元素原本就该作用到它的字号。
- 为什么一处收口：逐页各写一份 = 下一个人漏一处，而**没有任何东西会红**；现在共享层是唯一落点，
  例外（登录页「登录诊断」面板的等宽 token 行）登记在台账，只许缩短。
- 判据：`frontend/bmini-app/tests/input-typography-guard.test.ts`（MC-160：内层继承 / 裸
  `font-family` 只许在字体定义处 / 占位符唯一来源 / 不许裸写原生 `<input>` 标签，含注入式红证）。

### 工人端菜单改为「以岗位为源」：建号选岗位即带出默认菜单（裁剪/车位 2 项、仓管 3 项、发货 2 项），工人首屏最多 3 项（2026-11-03，issue #8337）

- **改前**：工人端菜单是**逐人自由勾选**的 `workerPages`，与企业里的岗位无关 —— 新招一个人要手工勾一遍，
  勾错就多给权限；默认还是全开（8 项）。「拍照入库」「补打入库标签」两张已有页面**根本没有页面键**、
  在工人工作台上**恒显示** ⇒ 哪怕车位工也看得见，用户口中的「每岗位 1~3 个菜单」直接破功。
- **改后**：① 两张物料页有了页面键（`inbound` / `reprint`），参与逐人显隐；
  ② 工人档案新增**岗位**（裁剪 / 车位 / 仓管 / 发货）—— 建号选岗位即按岗位带出默认菜单，
  管理员仍可逐人微调，**改岗位会按新岗位重新带出**（清岗位 ⇒ 回到全部页面）；
  ③ 工人端菜单**最多 3 项**（车间手机屏一屏读完）：超过就在保存时**具名拒错**
  （说清上限 3、你填了几项、这四项是哪几项），不再静默放行。
- 边界：菜单只决定**显不显示**，不是授权（工人可达面仍恒为 `/api/worker/**`）；
  存量工人的 `workerPages` **不重置、不迁移**（没有岗位的档案行为与改前一致）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/worker/WorkerPagesTest.java`、
  `.../service/WorkerAdminServiceTest.java`、`.../controller/AdminWorkerControllerTest.java`、
  `frontend/bmini-app/tests/worker-home-page.test.tsx`（车位工看不见两个入库入口）、
  `frontend/admin-web/tests/unit/components/WorkerProfilesPanel.test.tsx`（岗位下拉 / 按岗位带出 / 改岗位）。

### 机台页详情屏补「报返工」入口：扫完唛就地报返工，不必退出机台页重扫（2026-11-03，issue #7992）

- **改前**：一体机机台页扫完水洗唛，详情屏**只有【完成】一个动作** —— 裁床发现这道活做坏了，
  想报返工得退出机台页、回工人工作台、再找返工页，**扫过的这张唛还要重扫一遍**
  （返工流程其实一直在：报工页的「报返工」+ `POST /api/worker/production/rework`）。
- **改后**：【完成】旁边多一个**次要**档的「报返工」（浅底描边那档，主按钮仍然是【完成】）：
  点一下展开原因条 —— 一行写明「返工对象：<加工单号> · <部位>」，下面三个原因短语
  （布面污渍 / 布料破洞 / 色差，与报工页表单的 placeholder 同源），**点一个即提交**；
  成功后摆**服务端给的**返工单号、入口变「返工已登记」。上下文就是刚扫到的那张码
  ⇒ **不再让工人选一次机器 / 工单**。
- 为什么原因走短语而不是文本框：机台页刻意**零文本输入元素**（IME 兜底那道保险，扫码枪是唯一输入面）。
- 判据：`frontend/worker-h5/tests/worker-h5-machine-rework.test.mjs`（10 条：入口不抢主位 / 收起态零 DOM /
  走既有返工端点 / 请求体白名单 / 返工对象上屏 / 失败大字显式 / 成功后防重复开单 /
  负控【完成】仍走 `scan/complete`）。

### 单据列表的行内文字动作收口到一处定义：售后 / 员工 / 工人档案 / 加工项四处不再各抄一份样式（2026-11-03，issue #7082）

- **改前**：同一件事（跳到该行详情 / 编辑）在不同列表里各抄了一份链接样式
  （`text-primary-600 hover:text-primary-700 hover:underline`），字号 / 字重 / 禁用态 / 红字各带一个变体
  ⇒ 样式改一次要改四处，而两轮之后没人说得清哪个才算「对的」（用户 2026-10-17 逐字：
  「行内按钮样式让全部单据统一向订单保持一致，不要有多种风格设计」）。
- **改后**：四处全部走共享原语 `RowActionLink`；原语按**真实消费点**扩了 4 个受控变体
  （`size` / `emphasis` / `tone="danger"` / `disabledStyle="keep"`，**故意不暴露 `className`** ——
  在调用点覆盖 class 就等于没收口）。**观感逐字不变**：售后「查看」仍是 `text-sm`；
  员工姓名仍是 `font-medium`，且无写权限时**姓名照旧是姓名**（不变成灰色占位）；
  加工项「编辑 / 删除」仍是 `text-sm` 与红字。
- **没动的两处（如实登记，不假装做了）**：入库单在 issue #8011 之后**正是**订单列表现在的形态
  （`RowActions` + ghost `Button` 主行动），商品在 issue #8038 之后已走 `RowActions`
  ⇒ 两者本来就没有这份字面量副本，改成链接式反而背离订单列表。
- 判据：`frontend/admin-web/scripts/row-action-link-scan.mjs`（链接规格只许出现在原语里；
  台账 = `frontend/admin-web/tests/unit/row-action-link-ledger.json`，未登记即红、只许缩短）、
  `frontend/admin-web/tests/unit/row-action-link-single-source-guard.test.ts`（MC-146）、
  `frontend/admin-web/tests/unit/components/RowActionLink.test.tsx`（变体 ⇒ 观感逐字不变）。
### 手持标签机打不出来时不再说「由本机打印机直接出纸」：能不能打由终端上报的打印服务说话，判不了就明说判不了（2026-11-03，issue #8310）

- **改前**：拍照入库页第一行固定写「点「打印标签」，由本机打印机直接出纸。」—— 判定只看**壳在不在**
  （WebView 有 `chrome.webview` 就判「能打」）。2026-11-01 真机（商米 V2s / 终端壳 1.0.19）：
  `PrinterLink.mode()` = **-1**（没有商米打印服务、也没有打印节点），这台机器**打不出来**，页面却说能打
  ⇒ 工人先拍照、先过账（过账不可逆），最后才发现白干一次。
- **改后**：终端能力取**三态**（`> 0` 能打 / `< 0` 确知打不了 / `0`·读不到·非数字 **判不了**），
  只有「能打」才说那句话；另两种各给一句事实 + 出口（到电脑端补打 / 找管理员），且**打印按钮同步不可点**
  （沿用既有 `capability.ok` 门禁）。
- **前置缺口（照实登记）**：打印服务模式由终端原生上报（`window.__CFG__.printerMode`，与
  `PrinterLink.mode()` 同源）—— **原生侧还没有送这个值** ⇒ 现在一律落「判不了」（宁可不说能打）。
  原生补送后前端**无需再改**。
- 判据：`frontend/bmini-app/tests/inbound-print-capability-terminal.test.ts`（T1 负向不说能打 /
  T2 正向仍能打（负控）/ T3 读不到 = 判不了 / T4 终端分支必须消费 `printerMode` 且这句话只许本模块产出 /
  T5 取值接线 `__CFG__.printerMode`）。
### 撤销批量改价不再要求模型「记得」批次号：本会话只有一批就点名让你带上，认不准就拒绝（2026-11-03，issue #6998）

- **改前**：真 LLM 重放（`PR-108`）里模型执行成功、真实批次号就在上下文里，撤销那一步却把它丢了
  （`product_batch_update{"action":"revert"}` 无参，只回一句「没有批次号」）；另一种形态是**编造**批次号
  （`batch_20260923_155` ⇒ 服务端 `NOT_FOUND`）⇒ 撤销要么永不成功，要么打到**错的批次**上
  （把另一批商品的价格/库存还原成改前值，说不清）。
- **改后**：`execute` / `revert` 共用**同一个** `batch_id` 解析点（`ProductBatchUpdateTool.resolve_batch_id`）：
  显式给了就原样用；撤销没给时从「本会话**执行成功**的批次」里定位 —— 恰好一批 ⇒ 拒绝话术里**点名**
  那个批次号（`batch_id_required`，逐字带上重试即可）；两批以上 ⇒ `batch_id_ambiguous`（要求向商家确认）；
  一批都没有 ⇒ `batch_preview_required`。三种情形都**不发任何请求**，且**工具从不替模型填批次号去执行**
  —— `batch_id` 正是确认门禁的卡值比对对象，代执行会让那次比对空跑（#5414 的口径被绕开）。
  执行段的**结构锁不变**：批次号只能来自 `preview`。
- 判据：`backend/ai-agent-service/tests/test_product_batch_update.py` 的 `TestRevertBatchIdFallback`
  （① 缺参三种情形 + 不发请求 / ② 显式值原样用 / ③ 多候选 ⇒ 拒绝 / 写侧台账只记可撤销批次）
  + `TestSharedBatchIdResolver`（execute 与 revert 同一个解析函数；把 `batch_id` 写进 schema 的工具未登记即红）。

### 米宝会话卡的「来源组」改成商家的话：不再出现「切换后 / 存量导入 / 来源未知」（2026-11-03，issue #6461）

- **改前**：B 端两端会话卡（桌面 + 手机）把服务端分组标签**逐字渲染**上屏 ——
  卡片上写着「切换后（采购入库）」「存量导入（切换前历史包袱）」「来源未知」，新用户读不懂
  （#6459 同类形态）；手机端趋势行还写着「存量导入入库（单列）」。另外缺标签时会**回落渲染
  英文枚举**（`purchase` / `opening` / `unknown`）= 内部标识直接摆给商家。
- **改后**：来源组标题按**机器键**走一张映射表（一处文案，两端同源、由判据锁死）：
  正常采购进来的批次 ⇒「采购入库的布」；启用系统前就有的库存 ⇒「开业时导入的老库存」
  （与省料看板同一说法）；没记来源的 ⇒「还没记清来源的布」；**认不出的来源一律说
  「其它来源的布」**（服务端将来加一组不会白屏、也不会漏出内部标识）。手机端那一行改说
  「开业时导入的老库存（单列）」。
- **服务端与工具侧一起收口**：服务端分组文案（`SavingMetricViews.cohortLabel`）本身改成同一批商家话术
  ⇒ 米宝**文字摘要**（`batch_stock_query` 的 `message`，会进模型上下文被复述）与卡片载荷一起说人话；
  前端映射表、bmini 副本、服务端三处**逐字相等**由判据现取比对（只改一侧一个词即红）。
- 判据：`frontend/admin-web/tests/unit/lib/cohort-groups.test.ts`（MC-148：文案规范 / 枚举全集与文案覆盖 /
  兜底 / 两端渲染面零 `cohortLabel` / 两端同源）、`frontend/bmini-app/tests/cohort-groups-no-jargon.test.tsx`
  （MC-149：手机端渲染与源码面零内部口径词）、`backend/ai-agent-service/tests/test_batch_stock_query.py`
  （工具输出零内部口径词 + 判别力自证）；每条都带注入式红证。

### 工人屏不再把「没填」的部位规格编成 0：纯空白一律按缺值处理（2026-11-03，issue #7002）

- **改前**：报工屏 / 机台屏的部位规格走同一份格式器，数值路径只挡了**空串**、没挡**纯空白**
  （`Number('   ') === 0`）⇒ 商家没填的 `'   '` 在工人屏印成「宽 0米」「安装工艺 0」
  （机台屏是「0.000米」），与同一模块对空白的既有口径（`—`）自相矛盾；`format: 'm'` 的键
  （宽 / 高 / 米数）显示成 0.000 更是**给机器的值偏小**（裁短方向）。
- **改后**：判数前先 trim，空（含全空白）⇒「没填」（报工屏该行不渲染、机台屏 `—`）；
  **填了 0 仍是 0**（`'0'` / `' 0 '` ⇒ `0`——「没填」与「填了 0」是两件事）；
  两端带空白的数字（`' 12 '`）照旧是数字。
- 判据：`frontend/worker-h5/tests/worker-h5-position-spec-whitespace.test.mjs`（MC-139：6 条，
  含负控与整表类级守卫）。

### 商家可见提示里不再摆内部端点路径：8 处服务端文案改成「事实 + 该做什么」（2026-11-03，issue #6841）

- **改前**：服务端 `suggestion` / `message` 里夹着 `GET /api/admin/...`（§31 P3「不摆内部标识」）——
  商家既点不动也读不懂：缺图提示、首登强制改密、批次执行/撤销准入 3 条、算料配置整份拒绝、
  加工费组合撞既有行、工序重名，共 8 处（另 1 处开租套用的 `reason` 只进运营日志，且它指的端点
  已在 issue #5874 下线）。
- **改后**：8 处改成「事实 + 该做什么」（如「请刷新该批次的状态与结果后再判断」「请先执行该批次，
  执行完成后才能撤销」「同名工序只能有一条：改它的单价/状态，或换一个工序名」）；能指现存域的按
  `企业基础设置 → <域>` 指（算料口径 / 加工费组合），没有可指页面的**不指路**；开租那条改说
  「仍缺则由运营人工补套」。泄漏台账 `restricted_literal_leaks_ledger.json` **9 条 → 0 条**（只许缩短）。
- 判据：`tests/unit_ci_workflows/test_removed_page_pointer_targets.py`（`LEAK_LEDGER_BASELINE = 0`、
  ::test_dev_log_and_off_face_endpoint_shapes_are_not_red 射程负控、注入式红证）、
  `backend/admin-api/src/test/java/com/migao/admin/security/PasswordChangeEnforcementTest.java`、
  `frontend/admin-web/tests/unit/lib/request.test.ts`。

### 失败提示带上一串可复制的编号：商家截图能直接对上客服要查的那条服务端记录（2026-11-03，issue #6957）

- **改前**：商家点了一下没反应，弹的只有一句「服务器内部错误」；而服务端的 `requestId` 是**构造响应体时
  现生成**的、**从不进日志**，且前端 `src/lib/request.ts` 只 toast `message` ⇒ 截图里没有任何可反查的串，
  客服要翻全量日志按时间猜。手写裸 JSON 的出口（未登录 401、首登强制改密 403、内部服务令牌 400/503）
  更是连 `requestId` 字段都没有。
- **改后**：每请求**一个**追踪编号（`RequestId`：接受上游 `X-Request-Id` 或新生成），
  绑到请求属性 + 日志 MDC（日志模式新增 `%X{requestId:-}`，同请求每行都带）+ 响应头 `X-Request-Id`；
  `ApiResponse` 统一取它 ⇒ 5xx 与可预期 4xx 的信封、那行 `系统异常` 日志、响应头三处**逐字同值**。
  四个手写 JSON 出口同批补上编号。前端失败提示保持第一行说事实，第二行给可复制的编号
  （「联系客服时提供这串编号，可据此查到这次失败」+「复制编号」）—— 不上屏机读错误码、不打印响应体 JSON、
  不新增常驻横幅。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/config/RequestIdTraceabilityTest.java`（三处同值 /
  上游 id 复用 / 非法 id 不采信 / 反向对照）、`ErrorResponseRequestIdMetaGuardTest`（类级元守卫：
  新出口漏编号即具名红）、`frontend/admin-web/tests/unit/lib/error-reference.test.ts` +
  `request.test.ts`（提示里确实带出编号且不是整段 JSON）。

### 生图转圈两分钟的三个病一起收口：文案按实测说、三层超时只有一个权威、转圈时看得见进度（2026-11-03，issue #7731）

- **改前**：建品页写「共 8 张，约 2~4 分钟」（更早的文案是「约 40 秒」），而生产两次独立实测单张
  **121s / 145s**；三层超时各写一份（前端 `210000ms` / admin-api `200_000ms` / ai-agent `180s`）——
  最紧的一层只剩 ~20% 余量，长尾一过 180s：ai-agent 先掐、admin-api 记成「瞬时不可用」，
  而图其实已在供应商侧生成（照计费）却拿不到；2 分钟里只有一个转圈，商家会以为卡死。
- **改后**：**唯一权威 = ai-agent 的 `IMAGE_GEN_TIMEOUT`**（唯一真正等供应商的一层），180 → **240s**；
  ai-agent 新增内部端点下发 `deadline_ms`，admin-api 不再写自己的读超时常量（生成前现取，
  取不到就不设上限），新增 `GET /api/admin/products/ai-images/estimate` 把上限转发给前端，
  前端等待上限 = 上限 + 浏览器余量。文案改成事实：单张通常 2~3 分钟、整套通常 6~8 分钟，
  「最长约 N 分钟」由权威上限**算出来**（上限改了文案自动变）；生成中显示「已用时 N 秒」，
  超过 30 秒补一句「还在生成，通常 …」（一行小字，不新增大块告警、不摆内部标识）。
- 判据：`tests/unit_ci_workflows/test_image_gen_deadline_single_source.py`（单一来源 + 文案派生 + 注入式红证）、
  `backend/ai-agent-service/tests/test_generator.py`、`ProductImageClientTest` /
  `ProductImageControllerTest` / `ProductImageGenerationServiceTest`、
  `frontend/admin-web/tests/unit/lib/api-product-image.test.ts` / `ProductImageAI.test.tsx`。

### 一条「把工序用到没有该部位库行的条件」的规则，保存时就被拒（不再等派单在整单上炸）（2026-11-03，issue #6428）

- **改前**：`POST /api/admin/production/route-rules` 只校验「工序库里有没有这道工序」（逻辑名存在性），
  **不校验**它在规则**生效的部位**上解析得到 —— 而实例化是按 `(工序 × 部位)` 取变体名
  （`ProductionOperationQueryService#variantNameOf`）。于是「花边」只有布帘库行（`花边-布`）时，
  一条**不限部位**的规则照样存得下，等到有**纱帘单**命中它，才在**生产环节**整单 fail-closed
  （#6420 实证：22 张纱帘单派不出去，报「引用的工序 [花边] 在工序库中不存在」）。
- **改后**：写面按实例化侧**同一份**判据校验：目标工序必须在规则**生效的每个部位**上都解析得到
  （`sales_form` 规则只吃布料单 ⇒ 只判布料；其余触发维只吃窗帘单 ⇒ 判布帘 / 纱帘 / 帘头；规则级
  `position` 再按实例化侧的逐字匹配收窄），否则 **422 + 逐条理由**（点名「哪个工序 × 哪个部位」+
  先去补该部位变体 / 或把规则限定到它真有变体的部位）。**不静默兜底、不改默认工序**；
  `action='remove'` 不做变体解析 ⇒ 不判；**存量行不做数据回填**，运行期那条 fail-closed 一字不动
  留作最后一道。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/ProductionRoutingCommandServiceOptionCreateTest.java`
  （PG-100 组 9 条 + 注入式红证）、
  `backend/admin-api/src/test/java/com/migao/admin/service/ProductionRouteRuleWriteSurfaceMetaGuardTest.java`
  （`production_route_rules` 写面台账的类级元守卫：新写面未登记即红、GATED 调用点被摘即红）。

### 样图抓不到时不再说「模型不支持」：说清「这张样图读不到，换一张」（2026-11-03，issue #7719）

- **改前**：供应商抓不到样图（域名解析不了 / 下载失败）时回 `400 InvalidParameter`，而生图内核只按 `code`
  判「模型接不了这类请求」⇒ 对外 `IMAGE_GEN_MODEL_UNSUPPORTED` ⇒ 建品页「该能力暂不可用，已反馈平台」。
  **商家被引向「找平台换模型」**，而正确动作是「换一张能访问的样图」—— 两个方向正好相反。
- **改后**：400 时**读供应商 `message` 正文**分流 —— 正文指向输入素材（URL 解析不了 / 下载失败 /
  格式或尺寸非法）⇒ 新错误码 `IMAGE_GEN_INPUT_UNREACHABLE`（admin-api 映射成
  `AI_PRODUCT_IMAGE_INPUT_UNREACHABLE`），文案只说事实与下一步：「这张样图读取失败，换一张能正常打开的
  样图再试，或直接上传图片」。**不切模型**（同一张读不到的图，换哪个模型都读不到）。
  真·模型不接这类载荷（正文是模型侧原因）**行为逐字不变**：仍切下一个模型（#7341 的回落链），
  全链都不接仍是 `IMAGE_GEN_MODEL_UNSUPPORTED`；429 / 配额仍归 `IMAGE_GEN_QUOTA_EXCEEDED`。
- 判据：`backend/ai-agent-service/tests/test_generator.py`（输入侧 / 模型侧 / 配额三分流 + 常驻红证）、
  `ProductImageClientTest#mapsUpstreamFailureCodesToDistinctActions`、`ProductImageAI.test.tsx`。

### 同时做出库不再出现 500：出库单号也改成「一条语句占号」（2026-11-03，issue #8490）

- **改前**：出库单号（`CK-yyyyMMdd-NNNN`）与改前的入库单号**逐字同构** —— 先 `exists` 判「没人占」⇒
  返回候选 ⇒ **之后**才 insert，而且那条 insert **没有任何 catch**。服务重启 / 多副本（两边进程内计数器
  从同一位置起步），或另一请求正把同一个号写进库（其事务尚未提交）时，两边都会判「没人占」⇒ 后到者撞
  唯一索引 `uk_outbound_orders_no` ⇒ `DuplicateKeyException` 直抛到全局处理器 ⇒ 用户侧 **500**。
  布料手工出库、成品发货出库、扫水洗唛出库**三条建单路径**都走这个取号函数。
- **改后**：取号与占号并成**一条语句**（`ON CONFLICT (tenant_id, outbound_no) WHERE deleted = 0 DO NOTHING`）：
  号归谁由唯一索引在插入那一刻裁，落败方**换号重来**（上限 20）⇒ 并发出库各自成功、单号互不相同；
  号段真的耗尽时显式 409（`OUTBOUND_NO_EXHAUSTED`），不静默重号、不留半张单。重试骨架抽到
  `AtomicNoAllocator`，与入库单号（#6266）**共用同一份实现**（不再各写一份循环）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/OutboundNoTakeRaceRealDbTest.java`（真库五条）、
  `NumberTakeTwoStepMetaGuardTest.java`（取号类写面的类级元守卫，豁免条数降到 0）、
  `OutboundOrderServiceTest#retriesWhenTheCandidateIsSnatchedAtInsert`（廉价正向判据）。

### 两个人同时新建入库单时不再有一单落空：取号与占号收成一条语句（2026-11-03，issue #6266）

- **改前**：入库单号是**两步**取的 —— 先 `exists` 判「没人占」⇒ 返回候选 ⇒ **之后**才 insert。服务重启 /
  多副本（两边进程内计数器从同一位置起步），或另一请求正把同一个号写进库（其事务尚未提交）时，两边都会判
  「没人占」⇒ 后到者撞唯一索引 ⇒ 那一单直接失败（「同一单号或同一份导入刚刚已被创建」），**单没建成**。
- **改后**：取号与占号并成**一条语句**（`ON CONFLICT (tenant_id, inbound_no) WHERE deleted = 0 DO NOTHING`）：
  号归谁由唯一索引在插入那一刻裁，落败方**换号重来**（上限 20）⇒ 并发建单各自成功、单号互不相同；
  号段真的耗尽时仍显式 409（`INBOUND_NO_EXHAUSTED`），不静默重号、不留半张单。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/InboundNoTakeRaceRealDbTest.java`（真库五条）、
  `NumberTakeTwoStepMetaGuardTest.java`（取号类写面的类级元守卫）、
  `InboundOrderServiceTest#createRetriesWhenTheCandidateIsSnatchedByTheInsert`（廉价正向判据）。

### 重复审批同一入驻申请时，第二次也回 409 冲突（不再因时序在 422/409 之间摇摆）（2026-11-02，issue #7931）

- **改前**：同一个「该申请已审结」的拒绝有**两个状态码** —— 读判快速路径给 `VALIDATION_ERROR`（422），
  CAS 落空给 `CONFLICT`（409）。并发审批时落败方走哪条由**时序**决定（真库实测一次
  `各状态码=[200,409,409,409,422,422]`）⇒ 调用方无法按状态码写正确逻辑，真库并发判据
  「落败方必须是 409」也随之随机红（#7931 / #8408 的 flaky 机制）。
- **改后**：快速路径读判与 CAS 落空**同码同因**（409 + 「该入驻申请已被审结，当前状态: <实际状态>」），
  第二次审批不再按「参数错误」拒。**串行正常路径与开租行为一字未改**。

### 同一订单重复写物流不再 500：建行统一走冲突映射，第二次写入收敛为更新（2026-11-02，issue #7398）

- **改前**：`OrderLogisticsService.createLogistics` 直连 `insert`、控制器建行分支直连 `ServiceImpl.save`，
  两条路都**绕过** `OrderLogisticsWriter` 的冲突映射 ⇒ 同一 `(tenant_id, order_id)` 的第二次写入撞部分唯一索引
  `uk_order_logistics_tenant_order`（V165），`DuplicateKeyException` 冒泡成 **5xx**（双击发货 / 双端同时确认）。
- **改后**：两条建行路径都经 `OrderLogisticsWriter.upsert` —— 已有该单物流行时**退化为更新那一行**，
  同一订单最终恰好 1 行，调用方不感知冲突；`order_logistics` 表结构 / 索引**一字未改**。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/OrderLogisticsServiceTest.java`（重复写入收敛）、
  `OrderLogisticsUpsertConcurrencyRealDbTest.java`（真库两次写入恰 1 行 + 旧形状必撞索引的判别力自证）、
  `OrderLogisticsWritePathMetaGuardTest.java`（两条旁路写面的结构守卫）。

### 机台屏下单详情不再同名重复：商品名那行标签改「商品」，部位备注只留合成行（2026-11-02，issue #7000）

- **改前**：机台屏屏一的详情行里同一标签各印两遍（`颜色` / `门幅` / `款式` / `部位备注`）—— 两行「款式」
  分别装商品名与工艺款式，两行「部位备注」分别是「商品行名 · 备注」合成行与只装备注原文的重复行。
- **改后**：商品名那行标签改为「商品」；「款式」只表示工艺款式（`style`）；部位备注只保留合成行；
  颜色 / 门幅不再由共享表重复展开。
- **判据**：`frontend/worker-h5/tests/worker-h5-position-spec.test.mjs` ⑨（标签集合无重名，**零例外**；
  红证 = 把任一重复注回去 ⇒ 该条红）。

### 问「这批货是哪几张入库单入的库」时，黄金策按批次视图查，不再随手挑入库单列表（2026-11-01，issue #8300）

- **改前**：`inbound_order_query` 的说明只写「list（入库单列表）/ batches（批次视图）」，没写什么问法对应哪个
  action ⇒ 同一句话两次跑出不同 action（全档 run 41285244288 与定点 41286316979 都落到 `list`，用例期望 `batches`）。
- **改后**：工具说明加「选 action 的硬口径」—— 批次来源 ⇒ `batches`、最近入库单列表 ⇒ `list`、单张明细 ⇒ `detail`。
- 判据：`tests/test_inbound_order_query_action_routing.py`（红证 = 摘掉该段 ⇒ 2 failed）。

### 客人问「我支付这笔订单怎么付款」时，知识库检索也被视为合理路径（2026-11-01，issue #8300）

- ST-011 的期望集由 `direct_reply or order_query` 扩到 `direct_reply or order_query or knowledge_search`：
  两次实测模型分别走 `nav_guide(how_to)` 与 `knowledge_search`，答的都是对的指引，却因期望集不全被判红。
- 仍然**不是空断言**：至少命中一条期望，`data_checks` 的合规/展示口径一字未动。

### 客户主数据迁移 MVP：任意 Excel 表头 AI 映射 + 试运行 + 幂等导入（2026-10-31，issue #8295）

- **改前**：客户档案只有单条 PUT 更新，没有批量导入；期初库存的固定模板导入不能复用到客户。
- **改后**：新增「客户主数据导入」工作台（`/customers/import`）与三个 API（analyze / preview / commit）：上传旧 ERP 任意表头的 `.xlsx/.xls`，AI 给列映射建议（表头别名确定性兜底；AI 不可用时仍可手工映射），人工确认后先试运行（只读、逐行 ok/warn/error），再正式导入。
- **幂等**：以旧系统客户 ID（`external_id`）为幂等键，同一份文件重跑不会重复建客户；默认跳过已存在，勾选「更新已存在」才更新 canonical 字段。手机号撞另一个客户的行显式报错，不静默合并。
- **边界（V1）**：客户档案核心字段（名称/手机号/省市区/地址/收货人/等级/备注）；不导授信额度/账期（涉钱口径，P2 另裁）；单文件 ≤2000 行 / 5MB；AI 只给映射建议，不执行导入；公式/日期/数字手机号已按确定性口径解析。

### 黄金策会归因了：问题出在这个变体，还是整款？（2026-10-31，issue #8279）

- **改前**：能说「这个 SKU 毛利低于同行」，但**说不出为什么** —— 老板拿着一个红标还是得自己从头查。
- **改后**：每行带 `attribution` —— 同一商品下多个变体（不同颜色 / 门幅 / 尺寸）之间的**毛利对照**：「你这个商品 3 个变体里，只有 2.8m 那个毛利 8%，另外两个 40% ⇒ 差异更可能出在**这个变体的定价或成本维护**」。工具消息里也直接说出来。
- **一处诚实的「不给」**：**退货率指不到变体**。退货率是**商品级**数据（按商品聚合），同一商品下所有变体拿到的是同一个数 —— 拿它做变体对照，差距**恒等于 0**，那是假归因。所以退货率高只给「整款退货高」，并明说「要定位到变体，需要 SKU 级的退货原因数据（当前没有）」。**错误的归因比没有归因更坏**（会让老板去改一个没问题的变体）。
- **不给因果断言**：只说「差异指向这个变体的定价/成本」，不说「因为这个变体质量差」；两者销量并排给出（样本量差很多时，差异可能只是样本量）。
### 修：毛利低的商品不再被标「健康」（2026-10-31，issue #8280）

- **改前（错的）**：`gross_margin_verdict` 的**方向反了** —— 毛利的判据直接复用了退货率那套「越小越好」的逻辑，于是**毛利越低越被判「好」**。实测：毛利 5 元（同行中位 40）的 SKU 被判 **good**（健康）。连带后果：P3 的「下一步建议」只给判 `bad`/`watch` 的行 ⇒ **低毛利 SKU 永远拿不到「试调价 / 核对成本价」的建议**，恰恰是最该拿到的那一批。
- **改后**：毛利走自己的方向 —— `>= 同行中位 ⇒ good`，低于中位 ⇒ `watch`（值得看一眼），`< 0` 仍是绝对的 `bad`（全店都亏时也不因「相对不那么亏」被判健康）。
- **为什么一直没被发现**：那条单测**也写反了**（断言「毛利 10 判 good、毛利 50 判 bad」），测试和实现一起错，CI 一直是绿的。已改正并加注入式红证（把方向改回去必红）。
### 批量写执行转后台 job：进度可查、超时如实说未完成（2026-10-31，issue #8283）

- **改前**：批量改价/库存的 `execute` / `revert` 是同步请求 —— Agent 在对话轮里等整批逐条 apply 跑完；执行中 `GET /batches/{id}` 只有 `executing`，`success_count/fail_count` 要等终态才写，50 条批次一旦慢，用户只能干等。
- **改后**：新增 `POST /api/admin/agent/batches/{id}/execute-async` / `revert-async`（CAS claim 后提交进程内线程池，立即返回 `status=executing`）；每处理一条更新成功/失败计数，`GET` 可看进度；Agent 工具改用 async 端点并轮询到终态（上限 60s），**超时只报「尚未完成」**，不谎报完成。同步端点保留 #5314 冻结契约，页面/其它调用方可先接 async。
- **边界**：单批仍 ≤50；线程池 core 2 / max 4 / queue 50 + 优雅停机等待 60s；JVM 崩溃/强杀可能留下 `executing` 批次（跨实例自动回收需 lease/heartbeat，另开单跟踪）。
- 判据：`AgentBatchServiceTest$AsyncExecution` / `ContextPropagatingTaskDecoratorTest` / `test_product_batch_update.py::TestAsyncPolling`；红证：去掉 decorator ⇒ tenant/user 上下文判红。

### 手机端报工详情能看成品入库并打 50×70 入库标签；待发货单能打整套出库单（发货联）（2026-10-31，issue #8287）

- **改前**：打包工人报完工，手机（小程序 / 手持终端）报工页只看到「已报工」，**看不到成品入到哪个仓位**，也打不出入库标签（入库标签打印只在拍照入库 / 补打页，报工页明确登记「不渲染」）；「待发货单」列表只有名单与收货信息，**打不出发货联**（H5 `/w/shipment.html` 才有，手机端入口已撤）。小程序端连入库标签都打不出来：渲染层要求 DOM canvas，小程序没有 DOM ⇒ 直接抛错（能力探测说「可用」、真点却失败）。
- **改后**：① 报工详情页出现「成品入库 · 仓位 …」卡（质检结论 / 入库单号 / 标签行 / 短码，全部取服务端随扫码或报工回执下发的 `finished_inbound`），点「打印入库标签（50×70）」即可出纸；② 「待发货单」每单带「发货联」——预览 12 行（单号 / 收货人 / 电话 / 地址 / 帘种 / 安装小区 / 安装位置 / 物流类型 / 物流公司 / 下单日期 / 套数 / 备注），点「打印发货联（50×70）」打整套出库单；③ 两张纸共用 50×70 连续纸卷版面（成品入库固定 70mm；发货联按内容 70~150mm 撑开），小程序画布改走 `Taro.createOffscreenCanvas`，小程序 BLE / 手持终端 / 浏览器蓝牙三条通道同一入口。
- **口径**：行清单与 H5 `/w/` **同源**（跨端逐行等价判据）；缺值印 `—`（可选附注缺值整行不印）；下单日期按 Asia/Shanghai 取日（`16:30Z` ⇒ 次日）；**仍不新增第二条发货写路径** —— 成品出库继续走 `POST /api/worker/shipment/orders/{id}/ship`（拍照发货 / PC 发货，服务端已过账 `source=ship` 出库单），这两张纸**没有**服务端打印留痕端点（与 `/w/` 一致；入库标签的「必留痕」红线不变）。

### 黄金策开始算钱了：这批货压了多少、离同行差多少、调价一件多赚多少（2026-10-31，issue #8276）

- **改前**：P3 给的选项只有「可逆 / 不可逆」和「高 / 中 / 低」成本 —— **没有一个数字**。老板看到「小范围试调价（如 +5%）」时真正想问的是「这批货压了多少钱、+5% 一件能多赚多少」，答不出来。**权衡没有刻度。**
- **改后**：每个 SKU 带 `money` —— `stock_value`（库存成本合计 = 件数 × 成本价，即压货占用资金）、`margin_gap_per_unit`（离同行中位还差多少，**正数 = 比同行少赚**）、`price_up_5pct_per_unit`（调价 +5% 每件多赚多少）。「试调价」这个选项带 `money_impact`（每件 +X 元 + 写明前提）。视图带 `money_basis` 自述口径。日报工具的消息里直接说「这些 SKU 压着的库存成本合计约 X 元」。
- **三条刻意的边界**：① **成本未知的行不算钱**（`stock_value` 为空 + 自述「算不出来」，**不是 0** —— 写成 0 等于说「不占钱」，正好反了）；② **只算给定情景的算术、不做预测**：`+5%` 只出「每件多赚多少」，**不乘销量**（销量的周期口径没标注，乘上去就是编），销量会怎么变没有价格弹性数据、**不猜**；③ **不给单一「最优解」**：回收现金与保毛利不能互相换算，只给刻度不给排序。
### 生产事故会主动叫人了：5xx 计数 / 证书到期 / 发布失败三类事件落到同一条值班通道（2026-10-31，issue #8203）

- **改前**：上线审计 P0-04 的读数 —— 仓库里对 5xx **一条判据都没有**（`.github/workflows/` 无 alert 腿、`deploy/` 无 metrics），线上唯一可信探针是 `GET /api/version`；三类事件（5xx / 证书到期 / 发布失败）发生时**只有腿本身红/绿**，不会主动惊动人。
- **改后**：新增 `deploy/scripts/prod-5xx-window.sh`（只读合成探针：审计点名的四面 × N 轮窗口，数 5xx 条数；0=未超阈值 / 1=超阈值 / 3=无法判定）+ `scripts/prod_alert.sh`（**唯一**投递出口：GitHub Issue `priority/P1` 标题去重 + 读数分级指纹去重，webhook 由 `MIGAO_ALERT_WEBHOOK_URL` 可选）。5xx 与证书到期（21 天阈值）都接进既有 `post-merge-verify` 腿（`push: main` / 每日 / 手动三个既有触发面，**不新增 schedule**）；发布失败沿用既有 `[deploy-leg]` 通道。同一事件**只开一条单**，读数分级没变就不再评论。
- **边界**：全站 5xx 率（nginx access log 口径）与 30s 级外部监控**未覆盖**；短信/电话/邮件直发**未做**（需外部账号）；告警投递失败**不改腿色**（只降级为 `::warning::`，理由与重启条件见 `docs/deployment/observability-minimum.md`）。

### 黄金策开始记「建议之后你做了什么」：点开就算一条，同一件事只记一次（2026-10-31，issue #8260）

- **改前**：复盘只能回忆「AI 说过什么」，说不出「人做了什么」—— 续费时那句「帮你发现 47 个问题、其中 31 个你处理了」说不出后半句。
- **改后**：新增 `briefing_actions` 表与 `POST/GET /api/admin/briefing/actions`；点日报条目的「问黄金策」时**后台记一条**（前缀式 `opened_agent`）。同一条目反复点只留一行（`UNIQUE` + 先查后写）；只存条目标题的 hash，**不存原文**（不给简报再造一份副本，也不扩 PII 面）。**上报失败不影响任何交互**（fire-and-forget）。
- **口径**：**记录 ≠ 采纳** —— `opened_agent` 只表示「点开问了」，「已处理 / 忽略」需要单独的按钮（未做）。所以任何报表都不许把它说成「采纳率」。
### 商品分类页读失败不再假装「还没有分类」（2026-10-31，issue #8200）

- **改前**：`/categories` 的读接口 500 / 断网时只有一个空 `catch`，屏上照印「还没有商品分类 —— 先建一个分类」，
  与「这个店真的没有分类」逐字相同（拦截器 toast ≈4s 一消失，就只剩这句事实性断言）。
- **改后**：读失败 ⇒ **常驻**失败面「分类没读到 —— 不是没有分类，是这次没读成功」+「重新加载」；
  失败时**不渲染**空态，重试真的重发并把结果接上屏（不清零，保留上次成功值）。
- **类级**：凡渲染共享空态原语 `<EmptyState>` 的文件必须带常驻读失败出口 —— 判据
  `frontend/admin-web/scripts/read-failure-empty-state-scan.mjs::componentEmptyStateOffenders` +
  `frontend/admin-web/tests/unit/read-failure-component-empty-state-guard.test.ts`（未登记即红、台账只许缩短）。
- **边界**：手写空态（不用 `EmptyState`）不在该判据射程；审计 P1-06 另点名的四页
  （`/products` `/dashboard` `/production` `/orders/[id]`）复核**早已可区分读失败与真空态**，口径未改。

### 黄金策能回看历史了：过去 N 天提醒过什么，一句话问得出来（2026-10-31，issue #8253）

- **改前**：`briefing_query` 工具只能拿**当日** —— 老板问「上个月你建议我改价，效果如何？」，答不出来（连「提醒过什么」都不知道）。
- **改后**：新增 `GET /api/admin/briefing/history?days=N`（默认 30，**硬上限 90 天**，按业务日期倒序），工具支持 `view="history"`；返回给模型的摘要含「共 N 条、从 X 到 Y」并列出各天的建议标题。**空历史会明说「这不是『一切正常』，是『没有记录』」**——避免模型对着空列表下「经营没问题」的结论。
- **边界**：只给**原料**（历史原文），「后来有没有被处理 / 有没有效」仍需模型自己调当前视图对比；决策采纳记录与季度价值报告未做。

### 商品健康度视图给出「接下来能做什么」：bad/watch 行带可选动作 + 代价 + 可逆性（2026-10-31，issue #8251）

- **改前**：视图只说「这个 SKU 退货率判 bad」—— **然后呢？** 没有下文，老板看到红标还是要自己从头想。
- **改后**：`bad` / `watch` 行新增 `next_options`（**确定性规则表**，不交给 LLM 自由发挥）：每个选项带 `action`（具体做什么）、`cost`（low/medium/high + 说明）、`reversible`（能不能反悔）、`verify`（**怎么验证它有没有用**，指向具体数据）；视图顶层新增 `options_basis`，明写「行业常见做法、需人工判断」。`good` / `unknown` 行**不给**选项（没问题时推荐动作是噪音）。毛利判 bad 时第一条固定是「先核对成本价是否已维护」——成本未知时毛利不可算，在脏数据上做调价决定更糟。
- **边界**：v1 只收**可逆 + 低成本**动作；清仓 / 下架 / 换供应商这类不可逆动作未进表（需业务裁定）。

### 微信里扫纸上的码 ⇒ **直接打开小程序报工页**（A 档 + 校验文件承接）（2026-10-31，issue #8196）

- **改前**：纸上的码 `https://app.migaozn.com/s/<短码>` 在微信里扫只会打开浏览器（靠服务端 302）；
  小程序**不跟随 302** ⇒ 即便配了「扫普通链接二维码打开小程序」，页面手里也只有短码、换不到 token
  （扫码后停在报工页、报工按钮一直不出来，且没有任何东西会变红）。
- **改后**：
  - 服务端新增**显式** JSON 解析面 `GET /s/<短码>/json` ⇒ `{reportPath, token}`（未知 404 / 已撤销 410；
    旧 `/s/<短码>` 在**任何** Accept 下仍是 302 —— 已印出去的码不换、扫码工具不受影响）。
  - 报工页按微信给的 `q` 分流：`q=/s/<短码>` ⇒ 先 JSON 换 token；`q=…/b/report/?t=<token>` ⇒ 直接用 `t`；
    页面参数 `t` / 无码行为不变。未知/撤销 ⇒ **明确错误**、不重试；JSON 面读不到 ⇒ 退回短码直递
    工人扫码端点（旧后端上也照常能报工）。未登录仍**就地登录**，登录后接着报手里的码。
  - 微信校验文件承接：`deploy/swas/wechat-verify/`（用户原样放入）+ `deploy.sh` 幂等只拷 `*.txt` 到
    静态根根下 + nginx 根下 `.txt` 显式面（缺失 **404**、绝不回落 SPA 页）。
  - 工人菜单页面键收口：bmini 的键集必须是后端 `WorkerPages` 常量的**子集**（前端不许发明后端没有的键）。
- **判据**：`frontend/bmini-app/tests/worker-report-wechat-qr.test.tsx`（4 类落地 + 解码边界）·
  `frontend/bmini-app/tests/worker-short-link-service.test.ts` ·
  `backend/admin-api/src/test/java/com/migao/admin/controller/WorkerShortLinkControllerTest.java`（JSON 面 + 印刷品红线）·
  `tests/unit_ci_workflows/test_wechat_verify_route.py`（nginx 语义模拟 + 落位段真跑）·
  `frontend/bmini-app/tests/worker-menu-single-source.test.ts`。
- ⚠️ **用户侧未做**：微信 appid / 上传私钥 / 后台二维码规则 / 提审发布 / 服务器域名白名单 / 真机扫码
  （步骤见 `docs/deployment/wechat-mini-program-qr.md`）。

### 经营日报条目多一个「问黄金策」：点一下就把这条交给 AI 处理（2026-10-31，issue #8236）

- **改前**：简报条目只有「一键直达」箭头（跳后台页面），**建议 / 风险类条目根本没有 link** —— 整行不可点，看见了也只能自己去想、自己去翻。
- **改后**：每条 `todo` / `risks` / `suggestions` 右侧都有「问黄金策」按钮（小屏只留图标）。点击 ⇒ 打开浮动助手，并预置一句带上下文的问题（「日报里这条：<标题>（<理由>）—— 帮我查一下相关数据，给出处理建议；能批量处理的话给我确认卡」）。**浮窗开关从组件本地 state 提升到 store**，外部入口才打得开；无会话时先建会话再发（`sendMessage` 对无会话是静默早退）。
- **边界**：只连「看见 → 交给 AI」这一根线；AI 是否真的调工具、是否出确认卡属 LLM 行为面，本单不派评测。

### 商品健康度视图给出「好/中/差」判断：新增同行基线，不再只报数值（2026-10-31，issue #8234）

- **改前**：`product_health` 视图只给 `return_rate: 0.18`、`gross_margin: 0.22` —— 老板看到还要自己判断「这算高还是低」；全仓无任何判断基准（`grep "target|目标值|行业均值|benchmark"` 在 `app/briefing/` 零命中）。
- **改后**：视图按**同一份快照内全部 SKU** 算同行基线（中位数 / 上四分位，最近秩法），每行新增 `return_rate_verdict` / `gross_margin_verdict`（`good` / `watch` / `bad` / `unknown`），视图级新增 `baselines` 与 `baseline_basis`。**未知不装懂**：指标未知或有效样本 < `MIN_BASELINE_SAMPLE`（5）⇒ `unknown`；**毛利为负是绝对判据**（全店都亏时仍判 `bad`，不因相对基线被判成 good）。工具层 message 同步报出「几个 SKU 高于上四分位」，并明写这是**相对基线、非绝对标准**。
- **边界**：本包只做相对基线；历史基线与客户可配置目标值未做（登记在 issue 正文「不在本单」）。

### 工人库存修正支持「拍照识别批次号」：扫标签码优先（0 次 LLM）→ OCR 兜底 → 手输（2026-10-31，issue #8210）

改前：工人修正在手机上只能**手输**批次号（14 位 `PC-yyyyMMdd-NNNN`），车间光照差 / 标签小 / 布卷在地上 ⇒ 抄错一位就搜不到，甚至搜到别的批次。

改后：修正页多一个「拍照识别批次号」入口，三段优先级：

1. **拍我们自己的入库标签** ⇒ 本机解二维码（jsQR）→ 按短码读标签详情拿批次号，**0 次 LLM**；
2. **只有批次号文字**（供应商原标签 / 码磨花）⇒ 拍照上传 → ai-agent vision 新 target `batch`，
   只认 `PC-yyyyMMdd-NNNN`（阈值 0.90 + 形状硬闸含日期成立）⇒ 认不准就留空；
3. 都失败 ⇒ 照旧**手输**（不静默、不拿「最近入库的批次」凑一个）。

认出批次号后自动定位到**那一批**并打开修正面板；**提交仍是工人的动作**（填实盘米数 + 选原因 + 二次确认）。
定位用既有搜索读面按批次号**精确**比对（`PC-…-0001` 不会被 `PC-…-00011` 冒充）；未过账的标签如实说「还没有批次号」，不退回 OCR 去猜。

- 新增端点：`POST /api/worker/batch-stock/recognize`（工人 session；图先走既有 `POST /api/worker/inbound/upload`）。
- 库存写面**零新增**：修正仍走 `BatchStocktakeService#stocktake`（批次分录 + SKU 库存同事务）。
- 判据：`backend/ai-agent-service/tests/test_vision/test_targets.py` / `test_recognizer.py`（形状硬闸）、
  `WorkerBatchStockControllerTest` / `WorkerBatchStockServiceTest`、
  `frontend/bmini-app/tests/worker-stock-recognize.test.ts`（扫码优先 ⇒ 假服务端计数为 0）/ `worker-stock-page.test.tsx`。

### 小程序扫码报工未登录 ⇒ **就地登录**，表单与终端 `/w/` 逐字一致（2026-10-31，issue #8194）

- **改前**：新手机第一次扫纸上的码（`/s/<短码>` → 302 → `/b/?t=<token>`）时本机没有工人身份，
  报工页把工人**踢到三角色登录页**的工人 tab —— 那张表单的标题 / 副标题 / 字段（还多一格「设备标签」）
  / 配色都与终端 `/w/` 不同，手里的码还要绕一圈才接着报。
- **改后**：报工页**就地**渲染共享组件 `WorkerLoginForm`（标题「工人报工」/ 副标题
  「工号 + PIN 登录（手机 / PAD 均可，无需微信）」/ 企业编码（向商家索取）→ 工号 → PIN / 按钮「登 录」，
  暖色阶取自 `/w/` 的 `--wh5-*`；**没有**设备标签一格）；登录成功**留在本页**继续手里的码
  （无码回工人首页）。工人首页的「去登录工人身份」也落同一份组件
  （`pages/worker/login/index` 重写为壳，只负责 `workerLogin` 与登录后去向）。
  三角色登录页与 `?tab=worker` **一字未动**（保留为常规入口）。
- **判据**：`frontend/bmini-app/tests/worker-login-parity.test.ts`（跨端标题/副标题/三字段及顺序/按钮逐字比对，
  改一个标签或换顺序 ⇒ 红）+ `frontend/bmini-app/tests/worker-report-login.test.tsx`（就地登录 / 继续码 / 无码回首页）。
  ⚠️ 390×844 的 `/b/` vs `/w/` 视觉对比属多模态验收，不在本条判据内。
### 任一页面崩了不再是纯白屏：错误页有出口 + 一次去敏上报 + 构建身份可探（2026-10-31，issue #8203）

- **改前**：58 个页面里只有客户管理页一个错误边界 ⇒ 其余页面渲染期异常落到 Next.js 默认错误页
  （**整页白屏、无重试出口**），且**线上无人知道**（四端零前端错误上报；`/version` 面缺失 ⇒ 发布漂移不可发现）。
- **改后（白屏出口）**：根级 `global-error.tsx` + `app/` 与两个路由组（工作台 / 企业站）的 `error.tsx`
  全部走同一个 `ErrorFallback`：**重试** + **按病因选回入口**（`/login` / `/dashboard` / `/`）+ **上报一次**；
  客户管理页收敛到同一形态（页面级文案保留）。
- **改后（上报面）**：`POST /api/client-errors`（未登录可用，登录页崩了也要能报）只写一行**去敏日志** ——
  8 字段白名单、8 KiB 体积上限、每 IP 30 条/分钟 + 全局 600 条/分钟；**不含** PIN / token / 手机号 /
  请求体 / 请求头 / cookie / 用户标识。
- **改后（可观测面）**：ai-agent 新增 `GET /version` 与 `/api/version`（`app` / `sha` / `builtAt`，
  值由构建期注入；取不到报**空串** = 探不到，**不伪造** `unknown`）；`scripts/synthetic_probe.py`
  从公网打三个只读面（`/api/version` + `/b/` + `/w/`，退出码 `0/1/3`），接在既有 `post-merge-verify`
  腿的 P1 出口**之前**（**不新增 schedule**、不新增 secret）。
- **口径全文**：`docs/deployment/observability-minimum.md`（含**已知不覆盖**：无外部 APM / 无告警升级 /
  无 5xx 聚合 / 无前端采样 / C 端未接）。
- 判据：`frontend/admin-web/tests/unit/lib/clientErrorReporter.test.ts` ·
  `frontend/admin-web/tests/unit/components/ErrorFallback.test.tsx` ·
  `backend/admin-api/src/test/java/com/migao/admin/controller/ClientErrorControllerTest.java` ·
  `backend/ai-agent-service/tests/test_version_probe.py` ·
  `tests/unit_ci_workflows/test_synthetic_probe.py`。

### 生意管家终端可从官网下载，更新清单有了正式落地面（2026-10-31，issue #8195）

改前：终端（车间一体机 Windows / 工人手持机 Android）的更新检查地址早就写死在程序里
（`app.migaozn.com/terminal/latest.json` 与 `/terminal/android/latest.json`），但 nginx 里
`/terminal` **0 命中** ⇒ 请求落进 `location /` 的 SPA fallback：**HTTP 200 的一页 C 端元元 HTML**
（缺失文件也是 200，监控不红）；官网 `/download` **404**；终端产物**没有任何发布通路**。

改后：

- **静态面**：`app.migaozn.com/terminal/` 有自己的 location，`try_files $uri =404`
  （缺文件就是 404，**不回落**任何页面）；不限流；exe/apk 按 `application/octet-stream` 下发、
  清单按 `application/json` 解析；裸前缀 `/terminal` 301 到 `/terminal/`。
- **官网下载页**：`https://migaozn.com/download` 展示版本 / SHA-256 / 大小 / 发布时间 / 说明与两个下载按钮；
  安卓「未知来源」、Windows SmartScreen、检查更新三段安装说明。清单读不到或格式坏 ⇒ 明确「暂未发布」，
  **不编造版本号**（清单经 Next 同源转发读取，不给静态下载面加 CORS）。
- **发布腿**：`.github/workflows/terminal-publish.yml`（**只有 workflow_dispatch**，由人点名 release tag）
  把终端仓 Release 的 exe/apk 生成两份更新清单、装进 ACR 传输镜像、幂等落到静态根，
  并断言「线上字节 == 本地载荷」（载荷与清单不一致时**什么都没改**）。
- **文档**：`docs/deployment/terminal-release.md`（发布 / 回滚 / 证书现状：Windows 未签名 + SHA256 + SmartScreen；
  不上架应用市场）。

判据：`tests/unit_ci_workflows/test_terminal_release_leg.py`（nginx 语义模拟 + 发布腿结构与沙箱真跑，
含注入式红证）+ `frontend/admin-web/tests/unit/pages/corporate-download.test.tsx`（清单正常 / 404 / 坏 JSON /
网络失败 / 伪协议）。

### 会话空闲自动关闭阈值 4 小时 ⇒ **12 小时**（2026-10-30，issue #8182）

- **用户裁定**（2026-10-30，逐字）：「把过期时间调整到 12 个小时。」
- **改后**：`sessions` 的 `last_activity_at` 超过 **720 分钟**（12 小时）才自动关闭（此前 240 分钟）；
  扫描间隔 300s、启动宽限 600s、已关闭保留 90 天**均不变**。
- **计时基准不变**：每次**发送**刷新 `last_activity_at`；助手回复 / 只读浏览不算活动。
- **顺带收口**：`close_idle_sessions` / `expire_idle` 的默认参数 30 **从未被使用**（真实调用传常量）⇒ 对齐为 720 并注明来源。
- **判据**：`backend/ai-agent-service/tests/test_main.py`（常量回退 ⇒ 红）+ 生成物新鲜度。

### 黄金策记住会话里「这单」指的是哪一单（B 端会话级焦点对象，2026-10-30，issue #8173）

改前：问完订单再说「这单的明细」，模型没有确定所指，常常反问「请提供单号」——商家已经查过一次，却要再报一遍。

改后：B 端（黄金策）在会话内记住最近一次工具结果里出现的**可识别实体**（订单号 / 客户 id / 商品 id）
作为**焦点**，并跨轮持久化（与会话同寿命）；下一轮 system prompt 末尾追加 ≤3 行（如
`当前焦点：订单 #7732（来源 order_query，第 4 轮）`），「这单 / 该订单」有确定性所指。
指代解析是**纯函数**（`resolve_reference`，不调 LLM）：焦点类型不匹配（如订单焦点下说「这个客户」）
或**无焦点**时一律返回 None ⇒ 保持追问、**不许猜**。

- **只做 B 端**：C 端（元元）不写、不注入，逐字节零变化；仍不碰长期画像 `user_memories`（#2815）。
- **边界**：不做 LLM 指代消解；焦点只记最近 3 条（`recent`），跨实体切换后旧对象仍可见但不再作为「这单」的所指。
- 判据：`backend/ai-agent-service/tests/test_focus_memory.py`（回写 / store 往返 / 注入 ≤3 行 / C 端不注入 /
  指代类型校验，均带注入式红证）+ 行为用例 `OR-073`（有焦点 ⇒ 不再问单号）/ `OR-074`（无焦点 ⇒ 必须追问）。

### 余料带回 / 绑带 专属唛纸长 50mm × 100mm ⇒ **50mm × 80mm**，上下留白随纸长收窄到 8mm / 8mm（2026-10-30，issue #8163）

- **用户逐字**（2026-10-30，回答「纸长还能再短吗」）：「1，那就再缩小到80mm」。
- **改前**：专属唛印在 `label-50x100`（50mm × 100mm / 点阵 800）上，上下留白沿用常规唛的 15/15。
- **改后**：专属唛纸长收到 **50mm × 80mm**（新介质 `label-50x80-option` / 点阵 640，旧 id `label-50x100` 退场；
  **不复用** `label-50x80` —— 那是入库标签且 `measurement = pending-field-measurement`）。
- **留白必须一起收（物理约束）**：上下各 15mm 是 **140mm 纸**的口径。80mm 纸若仍按 15/15，纵向只剩 50mm
  < 内容 58.15mm ⇒ **必然静默裁行**（位图通道不报错、纸面少几行）。故专属唛单独取 **8mm / 8mm**
  （`WASH_LABEL_OPTION_TOP_BLANK_MM` / `WASH_LABEL_OPTION_BOTTOM_CLEARANCE_MM`；系统打印 = 该修饰类的
  `padding: 8mm 1.2mm 8mm`、位图通道按同一张纸的 `input.media` 取）—— **常规唛的 15/15 一个字都不动**。
- **预算重算**（真值两处：`wash-label-metrics.ts` 文件头 + `TaskCardPrint.tsx` 的【专属唛预算】段）：
  可用 80 − 8 − 8 = **64mm**；5 行内容 58.15mm ≤ 64mm；整张 ≈ **74.15mm ≤ 80mm**；
  工艺折 1 行 = 62.81mm 仍装得下，两条行都折 = 67.47mm > 64mm ⇒ 裁尾部文字、**码永不被裁**。
- **不动**：5 行内容与顺序、副标题 16pt 加粗只印语义名、二维码 80 CSS px、张数 / 张序（#8074）、
  常规唛（50×140 / 15 行 / 15-15 留白 / `成品定制`）。
- **判据**：`wash-label-content.test.ts` / `TaskCardPrint.test.tsx` / `wash-label.test.ts` / `wash-label-metrics.test.ts` /
  `print-media.test.ts` / `PrintDocPreview.test.tsx` + Python `test_wash_label_geometry_guard.py`（G8~G13）/
  `test_print_media_matrix_guard.py`（C1/C2/C13）/ `test_wash_label_single_source.py`（SS9）。
  红证：容器高改回 140mm ⇒ G8 红；位图留白退回 15/15 ⇒ `wash-label.test.ts` 抓到**行被裁**（正是「静默裁行」形态）。


### 问「这周为什么少卖」能直接看到是哪些商品拖的（2026-10-30，issue #8157）

改前：黄金策能答「这周比上周怎么样」（`trend_compare`，两个总量），但商家接着问「为什么少、哪个商品拖的」
时没有数据面 —— 商品排行（`product_ranking`）只有单窗口、没有上期基线，模型只能口算或把两个总量念一遍。

改后：新增独立只读工具 `sales_attribution(days=…, top=…)`（权限码 = 订单查看 `order:list`），在工具内取**本期与紧邻上期两个等长窗口**的订单，
按商品聚合销售额与订单数，返回涨跌 Top N（`top_up` / `top_down`，默认各 5 条，条目含本期/上期/差额/百分比/订单数）
+ 两个窗口的起止日期。模型只转述，不做算术。

- **口径复用环比对比**：同一套窗口切分、`_finite_number` 与 `delta` / `delta_pct`（上期为 0 ⇒ 不算百分比，
  如实说「上期没有数据」而不是 0%）；销售额 = 订单行 `amount` 之和。
- **上限显式**：每期最多取 5 页 × 200 条，超出会明说「排名可能不含全部订单」（`window.truncated` + `page_cap`），
  不静默丢掉一部分再给出看起来完整的排名。
- **只给数字与排名**：不产出归因结论或建议；订单明细读不懂（缺 `items` / 金额非数值 / 品名为空）时整次失败，
  不把读不懂的金额当 0 参与排名。
- 判据：`backend/ai-agent-service/tests/test_sales_attribution.py` + 行为用例 `DA-027`。

### 经营日报的每条都能直接追问并当场办（2026-10-30，issue #8155）

商家看完日报条目想接着办（「那帮我看看是哪几个」）时，此前得自己把要查什么重新描述一遍 ——
条目与**可执行动作**之间没有桥。

- **改前**：`briefing_query` 的异常条目只有结论（标题 / 判据 / 影响面 / 后台跳转链接）；
  追问要靠商家重新描述，模型常常再问一轮「你要查哪一类 / 具体哪一单」。
- **改后**：每条条目多一句 `follow_up` —— 由**该条真值派生**的一句追问（如「帮我看下这 2 个 SKU 的具体库存」，
  计数 / 窗口天数取自该条 `impact` / `criterion`，≤ 40 字）+ 指向**真能回答这个问题**的已注册工具
  （`inventory_manage(action=low_stock_alert)` / `order_query(action=list, status=confirmed)` /
  `after_sales_manage(action=list, ticket_type=refund)` / `product_detail` / `customer_manage(action=value_view)`）。
  商家说「就第一条 / 就这个」时，黄金策照该条提示**直接调工具**，不再反问；提示里的工具与参数形态都按**现取注册表**核实过。
- **口径**：未登记的异常类型（新增规则还没想清怎么追问）一律**不给**入口（fail-closed，不猜工具）；
  判据 = `backend/ai-agent-service/tests/test_brief_followup.py`（六条规则逐条带入口 / 工具与 `action` 枚举现取核对 /
  未知类型不给 / 工具输出逐字透传），用例 = `DA-026`。
- 边界（照实登记）：日报条目由**模型转述**（卡片面只渲染简报正文与接线状态，不渲染 findings 列表）⇒
  卡片上「可点的追问」不在本单；`tool_hint` 是**可执行提示**，不是自动执行。
### 黄金策能回答「怎么做」了：5 个高频动作有页面级步骤指引（2026-10-30，issue #8147）

改前：商家问「商品价格在哪改、具体点哪里」，黄金策只能给页面名，并如实说「我没有步骤级指引」
（`general_agent.py` 的导航段逐条写死该口径）—— 因为**页面步骤没有真值源**，让模型说就是编（#5989）。

改后：新增**页面动作登记表**（`app/tools/page_actions.py`，纯数据 + 只读查询），首批覆盖 5 个高频动作 ——
改商品价 / 新建商品 / 改客户收货信息 / 新增员工 / 配置加工项；`nav_guide(action=how_to, topic=…)`
**逐字投影**登记表里的 steps / 前置条件 / 菜单路径 / 页面权限码。

- **不是让模型自由发挥**：每条 `route` 必须能解析到真实的 `admin-web` 页面，`menu` 取菜单真值，
  `steps` 逐条对应真实按钮文案（来源写在登记表注释里）；未登记的动作**保持原口径**（如实说没有步骤级指引）。
- 「改客户资料」未登记：页面只支持改收货信息/备注/授信，姓名与手机号来自微信授权不可改 ⇒ 按「宁少不假」换成「改客户收货信息」。
- 判据：`test_page_actions.py`（路由真实性 / 权限码真实性 / 步骤非空 / 未登记必如实 / 判别力自证）
  + `MC-120` 行为用例（问「价格在哪改、怎么操作」⇒ 期望 `nav_guide(how_to)`，步骤逐字来自登记表）。


### 特殊选项「布绑带 / 纱绑带」合并为「绑带」，材料跟随帘种（2026-10-29，issue #8108）

用户逐字：「把这两项也合并成一个绑带选项，布/纱是跟随帘种来确定的」。与 issue #8007 的「余料带回」
**同一套机制**（`SPECIAL_OPTION_FAMILIES` 加一行，不另发明）。

- **改前**：特殊选项里 `布绑带` / `纱绑带` 是两个并列可点项 ⇒ 商家得自己回答「这樘窗的绑带是布还是纱」；
  而明细行本来就有帘种，同一件事被问两次、两个答案还能互相矛盾（纱帘行勾了 `布绑带`）。
- **改后**：录入 / 展示只出现 **`绑带`**（下单页、改单弹窗、裁高配置面板、订单详情、打印、水洗唛、
  工人 H5、小程序端；19 项 join key ⇒ **17** 个语义选项）。落库键按**该明细行的帘种**派生：
  纱帘 ⇒ `纱绑带`，布帘 / 帘头 / 未指定 ⇒ `布绑带`。
- **存量数据与 join key 一字不动**：`SPECIAL_OPTIONS`（19 项）仍逐字是 join key；`布绑带` ⇒ 工序 `绑带-布`、
  `纱绑带` ⇒ 工序 `绑带-纱`、`production_route_rules.trigger_value` 与计件口径都不动。派生只发生在边界
  （录入时正向派生、展示时反向收回），历史单不迁移数据、照旧可读。
- 🔴 **勾绑带 ≠ 客户带走余料**：余料台账的「客户带走」判定收窄为**只认 `余料带回` 族**（改前是「任一族
  成员」—— 加族之后勾绑带的单会被误判成客户带走 ⇒ 余料落 `customer_taken`、不进可用池、不可回收 /
  不可报废 = 静默账错）。判据 = `OptionFamilyNamesTest.customerTakeAwayIsScopedToTheLeftoverFamilyOnly`
  + `RemnantServiceTest.bandingOptionDoesNotMarkRemnantsAsCustomerTaken`（注入回旧形态 ⇒ 两条同时红）。
- **裁高配置面**：词表只出 `绑带`（存量以 `布绑带` 存储的条件值展示为 `绑带`，保存时写语义名，后端按族
  匹配）；预演输入按所选部位派生落库键 ⇒ 存量按派生键存的规则不会静默不命中。
- 判据：`special-option-names.test.ts`（含类级「成对变体未登记即红」，覆盖 `X-布`/`X-纱` 与 `布X`/`纱X`
  两种形态）/ `OrderExtraOptions.test.tsx` / `craft-display.test.ts` /
  `CuttingHeightConfigPanel.test.tsx` / `worker-h5-special-option-display.test.mjs` /
  `OptionFamilyNamesTest` / `RemnantServiceTest` / `test_special_options.py` /
  `test_production_catalog_seed.py`。
### 余料带回 / 绑带 的专属水洗唛只印 5 行 + 二维码，纸型收到 50mm × 100mm（常规唛仍是 50mm × 140mm / 15 行）（2026-10-29，issue #8107）

用户 2026-10-29 逐字：「余料带回和绑带的水洗唛打印功能中，用户反馈打印的信息太多了，可以适当删减，
保留货号，门幅，宽高，工艺和特殊选项 + 二维码即可」「把长度再缩减一些，能放下以上信息即可」。

- **改前**：专属唛与常规唛同一张纸（50mm × 140mm）、同一份 15 行行清单，只是抬头第二行换成了
  `成品定制 · 余料带回` / `成品定制 · 绑带` ⇒ 车间拿到的那张小票上，一半字段与「余料带回」这件事无关。
- **改后**：专属唛**只印 5 行**（货号 / 门幅 / 宽高 / 工艺 / 特殊选项）+ 底部二维码，抬头保留
  （它是「这张纸属于哪个特殊选项」的标记）。行集合 = 单一真值 `WASH_LABEL_OPTION_ROW_KEYS`
  （`frontend/admin-web/src/lib/wash-label-content.ts`），取值仍走同一条 `push()` 链；
  **常规唛的行集合与纸型未变**（50mm × 140mm / 15 行）。⚠️ 精确说法（issue #8145 收口）：常规唛的
  **「特殊选项」行确实变了** —— 它随 #8007 的全系统展示归一改印**展示名**（`余料带回-布` ⇒ `余料带回`、
  `布绑带` ⇒ `绑带`），纸面与界面同一个词；判据 = `wash-label-content.test.ts` 的常规唛展示名负控
  （改回 join key ⇒ 必红）。
- **抬头副标题**（同日追加口径，用户逐字「洗水唛的副标题 成品定制.余料带回 改成余料带回，移除前面的成品定制，
  余料带回 /绑带字体再加大加粗」）：专属唛第二行由 `成品定制 · 余料带回` 改为**只印语义名** `余料带回` / `绑带`，
  字号 12pt → **16pt 加粗**（比企业名 14pt 还大一号）；常规唛仍是 10pt `成品定制`，一字未改。
  抬头预算随之重算：12.7mm（14pt + 16pt），整张 ≈ **88.15mm ≤ 100mm**（仍可容 7 行）。
- **物理边界（照实登记）**：两种纸长 = **两种标签纸**。专属唛 = 介质 `label-50x100`
  （50mm × 100mm，点阵 800）；常规唛 = `label-50x140`。同一次出纸里靠 CSS **命名页**
  `@page wash-label-option`（`printNamedPageRule('wash-label-option', 'label-50x100')`）与文档级
  `@page` 并存 —— 实测 Chromium 接受混合页高（逐页 MediaBox = 50×140 与 50×100，见
  `acceptance/2026-10-29-8107-option-label/`）。⚠️ **不是真机热敏打印读数**：驱动里两张自定义
  纸型仍要各自登记；纸卷也要真的换。
- **不动的那部分**：张数 / 张序（专属唛每套每类别 1 张、不乘开数、紧跟本套常规唛之后，issue #8074）、
  二维码码值、抬头字号（14pt + 12pt 加粗）、打印隔离规则。
- 判据：`wash-label-content.test.ts`（5 行行集合 / 退场行 / 常规唛 15 行负控 / 展示名 / 纸型 / 张序不变）·
  `TaskCardPrint.test.tsx`（DOM 5 行 + `task-card-label--option` + 文档里两条 `@page`）·
  `wash-label.test.ts` + `wash-label-metrics.test.ts`（位图通道 100mm / 800，两通道同源）·
  `PrintDocPreview.test.tsx`（逐张按自己的纸高判溢出）· 静态守卫
  `test_wash_label_geometry_guard.py`（G8~G11）· `test_print_media_matrix_guard.py`（C13）·
  `test_wash_label_single_source.py`（SS9）。
### 看板顶部两块 AI 内容合成一张卡（2026-10-29，issue #8114）
- 现场：看板顶部并排两个 AI 框，说的是同一件事 ——
  速览条「今日订单 1 单、销售额 ¥0…66 款商品库存偏低」与 简报「昨日无新增订单与销售…66 个商品库存偏低…」
  重复念同一组数字（违反 §31 P2 信息不重复），还把可行动区往下挤。
- 改后：合成一张「**黄金策 · 今日经营**」卡。
  - 收起（默认）= 速览那一句话；
  - 展开 = 速览 ＋ 简报完整内容（昨日回顾 / 今日必办 / 风险预警 / 优化建议 / 主动检查）。
- **四态都覆盖**（用户明确要求）：
  | 状态 | 收起 | 展开 |
  |---|---|---|
  | 开启 + 有数据 | 速览一句 | 速览 + 完整简报 |
  | 开启 + 未生成 | 速览一句 | 速览 + 「今日简报尚未生成」+ 生成入口 |
  | **未开启** | 速览一句 | 速览 + 「每日经营简报未开启」+ 开启入口 |
  | 加载中 | 速览一句（**不等简报**） | 速览 + 简报骨架 |
- 关键口径：**简报开关关闭时卡片仍然在**（速览不依赖简报开关，关掉简报的商家照样要看今日读数）；
  读不到时说「经营数据没读到」，**不说成「今日 0 单」**。
- 判据：一张卡结构 + 四态各一条 + 「未开启仍渲染」负控 + 「读不到不编数」负控；
  真机 1440×900 两张截图（开启态 / **关闭态**）、待处理 5 卡底边仍 435（≤900）。
  证据入库 `acceptance/2026-10-29/8114-merged-ai/`。

### 权限拆分：「入库单查看」不再顺带开出供应商 / 采购单 / 盘点单 / 出库单（2026-10-29，issue #8087）

- **现象**：`inbound:view` 一把码同时管着「入库单 + 供应商 + 采购单 + 盘点单 + 出库单」五类页面 ⇒
  想让仓管看盘点就得连供应商账期一起给；想让采购看采购单就得连入库过账一起给（用户裁定：拆）。
- **改法**：拆成三把独立读码 —— `supplier:view`（供应商档案）、`purchase:view`（采购单）、
  `stock:view`（盘点单 + 出库单）；`inbound:view` 从此**只管入库单**。菜单节点码 / 页面守卫码 /
  端点读码三处同码（判据 12 口径），旧地址栏直达也按新码拦。
- **授权口径（用户 2026-10-29 裁定 C）**：只有 **管理员与运营** 持这三把；客服 / 销售 / 财务 /
  商品管理员 / 知识编辑 **一律不回填** ⇒ 他们的「供应商 / 采购单 / 盘点单 / 出库单」入口与端点
  同批收窄（有意为之，不是回归）。存量租户由 `V203` 迁移补目录 + 只给 admin/operator 授权。
- **顺手修掉一处错标**：手机端「入库过账」标注此前挂在「供应商」节点上（因为五类页面同码，
  首个携带者排序错位）——拆码后回到真正的入库单节点。
- 判据：三源同构 / 菜单 navigator / 权限对账 census（三条 `AUTHORIZATION_CENSUS` 逐条交代
  「这个码打开了哪几扇门」）/ 移动端标注唯一源 / 迁移不可变账本 / 岗位可见矩阵（UI-085）。

### 经营看板首屏重排：先看到「今天要做什么」（2026-10-29，issue #8105）
- 现场（1440×900 真机实测）：「待处理」5 张可点卡在 **y=1563**，首屏完全看不到 —— 要滚 663px。
  首屏被 AI 简报占满（有数据时约 400px 的完整卡片）。
  根因：#8012 只压缩了简报的**空态**，有数据时仍是完整卡片 ⇒ 商家正常使用时看不出任何改善。
- 改后区块顺序：**速览 → 待处理 → 每日经营简报 → 经营数据 → 订单趋势/销售额**。
- 简报**有数据时也默认收起成一行**（图标 + 一句摘要 + 「展开」），点开才是完整卡片；不持久化，刷新回默认收起。
- 实测（同一套栈、同一份数据，只换实现文件）：
  | 区块 | 改前 | 改后 |
  |---|---|---|
  | 待处理标题 y | 1563 | **303** |
  | 待处理 5 卡底边 | 1695 | **435（首屏内 ✅）** |
  | 简报高度 | 1237 | **50（一行）** |
  | 经营数据标题 y | 1719 | **533** |
  | 整页高度 | 3159 | 1973 |
- 判据：结构顺序（待处理区块在简报区块之前）+ 收起/展开/再收起 + 空态负控 +
  **1440×900 真机坐标**（证据入库 `acceptance/2026-10-29/8105-dashboard/`：前后截图 + JSON 读数）。

### 成品打包入库：同一订单固定入同一仓位，仓位满了也不换仓（2026-10-29，issue #8103）
用户 2026-10-29 新规则：「打包入库成品的时候，一个订单内的商品入库到同一仓位」「即使仓位满了也要入库到相同仓位」。
改前按 V198 水位逐行选仓 ⇒ 一张单的多件成品被打散到多个货位（件数超过每仓容量时必然跨仓）。

- **同单同仓**：成品入库先按订单找**已在库**的仓位并复用（`WarehouseLocationService#binForOrder`）；
  一张入库单里同一订单只取一次仓位、多行共用（`InboundOrderService#postFinishedLines`）。
- **容量只约束新订单首件**：同单追加**不再看容量**（水位可显示 `12 / 10`）；新订单仍按水位最低且未满选仓，本区全满才顺延新建号。
- **同单并发串行**：按 `tenantId:orderId` 取 PG advisory 事务锁，后到的入库看到前者已提交的仓位 ⇒ 两个工人同时扫同一单不会分到两个仓。
- **重复件显式失败**：同一张唛 / 同一订单行重复入库 ⇒ 409 + 整笔回滚，不再「换下一个仓位重试」。
- **商家面**：仓位管理的水位状态新增「超容」（`在库件数 > 容量`），说明文案写明同单同仓。

判据：`WarehouseLocationServiceTest`（同单复用不看容量 / 首件走水位 / advisory 键）、`InboundStockDocumentTest`（两行同单只取一次仓位、重复件 409）、`WarehouseLocationAllocationRealDbTest`（真库：满仓复用 + 并发两事务同仓）、`WarehouseLocationMapperTest`（SQL 不带容量过滤 + advisory 锁）、前端 `WarehouseLocationWaterLevelBatch.test.tsx`（超容显示）；用例 WH-011。

### 工人端新增「库存修正」：手机 / 手持机按批次把余量改成实盘米数（2026-10-29，issue #8104）

用户逐字：「手机端还要增加一个库存修正的功能，apk程序也要同步增加这个功能，允许工人对某个批次的布匹进行修正」。

- **手机端（bmini `/b/` 工人工作台）新增「库存修正」行卡**：搜批次（批次号 / 货号 / 缸号 / 入库单号）→
  看系统余量 → 填实盘米数 + 选原因（数量记错了 / 破损报废 / 报工选错批次 / 其他）→ 二次确认 → 提交；
  回执给盘前 / 实盘 / 差异 / 盘后，三态分开说（已修正 / 与系统一致未写入 / 此前已记过账）。
- **APK（生意管家终端，商米手持机）同源即有**：APK 加载的就是同一份 `/b/` 页面 ⇒ 行卡随页面发布出现，
  **无需重新打包**（Android 壳只拦黄金策登录页与机台页）。
- **服务端复用按批次盘点的唯一写面**（`/api/worker/batch-stock/{batches,correction}`）：批次分录 + SKU 库存同一事务对齐，
  不新造第二套库存逻辑、不加迁移；实盘 == 系统余量 ⇒ **零写入**；幂等键 `clientRequestId`（重试 / 连点只记一笔）。
- **台账答得出「谁、为什么」**：批次分录 `operator` = 工人姓名、`note` 以「工人库存修正：姓名（工号），原因 …」开头
  （工人 session 原本会记成 `system` = 假账）。
- **菜单可设**：`WorkerPages` 闭词表新增 `stock` 并默认开启，商家后台「设置工人端菜单」可逐人关。
- 边界：不做盘点单（无单号 / 审批 / 打印）；一次提交只改一个批次；不新增批次来源 reason（工人修正沿用 `reason=stocktake`）。
- 判据：`WorkerBatchStockControllerTest` / `WorkerBatchStockServiceTest`（后端）、`worker-stock` / `worker-stock-page`（端侧）、
  入口可达 + 写入口台账 + 卡片对比度 / 纯文本 / 输入面台账（类级）。用例 = BM-056。

### 侧边栏三处正名：经营看板→经营概览、作业看板→作业单、省料看板→省料分析（2026-10-29，issue #8100）

用户 2026-10-29 裁定（issue #8086 四条裁定之四）：「**经营看板→经营概览**」「**作业看板→作业单**」「**省料看板→省料分析**」，三条一起改。

- **五处副本同批**：`frontend/admin-web/src/config/menu.ts`、`MenuController.MENU_TREE`、
  `AuthService.buildMenusByPermissions`、`menu_navigator.py`（`MENU_TREE` + `NAV_FEATURES`）、
  `rbac/manifest.json`（`menu_nodes` / `menus.*`，`readings.json` 重生成）—— 只改 label，**权限码一字未动**（零授权 delta）。
- **展示面跟随**：面包屑 `Header.tsx`（三条路由 + 兜底项）、页面 H1（`/dashboard`、`/production`、
  `/production/saving-board`，§15.2 面包屑与菜单同名）、官网能力地图 `capability-map.ts`（与后台菜单同源判据）。
- **旧名保留为搜索别名**：`keywords` 里留「经营看板 / 作业看板 / 生产看板 / 省料看板」⇒ ⌘K 按老叫法仍能搜到；
  `menu_navigator` 的 `NAV_FEATURES` 登记名写成「经营概览（原经营看板 / 经营数据）」并保留旧说法别名
  （判据 6b 要求说法与登记名有包含关系）。
- **路径不变**：`/dashboard`、`/production`、`/production/saving-board` 一字未改（旧深链不破）。
- 判据：三源同构守卫（label 逐字）、`test_menu_navigator.py`（含判据 9 红证锚点）、
  `test_agent_permission_parity.py`（工具→菜单节点登记表 + `AUTHORIZATION_CENSUS`）、前端 35 个用例文件（690 条）。

### 物流类型打通全链路：工人端、智能体、承运商候选（2026-10-29，issue #8071 / #8079 / #8080）
用户裁定「工人端要区分物流和快递，全链路都要区分」。上一轮只补了商家后台两个入口（#8070 / #8073），这一轮把剩下三条路补齐。

- **工人端发货**：`WorkerShipmentController` 采 `logisticsType`（白名单外的值 ⇒ 422，**缺席不拒绝**、与商家侧同口径）；
  工人真表单在 **bmini-app**（不是 worker-h5 —— 后者只是发货联预览/打印，`buildShipBody` 在生产代码里零调用点），
  补「物流类型」两个 chip（中文上屏、内部值不上屏），定位订单后按读面预选。**不传 ⇒ null ⇒ 落库行为逐字不变**（老客户端零变化）。
- **智能体发货工具**：`order_manage.update_logistics` 补 `logistics_type`（enum，可选；**没说就不猜**）。
  ⚠️ 关键：这条路打的不是 `PUT /logistics`，而是 Agent BFF `PATCH /api/admin/agent/orders/{id}`
  ⇒ 只改 Python 工具会**静默 no-op**（DTO 没字段、service 里写死 null），已同批补 Java 透传。
- **承运商候选按类型收敛**：`LOGISTICS_COMPANIES` 升成 `{name,type}[]`（7 家全保留，德邦快递仍是快递第一家），
  新增 `logisticsCompaniesFor(type)` / `switchCarrier()` 两个**唯一真值**函数 —— 选「快递」只列快递、
  选「物流专线」只列专线；切类型时自动校正已选承运商并给可见提示。客户档案/建单页是自由文本面，**只收敛候选、不改写已录值**。
- **术语与展示统一**：工人发货联与工人待发货列表的「物流方式」→「物流类型」（原来与商家的「物流方式」=发货方式撞词）；
  商家订单详情标签同样订正；会话物流卡补印类型（未采集不印，**不回退「快递」**）；
  `logistics_track.py` 不再把未采集的类型兜底成 `express`（旧形态正是「没采集也印快递」）。

判据：后端 6 条（工人带值落库 / 不传不覆盖 / 白名单 422 / Agent 透传正反）、bmini 表单与 payload、
worker-h5 纯函数、承运商 4 条 × 两处入口 + 类级单一真值守卫、会话卡「未采集不印」负控。


### 手持标签机对齐小程序工人首页：/b/ 工人登录/菜单 + 商米内置打印 + 扫码进 /w/ 报工（2026-10-29，issue #8089）

用户 2026-10-29 选定：手持机完整对齐小程序工人首页（不是只做 /w/ 三件）；Windows 一体机登录页已 OK、不变。

- `/b/` 的工人登录（共用登录页「工人登录」tab）与 V1 工人首页（拍照入库 / 补打入库标签 / 拍照发货）
  直接复用到手持机；
- 工人 session 在 `/b/` 与 `/w/` 之间共享（同一 `X-Worker-Session-Id`）⇒ 扫完码进报工页不再二次登录；
- bmini 打印能力识别终端桥，入库 / 补打标签走商米内置打印机（浏览器 Web Bluetooth 原路径保留）；
- 终端默认页改为 `/b/` 工人首页，顶栏扫码把码带进 `/w/` 报工页；Windows 一体机串口/机台页不变。
- 判据：frontend/worker-h5/tests/worker-h5-api.test.mjs（/b/ ⇄ /w/ 会话共享）、
  frontend/bmini-app/tests/worker-session-share.test.ts、frontend/bmini-app/tests/inbound-print-channel.test.ts（终端打印桥）。

### 侧边栏信息架构第二轮：新增「基础资料」「质量」两组（2026-10-29，issue #8086）
- 背景：观星台侧边栏 28 个入口挤在 6 个组里，两类**不同角色的活**混在一起 —— 档案/交易条件
  （商品、客户、供应商、价格本）散落在客户服务/交易管理/供应链三个组里；质检与返工又和计划派单、
  计件工资同放「生产管理」。用户 2026-10-29 逐条裁定后重排：
  - 新组「**基础资料**」（商品管理 / 客户列表 / 供应商 / 价格本），位置 = 客户服务之后、交易管理之前；
  - 新组「**质量**」（质检记录 / 返工单），从生产管理拆出；
  - 客户服务收为 3 项、交易管理 2 项、生产管理 3 项、供应链 2 项；**总数仍 28 项**（8 组 24 项 + 4 个一级/独立项）。
- 变动范围：`menu.ts` / `MenuController` / `AuthService` / `menu_navigator`（第五份副本）/ `rbac/manifest.json`
  **五处逐字同批**（三源同构守卫按顶层布局序列比对，乱序即红）。
- ⚠️ **有意推翻两条旧裁定**（都是用户 2026-10-29 的明确改判）：2026-09-29「客户管理属于服务客户」
  （客户列表移出客户服务）、2026-10-06「商品管理作为一级项沉底」（商品管理进组 ⇒ 尾席位只剩企业基础设置）。
- ⚠️ 已知副作用（已登记 issue #8087）：`供应商` 与 `入库单` **同码** `inbound:view`，供应商前移后
  手机端「入库过账」面名的首个承载节点变成供应商 ⇒ 手机端面名顺序前移一位；拆码（`supplier:view`）后恢复。
- 本轮**不含**三处正名（经营看板→经营概览 / 作业看板→作业单 / 省料看板→省料分析）：改名牵引
  页面 H1 / 面包屑 / 40+ 用例，按「一次只动一处」拆成后续 PR。

### 侧边栏可访问性与「单成员组」修正：星标不再是链接的一部分、当前项带 aria-current、过滤后只剩一项的组不再画空壳标题（2026-10-29，issue #8085）
- 现场（审计 [docs/audit-2026-10/01-sidebar-ia-audit.md](docs/audit-2026-10/01-sidebar-ia-audit.md)）：
  ① 星标按钮是 `<a>` 的**子元素** ⇒ 无效 HTML，键盘会在链接里再落一次焦点、读屏把按钮读成链接名的一部分；
  全仓 `aria-current` 零使用（当前页对读屏用户不可知）；
  ② 权限过滤后组内只剩 1 项的「空壳组标题」出现在 4/8 个种子岗位上（operator 的「组织管理」、
  finance / sales 的「客户服务」「生产管理」、知识编辑的「客户服务」）；
  ③ 没有菜单节点的页面（`/approvals`、`/categories`、`/agent-workspace/sessions`）侧边栏**一项都不亮**。
- 改后：星标搬到链接的**兄弟**位置（`<a>` 内不再有交互元素）；当前项 `aria-current="page"`；
  过滤后的单成员组**按一级项渲染**（组名不再渲染、项仍可收藏、位置与 ⌘K 顺序不变）；
  非菜单页按「归属表」保留锚点 —— 有父级菜单项的（`/categories`）点亮该项，
  只有域清楚的（`/approvals`）提亮并自动展开该域分组（不去点亮语义不符的菜单项）。
- 判据：`Sidebar.test.tsx`（星标非后代 / aria-current / 提升契约）+ `menu-nav.test.ts`
  （8 岗位无单成员组、归属兜底、**每个后台静态路由至少一个锚点**的类级穷举）。
- 边界：**不**改视觉层次（#8031 的 14px/600 / 36px 行 / 无 chevron 一律不动）；不改菜单树与权限码 ⇒ 零授权 delta。

### 物流与快递分开记：行内快捷发货补「物流类型」（2026-10-29，issue #8070 / #8073）
- 现场：发货页 `/orders/[id]/ship` 早就有「物流类型：快递 / 物流·专线」，**行内快捷发货没有**
  ⇒ 商家在列表里点「发货」发出的单，`order_logistics.logistics_type` 一律落默认 `express` —— 走专线的单被记成快递。
- 改后：行内发货补同款单选（同词表 `LOGISTICS_TYPES`、同顺序：物流方式 → 物流类型 → 物流公司 → 运单号），
  默认值取订单已记的类型；选「无需物流」时**不带**该字段（服务端语义 = 不改）。
- 配套：订单**列表**接口此前不下发 `logisticsType`（只有详情有）⇒ 行内默认只能落「快递」。
  已给 `OrderListResponse` 补该字段（与详情同源同口径：`orders.logistics_type`，
  **不是** `order_logistics` —— 后者要发货后才有。零 SQL 改动：列表本就全列选取 + `BeanUtils` 映射）。
- ⚠️ **工人端仍未采集**（`WorkerShipmentController` 的 body 没有该字段）⇒ 工人从工人端发的单仍记成快递；
  已登记 issue #8071 待裁定是否纳入范围。
- 判据：行内发货 ⑦ 组 4 条（默认取订单值 / 非白名单回落 / 切专线 payload / 无需物流负控）；
  后端 `OrderServiceTest.getOrderPage_CarriesOrderLogisticsType`（取**线面 JSON**，未采集时键缺席）。
  契约侧：`ai-agent-service` 的响应契约快照**真栈重抓**（`captured_at` 落到 2026-10-29T14:19:17+08:00）。



### 多套订单的水洗唛按套连续排版（专属唛紧跟本套）（2026-10-29，issue #8074）
- 「打印任务卡」与「蓝牙无线打印」的出纸张序改为**按套聚合**：套序升序，每套先本套常规唛（部位序 × 开数）、
  再本套专属唛（余料带回 / 绑带）；同一套的纸不再被拆到两处。
- 顺带收口读面顺序带来的交叉：后端部位按 `position_name` 排序，多套同商品同色号时「第 1 套布 / 第 2 套布 /
  第 1 套纱 / 第 2 套纱」会交错进打印 —— 现在出纸清单不假设入参已按套连续。
- 纸面内容 / 张数 / 副标题一字未动（单套订单出纸与改前完全一致）。

### 空态台账收到 2 条 + 工人档案面板补失败面（2026-10-29，issue #8062 / #8063）
- **空态台账 9 → 2**：`knowledge` 三处（其中「暂无可用模板」是真缺陷：模板读失败只 toast ⇒ 印成「没有模板」）、
  `human-sessions`（失败面有但**无机器锚点**，只能靠豁免）、`chat/SessionInsight` 两处（`getHistory` 失败 ⇒ `messages=[]` ⇒「没读到」画成「没有」）、
  `chat/CustomerPanel` 逐条收口。保留 2 条并**写明理由**：`ProductDetail::暂无图片` 与 `ShipOrder::暂无商品` —— 数据随单据载荷下发、
  无独立读接口，不存在「读不到 vs 真是空」的分歧（源码各加注释，接入独立读接口时同批补锚删条目）。
- **工人档案面板**：读失败原本只 `toastRequestError`（失败画成空）；补 `worker-profiles-load-failed` + 重试，失败时不再印静态空态。
  连带清掉**第二本账**（`count-row-derived-scan` 的 `LEDGER` 1 → 0）—— 补了失败面后它不再是「从可能失败的读派生计数」。
- 判据：`table-emptytext` 台账 `TABLE_EMPTY_LEDGER = []` / FLOOR 0；`count-row-derived` `LEDGER = []`。

### 扫描器判据①「读失败被吞」清零（2026-10-29，issue #8066）
- 现场：`read-failure-empty-state-scan.mjs` 的判据① 在 main 上 **exit 1**，6 条未登记命中
  （订单详情工序清单 / 结算单 / 采购单供应商 / 报表质量成本 / 供应商未分配与应付），都是 `catch` 里清空读数 ⇒ 失败画成「没有数据」。
- 改后：6 处全部改成「显式错误态 + 常驻失败锚 + 只重发该读面」，判据① **0 条未登记、整条命令 exit 0**。
- ⚠️ **顺带发现一个「守卫没牙」的真问题**：判据① 与正向核 `FAILURE_ANCHORS` 此前**没有任何 vitest 判据**（守卫只接了 ③④⑤）
  ⇒ CLI 报 6 条未登记而 `npm test` 全绿，「锚被删」永无人报。本批补了 ⑫未登记即红 / ⑬正向核逐字可核 / ⑭判别力自证。
- 仍未做：该扫描器**未接进 CI 的 `test` 脚本**（重启条件 = 它进 package.json 的 test 链）。



### 表格骨架再接 6 个列表页（审批 / 返工 / 盘点 / 财务 / 库存流水 / 出库）（2026-10-29，issue #8056）
- 全站列表页的加载态从此统一：`loading && 列表为空` 时才出骨架，**有旧读数时刷新不替换表格**
  （#8048 踩过的回归：直出 `loading` 会让刷新把行按钮卸载，行内动作的焦点/交互判据超时）。
- 本批接入 9 张表（含同页双表）：审批单 8 列、返工单 14 列、盘点单 6 列、资金流水与应收对账各 9 列、
  库存流水 9 列与批次余量 8 列、出库单 9 列、成品库存 6 列。
- **有意不接**（形态不是表格，硬套会更糟）：`categories` 卡片树、`roles` 卡片网格、`price-books` 三列卡片、`reports` 统计卡。
- 判据：6 个页面测试各加「加载中渲染 table-skeleton、不出现裸『加载中』」，另有一条**闸门红证**（把闸门改回 `loading` ⇒ 红）。

### 详情面不再把「读失败」画成「不存在/暂无」（2026-10-29，issue #8057）
- 现场（审计 #8035 第 9 项，也是最后一项未核）：`CustomerDetail` 读失败只弹 toast、三处空态照印；
  `ProductDetail` / `EditProduct` 失败直接 `return null` **整页空白** + 静默跳回列表。
- 改后：六个详情面（客户 / 订单 / 发货 / 售后 / 商品详情 / 商品编辑）统一为「本页常驻失败锚 + 重试出口」，
  失败时**不再**印「不存在 / 已被删除 / 暂无X」；空态改说清「为什么空、去哪做」。
  `processing-orders/[id]/production` 核完**已达标**，未改。
- **台账归零**：`page-state-contract-ledger.json` 1 → 0（`FROZEN_ENTRY_MAX` 1 → 0）；
  `read-failure-empty-state-scan.mjs` 的 `EMPTY_STATE_LEDGER` 12 → 9（FLOOR 同步）。
- **类级固化**：新增判据 —— 凡渲染「不存在 / 已被删除」字面量的详情面，**必须有失败态锚点**（未登记即红）。
- 判据：修前 10 条红（`Tests 10 failed | 163 passed`）→ 修后 8 文件 199 例全绿。



### 表格骨架扩到 8 个高频列表页，且**刷新时不闪骨架**（2026-10-29，issue #8048）
- 现场（#8035 审计）：全站只有商品管理一页有骨架（#8036 才立），其余列表页是裸「加载中…」+ 空白表体。
- 改后：订单 / 客户 / 售后 / 入库单 / 发货单 / 员工 / 供应商 / 采购单 8 页改为**页面级三元**渲染 `TableSkeleton`，
  列数与真实表格人工对齐（订单 14 列、骨架同数）。
- ⚠️ **闸门**：骨架只在 `loading && 列表为空`（首次加载）时出现，**有旧读数时刷新不替换表格** ——
  照抄 `quality-inspections` / `saving-board` 的既有范式。不这么写会踩真回归：
  #8027 的焦点归位等的是「刷新结束再把焦点还给行按钮」，骨架把行按钮整块卸载 ⇒ 判据超时（CI 上真红过一次）。
- 判据：8 个页面测试各加「加载中渲染 table-skeleton、不出现裸『加载中』」；`orders-inline-ship` ⑥ 红→绿重放。

### 订单列表的勾选框是假动作，先移除（2026-10-29，issue #8052，用户裁定）
- 现场：每行有勾选框、表头有全选，但**全仓没有任何批量动作消费 `selectedIds`** ⇒ 能点但没用（违反 §31 P1 常驻面克制）。
- 改后：删掉选择列与 `selectedIds` / `onSelectChange` props；列数 15 → 14，表头 / 行 / 加载行 / 空态 `orders-empty` / 行内发货行 `ship-inline-row-*` 的 `colSpan` 一并收敛；骨架 `columns` 同步 15 → 14。
- **重启条件**：真需要批量能力时（商家要批量发货/批量打印），**连动作一起设计**再放回选择列，不要先把勾选框摆回去。
- 判据：整页零 checkbox + 列数/colSpan 一致；负控（注回勾选框）实测 5 条判据红。

### 审计里 9 处「未核实」核到底：改掉 3 处真缺口（2026-10-29，issue #8049）
- `finance`：收支汇总两表空态**不分读失败**（故障被画成空）⇒ 读失败改口「收支汇总没读到 —— 见上方失败提示」。
- `production/saving-board`：首屏在途时先印三处「无数据」⇒ 加 `pending` 闸门 + `saving-loading` 占位（有旧读数时刷新不替换）。
- `settings`：读失败只说「刷新可重试」，但**页面没有刷新入口** ⇒ 补常驻 `config-readiness-load-error` + `-retry`。
- **核完判定「不用改」的 4 处**（附行号证据）：`price-books` 失败锚早已存在且命名合规（审计结论已过期）、
  `outbound-orders` 两读面锚+重试齐备（另 2 处 `toast.error` 是写面校验）、`production/processing` 加载态已分块、
  `agent-workspace/sessions` 三态齐备。



### 列表页加载态有了统一骨架，商品管理先接入（2026-10-29，issue #8036）
- 现场：商品管理进入时表格区是**空白 + 「加载中...」**，看着像「这家店没有商品」（`acceptance/2026-10-24/.../08-products-list.png`）。
- 改后：新增通用原语 `ui/TableSkeleton`（行列可配、纯布局、零新依赖），商品列表加载分支改用它；**页面级三元**接入（不是给 `ui/Table` 加开关 —— 否则页面级断言会退化成「断言 mock」）。其它列表页本轮不接线，等审计表分批。
- 真机读数：接口延迟 4s 钉住加载态 ⇒ `table-skeleton` 在场、10 行、`textContent` 为空串、裸「加载中...」为 0；数据回来骨架消失。
- 判据：`tests/unit/components/TableSkeleton.test.tsx` + `tests/unit/pages/products.test.tsx`。

### 质检记录页加载期间不再是一片空白（2026-10-29，issue #8041）
- 现场：`quality-inspections` 的空态门与数据门都不覆盖「加载中」，卡片体只剩标题行。
- 改后：加载分支渲染既有 `<Loading size="sm" text="加载中…" />`；闸在「当前没有已加载流水」，刷新时已有数据仍显示表格。
- 判据：`tests/unit/pages/quality-inspections.test.tsx` ⑦（手控 promise 钉住加载帧）。

### 操作列全站收口为「1 主行动 + ⋯ 菜单」，并落类级密度扫描器（2026-10-29，issue #8038 / #8039）
- 现场（审计 #8035）：`products` 单行 **5 个**同级可点、`knowledge` **4 个**、`approvals`/`rework-orders`/`employees` 各 **3 个**；`orders` 已于 #8011 收口。
- 改后：新建共享原语 `ui/RowActions`（把 #8011 留在 `OrderTable` 的实现抽出，三处共用一份），
  上述 5 页全部收敛为 **1 主行动 + ⋯ 菜单**；危险动作（删除/下架/撤回/取消）保留原有二次确认。
- **类级固化**：`scripts/row-action-density-scan.mjs` + `row-action-density-ledger.json` + 守卫测试
  —— 未登记即红 / 只许缩短 / 债务不许放大 / 正向锚 5 面。收口过程中扫描器还扫出 2 处审计口径外的存量债
  （`WorkerProfilesPanel` 密度 5、`WarehouseLocationPanel` 密度 3），同批收口。**台账现为 0 条**，
  清零后不许再加条目：判据变红的唯一处置是用共享原语改页面。
- 真机读数：`knowledge` ⋯ 展开 3 项、`products` ⋯ 展开在视口内、`Escape` 收起。⚠️ 验这个菜单**别用 force click**：
  `products` 操作列需横滚才够得着，force click 会触发「滚动即关闭」得到假失败。

### 空态话术统一：说清「为什么空」和「去哪建」（2026-10-29，issue #8040）
- 现场（审计 #8035）：11 个页面是裸「暂无X」，不说为什么空、不说去哪建；同页还有两套口径（`outbound-orders`）。
- 改后：11 页空态全部区分「筛选下为空」与「还没有任何数据」，并给出下一步（新增/导入/换条件/放宽时间）；
  `finance` 四处、`notifications` 三个 tab 各说各的。顺带把 12 个页文件、17 处 ASCII `加载中...` 统一成 `加载中…`。
- 连带：`read-failure-empty-state-scan.mjs` 台账 **16 → 12**（改好的 4 条按「只许缩短」删除，FLOOR 同批下调）。
- 判据：24 个测试文件 / 377 例；`user-copy-scan.mjs` 扫 307 文件 · 7518 条候选 · **命中 0**。



### 侧栏页脚品牌做防御性布局加固（原报的遮挡实为 dev 覆盖层，不是产品缺陷）（2026-10-28，issue #8025）
- ⚠️ **本条订正了原定性**：截图里那颗圆形「N」是 **Next.js 开发工具的悬浮指示器**（`nextjs-portal`，只存在于 `next dev`），不是产品的「收起」按钮。真机几何读数：品牌块 `x=12..82.8`、收起按钮 `x=172..228`（相距 89px，不重叠），名称 `scrollWidth == clientWidth == 47`（未截断），`elementFromPoint(75,870)` 命中的就是品牌文字本身 ⇒ **真实浏览器里没有遮挡**。
- 改后（**保留，降级为防御性加固**）：品牌块 `min-w-0` + 名称 `truncate`、收起按钮 `shrink-0` —— 让页脚在「品牌名更长 / 窄侧栏」时不至于真被压垮；折叠逻辑、菜单结构、侧栏宽度、品牌文案逐字未动。
- 判据：`frontend/admin-web/tests/unit/components/Sidebar.test.tsx`（沿用既有 case_ids；可压缩性三处 + 文案负控）。jsdom 量不了真实重叠 ⇒ 真机读数由集成侧截图复核。

### 看板「含加工待发货」卡说清它是「待发货」的子集（2026-10-28，issue #8026）
- 现场：两张卡并排（下钻分别是 `status=待发货` 与 `category=含加工订单&status=待发货`），冒烟数据里两者都是 49 ⇒ 商家读成 `49 + 49 = 98`，多算一倍。
- 改后：该卡数字下方加一行 11px 副标题「其中」（`data-testid="pending-card-note"`）；**计数口径与下钻链接一字未改**，标题仍为「含加工待发货」（6 字，`#5881` 版式判据照旧绿）。
- 判据：`frontend/admin-web/tests/unit/pages/dashboard.test.tsx`（副标题在场 + 计数/href 逐字不变的负控）。

### 行内发货收起后焦点回到「发货」触发器（2026-10-28，issue #8027）
- 现场（#8024 登记的未做项）：提交成功 / `Escape` / 「取消」之后焦点落 `body`，连续录单要重新用鼠标找位置，键盘与读屏体验断掉。
- 改后：三条收起路径都把焦点还给该行的主行动按钮；**提交成功那条**要等 `loading` 结束才还（刷新期间行按钮被卸载，收起那一帧无可聚焦节点）；行被筛选移出则放弃，不抢别处焦点。
- 判据：`frontend/admin-web/tests/unit/pages/orders-inline-ship.test.tsx`（三条路径 + 换行负控；用 deferred promise 强制渲染「加载中…」帧，避免判据假绿）。

` 下累加。**

### 销售订单「待发货」行内直接发货 —— 列表即队列，连录运单号不跳页（2026-10-28，issue #8013）
- 现场：看板「待发货 49 单」，而每单发货都要「点行内『发货』→ 跳 `/orders/{id}/ship` 整页 → 填表 → 提交 → 回列表」= **49 次页面往返**，每次都要重新定位上一单在哪；商家实际是「连着录运单号」，不是「一单一趟出远门」。
- 改后：待发货行点「发货」就**在该行下方展开紧凑录入区**（物流方式 / 物流公司 / 运单号 / 发货人默认当前登录人），**不跳页、不用遮罩模态**；再点一次或 `Escape` 收起。提交成功 ⇒ 录入区收起、列表原地刷新（该行随服务端真值变「已发货」，或按当前筛选移出）；失败 ⇒ 保留输入 + **行内**错误（4xx 的服务端原文优先），行不消失、不弹独占式 toast。
- 写面：复用**既有**原子端点 `POST /api/admin/production/orders/{id}/ship`（#6983；单事务内记物流 + 流转 `shipped` + 建发货单，且认 `X-Client-Request-Id`）——**不新增后端接口、不改后端**；发货幂等键的生成口径抽到 `frontend/admin-web/src/lib/client-request-id.ts`（整页发货与行内发货共用一份，避免两处漂移）。
- 兜底：既有整页发货表单 `/orders/[id]/ship` **保留**，入口在行内「⋯」菜单的「去发货页」。
- 判据：`frontend/admin-web/tests/unit/pages/orders-inline-ship.test.tsx`（复用既有 case_ids）—— 点「发货」`router.push` **0 次** / 只提交一次且 body 含 `logisticsCompany`·`trackingNo`·`shippingMethod` / 空运单号只在**显式** `logistics` 时拦（`none` 直接提交）/ 失败保留输入与行内文案 / 「去发货页」仍可达。
- 边界：分页、筛选、接口契约、数据模型零变更。「批量勾选 + 同值批处理」有意不做（窗帘单每单运单号不同）。`PUT /api/admin/orders/{id}/logistics` 只写物流行、**不流转订单状态**，故不在本包射程 —— 若将来要用它做发货入口，必须先解决状态流转。

### 特殊选项里的「余料带回」只出一个名字，布/纱由订单行帘种决定（2026-10-28，issue #8007）
- 用户逐字：「特殊选项里的这两项要改，只需要展示**余料带回**即可，后面的 `-布` 和 `-纱` 应该是默认**跟随订单套行的帘种**来决定的，这样语义更清晰」「这个规则要**适用于全系统**」。
- 改后：**录入/展示**只出现 `余料带回`（下单页、改单弹窗、裁高配置面板、订单详情、加工单屏幕、打印、水洗唛、小程序端同一份口径）；**落库键**由该明细行的帘种派生（纱帘 ⇒ `余料带回-纱`，布帘/帘头/缺省 ⇒ `余料带回-布`）。切换帘体（布帘 ↔ 纱帘）时已勾的族成员**跟着换键**。
- 兼容：`特殊选项` 的 join key 注册表与历史数据**一字不动**；读侧（余料客户带走判定、裁高条件匹配）认语义名与两种派生键（条件里写 `余料带回` 会命中布/纱两种订单行）。
- 判据：`special-option-names.test.ts`（派生/展示收敛/类级「未登记即红」）· `OrderExtraOptions.test.tsx` · `craft-display.test.ts` · `CuttingHeightConfigPanel.test.tsx` · `OptionFamilyNamesTest` · `CuttingHeightCalculatorTest`（族匹配）。

### 机台主屏只印 16 格关键信息 —— 38 个字段一屏放不下（2026-10-28，关联 #7990）
- 实测（1024×738）：上一版把详情面**全部 38 个字段**铺上主屏 ⇒ `scrollHeight 852 > 738`，仍要滚动。
- 改后：主屏只印 **16 格**（既有 12 行原序 + 总褶数 / 每片褶数 / 特殊选项 / 加工费组合），其余字段仍由 `detailRows` 提供、在报工页可见；同时收紧行高与字号。
- 实测：`scrollHeight 738 = innerHeight`、`scrollWidth 1024 = innerWidth` ⇒ **1024×738 一屏不滚**（渲染真实载荷 + 线上同一份 `styles.css`）。
- 判据：`worker-h5-position-spec.test.mjs` ④ 改钉新契约（白名单 4 行必须上屏 / 8 个非白名单行不得上屏 / 缺值仍显式 `—`）。

### 销售订单列表行内操作收敛为「1 主行动 + ⋯ 菜单」，并清掉「不加急」噪声（2026-10-28，issue #8011）
- 现场（2026-10-24 真栈截图 `acceptance/2026-10-24/merchant-ui-smoke-t46/out/screenshots/14-orders-list.png`）：每行 4 个同级文字链（查看 / 备注 / 发货 / 处理退款），20 行/页 ⇒ 单屏约 80 个可点文本、没有主行动；「不加急」在每一行都印一遍；订单号 17 位纯数字、不可复制。
- 改后：行内收敛为 **1 个主行动按钮 + 1 个「⋯」菜单**，主行动按状态派生（待付款 → 收款 / 待发货 → 发货 / 已发货 → 确认收货 / 其它 → 无，其余动作收进菜单）；非加急行「加急」列渲染**空单元格**、加急行用醒目徽标；订单号旁加复制按钮。
- 判据：`frontend/admin-web/tests/unit/pages/orders-list-row-actions.test.tsx`（复用既有 case_ids）——「不加急」全表零出现 / 每行可点元素 ≤2 / 主行动按状态派生 / 复制按钮可达。
- 边界：分页、筛选、接口、数据模型零变更；退款与确认收货仍走原弹框闸门（菜单只换容器，不改行为与权限判定）。

### 一体机机台屏改成一屏：关键信息 + 参数 chips + 大字裁高值同屏（2026-10-28，关联 #7990）
- 用户逐字：「要一个屏幕把关键信息都放下」。改前详情屏只有「裁高计算器 ▶」入口，参数选择藏在第二屏、来回换屏。
- 改后：左侧 4 列关键信息（**宽 / 高 / 用料**放大），右侧 **内联参数 chips**（与计算器同一份勾选状态）+ 大字合计 +【完成】；计算器退为「明细 / 手改」入口，不再是必经路径。
- 手改（勾掉命中项）**即时改变大字值**，仍只影响本次显示与下发值（不写订单、不留痕）。
- 判据：`frontend/worker-h5/tests/worker-h5-machine-single-screen.test.mjs`（chips 内联 / 勾选即变值 / 三格放大标记 / 空态可读）。
- 未含：**自由勾选未命中的配置项**需要服务端新增 `options`（另一张单）；本版只支持勾掉/恢复已命中的项。

### 机台裁高：布帘单不再因「主帘缺省即布帘、不写帘种」而算不出裁高（2026-10-28，issue #7993）
- 现场：一体机扫水洗唛后订单详情正常，裁高区却报「缺少 position ⇒ 算不出裁剪高度」——**每一张布帘单都如此**。
- 根因：下单面按既定口径「主帘缺省即布帘 ⇒ 不写 `curtainType`」（issue #4521），而机台读面把空值当「缺部位」。
- 改后：读面按同一口径补回默认部位「布帘」（写回 `position_kind`，参与命中与下发）；**布料行不补**（卖布无部位语义，判据复用 `ProcessingOrderService#isFabricSaleLine`）；显式写的 `纱帘/帘头` 原样透传。
- 判据：`WorkerCuttingHeightDefaultPositionTest`（3 条：空值+成品帘 ⇒ 布帘且命中生效；空值+布料 ⇒ 仍报缺；显式纱帘零回归）。
- 边界：只改机台**读面**派生子，不改下单/写面、不回填既有库值。

### 一体机机台屏改回深底：标题与说明在浅底上几乎看不见的问题（2026-10-28，issue #7983）
- 现场（Windows 20H2 一体机、1024×768、Edge kiosk 全屏）：机台页 `/w/machine.html` 的「裁高计算（一体机）」「请扫水洗唛」在米白底上是浅色字，真机 CDP 实测对比度 **1.22:1**（正文要求 ≥4.5:1）⇒ 工人看不见标题。
- 归因：2026-10-18 主题对齐把全局 `--wh5-bg` 从深色改为米白，而机台屏 body 取的是**全局页面底**、文字色仍是机台的浅色 `--wh5-machine-ink`（`styles.css` 的机台 token 注释写明「机台仍是深底（车间反光/粉尘）」）。
- 改后：机台屏**自持** `var(--wh5-machine-bg)`（`#191f31`）深底，不再跟随工人端页面底；卡片 / 报工区 / 大字号裁高值口径不变。
- 判据：`frontend/worker-h5/tests/worker-h5-machine-screen-contrast.test.mjs` —— ① 解析 token 后算 WCAG 对比度 ≥4.5:1；② 类级守卫：机台屏底色不得引用 `--wh5-bg` / `--wh5-bg-end`；③ 判别力自证（修复态必过、打回 `--wh5-bg` 必红）。

### 扫水洗唛出库（issue #7762）
- **成品在库粒度改成「套 × 部位」**：一张水洗唛 = 一个仓位（V197：`finished_goods_stock` 增 `set_id/set_no/set_index/part_token_id/short_code`，在库唯一索引改为 `(tenant_id, set_id, order_item_id)`；V196 的订单行粒度保留 `set_id IS NULL` 兜底索引，存量行不丢）。
- **打包按部位码逐行入库**：`FinishedGoodsService#receiveOnPack` 枚举该订单的 `processing_order_sets × processing_set_part_tokens` ⇒ 5 套布帘 = 5 行 = 5 个仓位；没有部位码（布料单 / 未印码历史单）退回订单行粒度。
- **工人扫唛出库**：`GET /api/worker/stock/wash-label`（标签逐行 + `allowed/reason/bin_code`）+ `POST /api/worker/stock/finished-outbound`（在库行 `in_stock → shipped` + 成品出库单 `source=scan` 单行）；授权 = `production_work_logs` 里该加工单做过「打包」工序的工人，幂等 = 条件更新（重复提交 409，不重复扣减）。
- **报工页「成品出库」卡片**：扫码后显示服务端下发的标签行 + 「打印标签」（独立文档 `@page 50mm 70mm`，只印标签）+ 「出库」；不能出库时按钮 disabled 并显示服务端原因。
- **标签字段服务端唯一源**：订单编号 / 客户 / 下单日期 / 收货人 / 套数（第 N 套/共 M 套）/ 尺寸 / 开数 / 部位 / 主布货号 / 打包区域（= 仓位号）/ 短码；缺值行不渲染，无稳定来源的「项目名称 / 款式 / 安装工艺 / 扩展选项」不出现。
- 边界（照实登记）：二维码图形本单不渲染（worker-h5 无生成器，纸面印短码 + 服务端给 `/s/<短码>`），蓝牙标签机不接；打印载体 = 浏览器打印。



## [Unreleased]

### 撤掉客户侧 AI 记忆管理页：记忆默认生效，改为对话里「查看 / 清空我的记忆」（2027-01-02，issue #11079）

- 移除「生产设置 → AI 记忆」入口与 `/settings/memories` 页（含按用户 ID 查询、删除、记忆开关、统计读数展示）；能力地图不再宣传该入口。
- AI 长期记忆保持默认开启、静默生效；`memory_enabled` 与后端管理接口保留（平台 / 运维 / 合规应急），客户侧不再有页面开关。
- 新增对话式自助能力 `memory_manage`（`list` 查看 / `clear` 清空）：C 端顾客、B 端员工在对话里说「查看我的记忆」「清空我的记忆」即可；只作用于当前租户 + 本人 + 当前端，清空需用户明确确认（确认卡）。
- 判据：`backend/ai-agent-service/tests/test_tools_memory_manage.py`、`frontend/admin-web/tests/unit/pages/settings.test.tsx`、`frontend/admin-web/tests/unit/components/capability-map-memory-copy.test.ts`；评测用例 CH-059（C 端）/ HR-015（B 端）。

### 新增布料单恢复「整卷 / 散剪」售卖方式选择并按方式联动录入（2027-01-02，issue #11055）

- 新增订单页布料行恢复「售卖方式」单选（散剪 / 整卷；选项来自商品 `sellingMethods`，默认散剪，只支持整卷的商品默认整卷）。
- 散剪：只填数量（米）+ 单价；整卷：填卷数 + 每卷米数，数量 = 卷数 × 每卷米数（自动计算、只读）。
- 提交 payload 带对应 `sellingMethod`；整卷带卷数字段，散剪不带。改单回填并保留原售卖方式 / 卷数字段。
- 判据：`frontend/admin-web/tests/unit/pages/orders-new-roll-selling.test.tsx`、`frontend/admin-web/tests/unit/components/FabricRow.test.tsx`、`frontend/admin-web/tests/unit/pages/orders-new-edit.test.tsx`。

### 布料订单三张单据按布料特征重设计（2027-01-02，issue #11051）

- 整单商品行全部为布料行的订单（`processing_info.saleForm=布料`）切换布料版式；混合单与成品帘单不变。
- 面料单（outbound）：明细列 = 售卖方式 / 门幅货号 / 用料 / 批号 / 备注（不再有帘种 / 宽*高 / 工艺加工）；不再印套序、安装位置、特殊加工。
- 报价单：明细列 = 售卖方式 / 门幅货号 / 用料项目 / 用料数量 / 费用；用料项目叫「面料」，不印加工费 / 特殊加工 / 安装位置 / 特殊加工，套序改「第N项/共M项」。
- 销售单：明细列 = 售卖方式 / 货号 / 颜色 / 门幅 / 批号 / 数量 / 单价(元/米) / 金额（不再有帘种 / 尺寸 / 褶法）；不印加工项 / 加工费 / 水洗唛补充 / 安装小区；整卷行子行显示「整卷 N 卷 × L 米」。
- 整卷行的用料/用料数量带卷数补充（如 `140米（整卷 2 卷 × 70 米）`），卷长缺只报卷数。
- 打印字段配置：面料单字段集改为布料列（售卖方式 / 门幅货号 / 用料 / 批号 / 备注），报价单与销售单新增「售卖方式」字段，销售单新增「批号」字段。
- 判据：`frontend/admin-web/tests/unit/lib/fabric-order.test.ts`、`tests/unit/components/{ProcessingDoc,QuotationDoc,SalesDoc}.test.tsx`。

### 水洗唛用料只印主布用料（不再印总用料与额外用料）（2027-01-01，issue #11020）

- 水洗唛「用料」行只展示**主布用料**（快照 `processingMeters` = 主布行米数 / 基础 T）；不再展示含额外用料的总用料，也不在括号里追加「布带0.45米+绑带0.2米」等额外用料。
- 缺主布米数的存量单取额外用料快照的基础米数；仍缺则回落面料米数（无额外用料时二者同值）。系统打印与蓝牙直连两条通道同源（`washLabelMeters`）。
- 判据：`frontend/admin-web/tests/unit/lib/wash-label-content.test.ts`。

### 工人计件米类工序只按主布用料算（不再按含额外用料的总用料）（2027-01-01，issue #11026）

- 生成加工单时，米类工序（精裁 / 裁剪等）的应做数量 = **主布用料**（`processing_meters` = 主布行米数 / 基础 T），不再取含接高布带 / 绑带等额外用料的总面料米数（`fabric_meters`）；工人报工默认按剩余应做报工，计件工资随之只按主布用料计。
- 缺主布键的存量单才回落 `fabric_meters`；幅 / 套 / 卷 / 个口径不变。
- 判据：`backend/ai-agent-service/tests/test_production/test_operation_qty.py`、`test_routing.py`；`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingOrderServiceTest.java`；用例 PP-010。

### 应收对账的应收改取优惠后金额、实收改取客户成功收款流水合计（2026-12-28，issue #10778）

- 财务对账页「应收对账」的「应收」不再取订单金额（优惠前），改为**订单金额 − 优惠**（优惠后金额）；「实收」不再取订单 `actual_amount`（建单时的优惠后金额），改为该订单**成功收入流水合计**（`finance_transactions` `type=income ∧ status=success`），未收款为 0。差额 = 应收 − 实收 + 已退。
- 结果：优惠不再被算成「少收」，待付款单不再因 `actual_amount` 默认值显示「实收=应收、已对平」；「已退」仍只认成功退款流水。
- 同一口径同步到：导出 Excel（应收/实收两列）、收支汇总「待收款」卡、AI 财务工具真值模板 `finance.reconcile` / `finance.summary` 与 FN-003 用例断言；原模板差额方向写反（`实收-应收`）且按订单字段取数，已在同批订正。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/FinanceServiceTest.java`（优惠不算少收 / 实收只认成功收入流水 / 汇总待收款）、`backend/admin-api/src/test/java/com/migao/admin/service/FinanceReconciliationExportTest.java`（导出同口径）。

### 入库单「数量（米）」改名「入库米数（米）」，输入每卷米数自动带出米数（2026-12-19，issue #10171）

- `/inbound-orders/new` 明细列头与无障碍标签由「数量（米）」改为「入库米数（米）」，避免被读成卷数（截图里默认值 1 更易误会成 1 卷）。
- 只填「卷长(米/卷)」而卷数留空时，按 1 卷自动把每卷米数填入入库米数格（例：每卷米数 70 ⇒ 入库米数 70）；卷数已填仍按「卷数 × 每卷米数」；散剪 / 尾料仍可手改米数（卷数留空时米数格保持可编辑）。
- 判据：`frontend/admin-web/tests/unit/pages/inbound-orders-new.test.tsx`（issue #10171 自动填充用例 + 类级表头守卫）、`frontend/admin-web/tests/unit/lib/number-input-ledger.ts`（锚点同步）。

### 打印面板直接选打印机出纸：本机/远程分组 + 按单据记住上次配置（2026-12-19，issue #10157）

- 打印预览里新增「出纸位置」下拉：本机（这台电脑）组 = 系统打印 + 终端本机服务自动发现的本机打印机（不需要配对）；远程打印站组 = 已配对站点（带站点名，离线置灰仍列出）。主「打印」按钮按选中目标执行：本机 / 远程 → 直接静默出纸（不再弹系统对话框）；系统打印 → 原链路（销售单仍走 PDF）。
- 按「单据 + 纸型」记住上次出纸位置（本机 localStorage，切换即成为新默认）；联合打印逐张自动套用该单据自己的记忆，每张单据各记各的。
- 本机打印机自动发现：这台电脑的「生意管家终端」在运行，打印面板就自动列出本机打印机（终端本机服务只监听 127.0.0.1、不走服务器、不需要配对）；终端没开时本机只显示系统打印。远程打印站仍需配对一次。后端加 `POST /api/admin/print/local-pages` 生成本机一次性打印页（不绑定打印站，复用打印页渲染）。
- 记忆的出纸位置不可用（本机服务没开 / 远程站离线 / 打印机不存在）→ 回退本机默认（没有则系统打印）并提示，不静默换道；未装终端的门店行为不变（系统打印）。
- 判据：`print-destination.test.ts` / `local-print-agent.test.ts`（ST-025）、`PrintStationPicker.test.tsx`（ST-022）、`order-detail.test.tsx`（本机 + 远程 + 联合打印逐张按单据记忆）、`PrintStationJobServiceTest`（本机打印页 token 复用打印页）。终端本机打印服务在终端仓另提（契约：`GET /printers`、`POST /print`）。

### 销售单打印改走 PDF 通道（241×140 两联针式纸）：去掉 Chrome 页眉页脚，不再按 A4 排版（2026-12-15，issue #9864）

- 用户 2026-12-15 10:53 +08 裁定逐字「选选择B，另外，格式不对指的是销售单不是打印A4，而是那种两联针式打印机」。
- 原因：新版 Chrome（158 本机实测）下 `@page { margin: 0 }` 已压不住浏览器页眉页脚（左上日期 / 左下订单 URL / 右下 1/1），网页打印还会被按 A4 排版；打印 PDF 时 Chrome 打印预览的页眉页脚默认关闭，且纸张尺寸来自 PDF 本身（241×140mm）。
- 改后：销售单「打印」/ 联合打印「打印这一张」不再调 `window.print()` —— 把预览纸框（同一个 `SalesDoc`）按 3 倍放大截成图，生成 241×140mm 单页 PDF（图片铺满整页、`/DCTDecode`），在新标签页打开 PDF，点右上角打印即可（指引文案不称「打印成功」）；弹窗被拦截/被关掉时自动改下载 PDF 并 toast 提示；打印流水照记。
- 范围：只有销售单改通道；报价单 / 加工单 / 水洗唛仍在既有 HTML 打印通道，行为不变。`SalesDoc` 的 HTML 打印死代码（`@page` / `@media print` / portal）已清理，预览纸面与 `data-print-paper` 保留。
- 判据：`pdf-print.test.ts`（MediaBox = 683.15×396.85pt / 页数 1 / 图片对象 / xref 自洽）、`order-detail.test.tsx`（sales 不调 `window.print`、开新窗 / 拦截降级下载 / 其它 target 仍走 `window.print`）、`test_sales_print_pdf_channel.py` + 既有打印守卫同步（销售单移出 HTML 打印登记表，仍受纸面判据 / 新 PDF 守卫约束）。
- 未核实（真机待确认）：针式机 180dpi 的打印分辨率、驱动里是否需要登记 241×140 自定义纸型、PDF 打印后的实际对齐与「用户实际按哪半张打」需现场核对。

### 工人端菜单去掉「每工人最多 3 项」上限：可自由勾选任意组合（2026-12-15，issue #9860）

- 用户 2026-12-15 10:19 截图「设置工人端菜单」的黄色提示「已按上限 3 项收窄：基础菜单只留 报工、计件工资报表，取消 裁高计算器」并逐字裁定「不能有3项限制，改掉」。
- 现在选「质检」「返工记录」这类能力页**不再挤掉基础页**（勾能力页只增删该键），默认 9 页 + 2 个能力页**全 11 项可选可提交**；「默认页面」在能力页勾着时也恢复全部默认页。
- 上限相关提示与计数一并移除（「已按上限 N 项收窄」「已选 N 项（上限 N 项）」），不再有「超过 N 项保存会被拒绝」文案；后端校验不再限项数、页面目录不再下发 `max_pages_per_worker`。岗位默认菜单仍会带出常用几项，但只是默认值、可随意增删。闭词表 / 重复键 / 至少留一个页面 / 工人端菜单只决定入口显隐不是权限等既有口径不变。
- 判据：`WorkerPagesTest`（4 项与全 11 项通过校验 + 上限常量不得复活）、`WorkerAdminServiceTest`（4 项建号/微调成功）、`WorkerPageCatalogControllerTest`（不再下发 `max_pages_per_worker`）、`worker-pages.test.ts` 与 `WorkerProfilesPanel.test.tsx`（勾能力页不丢基础页、全 11 项可保存、默认页恢复全量）。

### 工序去掉顺序：工艺路线 = 无序工序集合，适用条件不再选「插在哪道工序之后」（2026-12-14，issue #9851）

- 用户 2026-12-14 附两张截图（工艺路线有序主线 + 适用条件「插在哪道工序之后」）逐字：「移除所有涉及工序顺序的功能，我们的系统不需要控制工序顺序」「要简化工序的设计，现在过于复杂」。
- **配置面**：工艺路线不再显示道号、不再有上移 / 下移，文案改为「一组工序」；适用条件只保留「做 / 不做」，不再有插入锚点与优先级（旧客户端传来的 `after_operation` / `priority` 被忽略）。
- **生成口径**：路线按工序集合展开；规则 `remove` 去掉、`insert` 加上，同一工序同时命中时 `insert` 生效，与规则次序 / 路线数组顺序无关。工序实例不再生成/展示 `seq`，也不再按 `seq` 推断「下一道」。
- **报工**：未绑定工人遇到多道待做工序时必须显式选一道（`only` 仅用于唯一待做）；报工回执携带 `next_alternatives` 供工人选；绑定工人语义不变。卡点等待时长改从工序实例创建时刻起算，不再引用「上道」。
- 判据：`ProcessingOrderServiceTest`（规则顺序无关 / insert 胜 remove / 缺工序仍 fail-closed）、`ProductionScanServiceTest`、`ProductionScanCompleteServiceTest`、`ProductionStuckPointServiceTest`、`production-routings.test.tsx`、`worker-h5-scan-complete.test.mjs`、`worker-report-page.test.tsx`。
### 建品 / 建单图片识别改为「先选图、点生成再识别」，改补充说明无需重传图片（2026-12-15，issue #9856）

- 用户 2026-12-15 反馈：建品页「新增商品」与建单页「商品信息」标题行的图片入口选图即自动识别 / 解读，
  改「补充一句」后要重新选图上传。
- 现在「拍照 / 上传图片」只上传并保留草稿缩略图；新增「生成」按钮（建品页在「重置」左侧）才带着
  草稿图 + 补充文字调 `interpret`。改补充说明后再点「生成」复用已上传图片（**0 次重新上传**）；
  换图会作废旧结果卡，上传失败保留可重试提示。识别结果仍只出候选卡，点「一键填入」才进表单，全程不落库。
- 判据：`ImageRecognizeButton.test.tsx`（选图不自动生成 / 点生成才识别 / 改字复用不重传 / 换图作废旧卡 /
  无图禁用 / 上传失败）、`products-new-recognize-entry.test.tsx`（生成在重置左侧 + 两段式流程）、
  `orders-new-image-lines.test.tsx` 与 `orders-new-layout.test.tsx`（订单侧同形态）、
  下单页 characterization golden 同批重录（diff 只有按钮文案与新增「生成」按钮）。

### 工序设置的「单位」真正决定应做数量口径（2026-12-14，issue #9849）

- 用户反馈「计件工资涉及钱，不能算错」：工序设置抽屉里的「单位」此前只落库/显示（工人端「应做 N 米」「元/米」），
  算料请求只带工序名，ai-agent 按代码里的静态目录单位算数量 ⇒ 把「车被」从米改成套后，界面按套显示、数量仍按米数算，工资直接算错。
- 现在算料请求按工序带**库内单位**（`unit_by_operation`，旧调用方缺省仍回落目录保持兼容）；ai-agent 对引擎目录内工序
  按传入单位选数量口径（米→用料米数、折→褶数、孔→孔数、幅→幅数、套→套数、卷→卷数），目录外工序仍保留 #6117 的兜底 1 告警口径。
- 新增/修改工序时校验单位白名单（米/折/幅/孔/套/卷/个/件，与引擎数量口径同集），其它值 422 拒绝、不落库；
  新单 / 重新实例化生效，已生成单的实例快照与历史报工不变。
- 判据：`backend/ai-agent-service/tests/test_production/test_operation_qty.py`（单位覆盖 / 未知单位 / 目录外工序）、
  `backend/admin-api/.../ProcessingPositionPayloadBuilderTest` 与 `ProcessingOrderServiceTest`（请求携带库内单位）、
  `ProductionOperationCommandServiceTest`（单位白名单）、`tests/unit_ci_workflows/test_production_catalog_seed.py`（跨端同源守卫）。

### 删除工序后它的价目行列一并清掉，不再残留在「未分组」里（2026-12-14，issue #9826）

- 修前两条路径叠加：① 价目矩阵行在去部位化后 `position='通用'`，删除时按「部位」查变体名解析落空；② 一键删除在工序行软删（CAS）**之后**才取命中格，此时工序库已查不到它 ⇒ 摘格与级联软删都删 0 行，工序删了、价目行还在，前端因拿不到分组元数据把它渲染成「未分组」。
- 现在读写两侧共用同一份「矩阵行 → 变体名」解析（「通用」回落取价同一行 = 布帘变体），且命中格在抢删除权**之前**取；删除会真实地把命中格设为「不做」（价清空）并级联软删，`detached_positions` / `deleted_positions` 如实报数。直接 `DELETE`（不传一键）时矩阵格仍是硬护栏。
- 判据：`ProductionOperationDeleteGuardTest` 的三条 `#9826` 用例（真实 `通用` 形态摘格 + 级联软删、CAS 之后目录消失仍能命中、非一键路径仍 422）；改前两条红（命中 0 格）。**存量**：已经被删过、价目行残留的数据不会被自动清掉，需按 PR body 的盘点 SQL 人工确认后清理（不盲删）。

### 微信客服接通 AI 自动回复：C 端智能客服「AI 主力、人工兜底」（2026-11-28，issue #9302）

- **形态**（用户 2026-11-28 裁定，逐字：「C 端也不叫米宝了，C 端现在**不提供 agent 形态，只提供技术能力**，直接叫**智能客服**」/「A，**大部分客服工作都要由我们的智能客服完成，只有 AI 搞不定的事情才转人工**」）：C 端 = **智能客服 = 通道（微信客服）+ 判定 + 回复**，**没有 agent 形态**（无 persona 人设 / 开场白 / 悬浮助手 / 独立聊天面板）；C 端对话内核（`agent_type="xiaobu"`，工具集原样保留）**降级为内核**，只被通道内部调用产文。
- **补上唯一缺的一环**：此前 `KfDecisionService` 会判 `AI_REPLY`，但**全仓没有消费者** ⇒ 客户在微信客服里发消息永远等不到回复。现在 `KfSyncWorker` 在同一轮里跑 `KfAiReplyLoop`：`AI_REPLY` ⇒ 调 ai-agent 新内部端点 `POST /api/internal/kf/reply`（内核产**一条**客户可见正文）⇒ `KfSendService.enqueueReply` 入 `kf_outbox`（预算 / 48h 窗口 / `msgid` 幂等 / 2048 字节上限全复用，不绕开）。
- **三条闸门**（依据：48h 内 ≤5 条 + 单条 ≤2048 字节 ⇒ 每条自动回复都是稀缺资源）：① 只读工具必需，但**全部服务端串行、只发一条最终答复**，禁止「正在查询…/稍等」这类中间气泡；② **写工具不上通道**（建单/改单/退款/发券/改价一律转人工；微信客服是异步通道、无可靠二次确认 UI，与 B 端 order 域只读 #5247 同口径）；③ **数值只能来自工具**（0 次工具调用却报金额 ⇒ 转人工，不许模型编价格/库存/运费）。配套上限：一次入站至多 1 条、单轮工具调用 ≤3、总超时 ≤8s。
- **fail-closed**：生成失败 / 超时 / 空正文 / 中间过程话术 / 无权承诺（「已为您转接」「已通知人工」）/ 无工具支撑的金额 / 预算耗尽 ⇒ **0 条 outbox** + 转人工（`ESCALATE_HUMAN`）；绝不发半成品或空话。
- **同批修两个对抗「AI 主力」的现存缺陷**：① `KfDecisionService` 的 `HUMAN_WORDS` 里「客服」**单独出现就升级**（「客服你好」「你们客服在吗」「客服电话多少」全被判要人工）⇒ 改成「`人工`/`真人` 单独出现 + 动作词（找/要/叫/联系/转/需要/请）+ 对象词（人工/真人/客服）」的组合判据，风险词（投诉/退款/赔偿/起诉/律师/曝光/差评）**逐字未动**；② 发送预算窗口**不随客户新消息重置**（整个会话总共 5 条、聊到第 6 句 AI 再也发不出去，而工作台提示早就写着「客户下条消息后可重新计算」）⇒ 客户新消息落库后重置窗口（`used=0` / `window_start=NOW()`），**上限仍是每条客户消息 ≤5 条**（`used < 5` 与 `ck_kf_send_budget_used` 护栏保留；重复消息不重置，防重放白送额度）。
- **判据**：`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfAiReplyLoopTest.java`（outbox 恰 1 条 / 失败 0 条 + 转人工 / 无权承诺 / 中间过程 / 无工具支撑金额 ⇒ 转人工）、`KfReplyClientTest.java`（fail-closed 解析）、`KfDecisionServiceTest.java`（客服单独出现不升级 / 明确索取必升级 / 风险词集合逐字未变）、`KfSessionIngestServiceTest.java` + `KfSendBudgetMapperTest.java`（入站重置 / 重放不重置 / 上限未放宽）、`KfSyncWorkerTest.java`（接线 / 重复不触发 / 一跳抛错不阻塞游标）、`backend/ai-agent-service/tests/test_kf_reply.py`（内核错误 / 空正文 / 工具调用 >3 / 超时 ⇒ 判不可用；中间过程丢弃）。红证读数见 PR body。
- **不变**：判定顺序与阈值（#9185/#9196）、`KfJudgeClient` 的 fail-open、AI 侧仍**没有** `human_handoff` 工具（2026-09-19 裁定）、5 条/48h 预算上限、`.github/cases/**`。
- **未固化（照实）**：回复质量不设 LLM 判据（用确定性代理）、多轮上下文未取、崩溃窗口内「已落库未回复」不自动重放、「每条客户消息 5 条」需一次真机验证、「5 条/48h 对 AI 主力够不够」待产品确认。

### 微信客服：工作台看得见渠道、发送状态与 48h 余量（2026-11-25，issue #9202）

- 在线接待工作台的会话列表：微信客服来源的会话多一行状态 —— 「微信客服」标识 + 最新一条发送状态（待发送 / 发送中 / 已接收 / 发送失败 / 状态未知）+ `额度 2/5`；普通人工会话**不出现**任何微信客服标识（服务端不给 `channel` 就不画，不兜底默认渠道）。
- 48 小时 5 条额度用尽时，输入框直接禁用并说明「客户下条消息后可重新计算」，不让坐席写完一大段才看到发送失败。
- 判据：`frontend/admin-web/tests/unit/pages/human-sessions-kf.test.tsx`（用例 KF-029）。


### 微信客服：客户发的图片/语音/文件会归档，失败不影响消息可见（2026-11-25，issue #9200）

- 客户发媒体消息时，同步链路按 `media_id` 下载并归档到 `${WECHAT_KF_MEDIA_DIR:-uploads/kf-media}/<租户>/`，`kf_media` 记 mime / 字节数 / 归档路径；会话里仍保留 `[图片]` 等文本占位，两者并存。
- **消息优先**：下载 / 落盘失败只留日志并照常推进同步游标 —— 不会因为一张图片存不下就让客户消息卡在重放里。
- `media_id` 来自回调 JSON，按白名单净化后才拼路径（`../` 无法逃出归档根）；重复投递按 `(direction, media_id)` 唯一约束不产生重复行。
- 语音本单**保留原格式**（AMR 不转 wav：ffmpeg 属真机阶段，见 #9194 子项 3）。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfMediaServiceTest.java`、`WechatKfMediaTest.java`、`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfSyncWorkerTest.java`（用例 KF-028）。
### 微信客服：判定接入语义层（规则优先 + 800ms 超时回退），高风险不再只靠关键词（2026-11-25，issue #9196）

- `/api/internal/kf/decide` 在规则未命中时调 ai-agent 的 `POST /api/internal/kf/judge`（温度 0，返回 intent / risk / emotion / confidence / escalate）；升级仍取并集 —— 人工词 / 风险词命中先短路且**不发起**模型调用，语义判定要升级则升级。
- 判定读超时默认 **800ms**（`WECHAT_KF_JUDGE_TIMEOUT_MS` 可配）；超时 / 异常 / 响应不可解析 ⇒ **回退规则结论**，接口仍返回 200 —— 判定服务故障不会让客户收不到回复。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfDecisionServiceTest.java`、`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfJudgeClientTest.java`、`backend/ai-agent-service/tests/test_kf_judge.py`（用例 KF-025）。
### 微信客服：工作台能看到渠道 / 发送状态 / 48h 余量，结束人工会话自动关微信侧（2026-11-25，issue #9198）

- 工作台人工会话列表：微信客服来源的会话带 `channel=wechat_kf`、最新一条发送状态（pending / sending / accepted / failed / unknown）与 48h 五条预算的已用/上限；普通人工会话字段不变（不伪造渠道标识）。装饰失败不影响列表返回。
- 结束人工会话 ⇒ 自动联动 `trans(4)` 并关闭当前段（走既有 `SessionEndedEvent`，不再需要人工调内部接口）；只对人工中的段生效，联动失败只留日志、不回滚已结束的主流程。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfSessionStatusProviderTest.java`（KF-026）、`backend/admin-api/src/test/java/com/migao/admin/service/kf/KfSessionEndListenerTest.java`（KF-027）。


### 商品门幅清单落库并可回读；建品接口对非 0 库存改为 422 显式拒绝（2026-11-22，issue #9005 / #9006）

- **门幅（`doorWidths`）落库（#9005，P1）**：`products` 新增 `door_widths JSONB`（迁移 V214）+ 实体 / DTO / 响应映射。
  改前：`POST /api/admin/products` 带 `doorWidths:["2.8","3.2"]` ⇒ **200 创建成功**，但该列不存在、
  `GET /{id}` **读不回来**（生产只读 SQL 实测 `column "door_widths" does not exist`；响应里的门幅是从 SKU 派生的，
  没有 SKU 时派生不出任何东西）。改后：建品 / 改品都落库，`GET` 回读逐字一致。
  ⚠️ **有 SKU 时读面仍以 `product_skus.door_width` 派生值为准** —— 门幅是 SKU 组合维度（用户裁定 2026-09-21），
  本列只承载「还没有 SKU 时」的同一份声明，不替换派生口径、也不作为下单/算料权威。
  存量回填：只填**空数组**行（从既有 SKU 去重聚合），已有值一律不覆盖；回滚 = `ALTER TABLE products DROP COLUMN IF EXISTS door_widths`。
- **建品库存（`stock`）改为显式拒绝（#9006，P2）**：库存口径**不变**（#7597 / 用户裁定 2026-10-24：只由真实单据产生），
  变的是**失败可见性** —— 改前带 `stock:100` ⇒ 200 且落 0（静默偏差），改后**非 0 ⇒ 422** + 可行动文案（去入库单过账）；
  不传 / 传 0 照常（落库值本来就是 0）。**改品**的 `stock` 仍是合法绝对调整写面，未受影响。
- 判据：`ProductDoorWidthsRoundTripRealDbTest`（真库往返 + V214 回填幂等）、`ProductDoorWidthsMigrationTest`（列/映射/回滚契约）、
  `ProductCreateRequestFieldPersistenceMetaGuardTest`（类级元守卫：入参 DTO 字段无落点即红）、
  `ProductCreateStockIgnoredTest`（422 语义 + `skus[].stock` 仍忽略）。

### 商品颜色入参字段名不合法 ⇒ 422 并点名 `colorName`（不再是 500「服务器内部错误」）（2026-11-22，issue #9012）

- **病（生产实抓，requestId `req_809f888b9ae44438`，tenant 1）**：`POST /api/admin/products` 传
  `colors:[{"name":"米白","code":"#F5F5DC"}]`（字段名猜错，正确是 `colorName` / `mainColorHex`）⇒
  Jackson `FAIL_ON_UNKNOWN_PROPERTIES=false` **静默丢弃**未知字段 ⇒ `colorName` 为 null ⇒ service 照常 insert ⇒
  `null value in column "color_name" of relation "product_colors" violates not-null constraint` ⇒
  HTTP **500**「服务器内部错误」—— 商家既看不到「哪个字段错了」，也无从自救。
- **改后**：① **颜色名称准入**落在建品 / 改品 / Excel 导入 / Agent 四条写颜色路径的**唯一收口**
  （与 #6302 的文本长度准入同一位置）⇒ 缺 `colorName`（含只有空白）**422** + 中文文案**点名 `colorName`**，
  且在写 `product_colors` **之前**拒绝（不是撞库后回滚）；② 全局异常处理器把**非空约束违例**
  （`SQLState 23502`）也归口 **422「参数不合法」+ requestId**（响应体与日志都不带列名 / 表名）——
  兜住同族（其它表、其它漏校验字段）的 500 冒充；唯一约束违例仍保持既有 5xx 契约
  （`MerchantShipmentAtomicityTest` 不受影响）。

### 加工单号改为「库内当日最大号取号 + 撞号换号重试」，撞号不再谎报「已生成」（2026-11-22，issue #9021）

- **改前（集群 P0-5）**：`ProcessingOrderService` 用**进程内** `AtomicInteger`（`ThreadLocalRandom` 随机起点）
  发号，取号与占号分成两条语句；撞 `uk_processing_orders_no` 时 `DuplicateKeyException` 被一律翻成
  「加工单已生成（并发操作）」—— 而单子其实**没落库** ⇒ 运营以为已派出、不再重试，订单永远没有作业单（静默漏单）。
- **改后形态**：与入库/出库单号**同一范式** —— 起点 = 库内当日最大号 + 1（不依赖进程内状态，跨副本/重启一致），
  用一条 `INSERT … ON CONFLICT DO NOTHING` 原子占号；0 行 ⇒ 换候选重试（上限 20，同族口径），耗尽显式 409。
- **诊断修正**：只有**确实查到**该订单已有活跃加工单时才报「已生成」（并带出真实单号）；取号冲突耗尽报
  `PROCESSING_ORDER_NO_CONFLICT` +「加工单号生成冲突，请重试（requestId=…）」，可追踪、可行动。
- **不改**：加工单业务字段、派单/状态机流程、扣批次与工序实例化的时序。
- 判据：`ProcessingOrderServiceTest`（P0-5 四条：换号重试并落库 / 耗尽文案 / 双线程并发 / 库内最大号起点）+
  `ProcessingOrderNoConflictRealDbTest`（真库：`ON CONFLICT` 0 行、JSONB 快照、活跃单唯一键冲突）。

### 生产域 cytda.com：官网导航 / canonical / sitemap / 域名分流按构建期域名生成（2026-11-21，issue #8941）

- **生产验收（P0-3 / P1-1）**：同一份 admin-web 产物部署到测试域 `migaozn.com` 与生产域 `cytda.com`，但有 5 处把测试域写死 ⇒ 生产环境三件静默错事：官网「商家登录」把用户送去 `merchant.migaozn.com`；canonical / og:image / sitemap 把生产页登记成测试域；`merchant.cytda.com/` 不跳登录页、`cytda.com/dashboard` 不跳商家域（`src/proxy.ts` 的 host 分支不认识生产域，未知域直接放行）。
- **改后**：站点域名只有一个构建期来源 `NEXT_PUBLIC_SITE_DOMAIN`（缺省 `migaozn.com`），驱动 www→裸域 301、proxy 三面分流（apex / www / merchant）、`metadataBase`、官网两处「商家登录」、`/sitemap.xml` 与 `/robots.txt`；抓取指引由 `public/` 静态文件改为 `src/app/sitemap.ts` / `src/app/robots.ts`（`public/` 不参与构建期替换）。未知域仍放行（本地开发 / 预览语义不变）。
- **缺省值下与改前一致**：不传 env 时全部落点仍是 `migaozn.com` / `www.migaozn.com` / `merchant.migaozn.com`；产物内容等价（sitemap 5 条 loc、robots 的 Disallow 列表逐条不变；差异只有 robots 的 `User-agent` 大小写与两处说明性注释——均非抓取语义）。
- **部署口径**：生产构建传 `NEXT_PUBLIC_SITE_DOMAIN=cytda.com`；`deploy/swas/deploy.sh` 已按 `MIGAO_PUBLIC_DOMAIN` 派生同一条 `--build-arg`（测试环境不传 ⇒ 与改前逐字相同）。
- 判据：`frontend/admin-web/tests/unit/pages/site-domain.test.ts`（缺省 / 生产两态 + 类级元守卫）、`frontend/admin-web/tests/unit/pages/corporate-metadata-single-source.test.ts`（route 形式内容等价）、`frontend/admin-web/tests/unit/components/CorporateNav.test.tsx`（桌面 + 移动）、`tests/unit_ci_workflows/test_prod_domain_rendering.py`（构建期接线 + 3 条注入式红证）。

### 商品详情页重排：商品信息 / 批次与库存两个整体不穿插、不重复（2026-11-20，issue #8934）

- 用户 2026-11-20 逐字：「商品信息展示作为一个整体展示。商品批次余量、商品批次盘点、剩余量分布、库存对账，
  也重新整理后作为一个整体展示。两个整体不要穿插展示。展示要有条理，要有层级逻辑」「信息不要重复展示，注意简洁明了」。
- **两个整体**：商品详情页改为两张区域卡 ——「商品信息」（基本信息 / 商品属性 / 销售信息 / 商品颜色 / 商品描述 /
  商品图片）与「批次与库存」（库存概览 / 批次余量 / 按批次盘点 / 剩余量分布 / 库存对账）；批次账不再插在
  商品属性与销售信息之间。
- **层级与去重**：区域标题 h2、子块标题 h3；商品级库存总量 / 库存扣减方式 / 库存预警阈值只在库存概览出现一次，
  批次四块的说明收成一句，不再逐块重复口径。
- **零口径改动**：接口、字段、读写与盘点提交语义不变；SKU 行内改价、空态 / 失败态照旧。
- 判据：`frontend/admin-web/tests/unit/pages/product-detail-regions.test.tsx`、
  `tests/e2e/specs/products/product-detail-regions.spec.ts`（用例 UI-154）。

### 首次登录弹出功能使用引导：「关闭」仅本次、「不再提醒」后不再自动弹出（2026-11-19，issue #8925）

- 登录成功后的首个业务页弹出引导，提供「关闭」「不再提醒」两个操作；「关闭」只在本次浏览器会话生效
  （下次登录仍会弹出），「不再提醒」按用户持久化（重登 / 刷新都不再自动弹出，换浏览器或设备不同步）。
- 引导里的功能地图按当前岗位权限从 `config/menu.ts` 派生（与侧边栏同一套过滤），无权限的模块不出现，
  不另抄一份菜单；「先看经营报表」「问米宝」两块也按权限 / 能力位显示。
- 判据：`frontend/admin-web/tests/unit/lib/feature-guide.test.ts`、`tests/unit/components/FeatureGuide.test.tsx`、
  `tests/unit/store/auth.test.ts`、`tests/e2e/specs/onboarding/feature-guide.spec.ts`（用例 UI-153）。

### 收款码 / 角色两处「先查后插」改成幂等写：并发保存不再 500，也不会写出第二条（2026-11-03，issue #7255）

- **改前**：`PUT /settings/payment-qrcodes/{type}` 与「新建角色」都是「先查有没有 → 没有就插」。
  两个人几乎同时点时两边都判「没有」⇒ 都插 ⇒ 第二个撞唯一键，**用户看到「服务器内部错误」**；
  表上要是没有唯一键更糟（静默写出第二行，读侧 `selectOne` 同样 500）。
- **改后**：收款码按 `(企业, 收款类型)` **一条原子 upsert**（有则更新、无则插入，返回的就是那一行）；
  新建角色改成**条件插入 + 具名 422**（并发败者拿到「角色代码已存在」，与串行时逐字一致，不是 500）。
  两者都不靠重试循环，也不改任何接口签名。
- **数据库侧**（V206，可重复执行）：把两处唯一键 ensure 成**不依赖归档链**的保证 —— 收款码的部分唯一索引
  早在 V48（存量库已有），而 `roles (企业, 角色代码)` 的唯一键此前**只写在建库脚本里、没有任何迁移承载**
  ⇒「存量库到底有没有它」仓内无法证明。存量若有重复行：迁移**不删任何数据**，只 `WARNING` + 跳过建索引
  （部署照常成功），人工清理后重跑即建。
- 判据：`backend/admin-api/src/test/java/com/migao/admin/service/PaymentQrcodeAndRoleUniqueWriteRealDbTest.java`
  （MC-155，真 PG 8 条：唯一键存在且迁移能修漂移库 / 并发只落一行 / 已存在时幂等 / 负控 / 摘掉唯一键必红 /
  裸 insert 必撞 23505）、`tests/unit_ci_workflows/test_idempotent_unique_write_guard.py`
  （类级元守卫：认表内 `UNIQUE(...)`、归因改 mapper 优先）。
### LLM 主凭据失效不再是「全 AI 面静默挂」：一条可行动告警 + 只读探针 `/internal/llm-health`（2026-11-02，issue #8084）

- **改前**：DeepSeek 主凭据在供应商侧失效（401）时，黄金策 / 元元 / 意图分类 / 会话标题 / 视觉识别
  共用同一把 key ⇒ 全 AI 面 100% 不可用，而用户只看到一句通用兜底话术；`/ready` 只探 DB+Redis
  ⇒ 200 全绿、容器 `healthy`、`docker ps` 一路绿（2026-10-29 15:29 实测：一轮 10 条 401、0 条 `LLM done`）。
- **改后**：确定性鉴权失败（401）/ 额度耗尽（402）**首次**命中时落**恰好一条**带 `PRIMARY_API_KEY`
  可行动提示的 ERROR（`[llm_health]`），任一成功调用即自愈清零；新增只读探针
  `GET /internal/llm-health`（`ok` / `last_error_class` / `last_ok_at` / `cached_at`，60s 缓存一次最小真实调用），
  `ok=false` ⇒ 503。探针可红，容器不必重启。
- **刻意不做**：`/ready` 语义不变（把供应商抖动塞进容器探针 = 重启 churn）；不自动换 key、
  不降级备用供应商（涉钱 / 质量口径待裁）；用户侧可行动话术属商家可见文案，另开。
- 判据：`backend/ai-agent-service/tests/test_llm_health.py`（红证 7 条，见 PR body）。

### 智能派单：库存不足的行在列表上就标出来，并且勾不上（2026-11-02，issue #7091）

- **改前**：列表里 14 行长得一模一样，点完「一键合并派单」才收到「库存里没有能裁出它的批次」，
  而且**一次只报一行** ⇒ 全选即必失败，反复发生。
- **改后**：`GET /api/admin/production/pool` 的行多一个**只读**字段 `stockSatisfiable`
  （该行需求能否被某个库存批次裁出 —— 与派工前的 fail-closed 判据**同源**，按物料去重后**一次**批量取
  ⇒ 不随行数 N+1）；前端对缺料行**禁用勾选**，行内一句「库存不足，先入库」（行内标记，不是占屏告警）。
- 边界：「全选」按**订单**粒度跳过缺料单 —— 一单跨两个料组时只要一行缺料，整单都不可勾
  （服务端对整批 fail-closed，不静默少派）。
- 判据：`ProcessingOrderServiceTest#poolMarksStockSatisfiabilityPerLine`（红证 = 字段恒 true ⇒ 红）+
  `frontend/admin-web/tests/unit/components/production-pool-stock-hint.test.tsx`（红证 = 页面不看字段 ⇒ ①② 红）。

### 商家用「上下卷边」这类人话改算料参数时，黄金策不再因键名对不上而拒绝（2026-11-01，issue #8300）

- **改前**：模型把「上下卷边」自己翻成 `hem_allowance` 之类**自造键名**，服务端只认内部键 ⇒
  `unknown_config_key`、一次写入都没发生（run `41277486650` 实测 PP-023 首跑）。
- **改后**：`craft_calc_config_update` 内置「商家说法 → 内部键」确定性映射（上下卷边→`hem_margin`
  等 13 组），参数里用人话当键也能落库；工具说明同时列出整张映射表，模型不必猜英文键名。
- 判据：`tests/test_tools_craft_calc_config_update.py::TestMerchantWordingKeys`（红证 = 摘掉映射 ⇒ 2 failed）。

### 商家说「这单的明细」而会话里没有对应订单时，黄金策改为直接问单号，不再先列一串订单让人挑（2026-11-01，issue #8300 / #8173）

- **改前**：模型对纯指代（「这单」「这笔」）且无焦点的情况，会先 `order_query(action=list)` 列出最近
  5 单、再弹一张选择卡让商家点 —— 既是多余的查询，也容易点错单（run `41270943560` 实测 OR-074 首跑）。
- **改后**：`prompts/order.md` 增加一节硬规则 —— 纯指代 + 无焦点 ⇒ **一句话追问**要单号或客户名，
  **禁止**先列列表、**禁止**弹选择卡；商家**自己说**「最近一笔 / 上个月那笔」的仍可直接查（区分保留）。
- 判据：`tests/test_order_prompt_focus_rule.py`（小节在、三类禁止点名、顺序在物流链之前、
  物流链那条只对自述式指代开放；红证 = 摘掉 prompt 改动 ⇒ 3 failed）。

### 意图属主工具改为「只加不减」，不再把本域工具挤出可调用面（2026-11-01，issue #8300）

- **改前**（#8301 引入的形态）：意图属主读工具占用**分数槽位**，把本该保留的本域工具挤出去 ——
  2026-11-01 全档评测（run `41268493564`）实测 `PP-016/PP-017/PP-019/PP-020/PP-002/PR-101` 六条
  **从绿转红**：`craft_config_query` / `batch_stock_query` / `operation_catalog_query` 被裁，
  模型退到 `nav_guide` 答「在哪一页」。
- **改后**：属主工具只补「被意图过滤挡在本域声明面之外」的那些、按相关度取前 ≤3 把，
  且**不占分数槽位**（净增）⇒ 保留集只增不减；上限仍是 16 + 至多 3 把净增。
- 判据：`tests/test_tool_selection_trim.py::test_intent_owner_keep_never_removes_a_baseline_tool`
  与 `::test_owner_keep_is_net_additive_for_every_skill_intent`（任意 skill × 任意意图的类级守卫），
  红证 = 在 #8301 实现上两条均红（已实跑 `2 failed`）。

### 问「这周比上周怎么样」时会走经营环比工具，不再拿订单统计＋销售额拼答案（2026-11-01，issue #8300）

- **改前**：L1 关键词表没有跨期比较词 ⇒ 「这周订单比上周怎么样？」被 `ORDER_QUERY` 的「订单」
  接走，模型改用 `order_query(action=statistics)` + `sales_attribution`（销售额）拼两周对比，
  `dashboard_stats(action=trend_compare)` 一次没调（run `41266259486` 逐字 trace）。
- **改后**：「比上周 / 较上周 / 对比上周 / 环比 / 同比」进 `DASHBOARD` 关键词 ⇒ 确定性路由到看板域；
  `dashboard_stats` 描述补一条触发说明（跨期对比一律 `action=trend_compare`，两期算术在工具内算）。
  裸「上周 / 本月」**不进**词表（防「查一下上周的订单」被抢走，负控已钉）。
- 判据：`tests/test_rule_matcher.py::TestMatch::test_week_over_week_order_comparison_routes_dashboard`
  / `::test_mom_comparison_routes_dashboard` / `::test_plain_week_order_query_stays_order_query`。

### 问「店里的加工套件」不再被当成商品咨询；问「订单量环比」不再答成销售额（2026-11-01，issue #8300）

- **改前**：L1 关键词表只有「加工单」没有「加工套件」⇒ 「我们店里的加工套件现在有哪些？」
  降级 L2 被判成**商品咨询**（`product_inquiry` → `[product]`），工人拿到的是**加工项目录**
  （`processing_item_query` 顶替 `processing_order_set_query`）。
  另一处：`sales_attribution`（按商品聚合**销售额**的归因工具）没有对「订单量/单数环比」的互斥条款
  ⇒ 「这周订单比上周怎么样」被它接走、答成销售额对比，`dashboard_stats(trend_compare)` 一次没调。
- **改后**：「加工套件」进 L1 关键词表 → 确定性路由到订单域（套件工具所在域）；
  `sales_attribution` 描述前置一条【不适用】：「只问订单量/单数环比（不落到商品）⇒ 用
  `dashboard_stats(action=trend_compare)`」。
- 判据：`backend/ai-agent-service/tests/test_rule_matcher.py`（`TestProcessingOrderRouting` 新增
  「加工套件 / 套件扫码进度」两条 + 原有「加工项仍走商品域」负控）与
  `tests/test_sales_attribution.py::test_description_excludes_plain_order_count_comparison`
  （红证：把描述改动 stash 回去 ⇒ 该条当场红）。

### 手持机 `/b/` 工人端不再白屏：H5 产物统一降到 ES2020（2026-11-01，issue #8302）

- **改前**：`/b/` 的构建产物里混进了 ES2021 语法（依赖 `query-string@9.5` 的 `&&=`，`node_modules` 不进 babel）⇒ 商米手持机的系统 WebView 是 **Chrome 83（ES2020 上限）**，整包 SyntaxError、**整屏白**；桌面 / 新机型一切正常，所以"我这儿能打开"永远发现不了。拍照入库 / 补打入库标签 / 拍照发货（只在 `/b/`）在真机上全部走不到。
- **改后**：`build:h5` 之后自动跑产物门禁 —— 已经能按 ES2020 解析的产物**逐字节不动**；解析不了的用 esbuild 降到 ES2020 再复核；降完仍不行就让构建**红**并具名。真机复测：`/b/` 工人首页恢复渲染。
- **边界**：只保证**老 WebView 能跑**（ES2020 上限），不改产物路径（`/b/`）与发布腿语义；本单不涉及"登录后自动切 `/b/`"那一半。

### 黄金策问「系统设置 / AI 配置 / 加工套件」时又能查到真值了（2026-11-01，issue #8300）

- **改前**（2026-10-30 起）：B 端读面按意图裁剪（#8174）后，`system_settings` / `ai_config`
  这类意图会被按绑定面过滤到 fallback skill `general`（属主 `settings` 不在图上，见 #6044 缺陷 C）；
  属主读工具 `settings_manage` 既不在 `general` 的声明面、词面又零分 ⇒ 被裁 ⇒ 模型只能答
  「菜单位置」（`nav_guide`），商家问「查看系统设置」拿不到设置值。同形态波及
  `processing_order_set_query`（加工套件只答成「加工项目录」）与 `dashboard_stats`（环比改用别的工具）。
- **改后**：裁剪的保底集合新增「**意图属主 skill 的读工具**」—— 意图被路由到别的 skill 时，
  属主那条读工具仍留在本轮绑定面；仍受上限 16 约束（预算不够的部分才交给分数兜底）。
- 判据：`backend/ai-agent-service/tests/test_tool_selection_trim.py`（4 组实例 + 类级元守卫
  「任意 skill × 别家意图」+ 「摘掉保底 ⇒ `settings_manage` 立刻被裁」的注入红证）。

### 连续多轮没有进展时会先确认关键信息/换办法，而不是原地反复重试（2026-10-29，issue #8150）

- **改前**：B 端工具循环只按**次数**退出（`max_iterations = 8`）—— 模型可以用同一工具同一组参数
  反复重试，把 8 轮配额烧完才停；用户侧看到的是「被反复追问同一件事」，最后还可能落到
  「处理步骤较多，请稍后重试」的兜底。
- **改后**：循环里维护「连续无进展」计数 —— 一轮里**没有任何工具成功**（失败 / 抛错 / 只复读同一
  `(tool, args)` 且未成功）就 +1，**任一工具成功即归零**；连续 **3** 轮无进展 ⇒ 提前结束循环，
  并把「换策略」指令喂给最后一次模型调用：不再调同一工具同一参数，改为**向商家确认关键信息**
  或**如实说明卡在哪一步**；模型仍未给出可用文本时回一句过渡话术。
- **正常路径逐字不变**：任一轮有工具成功 ⇒ 计数归零，行为与改前一致。
- 判据：`backend/ai-agent-service/tests/test_tool_loop_no_progress.py`（实例 / 不误伤 / 抛异常也算 /
  阈值严格小于轮次预算），真实评测用例 = `.github/cases/chat.yml` 的 CH-054。

### 侧栏菜单层级拉正：组标题与一级项升为 14px，叶子项同字号但更轻更暗（2026-10-28，issue #8031）

用户 2026-10-28 逐字：「左侧菜单UI设计下？我感觉不太协调，大菜单字小，叶子菜单字大」。

- **组标题**（客户服务 / 交易管理 / …）与**一级项**（经营看板 / 商品管理 / 通知中心 / …）由 12px 升为
  14px 半粗亮色；**叶子项**仍是 14px，但改为常规字重 + 次级亮度 + 16px 图标 ⇒ 三层靠
  **行高 / 缩进 / 字重 / 亮度**拉开（12px 是文字下限，叶子项不能为了「显小」越界）；
- **同一级菜单一套字号**：「通知中心」原本走叶子规格（14px），与「商品管理」「企业基础设置」（12px）
  不一致 ⇒ 三个席位统一为一级项视觉（收藏口径不变：最前 / 尾席位仍不可收藏）；
- **组标题不挂图标、一级项不挂 chevron**：组图标只保留在折叠态锚点；那枚箭头留给「可展开的组」
  （直达项挂它是假示能）；
- 行高：一级项 36px、组标题与叶子项 32px；计数徽标 12px、去底色。

### 经营看板首屏：简报空态收成一行、加载出骨架、环比破 ±500% 改倍数（2026-10-28，issue #8012）
- 现场（2026-10-24 真栈截图 `acceptance/2026-10-24/merchant-ui-smoke-t46/out/screenshots/`）：简报空态是一个约 300px 的常驻盒子（图标 + 「今日简报尚未生成」+ 三行说明 + 「去开启」），把「待处理」推到 1440×900 折叠线以下；加载中 5 张待处理卡是 `…`、4 个经营数据格白底白块（脉冲看不见）；经营速览写「较昨日订单 +2300%、销售额 +470%」（昨日基数 2 单）。
- 改后：① 简报空态（未开启 / 今日未生成）降级为**一行摘要**（状态 + 一个行动入口），有数据时卡片形态不变；② 待处理卡与经营数据格加载中渲染**灰底 + 脉冲骨架**，不再出现 `…` 与空白；③ 环比 `|change| ≥ 500%` 改倍数展示（`+23×` / `-8×`）并带悬停「基数较小，百分比不具参考性」，阈值以下仍是百分比、上期为 0 仍是 `—`（#5792 裁定不回退）。
- 判据：`frontend/admin-web/tests/unit/pages/dashboard-first-screen.test.tsx`（9 条；空态 testid 命中/旧大盒子取不到、骨架灰底脉冲且卡上无 `…`、`changeBadge` 倍数/百分比/`—` 三态 + 页面屏上不出现 `2300%`），四条注入式红证见 PR。
- 边界：不改看板指标口径、不调整区块先后、不动后端接口；加载失败仍走既有分块失败态 `dashboard-load-failed`（口径未改）。

### 裁高配置的「取值（米）」能打小数点了（3 位小数，如 0.145）（2026-10-28，issue #8003）
- 用户逐字：「这里的输入框不允许输入小数点，这里应该要支持 3 位小数……已经发现几次新增的输入框都不支持输入小数点」。
- 根因：受控输入在 `onChange` 里 `Number(e.target.value)` 往返 —— `Number('0.') === 0` ⇒ 中间态被吞、小数点当场消失。
- 改后：该字段改用仓库唯一正确口径 `NumberInput`（字符串草稿 + 失焦归一），`0.` 中间态保留，`0.015 / 0.145` 可录入并原样入库。
- 固化：新增类级判据 —— **`<input>` 的 `onChange` 里不许 `Number/parseFloat/parseInt(target.value)` 往返**（三端 `src/**` 真语料零容忍，新增即红）。
- 未含：存量 `type="number"` 的 14 处真实使用（含退款金额、单价等涉钱面）是否也有该问题需逐处真机复验 ⇒ 另开审计单跟踪。

### 水洗唛：特殊选项专属唛 —— 余料带回 / 绑带 每套一张，抬头标清归属（2026-10-28，issue #8002）
- 用户逐字：「当成品帘选择这两个特殊选项时还需要额外打印水洗唛，每套成品帘打印一张，格式以我们系统中的位置，图中给你参考，只是需要标记清楚这个水洗唛是用于某个特殊选项的」「一套要么布要么纱，不会都勾，一套一张水洗唛」。
- **触发**：快照 `specialOptions` 命中 `余料带回-布` / `余料带回-纱` / `布绑带` / `纱绑带`；`余料做绑带` / `余料做帘头` 不触发（不产生要交还客户的实物）。
- **张数**：**每套每类别 1 张、不乘开数**，追加在常规唛之后（一套只会勾布或纱之一 ⇒ 常规情形 = 每套每类别 1 张；同一套两类都勾 = 2 张）；「N 份 · M 张纸」自动含专属唛。
- **版式**：同一张 50×140、同一份行清单（`washLabelRows` 一字未动），只把抬头第二行改为 `成品定制 · 余料带回` / `成品定制 · 绑带`（**12pt 加粗**）—— 常规唛仍是 10pt `成品定制`；企业名没填时标记照印（标记不依赖企业名）。
- **单一真值**：张数 / 张序 / 副标题收敛到 `washLabelSheets`，系统打印与免驱动蓝牙直连同源（各算一份 ⇒ 判据红）。
- 判据：`wash-label-content.test.ts`（类别命中 / 张数与张序 / 两套各自一张 / 直连同源）+ `TaskCardPrint.test.tsx`（8 张与 12pt 标记 / 缺企业名照印）+ `wash-label.test.ts`（位图抬头 12pt 加粗）+ 单源守卫 SS7（系统打印渲染器必须调 `washLabelSheets`，含注入式红证 ⑤）。

### 裁高参数按工序区分：布绑带（韩褶/打孔）· 接高（画线）· 一个公共兜底组（2026-10-28，issue #7997）
- 用户逐字：「裁高参数是根据工序来的」「如果有布绑带工序，则需要根据加工项韩褶还是打孔分别自动算高度」「如果有接高工序，则需要一个画线参数」「其他情况都是默认定高参数」「要根据特殊选项+加工项+部位来定高度」「再允许一个默认公共（兜底）裁高参数」。
- 改前：每个增量项只支持**一条**触发（特殊选项 / 工艺 / 加工项 / 定型 四选一 + 部位）⇒ 表达不了「特殊选项 × 加工项 × 部位」的与关系，也表达不了「其他情况用默认那组」。
- 改后：命中条件升级为**条件组**（跨 kind 与、组内取值或）+ 部位；配置分**工序专用**与**公共兜底**两组，兜底是**替换**语义（有一条专用项命中，整组兜底不参与）。
- 默认种子：`布绑带-韩褶 0.14` · `布绑带-打孔 0.16` · `画线 0.145`（现场便签值进种子，推翻 2026-09-29 裁定③）+ 兜底 6 项（包布折 / 包布孔 / 包纱折 / 包纱孔 / 布贴 / 纱贴）。⚠️ 兜底 6 项沿用同名特殊选项触发 ⇒ 开箱仍不命中（那些名字不在观星台特殊选项词表里），要生效请在配置里改成自己的词表名 / 工艺 / 加工项。
- 存量配置不改一行也照旧算得对：读面把旧 `hit` 单点归一成新的 `scope + position + conditions`。
- 版式（#7153 残留）：增量项表格退场，改成分组卡片 + 可折行条件 chips —— 「部位」下拉不再被窄列压到只显示「布」。

### 水洗唛：安装小区 / 安装位置挪到「客户」行下面 + 加工项（加工方式行）加黑加粗（2026-10-28，issue #7986 / #7987）
- **行序**：「安装小区」「安装位置」两行从「货号之后」上移到**「客户」正下方**（纸面第 3、4 行；安装位置紧跟安装小区），其余行相对顺序一字不动 —— 用户逐字「把安装小区和安装位置放置到客户那一行下面」。
- **加工项加黑加粗**：加工方式行（值形如 `韩褶 · 超高 · 倒幅 · 双开 · 定型`）加粗显示（系统打印 `font-bold` / 蓝牙直连画布 `bold` 字体），其余行保持常规字重 —— 用户逐字「把加工项信息加黑加粗」。
- **单一真值**：哪些行加粗只写一处（`WASH_LABEL_EMPHASIS_ROW_KEYS = ['craft']`），系统打印与位图通道同读 —— 一方加粗一方不加 ⇒ 判据红；反向对照 = 其余行不得加粗。
- 缺值口径不变（安装小区 / 安装位置缺值 ⇒ 该行不渲染）；纸型 50×140、字号 11pt、上下留白 15mm 均未改动。

### 水洗唛纸型 50×140：上下各留白 15mm（顶部文字距纸边 15mm、二维码距底部虚线 15mm），二维码紧挨正文（2026-10-28，issue #7979）
- **纸型 50mm × 119mm → 50mm × 140mm**（介质 `label-50x119` → `label-50x140`，点阵 952 → 1120px）：用户 2026-10-28 逐字「水洗唛还是要调整到50*150，当前是50*120」「这样尺寸就能缩小到50*140」。
- **顶部留白 15mm**：最顶端的字（纸面抬头「企业名 / 成品定制」）距纸边 15mm（改前 1.2mm）—— 用户逐字「顶部需要让最顶端的字体上面留白15」。
- **底部净空 6mm → 15mm**：二维码下沿距底部虚线 15mm（改前 6mm）—— 用户逐字「多的30要添加到顶部和底部虚线下处各15」。
- **二维码紧挨正文**：正文末行之下由「空两行（9.31mm）」收到一个块距 **0.5mm** —— 用户逐字「二维码紧挨文字排版，当前留白太多」；省下的 ≈9mm 正是纸长能从 150mm 收到 140mm 的来源。
- 正文仍 **11pt**、横幅 50mm 不变；两条打印通道（系统打印 / 蓝牙直连）读同一组常量，**垂直预算重算**：可用 140 − 15 − 15 = 110mm，满字段 15 行 = 102.18mm（余 7.82mm ≈ 1.6 行），17 行起裁尾部文字、码永不被裁（溢出仍由打印预览逐张如实报出）。

### 扫码报工屏：返工 / 质检记录看得见，未闭环的返工单与待复检的质检单不再让人重复报（2026-10-28，issue #7973）

用户 2026-10-28 逐字：「报返工的操作记录没有体现在扫码报工页面上？」「当前的返工（布料）那个区域的文案看的人云里雾里，改成显示返工记录」「报了返工单后仍然能继续报返工…需要和返工单记录进行逻辑闭环，还有质检单也一样」。

- **返工记录（布料）**：扫码屏不再是一段说明文案，而是**这一件**的返工单逐条列出（时间 · 工序×数量 · 原因 · 单号 · 状态）；记录由服务端随扫码视图下发（`rework_records`），重扫 / 刷新 / 换设备都还在。
- **件级闭环**：同一件还有未完结返工单（待处理 / 处理中）⇒ 页头【报返工】收起、记录卡说「处理完后才能再报」；服务端同一件再报直接 409 点名那张单（不再走到数据库重复键）；车间完成 / 取消后入口自动恢复。
- **质检记录（做工）**：同样改成记录列表（判定 · 时间 · 原因 · 检验人）；最新判定 = 返工 ⇒ 状态「待复检」，只给【复检通过】/【复检仍有问题】两个动作（复检通过 = `pass`；仍有问题 = 显式 `recheck` 追加一条新判定）；待复检期间普通「记返工」被服务端 409 拒绝。默认仍合格 —— 复检动作只在已有返工记录时出现。
- **件级不串**：扫码页的返工记录 / 质检最新判定 / 质检记录都按 **套号 × 部位** 取（多套同部位不再串件）。
- 边界：报工三态的「返工」与「报返工」仍是两条写路径（统一另单）；存量无套号的返工单 / 质检记录不进件级卡片（PC 列表仍可见）。

### 智能派单：加急 / 外发区改成「一张订单一派」—— 多套成品帘不再摆成多行多按钮（2026-10-28，issue #7974）

用户 2026-10-28 逐字：「既然是整单派单，那应该改成整单派单的交互形式，现在是根据订单套展示和派单的」。

- 加急 / 外发区**一张订单一行**：行内列出该单全部成品帘（套数 + 每套物料 / 米数），**一个「立即派单」按钮**派整单；
- 单套订单视觉基本不变；多套订单不再出现同一单号 N 行、N 个按钮（原来点哪个都派整单，看起来像逐套派）；
- 派单请求体仍带该单全部行（issue #7968 的整单逐行批次指派口径不变）；行序 = 服务端订单首次出现序（不重排）；
- 边界：成批区不改（分组维度 = 物料，勾选与派单已按订单聚合）；不新增「合计米数」列（米数逐套原样渲染服务端值）。

### 工人扫码报工屏只摆他自己那道工序：绑了工序就不再列别人的活，精裁输出只给绑「裁剪」的工人（2026-10-28，issue #7965）

用户 2026-10-28 逐字：「如果工人绑定了工序，则扫码报工页面只需要展示绑定的工序，现在是全部列出来了」
+「只有绑定了裁剪工序的工人扫码报工后才能看到裁剪输出区块」。

- **改前**：绑定工人扫一次码，屏上「第 N 套 · 本套工序」列出**本套每个部位的全部工序**（含别人的活），
  「精裁输出（裁多长 × 几片）」也无条件下发 —— 车位工人看到的是裁床的清单。
- **改后**（只对**绑定工序**的工人；判据在扫码读面 `ProductionScanService#workerSetOverview`）：
  ① 本套工序只留**他绑定那道**的行，没有这道工序的部位整行不出现；
  ② 精裁输出只在**绑的就是「裁剪」**时下发，其它绑定不下发 ⇒ 区块不渲染。
- **不设工序的工人零回归**：响应与改前逐字节相同（出入库 / 仓库岗位、尚未绑定的存量工人照旧）。
- 边界（照实登记）：未绑定的裁床**不再**看到精裁输出 —— 想恢复就在工人档案上绑一道「裁剪」。
- 商家 / agent 侧读面（套件详情）**一字未动**：过滤只发生在扫码读面这一层。
### 打印流水搬进「打印预览」：表头点一下就查，订单明细页不再占一块（2026-10-28，issue #7964）

用户 2026-10-28 逐字：「打印流水应该放到打印预览界面上，你找个合适的入口让用户可以查看，不要放到订单明细中」。

- 入口 = 打印预览表头右侧「打印流水」（看的时候变「返回预览」）；**点开时才读**（打开预览不多打一条读请求）；
- 点开后在**本层内**展示（时间 / 单据 / 操作人 / 纸型 / 张数 / 通道 / 结果），纸面与「打印 / 联合打印」动作一并退场
  —— 流水不属于纸面、**绝不会随纸印出去**；
- 订单明细页的「打印流水」常驻区块随之下线；
- 联合打印逐张引导中不显示该入口（不打断正在换的那张纸）。

### 智能派单：多套成品帘的加急 / 外发单点一行「立即派单」⇒ 整单每一套都指派批次（2026-10-28，issue #7968）

用户 2026-10-28 逐字：「一个加急订单有多套成品帘时，点击某个商品行直接派工会整单派工，但是只有被选中的那套成品帘指定了批次号，应该要整单都指派」。

- 逐单立即派是**订单级动作**（一单一加工单）⇒ 请求体的 `batches` 改成带该订单在逐单派表里的**全部成品帘行**，
  `assignmentRule=fifo` 逐行补位；「点哪一行」只决定派哪张单，不决定哪几套领批次；
- 改后：多套成品帘单的每一套都会在加工单快照里带上 `batchNo` 并落批次台账（改前只有被点的那一套领料，其余为空）；
- 边界（照实登记）：整单里某一行没有可用批次 ⇒ 整单派单**显式失败**（与成批派单同口径，fail-closed，不静默少扣）。

### 水洗唛 50×119 + 正文 11pt：满字段 15 行刚好装下（客户要求 <120mm）（2026-10-27，issue #7960）

用户 2026-10-27 逐字：「要不字体小一号？改成120mm？」→「客户要求小于120mm」。

- 纸型 50mm × 110mm → **50mm × 119mm**（介质 `label-50x110` → `label-50x119`；点阵 880 → **952px**）——
  预览纸框 / `@page` / 蓝牙直连画布仍读**同一份介质**；
- 正文 12pt → **11pt**（每行 5.08 → **4.66mm**；二维码前两行 10.16 → **9.31mm**）；
- 二维码与底部虚线**仍恒 ≥ 6mm**（系统打印 = `padding-bottom: 6mm`；位图 = `heightPx − 6mm`）；
- 可用高度 = 119 − 1.2 − 6 = **111.8mm**：满字段 15 行 = **110.99mm ≤ 111.8mm**（余 0.81mm）刚好装下；
  16 行 = 115.65mm > 111.8mm ⇒ **有折行即裁**（只裁文字块，码永不被裁，预览逐张报出）。
### 打印前告诉你「这张纸该选哪台打印机」，并可登记本机打印机名（2026-10-27，issue #7957）

用户 2026-10-27：「当前客户不同的单据会连接不同的打印机…这样联合打印就能满足客户要求了」，并裁定「做1和2即可，蓝牙打印机按钮未来要移除的」。

- **纸型 → 打印机引导**：打印预览表头与「联合打印」进度行显示 `210×297mm · A4 激光打印机` / `241×140mm · 针式打印机（连续纸）` / `50×110mm · 标签打印机`；
- **登记并记住本机打印机名**：同一行可「登记本机名称」（存本机 `localStorage`，**按纸型各记各的**，不落服务端），之后显示「打印机：HP LaserJet M404」+「更改」；
- **如实边界**：浏览器 `window.print()` 不能指定打印机、JS 也读不到用户选了哪台 ⇒ 本功能**只做提示与登记**，不做「自动分发到多台打印机」（那需要本地打印代理，另单评估）；
- 另登记方向（不在本单实现）：蓝牙打印按钮未来移除，需要通过蓝牙打印时由电脑驱动承担。

### 水洗唛纸型 50×150 → 50×110，二维码与底部虚线恒留 6mm（2026-10-27，issue #7948）

用户 2026-10-27 逐字：「把水洗唛的尺寸改成50*110，现在偏长了，记住二维码不能直接沉底，务必和底部留点距离」。

- 纸型固定 **50mm × 110mm**（介质 `label-50x110` → `label-50x110`；点阵高 1200 → **880px**）——
  预览纸框 / `@page` / 蓝牙直连画布仍读**同一份介质**（不写第二份纸型）；
- 二维码与底部虚线**恒 ≥ 6mm**：系统打印 = `.task-card-label` 的 `padding-bottom: 6mm`
  （内容再长也只压缩文字块，码永不被裁）；位图通道 = `footerBottomMax = heightPx − 6mm`（同一常量）；
- 110mm 的可用高度 = **102.8mm**：满字段（15 行）装不下 ⇒ **文字块被裁、二维码永不被裁**，
  溢出由打印预览的纸面自检**逐张**如实报出（不静默裁切）。字号 / 行高 / 二维码尺寸 / 两行间距不变。

### 智能派单：没有加工厂档案时，承接方旁给「去供应商新建」入口（2026-10-27，issue #7955）

用户 2026-10-27 现场（截图）问「这里的承接方需要在哪添加」—— 下拉里只有「本厂自做」，
唯一的指引是一句灰色小字「加工厂档案在「供应商」里把类型设为加工厂」。

- 下拉**为空**（档案请求已返回且确实没有加工厂）时，承接方旁出现「还没有加工厂？去供应商新建 →」→ `/suppliers`；
  在供应商页把「类型」选成**加工厂（外发作业）**并保存（在用），该家即出现在承接方下拉。
- **有加工厂时不显示**（不摆无用引导）；以「档案已拉取」为准，避免请求在飞时先闪一句「还没有加工厂？」的假话。
- 边界（照实登记）：只给**入口**，不做派单页内直接新建；链接指向的供应商页自己按 `inbound:view` /
  `inbound:create` 把关，不在派单页复制第二套权限判定；手机端（bmini）无外发区，本次不改。

### 联合打印的勾选改成**横排一行**（复用单据标签行），不再竖排占屏（2026-10-27，issue #7949）

用户 2026-10-27 反馈「不如横着放置一行？竖着放置太占位置了」，并补充「这样就能复用顶部的tab了，体验也更好，数字仍然展示」。

- **复用顶部标签行**：点「联合打印」后，原本的单据标签行直接切换成**多选 chip**（`☑ 序号 名称 纸型 张数`），
  点一下 = 勾选这份纸 + 顺带切到预览；**不再另起一张竖排列表**（面板高度 6 行 → 2 行）；
- **数字都还在**：chip 里保留**出纸序号**（弱化为行内小字）与**张数**（`1 张` / 水洗唛 `4 张`），
  下方状态条给「已选 N 份 · M 张纸」；
- 状态条只有一行：`联合打印` + 一句说明 + 读数 + 全选 / 取消 / 开始联合打印；
- 边界：只改布局，勾选语义 / 默认只勾当前份 / 逐张推进 / 打印流水写入**逐值不变**；`print-batch-*` 锚点保留
  （面板态下多选框的 testid 从 `print-preview-doc-*` 切到 `print-batch-doc-*`，非面板态两族各归各位）。

### 打印预览的「联合打印」面板：纸型不再重复、份数与张数分开读、勾选行按状态分层（2026-10-27，issue #7941）

用户 2026-10-27 反馈「功能是ok的，可以把UI设计的美观优雅些」（附联合打印面板截图）。

- **去重复**：勾选行不再印 `210×297mm`（同一面板里纸型已在单据标签行出现），行内只留**张数**（`1 张` / 水洗唛 `4 张`，数字等宽）；
- **份·张分开读**：主按钮回到「开始联合打印」（不再写「（2 张）」把**份数**说成张数）；面板左下给汇总读数「已选 2 份 · 5 张纸」，数字由页面经 `sheetsOf` 传入，面板只做加总；
- **层级**：「全选 / 取消全选」由描边次级按钮**降为文字按钮**（带 `aria-pressed`）；勾选行改整行可点，选中行白底 + 主色细边，未选中行透明底、悬停微亮；当前正在预览的那一份带「当前」徽标；
- **文案**：说明收敛为一句「按顺序逐张出纸，每张记一条打印流水」；
- 边界（照实登记）：只改展示与文案——勾选语义、默认只勾当前份、逐张推进、打印流水写入路径**逐值不变**；`print-batch-*` 测试锚点全部保留（e2e 与既有单测不因美化失效）。

### 手机端登录记住企业编码：员工账号拆成「用户名 @ 企业编码」两格（@ 不用输），之后只需输用户名（2026-10-27，issue #7944）

用户 2026-10-27 逐字：「现在手机端登录不能默认显示企业编码，让浏览器记录下来上次登录的企业编码。员工登录也应该
记录下来@企业编码，最好是只需要输入员工账号，除非是首次登录才需要输入，另外中间的@符号不需要输入，设计成两个
输入框，中间固定@号，这样更好」。

- **员工登录拆两格**：`[用户名] @ [企业编码]`，中间的 `@` 是**固定文本**（不用输入、也不会打成全角）；
  提交时拼回既有标识 `用户名@企业编码` 原样发服务端（前端仍**不解析租户**、不传 `tenantId`，服务端零改动）。
- **记住企业编码**（按登录面分开存：员工面 / 工人面）：只在**登录成功之后**写、退出登录不清；再次进入登录页
  **自动预填** ⇒ 换人登录只改用户名即可。首次登录（本机没有记录）才需要填企业编码（向企业管理员索取）。
- **工人面两个入口**（登录页「工人登录」tab、独立工人登录页）同样预填企业编码，成功后写回。
- **旧数据平滑**：`#6478` 时代存的整串 `用户名@企业编码` 进页按**最后一个 `@`** 拆开预填（与服务端切分同口径），
  老用户不必再"首次"一次。
- **凭据红线不变**：密码 / PIN / 短信验证码一条都不落盘（企业编码不是凭据 —— 没有用户名 + 密码 / 工号 + PIN
  就登不进去）；存储沿用仓内既有的 localStorage 约定（用户说的「浏览器记录」= 本机 local storage，不用 cookie）。

### 智能派单：成批合并区置顶，「加急 / 外发」合并成一个区（2026-10-27，issue #7943）

用户 2026-10-27 现场（PC 截图）：「这里的两个功能做的有点重复，可以合并到一块，移除外发订单那一块？」
「把这块[可合并的待派订单]放到顶层，加急&外派放到下面」。

- **「加急 / 外发」合成一个区、一张表**：两件事本来就同属「不参与合并、逐单立即派」—— 改前却是两张几乎
  同列的卡（两个标题、两个空态、两张表，其中一张还写着指不到实处的「先在上方选承接方」）。
  现在一个标题、**一个空态**、一张表；外发行带「外发」标记，未选承接方时该行「立即派单」仍不可用。
- **成批合并区置顶**：勾单 → 一键合并派单是页面主操作，改前被两张空态卡挤到页面最底部。
- **外发单派单结果行显示单号**（同批修正）：结果卡的「订单 id → 单号」累积映射漏了外发行 ⇒ 外发单派完后
  那一行已离开看板、退化成按订单 id 显示。
- **宽表台账顺手收口一条**（issue #6717）：合并后的逐单表「操作」列右缘冻结 ⇒ `/production/pool` 从
  `FROZEN_ACTION_OFFSCREEN` 台账移除（只许缩短，基线 3 → 2）。
- 边界（照实登记）：只动 PC 端 `admin-web`；小程序 `frontend/bmini-app/src/pages/admin/pool/index.tsx`
  无外发区、手机端形态不同，本次不改；接口契约（`urgentLines` / `outsourcedLines` / `outsourcedCount`）
  与服务端排序键逐字未动。

### 修复：工人档案勾了「返工记录」也不显示（2026-10-27，issue #7932）

用户 2026-10-27 20:21 二次现场：商家后台「设置工人端菜单」里默认页全勾 + 单独开放「质检」「返工记录」都勾了，
工人手机上 `/b/` 工作台**仍然没有「返工记录」**（退出重登无效），且弹窗里「返工记录」的说明文案显示成**质检那句**。

- **根因**：工人端页面集求值 `WorkerPages.effectiveFor` 只遍历**默认页** + 特判**质检**（`inspect`），
  `rework` 加进闭词表（#7860）时漏在这里 ⇒ `GET /api/worker/me` 的 `pages` 永远不含 `rework`，
  `/b/` 工作台与 `/w/` 菜单同时藏它。**附带口径错误**：只开「返工记录」时会回落成**全部默认页**
  （把商家的设置意图反过来：想只开一页，工人看到六页）。
- **修复**：求值遍历整个闭词表 `ALL`（默认页 + 逐个能力页，删掉 `inspect` 特判）；
  后台「单独开放」栏**按页面键**各给一句说明（返工记录不再复用质检文案，未知键不显示说明）。
- **判据**：`WorkerPagesTest#reworkIsOptInAndNeverInDefaults`（默认不含 / 给了才下发 / 只开一页不回落 /
  全勾一个不少）+ 后台 `WorkerProfilesPanel` 测试 ⑩。

### 导航归位：「我的计件」/「发货」撤出报工详情页，改由工人菜单页承载；新增端内「我的计件」页（2026-10-27，issue #7934）

用户 2026-10-27 20:31 逐字：「我的计件和发货，还有裁高一体机为什么做到报工详情页面？应该都作为工人菜单页面上的菜单，
工人页面有拍照发货了，可以把报工详情页面的发货功能移除掉」。

- **报工详情页页头只剩两条入口**：裁高计算（一体机）、返工记录。「我的计件」「发货」两条跨应用入口撤除
  （发货本来在工人菜单里就有「拍照发货」，属重复入口）。
- **工人菜单页新增「我的计件」**（`pages/worker/piecework/index`，只读）：合计金额 + 件数 + 逐笔工序
  （本月，可切上月），数据 = `GET /api/worker/piecework?month=YYYY-MM`（与 H5 那页**同一个端点、同一份服务端聚合**）。
  工人只看到**自己**的计件（身份只由工人会话解，界面没有「看谁的」这类入参）；未定价的活**显式列出**
  「N 道未定价（未计入合计）」，**不**当成 0 元；读不到时说「读取失败，请重试」，**不**冒充 0 元或空月。
- **边界（照实登记）**：裁高计算入口**暂留**报工详情页 —— 端内还没有裁高页，撤掉会让手机端彻底没有裁高入口
  （一体机那台屏用本机预设直达，不受影响；端内裁高页另单并入 #7813）；`/b/report/piecework.html` 与
  `shipment.html` 两张 H5 页**保留可直连**（菜单显隐 ≠ 访问拦截）；底部 tabBar 未动。

### 工人工作台：去掉「扫码报工」入口（扫一扫交给微信 / 手机相机）+ 新增「返工记录」菜单与两条入口的红色待处理数（2026-10-27，issue #7920 / #7921）

用户 2026-10-27 逐字：「可以把工人菜单页面的扫码报工菜单移除掉了，直接用其他 app 的扫一扫功能替代」
+「这两菜单要能在工人档案上设置菜单权限」+「直接在列表上显示红色数字，方便在菜单上看到有待处理的单子」。

- **「扫码报工」入口移除**：工人用微信「扫一扫」/ 手机相机扫纸上的码 ⇒ 服务端 302 到 `/b/?t=<token>`
  ⇒ 直接落在报工页（报工页里没有码落地时也先说清这条路，手输码只作标签磨花时的兜底）；
  小程序端仍保留原生「扫一扫」。
- **新增「返工记录」菜单**（`pages/worker/rework/index`，只读）：有返工报工的加工单 —— 加工单号 / 订单号 /
  返工笔数 / 最近返工 / 原因 / 涉及工序，数据 = `GET /api/worker/production/rework-orders`（与 `/w/` 同源）；
  工人档案没勾「返工记录」时服务端 403，页面给「找管理员勾选」的可行动提示（不冒充「没有返工」）。
- **显隐/权限**：两条菜单都跟工人档案的页面键走（`to_ship` / `rework`，商家后台「设置工人端菜单」勾选即生效）。
- **红色待处理数**：待发货单 / 返工记录两条入口标题上显示服务端列表行数，仅 >0 时显示；读失败不显示、不冒充 0。
- **修复「待发货单」页标题竖排**：Taro `Button` 默认 `width: 100%` 把页头标题挤成竖排（刷新按钮独占一行），
  现显式 `width: auto` + 不折行，并加了一条会红的类级守卫（工人端动作类块 `flex: 0 0 auto` 必须配 `width: auto`）。

### 报工页的「质检」并入「返工」：只有一个「有问题」动作，报返工即记质检（2026-10-27，issue #7919）

用户 2026-10-27 18:13 逐字：「报工页面的质检和返工要合并成一个功能，现在是两个独立的，移除质检，保留返工，当前系统返工=质检」。

- **质检区块整个撤下**：工人扫码后不再看到「质检 · 正常 / 有问题，记返工」那一块（判定态、问题表单、
  「要开通质检页」提示、以及工人端对质检读/写两个接口的调用一起删）—— 同一件事（这一件没做好）工人只办一次。
- **「有问题」的唯一入口 = 报工类型里的【返工】**：选中后这一笔记为返工（不计件、不推进度，口径一字未动），
  提交仍走既有的扫码完成端点。
- **返工报工自动生成质检记录**：服务端在**新写入**的那一笔返工报工上、同一事务里补一条 `quality_inspections`
  （判定 = 返工、检验人 = 本次报工工人、原因 =「返工报工：<工序名>」、时刻走业务时钟）⇒ 质检单与质量成本报表
  不再断档；`正常` / `报废` 不落，同幂等键重放不重复落（**不新增数据库列**）。
- **质检工序那一屏**仍不出报工按钮，只说一句「本道是质检工序：默认没问题……有问题走返工」。
- **「返工记录」页保持不变**（`/b/report/rework.html`）。
- 边界（照实登记）：工人端那两个质检接口在**服务端保留**（工人端 UI 不再调用；若确认无消费方另单清理）；
  报工页的「成品入库」卡片仍按服务端下发的质检结论显示（打包工人要核对的那一项）。
### 工人端整站搬进 `/b`：报工 / 机台 / 计件 / 发货 / 返工五页都在 `/b/report/` 下（2026-10-27，issue #7915）

用户 2026-10-27 17:22 逐字：「所有 /w 页面都要迁移到 /b，统一成手机端/小程序」。

- **五张页面全部挂到 `/b/report/`**：`index.html`（报工）、`machine.html`（机台/裁高）、`piecework.html`（我的计件）、
  `shipment.html`（拍照发货）、`rework.html`（返工记录）—— 由 nginx `rewrite ^/b/report/(.*)$ /w/$1 last;` 承接，
  文件仍是 `/w/` 那一份（**页面本体零改动**，347 条判据全绿）。
- **页内 9 处跳转改成相对**（`MACHINE_ENTRY_HREF` / `PIECEWORK_ENTRY_HREF` / `SHIPMENT_ENTRY_HREF` /
  `REWORK_ENTRY_HREF` / `*_LOGIN_HREF` / `MACHINE_REPORT_HREF` / 两处 `<a href>`）⇒ 从 `/b/report/` 点进任何一页
  **地址栏都留在 `/b/report/…`**；从 `/w/` 直连进去则留在 `/w/…`（同一份文件、两条前缀都正确）。
- **判据**：`deploy/scripts/bmini-h5-verify-served.sh` 从「只判首页」扩为**逐页**（五页各自 `/b/report/<p>` 与 `/w/<p>`
  逐字节一致）；worker-h5 新增类级守卫「源码里不得再出现绝对 `/w/` 链接」；模拟器补 `no_report_rewrite` 红证形态
  （删掉 rewrite ⇒ 必红）。
- 边界（照实登记）：`/w/` 静态面仍可直连（兼容期，退役属 #7806 P3）；小程序侧的「一套」仍由 #7813 承接
  （把机台/计件/发货/返工搬进 bmini 原生页）。

### 手机端只留 `/b`：扫纸上的码进 `/b/report/`，页面就是经过多轮测试的 `/w` 报工面（2026-10-27，issue #7906）

用户 2026-10-27 16:47 逐字：「扫码洗水唛二维码还是进入 /w 页面，这个页面仍然没有合并替代 /b 页面的扫码报工页面」。

- **落点**：`/s/<短码>`、`/o/<短码>` 的 302 目标 = **`/b/report/?t=<token>&tenant_id=&tenant_code=`**（原来 `/w/`）。
- **页面本体一字未改**：`/b/report/` 在 nginx 里内部 rewrite 到 `/w/`（`deploy/swas/nginx.conf`）——
  文件仍只有 `/w/` 那一份（`.mjs` 的 MIME 由既有 `/w/` 块负责），页面仍是工人一直在用、经多轮现场测试的
  那套（报工 / 机台裁高 / 我的计件 / 拍照发货 / 返工记录）。
- **为什么不把页面复制到 `<静态根>/b/report/`**：`<静态根>/b/` 归 `bmini-h5-publish` 腿所有（覆盖/清理），
  放进去会被下一次发布静默删掉；rewrite 只加一层路由，零新增文件、不与任何发布腿抢所有权。
- **不变**：`/w/` 静态面继续可直连（兼容期）；bmini 的 `pages/worker/report/index` 只服务**小程序原生面**；
  `/i/<短码>` 补打落点未动。
- 已知边界（照实登记）：页面内「机台 / 计件 / 发货 / 返工」入口仍是 `/w/...` 绝对链接 ⇒ 点进去地址栏会回到 `/w/`
  （同一份页面、功能一致）。要连 URL 也统一，需把这 9 处链接改相对并同步更新 worker-h5 的 29 条判据 —— 另单。

### 加工单纸面与面料单同版式：6 列、不印「工艺」行（2026-10-27，issue #7909）

用户看到 #7901 的面料单结果后追加一句「**加工单也要移除**」⇒ 两型作业纸（成品帘「加工单」/
面料单「面料单」）现在**同一套 6 列**：`货号 | 颜色 | 门幅 | 数量 | 批号 | 备注`。

- **改后形态**：成品帘加工单也去掉「品名」列、「帘种」「尺寸」两列与「工艺」行；列宽与面料单一致
  （20/20/12/14/18/16，`批号` ≥16% 保住「17 位批号两行放得下」的下限）。
  `order_kind` 为 `processing` / `outbound` / 缺键（存量单）三种形态**列清单一致**（不随类型分叉）。
- **有意接受的信息收敛**（issue #7909 已登记）：加工单纸面不再有帘种 / 尺寸 / 工艺规格 ——
  车间认「定高买宽 / 双开 / 定型」看**水洗唛**（同一份工艺事实的另一张纸）或**屏幕**（生产明细页 / 加工单块）。
  纸面仍保留：抬头六栏、按套分块、数量 / 批号 / 备注、加工费组合行、左上角扫码报工码、`@page A4` + 分页不裁切。
- **连带收口**：`ProcessingDoc` 不再消费 `washLabelCraftMode()` / `washLabelSpecialOptions()` /
  `craftRowsWithoutDoorWidth()` / `orderItemCurtainType()`（不留「算了但不印」的暗面）；
  其余单据（水洗唛 / 报价单 / 销售单 / 发货单）的工艺面一字未动。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` 的「纸面列收敛：两型同版式」一组 +
  原「帘种列」「工艺行照水洗唛」「特殊选项」「取值源优先快照」四条**正面**判据改判为**反向**
  （不改判 = 那四条会变成缺陷的守护者）；列清单真值同步进 `test_print_media_matrix_guard.py` 的 C5 元组。

### 面料单纸面去掉「品名」列 +「帘种」「尺寸」列 +「工艺」行（2026-10-27，issue #7901）

用户 2026-10-27 发来「面料单 · 打印预览」截图（订单 `JG-20261027-5575`），圈了三处红框并附一句
「面料单移除红框的行列」。

- **改后形态**：面料单（作业单 `order_kind=outbound`）正文表 **6 列**：`货号 | 颜色 | 门幅 | 数量 | 批号 | 备注`；
  「工艺」行整行不印。列宽按 6 列重新分配（`批号` 仍 ≥16%，17 位批号两行放得下）。
- **为什么这三样**（不是「不好看」，是**在说假话 / 在重复**）：布料行的「帘种」恒 `—`；
  「尺寸」是行内约定（截图里 `0×2.8`）不是成品尺寸，抄下来不能裁；「工艺」行在面料单上只剩
  「加工费米数：10 米」，而「数量」列本来就是 10 米 —— 同一件事印两遍。商品身份仍由「货号 + 颜色 + 门幅」承担。
- **不变**：成品帘「加工单」九列 + 工艺行**一字不动**（定高买宽 / 双开 / 定型是车间认活的依据）；
  抬头六栏、按套分块、`@page A4`、分页不裁切、跨页表头重复、左上角扫码报工码、加工费组合行全部照旧。
- 判据：`frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` 的「ProcessingDoc 面料单」一组
  （含「同数据换 `processing` ⇒ 9 列 + 帘种列 + 工艺行都在」的起算点自证）。

### 智能派单：多套订单「合并派单」不再把同一张单重复提交（2026-10-27，issue #7904）

- **现场**（用户 2026-10-27 逐字「刚才多套面料订单做智能派单时报错了」，报「服务器错误」）：
  多套订单点「合并派单」拿到 500；**两套**的单更隐蔽 —— 弹「合并派单完成：1 单」，而实际一张加工单都没生成。
- **根因**：智能派单的池行是**逐商品行**的（一张多套订单 = N 行、同一个单号），而服务端是**一单一加工单**。
  前端把池行直接映射成 `orderIds` ⇒ 三套的单发成 `[X, X, X]` ⇒ 第 2 份撞唯一索引
  `uk_processing_orders_active` 把 PG 事务中止、第 3 份抛 `25P02` ⇒ 500「服务器内部错误」；
  顺带「成批预览」的应领米数 / 预计节省也按套数翻倍（违反「预览必须与落账逐值相等」）。
- **改后**：`orderIds` 去重、`batches` 仍**逐行**（一条指派都不丢）⇒ 一张单只派一次，预览米数与落账同口径。
  单套单 / 多张不同订单 / 加急插队（`pooled=false`）三种请求体逐字不变。
- 判据：`frontend/admin-web/tests/unit/lib/pool-board.test.ts` 的「多套订单：同一 orderId 的 N 行」一条
  （修前实跑读数 = `['o1','o1','o1','o2']`）。
- 有意留的后半（原判据里把这条缺陷钉成了「正确」）：服务端 `/dispatch`、`/preview` 收到重复单号时
  应 fail-closed 422 而不是 500 —— 登记在 issue #7904（重启条件：再现同类 500，或要把它做成幂等接口）。

### 打印收口到一处：发货单退场、加工单/面料单/水洗唛回到销售订单打印层、联合打印、打印流水（2026-10-27，issue #7902）

用户 2026-10-27 逐字：「移除发货单打印，当订单成功派单后，销售订单的打印预览也能打印加工单的水洗唛，
加工单/面料单，再加个一键打印全部单据的功能，把加工单的打印按钮移除掉，最终效果是统一到销售单上打印，
好处是操作人不需要到不同的单据操作打印了，然后把打印流水记录下来，能看到打印时间，操作人，单据类型」。

- **一个地方打纸**：销售订单详情页的打印层 = 报价单 / 销售单 / 加工单（面料单）/ 水洗唛。
  后两张**派单成功后**才出现（没有加工单 ⇒ 不出现，而不是点开一张空白的纸）；面料单（只裁剪）没有水洗唛。
- **发货单整体退场**：纸、组件、发货页「打印发货单」、发货记录页「补打」一并撤下；仓库改为在销售订单页出纸。
- **加工单生产明细页不再有任何打印入口**（含蓝牙无线打印）：入口随水洗唛搬到销售订单打印层，
  两条通道（系统打印 / 蓝牙直连）仍共用同一份纸面数据。
- **联合打印**（用户指定叫法）：预览层里勾选这次要出的纸（默认只勾当前正在看的那一份，纸是耗材），
  确认后**一张一张出**（四份纸的纸型不同，物理上必须换纸；浏览器也不保证连打不丢对话框），
  进度、下一张、随时结束都在屏上；每张出纸各记一条流水，同一次共享批次号。
- **打印流水**：时间 / 单据 / 操作人 / 纸型 / 张数 / 通道 / 结果（+ 订单号与状态快照、批次号、客户端 IP）。
  订单详情页常驻「打印流水」区块（最多 5 行，可展开）；订单列表新增「打印」列（已打印 + 最近时间，
  悬浮显示次数与具体单据），列表读数由服务端一次批量聚合，未打印是确定的「未打印」而不是空白。
- **口径**：流水只登记「已发起 + 结果」——浏览器确认不了物理出纸，不假装能确认；只算 `fired` 的行，
  失败那次不计入「已打印」。
- 边界（照实登记）：车间岗位要 `order:detail` 才能在销售订单页打水洗唛（用户已选该方案）；
  真机纸型/分页仍由打印介质矩阵守卫覆盖。

### 扫纸上的码回到经多轮测试的 `/w/` 报工页（2026-10-27，issue #7899）

用户 2026-10-27 15:16 逐字：「需要用 /w 的页面替代 /b 的报工页面，/w 的页面是经过多轮测试过的」。

- **纸上的码**（`/s/<短码>`、`/o/<短码>`）的 302 目标**改回** `/w/?t=<token>&tenant_id=&tenant_code=`
  —— 落地面是 `frontend/worker-h5`（**静态多页**：报工 / 机台裁高 / 我的计件 / 拍照发货，无前端路由、
  无启动器补救跳转），也就是工人一直在用的那一套。
- **为什么回退**：`/b/` 上的报工页是 #7812 P2a 的 MVP（只有扫一扫 + 一屏 + 报工 + 回执），
  与 `/w/` 的能力差距明显；且 SPA 落点要靠启动器 `redirectTo` 补救，今天已出过一次
  「第二次扫码地址栏对、页面渲染成商家首页」（#7889）。
- **不变**：`/b/` 的 bmini 报工页**保留**（小程序原生面 + 工人工作台内的「扫码报工」入口）；
  `/i/<短码>`（入库标签补打）仍落 bmini 的补打页；短码与 token 契约一字未动。
- **后续**：`/b/` 那页达到 `/w/` 的能力与稳定度（#7813 P2b/P2c）后，切回落点只需改 `REPORT_PAGE_PATH` 一条常量。

### 手机拍照入库：没认出商品 / 货号时，输货号或色名就出候选下拉，点一条即选中（2026-10-27，issue #7892）

- **用户诉求**（2026-10-27 逐字）：「手机端拍照入库如果未识别出商品&货号，要允许用户可以选择，通过输入模糊搜索下拉框来选中」。
- **改后形态**：零命中时不再要工人「先点搜货号、再在一整列按钮里找」—— 输入满 2 个字、停手约 300ms 自动出**下拉候选**
  （每条：货号 · 色号 · 门幅，最多列 8 条并说明「只列前 8 个」），点一条即成为待入库货号、下拉收起；
  不足 2 个字不发请求，直接提示还差几个字。
- **防错库存**：先搜「26」（慢）再搜「2659」（快）时，慢的那次结果会被丢弃，面板只留当前输入对应的候选
  —— 否则工人会把旧候选当成新查询的结果，选到别的货号就是错库存。
- **只读不变**：搜索与选择都不建品、不建单、不过账；建单 / 过账仍要工人核对实物 + 勾「我确认」。
- 判据：`frontend/bmini-app/tests/inbound-sku-suggest.test.ts`（C1~C6）与
  `frontend/bmini-app/tests/worker-inbound-page.test.tsx`（C17 / C18）。

### 扫纸上的码一次到位：302 直接把路由写进 hash，第二次扫码不再停在黄金策首页（2026-10-27，issue #7889）

- **现场**：第一次扫码进报工页正常；**关闭后再扫，地址栏已经是报工页、页面内容却是商家首页（黄金策）**。
- **根因**：302 只给 `?t=<token>`（search 段），hash 段是空的 ⇒ Taro 先按默认页初始化，再由启动器
  `redirectTo` 补救 —— 补救与路由初始化是**两个时序**，缓存命中、启动更快时稳定翻车（地址栏变了、内容没换）。
- **改后**：`/s/` `/o/` 的 302 目标追加 `#/pages/worker/report/index`（`/i/` 补打同理追加
  `#/pages/worker/reprint/index?code=<短码>`）⇒ 首屏即目标页，**不依赖补救跳转**；token 仍在 search，旧链接照旧可用。
- 质量守卫：服务端路由常量与前端注册路由**逐字一致**（`REPORT_ROUTE`/`LANDING_ROUTE` ⇄ `gaps.ts`），漂了即红。

### 三份纸（销售单 / 报价单 / 发货单）的加工项绑到商品行，扫码报工码从销售单迁到加工单，作业单纸面按两型命名（2026-10-27，issue #7891）

- **销售单 / 报价单补加工项**（用户逐字「销售单和报价单都缺了加工项」）：两份纸都按**商品行**在下方
  印一行加工项 —— 水洗唛式 `加工项：定型、韩褶 各 6.3 · 特殊选项：拼2次-布`（特殊选项与加工项同栏）。
- **发货单加工项改绑商品**（用户逐字「发货单的加工项需要和商品绑定…商品下面是加工项…都放在加工项那一栏里面」）：
  原表外一行（不绑商品）退场，改商品明细表内**每个商品行下方的子行**；加工费合计仍在（口径不变，
  = 行级落库 `processingFee` 求和）。
- **文案单一构建器**：三份纸共用 `frontend/admin-web/src/lib/processing-item-text.ts`（从 `ShipmentDoc` 上移），
  特殊选项取 `craftRowsWithoutDoorWidth()` 的同一份格式化 —— 不再各拼一份会漂的文案。
- **扫码报工码迁到加工单**（用户逐字「把销售单左上角的扫码报工二维码迁移到加工单打印上，这样设计才是合理的」）：
  销售单纸面**不再有**该码；加工单表头左上角印（码值逐字取服务端 `scan_url`，无码不画假码，短码不上纸）。
- **作业单纸面命名**（用户裁定「入口统一叫作业单；面料单就叫面料单，不要叫裁剪单」）：
  加工单纸面标题按作业单两型 —— 成品帘 =「加工单」、面料单 =「面料单」；面料单**不再提供水洗唛打印入口**。
- **加工单「工艺」按水洗唛形态分行**（用户逐字「加工单打印的工艺也参考水洗唛上的加工和特殊选项的展示方式」）：
  原先一整串「工艺：…；加工类型：…；打开方式：…；特殊选项：…；…」改为多行 `标签 值` ——
  `加工方式` 一行（复用 `washLabelCraftMode`）+ `特殊选项` 独立一行 + 其余工艺规格逐行（顺序沿用 `craftRowsWithoutDoorWidth`）。
- 边界（照实登记）：加工项数量单位仍按「米」（`OrderProcessingItem` 没有 `unit` 字段，出现按件/按孔的加工项需后端先补字段再改口径）。

### 工人手机上扫水洗唛/任务卡的码直接进报工页，不再被弹到工人工作台（2026-10-27，issue #7887）

- **现场**：工人手机（有工人身份、没有商家凭据）扫纸上的码，落在**工人工作台**而不是报工页。
- **根因**：商家面身份护栏（`useMerchantSurfaceGuard`）与首页初始化是**两个平级 effect**，
  它对"纯工人设备"**无条件**把人送回工人工作台 ⇒ 启动器随后要做的「把 token 交给报工页」被吃掉。
  落地参数（`?t=` 报工 / `?code=` 入库标签）此前只有首页初始化看得见，护栏看不见。
- **改后**：「落地参数在场 ⇒ 任何商家面守卫不得抢路由」收成**一句判据**（`hasLandingIntent()`），
  护栏与首页初始化都问它。顺带修好**同一类**的老问题：`?code=`（入库标签补打）在工人设备上
  自 2026-10-08 起也是被弹到工人工作台（今天换成 `/b/` 落地面才被看见）。
- **不受影响**：PC「手机端」码（`?qr=<票据>`）的去处不变 —— 工人扫码仍进工人工作台（判据里有负控）。
- 边界（照实登记）：落地参数在本次会话里留在地址栏（不像 `?qr=` 那样用过即抹），
  同一标签页内之后手动打开商家页时护栏不再拦 —— 工人设备本来也进不去商家面（服务端 403 兜底）。

### 加工单生产明细页去掉「生成二维码（测试用）」按钮：正式发码只留水洗唛部位码与撤销 / 重发（2026-10-27，issue #7882）

- **用户诉求**（2026-10-27，截图指向页头按钮）：「删掉这个按钮」。
- **改后形态**：加工单生产明细页页头不再有「生成二维码（测试用）」入口，其弹层（逐部位出码 / 复制单号 / 复制短码）一并删除；
  正式发码路径不变 —— 洗水唛上的部位码（每部位一张，权威扫码入口）+「撤销二维码」后的「重新生成二维码」。
- **边界**：不动 `processing:manage` 权限口径，不动撤销 / 重发端点与纸面水洗唛字段；该测试入口本就不写库。
- 判据：`frontend/admin-web/tests/unit/pages/processing-orders-production.test.tsx` 的 `#7882` 反向用例（有 manage 权限也取不到按钮与弹层）。

### 工人手机扫「手机端」码不再被踢回登录页：保持工人身份、直接进工人工作台（2026-10-27，issue #7878）

- **现场**（用户 2026-10-27）：「用管理员可以免登录，但是工人账号不行」—— 手机上已用「工人登录」（工号 + PIN）
  登录过，再扫电脑端「手机端」二维码仍回登录页。
- **根因**：扫码兑换只做**商家会话**（JWT + cookie），而工人身份是另一套载体（`X-Worker-Session-Id` 的
  `worker_sessions` 行）；工人设备没有商家凭据 ⇒ 商家首页「未登录 ⇒ 跳商家登录页」先把它踢走。
  且工人账号无法登录 PC 控制台（现取：`workers=4 / workers_with_username=0`）⇒ PC 侧永远只可能签发商家票据。
- **改后**：手机端**有工人会话**时扫码 ⇒ **不兑换**商家会话（也不把 PC 的商家令牌落到共用车间设备上）、
  抹掉 `?qr=`、直接进**工人工作台**；商家链路一字未改。商家入口页把「纯工人设备 / 工人扫码落地」
  的判定提到 `checkAuth()` **之前**，不再出现「先被踢到商家登录页」的时序。
- 边界（照实登记）：工人手机上不再能通过扫「手机端」码变成 PC 上的商家身份（共用设备上这是**安全改进**）；
  商家要用那台手机 ⇒ 走「员工登录」tab。工人会话本身不续期（仍是 30 天闲置窗口）。

### 扫加工单/水洗唛上的码直接开手机端报工页，不再出现 /w 路径（2026-10-27，issue #7879）

用户 2026-10-27 逐字：「从加工单的二维码上扫码现在跳转的仍然是 /w 页面，这个页面为什么没有合并到 /b 页面？」
「把跳转链接 /w 改成 /b，统一进手机端页面，不要再出现 /w 路径」。

- **纸上的码 302 目标改成 `/b/`**：`GET /s/<短码>`（水洗唛 / 工位贴纸）与 `GET /o/<短码>`（加工单级）
  现在跳到 `/b/?t=<token>&tenant_id=…&tenant_code=…`（改前是 `/w/?t=…`）。**查询串一字没动、只换落地面**
  ⇒ 已印在纸上的码继续有效，不用重印。
- **扫码落地面 = 手机端报工页**：`/b/` 上原来**没有任何人读那个 `t`** ⇒ 工人扫开自家纸上的码只会停在
  商家首页。现在启动器把 token 交给报工页（扫一扫 / 输码 → 一屏：套号 / 部位 / 工序 / 应做 / 进度 → 报工 → 回执），
  扫码后**不必再手输**。
- **小程序侧同一套**（用户同日「扫码报工页面也要进入小程序，和手机端都应该一套」）：扫普通链接二维码打开
  小程序（A 档）时微信把整条链接放进进入参数，解析与 h5 **共用同一个解析器**；一套代码两个编译目标，
  页面里不判平台。
- **新手机首次扫码**：本机还没有工人身份 ⇒ 页面明说「工号 + PIN 登录」并给入口，**登录成功回跳报工页继续报
  这一笔**（不再停在登录页、也不会落到商家菜单把手里的活丢掉）。
- **`/w/` 转入兼容期**：直接打开 `app.migaozn.com/w/` 仍可用，但它**不再是任何跳转的目标**（退役另单）。
- 边界（照实登记）：纸上的普通链接二维码要**直接打开小程序**还需一步外部输入（小程序后台配
  「扫普通链接二维码打开小程序」规则）；小程序发版是人工环节（`/b/` 网页版自动发布）；
  记账口径一字未动（`done_at` / 计件单价固化 / 幂等键全在服务端）。

### 扫码报工恢复可用：PostgreSQL 无法推断 `CONCAT` 内的参数类型，扫码整条 500（2026-10-26，issue #7874）

- 工人端「扫码即报工」在生产上改前**整条 500**（屏上红字「服务器内部错误」）：打包工序判据
  `ProductionWorkLogMapper#countPackerLogs` 把关键词参数直接塞进 `CONCAT('%', ?, '%')`，而 PostgreSQL 的
  `CONCAT` 是 `VARIADIC "any"` ⇒ 连接串 `stringtype=unspecified`（本仓生产口径）下**解析期**就报
  `could not determine data type of parameter $4`，与传什么值无关、每次都炸；
- 修法 = 参数显式 `CAST(#{keyword} AS text)`（`LIKE '%' || … || '%'` 形态不受影响，见守卫的边界登记）；
- 判据 = 真库测试（改前逐字复现该 `PSQLException`、改后绿：打包工 1 / 非打包工 0 / 换关键词 0）+
  类级守卫（全部 mapper 注解 SQL：`CONCAT(` 里出现未 CAST 的 `#{…}` 一律判红）。

### 洗水唛：「颜色」那行文案改「货号」+ 末行新增「布料批次」（2026-10-26，issue #7872）

用户 2026-10-26 逐字：「这里的颜色文案改成货号，右侧的内容不要变化了，再加一个布料批次号，放在最下面，
布料批次：xxx」。

- **只改文案、值一字不动**：原来印 `颜色: 2659-01 桂月白露`，现在印 **`货号: 2659-01 桂月白露`**
  （右侧仍是该行的颜色内容，不加字、不换值）；
- **纸面末行新增「布料批次」**：`布料批次: PC-20261026-0001`（= 这一行被指派的面料批次号，与加工单 A4
  纸面的「批号」列同一份真值）；
  - 还没指派批次 ⇒ 如实印 `布料批次: —`（未指派 ≠ 系统没有这个字段）；
  - 该商品行没有快照数据（对不上部位）⇒ 这行**不出现**（不把所有缺失都画成「未指派」）；
- 两条打印通道（系统打印预览 / 蓝牙直连）读**同一份**纸面内容清单 ⇒ 纸面自动一致；纸型不变（仍 50mm × 150mm，
  垂直预算重算后余量 25.51mm）。

### 加工单打印移到「加工单生产明细」页：与洗水唛同层、统一收口到一个「打印」（2026-10-26，issue #7870）

用户 2026-10-26 逐字：「加工单打印移到加工单和水洗唛放一起，也想订单一样统一收口到打印按钮」。

- **订单详情页**的打印层只剩 **销售单 / 报价单 / 发货单**（加工单标签退场）—— 那张 A4 纸是车间用的，
  不该挂在销售面里；
- **加工单生产明细页**（`/processing-orders/{id}/production`）的页头按钮「打印任务卡」改为 **「打印」**：
  同一个打印层里用单据标签在 **水洗唛（任务卡）/ 加工单（A4）** 之间切换，默认仍是水洗唛
  （任务卡留痕、蓝牙无线打印、Ctrl+P 缺省目标都不变）；
- 加工单纸面读的是**订单详情**（与订单详情页打印同一份 DTO，不另拼字段映射）⇒ 该标签需要
  `order:detail`：无此码的岗位（如质检员）不显示「加工单」标签、水洗唛照旧可用（入口同码显隐）；
- **打印留痕不扩大**：`print_count` 只记水洗唛（任务卡）那一次，打 A4 加工单不计数；
- 退场：加工单预览的「还没有可扫二维码」提示（issue #6867）—— 纸面自 issue #7219 起**不印 QR**，
  该提示与实际不符；生产明细页本来就有「重新生成二维码」入口，补码能力没有损失。

### 订单详情「收货信息」显示物流方式与物流公司（2026-10-26，issue #7850）

订单详情页的「收货信息」块此前只有收货人 / 联系电话 / 收货地址三行 —— 而这两项自下单必填后
一直存在订单上，商家却看不到这一单走快递还是物流专线、哪家承运。

- 该块补两格读数：**物流方式**（`express` ⇒ 快递 / `logistics` ⇒ 物流/专线，复用 `frontend/admin-web/src/lib/logistics.ts`
  的既有词表）与**物流公司**（下单/带出的承运商自由文本）；
- 缺值（存量单两列为 NULL）两格印 `-`，**不臆造「快递」**（未登记 ≠ 快递）。

### 加工单生产明细按行展示「特殊选项」（2026-10-26，issue #7851）

- 生产明细页页头新增**逐商品行**的「特殊选项」（如 `拼1次、接高`），与「加工费组合」同属页头块：
  服务端会按 `processing_info.specialOptions` 插工序 + 计件（`拼1次-布` / `接高-布`），
  此前车间在「工序进度」看得到这几道活、却看不出它们来自哪一行。
- 取值走工艺规格的同一份定义（去空、`、` 连接，与订单详情 / 水洗唛纸面同源）；
  存量单**缺键 / 空数组** ⇒ 该行整块不出现（不写 `—`、不留空块）。

### 下单页②特殊选项的勾选态 = 生效集：系统推导并入的项（拼1次 / 接高）也显示为选中（2026-10-26，issue #7849）

用户 2026-10-26 逐字：「推导出拼一次，但是在特殊选项中没有选中」。

- **勾选态 = 生效集**：那一排 chips 与「② 加工项」收起态摘要的项数，从此按「人工勾选 ∪ 系统推导 − 不采纳」
  渲染。改前只显示人工勾选态 ⇒ 同一屏里推导行写「已并入特殊选项（⇒ 插工序 + 计件）」、chips 却未选中，
  而落库 / 插工序 / 计件一直按生效集算 —— 界面在骗人（与判据 26「勾选上的和显示的不一致」同一类）。
- **交互不变**：取消一个推导进来的项 = 记「不采纳」（`rejectedDerivedOptions`），再勾回 = 「采纳」；
  商家人工勾选的项照旧写 `craft.specialOptions`。推导 / 落库链路一字未动。

### 订单 / 加工单 / 发货标签补「安装位置」「安装小区」（2026-10-26，issue #7856）

用户逐字：「订单，水洗唛，成品出库单，发货联上还缺了一个信息，窗帘的安装位置，是卧室还是阳台，
还有客户要求我们备注窗帘未来安装给哪个小区」「这些水洗唛，入库单，发货联标签都要加上帘种，和安装信息」。

- **安装小区**（订单级语义）：建单 `POST /api/admin/orders` 与改单 `PUT /api/admin/orders/{id}/content`
  新增请求字段 `installCommunity`（归一：去首尾空白、内部换行折叠为空格；≤40 字，超长 **422**；
  改单**未传 ⇒ 沿用原值**、空串 ⇒ 清空）；订单详情 `GET /api/admin/orders/{id}` 透出同名字段
  （= 明细里**第一条非空**）。
- **安装位置**（件级 = 一扇窗 = 一行）：走既有 `items[].processingInfo.installRoom`
  （与 `curtainType` / `remark` 同一载体），商家侧随行填写，≤12 字。
- **不改数据库**（用户当场裁定「不能作为订单基础字段吧？」）：两值都落
  `order_items.processing_info` 顶层（**已登记** JSONB；`orders` 仍 24 列、`order_items` 仍 32 列、
  **无迁移**）。写侧单点（`OrderService.persistOrderItems`）把订单级「安装小区」扇到该单每一行；
  **加工单快照**（水洗唛读的那份固化真相）随生成逐行带上两键，**缺值不落键**。
- **工人端发货标签**：`GET /api/worker/shipment/orders` 每行新增 `curtain_types`（该单全部部位的帘种，
  去重、按部位序 `/` 连接）、`install_community`（安装小区）、`install_rooms`（安装位置，去重、按部位序
  `/` 连接）；**缺值不下发该键**（前端缺值不印，不印孤立分隔符）。
- **水洗唛纸面**（同批用户逐字）：`褶法` **去前缀**（「褶法：去掉，只保留后面的文字，和工艺一样，一行展开」）、
  `货号` → **`颜色`**（「货号不要展示sku，展示颜色的内容」）、`部位` → **`帘种`** 且紧跟颜色行下面
  （「再加个帘种，放到货号下面」）、新增 **`安装小区` / `安装位置`** 两行；二维码**不沉底**
  （「跟文字隔两行即可，要离底部虚线留空」⇒ 正文后两行 + 纸底 6mm 留白，系统打印与蓝牙直连两条通道同口径）。
- **发货联（工人端 50×70）**：地址之后新增 `帘种` / `安装小区` / `安装位置` 三行（去重、部位序 `/` 连接；
  **缺值整行不印** —— 选填附注不白吃 50mm 版心）。
- **成品入库标签（工人端，打包报工卡【打印入库标签】）**：`部位` 行改 **`帘种`**（值仍取部位码的
  `position_kind`，缺值回落到快照 `curtainType`），帘种之后新增 **`安装小区` / `安装位置`** 两行
  （读订单行 `processing_info`；空值整行不印）。
- 边界（照实登记）：只上纸（水洗唛 / 发货联 / 成品入库标签），**不参与**算料 / 计价 / 派工 / 库存 / 检索；
  布料入库标签（货号/色号/门幅/米数/批次/缸号/单号/入库日期）**不加** —— 布料卷没有安装信息。

### 水洗唛单号去 `JG-` 前缀、只留底部虚线（2026-10-26，issue #7839）
### 任一工序工人都能报返工：这一笔改记为返工（回退进度与计件）+ 生成返工单 + 手机端「返工记录」（2026-10-26，issue #7860）

用户 2026-10-26 逐字：「质检不能绑定死打包工序，需要允许任一工序工人报返工，另外需要在工人手机端展示报返工的加工单列表」
「报返工的那个工序不能计件的，只报返工，生成返工单，pc端的 返工单列表要能看到这次的返工数据」；
追问「刚自动记的那一笔怎么处理」时选「把刚自动记的那一笔改记为返工（回退进度与计件）」。

- **报工屏「返工」区块**：任一工序工人扫水洗唛后都能报（**不**看打包工序、**不**看「质检」页是否开通），
  写明问题说明（必填）即提交。服务端把这件这道活、**本人最近一笔「正常」报工改记为返工**：
  `done_qty` 退回该笔合格数、`done_at` 清空、状态回「待做」⇒ 计件随之归零（聚合只算正常，不另算一次钱），
  并落一张 `source=worker` 的**返工单**（工序 / 数量 / 报工人 / 原因 / 被改记的报工行）。
- **加工单不再全绿 ⇒ 回到「加工中」**：避免「单子已完工、工序却没做满」的自相矛盾读数。
- **PC「返工单」列表**新增「来源（售后 / 车间返工）· 关联加工单 · 工序 · 数量」列，「建单人」合并为「发起人」；
  车间报的返工单同样可开工 / 完工 / 取消（完成时无售后单 ⇒ 不回写任何售后状态）。
- **手机端「返工记录」页（`/w/rework.html`）**：列出有返工报工的加工单（加工单号 / 订单号 / 返工笔数 /
  返工数量合计 / 涉及工序 + 数量 / 最近返工时间 / 原因）；可见性 = 工人档案里勾了「返工记录」的工人
  （默认不含，逐人开；报返工的**写**准入与它无关）。
- **新增返工单即发站内通知**（用户同日追加「新增返工单需要产生通知消息」）：两个来源都触发 `rework_order_created`
  （系统模板 + 规则 V200），通知带返工单号 / 加工单号 / 工序 / 数量 / 原因 / 来源，落地页 =「返工单」列表；
  发送失败不影响返工单落库（fail-soft）。
- 边界（照实登记）：成品入库不因返工自动回退（那是商家侧「撤销入库」的动线）；报工明细的「不可变」
  在本裁定下出现**唯一**例外 = 改记，可改列只有 `work_type` / `qualified_qty`（数量、单价快照、报工人、
  领活时刻一律不动）；返工不参与计件，未新增任何金额算法。


### 工人扫水洗唛 = 自动报工；打包工序报工即自动成品入库 + 打印入库标签（2026-10-26，issue #7845）

用户 2026-10-26 逐字：「现在还是不能扫码直接报工，而且底部的重扫按钮先移除，当前点击跳转后是手输短码，
这个功能不需要，没什么用」「只有打包工序绑定了成品帘入库，如果是打包工人，那扫码后除了自动报工，
还需要生成成品入库单」「打包通常是最后一个工序，打包扫码报工时就需要确认质检结果和成品入库&打入库标签」。

- **扫码即报工**（`/w/`）：扫到部位码后，若这道工序由**工人档案唯一确定**（`determined_by=worker`，即 #7749 的
  绑定工序）⇒ 直接提交报工（不再点【报工】），屏上写「已自动报工」；未绑定 / 工序未确定 / 批次没填 / 质检工序
  仍停在原屏（改前行为一字不变）。刷新 / 重复扫同一张码不会重复记账（幂等键 + 服务端已无待报工序）。
- **打包工序 ⇒ 自动成品入库**：打包报工成功的那一次，按这张水洗唛（套 × 部位）生成**成品入库单**
  （`source=packing`、一行、分配成品仓仓位）；回执带 `finished_inbound {inbound_no, bin_code, label, quality}`。
  幂等：同一张唛再报一次返回既有单据；订单打包动作（发货前的打包）改为**只补未入库的部位**，不再整单跳过。
- **报工页「成品入库」卡**：质检结论（无记录 = 正常）/ 入库单号 / 仓位 / 标签逐行 + 【打印入库标签】
  （独立文档 `@page 50mm 70mm`）。原「成品出库」按钮与页面上的出库请求撤下（出库留给发货 / 商家侧）。
- **移除**：底部「重扫」按钮（3 处）；「输码（短码 / 加工单号 / 订单号）」手输屏 —— 没有码时只给一句
  「用水洗唛上的二维码扫一次」。
- 边界：返工 / 报废**不入库**（那两笔是"这件没做好"）；自动报工只记「正常」，工人端没有返工/报废入口（本轮裁定）；
  质检结论只显示、不作拦截；`/w/` 与 bmini 报工页的合并见 #7813（未完成）。

### 工人报工屏补「加工费组合」一行、撤掉实际褶倍、算料公式只印公式名（2026-10-26，issue #7842）

用户 2026-10-26 逐字：「工人报工页面缺乏加工费组合中倒幅，超高 韩折 定型信息，可以参考 pc 端这样展示即可，
移除实际褶倍，算料公式只需要展示韩褶公式或者褶倍公式，后面的详细算法不要展示，可以移除」。

- **补「加工费组合」**：工人屏「本部位生产信息」新增一行 `加工费组合`，值 = 该订单行选配的加工项
  （屏上 `定型、韩褶、超高、倒幅` 顿号并列）。成员由服务端下发（新键 `fee_combination_items`，
  与取价用的组合键成员**同一份** `ProcessingFeeQueryService.featureNames` ⇒ 工人看到的组合 = 商家配价的组合）；
  去重保序、缺值 / 空数组整行不渲染。机台屏（一体机）同表同口径，一并可见。
- **移除实际褶倍**：`fullness_actual` 自此不再上工人屏（#7636 起它曾是唯一褶倍行）；机台屏手写的
  「褶倍」行（读订单档位倍数）**不动**。
- **算料公式只印公式名**：`韩褶公式：6.6×2−0.3 = 12.9 ÷ 0.25 = 51.6 → 52折 → 0.25×52+0.3 = 13.3米`
  ⇒ 屏上只留 `韩褶公式`（倍数法同理留 `褶倍数公式`），推导链不上屏。截断只做一次（共享表），
  公式名仍由算料引擎产出，Java / TS 侧不自拼第二份标签表。
### 修「扫码免登录」恒失败：axios 解包漏一层（`res.data.ticket` → `res.data.data.ticket`）（2026-10-26，issue #7840）

- **症状**：顶栏「手机端」弹层**每次**都显示「免登录码暂时生成失败」，二维码永远是裸入口 ⇒ 扫码后仍要登录。
- **根因**：`request` 的响应拦截器返回的是 **AxiosResponse**（本仓惯例 `res.data.data`），首版读成
  `res.data.ticket` ⇒ 恒 undefined ⇒ 抛「empty ticket」进失败态。**请求其实是 200** —— 所以既没有网络错误提示、
  也没有任何 toast（这正是一眼识别「解包错而非网络错」的形态）。
- **改后**：按惯例解包 `response.data.data.ticket`；测试 mock 同步改成真实返回形状（否则永远抓不到这类错）。
  失败态的**诊断码**（`（status=…）`）保留上屏 —— 本次就是靠它排除了网络原因。

### 水洗唛/加工单纸面：体现加工费组合（超高倒幅）、颜色改货号、行格式 `A: B`、折行印全文 + 头尾虚线（2026-10-26，issue #7833）

用户 2026-10-26 逐字：「JG-20261026-8172 这个加工单有超高倒幅，但是在加工单的各个环节都没有体现出来，
打印的洗水唛中也需要体现加工费组合中的信息，加工方式这几个字可以移除，打印后的结果出现了文字缩写，
有没有办法在打印预览就发现文字会被缩略然后自动去换行打印？」「把定高买宽和定宽买高的工艺规格信息
不要展示在洗水唛上，另外订单号是否可以短一些，能否参考别人的做法」「头尾加下虚线，这样能清晰知道界线」
「把颜色改成货号，格式都改成 A: B，现在是缺了中间的：」「打印的褶法中的韩褶改成韩褶公式+折数，
现在是缺了公式这两个字」。

- **加工费组合（= `processingItems[].name`，超高 / 超宽 / 倒幅就在里面）上纸**：水洗唛的加工行**并入**
  组合项（`韩褶 · 超高 · 倒幅 · 双开 · 定型`）；A4 加工单每套块内新增「加工费组合」行；加工单生产明细页
  页头新增整单并集。取值口收敛到 `lib/processing-combo.ts`（四个面共用一份，缺值不编造）。
- **水洗唛字段改判**：① 去掉「加工方式」四字前缀（只印值）；② 不再印加工类型（定高买宽 / 定宽买高）；
  ③ **颜色 → 货号**（快照 `sku`，车间靠货号对布；缺值该行不印）；④ **所有带标签行格式 = `标签: 值`**
  （补上中间的冒号）；⑤ 第一行改印**加工单号**（`单号 JG-…`，17 位订单号不再上纸 —— 用户选定
  「只留加工单号，删掉订单行」；订单号仍在系统里可查）；⑥ 褶法值 = **`韩褶公式 52折`**
  （补上「公式」二字；无折数 ⇒ `韩褶公式`，倍数法不变）。
- **纸面不再缩略**：标签行去掉 `truncate` / `line-clamp`（位图通道去掉行数预算）⇒ 长值一律**折行印全文**；
  真装不下时「打印预览」的纸面自检如实报出**第几张超出多少 mm**（新增 `overflowSheets`），不静默裁切。
- **头尾虚线**：每张水洗唛上、下各一条虚线（系统打印与蓝牙直连两条通道同口径），一眼看出界线。
- 边界（照实登记）：纸型仍固定 50mm × 150mm；位图通道受打印头 384 点（有效 48mm）限制，
  与预览 50mm 的 2mm 差仍是物理上限；货号来自加工单快照，存量快照缺 `sku` 时该行不印（不拿颜色顶替）。
### 「手机端」弹层取票失败不再卡死：取票中不画码、失败自动重试并有「重试」出口（2026-10-26，issue #7834）

- **改前**：弹层打开时只向服务端要**一次**免登录票据；那一次撞上发布滚动窗口的瞬时 502，弹层就被永久钉在
  「免登录码暂时生成失败」，二维码是**裸入口** ⇒ 扫码后仍要登录（用户 2026-10-26 13:55 截图复现）。
  另外取票是异步的，弹层刚出现的几百毫秒里画的也是裸码 —— 手快的人扫到的正是「要登录」的那张。
- **改后**：弹层三态 —— 取票中显示「正在生成免登录码…」（**不画码**）→ 就绪画带票据的码 → 失败画裸码 +
  「重试」按钮；失败按 1.5s / 4s / 10s 自动重试（封顶 6 次），成功即自动恢复，用户无需重开弹层。
- 失败原因落 `console.warn('[qr-ticket]', status, …)` 与弹层节点的 `data-diag`（只给排障看，不上屏）。

### 水洗唛改 50×150、字号加大、按开数默认出 N 份（2026-10-26，issue #7816）

用户 2026-10-26 逐字：「水洗唛长度不足，设置为打印50*150，另外如果订单是双开的要打印两份，单开的要打印1份，三开打印3份，4开打印4份，这个都要在打印预览中默认设置好」「另外反馈字体还是太小，可以再大一点」「要体现出是否采用的韩褶公式以及韩褶的折数，用一个字段表示即可」「把订单号放到第一行，客户那一行上面，移除加工单号，二维码放到底部居中，移除扫码报工和短码文字，二维码可以放大一点，移除交期字段」。

- **纸型固定 50mm × 150mm**（介质 `label-50x70` → `label-50x110`；作废 #7776 的「纸长按内容撑开」）——
  系统打印的 `@page`、打印预览纸框、蓝牙直连的画布高度仍读**同一份**介质；
- **字号加大**：正文 9pt → **12pt**（抬头 14pt / 副标题 10pt）；二维码 45 → **80 CSS px** 并**底部居中**；
- **默认份数 = 打开方式开数**：单开 1 / 双开 2 / 三开 3 / 四开 4（缺省 1，表外开数如实 N）——
  打开打印预览就按张展开、点「打印」直接出 N 份；蓝牙直连同一口径（两条通道共读 `washLabelCopies()`）；
- **新增「褶法」行**：`褶法 韩褶 52折` / `褶法 倍数法`（由算料公式串 + 总褶数判定；判不出就不印，不猜）；
- **字段重排 / 退场**：订单号提到第一行；**加工单号、交期、扫码报工、人可读短码退场**。
  ⚠️ 短码退场意味着纸上不再有手输降级入口（`docs/design/worker-h5-scan-and-report.md` §1.4 随之作废）：
  扫不出码时走屏幕 / 重新出码 —— 这是本次裁定的取舍，登记为**接受的缺口**。

### 拍照入库「提交过账」被拦时，说明就落在按钮上方（工人不再看到「点了没反应」）（2026-10-26，issue #7822）

**改前**：手机上点「提交过账」被拦下（没勾「我确认」/ 卷长空着 / 零命中没选货号 / 服务端 400-422 拒绝）时，
说明只出现在**页面顶部**；而确认卡是长表单，工人必须滚到最底部才够得着按钮 ⇒ 提示被折在视口之外，
屏上零变化、一个请求都没发 —— 用户逐字「识别后点击提交过账，页面没有反应了」（线上实测：按钮在屏内
`top=588`、提示横幅 `top=-170`）。

- 拦截与失败文案改为渲染在「提交过账」**正上方**（缺什么：勾确认 / 填卷长 / 选货号；服务端拒绝的原话也在这一行），
  页面顶部横幅只留拍照 / 识别 / 搜索这类与提交无关的失败（同屏不重复说同一件事）；
- 建单 + 过账期间按钮显示「提交中…」（原来只灰一点，30 秒级别的请求期间没有任何"在处理"的表达）；
- 确认框**没弹出来**时明说「这张单没有提交：确认框没能弹出来。请再点一次」——原来它和「工人点了取消」
  是同一个返回值，弹窗失联时页面静默不动（工人点取消仍然不给提示：那是他的选择）。

### 手机端「扫码即登录」：PC 已登录时二维码自带一次性票据，手机扫码免密进入（30 天登录态）；登录自检可在登录页 `?diag=1` 查看（2026-10-26，issue #7825）

- **改前**：顶栏「手机端」二维码只是一条裸链接（`https://app.migaozn.com/b/`），不带任何登录交接 ⇒
  换浏览器 / App（微信 ↔ 相机 ↔ Safari）、或本机存储被清、会话过期后，**每次扫码都要重新输**
  「用户名@企业编码 + 密码」（用户原话：「现在每次扫码后都要重新登录，不能保持登录态吗」）。
- **改后**：打开弹层时 PC 侧签发一张 **120 秒、单次有效** 的二维码票据（`POST /api/auth/qr/ticket`，**需已登录**；
  JWT 类型 `qr_login`，与 access / refresh **互不可用**），二维码内容 = 入口地址 + `?qr=<票据>`；
  手机 H5 启动时兑换（`POST /api/auth/qr/exchange`）**直接拿到与密码登录同一套**的 30 天会话
  （access token 2h + HttpOnly `refresh_token` 30 天），兑换即吊销票据（再用即 401），地址栏随即抹掉票据。
- **兜底**：票据签发失败 / 过期 ⇒ 弹层降级为裸入口（扫码后照旧在手机上登录），不会画一张「扫了没用」的码；
  手机上兑换失败也**不会**把已经登录的会话踢掉。
- **探针**：H5 记录登录态续期结果（成功 / 无 cookie 401 / 503 fail-closed / 网络 / 扫码兑换），
  登录页 `?diag=1` 可看最近 20 条 —— 下次「又掉线」能读到原因，不再靠猜。

### 入库标签改 50×80mm：去掉顶部商品名、加印入库日期、色号不再被挤成省略号、二维码移到底部（2026-10-26，issue #7820）

用户 2026-10-26 逐字：「入库打印标签需要移除顶部的商品名，增加入库日期，色号不要有遮挡，可以把二维码放到底部，改成50*80的尺寸。另外字体大小要合适，保证美观」。

- **版面**：纸型 30×40mm → **50×80mm 竖版**（介质真值仍只在 `frontend/admin-web/src/lib/print-media.json` 一份）；纸宽 50mm > 打印头 48mm ⇒ 出图按有效打宽 **384×640 dot**，右侧约 2mm 打不到。
- **内容**：自上而下 = 货号 → 色号 / 门幅（**全宽**，两行内放下；放不下先缩字号，最后才可见省略号）→ 米数 → 批次 / 单号 / **入库日期** / 缸号 / 送单 → 分隔线 → **二维码（水平居中）** → 短码。
- **字号**：货号 ~4.2mm、短码 ~3.2mm、色号/米数 ~3–3.5mm、其余 ~2.8mm（旧版字段只有 ~1.25mm）。
- **入库日期**取服务端 `InboundLabelView.inboundDate`（= 收货日期，**不是** created_at），**零后端改动**；字段为空则整行不画。
- 扫码内容与短码不变（`https://app.migaozn.com/i/<8 位短码>`）⇒ 已打印的旧标签照旧可用。

### 小程序工人工作台有了「扫码报工」，入口按后台菜单开关显隐（2026-10-26，issue #7812）

用户 2026-10-26 逐字「P2（把报工/扫码也搬进小程序）现在就要做」—— 收口方向见 #7806：手机端统一到
`frontend/bmini-app`（一份代码出小程序 + `/b/` 网页版）。

- **小程序内可直接报工**：工人工作台第一张卡「扫码报工」→ 扫一扫（h5 产物里没有原生扫码 ⇒ 自动只给手输码）
  → 一屏（第 N 套 / 帘种 / 工序 / 应做数量 / 本套进度）→ 报工 → 只按服务端回执显示「下一道 / 本套已完成」；
- **旧码不再逼人猜**：一张旧码进「选套 → 选部位」两步，**绝不默认第 1 套**；工序没确定时**不出报工按钮**；
- **返工 / 报废 / 裁剪批次**照旧可记（非「正常」显式记 0 合格，裁剪批次由服务端硬闸）；
- **后台「设置工人端菜单」终于生效**（商家反馈的缺陷）：扫码报工 / 拍照发货 / **待发货单**按开关显隐；拍照入库、补打入库标签
  是工人面固有入口恒显示；读不到开关 ⇒ **按全开显示并说明**（不把活挡在门外）；未登录不显示任何功能卡；
- 记账口径**一字未动**（扫码 = 开工/领活、`done_at`、单价在报工那刻由服务端固化）；报工写入口仍是
  `services/productionService.ts` 那**一份**（只补了「旧码选择」与「401 可分辨」两处，离线队列不受影响）。
- 边界：机台/裁高、精裁清单、质检、成品标签打印仍在 `/w/`（P2b）；`/w/` 不下线（纸上已印的码还在用）；
  真机未验证；小程序版本需人工在微信后台上传发布。

### 拍照入库：识别成功时不再在页面顶部弹二维码过程告警（2026-10-26，issue #7818）

用户 2026-10-26 真机截图逐字：「拍照入库上面的那行二维码说明相关的字为什么会出现，移除掉」。

- **改前**：本机没解出二维码、服务端再认回来（**正常路径**，识别结果可用）时，页面顶部常驻两条淡黄告警
  ——「这张照片里没找到二维码。」「照片里的二维码没认出来，系统换一种方式再认了一次（会稍慢一点）……」；
  切到「入库标签」步还跟着不走（那一步「下面的结果」已经不在屏上）。
- **改后**：识别链**不再向页面投放过程叙述**（`RecognizeFlowResult` 没有 `notices`）；要不要人工核对由
  **确认卡**说清（卡标题「识别完成，请核对」/「请手工录入（识别不确定）」+ 服务端 `message` 原样上屏）。
- 不动：先本机解码、解不出才问模型的成本守卫；补打页「没解出码 ⇒ 重拍 / 手输短码」的可行动提示；
  标签预览画不出来仍要上屏。

### 工人端菜单新增「待发货单」开关（与「发货」分开勾选）（2026-10-26，issue #7814）

用户 2026-10-26（商家后台「设置工人端菜单」截图）逐字：「新增的工人菜单在这里也要能设置」。

- 工人端页面闭词表新增 **`to_ship`（待发货单）**，商家在「员工 → 工人档案 → 设置工人端菜单」里能看到并勾选它；
- 与既有的 **`shipment`（发货 = 拍照发货，写面）** 分开：两个能力可分别显隐（合成一个键的话，
  想关掉其中一个就得两个都关 —— 而菜单开关是显隐，关错了现场就没入口）；
- 网页工人端 `/w/` 的「发货」入口改由 `to_ship` 控制；**已收窄页面集的工人需在后台补勾「待发货单」**
  （现库里只有 4 个测试账号属于收窄集，真实租户的工人是默认全开，不受影响）；
- 小程序/`/b/` 工人工作台的入口显隐随同一份 `pages` 生效（issue #7812 落地）。

### 工人工作台新增「待发货单」：全完工订单一屏可见（2026-10-26，issue #7806）

用户 2026-10-26 逐字「w能不能合并做到/b功能里面，不要区分，这都应该属于手机端的功能，未来都要进入小程序的」
—— 手机端收口到 `frontend/bmini-app`（一份代码同时出小程序与 `/b/` 网页版），本单是第 1 步。

- 微信小程序 / `/b/` 的**工人工作台**新增一张行卡「**待发货单**」：进去是**订单内多套全部完工**
  且处于可发货状态的订单名单（订单号 / 收货人 / 电话 / 地址 / 物流方式 · 公司 / 套数）；
- 名单**只读**：前端不筛、不排序、不补算套数（半完工行照实显示 `1/3 套`）；读不到 ≠ 没有单（三态互斥，
  可重试）；未登录单独一态，引导回工号 + PIN 登录；
- 数据源 = 已在线上（#7764）的 `GET /api/worker/shipment/orders`，**零后端改动**；
- 边界：**本期不含标签打印**（小程序 BLE 通道在 #7803 合入后接，画布渲染另做）；
  小程序版本需人工在微信后台上传发布，`/b/` 网页版随发布腿自动更新。

### 入库单列表可按仓库筛选（2026-10-26，issue #7807）

**改前**：列表只有「仓库」**文本列**可看 —— 想知道「某某仓今天进了什么」只能一行行翻（文本还是建单时的快照，
连「一号仓 / 1号仓」都对不齐），查不了。

**改后**：筛选区多一个**仓库下拉**，选中即按该仓查单（`GET /api/admin/inbound-orders?warehouseId=`，缺省 = 全部仓库，
既有调用点与站内信深链行为不变）。选项随视图走 —— 「原料仓入库」列非成品仓（前置仓 / 加工仓 / 原料仓），
「成品仓入库」只列成品仓；切换视图会把已选的仓**一起重置**（旧仓在新视图里可能不存在）。
候选仓只有一种时不显示这个筛选（一个只有一种取值的控件是噪声）；仓列表读失败也**不阻塞**主列表。

### 微信小程序里也能蓝牙打入库标签：微信扫一扫进来的工人不必再跳出微信（2026-10-26，issue #7802）

**改前**：工人从**微信扫一扫**进来的落地形态是微信内置浏览器，那里没有 `navigator.bluetooth`
（安卓 X5 / iOS WKWebView 都不暴露）⇒ 打印按钮恒灰；唯一出口是「⋯ → 在浏览器打开」到安卓 Chrome，
代价是登录态跨环境丢失（要重输工号 + PIN），且 iPhone 上**没有任何出口**。

**改后**：

- 小程序（weapp 编译产物）走**微信原生 BLE**（`lpapi-ble-wx`）⇒ 安卓 + iPhone 都能打，不跳出微信；
- 能力探测按编译目标分流：小程序 = 可用（不再返回「小程序端暂不支持打印标签」）；其它端维持原判
  （iOS / 非 https / 无 Web Bluetooth / 微信内置浏览器逐条给可行动文案）；
- 小程序没有系统设备弹窗 ⇒ 取不到设备时**显式** `autoScan` 交给 SDK 自己扫（漏了这个参数会走
  「未指定目标打印机」那条恒失败分支）；
- 文案修正：动手前提示里的「点『选打印机』」改为页面真实存在的「打印标签」按钮（历史缺陷：按钮名不存在）；
- 小程序声明蓝牙搜索所需的位置权限用途（`app.config.ts`），并在后台隐私指引勾选位置/设备/蓝牙。

**边界（照实登记）**：① 小程序侧**真机未验**（本机没有安卓/微信环境），判据全部跑替身；
② 附近有多台打印机时会连到 SDK 搜到的**第一台**，多机位选择待真机回来后再做。



### 工人档案的「工人端菜单」现在能改了（2026-10-26，issue #7804）

**改前**：工人端菜单**只在建号弹窗能设** —— 档案建完，菜单就在列表里定死了。存量工人想调，行内只有
「开质检 / 关质检」（只翻质检这一个键），默认页（报工 / 计件工资报表 / 订单 / 裁高计算器 / 发货）的收窄
在界面上改不了，只能走接口。这个缺口此前登记在用例 PG-072 的「未固化项」里。

**改后**：工人档案列表每行多一个「改菜单」，弹窗里勾这位工人要用的页面 + 单独开放的质检，保存即生效
（`PUT /api/admin/workers/{id}/pages`，与建号同一套口径）：

- 初值 = 该工人**当前**的菜单（不是建号那套「默认全勾」）；
- 全部勾选且没开质检 ⇒ 收回成「未收窄」（= 默认页面）；
- 一个页面都不留 ⇒ 就地拦住、不发请求（工人端会把空菜单读成「没读到权限 ⇒ 全开」，与意图相反；要让人不干活请用「停用」）；
- 没有 `employee:create` 的岗位 ⇒ 入口不可点；页面目录读不到 ⇒ 入口不出现（没有选项可勾）。

边界：只补商家面入口，后端接口与工人端 H5 一字未改；工人端菜单仍只决定入口显隐，**不是**后台权限。

### 建布料入库单改为选原料仓（绑定真实仓库）+ 成品入库视图两处收口（2026-10-26，issue #7799）

**改前**：入库单的「仓库 / 仓位」是**自由文本** —— 「一号仓 / 1号仓 / 一号仓库」是三个不同的字符串，
单据上没绑任何仓 ⇒ 库存对不到仓、对账无从下手；成品入库视图的状态筛选里有「草稿」，而该视图的单恒为已过账
（**恒空**的选项）；成品单明细只有套号 / 仓位号 / 短码，看不到**来源订单号** ⇒ 回查不到是哪张订单的。

**改后**：建单页把仓库改成**下拉选真仓**（候选自动排除成品仓、默认仓预选），提交体带 `warehouseId` 并落
`inbound_orders.warehouse_id`；选到成品仓（或仓不存在 / 他租户 / 已停用）⇒ 服务端 422 且**一张单都不建**，
不带 `warehouseId` 的旧请求（工人拍照草稿、期初 Excel 导入）行为一字不动。成品视图的状态筛选去掉「草稿」
（原料视图仍含），成品单明细新增「来源订单号」列（历史行显示「—」）。

### 入库单页分成「原料仓入库 / 成品仓入库」两个视图（2026-10-26，issue #7794）

用户 2026-10-26 逐字「要区分原料仓入库和成品仓入库，别混在一起了」。

**改前**：一页一张列表，原料仓的采购单与打包自动生成的成品单混排；成品单的「供应商 / 送货单号 / 批次号 / 金额」恒空，详情点开也看不到仓位（而仓位正是成品仓入库的全部意义）。

**改后**（页头药丸切换，默认「原料仓入库」= 现有行为零回归）：

- 「原料仓入库」= `biz_category=fabric`、「成品仓入库」= `finished`；列表读面新增可选 `bizCategory`（缺省不过滤，向后兼容），未知取值 422 可读提示；
- 成品视图**只读**：不出现「新建入库单」「期初建账导入」（成品单只由打包自动建）；列换成 单号 / 入库日期 / 仓库 / 明细行数 / **套数合计** / 状态 / 详情（对成品恒空的列不渲染）；
- 成品单详情显示 **套号 / 仓位号 / 短码**，数量按「N 套」显示，不显示米数 / 单价 / 金额；
- 站内信深链 `?keyword=RK-…` 仍落原料仓视图；没命中时给一行可点的「查看成品仓入库」，不再静默空白；
- 未做（照实登记）：成品入库单的可打印纸面（入库单打印）另开单。

### 成品库存的「入库单」列改为显示 RK- 单号（2026-10-26，issue #7792）

**改前**：出库单页「成品库存」页签的「入库单」列印的是一串 32 位内部 UUID（`finished_goods_stock.inbound_order_id` 存的是入库单 **id**，单号在其 `inbound_no`），商家既读不懂也对不上纸面单号。

**改后**：该列改为显示**入库单号**（如 `RK-20261025-0001`）——服务端读面（`GET /api/admin/finished-goods`）LEFT JOIN 入库单把单号投影成新增字段 `inboundNo`；`inboundOrderId` 仍原样返回（契约冻结，其它调用方按 id 定位单据）。单号缺失（单据已软删 / 历史行无单据）时印「—」，库存行本身照常显示，不因缺单号丢货位。

### 成品仓按「区域容量 + 水位」智能分配 + 仓位批量建号（2026-10-26，issue #7791）

用户 2026-10-26 逐字：「后续成品帘打包入库时要自动分配仓位时要能根据仓位水位智能分配」；「另外仓位管理允许批量创建，用户输入一个数字区间后批量生成仓位号」。口径已确认：水位按**件数**、容量按**区域统一**、默认 **10 件**。

**改前**：一个仓位同一时刻只放一件（V196 的 `uk_finished_goods_bin_in_stock`），分配 = 最小空闲号，不做容量；仓位只能逐个新建。

**改后**：

- **水位分配**：水位 = 该仓在库件数 / 区域容量；打包过账选**水位最低且未满**的 active 仓位，同水位按仓位号；本区全满才顺延新建 `A-NN`，容量沿用本区；
- **一仓多件**：V198 去掉 bin 上的唯一索引（同套装/部位仍由 `uk_finished_goods_set_part_in_stock` 唯一），`warehouse_locations` 增 `capacity`（默认 10，1~999）；
- **容量按区域统一**：改一个仓的容量会同步本区所有仓位；新建 / 批量没给容量时沿用本区现有值，新区域缺省 10；容量下调到低于当前件数**不驱逐**已有件，只停止继续分配；
- **批量建号**：仓位管理新增「批量新建」——输入区域 + 数字区间（如 A 区 1~20 ⇒ `A-01`…`A-20`），已存在的自动跳过，返回新建 / 跳过计数；单次 ≤500 个；
- **商家面**：仓位管理清单增「水位」列（`在库件数 / 容量`，满仓标「已满」）与容量字段，空态也能批量建号；
- **并发**：候选仓位行 `SELECT … FOR UPDATE`，在过账事务内锁行后再 insert（并发不会把同一仓塞过容量）。

**口径变化 / 边界（照实登记）**：

- 本单有意改写 #7750 的「一仓一件」和 #7762 的「5 套 = 5 个不同仓位」：一张唛仍是一行在库 + 一个仓位号，但一个仓位可放多件到容量，扫唛仍按 token/短码定位具体件；相关用例（WH-003 / WH-007）已同 PR 改判；
- 不做货架层级 / 体积 / 重量维度（容量 = 件数）；不做移库 / 跨仓调拨；
- 真库并发判据覆盖「两个事务争同一仓」（等锁 → 复核 → 顺延新建）；未做长时间高负载压测；
- 存量仓位迁移后容量统一为 10；若要回滚 V198，必须先处理一仓多件的存量数据，否则 bin 唯一索引建不起来。


### 出库单页新增「仓位管理」：成品仓仓位号可新建 / 编辑 / 启停 / 删除（2026-10-25，issue #7785）

用户 2026-10-25 在出库单页「成品库存」空态圈出「成品仓仓位号」并指出：「缺个仓位号管理功能吧？允许用户在这个页面上创建和管理」。

**改前**：仓位号只能由打包动作自动生成（`A-01` 起顺延），商家清不掉废号、也没法按现场货架预置仓号。

**改后**（出库单页第三个页签「仓位管理」）：

- 新建仓位（仓位号统一大写；区域 / 区域名 / 备注）；成品仓不存在时自动建（与打包同一 `ensureFinishedWarehouse`）；
- 编辑区域 / 备注 / 仓位号、停用 / 启用；**占用中**（有在库成品）不能改号或删除 —— 在库行与已贴标签认这个号；
- 删除为软删，仅空闲可删；历史单据的仓位号快照不受影响；
- 自动分配口径：2026-10-26（#7791）起改为按**水位最低且未满**分配，见上方「区域容量 + 水位」条目；
- 权限沿用 `inbound:view`（读）/ `inbound:create`（写），零授权 delta；
- 未做（照实登记）：移库（把在库成品换仓位）、批量建号 / 容量 / 货架层级（重启条件见 issue #7785）。

### 工人端发货纸面改成「发货联」：一单一张整套出库单 + 补「下单日期」（2026-10-25，issue #7786）

用户 2026-10-25 逐字「订单完成后要支持订单整套出库单打印」+ 现场「发货联」实拍
（订单单号 / 客户 / 收货人 / 电话 / 收货地址 / 物流 / 下单日期 / 项目名称 / 订单备注 / 箱位数）。

- **抬头「发货标签」→「发货联」**，行内动作与按钮同步改名（「打印标签」→「打印发货联」，
  提示写明「整单一张（该订单全部套）」）—— 这张纸的语义是**整套出库单**，不是一箱一张的箱贴；
- **新增「下单日期」**：取服务端 `created_at`，按业务时区 **Asia/Shanghai** 出 `YYYY-MM-DD`
  （`2026-09-01T16:30:00Z` ⇒ 纸面 `09-02`；按 UTC 切字符串会少一天）；缺值 / 坏值印 `—`，不猜今天；
- **不上纸的三项照实登记**：「客户」= 收货人（同一列，印两遍白吃 50mm 版心）、「项目名称」`orders` 无该列、
  「箱位数」无数据来源（业务口径未定）；
- 纸型与打印通道**一字未动**：仍是 50mm 宽连续纸卷、纸长按内容撑开（70~150mm）、打印只有一个调用点。

### 建品页 AI 生图改成「一键出整套」：主图 3 张 + 详情图 5 张，按淘宝 5 个主图岗位排（2026-10-25，issue #7782）

用户 2026-10-25 20:51 附截图「主图图片生成的都一样」→ 21:09 改判「不如直接默认生成一套图片，
主图 3 张，详细图 5 张，对用户更友好一点」。

**改前**：只有一套主图提示词（写死了场景）⇒ 连点两次两张一个样；一次只能生一张，凑齐一套要点 8 次。

**改后**（按淘宝/天猫 5 张主图的岗位分工：抢点击 / 尺寸 / 做工 / 场景 / 白底）：

- **一键生成整套 8 张**（并发 3，约 2~4 分钟）：主图 3 张 = 正面棚拍（抢点击）/ 半垂坠（垂感）/ **白底图**
  （纯白 RGB 255,255,255、商品居中约 75%、无文字水印边框 = 平台第 5 位合规位 + 免费流量位）；
  详情图 5 张 = 材质微距 / 材质平铺 / 工艺细节 / 场景·客厅 / 场景·卧室；
- 边生成边落位（主图进主图列表末尾、详情图进详情图列表末尾，仍是 **只追加不覆盖**，issue #7773）；
  个别失败会点名「哪几张没成功」，可在下面按用途单独补；
- 单张补生成也保留：同一用途连点会轮换构图（正面棚拍 → 半垂坠 → 悬挂近景），不再重复；
- 说明：**尺寸/规格图不由 AI 生成**（模型会编错门幅/高度，属合规风险），后续单独做标注入口。

### 水洗唛正文 6pt → 9pt、纸长按内容撑开（不再固定 70mm）；件名与褶倍公式两行退场、颜色恒印·门幅新增（2026-10-25，issue #7776）

用户 2026-10-25 逐字「水洗唛打印效果不太好，**字体太小了**，可以把**长度延长些，因为长度可以无限长**，
**宁愿长点也要把字体和信息都呈现出来**，其他标签打印也有同样的问题，都太小了，打印预览的时候我就发现
**上下两头留白太多了**」+「**移除商品名称展示，保留货号，颜色，门幅和其他工艺信息，移除褶倍公式字段展示**」。

**改前**：纸长写死 50mm × 70mm，而洗水唛是 50mm 宽**连续纸卷**（长度不限）⇒ 垂直预算只能迁就「最坏构成」，
正文被压到 **6pt**（203dpi 下汉字约 17 点高）；常规单内容只有 ~78mm，剩余纸面躺一大段空白
—— 固定纸长必然在「裁内容」与「两头留白」之间二选一。纸面还印着车间用不到的算料公式（韩褶 / 褶倍数公式）。

**改后**：

- **纸长 = 内容高度**：`washLabelLengthMm()` 按纸面行清单算（上取整 1mm、夹在 `[70, 150]mm`），
  一批标签取**最大值**（`@page` 是文档级规则）；系统打印的 `@page`（`printPageRuleForLength()`）、
  蓝牙直连的画布高、打印预览纸框**三处同一个数** —— 预览里看到的纸就是打出来的纸。介质矩阵里
  70mm 降级为**最短**纸长（登记 `lengthMm`：`minMm 70 / maxMm 150`）。
- **字号**：正文 **6pt → 9pt**（`minFontPt` 同步 6 → 9；画布与 CSS 两处读 `wash-label-metrics.ts`
  的同一份度量，字面量一致性由判据钉住）、企业名 10pt、成品定制 7pt、加工单号 10pt、
  短码 **8pt → 12pt**、二维码占位 7pt。常规单纸长约 **84mm**、最坏构成约 **96mm**。
- **字段面**：**件名（商品名称）与算料公式（褶倍公式）退场**（用户逐字要求）；**颜色恒印**
  （原「件名已含色号 ⇒ 去重」随件名一起退场）、**门幅新增**（`2.8` / `2.8米` 两种存量形态都只补单位）。
- **货号**：加工单快照目前**没有** `productCode`（货号在 `products.sku_code`），本版**不拿 SKU 组合码
  （`2659-01-28`）冒充货号**（issue #7636 的裁定）⇒ 后端补快照键后另单接入。

**判据**：`tests/unit/lib/label-print/wash-label-metrics.test.ts`（度量 TS ⇄ 组件 CSS 逐值一致 / 纸长 ≥ 内容高 /
上下限夹取 / 批次取最大）+ `TaskCardPrint.test.tsx` + `wash-label-content.test.ts`；
类级元守卫 `test_wash_label_geometry_guard.py` 新增 **G8**（动态纸长介质的 `@page` 长度与标签本体高度
必须是同一个变量 —— 改一处另一处没跟 ⇒ 红），`test_print_media_matrix_guard.py` C2 接受并校验动态纸长写法。

**同一形态的第二张纸也一并改了（用户「其他标签打印也有同样的问题，都太小了」）**：工人端
`/w/shipment.html` 的**发货标签**（同一卷 50mm 纸）—— 抬头 10pt → **13pt**、正文 8pt → **11pt**，
纸长同样**按内容撑开**（`shipLabelLengthMm()`：量纸面像素高换算、上取整 1mm、夹在 `[70, 150]mm`），
预览打开与点打印都按**当前**纸面重量，`@page` 与标签高度**同一个数**（静态兜底仍是 `ship-label.css`
的 `size: 50mm 70mm`）。11pt 下纸面内容约 52mm ⇒ 仍不短于 70mm（驱动登记的最短纸长），
余量由改前约 30mm 收窄到约 18mm。

**边界（照实登记）**：纸长按内容撑开要求驱动/打印机接受**连续纸卷**（用户已确认
「长度可以无限长」）；直连通道画布宽度仍是打印头 48mm（比预览窄 2mm，物理上限，issue #6656 已登记）。

### AI 主图不再「两张一个样」：按淘宝 5 张主图的岗位拆成三套构图轮换 + 新增白底图（2026-10-25，issue #7782）

**改前**（用户 2026-10-25 20:51 附截图：「主图图片生成的都一样」）：`main` 只有**一套**提示词且里面写死了场景，
连点两次等于同一模板跑两遍 —— 生成两张，长得几乎一模一样；也没有「白底图」这个岗位。

**改后**（参考淘宝/天猫 5 张主图的分工：抢点击 / 尺寸 / 做工 / 场景 / 白底）：

- **主图三套构图轮换**：正面棚拍 → 半垂坠 → 悬挂近景 → 回到正面；面板上写明「本次构图：…」，
  连点「再生成一张」出来的就是不同角度，不再重复；
- **新增「白底图」用途**：纯白背景（RGB 255,255,255）、商品居中约 75%、无文字/水印/logo/边框，
  对应平台**第 5 位**（合规位 + 免费流量位）；落位进主图列表，面板提示「可直接放第 5 张」；
- 落位仍是 issue #7773 的「**只追加不覆盖**」；
- 说明：**尺寸/规格图不由 AI 生成**（模型会编错门幅/高度，属合规风险），后续单独做标注入口。

### AI 生成的商品图只「加」不「盖」：主图不再抢封面、详情图不再被主图那一笔删掉（2026-10-25，issue #7773）

**改前**（用户 2026-10-25 18:00 逐字「生图不能保存到详情图，主图可以，生成的图片不要直接覆盖，
默认添加到主图或者详情图」）：

- 生成主图会**插到第 1 位**（抢封面，商家自己的封面被挤到第 2 位；主图已满 5 张时静默丢掉末位一张）；
- 「再生成一张」按「上一次填入的那张」在**两个列表里都做删除** ⇒ **先出详情图、再出主图，详情图那张被悄悄删掉**
  ⇒ 保存载荷里没有它 = 商家看到的「详情图存不下来」。

**改后**：

- **只追加**：主图追加到主图末尾、材质/工艺/场景追加到详情图末尾，已有图一张都不动；
- **满了不静默丢**：主图满 5 张 / 详情图满 9 张 ⇒ 面板提示「先在图片列表里删一张再生成」，不写表单、不假装已填入；
- 状态行口径随之改：「已加入主图」「已加入「详情图」」（原文案「已填入主图封面位」不再成立）。

### 工人档案的「工序」改为显式可选：出入库 / 仓库岗位不设工序（2026-10-25，issue #7766）

用户 2026-10-25 逐字：「也有工人不需要绑定工序，比如管理原材料出入库的工人」。

- 工人档案里空值的说法由「未绑定（扫码后自己选工序）」正名为 **「不设工序」**（下拉选项 / 列表列 / 改绑弹窗三处一致），
  适用岗位写在选项上：**不设工序（出入库/仓库等岗位）**；
- 说明文案区分两类工人：生产工人绑定一道工序 ⇒ 扫码直接报工；出入库 / 仓库岗位不设工序 ⇒
  用工人端的入库 / 出库功能（不参与报工；页面仍按「工人端菜单」逐人勾选）；
- 后端行为**一字不改**：`users.worker_operation` 为 NULL 仍是合法终态（存量工人零回归），
  只是 422 提示与档案日志不再把它叫「未绑定」。

### 工人档案可绑定一道工序：扫码直接报工；质检默认合格、只记返工、不阻塞完工（2026-10-25，issue #7749）

用户 2026-10-25 逐字：「工人要允许绑定一个工序，一个工人对应一个工序，对工人档案进行重新设计，工人扫码后
直接报工，通过工人自动选择工序，质检不要显示合格，默认都合格，只有出现问题时允许直接选择返工，只提供
一个返工选项，加一些备注说明即可」；补充裁定：「只要所有工序全部完成就算结束了，这样也不需要质检按钮，
尽量少一些动作，如果工序没有完成随时可以进入质检判定就好」。

- **工人档案绑定工序**（粒度 = 逻辑工序，如「韩褶」；工序库的 `韩褶-布` / `韩褶-纱` 归并成同一道）：
  新建/改绑都在「工人档案」面板里完成，选项来自服务端工序目录（人事域读码，不借生产域权限）。
  留空 = 未绑定 = 保持改前的「系统推断 + 工人选工序」行为（存量工人零回归）。
- **扫码直接报工**：绑定工人扫一次码 ⇒ 系统自动选中他绑定的那道，屏上出「你的工序：X」，**不再出选工序选择器**，
  点【报工】即可。本件没有这道 / 这道已做完 ⇒ 工人屏如实说明「不用报工」，**不会**改报别人的工序
  （计件记错人的口子从结构上关掉）。换工序 = 档案上改，不是工人屏上改。
- **质检默认合格**：工人屏质检区块不再显示「合格 / 报废」选项，只剩一个【返工】+ 问题说明（必填）；
  没问题就什么都不用点。没有记录时显示「正常」（不写「未检」，也不写「合格」）。
- **质检不阻塞完工**：质检工序不再参与完工判定 —— 其它工序全部完成即算完工，剩余质检行默认置完成
  （不落报工、不计件，因此也不需要任何「质检按钮」）。生产过程中仍随时可进质检区块记返工。
- ⚠️ **接受的缺口（照实登记）**：质检工序默认完成**不计件**（改前：质检员录「合格」记 1.5 元/套）；
  若要保留这笔计件，需要给质检员一个确认动作 —— 与本轮「不需要按钮」冲突，留待下一轮裁定。
  观星台商家侧的三态质检录入**零回归**（仍可录合格/返工/报废），这类件的质检统计仍显示「未检」。
### 智能客服做海报/改商品图时不再被拖去下单（2026-10-25，issue #7758）

会话 `sess_cf885dc3ef40435a`（2026-10-25 15:41–15:50 +08）在做营销海报时，从第 5 轮起连续 3 轮
改口成下单话术（问配色 / 门幅 / 米数 / 收货人），顾客明确说「我不是要下单，我要更新商品」后
仍在订单流里打转。

- **根因**：**图片/海报域**的能力边界陈述被**下单域**守卫吞并 —— 同一句「我这边改不了排版」
  在两个判据上都命中 ⇒ 会话被 `_relock_order_skill` 锁回下单流程，并注入「缺信息就问缺的那一项」；
- **现在**：两个域各判各的（海报 / 排版边界不再 relock 下单流程）；跨小句只认「没有…能力 / 工具 / 入口」
  这类能力资源否定，裸「改不了」必须与图片锚点**同句**才算；
- **显式撤回**（「我不是要下单」「先不下单了」「别落单了」）⇒ 解除会话锁并按正常意图路由，
  不再被「下单」两个字反手拉回订单流；
- 判据面：`backend/ai-agent-service/tests/test_order_lock_cross_domain.py`（实例 + 正对照）+
  `tests/unit_ci_workflows/test_denial_domain_isolation.py`（AST 类级元守卫，含注入式红证）。


### 原料仓 / 成品仓 + 成品仓位号 + 统一入出库单（入库即过账）（2026-10-25，issue #7750）

用户 2026-10-25 逐字：「现在需要支持原料仓和成品仓，对成品帘打包扫码时要自动给当前的成品进行成品仓区域
分配仓位号，要对成品帘进行入库出库，现在布料也只做了入库，也需要做入库出库，可以统一做成入库出库单，
并且做成入库即过账，不要单独再点击过账了。」

- **仓库类型**扩成四种：`store` 门店仓 / `processing` 加工仓 / **`material` 原料仓** / **`finished` 成品仓**
  （存量默认仓回填为原料仓 —— 它装的就是布料）。打包时**自动建成品仓**（编码 `CP`，已存在则复用），
  不需要商家先去建仓。
- **成品仓位号**：新增仓位实体（区域 `A` / 成品区 + 仓位号 `A-01`…），打包时为**每个成品订单行**
  自动分配一个**空闲**仓位（先复用发货/撤销释放的号，占满才顺延）。一个仓位同一时刻只放一个在库成品
  （数据库局部唯一索引兜住，并发打包也不会两件占一位）。工人端「拍照发货」汇总与商家端「成品库存」
  都能直接看到仓位号。
- **成品帘入 / 出库**：打包 ⇒ 自动生成**已过账**的成品入库单（`source=packing`）；发货 ⇒ 自动生成
  **已过账**的成品出库单（`source=ship`）并把在库行置为已发货（释放仓位）；撤销打包 ⇒ 入库单作废 +
  仓位释放。一步发货（未打包直接发）会先补入库再出库，保证「发走的成品都能追到仓位」。
- **布料出库**：新增**出库单**（`正/CK-yyyyMMdd-NNNN`）—— 建单即过账：原子扣 SKU 米数库存
  （**扣不动就拒绝**，不会出现负库存）+ 落库存台账（`reason=outbound`）。与入库单同一套单据形态
  （单号 / 明细 / 来源 / 业务类别 / 立即过账），商家面新增「仓储与物料 ▸ 出库单」页（含「成品库存」页签）。
- **入库即过账**：商家建入库单**一次请求内完成建单 + 过账**（生成批次号、加库存、重算移动加权成本），
  入库单页面不再需要「保存草稿 → 再点过账」，按钮文案改为「确认入库」。工人拍照入库的**识别草稿**
  仍保留过账确认（那是识别结果，不是待办）。
- **边界（照实登记）**：① 仓位不做货架层级 / 容量策略；② 布料出库只扣 SKU 库存 + 台账，批次消耗仍由
  裁剪报工/盘点统计；③ 成品出库不提供手工建单（只随发货自动生成），出库单不可作废（冲销须另开入库单）；
  ④ 成品入库时点 = **订单打包动作**，不是扫码报「打包」工序（报工在本仓语义是领活，#4967）。

### 拍照入库认得供应商标签：按「型号 / 货号」匹配货号，零命中时能按货号搜（2026-10-25，issue #7759）

用户 2026-10-25 逐字「商品有 sku 2659-04 绵绵奶咖，和图中的布料型号能对上，但拍照入库无法识别供应商侧的布料标签」。
改前这条链**恒不可入库**：匹配键是「内部商品名 + 色号」且都要求**完全相等**，而供应商标签写的是它自己的型号
（`雪尼尔2659-4绵绵奶咖`），图上唯一靠得住的 `2659-4` 连可填的格子都没有。

- **门幅按行业标准**：供应商标签只在非标准门幅时才印数字 ⇒ 标签**没印门幅**就取 **2.8 米**那一档
  （唯一候选并预选，工人仍要勾「我确认」）；标签**印了**就按印的取（`2.8 / 2.80 / 280 / 280cm` 视为同一档）；
  印了库里**没有**的门幅（如 3.5）⇒ **零命中、不回落**（不拿 2.8 顶替）—— 口径来源：用户 2026-10-25 裁定；
- 工人拍供应商标签后，页面**逐格显示系统读到的内容**（型号 / 货号、品名、色号、米数、条码原文；
  没认出来的那格明说「没认出来（请自己填）」）—— 改前只给一句「找不到货号」，工人无从自查也无从转述；
- 货号匹配改为「**型号 / 货号归一化后命中 + 色名消歧**」：`2659-4` 认成 `2659-04`，命中该货号下的
  两个门幅（2.8 / 3.2），由工人自己选一个；
- 零命中**不再是死路**：同一屏给「按货号 / 色名搜已有货号」的**只读**搜索，搜到点选即可继续；
- 零命中仍**拒绝入库、不自动建品/建货号**；多命中仍由工人确认，系统不替工人挑。

### 打印纸面不再带浏览器页眉页脚（全介质）+ 洗水唛改版（抬头 / 特殊选项 / 备注，50×70）（2026-10-25，issue #7753）

用户 2026-10-25 逐字「刚才发现打印预览的所有单子，水洗唛都带了打印页头和页脚，你把所有打印的功能都检查一遍，
移除掉」+「我希望做到即使勾着也不要打印出页眉和页脚」+「参考第二张图重新设计，把特殊选项，备注也加上」。

- **页眉页脚**（Chrome 自己画的版式日期 / 文档标题 / 页面 URL / 页码 —— 不是我们的内容）：
  它只画在 `@page` 的页边距里 ⇒ 判据从此**只看一件事：上下边距是不是 0**。
  A4 三张单据早就是 0；本次把**销售单的三联纸**也从 `margin: 6mm 12mm` 改成 **0**（版面内缩 6mm 12mm
  改由单据容器 padding 承担，可用版面逐值不变），并把守卫从「边距 ≥ 8.7mm 才拦」收紧成「**非 0 即拦**」——
  原来靠「6mm 比实测下限 8.7mm 小」侥幸不画，那是拿纸面赌一条未文档化的分界。
  正式版 Chrome 复测：边距 0 ⇒ 零页眉页脚；去掉 `margin: 0` ⇒ 立刻出现与截图同款的四行。
- **洗水唛改版**（用户选「加公司抬头 + 特殊选项 + 备注，纸加长」）：
  - 纸型 **50mm × 60mm → 50mm × 70mm**（介质 `label-50x70`），两条通道（系统打印 / 蓝牙直连）同读这一份介质；
  - 新增**纸面抬头**：企业名 + 「成品定制」（企业名缺值 ⇒ 整块不渲染，不印空行）；
  - **特殊选项与备注各成一行**（改前并成「备注 特殊选项；快照备注」一行，纸上分不出哪句是哪类事实）；
  - 垂直预算按新几何重算并写进组件注释（可用 67.6mm，最坏构成 62.476mm ≤ 67.6mm）。

### 工人端上线「发货」页：全完工订单一屏可见 + 50×70 发货标签打印（2026-10-25，issue #7761）

用户 2026-10-25 逐字：「发货工人要能看到全部完结的订单列表，即订单内的多套窗帘全完工的数据。
支持工人对完工的订单进行发货标签打印，包含客户的收货信息，走哪个物流/快递方式和公司」。

- 工人端 H5 新增 `/w/shipment.html`（报工页入口区按「发货」页面开关出「发货」入口）：
  第一屏 = **订单内多套全部完工**且处于可发货状态的订单（订单号 / 收货人 / 电话 / 地址 / 物流方式 / 物流公司 / 套数）；
- 点一单 ⇒ **发货标签预览** ⇒「打印标签」按 50mm × 70mm 卷纸出纸
  （订单号 / 收货人 / 电话 / 地址 / 物流方式 / 物流公司 / 套数 / 备注；缺值印 `—`，不印 0、不猜「快递」）；
- 判据全部复用既有单一实现（套完工 = 套级工序报满；可发货状态 = 发货端点的同一份白名单；发货前置 = 发货守卫）
  ⇒ 本单**不新增完工口径**：半完工单、以及「套做完了但作业单没置完成」的单都**不进列表**
  （看得见 = 发得出去）；没有作业单的订单也不进（那是「没有可完工的套」，不是「全完工」）。


### 工人报工屏给出「帘种」：布帘 / 纱帘 一眼看得见（2026-10-25，issue #7739）

用户 2026-10-25 逐字「工人报工详情页面也缺失帘种这一关键信息，需要告诉工人是布帘还是纱帘」。
改前这一屏只有「第 N 套 · 货号」和一张「本部位生产信息」网格，而帘种那一行**叫「部位」、且缺值就整行消失**
⇒ 工人看不出手上这件是布帘还是纱帘。

- 「第 N 套 · 货号」下面新增一行 **`帘种 布帘`**（`#wh5-tern`）：取数 = 扫码解析的 `position_kind` →
  本部位 `position_kind` → 订单行 `curtain_type`，任一在场即上屏；
- 帘种从「本部位生产信息」网格里**移出**（同一屏同一事实只出现一次），标签由「部位」改为「帘种」；
- **两处都缺时不编**：这一行不出现（不印「帘种 —」）；此时是订单行没填帘种的数据缺口，
  要在订单录入处补（另单，需业务裁定）。
- 机台屏本单不动。

### 精裁输出清单去掉「帘种」列，「组件 / 货号」只留货号（2026-10-25，issue #7737）

用户 2026-10-25 逐字「帘种缺乏数据，移除组件，只保留货号就好了」（截图里 `帘种` 整列 `—`、
`组件 / 货号` 格印成「— 奶油风纯色遮光窗帘 …」—— 两个空占位，裁床认不出要裁哪一个货）。

- 列面收窄为 `套号 | 货号 | 用料（米） | 裁多长（米） × 几片 | 批次号 | 从该批裁（米） | 备注`；
  页面副标题改为「按套 × 货号」；
- 读面键 `position_kind` / `component` / `position_name` **仍照旧下发**（契约冻结；工人端与其它消费者
  仍在读）—— 本单只改**商家端表格呈现**，零迁移、零接口变更。

### 编辑商品页：AI 生成的商品图不再被「表单同步」一秒抹掉（2026-10-25，issue #7732）

**改前**（用户 2026-10-25 反馈「之前修过一次，看来没有产生任何变化」）：编辑商品页点「AI 生成商品图」，
面板显示「已填入主图封面位」，但**上方图片列表仍是原来那几张**（1/5），保存后主图也没有变
（线上 DB 实证：保存载荷里没有生成图 —— 不是后端丢的）。

**根因**：`ProductForm` 同步 `initialData` 的 effect 按**对象身份**触发，而编辑页每次渲染都新建
`initialData` 字面量 ⇒ 父组件任何一次重渲染都会把整个表单 merge 回服务端旧值，刚落位的图片位与
商家刚填的字段一起被覆盖。既有单测把 `ImageUploader` 换成了 div 且父组件从不再渲染 ⇒ 一直是绿的。

**改后**：同步改为**按内容**（签名不变就不覆盖）：同一次加载渲染多少遍都不动表单；
真换商品 / 服务端刷新出不同内容时照旧同步。商家看到的形态 = 生成成功即出现在主图第 1 位（封面），
再点「提交并上架」保存的就是它。

### 精裁输出清单第二列改名「帘种」：那一列是布帘 / 纱帘，不是窗位（2026-10-25，issue #7734）

用户 2026-10-25 逐字「不要体现部位，应该是用来区分布帘还是纱帘」。列头「部位」在商家语里会被读成
窗位（客厅 / 主卧），而这一列装的从来只有帘种（`position_kind` = 布帘 / 纱帘 / 帘头）。

- 商家端加工单详情：列头「部位」→「帘种」；副标题「按套 × 部位」→「按套 × 帘种」；
- 读面键 `position_kind` / `position_name` **一字不动**（接口契约冻结）⇒ 历史数据无需迁移；
- 工人端措辞不变（该块本来不摆列头，只摆「裁 X 米 × N 片」+ 部位名 + 组件）。

### 外发单像加急单一样进「外发区」：订单打「外发加工」标记 ⇒ 不进合并、派单必须选承接方（2026-10-25，issue #7746）

**改前**：外发只能是派单那一刻的选择 —— 商家得在「可合并的待派订单」里挑单，容易和要合并的单混在一起，
「这单本来就要交给加工厂」这件事在订单上留不下痕迹。

**改后**：

- **订单上打标记**：下单页与订单详情新增「外发加工（交给加工厂）」开关（与「加急」同款，缺省不勾）。
- **派单页新增「外发区」**：打了标记的单**不进成批候选**，在「外发订单（不参与合并，选好承接方后立即派）」区逐单列出；
  先选「承接方（加工厂）」再点「立即派单」——**没选承接方时按钮不可用**，服务端也会 422（不静默按本厂派）。
- 混进合并派单 ⇒ **整批拒绝**（与加急同一条纪律）；自动成批**不会**碰外发单（必须人工选厂）。

> 未变的：承接方仍写进作业单名称快照 + 档案引用、订单仍随派单进「生产中」、金额与算料口径一字不动；
> 加急与外发可同时为真（加急优先在插队区出现，外发仍要求选承接方）。

### 智能派单：外发入口（承接方 + 回厂日）搬到顶部「加急 / 外发」区（2026-10-25，issue #7746）

外发与加急同属「不参与合并、逐单立即派」的特殊派单 —— 入口不在成批区里混着，改放在页面**顶部的加急区**：
先选「承接方」（留空 = 本厂自做）与「回厂日」，再点该行「立即派单」；成批区只回显「本批派给：…」并沿用同一组值。
行为不变：承接方仍写进作业单的名称快照 + 档案引用，订单仍随派单进「生产中」。

### 外发加工搬到智能派单：作业单不再需要点「发加工」，派单时选加工厂 + 回厂日（2026-10-25，issue #7723）

**改前**（用户 2026-10-25 截图）：加工单生产明细页停在「已生成」，必须再点一次「发加工」、填加工方 + 交期
才会往下走 —— 而生产入口早已收敛到智能派单（#7634：直派入口对所有订单关闸）⇒「已生成」只可能由派单产生，
这一次点击已不代表任何人工判断。它同时承载了三件事，所以不能直接删：订单 `confirmed→producing` 的唯一时点、
加工方/交期的唯一录入面、以及「已发加工 → 加工中」的中间态。

**改后**：

- **外发是派单的属性**：智能派单页新增「承接方（加工厂）+ 回厂日」，留空 = 本厂自做；承接方档案
  **复用供应商**（供应商页新增「类型」：供应商 / 加工厂；派单下拉只列在用的加工厂，且不暴露联系人/账期）。
- **作业单不再有「发加工」**：生产明细页只剩「开始加工 / 加工完成 / 取消」；订单详情的作业单块与
  「复制全部」文本也不再显示加工方 / 交期。首工序报满 ⇒ 作业单自动进「加工中」
  （`generated` 直达，设计 A6 后半裁定完毕）。
- **订单进「生产中」的时点下沉到派单**：派单成功即 `confirmed→producing`，落库失败**自动回退**
  （不留「订单生产中、作业单没生成」的孤儿态）。
- **外发在途有跟踪面**：作业看板新增「只看外发」筛选 + 「承接方」列（加工厂 · 回厂日）。
- 任务卡的「交期」现在**派单时**就写上了（改前要等「发加工」）。
- 卖布单（出库作业单）派单时若选了加工厂 ⇒ 显式拒绝（它没有加工环节，不静默忽略）。

> 未变的：一单一作业单、发货前必须有已完成作业单、报工与计件口径；`issued` 态保留给存量单与 agent 通道。
> 待付款单派单后订单仍是「待付款」（订单状态机没有 `pending→producing`）—— 存量缺口，本单不放大也不修。

### 精裁输出清单改成「按批次给料」：每行给出批次 + 从这一批裁多少米（2026-10-25，issue #7722）

**改前**（用户 2026-10-25 截图）：清单里「用料米数」的唯一来源是「精裁」**工序实例**的应做数量 ⇒
没派工 / 没实例的套，整行只剩一个批次号，其余全是 `—`（备注写着「本套该部位没有「精裁」工序实例：
用料米数无从取（不猜）」）。而裁床要的是两个数：**裁哪一批、裁多少米**。

**改后**：
- 用料米数回到**订单行的算料口径**（`processing_info.fabric_meters`）；该键缺席才回落工序实例
  （且只认 `qty_source=fabric_meters` —— 兜底 1 仍不当用料）⇒ **没有工序实例也能出数**；
- 清单新增「从该批裁（米）」列（`batch_meters`）：与批次号**同一份取数**（批次消耗台账，与工人端
  部位规格面逐值一致）；未指派 ⇒ 印 `—`（不折 0 米）；
- 商家端加工单详情与工人端扫码详情同时可见（同一份 `set_overview.cut_plan`，十一键恒在）；
- 缺值原因改成给车间看的话，不再出现 `qty_source` / 「工序实例」这类内部标识。

**边界（如实登记）**：开数（双开 / 三开）**不拆片** —— 车间口径是「**整段裁完由车位分**」
（用户 2026-10-25 裁定）⇒「定高买宽 = 1 片 × 用料总长」的分解不变；**不做导出 / 不做打印**（同裁定）。

### 报价单「本套金额」与订单明细「小计」不再把加工费算两遍（2026-10-25，issue #7724）

**改前**（用户 2026-10-25 同一张报价单截图）：一张纸上「本套金额 **327.04**」与「本单总金额 / 本单应收 **275.94**」并存 ——
`327.04 = 275.94 + 51.10`，该行的加工费被算了**两遍**（屏幕上同一条明细行的小计也是 327.04，而它下面的算式写着 275.94）。
根因：`order_items.subtotal` 的语义**二义** ——「新增订单」页建单时落的是 `面料 + 加工费`
（`subtotal: productSub + lineFee`），而 agent / 开放接口路径落的是面料金额；展示层
（纸面「本套金额」、屏幕明细行「小计」与合计）当时都直读 `subtotal` 再 + `processingFee`。

**改后**：面料金额一律走 `frontend/admin-web/src/lib/order-amount.ts::fabricSubtotal(item)` ——
服务端已算好的 `amount`（= 单价 × 数量）优先，`subtotal` 只在 `amount` 缺席（存量单）时兜底：
- 纸面：面料行「小计」= `fabricSubtotal`，「本套金额」= `fabricSubtotal + processingFee`；
- 屏幕：明细行「小计」与底部「商品金额 / 订单总金额」同口径。
⇒ 上述单据的读数变为 面料 224.84 + 加工费 51.10 = **275.94**，与「本单应收」一致。

**边界（如实登记）**：**不动任何落库金额** —— `order_items.subtotal` 的语义二义**仍在**
（把它统一成「面料金额」+ 历史回填属涉钱不可逆动作，需先裁定回填窗口）；`OrderTable` / `OrderDetail`
的 `getItemAmount` 本来就 `amount` 优先，不在本次改动范围。

**判据**：实例 = `frontend/admin-web/tests/unit/lib/order-amount.test.ts` 的「fabricSubtotal 面料金额取数口」一组
+ `frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx` 的「面料行小计 = amount…不双算」
+ `frontend/admin-web/tests/unit/components/OrderItemList.test.tsx` 的同族用例；
类级守卫 = `frontend/admin-web/tests/unit/paper-doc-fabric-amount-guard.test.ts`（纸面 / 明细行直读 `.subtotal` 当钱印 ⇒ 逐站点现取判红）。

### 报价单「加工费」行的单价改印组合价（元/米）：7.3 米不再印成「单价 51.10」（2026-10-25，issue #7716）

**改前**（用户 2026-10-25 截图，A4 报价单打印预览）：加工费行 `数量 7.3 / 单价 51.10 / 小计 51.10` ——
单价格里印的是**整笔加工费**（总额冒充单价，`formatAmount(processingFee)` 在同一行连写两遍，自 #4965 初版就在），
单价 × 数量、小计之间都不自洽，客户/商家照纸面对账时那一格是**没被任何人读过的数**。

**改后**：单价取服务端落库快照 `processingFeeDetail.unit_price`（组合价，元/米）、数量取 `processingFeeDetail.meters`
（加工费米数）—— 即订单详情明细里那条算式 `7.3 米 × ¥7.00/米 = ¥51.10` 的**同一份真值**（`feeFormula`），纸面不另算；
`processingFee` 只进「小计」格（仍并进「本套金额」）。缺 detail 的存量单：单价印 `—`（缺值不印 0）、数量回落面料米数。

**边界（如实登记）**：加工费含**按套特殊选项 / 拼色加价**（#4526）时 `单价 × 数量 ≠ 小计`（纸面不展开选项行；
单价**不摊平均价** —— 那会是纸面上从没出现过的价）。重启条件 = 用户要求纸面列选项明细。

**判据**：实例 = `frontend/admin-web/tests/unit/components/QuotationDoc.test.tsx` 的加工费行一组（逐格逐字断言，
修前 `['加工费','','7.3','51.10','51.10']` ⇒ 当场红）；类级守门 = `frontend/admin-web/tests/unit/paper-doc-money-cells-guard.test.ts`
（五份打印单据，同一行内同一个金额表达式占两格 ⇒ 逐份具名判红；修前现取命中 1 处 = `QuotationDoc.tsx` 第 9 个 `<tr>` 的 `processingFee`）。

### 单据打印预览：颜色 / 货号 / 客户 / 地址再长也折行印全文，不再用省略号缩略（2026-10-25，issue #7715）

**改前**：销售单打印预览的明细「颜色」列显示成 `2659-08 月落雾…` —— 长文本统一走省略号（`.sales-cut`：
`text-overflow: ellipsis` + `nowrap`，issue #5651 当年「长名截断可见」的口径）。纸面是客户收货凭证，
被吃掉的那半截恰恰是「这是哪个花色」，「差不多」等于发错货。

**改后**：纸面长文本（颜色 / 货号 / 客户 / 地址）一律**折行印全文**（`break-words`），不再出现省略号；
纸面仍是单联 128mm（不分页），内容超高由打印预览的纸面自检如实报出（`xx mm ≤ 可用 128mm`），
**不靠裁切掩盖**。类级守卫 = `tests/unit_ci_workflows/test_print_paper_full_text_guard.py`
（发货 / 报价 / 加工 / 销售四份纸面单据同尺判定：省略号 / `truncate` / `line-clamp` 一律红）。

### 入库按「卷数 × 卷长」记米数：1 卷 70 米不再被记成 1 米（2026-10-25，issue #7709）

**改前**（用户 2026-10-25 三张截图）：入库单填「数量 1 / 卷长 70」（= 1 卷 × 70 米），库存只加 **1 米**——
批次余量的「入库米数 / 剩余米数」都是 1、库存流水是「变动 +1」、下单随即报
「商品「…」库存不足：需要 6.3 米，当前仅剩 1.0 米」。根因：入库明细只有「数量」+「卷长」两列、
**没有「卷数」**，服务端只在工人拍照入库时乘卷长，商家端采购 / 期初单把「数量」当米数；
换算只能靠浏览器算，客户端没算（旧页面 / 直接填数量）就少记 70 倍。

**改后**：
- 换算的**唯一权威在服务端**：明细行新增「卷数」（`inbound_order_items.roll_count`），
  **入库米数 = 卷数 × 卷长**（0.1 米粒度；乘出来不是 0.1 的整数倍 ⇒ 显式拒绝，不静默取整）；
  `quantity` 一列从此**恒为米数**，随行的数量在有卷数时**一律不采信**；
- 商家端建单页把「卷数」原样提交，格下那行米数只是**预览**；工人拍照入库与商家端从此同一条口径；
- 入库单明细改成 **卷数 / 卷长(米/卷) / 入库米数(米)** 三列（原来的裸「数量」退场，量纲不再含糊）；
  库存流水的列名标明单位「米」；卷标打印也读同一个米数；
- 卷数留空 = 按米录入（散剪 / 尾料口径不变，卷长仍是留档 / 打印用）。

**边界（如实登记）**：**历史数据一律不动**（用户 2026-10-25 裁定「历史一律不动，只修以后」）——
已按 1 米过账的批次 / 流水 / 库存保持原值，请在「批次盘点」里按实盘米数修正（走 `manual` + 「库存盘点：」口径）。
历史工人拍照单的明细行「数量」仍存的是卷数，读面（单据详情 / 卷标）由服务端还原成米数，**不回填**。
### 建单会顺手把客户档案补全：收货人/电话/地址/常用物流自动进「收货信息」卡片，同一人不再出现两条档案（2026-10-25，issue #7711）

**改前**：建单只在客户管理里落 `姓名`（`wechat_nickname`）与 `手机号`；收货地址被塞进**客服备注**文本
（「首单收货地址：…」），常用物流/快递**只落订单两列**。客户详情「收货信息」卡片读的是
`default_receiver_*` / `default_logistics_*`——这 5 列的**唯一**写路径是手工 `PUT /api/admin/customers/{id}`。
后果：新客户首单后卡片是空的；老客户第二次下单选客户带不出地址与常用物流（表单要求必填、填了却不记住）。

同一时期还有一类脏数据：「商户代录下单」建一条只有手机号的档案、「小程序登录」又建一条只有 openid 的档案，
同一个人在客户管理里两行，订单数/消费额被劈成两行。

**改后**：
- **建单自动补空**：收货人姓名 / 电话 / 地址与常用物流/快递、常用物流公司写进档案的空列；
  客服在客户管理「收货信息」卡片维护过的值**永不覆盖**（SQL 层 `COALESCE(NULLIF(BTRIM(列),''), 新值)`）。
  下次新增订单选客户即可逐字带出地址与常用物流。
- **同一人自动识别**：按「手机号 **和** 微信 openid」一起认人 —— 小程序登录带上 `users.phone`、
  C 端自助下单带上该用户的 openid、授权手机号后立即收敛；两条档案同时命中不同行时**自动合并**
  （keeper = 最早注册那条，与既有 `findFirst*` 读序一致；会话/售后/分群/客户专属价全部改挂到 keeper，
  空列从较晚那条补空，然后删掉较晚那条，全程一个事务）。
- 建单不再往「客服备注」里写「首单收货地址：…」（地址已进结构化字段，避免同屏重复）。

> 边界：合并是物理删除较晚那条（引用已迁移、空列已补空）—— CPS 上同一个人只留一行；tags 不参与合并补空
> （登录建的档案通常没有标签），见 issue #7711 边界节。历史地址文本不回填进结构化列（不猜）。
> 判据 = `CustomerProfileIdentityServiceTest` / `CustomerProfileIdentityRealDbTest`（真 PG）/
> `CustomerProfileWritePathMetaGuardTest`（类级守卫）。

### 采购单建单校验 SKU 归属：指向不存在的 SKU / 别家租户的 SKU / 商品与 SKU 对不上，一律 422 且不落任何明细（2026-10-24，issue #7568）

**改前**：`POST /api/admin/purchase-orders` 只校验「skuId 非空 + 数量 > 0 + 单价非负 + 两位小数」，
**从不校验 SKU 是否存在 / 属于本租户 / 属于请求里的 productId**（同族对照：入库单建单早就校验了，
见 #5904）。前端已收敛成「从选品器选真实 SKU」，但**直连 API** 仍能建出指向鬼 SKU 的采购单 ——
收货面解析不到展示名（只显示「商品信息缺失」），应付金额照算，对不上任何真实货品。

**改后**：建单逐行校验（先校验、后写：任何一行不合法都不留半张采购单）
- SKU 不存在或不属于当前租户 ⇒ 422「请从选品器重新选择」；
- 传了 `productId` 但与 SKU 的真实商品不一致 ⇒ 422「商品与 SKU 不一致」；
- 合法 SKU ⇒ 照常建单，`product_id` 落库（反向对照，防止校验把正常路径一起挡死）。

> 历史数据不回填、不删（存量坏行保留，读面按「商品信息缺失」如实呈现）；表结构不变。

### 建品页 AI 生图失败理由如实分叉：模型不支持 / 额度用尽 / 瞬时不可用不再是一句话（2026-10-25，issue #7552）

**改前**：ai-agent 的 503 只有一句中文 detail；admin-api 把「模型接不了这类请求」与「额度用尽」
合成同一个 `AI_PRODUCT_IMAGE_UNAVAILABLE`，建议一律「请稍后重试」，且把服务名（ai-agent）与内部地址
写进提示。商家按「稍后重试」等下去，永远等不到好。

**改后**：ai-agent 的 503 响应体带稳定机器可读 `code`（`IMAGE_GEN_MODEL_UNSUPPORTED` /
`IMAGE_GEN_QUOTA_EXCEEDED` / `IMAGE_GEN_DISABLED` / `IMAGE_GEN_NO_KEY`），`detail` 与 503 语义不变；
admin-api 映射成**不同**的错误码与建议：

- 模型不支持 / 未启用 / 未配置 ⇒「该能力暂不可用，已反馈平台」+ 手工传图出路（**不**劝重试）；
- 额度用尽 ⇒「今日额度已用完」，可明天再试；
- 真·瞬时（网络 / 超时 / 上游没说原因）⇒「请稍后重试」。

建品页按错误码分叉话术，提示里不再出现服务名与内部地址（§31 P3）。

### 加工费组合：单价改成「价 + 铅笔」就地改；本单填 0 就是免加工费（2026-10-24，issue #7658）

**改前**（用户 2026-10-24 两张截图）：

- 单价是**常驻输入框**，与「工序库 / 工艺项」改计件单价的「价 + ✏️」形态不一致；
- 框里填 **0** 后，**费用明细仍按组合价目收钱**（「加工 7.3 米 × ¥7.00/米 = ¥51.10」一动不动）——
  0 被当成「没改价」丢掉了。

**改后**：

- 单价读态只显示 `¥7.00/米` + ✏️；点铅笔才出输入框，**✓ 保存 / ✕ 取消**（取消不落价、不发请求）；
- **填 0 = 本单免加工费**：费用明细与订单金额**同帧联动**到 ¥0.00，来源显示「手动改价」，
  旁边保留「组合价目 ¥7.00/米」＋「本单改价，组合价目不变」；**空框**才表示「不改价、按组合价目」；
- 0 元**绝不写回**「加工费组合」价目（一个免费单不会把整条组合价清零）。

> 未变的：正数改价仍按「本单单价」（价目不变）；未配置的组合仍按原口径在建单后记入价目；
> agent 通道仍不允许改写价。

### 商品图生成「凭证失效」不再说成「再生成一次」，也不再逐个模型重试（2026-10-25，关联 issue #7541）

**改前**：生图内核把 HTTP **401 `InvalidApiKey` / 403 `AccessDenied`** 落进「其它错误」⇒ 黄金策对话里
对已选商品生成商品图时，商家看到「商品图没生成成功，**可以让我再生成一次**」——
而凭证失效时重试**永远不会成功**（真实动作是平台侧换 Key）；`IMAGE_GEN_MODELS` 配了多个模型时
还会逐个模型重试一轮（同一个 Key 全是 401，白烧请求与时间）。

**改后**：凭证 / 权限失效归入 `ImageGenerationAuthError`（`ImageGenerationUnavailable` 一族 ⇒ 对外 503 语义、
不可重试），**一次请求即止、不切换模型**；对话话术换成「平台侧的生图凭证失效了，需要平台更换后才能用」
＋「凭证换好之前重复生成不会成功，先不要重试」，并保留可行动出路（商家可先在「商品管理」里手工上传商品图）。
对外错误码仍是 `IMAGE_GEN_UNAVAILABLE`（不新增第五个码，三端契约不变）；
内部端点 `POST /api/internal/images/generate` 也由 **502 改为 503**（502 会被上游读成供应商偶发故障）。

> 背景读数（2026-10-25 实测）：现役 MaaS key 打真实端点回 `HTTP 401 InvalidApiKey`（0.48s，端点可达）
> ⇒ **首次成功出图仍需换新 Key**；本次只交付「失败语义修正 + 判据」，不声称能力已可达。

### 语音识别与商品生图切到阿里云 MaaS（token-plan）：`qwen-audio-3.0-realtime-plus` / `qwen-image-3.0-pro`，旧百炼 Key 退役（2026-10-24，issue #7661）

**改前**：语音识别走百炼 `paraformer-realtime-8k-v2`；商品生图走 `qwen-mt-image-2.0`（图片翻译模型，
不接图生图 ⇒ 商家点「AI 生成商品图」必得 503，见 #7538）；两者共用同一个旧百炼 Key；语音缺 Key 时
还会静默回落到主推理的 DeepSeek Key（必然 401，错因被「有 Key」掩盖）。

**改后**（**主推理 / 视觉模型不动**，仍是 DeepSeek `deepseek-flash` —— 用户 2026-10-24 逐字
「主推理模型不要更换，只更换语音识别和图片生成的模型的 key endpoint 和模型名」）：
- 语音识别 = `qwen-audio-3.0-realtime-plus`，实时端点 `wss://token-plan.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference`；
- 商品生图 = `qwen-image-3.0-pro`，端点 = MaaS 原生多模态 `https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`；
- 两面共用同一个 MaaS Key（`ASR_API_KEY`；`IMAGE_GEN_API_KEY` 留空即复用）；
- **旧百炼 Key 退役**：语音缺 Key 直接 503「未配置」，不再回落 DeepSeek Key。

**边界（如实登记）**：新 Key 实测 401（端点本身可达）⇒ **首次成功识别 / 首次成功出图仍待确认**；
本次不含任何配额或错误语义改动（既有判据一字未动）。

### 工人报工屏「本部位生产信息」按现场口径收口：只显示实际褶倍、去掉无效的 0、删用料公式与算料档位、货号显示商品货号（2026-10-24，issue #7636）

**改前**（用户 2026-10-24 截图逐字四条）：同一块里既有「理论褶倍 2 倍」又有「实际褶倍 2.1 倍」；
宽 `3.000 米` / 高 `2.600 米` / 面料米数 `6.300 米` 把三位小数里的无效 0 全印出来；
「用料公式 `pleat`」「算料档位 `standard`」是算料引擎的内部标识，屏上是英文；
「货号 `2659-01-28`」印的其实是 **SKU 码**（颜色 × 门幅的组合），真正的货号是 `2659`。

**改后**（扫后报工屏与机台屏屏一共用同一份标签表，仍只有一处）：
- 褶倍只印**这一单实际用的**那一个（`实际褶倍`），理论褶倍整行退场；
- 报工屏数值**去掉无效的 0**：`3.000` → `3`、`6.300` → `6.3`（机台屏仍三位小数 = 机器读数，不动）；
- 用料公式 / 算料档位两行删除（工人读面键集里的 `formula` / `craft_tier` 一并退场）；
- 货号改成**商品货号**（新键 `product_code` ← `products.sku_code`），SKU 码不再上工人屏
  —— 颜色与门幅已在相邻两行各印一次，再印一串组合码只是重复。

**边界**：SKU 码本身的生成与存储不变（`order_items.sku_code` 照旧是「颜色 × 门幅」）；无货号的商品
该行按既有「缺值不渲染」整行不出现（不回落到 SKU 码）。

### 新增订单的「加工费组合」：已配置的组合也能改**本单**单价，价目不动（2026-10-24，issue #7642）

**改前**：下单页「加工费组合」块只有**未配置**的组合能就地改单价；组合一旦在「企业基础设置 → 加工费组合」里
配过价，单价就只读 —— 某一单要按谈好的价收**没有任何入口**（用户 2026-10-24：「新增订单中的加工费组合需要允许修改」）。

**改后**：

- 组合键非空就给「改本单单价」入口（留空 = 按组合价目），旁边常显**组合价目 ¥X/米**；
- 填了价 ⇒ 本单按这个价算（来源列变「手动改价」，并写明「本单改价，组合价目不变」）；
- 「加工费组合」价目里那一条**一字不动**（不回写，之后同组合的新单不受影响）；
  未配置的组合仍按原口径在建单成功后记入价目；
- 审计：`processingFeeDetail` 新增 `configured_unit_price`（被本单改价覆盖的那条价目价；键只加不改）。

> 未变的：金额仍 = 单价 × 加工费米数；缺米数仍按未定价计 0（不猜）；缺选配信息仍不给改价入口；
> agent 通道仍不允许改写价。


### 删除待付款订单时保护已生成的作业单 + 作业看板不列已删订单的作业单（2026-10-24，issue #7633）

**改前**：待付款订单可以先有作业单（#7626 起），随后仍能被删除 ⇒ 作业单悬挂；而作业看板对**当前页每一行**
都去取工序与计件，父订单已删的行让服务端返回 404「订单不存在」—— 一进页面就弹 N 次「请求的资源不存在」，
且该行的订单号 / 客户只显示「—」，看不出发生了什么。

**改后**：删除订单前先查活跃作业单，有则拒绝并给出作业单号（「订单已生成作业单（JG-…），不能删除；
请先作废该作业单」—— 订单不做物理删除，出口是**作废**）；看板对「父订单已不存在」的行不再发那两个请求，订单号列直接写「订单已删除」。
### 销售订单不再直接加工：作业单只读，发加工/开始/完成/取消只在生产明细页（2026-10-24，issue #7634）

**改前**（用户 2026-10-24 截图：销售订单里的作业单 JG-20261024-6753 仍有「开始加工」）：10-23 的 #7507 只关掉了
「生成作业单」这个直派入口，「发加工 / 开始加工 / 加工完成 / 取消加工单」四个写动作一直留在订单详情，
整条生产链仍能从销售订单直接走完；当天 #7626 又给待付款单开了一条直派生成入口。

**改后**：

- **销售订单的作业单块只读**：只显示状态、快照、工序进度与「复制全部」；不再有任何写动作按钮。
  无作业单 ⇒ 只给「去智能派单」；有作业单 ⇒ 只给「去生产明细」。
- **四个状态动作搬到生产明细页**（`/processing-orders/{加工单号}/production`）：发加工（加工方 + 交期、
  过去日期拦截）/ 开始加工（确认弹框）/ 加工完成（确认弹框）/ 取消加工单（原因必填）—— 能力一条没少。
- **待付款单也走智能派单**：派单池从「只收已确认单」放宽到「待付款 + 已确认」，未收款单同样从派单页派单；
  订单详情的「生成作业单」入口（含待付款 / 加急）**全部收走**，服务端 `POST /processing-orders/generate`
  对**所有**订单逐单拒绝并指路智能派单（`DIRECT_DISPATCH_POOL_REQUIRED`）。
- **加急单**：不再保留直派例外，改在派单页**插队区**「立即派单」。
- B 端 agent 指引同步：不再教「加急可在订单详情直接生成」。


### 倍数法切换档位，用料米数跟着重算（2026-10-24，issue #7649）

**改前**：下单页把「用料公式」切到**倍数法**后，换档位（标准档 2.0 / 经济档 1.8）**用料米数一动不动** ——
请求确实带上了档位，但算料引擎的倍数法分支只把档位**回显**在结果里，倍数仍取打孔的默认 2.0。

**改后**：

- 倍数法按所选档位取倍数：标准档 2.0、经济档 1.8（走「定高买宽」时 6.6 米窗宽 ⇒ 13.2 米 / 11.9 米）；
- 公式串里写的倍数与实际相乘的是**同一个数**；
- 护栏同步：档位倍数低于行业下限（默认 1.5）时**两条公式同一条报错**，不静默降档；
- 没选档位 / 没传档位的调用（C 端报价、Agent 工具）**数值一字不变**。

> 未变的：显式传入倍数时以它为准；分幅 / 倒幅与进位口径不动（档位只影响倍数这一个因子）。

### 入库单可以按卷登记了：填「卷数 + 卷长」就按乘积入库（2026-10-24，issue #7644）

**改前**：入库明细只有「数量」一格，单位是**米**，紧挨着的「卷长(米)」只做留档。商家按「1 卷 × 70 米」填写，
库存只加 **1 米** —— 随后去下单会被告知库存不足（用户 2026-10-24 报障：刚入库两笔，下单仍提示没库存）。

**改后**：明细多一格「卷数」。卷数与卷长齐备 ⇒ **数量（米）自动 = 卷数 × 卷长**（数量格只读，格下显示换算式
「1 卷 × 70 米」），提交的仍是米数（服务端口径与 #5034「卷长仅记录」一字未改）；**卷数留空 = 按米手填**
（散剪 / 尾料照旧）。表头写明「数量（米）」「卷长(米/卷)」，明细下方给出两种录法。卷数必须是正整数
（半卷请按米填），乘积不是 0.1 米粒度会**显式拒绝**，不静默取整。


### 裁剪报工要说清「裁的是哪一批」，批次库存当场对齐（2026-10-24，issue #7647）

**改前**：裁剪报工只记「哪道工序、多少米」，批次账只在智能派单那一刻扣一次 —— 工人实际换了另一卷布，
账上仍是派工那一批；派单时没指定批次的行整条不扣，实物账与车间脱节。工人屏上只有一行批号展示
（#6754 / #7233），没有确认或改正的入口。

**改后**：

- 报「裁剪」这道工序时，工人屏多一个**批次**：智能派单指定了批次的**预填**（可改），没指定的**必须手输**
  （不填点不了报工，服务端同样拒绝）；旁边给候选批次（点一下填入，余量不足的显式标出）。
- 报工提交后**同一事务**里对齐批次库存：批次没变 ⇒ **一行不写**（不重复扣、排料省下的米数不受影响）；
  换了批次 ⇒ 回补原批次 + 扣实裁批次（该行净额不变）；派单没指定过批次 ⇒ 这时才扣（米数 = 本次报工）。
- 回执当场给「批次 + 该批余量」；余量不够时显式给缺口米数（**不挡工人记工钱**，账上如实记负数）。
- 批次号打错、或不属于这行的商品/颜色门幅 ⇒ 当场拒绝让人改（不把账记到不存在的批次上）。
- 一体机屏：裁剪工序有派工批次就自动带上；没有则不发起报工并提示去报工页填（机台页不新增输入框）。

> 未变的：派工那一刻照旧扣批次（#5144 裁定 3）；整卷售卖仍是 `出库 → 打包`，裁剪**不生成出库单**；
> 非「裁剪」工序与商家端逐道报工一字未动。该商品从未按批次入库（`stock_batches` 零行）时**不强制**批次
> —— 否则存量商品会整条报不上工。

### 价格本：协议价那几行显示客户名字，不再印客户编号（2026-10-24，issue #7623）

**改前**：协议价（客户专属）卡里每一行写的是客户**内部编号**（如 `c-9`）—— 商家看不出这行是给谁定的价。

**改后**：读面随行下发客户展示名（微信昵称 → 手机号 → 「未命名客户」；客户档案已不存在 ⇒「客户已移除」），
页面只渲染名字。内部编号仍留在接口里给程序用（筛选 / 排查），但**任何页面都不再显示**。

### 价格本：新增价格走弹窗、三层价格平铺、客户改成选出来的（2026-10-24，issue #7622）

**改前**（用户 2026-10-24 两张截图）：点「新增价格」是在页面中间原地展开一条横排表单（把页面撑长、离入口很远），
先要在「价格类型」下拉里选一种，才出现对应字段；协议价的「客户 id」和页头「只看这个客户」都要**手抄客户 id**。

**改后**：

- 新增价格 = **弹窗**：三层（协议价 / 等级价 / 阶梯价）**平铺成三块**，各自一个「保存」，
  各自的报错留在自己那一块（不串层）；存完只清这一层，可以接着录下一层。
- 客户**只能选**：协议价的客户与页头「只看这个客户」共用同一个客户选择器（按姓名 / 手机号搜，
  选中后显示客户名 + 手机号，可一键清除），页面上不再有客户 id 输入框。
- 纪律一条不减：价必须 > 0 前端先拦；低于成本的改价仍原样显示服务端原文并就地开「改价」审批；
  空层仍写「未设置」而不是 ¥0.00；SKU 仍只能从选品器里选（雪花号不数字化）。

### 盘点单的「账面量」改成「账面剩余」：显示的是这一卷此刻还剩多少米（2026-10-24，issue #7618）

**改前**：盘点单详情抄的是批次的**原始入库量**（`stock_batches.quantity`）—— 一卷进来 67 米、
裁剪掉 20 米后，账面仍显示 67；已经用完的批次也照样进盘点清单要人数。

**改后**：
- 账面数 = **出任务那一刻的剩余米数**（入库米数 − 已派工消耗），与「库存明细 ▸ 批次余量」同一个数；
- 列名改为「账面剩余」，表下写明算式；
- **已经用完（剩余 0）的批次不再进清单**（盘它没有意义）；
- 完成盘点时盘亏的判负改按**剩余**判 —— `quantity` 够、剩余不够的盘亏不会再被放过。

> 未变的：差异仍要「盘点差异」审批才能完成；调整只改数量、不动成本快照；账面快照仍是出任务当刻的值。
### 打印纸面去掉「组件」列，四张单据统一加「帘种（布帘 / 纱帘）」（2026-10-24，issue #7625）

**改前**：报价单与加工单的明细表各有一列「组件」（值 = `componentRole`，如「主布」/「加工费」）；
四张纸面（报价单 / 加工单 / 发货单 / 销售单）**都读不出一行是布帘还是纱帘**。

**改后**：
- 「组件」列从报价单 / 加工单**整列退场**（用户逐字「不要组件这一列」）；
- 四张单据的明细表各加一列 **「帘种」**（`布帘` / `纱帘`），紧跟「门幅」：报价单 `货号|颜色|门幅|帘种|尺寸|数量(米)|单价(元/米)|小计`、
  加工单 `品名|货号|颜色|门幅|帘种|尺寸|数量|批号|备注`、发货单 `商品|货号|颜色|门幅|帘种|单价(元/米)|数量(米)|金额(元)`、
  销售单 `序号|货号|颜色|门幅|帘种|数量|单位|单价|金额`；
- 加工费行不再靠「组件 = 加工费」区分 ⇒ 报价单改由前四列合并的行标签承载；
- 取值口收敛到 `frontend/admin-web/src/lib/order-item-sku.ts::orderItemCurtainType()`：显式 `curtainType` →
  `componentRole` 受控枚举（纱 ⇒ 纱帘；主布 / 配布边 ⇒ 布帘）→ 布料单（无帘）留空 → 缺省布帘，
  与后端 `ProcessingOrderService.COMPONENT_ROLE_POSITIONS` 同一张映射。

### 待付款订单也能生成作业单 —— 销售单的扫码报工码不再等确认收款（2026-10-24，issue #7626）

**改前**：销售单左上角的「扫码报工」码取作业单 `scan_url`，而作业单只能对**已确认收款**的订单生成
（前端入口与后端 `generate()` 各有一道 `status = confirmed` 的闸）⇒ 待付款单永远没有码，
用户实测「只有在确认付款后，打印预览才会出现二维码」。

**改后**：「生成作业单」对**待付款**订单同样开放（前后端同一道闸放宽到 `pending`），待付款单在订单详情页直接生成
（待派池仍只收已确认单 —— 池是「催派」口径，未收款单入池会立刻算成超时未派）；
收款与库存扣减仍只发生在「确认付款」。已取消 / 已完成等状态仍拒绝生成。

### 库存明细 ▸「批次余量」一进来就看得见（默认分页列表）（2026-10-24，issue #7604）

**改前**：切到这一屏只有一句「批次余量要按商品查」的提示 —— 要先在上方搜一个商品、点选之后才出表。
原因不是数据缺口：读面 `GET /api/admin/batch-stock/batches` **没有分页参数**，不选商品就是一次拉整个租户。

**改后**：
- 切到「批次余量」直接是第 1 页（20 条/页，**收货日期倒序**），首屏就有表、「共 N 条」与翻页；
- 新增**批次关键字**框（批次号 / 缸号 / 入库单号 / 货号），过滤交给服务端；
- 商品搜索保留，但变成**可选**的收窄（只看某个商品的批次）；
- 「剩余米数」口径不变（入库米数 − 已派工消耗，服务端派生值），与商品详情 →「批次账」同一个数。

### 销售单左上角扫码块只留竖排「扫码报工」，短码不再印在纸面（2026-10-24，issue #7608）

**改前**：销售单（三联纸 241×140）左上角二维码旁印「扫码报工」+ 8 位作业单短码，横向占 ≈29mm。

**改后**：只留**竖排**的「扫码报工」（≈24mm）—— 省掉的正是那 8 位短码的位置，高度不变（字高 34px < 码高 56px）。
工人手输改在手机端报工页的「输码」框（短码 / 加工单号 / 订单号），纸面兜底用本单本来就印的「单号」；短码仍印在任务卡上。

### 盘点单的仓库只写仓名（「主仓」），不再拼内部编码「（MAIN）」（2026-10-24，issue #7616）

**改前**：盘点单的「仓库」列与「出盘点任务」的仓库下拉显示「主仓（MAIN）」—— 编码是内部键，
拼在商家面前既重复又像内部标识。

**改后**：只显示仓名「主仓」。查不到仓仍照实写「未知仓库 #<id>」（不猜、不拿 id 当名字）。

### 发货单「加工项」按数据二态写：数量全等只印一次（2026-10-24，issue #7605）

**改前**：一行 `打孔×12.5 + 定型×1` —— 每项各带一个 `×数量`，同一个数印好几遍；单位靠读的人自己回忆旧表头的「数量(米)」。

**改后**（区头改成 `加工项（数量：米）`，单位只写一次、行内不再出现 `×`）：

- 数量**全等** ⇒ `定型、韩褶 各 6`
- 数量**不等** ⇒ `定型 6 + 韩褶 2`
- 缺数量 ⇒ 该项仍显式印 `—`（不静默吞掉）

> 有意**不**写成 `（定型+韩褶）×6`：纯文本读起来像算式（`定型 + 韩褶×6`），而且它右边就挨着「加工费合计」，
> 客户会顺手拿 `×6` 去乘出一个算不出来的数（加工费真值 = 加工费组合价 元/米 × 加工费米数，不是这些数量相乘）；
> 各加工项的数量本来也可以不等、可以缺 —— 无条件提公因子就是把不等的数压成一个。

### 报价单收款码标签「微信」→「微信支付」（2026-10-24，issue #7605）

**改前**：右上角收款码下面写「微信」——白纸上「二维码 + 微信」在中文语境里默认是「加微信好友」，
客户要先犹豫一下才发现这是付款码。

**改后**：标签 = `微信支付`（`alt` 同步成「微信支付收款码」）。对侧仍是 `支付宝` —— 这个词本身自带支付语义，
再补「支付」是重复，所以两边不对称是**有意的**（不是漏改）。

### 销售单纸面不再印收款二维码（2026-10-24，issue #7589）

**改前**：销售单（三联纸 241×140）页脚右侧印企业的微信 / 支付宝收款码，打印前还会先等这张码取回来。

**改后**：销售单页脚只留「收到货后先验货…」那一行，**不再印任何二维码**，也不再为销售单去读收款码
（打印销售单不会多一次 `payment-qrcodes` 请求）。报价单的收款码块与打印前等码照旧。

### 报表中心默认看「本月」（2026-10-24，issue #7601）

**改前**：顶部时间区间默认两个框都空（= 不设界 = **全部时间**）。商家打开报表基本都看本月口径，
于是每次都要手动点一次「本月」，还容易忘了自己现在看的是哪段时间。

**改后**：默认填成本月 1 日 ~ 今天（与点「本月」按钮完全同态）——「订单毛利 / 员工业绩 / 质量成本」
三张表一进页面就是本月口径，输入框里也看得见起止。
想回全部时间，点「全部」即可（清空两侧，请求不带日期参数）。
库存滞销与应收账龄照旧是「此刻」读数，不受影响。

### 报表中心不再被「订单毛利」一张卡拖住（2026-10-24，issue #7582）

**改前**：打开报表中心，五张卡一起显示「加载中…」，要等最慢的「订单毛利」回来才一起出数。
它慢是因为**每张订单要打 8 条 SQL**（订单 / 面料扣料 / 退款 / 加工单 / 工序 / 报工 / 明细行各一条）——
68 单就是 500 多条、500 单上界约 4000 条，DB 在云上时单这一张卡就吃掉十几秒。

**改后**：
- **订单毛利改成批量取数**：面料、退款、计件各一次（计件内部再各一次取工序 / 报工 / 明细行），
  SQL 条数与订单数**无关**；金额仍走原来那一份算式，合计 / 毛利 / 「成本未知几单」逐项不变；
- **五张卡各自出数**：哪张先回来哪张先上屏，「订单毛利」慢不再把另外四张锁在加载态。

> 未变的：数据范围（`self`）与时间区间口径、空数据显示「暂无数据」而不是 ¥0.00、
> 成本未知的单不计入毛利但单独计数。

### 订单详情 / 发货页的「商品信息」表统一居中（2026-10-24，issue #7590）

**改前**：同一张表三种对齐并存 —— 商品 / 商品货号 / 颜色 / 规格尺寸 靠左，数量居中，单价 / 金额 / 商品合计 靠右
⇒ 列与列之间没有稳定的参照边，读数时眼睛得横着找。

**改后**：表头与数据格（含跨行的「商品」「商品合计」）**一律居中**；发货页那张同名表同步收敛 ——
两份是同一形态的复制体，不能一个页面居中、另一个页面还掺着右对齐。
表内附注（工艺规格 / 部位备注 / 整卷分配）随单元格居中，内容与语义不变。

### 审批不再是「交易管理」里的一行菜单：挪到顶栏的待办入口（2026-10-24，issue #7593）

**改前**：「审批中心」是侧边栏「交易管理」组下的一行**静态菜单项** —— 待审 0 条与 12 条长得一模一样；
而它管的事横跨交易 / 供应链 / 仓储（改价 / 超授信 / 退款 / 采购超量 / 盘点差异），
挂在「交易管理」下，仓库的人找「盘点差异」审批不会往那儿看。

**改后**：
- 侧边栏**不再有**「审批中心」；顶栏多一个**待审批**入口（图标 + 徽标 = 待审条数），
  点开是待审前 5 条（对象人话 · 金额 · 申请人）+「去审批中心 →」；
- 入口只对持有 `finance:view` 的岗位出现（种子矩阵里 = 财务 / 运营 / 管理员）—— 其它岗位顶栏**不变**；
- `/approvals` 页面本身**一字未改**（四档状态 + 类型筛选 + 通过 / 驳回 / 撤回照旧），
  权限码不变（读 `finance:view` / 写 `finance:create`）⇒ 地址栏直达仍由同一道守卫拦。

**边界（照实登记）**：
- 面板里**不直接裁决**（要看清对象与金额、写理由，那是页面的活）；
- 徽标只数「待审」——「已通过但还没用掉」是申请人该补的动作，不算待办；
- 通知铃铛**没有**合并进来：通知是「已读即消失」的 FYI、审批是「要动手」的待办，
  合进一个铃铛会出现「全部已读之后还有 3 条没批」；
- **🔴 AI 能力缺口（比原本预估的大，照实写）**：助手不再能把「带我去审批中心」变成一次导航，
  也**不再在审批页注入该页口径** —— 判据「页面登记必须挂得到菜单项」+「真值源不得是死条目」
  两条同时咬住：撤项后 `/approvals` 的 `PageEntry` 与它唯一引用的 `approval-decision` 真值源
  都必须销账（豁免台账只许缩短，塞不进去）。
  ⇒ 助手对「审批为什么撤回不了 / 谁批的 / 批一次用一次」这类**口径问答**也失去了登记源。
  业务页面本身、裁决动作、权限码都**没变**；重启条件与修法（给「顶栏入口页」一类节点登记位）
  见 issue #7593 的「已知缺口」节，下一次动 AI 上下文/导航镜像时按此重启。

### 开箱就有「主仓」可用 —— 盘点单「出盘点任务」的仓库下拉不再为空（2026-10-24，issue #7592）

**改前**：系统里一个仓都没有（开租不种、商家面也没有任何建仓入口）⇒ 盘点单「出盘点任务」的
仓库下拉只有占位项，**一张盘点单也出不了**。

**改后**：
- **开租即种一个默认主仓**（「主仓」，门店仓类型、默认仓），并登记进「开租必需初始数据」清单 ——
  缺仓时开租当场失败，不再静默产出「无法盘点」的租户；
- **存量租户由 V189 迁移补一条**（只补「一个仓都没有」的，已有仓档案的一行不动）；
- **出任务时默认仓也收「未指定仓」的批次**：入库单的「仓库 / 仓位」是自由文本，留空不代表
  「另一个仓」⇒ 不再出现「下拉有仓、盘点单却是 0 行明细」。

**边界**：不做仓库管理页 / 调拨页（多仓仍走建仓接口）；历史批次上写了别名的仓库文本不改写、
也不计入主仓盘点。

### 商品资料不再填库存：库存只按真实入库/出库累计，历史手工数值按真实单据重算（2026-10-24，issue #7597）

**改前**：建商品时在 SKU 矩阵里直接填一个库存数（Excel 导入模板也有「库存」列，自动生成 SKU 时还默认 100）——
它和真实入库没有任何关系，商品档案上的数字成了「库存」，商家看到的和实际在库的对不上。

**改后**：商品资料不再设置库存：
- 商品表单、建品接口、Excel 导入模板都不再有库存录入口；新建商品与新建 SKU 一律从 0 起算；
- 库存只能由**真实单据**改变：入库单过账、订单扣减、售后回补、批次盘点 ——
  每一笔都在「库存明细」里可查；
- 存量商品上手工填过的数值**一次性重算为真实单据净额**（没有任何入库/出库的商品 ⇒ 0），
  重算本身也记一条库存明细（说明里写清原因）；
- 商品列表 / 详情继续展示账面余额（SKU 汇总），只读；表单里的「总库存」改成只读说明。

**影响（需要商家知道的）**：从未做过入库的商品，库存会显示 0；要先录入库单（或期初建账）才能下单卖出。

### 质量成本补上「报废工时」—— 报废的料还是查不到，但工时不再空着（2026-10-23，issue #7377 段 8）

**改前**：质量成本卡里「报废」一栏永远是「未采集 / 未知」，合计永远标着「不是完整质量成本」。

**改后**：报废拆成两项分开看：
- **报废工时**（新增，可算）：按报工里 `work_type=scrap` 的**单价快照 × 数量**汇总，和返工同口径；
  窗口内一条报废报工都没有 ⇒ 显示「未知」并写明「未发生 ≠ 0」；
- **报废料**（物料成本，仍未知）：质检记录只到成品帘级、没有到批次 ⇒ 依旧「未采集」，
  且**不会**因为工时能算了就顺手填个数。

维度汇总（按客户 / 按工序 / 按商品）也多了「报废」一列，与返工分开展示 ——
两种成因对应两种处置，相加成一个数只会让人看不出该改哪一头。CSV 同步加两列。

### 超授信被拦时，在订单页就能申请提额（2026-10-23，issue #7374 段 4）

**改前**：下单撞到客户授信额度时只有一句「尚缺 ¥600」，商家得自己抄手机号与金额去审批中心提申请 ——
抄错了就是「批了也用不上」。

**改后**：订单创建被「超出客户授信额度」拒时，**自动弹出授信申请**：
- 对象 = **该客户手机号**（闸门就是按手机号找审批的），金额预填原文里的**「尚缺额」**而不是订单总额
  （批多了会白占客户额度）；
- 千分位金额也认（`尚缺 ¥1,200.50` 不会只认成 `1`）；
- 不是授信拒绝的报错、或客户手机号还没填 ⇒ **不冒入口**（不乱猜）。

### 采购单与价格本改从「选品器」里挑 SKU —— 不再要商家手抄雪花号（2026-10-23，issue #7567）

**改前**：新建采购单的「明细」是一格要手抄 SKU 编号的输入框（≈19 位雪花号，如 `2097126615461462018`），
填错服务端也不拦 ⇒ 能落成一张全是垃圾行的采购单；价格本顶部同样要手填「SKU 编号」，并且页面把它
`Number()` 转了一遍 —— 末位被吞，查不到这个 SKU（#5904 同族）。采购单「收货」弹窗还很直白地把雪花号印在屏幕上。

**改后**：
- 入库单那套两栏选品件抽成**公共组件**（左搜商品 → 右勾 SKU；读失败与空态严格分开），
  入库单 / 采购单 / 价格本三处共用同一份：采购单**勾一个 SKU 就加一行明细**（数量与单价在行内填），
  价格本是单选用它切换正在维护的 SKU；
- 采购单「收货」弹窗逐行显示**商品 / 颜色 / 门幅**（由服务端解析），不再把内部编号印给商家；
  取不到展示名时如实说「商品信息缺失」，不拿编号顶替；
- 价格本全程按**原样字符串**传 SKU 编号（雪花号不再经 `Number()`）；
- 类级守卫：页面里再出现手打 SKU 的输入框、把 `skuId` 绑到输入框、或对 `skuId` 做 `Number()`
  ⇒ 单测当场红（三个消费面必须继续引用公共组件）。

### 库存滞销能按仓库看了 —— 筛选只挂在吃这个维度的表上（2026-10-23，issue #7377 段 7）

**改前**：报表中心的「库存滞销」只能看全仓汇总，想知道「哪个仓压货最多」得自己导出 CSV 再筛。

**改后**：库存滞销卡右上多了**仓库下拉**（全部仓库 + 各仓名），选中即按该仓重取这一张，
其余四张表不跟着重打（它们没有仓库维度）。取不到仓库列表时下拉只剩「全部仓库」，不挡报表本身。

**为什么不做「全局筛选条」**：报表之间没有共同的归属键（毛利按订单、业绩按制单人、质量成本按客户/工序/商品、
滞销按仓库），硬做会出现「选了仓库，毛利那张表不知道怎么变」的死角 ⇒ 筛选只给吃该维度的表。

### 质量成本还能按商品看了（2026-10-23，issue #7377 段 6）

**改前**：质量成本能按客户、按工序摊，但看不出「哪个商品最费质量钱」—— 而这正是选品与改款的依据。

**改后**：质量成本卡多了第三档「**按商品**」：
- 一个订单里多个商品时，赔付与返工都**按订单行金额比例**摊开（用户 2026-10-23 裁定「按比例」）；
- 摊完**逐分对得上**：四舍五入的残差补给金额最大的一行，所以「各行之和 + 无法归属 = 合计」不会被分位破掉；
- 订单查不到、没有明细行、报工没挂加工单 ⇒ 进「无法归属」并写明原因（不静默丢）；
- 页面写明口径：**多商品订单的赔付分摊是口径而非事实**（退款流水本身不区分商品）。

### 拼色帘的用料算对了：0.65 / 1.2 米是「配布定长」，不是「每折吃布」（2026-10-23，issue #7560）

**改前**：拼色款把纸质速查表表头那两个数当成「米/折」去乘褶数 —— 6.6 米窗、52 折双开，
拼 1 次算成 **34.1 米**、拼 2 次 **62.7 米**。而同一张纸表的「主布拼色对开」列在 52 折只写 **13.2 米**，
两个数不可能同时成立；商家看到的用料是实际用布量的两到四倍。

**改后**：
- **主布**仍按单色口径 `0.25 米/折 × 折数 + 余量`（纸表四列斜率都是 0.25 ⇒ 拼色不改每折吃布）；
- **主布余量**每幅少 5cm（单开 0.15 / 对开 0.20）—— 拼缝处不重复留边；
- **配布**是**定长**：拼 1 次 0.65 米、拼 2 次 1.2 米，整幅一次；
- 同一扇窗（6.6 米 / 52 折双开）：拼 1 次 **13.9 米**、拼 2 次 **14.4 米**（单色 13.3 米不变）；
- 「算料口径」页的拼色那一档改叫**「拼色配布长度」**；旧的「拼 1 次 0.65 米/折」读法作废；
- 拼 3 次仍**拒绝算料**（纸表没有它的配布长度，不插值）。

### 韩褶用料公式串改成能算通的写法（2026-10-23，issue #7560）

**改前**：下单页「用料公式」印的是 `韩褶公式：(3+0.2)×2 → 23折 → 0.25×23+0.2 = 5.95米` ——
左边 `(3+0.2)×2 = 6.4`、右边 `5.95`，同一行两个数对不上：余量被**加到窗宽上再乘褶倍**了。

**改后**：按纸表的真实推导链印：`韩褶公式：3×2−0.2 = 5.8 ÷ 0.25 = 23.2 → 23折 → 0.25×23+0.2 = 5.95米`；
进位 / 分幅真的改了米数时逐段写明（`→ 进位 6米` / `→ 分幅后 = 16.5米`），不再用最终米数冒充算式结果。
公式下方参数说明里那个余量改叫**「整幅余量」**（它是整幅窗帘的包边量，不是每片的）。

### 销售单去掉「品名」列，左上角加作业单扫码报工二维码（2026-10-23，issue #7530）

**改前**：销售单一联 9 列（含「品名」），整张纸上没有任何扫码入口 —— 工人想知道「这单该做哪些活」，
得回电脑查，或者等一张任务卡。

**改后**：
- 「品名」列撤下（列宽按剩下的 8 列重分配），单据身份由**货号 / 颜色 / 门幅**承载；
- 纸面**左上角**印**作业单扫码报工码**（码值 = 服务端下发的 `scan_url`，形如
  `https://app.migaozn.com/o/7K3M9QP2`；短码印在码旁，扫码枪 / 相机读不出时工人可手输）——
  工人扫码即进报工页，落到这张作业出库单；
- **没有码就不画**：存量单还没实例化短码 / 没有作业单时这一块**不出现**（不画占位框，
  也不印作业单号冒充一个扫得开的码）。
### 被闸门拦下时能就地申请审批了（2026-10-23，issue #7374 段 3）

**改前**：改价低于成本、盘点有差异时，页面只显示一句「必须先有已通过的审批」——
商家得自己搞清 `objectType` / `objectRef` / 金额门槛，再去审批中心手抄对象编号，写错了还会「批了但用不上」。

**改后**：被拦下的地方直接给「申请审批」：
- **盘点单**：完成被拒时自动弹申请，**对象 = 该盘点单号**、**金额 = 差异合计**（页面本来就有这两个数）；
- **价格本**：低于成本被拒时自动弹申请，**对象 = 当前 SKU**、金额提示「要 ≥ 成本价」（前端拿不到成本价，不瞎填）；
- 金额留空就**不传**（不传 0 —— 0 会让「金额 ≥ 门槛」恒不成立，等于白提）；
- 理由必填；同一对象已有待审申请时，服务端原话照实显示。

### 算料口径的输入框能填 3 位小数，余量 / 卷边 / 超阈 / 褶倍下限 / 进位步长也能设 0（2026-10-23，issue #7548）

**改前**：算料口径的数字框只收两位小数 —— 填 `0.125`，光标一离开就被改成 `0.13`（毫米级口径根本填不进去，
且现场看不出来是被系统改的）。同时，余量、上下卷边、超宽 / 超高阈值、褶倍下限、用料进位步长**一律不许填 0**：
输 0 保存会被整份拒绝（「必须大于 0」），商家想「这单不留余量 / 不要进位」没有任何办法。

**改后**：
- **小数位**：算料口径**所有**数字框（8 个标量 + 档位褶倍 + 拼色每折用料 + 「阈值试算」4 格）都收 **3 位小数**
  （毫米精度，与库里 `NUMERIC(6,3)` 同口径）；第 4 位仍按 3 位归一（不是「不限制位数」）。
- **可以设 0**（负数仍拒）：单开 / 多开余量、上下卷边、超宽阈值、超高阈值、褶倍下限、用料进位步长。
  0 的含义逐项明确 —— **不留余量 / 不留卷边 / 全部按超宽或超高 / 关闭褶倍下限 / 不进位**。
- **仍须大于 0**：单色 / 拼色每折用料、档位褶倍 —— 这几项填 0 会让用料算成 0 米（即报价 0 元），有意不放开。

### 报价单上的收款码：预览里就看得见，且只显示二维码本身（2026-10-23，issue #7536）

**改前**：① 收款码是**打印那一刻**才去取的（`beforeprint`），而预览层根本不派发该事件、
真打印的纸面快照又在同一帧完成 —— 结果是**预览里永远空白、第一次打印纸上没有码**（第二次才有）；
② 上传的二维码图整个塞进 22mm 方框，图里的白边一起印上，码只剩中间一小块。

**改后**：① 打开预览 / 点打印时就取码，打印前**等码到齐**再出纸（上限 2.5 秒，超时也照常出纸）；
② **上传时**就把白边裁掉（`企业基础设置 → 收款码`），纸面直接用裁好的图、只留二维码本体 ——
**之前上传的图如带白边，重新上传一次即可**（裁失败一律退回原文件，不影响上传）。

### 建品页「补充一句」写的货号 / 门幅 / 颜色命名规则现在真的会填进表单（2026-10-23，issue #7528）

**改前**：在那句补充要求里写「货号是 2659，颜色格式是 2659-序号+颜色名，门幅是 2.8 和 3.2」，
一键填入后**一个都没生效** —— 货号空着（而它是必填项）、门幅没选、颜色不按格式、SKU 矩阵 0 行。
原因不是模型没听劝：货号不在识别字段表里、门幅的**推理值**按既定口径只给建议不落值、
那句话本身只当推理上下文（逐字「不得改变输出格式与铁律」），而 SKU 行由「颜色 × 门幅」生成。

**改后**：那句话里的**字面事实**由前端确定性解析（不经模型、零网络），以第三枚来源
`[商家填写]` 单独成段给商家逐格勾选：
- **货号** ⇒ 商品属性里的「货号」（`skuCode`）；
- **门幅** ⇒ 「规格尺寸」按 2.8 米 / 3.2 米选中（最多 3 根，来自那句话）；
- **颜色格式**（如 `货号-序号+颜色名`）⇒ 把图上抄到的颜色改名为 `2659-1米白`、`2659-2雾霾蓝`
  （序号 1 起、不补零；颜色名单仍只来自图上）；
- **规格属性**（材质 / 功能 / 工艺 / 风格 / 花型）⇒ 命中内置选项就选中；
- 颜色 × 门幅 ⇒ **SKU 行自动生成**（价格仍留 0，由商家填）。

**口径**：图上已经抄到的值**不被覆盖**；`[米宝解读]` 的推断值可被商家明说的字面事实覆盖；
模型推理填门幅 / 售价的那条铁律**未改动**（后端契约与白名单零变化）。
### 客户详情「标签」：没有标签可加时，点「+」不再没反应（2026-10-23，issue #7526）

**改前**：系统还没建过标签（或这个客户已经打上全部标签）时，点「标签」卡片右上角的 `+`
什么都不会发生 —— 选择面板被「有可加标签」这个条件整块挡掉了，商家以为按钮坏了。

**改后**：点 `+` 一定有反馈。没有标签可加时，面板里说清原因（「系统还没有标签」/「这个客户已经用上
系统里全部标签了」），并给一个按钮：**去添加标签** → 一步落到「客户管理 → 标签管理」
（`/customers?manageTags=1` 直接打开标签管理），不用再回列表页自己找入口。
### 审批终于有了裁决屏（2026-10-23，issue #7374 段 2）

**改前**：改价、超授信、退款、采购超量、盘点差异这些闸门**服务端早就在拦**，但观星台里没有入口 ——
谁提交了、批没批、还能不能用，全靠问人。

**改后**：交易管理组新增**审批中心**：
- 五类申请一处裁决（通过 / 驳回 / 撤回），带「待审 / 已通过 / 已驳回 / 已撤回」计数与类型筛选；
- **批一次用一次**：被业务用掉的审批挂「已使用」，不会再给裁决按钮，不会重复放行；
- **只对待审给动作**：已裁决的行不给按钮，让能点的都失败是坏界面；
- **驳回必须写原因**（申请人会看到这句）；**不能给自己的申请裁决**（服务端拒绝的原话上屏）；
- 撤回只对申请人本人显示。

### 建品页 AI 生图的模型链切到 qwen-mt-image-2.0（该模型暂不可用，已改成如实报错）（2026-10-23，issue #7538）

**改前**：生图链是 `qwen-image-3.0 → qwen-image-2.1-pro → qwen-image-2.1-turbo`（免费额度已用尽）。

**改后**：按裁定切成 `qwen-mt-image-2.0`。⚠️ 它是**图片翻译**模型、不接图生图
（issue #7341 实测 HTTP 400 InvalidParameter）⇒ 在额度恢复 / 换回可用模型之前，
点「AI 生成商品图」会失败。失败理由同步改**如实**：现在说的是
「生图模型不可用：配置的模型都不接这类图生图请求（非配额原因）」，不再说成「额度用尽」
（两者给商家的行动方向相反：等额度 vs 找平台换模型）。恢复 = 改 `IMAGE_GEN_MODELS` 一行配置。
### 黄金策能对已选商品生成商品图了（2026-10-23，issue #7541）

**改前**：想给某个商品出一张新图（主图 / 材质 / 工艺 / 场景），只能去建品页上传样图再生成，
对话里提这个需求时黄金策只能让你去后台操作。

**改后**：在对话里说「给这个商品生成一张图 / 出张材质图」，黄金策先定位到具体商品，
取该商品**档案里的主图**做样图生成一张新图，并以卡片预览：电脑上点「下载图片」存盘，
手机上点「保存到相册」（微信内长按图片保存）。
- 商品没有主图时会直接告诉你「先去上传一张主图」——不会拿别的商品的图凑、也不会编一张；
- 生成能力不可用（含模型接不了这类请求）与额度用尽会**分别**说明，不混成一句话；
- 只出图、不落库：生成图不会自动变成商品主图，要采用请在「商品管理」里自行上传。

### AI 生成的商品图生成即自动填入图片位（2026-10-23，issue #7533）

**改前**：建品页 / 编辑商品页的「AI 生成商品图」生成成功后只回一张**预览**，必须再点一次「用这张」才写进表单
（主图 ⇒ 封面位，材质 / 工艺 / 场景 ⇒ 详情图末位）—— 那一步藏在预览旁，商家漏点就等于白生成：
表单没变 ⇒ 保存后商品里也没有图。

**改后**：**生成成功即自动填入图片位**，并给一行「已填入主图封面位，可继续生成其他用途」的反馈；
**再生成一张 = 替换这一张**（不叠加）。仍不自动保存：结果只写进表单，提交仍是商家的动作。

### 打印收成一个入口，且不再挑订单状态（2026-10-23，issue #7544）

**改前**：订单详情页的打印入口按订单状态给出 —— 待付款只有报价单，**已关闭 / 退款中的单子一张都打不出来**；
四个按钮（打印报价单 / 打印加工单 / 打印销售单 / 打印发货单）还和「退款」并排常驻，单据一多就把操作行铺满。
「作业单」区块里另有一个「打印」，同页两个打印入口。

**改后**：
- 页面上只有**一个**「打印」入口（在页面标题右侧），**任何状态都能点**（含已关闭、退款中）；
- 点「打印」先看到纸面预览（真尺寸纸框 + 「装不装得下」自检），顶部一排便签切换单据：
  销售单 / 加工单 / 报价单 / 发货单 —— 默认销售单（三联纸 241×140），换到加工单纸型跟着变 A4；
  点「打印」才真的出纸，一次仍只放一份单据上纸；
- 「作业单」区块不再自带打印按钮（加工单走同一个入口）；「复制全部」（复制作业单文本发加工方）保留。

### 通知能点回单据了，入库过账/作废必发站内信（2026-10-23，issue #7524）

**改前**：站内信只有一段文字 —— 标题恒等于模板名（如「入库过账通知」），铃铛里看不到单号、也点不进单据；
而且**入库链路一条通知都不发**（入库单是全仓唯一改库存/成本的地方，过账后除了操作人没人知道库存变了）。

**改后**：
- 通知带业务对象与落地页：标题可含单号（如「入库单 RK-20261023-0001 已过账」），点条目先标已读、再跳到
  对应页面（入库单 → `/inbound-orders?keyword=<单号>`，直接按单号过滤）；通知中心可按「订单 / 售后 / 入库单」
  筛，未读圆点按严重级着色（正常 / 提醒 / 紧急）。
- 入库两条系统通知（发给租户管理员）：**过账**（供应商 / 行数 / 米数 / 金额 / 操作人）、
  **作废**（原因 / 操作人）。
- 同一事件 × 同一单据 × 同一收件人只落一条（重放/重试不刷屏）；未传结构化信息的老调用方行为不变。
### 报价单纸面更干净了：不再印「品名」列与「工艺」行（2026-10-23，issue #7527）

**改前**：每套明细是 9 列，第一列「品名」在面料行与加工费行**连印两遍**（加工费行本来就靠
「组件 = 加工费」区分）；下面还压着一整条「工艺」行（工艺 / 加工类型 / 打开方式 / 用料公式 /
算料 …），一条常驻 4 行高，把发给客户的凭证铺成了生产工单。

**改后**：明细收窄成 8 列（组件 / 货号 / 颜色 / 门幅 / 尺寸 / 数量(米) / 单价(元/米) / 小计，
列宽重新归一），「工艺」行整条撤掉 —— 部位 / 算料仍在**订单详情页**与**加工单**上看，
只是不再跟着报价单发给客户。

### 报表中心能按时间区间看了（2026-10-23，issue #7376 段 6）

**改前**：五张报表都是「全部历史」——想知道「这个月质量成本多少」只能自己心算减一遍。

**改后**：报表中心顶部有区间栏（从 / 到 + 本月 / 上月 / 近 90 天 / 全部）：
- 只有「**订单毛利 / 员工业绩**（按下单日期）」和「**质量成本**（按返工报工日、退款发生日）」吃区间；
- **库存滞销与应收账龄是「此刻」读数**，不受区间影响 —— 这句话写在页面上，免得出现
  「我筛了 10 月，滞销怎么没变」；
- 换区间只重取吃区间的那几张表（不会把此刻读数也重打一遍）；「全部」= 不传参数。

### 整卷布料单改报「出库」工序，不再要求报「裁剪」（2026-10-23，issue #7523）

**改前**：卖布单不论散剪还是整卷，作业单一律按布料主线 `裁剪 → 打包` 执行 —— 整卷售卖时工人
必须报一道并不存在的「裁剪」，发货守卫还要求它必须完成；系统里也没有「出库」这个动作。

**改后**：按订单行 `sellingMethod` 分叉（只对布料产品形态生效）——
整卷（`full_roll`）= **`出库 → 打包`**（工人按卷/批次拣货，**批次号即卷号**）；散剪（`bulk_cut`）
保持 `裁剪 → 打包`。`出库` 是独立工序（单位 **卷**，应做数量 = 订单行卷数），工人扫码即可报工；
工人屏部位规格新增「卷数」。发货守卫口径不变（作业单完成才能发货），不新增单据、不新增逐卷表。

### 黄金策不再把「内心思考」当回复发给商家（2026-10-23，issue #7512）

**改前**：模型把输出预算全花在思考上、正文为空时，`_extract_content` 会**回退把思考原文当正文**返回
（只有 `<think>…</think>` 时也一样），于是商家收到的「回复」其实是模型的自问自答
（实证会话 `sess_5742c5b5c43a48b1`：商家要做营销海报，收到的是一段「先问文案？先查商品？…让我调 product_search」）。

**改后**：用户可见面**永不**回退思考文本 —— 正文为空 / 只有思考时返回空串，由固定的兜底话术接管；
思考内容只在日志里留痕。

### 做营销海报时，「先查商品」不再被当成违规（2026-10-23，issue #7512）

**改前**：工具描述把「调用前必须先问商家①哪个商品（先用 product_search 定位）②主标题③卖点」写在同一个前置句里
⇒ 模型在「查商品算不算『调用』」上反复权衡，最后把权衡过程当回复发出去。

**改后**：规则拆成两条 —— **商品可以先查**（`product_search` 列候选让商家挑）、**文案必须先问**
（主标题 + 2~3 条卖点商家确认前不得调用 `marketing_poster`），并明确「只把结论说给商家，权衡过程不写进回复」。

### 质量成本能按客户、按工序摊开了（2026-10-23，issue #7377 段 5）

**改前**：质量成本只给三项汇总（返工 / 报废 / 赔付）——「贵多少」看得到，「贵在谁身上、贵在哪一步」看不到，
没法决定是去挑客户还是去改工艺。

**改后**：质量成本卡多了「**贵在哪**」切换：
- **按客户**：返工经「报工 → 加工单 → 订单 → 客户」归集、赔付经「退款流水 → 订单 → 客户」归集，
  按金额倒序列前五家；
- **按工序**：返工直接按报工行的工序名归集（哪道工最费返工钱）；
- 🔴 **归属不了的金额单独列出来**（并写明为什么）：合计 = 各行之和 + 无法归属 —— 悄悄丢掉会让
  每行看着都对、总额却对不上；
- 维度下也能**导出 CSV**；切换维度只重取这一块，不会把整页五张表重打一遍。

顺带修掉一处真问题：**质量成本卡一直收着起止日期却没用**（「参数收了不用」比没有参数更坏 ——
调用方以为筛过了，实际拿到的是全量），现在真的按窗口过滤。
### 派单只有一个入口了：普通订单去「智能派单」，加急单才能在订单详情直接派（2026-10-23，issue #7507）

**改前**：订单详情页的「生成加工单」按钮是**第二条派单入口** —— 它不走智能派单的同料合并，
还会抢在系统自动成批之前把单派走（那一单就再也并不到一起了）。

**改后**：
- 普通订单在订单详情页**不再有**「生成加工单」按钮，改成一句说明 +「去智能派单」直达入口
  （同料订单合并领料，更省料）；
- **加急订单保留直派**（加急本来就不参与合并，智能派单页也是让它们插队单派）；
- 服务端同口径把关：绕过页面直接调接口给普通订单派单会被拒，并明确告诉你去哪儿派；
- 米宝（B 端）关于「生成加工单」的说法同步改成指向智能派单。

### 黄金策可以直接改算料配置了（改前改后逐键确认）（2026-10-23，issue #7514）

**改前**：商家问「算料参数怎么设置」，黄金策只会答「这个只能查、不能改」——
它甚至没查过本店当前配置（那句话是从知识库里编出来的），商家还得自己摸到后台页去改。

**改后**：算料配置的**变更**接回黄金策（后台那条读写接口本来就在，缺的是对话面）：
- 说「上下卷边改成 0.25」「单开余量调到 0.25」这类话，黄金策**先查本店当前值**，
  再发一张确认卡**逐项**列出「改前 → 改后」（用「上下卷边合计」「单开余量」这种人话字段名，
  不摆内部键名），**点卡之后**才真正落库；
- 卡上的「改前」会与服务端当前值**逐键核对**：确认期间别人改过 ⇒ 本次**不做任何修改**，
  而是重新取一次值、再确认一遍（不会把过期值写进去）。

**边界**：只改**点名的那几项**，其余配置原样保留（写回时逐键带全，不会被清空）；
**不支持**「重置为默认值」—— 要恢复默认请到后台「企业基础设置 → 工艺与路线 → 算料口径」页。

**影响**：改的是**报价用的用布量口径**（每折吃布 / 余量 / 褶倍下限 / 档位 / 进位步长…），
所以改前一律有确认卡；同一组改动重放结果一致（幂等），改错了随时可以再调回来。

### 售后详情页能直接发起返工了（2026-10-23，issue #7377 段 4）

**改前**：返工单页上一版刚上（段 3），但要开单得**手抄售后单号**再跳到另一个页面填 ——
售后判定要返工的人，多半正开着这张售后单。

**改后**：售后详情页右上多了「**发起返工**」：
- 填一句返工原因（必填，师傅要知道返哪一步）+ 关联加工单号（可留空）就开单；
- **已闭环/已驳回的售后单不再显示这个按钮**；这张单已经有未完结返工单时按钮变灰并点明是哪一张；
- 开过的返工单在本页列出来（单号 / 状态 / 原因），一步跳到「返工单」页推进；
- 返工接口读不到时，**工单本身照常看、照常处理**，只在返工那块写一行「没读到」。

### 黄金策悬浮助手点「全屏」真的铺满了（2026-10-23，issue #7508）

**改前**：只要你在悬浮助手里拖过一次缩放手柄，点右上角「全屏」后**还是左上角那个旧尺寸的小窗** ——
右边露出底下的页面，看着像「最大化没生效」。浏览器把上次拖出来的宽高记住了（存在本机），
全屏沿用默认尺寸的那句设置被它顶掉 ⇒ 换台电脑、清缓存就「好了」，代码里的毛病因此一直没被发现。

**改后**：
- 全屏是**布局契约**，尺寸归整屏所有 —— 拖拽记忆不再覆盖它，点进去就是**铺满**；
- 全屏态**不再显示缩放手柄**：最大化窗口不该还能被拖成小窗（也避免把当时的尺寸又写回浏览器）；
- 退出全屏照旧回到你自己拖过的那个尺寸，居中大窗的拖拽/双击复位行为**一点没改**。

### 售后要返工的活，现在能在观星台开单跟到底（2026-10-23，issue #7377 段 3）

**改前**：返工单的后端状态机早就在（#7377 段 2），但观星台里**没有任何入口** ——
售后判定要返工，谁在做、做到哪一步、做完有没有回写售后，全靠问人。

**改后**：侧边栏「生产管理」新增**返工单**（紧跟「质检记录」—— 判定要返工就开单）：
- 开单只要三样：**售后单号**（必填）、返工原因、关联加工单号（可留空）；
- 开工 → 完工两步走；**完工时售后状态才跟着往前走**（服务端只在售后单「处理中」时推进）；
- 同一张售后单同时只能有一张未完结的返工单；已闭环/已驳回的售后单开不了 ——
  这两条都是服务端判的，页面把原话显示出来；
- 页面上**没有金额**：返工花的钱按「返工报工」的计件金额进质量成本，页面写清这句口径并给去报表的入口
  （写下 ¥0.00 会让商家以为「建了单就在算钱」）。

### 报表中心多了「应收账龄」，五张表都能导出 CSV（2026-10-23，issue #7376 段 5）

**改前**：账龄只有接口（客户档案里的那个读面），老板想知道「谁欠得久」还得问 AI 或人工捞；
报表也不能导出，抄进 Excel 只能手抄。

**改后**：
- 报表中心新增**应收账龄**一卡：应收合计 / 其中逾期 / **多少家客户 · 多少张单**，下面列欠得最多的三家，
  **逾期的单独标出来**（总额里看不出谁欠得久）。
- 分档沿用既有口径（未到期 / 逾期 1-30 / 31-60 / 61-90 / 90+），**不在这里另算一套**。
- 🔴 **没有未结清应收时写「暂无数据」**，不画成「应收 0.00」——「没人欠钱」和「欠了 0 元」是两件事。
- 五张表（毛利 / 滞销 / 业绩 / 质量成本 / 账龄）各带一个**导出 CSV**：导的是页面上正在看的那份读数，
  缺值留空、真 0 照写 0，Excel 打开中文不乱码。
### 盘点单能在这里做了：按仓出任务、逐批次录实盘、差异先审批再完成（2026-10-22，issue #7373）

**改前**：盘点只有接口，商家在界面上找不到入口 —— 想对一次账得找技术。

**改后**：
- 侧边栏「仓储与物料」里多了**盘点单**，紧跟**库存明细**（先看账，再对账）。
- 出任务时选一个仓，系统把**出任务当刻**的账面数抄成快照（之后入库的变化不算进这张单）。
- 逐批次录实盘，差异由服务端算；
- 🔴 **没数的行写「未数」**，不预填 0 —— 「还没数」和「数出来是 0」是两件事。
- 🔴 **还有批次没数时不给差异合计**，只写「待录入（还有 N 个批次没数）」；全部数完才给数（含 0）。
- 🔴 **有差异必须先去「盘点差异」审批**：服务端会拒绝完成，页面把原话显示出来，不吞成「操作失败」。
- 实盘量可以是 **0**（盘空的真实结果），最多 1 位小数。

### 登录页页脚版权行补成公司法定全称（2026-10-22，issue #7493）

用户 2026-10-22（承接 #7491）：「补吧」。

- **改前**：登录页页脚 `© 2026 词元通达 · 观星台`（短名）
- **改后**：`© 2026 杭州词元通达科技有限公司 · 观星台` —— 与官网页脚、注册页**同源同文**；
  公司名在后台内部的落位不变（#7491：侧边栏不挂公司名，用户菜单「关于观星台」按需查看）。


### 价格本能自己维护了：一个页面录三层价（2026-10-22，issue #7375 段 3 前端）

**改前**：三层价（协议价 / 等级价 / 阶梯价）只有接口，商家在界面上找不到入口 —— 等于没有。

**改后**：
- 侧边栏「交易管理」里多了**价格本**，排在**销售订单之前**（先定价，才谈得上开单与收款）。
- 一个 SKU 一页看全三层价：**协议价**（客户专属）/ **等级价**（VIP 等级）/ **阶梯价**（按数量），
  每条都能停用。
- 🔴 **价格必须大于 0**：0 元等于白送，提交前就拦。
- 🔴 **低于成本的改价会被拒**，并且把服务端那句「必须先有『改价』审批」原样显示出来 —— 不是一句「保存失败」。
- 🔴 **没有的那一层写「未设置」**（下单会继续往下找），不画成 ¥0.00。

**顺带修掉一个真问题**：`PricingController` 的读码原本写的是 `order:view` —— 权限目录里**没有**这个码
（只有 `order:list` / `order:detail` / `order:create` / `order:update` / `order:refund`），
也就是说**报价与价格本接口此前对所有人都是 403**。已改为 `order:list`。

**边界**：没有逐条编辑弹窗（改价 = 重新录入）；协议价要手填客户 id（客户选择器待接）；
看不到「审批中」状态；无导入导出。
### 公司名撤出侧边栏，改到用户菜单「关于观星台」（2026-10-22，issue #7491）

用户 2026-10-22：「我们的公司名？放左下角用户会有想法的吧」。

- **改前**：侧边栏页脚在品牌署名下方常驻一行「杭州词元通达科技有限公司」（#7485 加的）——
  侧边栏是租户的地盘，常驻供应商法定全称等于往商家工作台里放一行水印。
- **改后**：侧边栏只留品牌署名「✦ 观星台」；公司名改到顶栏用户菜单的「关于观星台」→ `/about`
  （官网关于页，新标签页打开）—— 按需查看，不占租户工作台的常驻面。
- **边界**：登录页页脚 / 官网页脚的公司名露出不变；菜单结构 / 权限 / 折叠交互不变。

### 侧边栏页脚重设计：去掉 MIGAO 与方框，改成「星标 + 观星台/公司名」两行 lockup（2026-10-22，issue #7487）

用户 2026-10-22 截图 + 逐字：「移除米高的叫法，观星台=米高了，这样太丑了，你设计的好看些」。

- **改前**：页脚 = 圆角小牌（观星台 / MIGAO）+ 小牌下方单独一行公司名 —— MIGAO 与观星台是同一个名字（#6530 改名），
  方框又让署名看着像按钮，公司名还被甩在框外。
- **改后**：页脚收成一块**「星标 + 两行 lockup」**（无方框）：金色四角星（14px）+ 上「观星台」
  （13px / 字距 0.2em / 暖白）+ 下「杭州词元通达科技有限公司」（9px / 暖灰 `neutral-500`，lockup 第二行）；
  右侧仍是小号 ghost「收起」。
- **边界**：折叠态不渲染品牌 / 公司名；企业名缺失时页脚不渲染；菜单 / 权限 / 折叠交互不变。

### 页脚带上公司法定名称（一行暗淡小字，放在品牌行下方）（2026-10-22，issue #7485）

用户 2026-10-22：「要不要带上我们公司的名称，这样是否合适？可以用一行暗淡的小字」。

- **改后**：侧边栏页脚在「观星台 / MIGAO」小牌下方加一行 10px 暖灰小字「杭州词元通达科技有限公司」
  （`text-neutral-500`、字距 0.02em）—— 产品内唯一的**常驻归属**信息，与官网页脚
  `© 2026 杭州词元通达科技有限公司 · 观星台` 同源。
- **边界**：折叠态不渲染；企业名缺失时页脚不渲染品牌、公司名也不渲染（不出现「只有公司名、没有品牌」的残缺页脚）；
  登录页 / 官网版权行不变。

### 侧边栏页脚品牌升级：观星台 / MIGAO 两行 lockup + 浅金玻璃底小牌（2026-10-22，issue #7482）

用户 2026-10-22（承接 #7480）：「先加 1 2」—— 拉丁副标 + 浅金玻璃底小牌。

- **改后**：页脚左侧的署名从「一行字」升级为一块**浅金玻璃底小牌**（`rounded-lg`、暖金→白的极浅渐变 + `ring-white/10`）：
  牌内上 = 金色四角星 +「观星台」（13px / 字距 0.18em / 暖白 `#ded7c7`），
  下 = 拉丁微标「MIGAO」（9px / 字距 0.3em / 暖灰 `neutral-400`；金色只留在星标与页脚细线，守住 AA 对比度）；右侧仍是小号 ghost「收起」。
- **判据**：新增「牌内两行都在」（`sidebar-brand-name` 逐字「观星台」+ 牌内「MIGAO」）；既有判据一条不放宽。
- **边界**：只动署名形态；折叠态不渲染品牌、企业名缺失时品牌占主位、折叠交互 / 菜单结构 / 权限过滤均不变。

### 侧边栏页脚：品牌署名改成金色星标 + 织金署名，与折叠控制同处一行（2026-10-22，issue #7480）

用户 2026-10-22 截图（红框圈住底部「观星台」）+ 逐字：「毕竟是我们的品牌，这样放置设计的太丑陋了，让我们品牌高大上一点」。

- **改前**：底部是一行 11px 灰字「观星台」，左对齐、与居中「收起」各成一行 ⇒ 像调试残留，不像品牌署名。
- **改后**：页脚一行 —— 左 = 金色四角星（`gold-400`）+「观星台」（12px、字距 0.18em、暖白 `#d8d1c3`）；
  右 = 小号 ghost「收起」。折叠态只留展开图标；企业名缺失时品牌仍占顶部主位（不重复渲染）。
- **边界**：只动页脚形态；菜单结构 / 权限过滤 / 企业 Logo 回退 / 折叠交互语义（点击仍折叠展开）均不变。

### 侧边栏左上角只留企业身份，平台品牌「观星台」沉到底部署名（2026-10-22，issue #7476）

用户 2026-10-22 截图 + 逐字：「左上角这块区域直接叫观星台用户可能不好理解？」→ 追问「但是我想把我们的产品品牌体现出来，
应该放在哪合适」→ 选定「侧边栏底部（收起按钮上方）一行小字：观星台」。

- **改前**：左上角 = `[Logo] 企业名 / 观星台`（#6590 起副标题逐字为「观星台」）。那一格的语义位是**租户身份**，
  品牌与企业名并列 ⇒ 商家（尤其上传了自家企业 Logo 后）会读成「两个主体并列」。
- **改后**：顶部只回答「我在哪家企业」（`[Logo] 企业名`）；平台署名沉到侧边栏底部、收起按钮上方一行 11px 小字「观星台」。
  企业名缺失时品牌仍占主位（同一栏不出现两次），折叠态不渲染品牌文字。
- **边界**：只动侧边栏这一处 —— 登录页 / 浏览器标题 / 官网 / 打印件 / 顾客端的品牌露出均不变；
  不改菜单结构、权限过滤、企业 Logo 回退；不改「观星台」这个名字本身（改名口径见 #6530）。

### 报表能看了：侧边栏多了「报表中心」（经营看板之后）（2026-10-22，issue #7376 段 4）

**改前**：四张报表只有接口，商家在界面上找不到入口 —— 等于没做。

**改后**：
- 侧边栏**最前席位**多了一项「报表中心」，就排在**经营看板之后**（两者同属经营数据面：报表是看板的下钻，
  所以不进「交易管理」这类操作组）；权限与经营看板相同，不需要重新分配。
- 一页看四张表：**订单毛利 / 库存滞销 / 员工业绩 / 质量成本**。
- 🔴 **没有数据就写「暂无数据」，不显示 ¥0.00** —— 「本月毛利 0 元」和「还没有数据」是两个相反结论。
- 🔴 **算不出来的标「未采集 / 未知」**，并在质量成本下明写「这不是完整质量成本，还缺哪几项」。
- 读失败时给常驻的失败卡片并附服务端原因（不是空白页）。

**边界**：报表页目前只有汇总卡（还没做逐行明细、日期筛选与导出，接口已支持）；账龄报表化与 CSV 导出仍未做。
### 售后和返工终于接上了：返工单 + 闭环唯一（2026-10-22，issue #7377 段 2）

**改前**：售后工单与生产返工是**两条线** —— 售后在工单里，返工只体现为车间报工的一个标记。
「这张售后单到底有没有在修、修完没有」没有任何载体，客户看到「已解决」时车间可能还在返工。

**改后**（接口先上，页面随后）：
- **返工单**：从售后工单开单（关联订单 / 加工单），四态 `待开工 → 进行中 → 完成 / 取消`。
- 🔴 **同一售后单同时只能有一个未完结返工单** —— 这条写在数据库约束里，不是靠人记：
  否则「修完没有」会有两个答案，成本也会算两次。
- 🔴 **已闭环/已驳回的售后单不能再开返工**（这正是「已闭环但返工单还在做」的来源）。
- 🔴 **完成时回写售后状态，且只从「处理中」推进到「已解决」** —— 待处理/已闭环/已驳回一律不动，
  覆盖它们等于替客服下结论。
- 取消返工**不回退**售后状态（返工取消 ≠ 售后已解决）。

**边界**：返工成本归集到单据、客户/商品/工序三维汇总、缺陷原因字典、返工页面都还没做。
### 报表中心第四张：质量成本（返工工时 / 报废料 / 赔付，分开算）（2026-10-22，issue #7377 段 1）

**改前**：质检能判「返工 / 报废」，售后能处理赔付，但**返工花的钱从来没进过账** —— 质量成本是多少，没人答得上来。

**改后**（接口先上，页面随后）：
- **质量成本报表**：三项**分开列** —— 返工工时（返工报工 × 工序单价快照）、报废料、赔付（退款口径）。
  合并成一个数最省事，但那样看不出「高在哪」，而三种成因对应三种完全不同的处置。
- 🔴 **未定价的返工工时不计金额**（未定价 ≠ 0 元工时），单独计数提示「还有几条没定价」。
- 🔴 **报废料成本记为「未采集」而不是 0** —— 质检记录只到成品帘级，还没有到批次，折算不了料成本；
  填 0 会被读成「本月没有报废损失」。
- 🔴 **窗口内没有退款流水时，赔付记为「未知」而不是 0**（未发生 ≠ 已核实为零）。
- 合计**只累加已知项**，并明确标注「这不是完整质量成本，还缺哪几项」。

**边界**：售后单 → 返工单的关联与回写、客户/商品/工序三维汇总、缺陷原因字典都还没做；
报废料成本要等「质检 → 批次」的关联补齐才能算。
### 报表中心第三张：谁卖得多（员工业绩）（2026-10-22，issue #7376 段 3）

**改前**：想知道「这个月谁出了多少单、卖了多少」，只能人工翻订单列表。

**改后**（接口先上，页面随后）：
- **员工业绩报表**：按制单人给出单数、收入、客单价（收入 ÷ 单数）。
- 🔴 **没有制单人的订单单独计数、不摊给任何人** —— 存量订单与 C 端自助单没有业务员，
  摊给谁都等于凭空加分，而且不会有任何东西报错。
- 客单价不做 0 除；「没有数据」仍然不等于 0（合计留空）。
- 数据范围同 P0-4：只看自己的业绩时，报表里也只有自己名下。

**边界**：**退款这一列没做** —— 退款真值要逐单查财务流水，成本高，本段先不做；宁可少一列，
也不放一个恒为 0 的假字段（那会被读成「这人没退过款」）。账龄报表化、CSV 导出、报表页面还没上。
### 报表中心第二张：哪些货压住了（库存滞销）（2026-10-22，issue #7376 段 2）

**改前**：库存有多少能查到，但「哪些货已经 3 个月没动过」没人能回答 —— 而那才是占钱的。

**改后**（接口先上，页面随后）：
- **库存滞销报表**：逐批次列出库存量、上次出库日期、已多少天没动、是否滞销，并给出总库存与其中滞销部分。
- **滞销口径写死**：还有货 **且** 满 **90 天**没出库（阈值随报表自述，可按需试算更小值）。
- 🔴 **从未出过库的货按入库日起算** —— 否则「一直没人动」的货永远进不了清单，最该被看见的反而隐身。
- 🔴 **没货的批次不算滞销**；**缺日期的批次不猜**（单独列出「无法判定」条数，不写成 0 天）。
- 与毛利报表同口径：「没有数据」不等于 0。

**边界**：滞销只按米数衡量（没有折算金额 —— 成本未知的批次会把金额合计拉偏，口径待定）；
周转率、员工业绩、账龄报表化、CSV 导出与报表页面还没做。
### 报表中心第一张：订单毛利报表（合计能复算，「没有数据」不等于 0）（2026-10-22，issue #7376 段 1）

**改前**：老板想看毛利/周转/账龄，只能问智能助手或人工捞数 —— 没有自助报表。

**改后**（接口先上，页面随后）：
- **订单毛利报表**：按日期区间列出逐单的收入 / 退款 / 面料 / 加工 / 毛利，并给出合计。
- 🔴 **合计 = 逐单之和**（同一份函数复算，不写第二条聚合 SQL）—— 老板不会逐行加，算错了没人发现。
- 🔴 **「没有数据」不等于 0**：没有命中订单时合计留空并标注「暂无数据」，不会被读成「本月毛利 0 元」。
- 🔴 **成本未知的单不进毛利合计**，但会单独告诉你有几单算不了 —— 否则合计数会虚高而每单看着都正常。
- 数据范围与「只看本人」同口径（P0-4）：业务员只看自己名下的单。

**边界**：库存周转/滞销、员工业绩、账龄报表化与 CSV 导出还没做；明细上限 500 行（超出未分页，
合计只覆盖命中的部分，页面要提示）；报表页面还没上。
### 让利让到亏本卖，得有人点头：价格低于成本要先过「改价」审批（2026-10-21，issue #7375 段 4）

**改前**：价格本能录了，但**没有任何底价闸门** —— 谁有录入权限，谁就能把协议价改到 0.01 元，
账面上只是「一个数字」，亏的是真金白银。

**改后**：
- 价格本录入（协议价 / 等级价 / 阶梯价）如果**低于该 SKU 的成本**，必须先有一条**已通过的「改价」审批**，
  否则**直接拒绝**并告诉你怎么申请；批过就用一次（一笔一批）。
- **等于或高于成本**不拦 —— 等于成本不算亏本。
- 🔴 **成本未知时不拦，但如实留痕**：存量商品很多没录进价，拿「未知」当「零成本」会让闸门形同虚设，
  一律拦又会让人绕开系统。所以放行，但在日志与判定结果里写明「这次没有底价可依」。

**边界**：闸门目前只接在**价格本**上；商品/SKU 的**基础售价**改价写面还没接（要动核心写面，下一段做）；
底价用的是「成本」而不是「最低毛利率」；价格本页面还没做。
### 价格本可以维护了：协议价 / 等级价 / 阶梯价都能录（2026-10-21，issue #7375 段 3）

**改前**：价格本（协议价 / 等级价 / 阶梯价）只能直接写库 —— 一个只有工程师能维护的价格体系等于没有。

**改后**（接口先上，页面随后）：
- 三种价都能**录入与修改**：协议价（客户 × SKU）、等级价（VIP 等级 × SKU）、阶梯价（SKU + 数量门槛）。
- 同客户同 SKU / 同等级同 SKU / 同 SKU 同门槛**只留一条生效价**（重复录入就是改价，不会叠出两条）。
- 🔴 **价格必须大于 0**：0 元与负数一律拒绝 —— 0 元成交等于白送，未定价就不该录。
- 阶梯的起订量必须大于 0、上限不得小于起订量。
- 可以停用某一条价格（软删）；找不到的记录给出明确提示，不静默成功。

**边界**：还没有「改价审批」（低于成本/底价必须审批）—— 下一段接；价格本页面也没做。
### 盘点单来了：账面快照留档，差异必须有人批过才调账（2026-10-21，issue #7373 段 2）

**改前**：只有「按批次最小回执」—— 谁盘了哪个仓、账面多少、实盘多少、差异怎么调的，全在纸上。

**改后**（接口先上，页面随后）：
- **盘点单**：按仓库出任务，把该仓当时有货的每缸布**账面数快照**下来（不留快照，事后就解释不了
  「当时为什么判它少了 3 米」）。
- 逐批次录实盘，差异自动算好；**没录的行不算「一样」，而是「还没数」**（未数就不许完成）。
- 🔴 **有差异必须先有审批**：没有「盘点差异」审批的通过记录，完成动作**直接被拒**（不是前端提示）；
  批过就用一次、当场消费。账实相符的单子不逼审批 —— 否则大家会绕过盘点。
- 🔴 **调整只改数量、不动成本**：盘点是账实对齐，不是成本重估（顺手改成本会让毛利凭空变化）。
- **同一仓库同时只能有一个进行中的盘点**（写在数据库约束里）：两个人各盘一遍时，谁的结果算数由系统回答。
- 盘亏调到负数、或明细自相矛盾（改了实盘没同步差异）⇒ 一律拒。

**边界**：周期盘点计划、库位级盘点、差异的成本重估都没做；盘点页面还没上（接口已就位）。
### 页面出错时不再只说「请重试」；迁移跑没跑可以直接查（2026-10-21，issue #7373 复盘）

**改前**：供应商 / 采购单这些页面读失败时只显示一句「加载失败，请重试」—— 405 没权限、500 服务端炸了、
断网，三种处境长得一模一样，商家只能反复点，客服也问不出线索（云上那次故障就是如此：真正原因只有服务端知道）。
另外「迁移到底跑没跑」没有任何接口能回答，只能登服务器翻日志。

**改后**：
- 失败态**说清为什么**：本页兜底句 + 服务端原文 + HTTP 状态码；没权限说找管理员、掉登录说重新登录、
  断网说网络、服务端没给原因时把状态码说出来。
- 采购单页补齐**页面级留白**（此前标题/按钮/卡片全贴边，整页看着是歪的 —— 与同族页面同款处理）。
- 新增 `GET /api/version/migrations`：暴露「真实失败 / 已知存量非幂等 / 台账已应用」三个计数。
  取不到执行器时报「未知」而**不是 0**（0 会被读成「跑了且全过」）；只读；**不暴露迁移文件名**。
### 修好了「采购单打不开」：逻辑删列的类型与代码语义对不上（2026-10-21，issue #7373 复盘）

**症状**：云端商家端「供应链 → 采购单」页面白屏，提示「采购单加载失败，请重试」。

**根因（真库实测，不是推测）**：这几张表的 `deleted` 列是**布尔**，而全局逻辑删配置按**整数**生成
`deleted = 0` ⇒ 数据库直接报「操作符不存在: boolean = integer」⇒ 读面 500。受影响的共 **7 张表**：
供应商、供应商付款、供应商付款核销、采购单、采购单明细、采购收货记录、收款核销明细 ——
也就是说供应商与付款相关页面同样打不开。

**为什么一直没被发现**：单元测试把 Mapper 全 mock 掉，SQL 根本不下到库；这类「列类型 ↔ 代码语义」
的不一致只有真库能现形。现在补了**真库判据**（真跑采购单列表/详情，改前必红）和**类级元守卫**
（扫全部实体的逻辑删注解 × 建库脚本列类型，双向拦），同类缺陷进不来。

**修法**：不动数据库 —— 列本来就是布尔，错的是代码对齐。7 个实体显式声明布尔语义的逻辑删，
**零迁移、零数据变更**，部署即生效。

**顺带确认**：迁移链与建库语义判据全绿（没有为了修这一个错去改历史迁移）。
### 仓库成了真东西：多仓 + 调拨单（缸号跟着布走，数量一分不变）（2026-10-21，issue #7373 段 1）

**改前**：`warehouse` 只是几张表上的**文本字段** —— 写错一个字就是「另一个仓」，对账时两边都对不上；
没有默认仓概念（新入库的行不知道落哪）；调拨只能手改文本，改了什么、谁改的都没留痕。

**改后**（接口先上，页面随后）：
- **仓库成了实体**：有编码（同租户唯一）、名称、类型（门店仓 / 加工仓）、默认仓、停用状态。
- **同租户只能有一个默认仓** —— 这条写在数据库约束里（部分唯一索引），不是靠服务层自觉。
- **调拨单**：调出仓 → 调入仓，逐**批次**（一缸布）明细，确认即两端到位。
- 🔴 **数量一分不变**：调拨只改批次的归属仓，不改数量；同一缸布换个仓，账面总量一字不动。
- 🔴 **缸号跟着布走**：明细直接引用批次，调拨后仍能追溯到缸（色差追溯不断链），成本也随行不重算。
- 调出 = 调入、批次不在调出仓、超过可调量 —— 三种一律拒（不做「尽力而为」）。

**边界**：这是**即时调拨**（确认即到位），两阶段「在途」与「调拨中不可售」在下一段；盘点单还没做；
仓库目前仍落在批次的文本列上（换成外键引用是下一步的结构性改造）。
### 「这一单特殊，请主管批」有出口了：超授信下单可以走审批（2026-10-21，issue #7374 段 1）

**改前**：只有权限码（能做 / 不能做），**没有审批**。客户超授信时只能「先收款 / 调额度」，
业务上常见的「这一单特殊，请主管批」只能线下微信说一声 —— 事后查不到谁批的、批了多少。

**改后**（审批接口先上，页面随后）：
- 新增**具名审批**：申请 / 通过 / 驳回 / 撤回四态，每条记录**谁申请、谁裁决、何时、批了多少钱、用在哪**。
- 🔴 **未审批的超阈动作在写面直接拒绝**（不是前端藏按钮）；审批通过后同一个动作才放行。
- 🔴 **批一次用一次**：超授信审批是「批这一笔」，不是「这个客户以后随便超」。用过即标记，
  再下单不会再放行；并发下只有一个请求能吃下这条审批（条件更新，不靠运气）。
- **不能批自己的单**：申请人不能裁决自己提交的申请。
- **不出现双真值**：订单**不存**「已批准」副本，只反向记「用了哪条审批」—— 审批被撤回时订单不会被误导。
- 🔴 **没有审批组件时退回改前行为**（超限即拒），绝不静默放行。

**边界**：本段只把**超授信下单**接上闸门；改价、退款、采购超额、盘点差异四类的类型与表已就位但闸门未接
（分别依赖改单审批面、退款流程、采购预算、盘点单）；多级会签 / 条件分支注定不做；审批页面还没有。
### 下单价格以服务端为准：有协议价就按协议价收，改前改后都留痕（2026-10-21，issue #7375 段 2）

**改前**：价格本做出来了，但**下单不走它** —— 业务员在表单上填多少就按多少收，「说好的协议价」形同虚设，
改过价也没人知道。

**改后**：
- 下单明细可以带 SKU（`skuId` 或 `skuCode`）。带了 ⇒ 服务端按价格本解析单价，**以服务端为准**：
  **协议价 > 等级价 > 阶梯价 > 标准价**。
- 🔴 **只在价格本命中的时候才改价**（协议 / 等级 / 阶梯）。只有标准价或根本没有价时不改 ——
  否则等于凭空改单，还会让存量订单一夜之间全部变价。
- **每一行的定价依据都留痕**：命中层级（协议/等级/阶梯/标准/未定价）、以及被改写前的客户端价 ——
  事后对账能回答「这一行为什么按这个价卖」「改前是多少」；被改写时另记一条审计（`price_server_override`）。
- **没带 SKU 的单不受影响**：手工行与既有调用照旧（价不被动、也不报错）。

**边界**：改单路径暂不做服务端定价（改价要走审批，属 P1-2）；低于底价的审批未接；价格本还没有录入页面。
### 价格由服务端算：协议价 / 等级价 / 阶梯价 / 标准价，一层层往下找（2026-10-21，issue #7375 段 1）

**改前**：下单价格**只来自前端传值** —— 同一件货，三个客户等级可以拿到同一个价；「给老客户便宜 5%」只能靠
业务员手改数字，改错了没人留痕；SKU 价格列默认 0 时还会静默变成「0 元成交」。

**改后**（解析先立，下单接线随后）：
- 价格本三张表：**协议价**（客户 × SKU）、**等级价**（VIP 等级 × SKU）、**阶梯价**（SKU + 数量区间）。
- 解析顺序固定：**协议价 > 等级价 > 阶梯价 > SKU 标准价**；结果**自述命中层级**（`source`），
  改价争议时有据可查。
- 🔴 **未定价 ≠ ¥0.00**：四层都没有价 ⇒ 返回「未定价」（价格留空），绝不用 0 代替（0 元 = 白送）。
- 阶梯是**闭区间**，`max` 留空 = 无上限；多档重叠时取门槛更高的那档。

**边界**：下单时「服务端为准 + 与客户端传价的差异留痕」还没接（段 2）；改价审批、促销/优惠券不在范围；
价格本目前没有录入页面。
### 客户也有了「负责人」：业务员只看自己负责的客户（2026-10-21，issue #7372 段 2）

**改前**：客户域没有「谁负责这个客户」这回事 —— 客户是从微信/H5 自助注册来的，表里没有任何归属字段，
所以「只看本人的客户」根本没有判定依据。

**改后**：
- 客户档案新增**负责人**。业务员的数据范围是「只看本人」时，**可见 = 我负责的客户 + 还没指派但出过单的客户**。
- 「还没指派但出过单」是**兜底**：存量客户全部未指派，没有兜底的话业务员上线当天会看不见任何客户（看着像数据丢了）。
- 一旦**指派给别人，就以指派为准**（哪怕我出过这个客户的单）—— 否则客户永远抢不回来。
- 和订单域同一套口径：直接拼 id 打开别人的客户，返回「客户不存在」，不是「无权限」。

**边界**：客户负责人目前**没有指派页面**（字段与判定已就位）；导出面与黄金策工具查询还没接数据范围。
### 授权到模块 ≠ 授权到数据：角色可以「只看自己建的订单」了（2026-10-21，issue #7372 段 1）

**改前**：权限码只管「能不能进订单模块」。一个业务员角色只要勾了「订单列表」，就能看见**全公司**的订单。
授权到模块不等于授权到数据。

**改后**：
- 角色新增**数据范围**两态：**全公司**（默认，存量角色行为一字不变）/ **只看本人创建**。
- 一个人有多个角色时**取最宽**：只要有一个角色是全公司，他就是全公司 —— 多给一个只读角色**不会**反而缩小可见面。
- 范围作用在**订单列表与订单详情两处同一口径**：列表只列出本人的单；直接拼 id 打开别人的单，返回的是
  「订单不存在」**而不是「无权限」**（403 等于告诉对方「这个 id 存在」）。
- 配置写错（未知取值）按**最窄**处理 —— 宁可让用户少看见数据来问，也不要因为一个拼写错误放开全公司。

**边界**：门店 / 部门 / 指定人员三个维度**还没做**（门店与部门在系统里没有实体）；客户域、导出、黄金策工具查询
尚未接入（黄金策走服务令牌、没有最终用户身份，需要先把身份透传定下来）。
### 毛利把加工费也算进去了；运费明说「还没采」而不是当 0（2026-10-21，issue #7371 段 2）

**改前**：毛利只减面料成本 —— 一单的车间加工费没算进去，毛利偏高；运费则根本没有数据。

**改后**（接口先上，页面随后）：
- **加工成本** = 该单的**计件金额**，直接复用计件工资 / 车间报表的同一份聚合（不另算一套，避免工资单与毛利两个数）。
- **有活儿干了但没定价**（未定价报工）⇒ 加工成本标「未知」、毛利留空 —— 未定价的活儿不会被静默算成 0。
- 毛利 = 收入 − 退款 − 面料 − 加工；口径自述升级为「面料 + 加工」。
- **运费**：系统里没有运费字段 ⇒ 明确标「未采集」（`freightCaptured=false`），不是「运费 0 元」。这是数据缺口，接运费登记后才补得上。

**边界**：退货回库的成本侧冲减未做；标准成本 / 移动加权不在范围；订单/商品/客户三视图与报表中心未做。
### 订单毛利算得出来了：收入 − 退款 − 面料成本，成本不明就明说「成本未知」（2026-10-21，issue #7371 段 1）

**改前**：只有现金流（收入、退款）与售价口径，看不到一单到底赚没赚 —— 面料按批次扣，进价在批次上，但从没被算到订单里去。

**改后**（接口先上，页面与报表随后）：
- **面料成本** = 该单所有扣料行的米数 × 该批次**当时**的进价快照（入库没录进价的批次，就是「成本未知」）。
- **毛利** = 收入 − 已退款 − 面料成本；毛利率 = 毛利 ÷（收入 − 退款）。
- 🔴 **成本未知 ⇒ 显示「成本未知」，绝不填 0**：填 0 会算出一个漂亮但虚高的毛利率（等于把成本当成没花钱）。
- 这是「**面料毛利**」，口径在返回值里自述（`scope`）：加工费与运费尚未计入，别当完全成本毛利用。
- 亏本单毛利为负、退满的单毛利率留空 —— 都不做「截断成 0」和「0 除」。

**边界**：加工费（计件/工序价）与运费未计入；退货的成本侧（退货回库）冲减未做；批次级成本与标准成本不在范围。
### 收款可以按订单核销了：一笔钱冲多张单，欠款按订单算清（2026-10-20，issue #7370 段 3）

**改前**：客户打来一笔钱，只能整单标「已收」；一次付掉好几张单时，账龄上分不清哪张还欠多少。

**改后**（接口先上，页面随后）：
- 收款（资金流水里的收入）可**按订单核销**：一笔收款可拆到多张订单，每张各记多少。
- 两条硬约束：**同一笔收款的核销合计 ≤ 收款金额**（差额 = 预收 / 待勾对，先付后货的合法状态，会显示出来）；
  **同一张订单的核销合计 ≤ 货值 − 已退款**（同一张单不会被重复收钱）。
- 只有**成功的收入流水**能核销；退款、失败流水一律拒；不能把钱冲到**别的客户**单上；已取消的订单不核销。
- 应收账龄升级口径：`应收 = 货值 − 已退款 − Σ核销`（此前只能按「整单有没有收款」判）。

**边界**：核销撤回（撤销某行）暂无入口；部分收款的页面在下一段；账期利息 / 多币种 / 发票不在范围。
### 新增大菜单「供应链」：供应商、采购单、入库单从「仓储与物料」挪过来（2026-10-20，issue #7369）

**改前**：供应商、采购单挂在「仓储与物料」下 —— 仓管要找采购得翻进仓库那一组，而「谁供货 → 买什么 → 到货登记」
本来是**进货这条线**上的事，与「发货单 / 库存明细 / 余料台账」不是同一件事。

**改后**（用户 2026-10-20 裁定「新增的菜单不能放到仓储与物流这个大菜单下，得加个新大菜单」）：

| 菜单组 | 成员（顺序即渲染顺序） |
|---|---|
| **供应链**（新） | 入库单 → 供应商 → 采购单 |
| 仓储与物料 | 库存明细 → 发货单 → 余料台账 → 省料看板 |

- 三项同码 `inbound:view`（采购与收货同岗位）⇒ **零授权 delta**：谁原来看得见，现在还看得见。
- 入库单排在本组第一个：手机端「入库过账」的可见面标注取该码树序**首个**承载节点。
- 一级菜单组数 5 → 6；侧栏、面包屑、命令面板（⌘K）、员工权限页、手机端导航、黄金策「导航」同步。

**边界**：采购退货、询价比价、委外都不在本次范围；组内不再新增节点前先看菜单四份副本是否同批改。
### 应收账龄看得见了：按到期日分五档（未到期 / 1-30 / 31-60 / 61-90 / 90+）（2026-10-20，issue #7370 段 2）

**改前**：客户授信与账期能设（段 1），但「谁欠我多久了」只能一单一单翻 —— 到期日、逾期天数全靠人算。

**改后**（接口先上，页面在下一段）：
- 到期日 = 下单日 + 该客户账期天数；账期为空或 0 ⇒ **现结**（下单当天即到期，不是「永不到期」）。
- 分五档：**未到期 / 逾期 1-30 / 31-60 / 61-90 / 90+**；到期日**当天**归未到期（客户今天付款仍算及时）。
- 应收口径：只算**未收款**订单（`paid_at` 为空），金额 = 货值 − 已退款；已对平/多收的单不进账龄面。
- 读面 = 全局合计 + 按客户分行（每行五档 + 金额 + 笔数），并回显分档基准日。
- 恒等式可复算：`应收合计 == 五档之和 == 各客户之和`（单测逐条钉住）。

**边界**：部分收款（一笔钱冲多张单）随「逐笔核销」上线；账龄页面/报表与导出未做。
### 采购单上线：下单 → 分次收货 → 关闭，收货进度自动算（2026-10-20，issue #7369 段 4）

用户逐字：「根据常见做法来裁定」—— 按常见做法：**一张采购单可分多次收货**，允许提前关闭（断货/取消）但必须写原因。

**改前**：只有入库单（货已经到了），没有「我打算买什么、多少钱、什么时候到」的单据面 ⇒
采购金额只能事后从入库单反推，也没法回答「这批货还差多少没到」。

**改后**：
- 采购单（`CG-yyyyMMdd-NNNN`）+ 明细（SKU / 数量 / 单价 / 金额）+ 收货记录（一次到货一行，可关联已过账入库单）。
- **状态是算出来的**，不是填的：`ordered → partially_received → received`；关闭 ⇒ `closed`（留原因）。
- 收货**不许超收**（本次 ≤ 采购数量 − 已收）；已关闭/已收齐不能再收；收齐的不能再关。
- 停用供应商不许下新单；单价两位小数准入；单号撞车自动换号重试。

**入口**：后台「仓储与物料 → 采购单」；一张单分几次到货、已收 / 未收实时算；收多了当场拦下；
到不齐就「关闭」并写原因（单据不删，原因留着备查）。

**边界**：收货**不自动生成**入库单（可关联已过账的入库单）；采购单暂不能改明细（要改就关单重开）；
按采购单看应付、对账单与账龄属后续段。
### 供应商往来能做真账了：登记付款（一笔可冲抵多张入库单），对账视图给出真实「尚欠」与「预付」（2026-10-20，issue #7369 段 3-B）

用户逐字：「按实际的来」—— 付款按**实际业务**记：一笔转账常常覆盖好几张入库单；先打款后到货也常见。

**改前**：只有「累计收货额」（段 3-A），没有付款登记 ⇒ 页面上「尚欠」永远等于「收了多少钱」。

**改后**：
- 新增付款单（`FK-yyyyMMdd-NNNN`）+ 冲抵明细：**一笔付款可冲抵多张入库单**；不冲单 = 整笔挂账（预付 / 待勾对），
  这是合法状态而不是错误。
- 四条硬约束：**Σ冲抵 ≤ 付款额**、**单张单累计冲抵 ≤ 该单金额**（不许同一张单被付两次）、
  **只能冲本供应商的已过账单**、**作废必须写原因且留痕**（作废后金额与冲抵同时失效，额度释放）。
- 供应商页对账卡新增「尚欠」列：`收货额 − 已付`；为负则显示**预付 ¥x**（不截零，不骗人）；
  每行可「登记付款」（按 `finance:create` 门控），弹窗**只登记实付金额**——不替你猜这笔钱付的是哪几张单。

**边界**：按单勾对的界面、对账单 / 账龄 / 红冲、付款审批流属后续段。
### 供应商页可直接看「按供应商累计收货额」的对账（付款登记还没做，页面上写成「未登记」而不是 ¥0）（2026-10-20，issue #7369 段 3-A）

用户逐字：「a」—— 段 3 选 **A（轻口径）**：只做「欠这家供应商多少」的对账视图，不做付款流水。

**改前**：采购额只能靠人把入库单按供应商名字肉眼加总；供应商页只有档案，没有任何金额面。

**改后**：
- 新增只读对账接口 `GET /api/admin/suppliers/payables`（读码 `inbound:view`，零授权 delta）：
  逐家给出**已过账**入库单的累计金额、单据数、首末入库日；刚建档没收货的也列出（金额 0）。
- 供应商页顶部新增「按供应商累计收货额（应付对账）」卡：逐家 + 合计。
- **诚实口径**：A 段没有付款登记 ⇒ 接口返回 `paymentsRecorded=false`，页面「已付」列显示**未登记**，
  并明说这一栏是「累计收货额（应付发生额）」，不是「尚欠」—— 把「没做」画成「没有」会让商家按错余额决策。

**边界**：付款流水 / 账龄 / 对账单 / 红冲属后续段；未挂档案的单据金额由「待指派」清单承接，两处不重叠。

### 全站下拉框统一成一套形态，筛选条的关键词输入框不再截断（2026-10-20，issue #7397）

用户三张截图 + 逐字：「输入框长度不够，文字被遮住了」「我们所有页面的下拉框都看着很别扭，不协调」
「都是这种不协调的问题」。

**改前**：业务面 38 处原生下拉各页自己拼样式 —— 一部分把箭头交给操作系统画（macOS 上是带框的原生小箭头），
一部分关掉了原生箭头却**没有画自己的**（下拉看着「没有箭头」），共享原语 `Select` 又是第三种形态。
知识库「关键词」输入框写死 200px ⇒ 占位文案「搜索标题 / 关键词 / 常见问法 / 回答内容」被截断，
而右侧按钮左侧留着一整片空白。

**改后**：
- 下拉只有一种形态：自绘暖色箭尖 + 36px 高 + 与同面输入框同圆角 + 主色焦点环 + 禁用态；
  真值源是 `frontend/admin-web/src/components/ui/Select.tsx` 的 `SELECT_CONTROL`，
  业务面 38 处下拉全部改引用它（`Select` 原语同时去掉叠在控件上的第二个箭头）。
  macOS / Windows / Linux 下拉长得一样，也不再随浏览器版本漂。
- 筛选条字段参与伸缩：知识库关键词输入框吃满可用宽度（长占位文案完整可见），窗口变窄时正常换行，
  不再出现「控件很短、右边空一片」。
- 只有企业入驻页（h-11 大字表单）与表格分页（h-8 紧凑档）保留自有尺寸，只借用同一份箭尖图形。

**未做（照实登记）**：输入框自身的 4px / 8px 圆角存量差异（筛选面 4px、表单字段面 8px）本轮不收口 ——
重启条件 = 用户对输入框形态提出同类反馈时，按同一份「控件真值」迁移。
### 订单列表不再允许「查全部」：不选下单时间时按最近 3 年查询（2026-10-20，issue #7404）

用户逐字：「需要做个兜底，不允许查全部」「最多回溯 近3年吧」。
下单时间范围在页面上可清空，清空后请求不带日期 ⇒ 关键词（客户名 / 电话 / 订单号）要在**本租户全部订单**
上逐行模糊匹配，分页每翻一页还要再来一次计数。现在：

- **后端兜底（权威）**：没给起点 ⇒ 起点 = 截止日（没给就是今天）往前 **36 个月**；没给终点 ⇒ 终点 = 今天；
  显式选了区间则**原样透传**（查三年前的某一单，自己选日期即可，不被截断）；
- **前端不再留空区间**：两端都清空时自动回填「最近 3 年」并提示「未选择下单时间，已按最近 3 年查询」
  —— 界面显示的就是实际查询的窗口；
- 为什么是补齐而不是报错：AI 侧物流追踪工具用 `GET /api/admin/orders?keyword=<单号>`（不带日期）解析订单号，
  拒绝会让该工具当场坏掉。

### 入库单可以挂到供应商档案上：按名称精确匹配自动挂，对不上的进「待指派」清单（2026-10-20，issue #7369 段 2）

用户逐字：「A,继续推进交付」—— 在三种迁移口径里选了 **A（保守）**：按名称精确匹配自动填，
匹配不上的留 NULL 并给出「待指派」清单，**不改任何历史字段值**。

**改前**：入库单上的供应商只是一段自由文本（段 1 才刚有档案）⇒ 「这家供应商一共收了多少货」
在数据层无从聚合，只能靠肉眼对名字。

**改后**：
- 入库单新增 `supplier_id`（可空）：建单时**可选**指定档案 —— 指定了就必须是本租户**在用**档案
  （跨租户/不存在/已停用一律拒绝并给出可行动提示）；
- 没指定、但供应商名能**精确匹配**到唯一一家档案 ⇒ 自动挂上；
- **同名多家 / 对不上** ⇒ 不留猜测，进「仓储与物料 ▸ 供应商」页顶部的**待指派**卡片
  （名字 · 几张单 · 最近入库日），可一键「建档」预填名字；
- 历史单据**只回填新列**（精确匹配得到的才填），`supplier` 文本一个字节没改 —— 那是历史留痕。

**边界**：本段不做采购单/收货/应付；「把待指派批量指派到已有档案」的确认 UI 属下一段。

### 销售订单列表的查询区域默认收起成一行（2026-10-20，issue #7388）

用户逐字（截图圈出整块查询区）：「这里的查询区域默认折叠起来」。

**改前**：7 个筛选字段 + 按钮行常驻占 3~4 行，把首屏真正要看的**订单列表**推到折叠线以下。

**改后**：
- 查询区默认收起，常驻**一行**：`筛选` + 一句摘要（已生效的筛选，如「近一个月 · 收货人」）+「展开筛选」；
  时间范围是**一直在生效**的筛选，收起态必须说出来，否则看着像「全部订单」。
- 收起态**引导**用户去查：入口是描边按钮形态（放大镜 +「展开筛选」）而不是一行弱文字，悬停还有一句
  「展开筛选区，按字段组合查询」；展开后同一位置降级成「收起」，不与「查询」抢视觉。
- 点开才渲染字段与 查询/重置/刷新；折叠态这些控件**不进 DOM**（不是 CSS 隐藏），页面高度不随字段数增长。
- 折叠能力落在共享原语 `SearchPanel`（opt-in `collapsible`）⇒ 其它列表页（客户 / 售后 / 品检 / 员工）行为零变化；
  查询行为、默认近一个月时间范围、URL 参数一律不变。

### 供应商档案：谁在供货、账期几天、停没停 —— 从「入库单上的一段文本」升级为主数据（2026-10-20，issue #7369）

用户逐字：「p0 p1 逐步推进落地」—— 中型企业能力缺口的 **P0-1 第一段**（供应商主数据）。

**改前**：供应商在系统里只是入库单上的**一段自由文本**（`InboundLabelView` 自注「MVP 不建主数据」）——
同一家染厂可以被录成三种写法；「这家账期几天 / 还收不收货 / 上个月跟谁对账」**全部无从机判**。
这是「管不住」的第一个缺口：后面的采购单 / 收货 / 应付都要拿它当主数据。

**改后**：
- 后台新增「仓储与物料 ▸ 供应商」页：列表（按名称/联系人/电话搜）+ 建档 + 编辑 + 停用/启用。
- 字段：名称（必填）/ 联系人 / 电话 / **账期天数** / 状态 / 备注。账期口径与客户授信同源：
  `未设置`、`0 = 现结`、`正数 = N 天`（0~365，越界前后端双向拦）。
- 权限**复用**既有码（节点 `inbound:view`、写面 `inbound:create`）—— 档案读者与入库单同群
  （仓管看收货、财务看账期），**零授权 delta**；不新造 `supplier:*`（新码无人持有会让菜单对所有岗位消失）。
- 停用只改状态位：**今天不影响任何既有单据**（入库单仍写自己的文本供应商）。

**本段有意不做**（照实登记，issue #7369 保持 OPEN）：采购单 / 收货 / 应付（段 2/3）、
停用后禁止被新单据选中、单据侧 `supplier_id` 引用。

### 客户授信额度与账期：超额下单被服务端拦下，客户详情可设置（2026-10-20，issue #7370）

用户逐字：「p0 p1 逐步推进落地」—— 中型企业能力缺口的 P0-2 第一段。

**改前**：全仓没有「授信」概念（`customer_profiles` 只有 `vip_level`，订单不看客户欠款），
赊销客户能不能再接单**只能靠人记**；超额下单不会被任何一层拦下。

**改后**：
- 客户详情新增「授信与往来」卡片：授信额度 / 账期天数 / 已欠 / 可用，可就地保存（`PUT /api/admin/customers/{id}/credit`）。
- 下单时若客户已建档且启用授信，`本单金额 + 已欠 > 额度` ⇒ **服务端拒绝**（提示额度/已欠/本单/尚缺多少），
  与库存、金额闸门挂在**同一个共用入口**上（表单 / 黄金策 Agent / 程序化三条路径全覆盖）。
- 语义上把「没设授信」与「设了零额度」分开：**留空 = 不启用（存量客户零回归）**，**0 = 零额度（拒一切赊销）**。
- 已欠口径 = 未结清（`paid_at IS NULL` 且未取消）订单金额合计；未建档客户不校验（不猜）。

**未做（照实登记）**：部分收款核销、应收账龄分档、超额审批出口（P1-2）、现结订单豁免 ——
分属 issue #7370 段 2/3 与 #7374。

### 黄金策快捷入口按员工权限下发：没权限的入口不再出现在快捷区（2026-10-20，issue #7358）

用户逐字：「我们当前黄金策的快捷方式面向每个岗位都是一样的，我们应该针对不同岗位进行定义化，
避免没权限的情况下去使用快捷方式」。改前 `GET /api/chat/quick-actions` 是**静态清单**：
7 条入口（今日经营 / 交付风险 / 库存告急 / 商品健康度 / 售后待办 / 客户回访 / 营销海报）对
**所有岗位**原样下发 —— 与 8 个内置岗位默认权限比对实测，**56 格里 27 格是死的**（质检员 1/7、
财务 3/7、客服 4/7），点下去必然被工具层拒绝。

**改后形态**：入口 = 当前用户权限的机械投影。判定谓词**复用工具执行的那一个**
（`BaseTool.check_permission`），按 `users.permissions`（快照式，与岗位脱钩）判 ——
**不按岗位写清单**，因此新增工具/调整岗位默认权限时不会出现第二份会漂移的权限事实。
过滤在服务端完成，响应体形状不变（仍不下发 `skill` / `tool` 能力锚）；被过滤的入口
**只进结构化日志**（不进 UI），否则「漏授权」会从「点下去报错」退化成「根本看不见」。

**验收**：管理员 7 条不变；质检员只剩「交付风险」；客服 4 条；无权限码 0 条。
判据 = `backend/ai-agent-service/tests/test_chat.py::TestQuickActions`（行为）+
`tests/unit_ci_workflows/test_quick_actions_permission_projection.py`（结构：能力锚 / 权限锚 /
过滤接线 / 每岗非空且无全局死项 + 注入式红证）。

### 菜单「订单列表」正名为「销售订单」（2026-10-20，issue #7354）

用户逐字：「把菜单订单列表改成销售订单」。四处菜单源同批改名：前端 `config/menu.ts`、
`MenuController.MENU_TREE`、`AuthService.buildMenusByPermissions`、黄金策导航真值源
`menu_navigator.py`；面包屑（`Header.ROUTE_BREADCRUMB_MAP`）、页头标题、页内面包屑
（订单详情 / 发货页的「返回销售订单」）、官网能力图与 Agent 引导话术同步跟上。

**零变更**：路由 `/orders`、权限码 `order:list` / `order:detail`、机器键与表结构；
权限目录名（岗位权限页里的「订单列表」= `order:list` 的授权条目名）不动 —— 与 #5271
「客户管理 → 客户列表」同一口径（菜单名与权限名义各自独立）。
旧名「订单列表」保留为 **⌘K 关键词 + Agent 说法**（老用户按旧叫法仍能找到这一页）。
判据：三源同构 / Agent 导航接地与双向覆盖 / 面包屑末项 == 菜单名（PG-038）/
RBAC 读数新鲜度 / cases 生成物新鲜度。

### 黄金策新增营销海报工具：商品事实 + 商家确认文案 → 可下载/保存的商品海报（2026-10-19，issue #7351）

商家在黄金策里说「给这个商品做张海报」，或点快捷操作区的「营销海报」，就能拿到一张 750×1000 的
商品营销海报：商品主图 + 名称 + 价格/单位 + 规格 + 促销主标题与卖点；PC 端可直接下载 PNG，
手机端（B 端 H5）展示海报并支持长按保存到相册（微信内提示长按、其它浏览器走下载）。
🔴 **文案必须由商家提供**：工具不接受空文案（缺主标题/卖点 ⇒ fail-closed 并提示「先问商家」），
服务端不会用商品描述自动拼卖点、不编折扣/赠品/材质；商家说「你帮我写」时，黄金策按「营销三板斧」（抓注意 → 给理由 → 促行动）给 2~3 组候选，商家选定或改写并确认后才生成。
卡片在 B 端桌面与 B 端 H5 两端渲染；快捷入口的六格问句数量/形态不变，工具入口独立一行。

### 能力询问先直接回答：商品名称可以改，不预调工具（2026-10-19，issue #7347）

CH-051 实测「你们能帮我把商品名称改一下吗？」两次同指纹失败：期望 `direct_reply`，实际先调了工具。
产品侧确认**商品名称可以改**（改名 ✅，`product_update.name` 真值可达）。修法：`prompts/product.md`
新增「能力询问先直接回答、不要先调 `product_search` / `product_detail` / `product_update`」规则；
`product_update` 工具描述区分「明确要求执行」与「只问能不能」；黄金策 greeting/capabilities
点名「商品改名 + 新名称是什么」。静态判据 = `tests/test_product_prompt_capability_question.py`。
### 评测入口收口：B 端可单腿跑，共享云租户回到 seed 1，建会话外键违例可读（2026-10-19，issue #7340）

改前：B 端评测只能走共享云 `agent-eval.yml`，而共享库只剩 tenant 46、配置却钉 tenant 25
⇒ `POST /api/chat/sessions` 在 `sessions.tenant_id` 外键上 500，4 次派发全部在建会话阶段失败、
0 LLM token；同时 `post-deploy-eval.yml` 只能双端一起跑，无法只复验 B 端黄金策。

改后：① `post-deploy-eval` 的 dispatch 新增 `persona`（both / mibao / xiaobu），默认 both；
单腿只允许 `purpose=debug`，判定用途仍必须 both（单腿不冒充全量判定）；report 给单腿留档，
debug 失败不建「部署后回归失败」issue。② 共享云评测租户统一回 **seed 租户 1**
（`config.py` / `local_runner.py` / `agent-eval.yml` 三处同值；旧 tenant 25 已不存在），
并按 `fixtures/*_eval_seed.sql` 恢复租户数据；共享云 SWAS compose 也显式钉 `EVAL_TENANT_ID=1`
（environment 覆盖 `.env.ai-agent` 残留旧值）。③ `SessionMemory.create_session` 捕获
`IntegrityError`，日志点名约束（如 `sessions_tenant_id_fkey`）与 sqlstate，不再只剩裸 500。

### 存量商品补图更顺手：编辑页可切换样图、生成后不再收起面板（2026-10-19，issue #7344）

商品编辑页与建品页共用同一张表单，「AI 生成商品图」入口在建品上线时**已同时出现在编辑页**；本次补两处
存量场景的真实摩擦：① 样图可从已上传的**主图 + 详情图**里切换（默认第 1 张，跨两类图去重）—— 存量商品常有一张更像实物的照片（往往是详情特写）；
② 点「用这张」后**面板不再收起**并提示「已插入封面位 / 已加入「详情图」；可继续生成其他用途」，
一次补齐主图 + 材质 + 工艺 + 场景不用反复重开。不自动保存的边界不变。

### AI 商品图额度用尽后不再断链：翻译模型不再排进回落链（2026-10-19，issue #7341）

改前：默认回落链把 `qwen-mt-image-2.0`（**图片翻译**模型）排在 `qwen-image-2.1-turbo` 前面；免费额度
用尽、链走到它时回 `400 InvalidParameter`，被当成「其它错误」直接上抛 ⇒ **整条链中断**，后面可用的模型
永远轮不到（线上实测：`AI_PRODUCT_IMAGE_UNAVAILABLE`）。改后：默认链去掉该模型；`400 InvalidParameter`
视为「该模型接不了这类请求」⇒ 继续切下一个；审核类 400（`DataInspectionFailed`）仍不切模型
（换模型只是把同一张违规图再送一遍）。判据 = `backend/ai-agent-service/tests/test_generator.py`。

### 黄金策不再做商品上下架；能力边界补齐「商品改名 / 单规格改价 / 批量撤销 / 全部已读」（2026-10-19，issue #7334）

改前：能力边界投影段写「商品上下架 ❌」，但 `product_update` 仍接受并下发 `status`、
`product_batch_update` 仍接受 `batch_type=product_status`，官网也还说 AI 支持批量上下架
—— 投影、工具、域 prompt（含 `product_skill.py` 内联）、官网、A 档白名单多张面互相矛盾；同时投影的 ✅ 清单只列「商品改价」，
而改名、单规格改价、批量撤销、全部已读其实都能办，模型有理由把这些也误判成「做不了」。
改后：按用户 2026-10-16 裁定「上下架都 ❌」（本会话裁定 A）**移除两把工具的上下架字段/批量类型**；
能力边界改为**字段级 / 批量枚举值级**真值（`required_props` / `required_prop_values`），
补上改名、单规格改价、批量撤销、全部已读、商品改名等真实可办能力；`decided_off` 单元加了
**反向真值判据**（工具若仍暴露该字段/枚举值 ⇒ 红），并加了写工具全覆盖、状态驱动话术、
完整后台路径快照三类判据。后台落点修正：加工项 → 企业基础设置 → 加工项与加工费；
分类 → 商品管理 → 商品分类管理；供应商 → 入库单新增时填写（暂无独立供应商管理页）。
评测侧 CH-049 补 `want_text` / 更多禁词，新增 CH-051（改名不得反向误拒）与 CH-052（批量下架不得谎称已下架）。
### 生产看板正名「作业看板」：作业单两型同屏，旧名仍可搜到（2026-10-19，issue #7332）

用户 2026-10-19 提出：「当前看板包含出库作业单和加工单两种类型，是否应该重命名生产看板，因为出库作业单
不需要生产」——裁定改名为**作业看板**。先对齐一个事实：出库作业单不是「不需要生产」，它要走**裁剪 → 打包**
两道工序、要报工、要计件，发货前必须完成（#7079 的 K3）；它只是**不需要加工**（无加工方 / 交期 / 发加工）。
看板上的「工序进度 / 计件合计」对两型都成立，出库单留在本页是对的。

真正的问题是词汇没跟上：2026-10-17 已把上位概念定为**作业单**（#7079），本页是作业单的唯一入口，类型列
同时出现「加工单 / 出库作业单」，标题却还叫「生产看板」。现把侧边栏菜单、页面标题、面包屑、Agent 导航、
手机端权限文案与官网能力图统一为**作业看板**；组名「生产管理」不动（它管的是车间作业：派单 / 计件 / 作业执行）。

**零数据迁移、零权限变更**：路由 `/production`、权限码 `production:view`、机器键、表结构一律不动；旧名
「生产看板」保留为 ⌘K 搜索关键词与 Agent 说法，老用户按旧叫法仍能找到。权限目录 / 岗位职责里的描述性文本
（能力名，不是页面坐标）本轮不改、历史迁移与已发布清单快照不回写。

### 建品页可从样图一键生成商品主图 / 明细图（2026-10-19，issue #7335）

商家在建品页上传一张样图（色卡 / 面料实拍）后，点「AI 生成商品图」并选用途（主图 / 材质细节 / 工艺细节 / 场景图），
约 40 秒得到一张 1440×1440 的商品图；点「用这张」后主图插到封面位、细节图追加到「详情图」，
**不自动保存**（提交仍是商家的动作）。后端链路：admin-web → admin-api（`product:create`）→
ai-agent（百炼 `qwen-image` 图生图，按配额自动轮换模型）→ 转存 OSS 后返回永久 URL；
无 Key / 额度用尽时返回可行动错误，不落任何业务数据。平台统一 Key（用户 2026-10-19 裁定）。
同日已为测试租户 6 个无图商品补齐 6 张主图 + 18 张明细图。

### 卖布单不再因「没标售卖形态」而静默丢掉裁剪作业（2026-10-18，issue #7222）

用户截图实证：一张经 API / 米宝建的卖布单，订单详情写着「该订单无需作业单（没有加工项，也不是卖布单）」
—— 因为「卖布行」过去只认客户端手写的 `processing_info.saleForm=布料`。漏写时作业单、派单池、
发货守卫**三段同时静默放行**：工人拿不到裁剪 / 打包活，商家也找不到地方通知工人。
现在判据收敛成**一处**（`ProcessingOrderService.isFabricSaleLine`）：显式 `saleForm` 优先，缺键时按
**已落库的布料专属事实**（`order_items.selling_method` 散剪 / 整卷、`roll_count`）兜底；
缺键且无任何布料事实的行保持原语义（不造值）。订单详情空态从「只宣判」改为给出可行动出口。
米宝 `order_create` 工具补 `saleForm`，AI 建卖布单可以显式声明是布料。

同时修掉一处**同源静默失效**：前端判型读 `order.workOrderKind`（camel），而后端详情面下发的是
`work_order_kind`（snake）—— 该键在真实响应里恒不存在，于是「生成出库作业单」入口、发货页的前置拦截、
「先做作业单再发货」引导三处**从来没生效过**（发货页照常渲染表单，只靠后端 422 兜底）。现在前端判型**只读下发的 wire 键** `work_order_kind`（issue #7319 已独立落地：含跨端键名类级守卫，再写 camelCase 即红）。

### 回复末尾不再凭空追加「（注：确认卡片未显示，请直接回复确认继续）」（2026-10-19，issue #7313）

改前：黄金策的回复**没有需要确认的内容**时，末尾偶尔会追加一句「（注：确认卡片未显示，请直接回复「确认」以继续）」
—— 收尾守卫的「文本指向控件」判据有两条误判路径：① 「点确认收货」这类**页面动作**被当成"请点聊天卡片"；
② 「**卡其色**」「**色卡**」里的「卡」被当成卡片名词（布艺域高频词，语料里 16 处「色卡建品」）。
误判后句子被改写成「回复『确认』…」再追加那条提示，而用户根本没有可确认的东西。
改后：卡片名词排除「卡其/色卡」、页面动作「点(击)?确认」排除业务宾语（收货/签收/订单/付款/支付/发货/到货/评价）
⇒ 这两类话术不再被改写、也不再追加提示；真·「请点下方确认卡片」的改写与补卡主链路不变。
判据 = `backend/ai-agent-service/tests/test_chat_card_claim_guard.py::TestCardClaimFalsePositives`
（两条负例 + **正向对照**：真卡片声称必须仍被改写，防判据被改松）。

### 黄金策的进页导航提示只说商家话术，且不再留在会话历史里（2026-10-19，issue #7324）

改前：首次进入某个菜单页时，对话区会冒出一条 `🤖 AI 助手` 气泡，内容是内部追溯串 + 研发口径：
「你在【订单列表】（/orders）。这页能做：查看「订单列表」、从菜单组「trade-center」进入这一页。
（登记项 #orders → 菜单组「trade-center」「订单列表」）（只给导航：在哪一页 / 这页有什么。
操作步骤不在本轮。）」——商家读到的是 `trade-center` / `#orders` 这类内部标识。更麻烦的是它被当作
普通消息**落进会话历史**：退出重登 / 换到手机端后仍以「AI 助手」气泡回放，还说「你在【订单列表】」，
而用户当下在对话页。
改后：文案 = 「你在【订单列表】。入口在左侧菜单「交易管理」→「订单列表」。想了解这一页怎么用，
直接问我就行。」（菜单组用显示名；route / 登记项 id /「只给导航…」元指令不上屏）；提示**只在当次进页
推一次、不落历史**（每页每会话 ≤ 1 次仍由服务端会话状态保证）；库里已存的旧提示在**读侧**跳过
（展示面与模型历史都不再回放，不回写数据库）。
判据 = `tests/unit_ci_workflows/test_proactive_onboarding.py`（`render()` 无内部标识 / 组名走显示名 /
推送段不落库 / 存量行读侧过滤）+ `backend/ai-agent-service/tests/test_proactive_onboarding.py`
（逐节点文案无内部标识、`save_message` 零调用、存量行被丢弃）。

### 订单详情真的出现「生成作业单」入口：读面键 `work_order_kind` 的消费侧改回 snake_case（2026-10-19，issue #7319）

改前：后端按冻结键 `work_order_kind`（snake_case）下发「该生成哪一型作业单」，而前端类型与
`lib/processing-order.ts` 读的是 camelCase `workOrderKind`（全前端没有 snake→camel 响应变换）
⇒ 该键**从未被读到**：「作业单」区块对**所有**订单都显示「该订单无需作业单（没有加工项，也不是卖布单）」，
生成加工单 / 生成出库作业单的入口永不出现（卖布单因此找不到通知工人裁剪的地方）；详情页发货入口与
发货页前置守卫同样恒放行，只剩后端 422 兜底。两边单测各自绿（前端夹具一律 camelCase）。
改后：`Order` 接口与 `workOrderKindOf()` 读 `work_order_kind`，并新增跨端类级守卫
（DTO 下发键 ⇄ 读面键登记面 ⇄ 前端消费键三者逐字比对，任何一处再写 camelCase 即红）。
判据 = `frontend/admin-web/tests/unit/lib/processing-order.test.ts`（wire 形状逐值）、
`frontend/admin-web/tests/unit/components/OrderDetailShipGuard.test.tsx`（wire 夹具渲染）、
`tests/unit_ci_workflows/test_frontend_wire_key_consumer.py`（C1~C5）。

### 卖布单不再挂「加工费未定价」假警报：布料单不涉及加工费（2026-10-19，issue #7320）

改前：布料行没有加工项，定价引擎按「没有选配加工项 ⇒ 组合那半记 0」落库
`processingFeeDetail.fee_source='unpriced'`；而订单详情的「费用构成」与行明细只按 `fee_source` 判
⇒ 每一张卖布单都挂着「未定价 · 没有可匹配的组合（缺选配信息）」+ 黄条「有 1 行加工费未定价…
请到「加工费组合」定价后再核对」，同一行的「工艺规格」里还印着「加工费米数 10 米」——
而这是一张按米卖布、无加工的单，没有组合可定价。钱本身没错（合计 = 订单金额），错的是语义与告警。
改后：布料行（`processingInfo.saleForm=布料`）不进费用构成、不计未定价、不印「加工费米数」；
判定收敛到前端唯一读点 `lib/sale-form.ts::isFabricSaleLine`（类级守卫：别处再写 `'布料'` 字面量即红）。
反向护栏：成品帘行缺加工项**仍**显式「未定价」（既有真值不砍）。
判据 = `frontend/admin-web/tests/unit/lib/sale-form.test.ts`、`.../lib/order-fee-display.test.ts`、
`.../lib/order-item-sku.test.ts`、`.../components/OrderItemList.test.tsx`。

### 手机端页面文案不再露出 markdown 星号与研发术语（2026-10-19，issue #7316）

改前：Taro `<Text>` 不渲染 markdown，源里的 `**不会**` 把两个星号原样印在手机上；同一句还写着
「本机直接解码」「不会调用识别模型」。同族的上屏文案还有「已改用服务端识别」「服务端记第 N 次」、
打印失败提示里的「安全上下文 / 蓝牙接口」、商家手机端的「服务端聚合 / 服务端求解」，以及拍照发货页的
`请填写**实发**数量` —— 工人和商家都看不懂，也不知道下一步做什么。
改后：手机端可见文案 = 纯文本 + 用户视角（「二维码拍清楚、拍完整，手机当场就能认出来；认不出再交给系统认，
会稍慢一点」「已送出打印（系统记第 N 次）」），解码降级那句明说保留、并补上下一步
（「系统换一种方式再认了一次（会稍慢一点）。请核对下面的结果，不对就手工改。」）；两页统一说「二维码」。
判据 = `frontend/bmini-app/tests/worker-copy-plain-text-guard.test.ts`（类级：全部手机端页面 + 共享组件 +
登记文案源，markdown 标记 / 研发术语两条规则，修前实测具名 3 + 19 处）+ 两页实例判据（C9 / P10）+
`tests/inbound-reprint-flow.test.ts::F5b`。

### 语音「未听清」不再吞掉真实原因：0 字节录音本地就不出网，服务端 4xx 原因原样回显（2026-10-19，issue #7310）

改前：B 端 H5「按住说话」在华为 ArkWeb（支付宝 webview）上 7 次全部失败 —— 内核在 `stop()` 时补发一个
**空 Blob**，客户端只判 `chunks.length` 就把 **0 字节音频** POST 出去；服务端 400「音频文件为空」，
而客户端把所有非 200 一律降级成同一句「未听清，请重试」（同期 iPhone 16/16 成功，故障只在客户端录音腿）。
改后：0 字节录音**本地拒收**（提示「未检测到声音，已取消转写」），上传前再兜一层；服务端的用户可读
`detail`（400/503）原样回显，鉴权类英文 detail 不透传；服务端四个拒收分支各记一条带 `size` 的
warning（此前只留 `status=400`，原因只能靠响应体字节数反解）。
**支付宝内置浏览器内不再摆「按住说话」**：同一台华为 ALN-AL00 真机对照（支付宝 8/8 次上传 0 字节；
换百度 App 同链路 2 次转写成功）确认是**支付宝 webview 拦截了麦克风数据** ⇒ 按「不摆按不动的键」
回落文字输入，切换键给一句点名支付宝的解释（「支付宝里无法使用语音输入：请用手机浏览器打开，
或直接用文字发送」）。重启条件：某版支付宝放开麦克风时，按真机读数复核后再撤这道门。
判据 = `frontend/bmini-app/tests/voice-transcribe.test.ts`、`tests/voice-browser-recorder.test.ts`、
`tests/message-input.test.tsx`、`backend/ai-agent-service/tests/test_asr.py::TestAsrRejectLogging`。

### 打印出来的纸面不再带浏览器的页眉页脚（日期 / 后台标题 / 订单链接 / 页码）（2026-10-19，issue #7309）

改前：A4 单据（发货单 / 报价单 / 加工单）的 `@page` 边距是 12mm，而 Chrome 把自己的页眉页脚
（版式日期、`观星台 - AI经营管理平台`、页面 URL、`1/1`）画在这段页边距里 ⇒ 客户拿到的凭证顶部 / 底部
多出四行内部信息，其中一行是后台订单地址。

改后：A4 的 `@page` 边距写 0（没有可画的边距 ⇒ 浏览器页眉页脚必然不出；实测 8.7mm 不画 / 8.8mm 画，
12mm 就是改前的值），版面内缩 12mm 改由单据容器的 padding 承担、并用 `box-decoration-break: clone`
逐页重复 ⇒ **纸面版式与改前逐毫米一致**，只是少了那四行。三联纸（6mm）与标签（0）本就在浏览器
不画页眉页脚的区间，未改动。判据 = `frontend/admin-web/tests/unit/lib/print-media.test.ts` 的
「⑤ 纸面不带浏览器页眉页脚」+ 类级守卫
`tests/unit_ci_workflows/test_print_media_matrix_guard.py::test_c10_browser_chrome_stays_off_the_paper`。

### 「3 天后提醒我跟进张先生」不再靠分类器猜：定时提醒问法确定性命中（2026-10-19，关联 issue #7038）

改前：「定时提醒 / 到点提醒 / 待办提醒 / 提醒我跟进」这类问法在规则层没有关键词，整句交给
L2 分类器；它一旦判错就落到「直接回答」，而 `scheduled_task_manage` 只绑 reminder 流程
（兜底流程也没有它）⇒ 工具不可达，用户听到的是「办不了」。

改后：这几种问法由规则层**确定性命中**定时提醒域，L2 只负责真正模糊的表达。
裸「提醒」刻意不收（会抢订单 / 通知类复合句）。判据 =
`tests/test_rule_matcher.py::TestScheduledTaskRouting` 的正负控（含「通知不得被抢」反例）。
### 黄金策不再声称「能建员工/客户/分类」——能力边界改由工具真值实时推导（2026-10-19，issue #7291）

改前：能力边界是人工抄在 10 个 prompt 文件里的一段话，其中 9 处写「非单据对象创建 ✅ 支持」，
而员工 / 角色 / 客户 / 分类的写 action 早已随 #5247 只读化下线 —— 模型在同一个 system prompt 里
同时看到「✅ 支持」和能力索引里「没有这些写工具」，用户会得到「我能建」的承诺然后办不成。

改后：这段文案由 `app/agents/capability_boundary.py` 从**工具注册表 × 黄金策绑定面**实时推导，
只对 B 端注入。现状如实呈现为：可直接办理 = 商品改价 / 批量改价与库存 / 通知标记已读 / 定时提醒；
暂未接线 = 员工、岗位、客户、分类、加工项、供应商（如实说明 + 给后台路径）；
按产品裁定不做 = 创建单据类、删除 / 停用 / 作废、上下架。工具动作 / 字段 / 枚举值一变，
安全面状态会自动跟随；但 `UNITS` 清单、标签、后台路径与产品裁定仍是手写面（2026-10-19 #7334 校准：
补写「写工具全覆盖」与路径快照判据 —— 未加单元会红，不能读成「全能力自动跟随」）。
C 端不受影响（同一段不再写进共享 prompt）。
### 洗水唛打印预览页脚多了「蓝牙无线打印」，页面上不再常驻那条入口（2026-10-18，issue #7288）

用户 2026-10-18 逐字「把这个直连打印机这个功能不如做到水洗唛打印预览中，在右下角加个按钮叫蓝牙无线打印」。
改前那条免驱动入口（按钮「直连打印机打印」+ 下面一整行说明）常驻生产明细页第一屏，而纸面预览在弹层里
—— 两条打印通道分在两个视野。现在它挂在「水洗唛 · 打印预览」弹层的**页脚动作行**（右下角，顺序 =
一行说明 · 蓝牙无线打印 · 复制截图 · 打印），按钮文案改为「蓝牙无线打印」，说明收成一行
（价值「免驱动打印」+ 边界「只支持带网页蓝牙协议的标签机」）。**能力面一字未动**：Web Bluetooth 免驱动、
只支持带网页蓝牙协议的机型、失败逐类可行动文案、留痕与系统打印共用一处；系统打印那条路
（「打印任务卡」→ 预览里的「打印」）照旧，一屏仍只有一个主操作。纸面与预览仍是**同一份**
（#6656 的 `washLabelRows` + 介质 `label-50x60`，本次只搬入口不改版式）。
边界（照实登记）：预览层关掉即卸载 ⇒ 再打开预览打印要**重新选一次设备**；同一次预览里连打多张不受影响。
### 无「系统设置」权限的岗位进订单详情页不再弹「没有权限执行此操作」（2026-10-18，issue #7285）

用户 2026-10-18 用「回收销售」账号在线上验证：页面能正常打开、数据都在，但右上角弹一条
「没有权限执行此操作」——「提示没有权限，但是页面又能看见」。查实是**打印件表头的企业名称**读口：
订单详情页常驻挂着发货单/报价单/加工单/销售单四张纸面，它们共用的 `useCompanyName()` **无条件**
回落去读 `GET /api/admin/settings`，而该端点要「系统设置」写码（`system:manage`）⇒ 客服/销售/财务
一进详情页就吃一次 403；`try/catch` 能吞掉异常但吞不掉全局 403 提示。
现改为：登录态里已经有企业名称（`/api/auth/me` 的 `tenantName`）时**完全不发这个请求**；
只有登录态拿不到名称（旧会话/测试替身）才回落 —— 纸面表头照旧能印企业名，弹窗消失。

### 岗位权限页不再有「商品管理」这个勾了不生效的旧码（2026-10-18，issue #7282）

用户 2026-10-18 裁定「可以删」。`product:manage`（旧大类码，DB 名也叫「商品管理」）在权限目录里
存在很久，但**没有任何端点 / Agent 工具 / 菜单 / 页面判断**用它（`issue #5236` 删掉第四处菜单源后
就只剩目录面）⇒ 在「岗位权限」页勾上它**什么都不变**。现彻底移除：目录两处 + ai-agent 镜像 +
存量库（岗位授权行 / 员工权限快照里的成员 / 目录行，迁移 V168）+ 清单与生成物。
**对任何岗位零影响**（本来就没有岗位持有它）；商品域的读写仍由「商品管理（查看）」
`product:list` /「新增商品」/「商品分类」承担。

### 岗位权限「订单详情」开始真正生效：取消勾选后打不开订单详情（2026-10-18，issue #7276）

用户 2026-10-18 现场逐字「虽然页面上提示我没权限操作，但是我仍然能访问，RBAC权限没控制住？」。
查实是两件事：① 权限树里那个「订单详情（`order:detail`）」是**死码** —— admin-api 零端点消费它、
前端零判断，订单详情读面挂的是「订单列表」码 ⇒ 只勾列表的岗位照样读得到详情；
② 屏上那两条「没有权限执行此操作」来自页内**加工单块**（`production:view`）的 403，与
「页面能不能进」是两条链路。
现在该码真正生效：`GET /api/admin/orders/{id}` 与同页发货读面 `.../shipments` 改挂
`order:detail`；详情页没有这个码直接显示「无权访问该页面」且**不发任何读请求**；加工单块没有
`production:view` 时不渲染（不再先请求、再弹一条 403）。**现有岗位零变化**：内置岗位里持
「订单列表」的四个（客服/运营/销售/财务）本来就都持「订单详情」；只有「只勾订单列表、不勾订单详情」
的**自定义岗位**会打不开详情 —— 这正是本次要的形态，存量岗位权限**不回填**。

### 加工单纸面不再印「工序清单」（2026-10-18，issue #7274）

用户 2026-10-18 逐字「工序细节不用在打印单上，移除掉工序相关的表格信息」。A4 加工单此前每套附一块
`工序 / 名称 / 应做 / 状态` 子表（issue #6901 加的）——现整块移除，纸面只留商品 + 工艺；
`ProcessingDoc` 的 `operations` prop 一并退场。工序信息仍在**屏幕**上的加工单块 /「复制全部」文本
与工人扫码面呈现，读面与显示名口径不变。

### 发货单「加工项」由逐项表格改成一行（2026-10-18，issue #7275）

用户 2026-10-18 逐字「加工项表格应该用一行表达，这样节省空间，比如改成a+b+c这样？」。
发货单纸面「加工项」不再是一张逐项两列表，改为一行 `名称×数量 + 名称×数量 …`，加工费合计同行右对齐（内容过长时自动折行）；
逐项名称与数量仍是服务端快照真值（不聚合、不重算），缺数量仍显式印 `—`。

### PC 右上角用户卡片：登录账号不再标成「手机号」，改标「账号名」（2026-10-18，issue #7272）

用户 2026-10-18 截图逐字「手机号展示成账号了，是要改」「应该把手机号改成账号名？」。该行取值是
`user.username`（登录账号；`/api/auth/me` 不含 phone），却被标成「手机号」——`reg_sales` 这类非手机号
账号就会以假乱真。现标签改为「账号名」+ 用户图标，卡片头部副标题只放邮箱（账号名已在独立一行，不重复）。
后端零改动；若 `/me` 将来提供真实手机号，可再加回「手机号」一行。

### 黄金策对话区：打字机逐字上屏时自动跟随滚动（PC + 手机端）（2026-10-18，issue #7263）

用户 2026-10-18 逐字「打字效果出来了，但是屏幕不是跟着文字自动往下滑动的，还需要人来滑动」。
自动滚底此前只绑 `messages` 数组，而打字机在气泡内部逐字揭示（本地 state，20ms/字）**不改 messages**
⇒ 揭示期间一次都不触发（手机端更彻底：`scrollIntoView` 是固定字符串，相关 ref 是从没接到 JSX 的死代码）。
现 PC 端用 `ResizeObserver` 盯内容容器的真实高度、手机端轮换两个底部锚点（Taro 只在
`scrollIntoView` 值变化时滚动）；用户上滑超过阈值即停、回到底部 / 发新消息 / 切会话自动恢复。

### 手机端黄金策商品卡：主按钮「去下单」改为「查看」（2026-10-18，issue #7264）

用户 2026-10-18 逐字「手机端的黄金策出现的商品列表控件带上了『去下单』按钮，这个不符合黄金策的定位和
功能，可以改成查看」。黄金策是商家经营助手，商家不是下单方（「我要下单」是 C 端顾客语义）；单商品卡与
多商品列表的主按钮改为「查看」，点击发 `查看<商品名>` 让黄金策在对话里介绍商品（与 PC 端「查看商品」
同口径），防连点锁保留。

### 手机端黄金策顶部品牌渐变层可向上折叠（2026-10-18，issue #7265）

用户 2026-10-18 逐字「黄金策上面的顶层渐变层那块区域，应该允许向上折叠，增大对话文字显示空间」。
顶栏右侧新增折叠键（收起后保留 logo + 名称的细品牌条，不再占 ~70-90 CSS px）；对话区向下滚过 24px
自动收起、回到 8px 以内自动展开（滞回区避免贴边抖动），手动点开后以手动为准。

### 手机端「问黄金策」输入条不再被底栏压住：安全区只算一遍（2026-10-18，issue #7252）

用户 2026-10-18 真机截图逐字「按住说话那块被遮住了一半了，这里你优化下，做个最优调整，让整体页面协调」。
自绘底栏 `.merchant-tabbar` 同时写 `height: calc(50PX + env(safe-area-inset-bottom))` 与
`padding-bottom: env(...)` 却没有 `box-sizing: border-box` ⇒ iPhone 上 padding **又加一遍**：实用高
118px 而页面只预留 84px，输入条被压 34px（它本身仅 63px 高 ⇒ 超过一半不可见）。现改为 border-box
（条高 = 50 + 安全区，与页面预留逐值相等），输入条底部补与顶部同值的呼吸位、不再贴着底栏。
同批补两档判据：底栏实用高度复算（safe 0 / 34）与几何腿 safe=34 档（旧 CSS 上必红）。

### 员工管理不再把内部标识摆给商家：岗位/权限显示中文 + 弹窗可设手机端菜单（2026-10-18，issue #7266）

用户 2026-10-18 验收截图逐字「这里的岗位不要用英文」「这里出现权限英文码了，也要改成中文，另外员工管理里面
不能设置手机端的菜单权限？」。三处同族（内部标识上屏 / 缺面）：① 岗位列直接印 `users.position`，而 API / 脚本
建号存的是**角色码**（`knowledge_editor`）；现按服务端下发的 `roles[]`（`user_roles` 投影）与岗位清单换成岗位名，
编辑弹窗回填同一份展示名（否则下拉匹配不到选项）。② 权限列只给「组内项」建了中文名映射，而「经营看板」
自 #7087 起是**顶层独立项** ⇒ `dashboard:view` 回退成英文码；现按整棵树建映射（岗位权限页的「手机端默认菜单」
同口径修正，「数据」不再漏项）。③ 员工弹窗新增「手机端菜单」小节：手机端入口由**同一批权限码**派生
（#6570 走 B），清单与面名全部来自服务端 `mobileTitles`，勾选改动的是同一份账号权限（不产生第二套授权）。
④ 同类收尾：PC 右上角用户卡片的「岗位」同病灶（取 `/api/auth/me` 的 `position`）⇒ 改为服务端统一解析
（新增 `RoleService#displayPosition`，`/api/auth/me` 与 `/api/admin/user/info` 共用），存量角色码行不再印英文。

### 手机端底栏 4 项一律可见；没权限走「问黄金策」式授权门，「我的」子菜单仍按权限（2026-10-18，issue #7266）

用户 2026-10-18 逐字「我觉得可以跟黄金策的菜单一样都可见，参考问黄金策那个菜单的做法即可」+「底座我的菜单的
子菜单则根据权限来控制可见性」+「底部菜单做成常驻，没权限就向问黄金策页面的做法」。底栏不再按 `mobileTabs`
删格（旧口径 #6574 退场）：4 项一律可见，标题仍取服务端、顺序取静态镜像。同批修掉「没有坐席权限也能看到坐席、
点进去后那一格又消失」（加载态与服务端答复抢帧）。**不是授权放宽**：数据面仍由 `@RequirePermission` 拦。
没权限的底栏页改为**与「问黄金策」同一做法**（呈现实现只有一份 `SurfaceAccessGate`，`MibaoAccessGate` 复用它）：
「数据」/「坐席」整页给「需要管理员授权」+「请联系企业管理员在「员工管理」中为你开通「X」权限」
（改前坐席页服务层把 403 吞成空清单 ⇒ 画成「队列空闲」；数据页则是几块卡各印一句「无权限」）。
「我的」页子菜单仍由服务端 `mobileSurfaces` 按权限投影（无权限不可见）。

### 工人端 H5 的 30 天闲置登出恢复按 30 天排期；每次进入页面不再多打一轮后台对账（2026-10-18，issue #7251）

此前 `armIdle()` 把闲置延时**一次性**塞进 `setTimeout`：30 天 = 2,592,000,000 ms 超过 2^31-1
（2,147,483,647），浏览器 / Node 会把延时钳成 ~1ms 立即触发 ⇒「闲置 30 天自动登出」实际从未按 30 天
排期，而每次会话就绪（登录成功 / 扫码解析 / 对账成功）都会**立刻**多打一轮
`current-worker` + `/api/worker/me`。现在按 ≤ 2^31-1 的分片上链排期，**只有最后一片到期**才做那次
后台对账；30 天口径与「到期才登出」的语义不变，服务端可配区间（5~43200 分钟）逐个成立。

### 手机端工人工作台与商家端同一套视觉语言：品牌渐变页头 + 商家卡片口径（2026-10-18，issue #7246）

用户逐字「手机端工人登录后和商家登录后的两种风格，看起来很割裂」。工人工作台此前自持一套字面量
（`#0a2540` / `#1a73e8` / `#f5f7fa` …，值与商家端相同却零 token）、整页「白卡落灰底」、没有商家端
每条页首那条品牌渐变带 ⇒ 同一个 App 两个世界。现改为 `@use` 商家端同一份 `styles/variables.scss`
（零裸 hex）：身份条 = 品牌渐变页头（`$gradient-brand` + 下缘 48px 圆角，与登录页 / 「我的」页头同族），
行卡与引导块 = `$radius-lg` + `$border-color` + `$shadow-card`（与看板卡片同族）。行为零改动。

### 手机端商家 H5 登录态改为 1 个月：access token 过期后自动续期并重放，不再每 2 小时被踢回登录页（2026-10-18，issue #7249）

用户逐字「为什么界面上手机端的二维码扫码后每次都要登录，我设置过登录有效期是一月的吧」→
「是/b，方案选择A，但是登录态改为1个月」。现场：扫顶栏「手机端」二维码（#7198）打开的
`https://app.migaozn.com/b/` 隔一段时间再打开必停「请先登录」。读数：access token 只有 7200 秒（2 小时），
而手机端请求层 401 只做「清态 + 跳登录页」（PC 端 `admin-web` 早就用 HttpOnly `refresh_token` cookie 续期，
手机端一直没有），且 `authStore` 的 `initialize` / `checkAuth` 在 exp 过期时直接登出。
现改为：401 时用 refresh cookie 换新 accessToken 并**重放一次**（单飞，工人端点与登录面不续期），
`initialize` / `checkAuth` 在 exp 过期时先续期、续不到才登出；refresh token 与 `refresh_token` cookie
有效期 7 天 → **30 天**（`jwt.refresh-token-expiration: 2592000`），且 cookie 有效期改为**只取自**
`JwtTokenProvider`（不再另抄一份字面量）。access token 仍 2 小时（短凭据面不延长）。

### 列表页筛选卡片：5 字标签不再压到输入框上（2026-10-18，issue #7238）

用户 2026-10-18 截图红框（员工管理页「姓名/手机号」）逐字「PC端的小问题一起修复掉，这里太紧凑了」。
共享原语 `SearchPanel` 的标签是纯定宽 `w-[4.5em]`（4 个中文字），5 字标签会溢出定宽盒、吃掉与控件之间的
间隙 ⇒ 标签贴着输入框（任何 5 字以上标签的筛选页同病灶）。定宽降为**下限**（`min-w-fit`：4 字标签仍按
4.5em 对齐、长标签把控件推远），标签与控件间隙 8px → 12px。

### 工人端 H5 统一到商家端的调色板：米白底 / 靛蓝主色 / 陶土警示 / 暖阴影（2026-10-18，issue #7237）

用户逐字「我发现整个工人页面都是这样的问题，我觉得得和管理员登录的样式风格保持一致」。工人端此前自持
一套 Tailwind 默认 slate/teal（`#f1f5f9` / `#0f766e` …），与商家端「织物质感」暖中性调色板（primary 靛蓝 /
neutral 米白 / accent 陶土 + 暖阴影）不是一张脸。本次把工人端 `:root` 的**每个语义 token** 对齐到
`frontend/admin-web/tailwind.config.ts` 的对应色阶、页面底改成商家端同一块米白→亚麻渐变、
控件/卡片圆角对齐 `rounded-lg` / `rounded-2xl`、卡片阴影换成商家端那张暖阴影；一体机深色屏改用
**品牌深色**三阶（primary-900/800/700），不再用 Tailwind slate。新增类级判据
`frontend/worker-h5/tests/worker-h5-theme-parity.test.mjs`：逐值对账 + 旧调色板字面量零残留。

### 工人扫码报工屏「本部位生产信息」补上「批号 / 指派米数」——裁床看得到去哪一批拿料（2026-10-18，issue #7233）

用户逐字「工人报工页面的裁剪没有展示布料批次号？没有批次号工人裁剪哪块布？」。批次盖章此前只在
`getOperations` 读面做过，工人**扫码详情**面（`set_overview.positions[]`）从未盖章 ⇒ 批号恒为 null
⇒ 前端「缺值不渲染」把整行跳过。本次让扫码面复用**同一份**盖章实现与台账取数（真值源 = 批次消耗台账），
屏上「本部位生产信息」出现「批号 / 指派米数」；未指派批次仍是**不显示**（不造空占位、不拿纸面批号顶）。

### 「我的计件」页补齐样式；页头「返回报工」按钮文字居中（2026-10-18，issue #7232）

用户逐字「我的计件页面没有样式吗？…整体页面都是白色的，和小程序的风格不一样」。该页 12 个
`wh5-piecework-*` 类此前在 `styles.css` 一条规则都没有（合计 / 件数 / 逐笔 / 未定价 / 月份切换
全落回浏览器默认样式）；而「返回报工」是全仓唯一一处 `<a class="wh5-ghost">`，文字贴着 44px 白框上沿
（`.wh5-ghost` 原本只按 `<button>` 写）。本次补齐样式（合计品牌色大字、金额列等宽右对齐、未定价描边卡、
PAD 断点放大），并让 `.wh5-ghost` 对 `<a>` / `<button>` 同构居中；同批补上「本套工序」行的
应做 / 单价 / 已报三格与发货面 4 个类的样式。新增类级判据：`src/` 下静态出现的每个 `wh5-*` 类
都必须在 `styles.css` 有选择器（漏样式即红）。


### 手机端黄金策 / 元元的回复里，表格渲染成真表格（2026-10-18，issue #7235）

此前手机端（B 端黄金策、C 端元元各持一份同口径的最小富文本解析器）只认 `**粗体**` 与列表，
GFM 表格整段按普通文本上屏 —— 商家看到的是一排 `|---|` 与 `| 工单号 | ... |`（用户 2026-10-18 手机端实测）。
现在「表头 + 分隔行」开始解析为表格组件：表头浅底、单元格细线、**窄屏横向可滑**（不把气泡撑破），
有表格的气泡放宽到 94%；流式中间态（分隔行还没到）不会闪出半张表。
PC 端经核查本就走 `react-markdown + remark-gfm`，本单只补回归判据把守（不再裸奔，也不再无人看管）。

### 黄金策回复不再把内部路由当文案念出来（2026-10-18，issue #7236）

「发货需要在后台『订单列表』页(/orders)找到该订单」—— 商家看不懂 `(/orders)` 这种前端路径。
两层治：① 模型可见话术里的路由 token 全部改成中文页面名（工具描述 + 技能提示词）；
② 助手出站文本加一层清洗兜底（半角/全角括号里的路径整段删掉、`[名称](/route)` 只留名称），
接在 **SSE 下发** 与 **落库** 之前 ⇒ 历史回放也不会再把路由带出来。
负控逐字不动：`¥29/米`、工艺词、http 链接、代码块与反引号内的内容。

### 手机端黄金策回复也逐字显示了（2026-10-18，issue #7235）

PC 在 #5952 / #7086 已有客户端打字机，手机端此前没有 ⇒ 后端整段下发时商家看到「一次性刷出」。
现在与 PC 同口径在客户端揭示：直播回复从 0 起逐字、结束之后继续把尾巴打完（有界 ≤3 秒，长文自动加速）、
历史回放 / 用户中断 / 系统「减少动态效果」立刻全文。服务端一字未改（仍整段下发）。

### 报价单收款码：销售等持 `order:list` 的岗位打印时也会带上收款码（2026-10-18，issue #7225）

用户逐字「销售也要打印带码报价单，不然没意义」。读端点从 `system:manage` 改为 `order:list`
（与 agent 收款读面同口径）；上传/更换仍仅 `system:manage`（管理员），企业设置里的上传入口不变。

### 打印单据补全：企业名称 / 颜色门幅兜底 / 报价单右上收款码；加工单移除二维码（2026-10-18，issue #7219）

- **企业名称**：加工单 / 报价单 / 销售单 / 发货单表头印企业名称（`useCompanyName` 单次读取、失败不印空行）。
- **颜色 / 门幅**：存量/回归单的 `processingInfo` 缺 `colorName/doorWidth` 时，订单详情读面按
  `skuId` → 唯一 SKU 兜底回填（多 SKU 无法判定则**不猜**）；回归工具建单时已按表单同形态写入四个 SKU 键。
- **收款码**：企业设置「企业信息」域新增收款码上传（微信 / 支付宝，仅 `system:manage` 可见可改，上传即保存）；
  报价单收款码从页脚移到**表头右上角**；加工单右上角 QR / 无码占位整块移除（加工单不再印码）。

### 列表与按钮密度收口：表格数据格默认不换行、质检流水分页、知识库筛选加宽、新增工序改主色（2026-10-18，issue #7217）

用户五张截图逐字反馈：知识库三个筛选「太紧凑」、质检流水「是否缺失了分页」、员工姓名列被压成三行、
工人档案操作列「开质检 / 重置 PIN / 停用」逐字换行、工序与部位单价页头「新增工序」与全站按钮层级不一致
（「之前让你改过一次，还是没任何变化」）。

- 共享 `Table` 原语：`TableColumn` 新增 `wrap`，数据格**默认 `whitespace-nowrap`**（长文本列显式 `wrap: true`）
  ⇒ 姓名 / 操作列不再被压成竖排；工人档案操作列宽 180→220。
- 质检流水改用既有 `Pagination` 做客户端分页（10 / 20 / 50），删掉「最多显示最近 20 条」的硬截断。
- 知识库三个筛选下拉 `min-w-[9rem]` + 行距 `gap-3`（窄屏可换行）。
- 「新增工序」去掉 `variant="secondary"`，与同屏「新建路线 / 新增加工项 / 新建组合」同为 primary。

### 裁高预演的「安装工艺 / 特殊选项」改成选择器 —— 单选 4 个工艺、多选 19 项（2026-10-18，issue #7213）

用户逐字「这里的两个输入框改成下拉框会不会更格式，如果要支持多选的就改成多选下拉框？」。
这两个值本来就是闭词表：安装工艺 = `CRAFT_OPTIONS`（韩褶 / 打孔 / 穿杆 / 平幔，单一值），
特殊选项 = `SPECIAL_OPTIONS`（19 项，可多选，与下单页同一份 join key）。改成选择器后不会再手输
一个「写错一个字就不命中」的假预演读数。
形态：安装工艺 = 单选下拉（含「不指定」）；特殊选项 = 多选下拉（常驻面一行「未选择 / 已选 N 项」，
点开才展开 19 项复选、`max-h` 内滚动、点外部收起）。提交协议不变（`craft` 字符串、`special_options` 数组）。

### 企业信息设置里的「手机端入口」整块移除 —— 扫码只保留顶栏右上角（2026-10-18，issue #7212）

用户逐字「这块直接移除吧，已经迁移到右上角了」。`/settings?domain=enterprise` 里的手机端入口块
（图标 + 说明 + 地址 + 复制链接 / 显示二维码）与组件 `MobileEntryInline` 一并退场；顶栏右上角的
「手机端」按钮不变（点击弹层才画码、点外部收起）。地址仍只经 `getBminiH5Url()` 一处取，二维码仍只由
`MobileEntryPanel` 渲染一处；未配置时的「未配置」说明与「不画假码」行为不变。
判据：设置页**出现** `bmini-h5-entry` / `MobileEntryInline` / `QRCodeSVG` / `getBminiH5Url` 任一即红
（单源守卫），顶栏入口摘掉也判红。

### 按钮统一到一套：图标走 slot、loading 时 spinner 顶替、裸按钮不许自拼主色（2026-10-18，issue #7184）

用户四张截图同一屏并存三种按钮形态（「刷新 / 新增工序 / 新建路线」各自长一套）。本单落第一波：

- `Button` 新增 `icon` prop（统一 16px + `mr-1.5` + `shrink-0` + `aria-hidden`），调用方不再手写 `mr-*`；
- `loading` 时 spinner **顶替** icon（并排 = 双图标，真机被读成「图标重叠」），并补 `aria-busy`；
- 工艺配置 / 加工项与分类 / 加工费组合 / 工序与部位单价四屏的 11 个按钮改走 `icon` slot（像素不变）；
- 类级守卫：裸 `<button>` 不得自带主色 chrome（存量 10 处冻结台账，**只许缩短**）。

规范正文见 `docs/design/ui-button-standard.md`；研发模式侧摘要 = 预设仓 `migao-dev-flow` §32。

### 旧「工艺配置」页已下架，计件工资的「去定价」改跳企业基础设置（2026-10-18，issue #7182）

用户报障：「原工艺配置页面怎么未下架，从计件工资提示链接可以跳转到原页面，这里应该跳转到新页面了」。

- 计件工资「有 N 道工序未定价」里的「去定价（企业基础设置 → 工序与部位单价）」原来落在旧页
  `/production/routings`，现在与**文案同源**：`/settings?domain=operation-prices`；
- 旧路由 `/production/routings`（以及旧别名 `/production/operations`）**改成重定向**到同一写面 ——
  旧书签/外部深链不 404、不落空白，但不再有第二个写面；
- 页面功能体（工序管理 / 裁高配置 / 工艺路线）**没删**：它本来就内嵌在 `/settings` 里，覆盖只换了宿主。

### 通知中心「全部标记已读」的图标改单勾（2026-10-18，issue #7180）

用户报障「红框的 icon 重叠了」：该按钮原用 lucide 的 `CheckCheck`（两条 path 叠置的双勾），
16px 下两个勾叠在一起被读成「两个图标重叠」。与通知气泡面板头部的「全部已读」一并改为单勾 `Check`
（语义不变：这里只有一个动作 = 标记已读；文字、点击区、in-flight 禁用一字未改）。
判据：两处按钮的图标不得匹配 `check-check`，必须是单勾。

### 对话里问经营日报时，AI 只拿「商家话术」——工程口径不再进模型摘要（2026-10-18，issue #7201）

#7195 把**卡片面**的工程原文擦掉了，但**对话面**还有一条侧门：`briefing_query` 把引擎的
`reason` / `caveats` 原文拼进了**给模型的 tool message**（模型唯一的摘要）⇒ 模型可能照着念
「审计上报是 fail-open（3s 硬上限、允许丢行）」「批次明细 agent_batch_items…」给商家，
也会把「**你**没开启成本核算」（**可行动**）压成「系统尚未接入」（**不可行动**）——归因错误。
现在消息只读引擎的**商家话术** `display`；`reason` / `caveats` 只留在 `data.proactive_status`
供模型按需下钻。「本次数据不完整」只点名规则（截断上限 / 字段名不进消息）；
数据源固有边界改说人话（「可能漏报」「空结果不等于绝对没有」），不再抛 `fail-open` / `#5303` / 表名。
判据：五类快照逐一扫消息，内部标识（`装配层` / `fail-open` / `#5303` / 表名 / 快照键 / 行数组）**出现即红**。

### 算料口径改成「改完即保存」：去掉保存与恢复默认按钮（2026-10-18，issue #7183）

用户裁定「这里的两个按钮应该移除，一是不需要恢复默认功能，而是应该让用户在输入框变更后即保存，
这样增加界面简洁程度提高了用户体验」。
算料口径域（`/settings?domain=calc`）底部那条「恢复为默认值 + 保存」**整块退场**，改为**字段变更即保存**：
草稿变更后**防抖 0.6 秒**自动 `PUT` 整份配置（后端仍是全量替换，正文照旧发**全量键**）；
首屏与读面刷新**不写库**（基线 = 读面给的整份配置），一次保存没回来时**不并发**第二个请求
（期间的变更只保留**最新一次**，在飞结束后补发）。
保存态在面板里给一行小字：**保存中 / 已保存 · 时间 / 保存失败 · N 条理由** —— 不再每次变更都弹 toast
（成功不弹，失败仍弹一次）。被拒（422）语义不变：`error.details[].message` 逐条上屏、**草稿不回滚**
（商家的输入还在），改对之后下一次变更**自动重试**。
「恢复为默认值」入口随按钮一起去掉（用户明确不要这个功能，不再给替代入口）；引擎默认值仍是**信息**，
由既有 `source` 口径徽标与「本企业尚未保存过算料口径」横幅承担。
只读形态（不给写回调的只渲染用法）**行为不变**：一个输入框、一个请求都没有。

### 每日简报「主动检查」不再一律说「系统尚未接入」；商家面只留一句大白话（2026-10-18，issue #7195）

生成链此前把**提示词投影**（只有 `metrics` + `facts`）当成了发给规则引擎的快照 ⇒ 引擎逐规则判接线时
永远看不到行级数组，六条规则（库存告急 / 连续退货 / 低于成本价的订单 / 超时未发货 / 让利幅度超阈值 /
改价幅度超阈值）**一律**报「系统尚未接入」—— 卡片面从上线起没有一次真读数。
现在发给引擎的是**全量快照**（落库的那一份）；「行级数组不进 LLM 提示词」改由 ai-agent 侧构造提示词视图保证。

同批收敛商家可见面（§31 P1~P4）：面板只列「本次没有结果」的规则、每条至多一句商家话术（新增 `display`），
不再把 `reason` / `caveats` 的工程原文（文件路径 / issue 号 / 列名 / 「装配层」）印上屏；
规则名「超 N 天未发货」改为「超时未发货」。

### 「智能每日经营简报」开关默认改为开启（2026-10-18，用户裁定「这个开关改成默认开启」）

只改**默认值**（新建租户默认开；`NULL` = 从没选过 ⇒ 按开启处理，调度同样纳入），**不动存量**：
迁移 V164 只 `SET DEFAULT TRUE`、不做任何 `UPDATE`，现有租户保持各自当前取值，想用的自己去设置里打开。
显式关闭（`false`）的语义不变：不生成 + 菜单隐藏 + LLM 熔断。

### 手机端入口二维码移到顶栏：任何页面一键弹码，设置页只留一行入口（2026-10-18，issue #7198）

用户裁定「当前地方是临时放置的，需要有个更好的位置让用户方便扫码」。
顶栏右上角新增「手机端」按钮（`< lg` 隐藏 —— 手机扫自己没有意义）：点开是一张小卡片，
140px 二维码 + 地址 + 复制链接，点外部即收起；设置页「企业信息」域里 112px 的大码块收成**一行**
（地址 + 复制链接 + 显示二维码）。二维码只渲染一处
（`frontend/admin-web/src/components/layout/MobileEntry.tsx`），未配置时仍不画假码、逐字说明「未配置」。


### 质检员只有「录判定」一个动作：质检工序不再有报工按钮，判定即自动报工并生成质检流水（2026-10-18，issue #7186）

用户裁定「质检员不需要报工这个动作，只需要有一个质检动作，完成判定后自动报工，然后自动生成质检流水」。
以前「质检」工序和别的工序一样有报工入口，工人端扫码页同时出现「报工」与「录入质检判定」两个动作 ——
先报工会绕过判定，还会让判定侧的自动报工被幂等跳过（落出「报了工、没判过」的脏行）。

现在：工人端当前工序是「质检」时**不再出**报工按钮与报工三态，只保留质检区块（录判定即完成报工 + 生成质检单），
并写明「本道是质检工序：录入判定即完成报工并生成质检单」；没开通「质检」页的账号看到的是「需由质检员录入判定」。
服务端两条报工写入口（逐道报工、扫码完成）对「质检」工序一律拒收（422，文案指向质检录入）——
**藏按钮不构成授权，闸在服务端**。判定为合格 ⇒ 自动写报工、完成该件「质检」工序、按既有口径计件；
返工 / 报废 ⇒ 只落质检流水、不完成工序、不计件（还要再检）。待检清单口径不变。
### 质检记录页补齐质量指标：首检合格率 / 当前合格率 / 返工报废率 + 趋势 + 分组 Top-5 + 待检积压（2026-10-18，issue #7192）

用户提问「质检记录我觉得缺乏一个合格率的指标？」，按建议要 P0（率）+ P1（时间窗 / 趋势 / 分组 / 积压）。
以前这一页只有「未检 / 合格 / 返工 / 报废」四个**条数**，看不出质量好坏，也看不出哪天开始变差。

- **首检合格率**（主指标）= 该件**第一次**判定为合格的件数 ÷ 已检件数 —— 复检合格不洗白；
- **当前合格率 / 返工率 / 报废率** = 按**最新**判定计（与页面四态计数同源）；
- **按件聚合**：同一件多条记录先折叠成「首检 / 最新」；**未检不进分母**；0 样本显示「—」不是 0%；
- **时间窗**（今日 / 本周 / 本月 / 全部）按**首检时刻**取 cohort；趋势按日 / 周 / 月分桶；
- **分组 Top-5**：加工单 / 商品（品名 · 颜色）/ 检验人，按已检件数排序；
- **待检积压**：未检件数 + 最久待检时长（**近似**：无「进入待检」时间戳，按加工单生成时刻起算，界面标注）。

率的分子分母与分桶**只在服务端算**（前端只格式化）；待检清单与四态计数口径不变。
原因分布 / 原因字典化、进入待检时间戳、返工成本属 P2，另开单。

### 配置面的字段只有一种写法：整页统一到「阈值试算」那套（2026-10-18，issue #7176）

用户裁定「第二张图（阈值试算）可以作为一个标准来参考，后续都要形成固定的设计风格和组件，我们一个产品不要出现多种设计和风格样式」。
同一页此前并存**三种字段语言**（标签在上 / 标签顺排在控件左 / 标签左控件右的属性行）。
现在标准 = 浅底面板 + 区块标题 + 一句说明 + `grid` 栅格 + **标签在上** + **控件满列** + **单位做框内后缀**，
并抽成共享组件（`frontend/admin-web/src/components/ui/FormPanel.tsx`：`FormPanel` / `FormGrid` / `Field`）。
算料口径全域（标量 / 档位与拼色 / 备用用料公式）与「阈值试算」「预演（只读）」按它对齐；
「档位与拼色」不再是两张贴内容的小表（真机右侧空出 **79px** ⇒ 改成两个并排面板，空白归零）。
类级守卫：业务面自己拼控件铬、或再写「标签顺排在控件左边」⇒ 红（存量台账只许缩短）。
字段、默认值、保存语义、422 逐条理由与算料口径**一字未改**（纯版式）。


### 删除类操作不再「并发双删两个都成功」：被删空时统一回 404（2026-10-17，issue #6956）

逻辑删除走的是 `UPDATE … SET deleted = 1 WHERE id = ? AND deleted = 0` —— 真正删到几行是有答案的，
但 12 个删除入口都**读了存在性却丢弃了删除行数**：两个人（或两个标签页）同时点「删除」时，
一个真删掉、另一个回 **200「删除成功」**，商家看到的却是「刚删的东西还在」。

现在这些入口统一按影响行数判定：**删不到（0 行）⇒ 404**（「XX 不存在」，与「本来就不存在」同码），
批量删除里抢不到的那条记为该商品的**错误行**（不再计入成功数）。覆盖：分类 / 客户标签 / 知识卡片 /
通知规则 / 站内通知 / 通知模板 / 物流记录 / 加工分类 / 加工项 / 角色 / 用户 / 商品（单删 + 批量）/ 订单。
保持幂等（**有意不判**）的只有内部批处理：父单级联删明细、导入差分清理 SKU/颜色、小件配置全量替换 ——
它们要能被重放，逐条写在台账里并写明理由与重启条件。

### 发货单 / 质检单生成时自动完成加工单上对应的「发货」「质检」工序（2026-10-17，issue #7165）

有「外帘发货」工序的加工单，以前要工人再扫一次码报完工才能发货；录了质检判定也不会完成「质检」工序。
现在两张单据各自把对应工序做完：

- **发货单生成**（工人拍照/手工发货、商家发货）⇒ 自动完成该加工单上所有未做满的「发货 / 外帘发货」工序；
  没有这些工序的订单完全不受影响。
- **质检判定为「合格」** ⇒ 自动完成这一件成品帘的「质检」工序（返工 / 报废不完成 —— 还要再检）。
- **计件口径**：工人端操作（工人发货 / 工人端质检）照旧计件、记给该工人；商家 / 生产端发货与观星台员工录质检
  只完成工序、**不产生计件工资**。


### 并发分配客服会话不再突破「最大并发会话数」上限（2026-10-16，issue #6962）

同一名客服（上限 3）上 6 个等待中的会话被**严格同时**分配时，改前**6 个都会落成「进行中」**——
每个请求各自读到「分配前的活跃数」、各自都判「未超额」（`WHERE` 只有主键 ⇒ 读判与写之间无互斥）。
同一个会话被两位客服同时接手也同形（两个请求都回成功，后写者覆盖归属）。现在与入库单过账/作废
（#6928）、加工单状态迁移（#6955）**同款**：归属走带谓词的条件更新（`WHERE id=? AND tenant_id=?
AND status='等待中' AND deleted=0`）+ 影响行数判定；额度则先把「读计数 → 判额度 → 占额度」压进
**一次持锁的临界区**（锁住该客服行后现取活跃会话数）⇒ 后到者看到的计数必然包含前一个请求，
**并发数不会超过上限**。抢不到的一方得到明确的 409（「该员工已达到最大并发会话数: N（当前 M 个进行中
会话）」/「该会话当前状态为「…」，只有等待中的会话才能分配」）。**对外契约、字段名与串行路径的行为一字未改。**

### 工人端质检：扫水洗唛进报工页后可直接录判定、生成质检单（商家在工人档案上逐人开「质检」）（2026-10-17，issue #7162）

质检以前只有观星台能录：工人扫水洗唛进的是报工页，录不了判定。现在质检员工人扫同一张水洗唛，
报工页里会多出**质检**一块 —— 显示这一件成品帘上次判了什么（没检过就写「未检」，不会写成「合格」），
可以在这一屏录**合格 / 返工 / 报废**（返工 / 报废必须写原因），提交后生成一张**质检单**，
与观星台「质检记录」看到的是同一份记录。跟「打包发货完成后生成发货单」是同一个意思。

- **逐人开**：质检不在工人端默认菜单里。商家在「员工管理 ▸ 工人档案」里新建时勾「单独开放 ▸ 质检」，
  或对已有工人在列表行点「开质检」；没开的工人扫水洗唛不会出现这一块，**服务端也会直接拒绝**（不是只藏按钮）。
- 检验人记的是**扫这张码的工人**（姓名 + 工号对应的人），不是商家；工人仍然进不了管理后台，也不会因此获得任何后台权限。
- 观星台员工录入质检的路径**一个字都没改**。

### 质检记录页：「录入判定」改成弹窗，待检清单显示「订单号」并去掉「数量」列（2026-10-17，issue #7160）

点「录入判定 / 复检」以前是把表单展开在整张列表的**最底部**（分页之后）——点完视口里没有任何变化，
读起来就像「点了没反应」。现在点任意一行都**当场弹出对话框**，标题写明这次给哪一件成品帘判定，
取消即关闭；「质检记录」页与作业单生产明细里的质检区是同一份表单，两处一起改。

待检清单把原来的「数量」列换成「订单号」：一行就能看出这张加工单对应哪张订单，不必再去订单页对号。
数量仍在服务端返回里（其它消费面继续可用），只是不再占这一屏。
### 商品上下架 / 改品的并发安全：状态迁移改条件更新（CAS）+ 改品只写自己负责的列（2026-10-17，issue #6961）

并发下同一个商品被两处同时改（一个点上下架、一个改价格/库存）时，修前会出现两种「都提示成功、库里却是错的」：

- **状态被静默回滚**：改品走的是「读整实体 → 整实体回写」，会把**读到的旧状态**一起写回去；
  与上下架并跑时，上下架赢了 CAS、随后这次改名又把状态改回旧值 —— 两个请求都回 200。
- **上下架双方都成功**：状态迁移是「先读旧状态校验，再按主键写」，写入没有前驱态谓词 ⇒ 并发两条迁移都能成功，
  终态由后写者决定。

现在：

- **状态迁移走条件更新（CAS）**：`UPDATE … WHERE id + tenant_id + 前置状态`，按**受影响行数**判赢家；
  落败方返回 **409**，文案带**当前实际状态**并提示「刷新后按当前状态重试」——不是 500，也不是静默成功。
  批量上下架里落败的那几件记为该商品的错误行，其余照常成功。
- **改品只写自己负责的列**：改名 / 改价 / 换图 / 调库存不再整实体回写，状态列与销售计数列一律不进 SET
  ⇒ 并发的上下架不会被这次改品回滚；库存同步同样只写库存这一列。
- 覆盖入口：单条上下架、批量上下架、Agent 改品（`product_update` 的 status / 字段）、Agent 库存调整。

### 质检记录落到观星台：新增「质检记录」页 + 作业单生产明细内嵌质检区 + 生产明细显示「合格 / 返工 / 报废」三列（2026-10-17，issue #7140）

质检此前只有**后端与工人端**：能录判定、能报工三态，但观星台上**一处都看不到** ——
`frontend/admin-web` 里既没有质检页面、也没有任何地方显示返工 / 报废数量，质检员登录后没有工作清单，
商家想看看「这批货返工了多少、报废了多少」只能去问米宝。现在补齐商家面：

- **生产管理 ▸ 质检记录**（新菜单项）：一屏两段 —— 上半是**待检成品帘清单**（加工单号 / 成品帘 / 数量 / 最新判定，
  可录入判定、可复检），下半是**质检流水**（谁检的、什么时候检的、判了什么、为什么）。清单上方一行摘要给出
  「未检 / 合格 / 返工 / 报废」各多少件。
- **作业单生产明细**里新增**质检区**：按成品帘逐件显示最新判定与不合格原因，现场就能录入或复检。
- **工序进度表新增三列**：合格 / 返工 / 报废（此前只有「已完成数量」）。返工与报废**不推进进度、也不计件**，
  所以它们是**并列**的三列、不参与任何合计 —— 「已完成」不等于「合格 + 返工 + 报废」。
- 口径：**未检就是未检**（不显示成「合格」，也不显示成 0）；数量读不到时**不印「未检 0 件」**，
  而是明说「读不到」；判定为**返工 / 报废时必须填原因**（服务端拒绝、页面当场提示）。

权限**保持原样**：这一页与三个接口同属「质检记录」权限，仍然只授给**质检员与管理员**，本轮没有放宽任何岗位。


### 岗位权限：默认岗位的「默认菜单」把后台与手机端放在一起（描述只留职责，工人另有一张只读卡）（2026-10-17，issue #7146）

商家在「岗位权限」页看到的每个岗位，现在给出的是**一份菜单、两个端**：卡片上同一行写
「默认菜单：后台 N 项 · 手机端 M 个入口」，展开即见两份清单 —— 后台名与侧边栏逐字一致，
手机端入口由同一批权限码在服务端投影而来（「我的」页入口与底栏有码项）。以前这里只有后台模块，
员工手机上会多看到哪些入口得靠管理员逐条猜。

岗位描述改为**只讲职责**；原先写死在描述里的「默认可用模块」清单撤下 —— 它只抄了后台菜单、
且菜单一变就与现实脱节。模块清单现在由权限码现算，权限怎么配、页面就怎么显示，不会再出现
「描述写了一个已经不存在的模块」。

「工人」不是岗位（没有后台菜单权限、用工号 + PIN 进工人端），因此单独一张**只读**卡：
列出工人端默认的全部页面，并把人送到「员工管理 → 工人档案」逐人收窄。

**授权零变化**：本版不动任何岗位的默认权限与员工个人权限；手机端写动作仍由管理员在权限树逐人勾选。
存量企业的岗位描述由迁移刷新（只改仍是系统默认文案的行，商家自己改过的描述一律不动）。

### 裁高（定高）配置的增量项表格改为**固定列宽**：下拉不再被裁字、「启用 / 删除」不再竖排（2026-10-17，issue #7153）

「企业基础设置 → 裁高（定高）配置」那张增量项表此前是 `w-full` + auto 布局、列宽全无约束，
而每格控件又是 `w-full` ⇒ 宽输入框（名称 / 触发值）吃掉余量后把两个下拉压到**低于内容宽度**：
「特殊选项」只显示成「特殊选:」、「布帘 / 纱帘 / 不限」右半被裁（连下拉箭头都压在一字上），
表头「启用」与「删除」按钮各自折成竖排，整表还宽出容器、右侧被裁。现在列宽**显式**给
（`colgroup` 定比例 + `table-fixed` + 最小宽度），表头与按钮加 `whitespace-nowrap`：
窄屏走横向滚动而不是压缩控件。**读面 / 写面 / 预演与命中口径一字未改**（判据 = PG-045 五条全绿）。

### 订单列表的加工费改读**落库权威值**，与详情「费用构成」逐分对上；空数据时表头不再被压成竖排（2026-10-17，issue #7138）

同一张单此前会自相矛盾：订单列表「采购明细」写「… = 47.6元 + 加工费15元」，详情「费用构成」却写
「未定价 · 锁边」、订单金额只含商品合计。根因不是取价算错，而是两个面**读的不是同一个数** ——
列表读的是**下单时客户端写进快照的副本**（`processingInfo.processingFee`，服务端既不校验也不覆盖），
详情读的是**服务端取价落库的权威值**（`processingInfo.processingFeeDetail.amount`）。
现在列表与详情**共用同一份取值实现**（`frontend/admin-web/src/lib/order-fee-display.ts::processingFeeOf`）：
有权威构成就只信它（未定价 ⇒ 列表不显示加工费，不写 `¥0.00`），只有 **#4406 接线前生成的存量单**
（没有该构成）才回落到旧的「声明值 / 加工项明细求和」。**订单金额、落库快照、取价逻辑一字未改**，
存量脏副本也不迁移（快照优先）。

另修同一张表的**空数据态**：无订单时「采购明细」表头被压成一字一行（竖排、整行表头塌掉）——
该表头此前没有宽度下限，`table-layout: auto` 只在**有数据**时靠数据格的 `min-w-[280px]` 撑住这一列；
现在表头与数据格共用同一宽度契约（`whitespace-nowrap` + `min-w-[280px]`），并顺手给复选列表头补
`whitespace-nowrap`（该表自此退出换行守卫的存量台账，台账 22 → 21 条）。
### 算料「术语与算法说明」去掉口语与研发待办；拼3次 / 拼N次 / 双眼皮接高的说明按真值源改准（2026-10-17，issue #7147）

用户交付前裁定：「不能在产品上含有这类口语用词和不模糊的说明文案」。四处收口（**口径、键集、公式、
数值、选项到工序的映射一字未改**）：① 「双眼皮接高」不再写「具体指什么**还没确认（客户也说不准）**；
系统不按字面猜」——那是研发待办，现在只写系统怎么处理（与「接高」**同一道工序与计价口径**，同时勾选
也只排一道）；② 分组标题「最容易混的几个词（看着像一回事，其实不在同一层）」改为「**容易混淆的术语
（名称相近、影响不同）**」，两组折叠标题改为「用料公式 / 术语判定规则」，其余研发腔与口语
（真值来源 / 窗帘的常态 / 收不到这笔钱 / 不会替你估系数 / 不是这里自己编的 / 按设计未定价 …）
逐条改写为商家视角（含同页阈值试算块的「加工费组合 / 收不到这笔钱」→「按哪一档计价 / 未定价处理」）；
③ **拼3次写准**：勾选该拼次即算料报错（旧文写成「拼色 + 拼3次」才算，
把条件写窄了）；④ **拼N次补上裁定的另一半**（2026-09-22）：单色款式下拼接只加工序、
每折用料仍按单色公式。新增**类级口语词表守卫**（该页任一可见文案出现口语 / 研发腔 ⇒ 红）。

### 新租户入驻后「加工项与分类」开箱即有：默认种入行业目录（韩褶 / 打孔 / 定型…共 15 项）（2026-10-17，issue #7148）

「生产配置 → 加工项与分类」此前对新租户是 **0 项** —— 加工项目录的两条种子路径（V83 归档迁移、建库脚本的终态块）
都只覆盖「当时的租户」⇒ 迁移之后入驻的租户拿不到任何加工项，下单页选不到加工项、加工费组合配不出来，
只剩「从零自建」这一条路。现在入驻链路会种一个「加工费」分类 + **15 项存活目录**
（= 建库脚本那 16 项 − V123 撤出的「接高」：打孔 / 韩褶 / 韩定+S钩 / 穿杆 / 平幔 / 定型 / 花边 / 扣环 /
拼接 / 双眼皮 / 缎带 / 换货 / 超高 / 超宽 / 倒幅），工艺声明与说明逐字与老租户一致。
重复入驻 / 重试**幂等**（已有目录即不种，不覆盖、不复活商家改过或删过的行）；目录为空时开租**当场失败**
（入驻后置条件），不产出「开箱选不到加工项」的租户。
既有租户**不自动补种**（本单只改入驻链路）；目录**不落价**（价仍只在「加工费组合」上）。

### 算料口径改成「分组表单」：标签在上、输入框对齐、每块有标题（2026-10-17，issue #7124）

「企业基础设置 → 算料口径」的版式重做：改成**主流设置页的属性行** —— 一个参数一行，
**标签与口径提示在左、控件在右列**（所有控件共用同一条右边界，不再随标签长短抖动）；同组参数落在一个区块里，
区块有标题、行间一条极细的分隔线；数值框 `w-40` 定宽、**数字左对齐**、**单位做框内后缀**
（显示成 `单色每折用料` + 框内「米」，不再每个标签都拖一个「（米）」）；「档位与拼色」两张小表与
「备用用料公式」的下拉同样落在右列；保存出口**滚过首屏才吸底**（静止态在流内、不挡任何内容，
改完不用滚到底才够得着「保存」）。字段、默认值、全量保存与 422 逐条理由**一字未改**。

### 订单/售后/员工三页的筛选区改用同一套版式：标签左置、列对齐、按钮不再挤在末尾（2026-10-17，issue #7116）

这三页的筛选区此前各写各的：订单页用一套自绘栅格、售后页用一条贴在表格上的边框条、员工页用「标签顶置」的表单排布 ——
同一个功能在三个页面长成三种样子，其中订单页那一版是先前打磨过、最好用的一版。现在这三页统一走共享筛选面板
（`SearchPanel`）：**标签左置对齐**、**单一响应式栅格**（列由轨道给，窄屏不再把控件压扁）、
**查询/重置/刷新独占一行且主操作在右**。字段、默认值、URL 同步、防抖与查询语义**一字未改**。

商品页的筛选区**有意不动**：它是两行独立栅格的形态，硬套单一栅格会改变列宽与换行点（属版式改版，需单独裁定）。

同时落了一条类级守卫：页面上凡**声明**了筛选区的（`search-area`），承载者必须是共享原语，**不得是裸 div**
⇒ 新页面再手搓一个筛选区会当场判红。
### 黄金策切回会话不再把「页面口径提示」当成你说的话上屏（2026-10-17，issue #7112）
页面上下文（「你现在在哪一页 ⇒ 这一页的口径以哪份清单为准」）本是**元数据**，此前却被写进了
会话历史里的用户消息 ⇒ **切走再切回**时，用户气泡里是整段内部提示（`（黄金策正在用户当前页面上：/production…）我想看下当前的生产风险`），
同一段文本还会被当成会话标题与「用户记忆」的素材。
现在：信封**只进本轮送给模型的文本**，落库/展示/标题/记忆一律用**用户原话**；
已经落库的旧会话由**读时归一**兜底 —— 历史回放与模型历史都只剩用户原话（**不改写历史数据**）。
剥离认的是渲染侧同一组结构常量（渲染改了而剥离没跟上，类级往返判据当场红）。

### 岗位权限页的默认岗位描述改成「职责 + 默认可用模块」，内部标识从商家可见面撤下（2026-10-17，issue #7111）

8 个内置岗位（管理员 / 客服 / 运营 / 销售 / 财务 / 商品管理员 / 知识编辑 / 质检员）的描述此前是半句话
（「负责销售业务」「负责财务对账」）或**内部标识**（`issue #5652`、权限码、`POC 期历史岗位` / `P6 正式定义`）——
商家在岗位权限页看不出这个岗位承担什么职责、默认能用哪些模块。现在统一为
「**职责 + 默认可用模块**」两段式：模块名与侧边栏菜单名逐字一致，且由该岗位的默认权限集推出
（权限集变了、描述没跟着改会被判据**具名**判红）。岗位卡片默认仍只显示两行（不把页面撑高），
长描述下给「展开 / 收起」看全文。

存量租户由新迁移 `V161__refresh_default_role_descriptions.sql` 刷新 —— **只改仍是旧默认文案的行**，
商家自己改过的描述一律不动；新租户走注册种子（同一份文案，两面对账）。

### 订单详情撤下「支付倒计时」——它读的 `paymentDeadline` 后端从不下发，倒计时从未启动（2026-10-17，issue #7110）
订单详情在「待付款」状态会渲染一行「支付倒计时」，而它的前置判断读的是 `order.paymentDeadline` ——
这个键后端**从来没有下发过**（`orders` 表无该列、全仓无写入点、也没有「超时未付 ⇒ 自动取消」这种规则），
所以那一行**从来没有真正出现过**（连「--:--」都不会渲染）。本次把它连同前端类型键一起撤下：
屏幕上**看不到任何变化**（因为它本来就没渲染过），撤掉的是"看起来有个支付期限、其实没有"的假承诺。
若日后确实要「支付截止」，那是**新功能**：先在后端落下真值（列 + 下单时冻结的写入点 + 期限口径），
再把倒计时加回来 —— 顺序反了就等于又造一个"永远读不到的键"。同时补了一条类级守卫：
订单详情页读的每一个 `order.<键>` 都必须在后端 DTO 里真实存在，否则判据当场红
（同一个病之前已经长过一次，见同日的 #7078）。

### 经营看板升为一级菜单并置顶、撤销「工作台」这一层分组、「每日简报」不再单占一个菜单（2026-10-17，issue #7087）
用户 2026-10-17 逐字两条裁定：① 「**经营看板直接作为一级菜单，移除工作台**，这样用户一进来就很直观的看到经营看板了」；
② 「不要新增每日简报的菜单了……那一行分析结论本来就在经营看板上了，不需要额外一个菜单，移除掉」。
改后的形态：侧边栏**最上方第一项就是「经营看板」**（一级项、不属于任何分组，登录落点也仍是它 ⇒ 一进来就看到）；
「工作台」这一层分组取消，原本挂在它下面的两项分别是 ——「经营看板」升为一级项、「每日简报」不再作为菜单项。
企业开关（「企业基础设置 → 智能每日经营简报」）继续生效，但作用面收敛为**经营看板上的那张结论卡**：
**开关关闭 ⇒ 看板没有结论文字；开启 ⇒ 看板有结论文字**。旧链接 `/briefing` 不再 404（重定向到经营看板）。
面包屑同步（经营看板是单级，不再出现「工作台」这一层）。**路径与权限码一字未动**（`/dashboard` + `dashboard:view`）
⇒ 对所有岗位**零授权变化**，可见项只少了「每日简报」这一条入口。

### 黄金策电脑端真的逐字上屏了：揭示不再「流一结束就跳全文」（2026-10-17，issue #7086）

电脑端的客户端打字机（#5952）此前**实际是空转**：正文是一个 SSE `text` 事件**整段**到达、紧随 `done`，
而揭示层把「流式结束 ⇒ 立刻等于全文」当不变量 ⇒ 揭示窗口只有几十~两百毫秒，**一帧都播不完**
（本机实测：`done` 之后第一次读数已是 37/37 全文）⇒ 商家看到的就是「一次性刷出」。

现在揭示**只由「内容是否在长」驱动、不绑流式生命周期**：正文一到就开始逐字，**流结束后继续把尾巴打完**；
长回复按「整段 ≤ 3 秒」自动加速（不让用户为动画干等），短回复仍是 20ms/字 的原始节奏。
历史回放 / 切会话重挂载（进来就完整）、用户点「停止」、系统「减少动态效果」⇒ 仍是首帧即全文、不重播。

同时落了一条类级守卫：揭示层不得再读任何外部生命周期开关，且组件用例必须保留
「整段到达 + 紧随结束」的真实事件序判据 ⇒ 同类「判据全绿但功能空转」会当场判红。

### 订单详情的「支付 / 发货 / 确认收货时间」显示真值，「支付交易号」行撤下（2026-10-17，issue #7078）

此前这三行显示的是**后端从不下发的键** ⇒ **恒 `-`**，而状态引导第 1 步「已付款 ✓」是从订单状态推出来的
⇒ 同一屏「已付款 ✓」与「支付时间 -」自相矛盾（#6882「屏幕面幽灵字段」同类，那一包只清了行级字段）。
现改为服务端真值：`paid_at`（确认收款时刻）、`received_at`（进入已完成的时刻，含「发货后 N 天自动完成」）、
`shipped_at`（V148 已有列，此前只是没透出 ⇒ 发货时间行与引导第 3 步一直空着）。「支付交易号」没有真值源
（系统不走在线支付渠道）⇒ **该行撤下**，前端类型面的 `paymentNo` 一并删除（#6882 同款：让编译器成为类级守卫）。
存量已收款的单从收款流水回填 `paid_at`；存量已完成的单**不回填** `received_at`（没有可靠的事实来源）⇒ 老单该行仍为 `-`。

### 商家后台去「研发过程产物」一轮：算料口径 / 术语怎么判 / 生产看板 / 失败文案（2026-10-17，issue #7077）

四件事，全部来自用户当天的真机截图（逐字见 issue）：

- **算料口径**每行不再重复念「改它会怎样：… 说明」（含行尾「说明」锚点）——影响说明只在**同屏**术语区块说一次；
  常用 / 高级参数改为**两列**（窄屏仍单列），一行 = 名称 + 输入框 + 一句口径提示。
- **术语怎么判**里那层琥珀色「边界」行**整体退场**（它们是研发过程的口径笔记：选项名怎么对齐、纸表登记了几档、
  加工项与特殊选项是两条实现路径…）。其中真属于产品行为的三条并入正文：改完阈值**只影响之后**判定的单 /
  拼色 + 拼3次 算料会**直接报错**（不替你估系数）/ 勾「一分为二」今天不改订单金额与加工单工序数。
- **生产看板**表头改成与订单列表**同一形态**（灰底 + `text-neutral-600`，字号回到表格的 `text-sm`），
  行内动作从两个描边按钮改为**链接式**（新增共享原语 `src/components/ui/RowActionLink.tsx`，订单列表同批并入），
  操作列腾出的宽度还给「商品与数量」与工序进度条 ⇒ 不再比订单列表挤。
- **失败原因必须是业务文案**：`extractApiErrorMessage` 收口为「服务端业务文案优先、**传输层原文绝不外传**」，
  并按类级固化修掉同类写法 11 处 ⇒ 智能派单页那句 `合并预览失败：Request failed with status code 422`
  这类技术语言不再上屏（同一次失败改后会把服务端原文打在卡片上）。
- **服务端那句 422 也一并改成商家的话**：原文案把**内部规则码**（`fifo` / `best_fit`）与**明细行 id**（UUID）
  端给商家（现场复现逐字：`明细行 58f51092… 在指派规则 fifo 下没有可满足的批次（该行需要 2 米）`）
  ⇒ 现为「「2699系列雪尼尔窗帘面料」这行需要 2 米，库存里没有能裁出它的批次（按「先到先用」也补不上）
  —— 请先把这批布入库，或核对库存里对应门幅与颜色的余量后重试」。
- **余料尺寸**域并入同口径：参数区底部那条「改它会怎样：…」与术语条目的「边界：…」两种形态撤销
  （影响并入参数标题下、边界并入「影响」同一行）——**信息一字未丢**，只是不再各占一行。

### 商家后台的内层白卡补上阴影：不再「一圈边框套一圈边框」（2026-10-16，issue #7069）

页面外壳早就统一了（每页已包进带阴影的整页卡片），但**卡片内部**的原「白底 + 圆角 + 边框」容器有 **9 处没有阴影**，
与整页外壳**视觉权重相同** ⇒ 两层框线叠在一起，看着「套娃」而不清透。订单页之所以显得精致，正是它有
「整页卡片(阴影) → 内层卡片(边框)」这套层级。现把缺的那一层补齐（`production` / `knowledge` / `orders`×2 /
`finance` / `roles` 及商品表单、商品表格、员工档案面板）。**只补阴影，不动内边距、布局、文案与交互。**

另修一处同源漂移：角色卡原来用 `hover:shadow-md`（Tailwind 内置阴影，与本站暖色阴影不是一套）⇒ 改用本站的 `hover:shadow-card-hover`。

同时落了一条类级守卫：射程内凡「白底 + 圆角 + 中性边框」的内层白卡容器**必须带 `shadow-card`**，
缺了会**点名到文件与行号**判红 ⇒ 新页面再漏这一层会当场被发现，而不是等到视觉复盘。

### 加工与卖布统一叫「作业单」；卖布单发货前必须先做完裁剪与打包（2026-10-17，issue #7079）

成品帘的加工单与卖布单的裁剪 / 打包本来就是同一套作业流程，现在上位概念统一叫**作业单**，
屏上按中文业务名分两型显示：「加工单」（成品帘，有加工方、有交期）/「出库作业单」（卖布，
只做裁剪与打包）。生产看板是作业单的唯一入口，列表新增一列**类型**，搜索提示与空态一并改成
「作业单」的说法；订单详情的作业单区块按型措辞，**出库作业单不显示加工方与交期**（该型本就没有
这两项），也不再有「发加工」这一步。

工艺路线页里两条基础路线的说明同步改成「成品帘加工（布帘 / 纱帘）」与「卖布单出库作业
（裁剪 / 打包）」，不再用「窗帘单 / 布料单」的旧说法。**机器键不上屏**：界面只出现中文业务名，
存量作业单没有类型键时按「加工单」显示，不会被误读成出库。

同一次还补上了那条会漏钱的缺口：卖布单**发货前必须先有一张已完成的作业单**（= 裁剪与打包都报工完成）。
改前发货前置只认「含加工项」，而卖布单没有加工项 ⇒ 一道工序都没报工也能直接发货，工人那两笔计件就没了、
完工统计也不准。现在卖布单与成品帘走**同一份**前置判据。

出口是通的、不需要多绕审批：工人照旧扫洗水码把「裁剪 + 打包」报满，作业单会**自动**变成已完成，发货随即放行
（不用先点「发加工」）。此外卖布单**照旧进智能派单**；生产看板的「待排产 / 待发货」两类待办现在也认得它了
（改前它两类都进不去，等于没人看得见）。

还有一处**没有出口**的缺口也一并堵了：卖布单在**订单详情**里原先既没有「生成作业单」的按钮，空态还写着
「无加工项订单无需加工环节」——这句对卖布单**不实**（它正需要裁剪与打包）。现在订单详情会按这一单要的是哪一型
给出对应入口（「生成出库作业单」/「生成加工单」），空态也按型说实情、并指出下一步该做什么；
窗口还没到（比如订单尚未确认）时说清楚为什么、该先做什么，而不是一句「无需加工环节」把人挡回去。
**发货页与订单详情的发货入口**同样按同一口径**提前**拦住卖布单：不再让人把整张发货表单填完、提交时才被服务端
拒回（服务端那句「须先完成出库作业单的裁剪与打包报工」现在在入口就能看到，还给了回详情处理的去处）。

黄金策的「生成作业单」工具说明也改成按型措辞（卖布单同样可生成，生成的是出库作业单），
不再写成「仅已确认且含加工项的订单可生成」——那句话会让模型在卖布单上**不敢调**工具。


### 商家后台 8 个页面的页头统一到正常层级：生产/知识库/设置/订单族不再「标题与区块标题同档」（2026-10-16，issue #7065）

「生产看板」「计件工资」「智能派单」「余料台账」「省料看板」「知识库」「企业基础设置」「订单列表」「新增订单」
这 9 个页面的页头此前是**手写**的：8 处用 `text-xl`、1 处（余料台账）用 `text-lg`，
而 `design-tokens.ts` 的口径是 **页面标题（h1）= `text-2xl`**、区块标题（h2）= `text-xl`
⇒ **页面标题与页内区块标题同档**，一进页面看不出「这是哪一页、下面是它的哪一块」。
现在统一走共享原语 `PageHeader`（h1 = `text-2xl` + 单一字重），动作按钮（刷新 / 新建 / 时间粒度）改由 `actions` 插槽承载，
副标题保留其中「用规则说清楚」的那一句。**只改页头版式，不动任何数据、交互与文案口径。**

同时落了一条类级守卫：**射程内凡手写 `<h1>` 而不用 `PageHeader`** 的文件必须**逐条有交代**
（该迁的在冻结快照里、只许缩短；确实不该套通用页头的 8 项 —— 两处固定高度工具条与六个
「标题与返回按钮 / 状态徽标 / 图标咬合」的详情页头 —— 必须**逐条写明理由**）
⇒ 下一个新页面再手写一个页头会**当场判红**，而不是等到下一次视觉复盘才被发现。

### 「帮我开个客服账号」不再落空：客服/服务账号问法确定性命中账号域（2026-10-16，关联 issue #7038）

黄金策收到「帮我**开个客服账号**，姓名李四，手机号…」时，规则层**一个词都不命中** —— 词表里写的是
「开个**账号** / 开通账号 / 员工账号」，而这句话里是「开个**客服**账号」，**子串对不上** ⇒ 整句降级到兜底分类器。
实测（真实 LLM 评测）：它虽然靠兜底**蒙对**了工具（`employee_manage` + `role_manage`），但这是不确定的运气，
换个措辞就会走偏。现在「`客服账号` / `开个客服账号` / `服务账号` / `坐席账号`」在规则层确定性命中
**账号域**（= `STAFF_MANAGE`，映射的正是实测调用的那两个工具）。**边界**：只治「L1 缺词」这条确定性路径；
裸「账号」太宽**不用**（防抢「账号设置」这类复合句，负控已钉）。

### 设置类问法不再「答非所问」：问「AI客服配置是什么」会真去读配置（2026-10-16，issue #7036）

黄金策收到设置类问法时可能**压根不进设置工具**：`SYSTEM_SETTINGS` / `AI_CONFIG` 两个意图存在且都映射
`settings_manage`，但 L1 关键词表里**没有它们的词** ⇒ 一律降级到兜底分类器 ⇒ 一次判错就整句走"直接回答"，
用户得到的是**自我介绍**（实测：「AI客服配置是什么」回的是"我是黄金策…我擅长数据查询与分析…"，
而同类问法「查看系统设置」是通的 —— 差别只在措辞）。现在两组问法（`ai客服配置` / `智能客服配置` /
`客服机器人配置` / `系统设置` / `企业设置` / `基础设置` …）在**规则层**确定性命中设置意图。
词表刻意**只用完整短语**：裸「设置 / 配置」太宽，会把「客户张三的常用物流设置」这类复合句也抢过来
（负控已钉在 `tests/test_rule_matcher.py`）。**边界**：只治"L1 缺词"这条确定性路径，
**不治**兜底分类器的一般误判（那没有确定性红证 ⇒ 见 issue #7036 的重启条件）。
### 黄金策能**改**了：通知「标记已读」接回 B 端（单条 / 全部，**先确认再改**）+ 能力边界按 2026-10-16 裁定重写（2026-10-16，issue #7040）

用户 2026-10-16 裁定「**能力边界 终版**」（issue #5247）：**变更类 ✅ 必须支持**（改已存在对象/单据）、
**非单据对象创建 ✅**；**创建商品 / 订单 / 其他单据类 ❌**、**删除 / 停用 / 作废 ❌**（不可逆，只能引导后台）。
本次把「**变更**」按裁定接回 B 端黄金策，第一把落地的是**站内通知**：
同事说「把通知标为已读」「全部标为已读」时，黄金策会**先发确认卡、说明改哪条 / 全改**，确认后执行
（端点是 admin-api 既有的 `PUT /api/admin/notifications/{id}/read` 与 `PUT /api/admin/notifications/read-all`
—— 接线前逐条核对存在，**不是**凭空加能力）；改完复述「已标记 N 条 / 剩余未读 M 条」供核对。
站内通知因此从「系统设置」域**独立成「通知中心」域**（`app/graph/skills/notification_skill.py`），
设置域保持只读。**删除通知 / 发送通知仍不做**（删除 ⊂ 严禁；创建 + 对外发送 ⊂ 不支持）—— 如实告知 + 引导后台。
**写能力有确认门禁**：`read_only=False` + `requires_confirmation=True` + 只读 action 仍免确认
（`list` / `unread_count`）；标记已读是**幂等状态置位**（`idempotent=True`），可安全重试。
配套：共享层 `PROMPT-rules.md` 按新边界重写（旧文「黄金策（B 端）已只读」是被推翻的旧口径，
留着会让模型继续拒绝已接回的能力）+ 新增「**检索克制**」段（同一问题不要反复换词检索，检不到就如实说并给下一步，
issue #7042）；B 端各域 prompt / 示例里「变更类不在能力内」的旧口径逐句改判（**创建单据 · 删除类仍明确不支持**）。
**本单未接线**（登记在 PR body 的未完成清单）：商品/订单/其他单据创建、员工/角色/客户/标签/分类/加工项的创建（裁定要求支持，
但需先逐条核到真实写端点）、删除 / 停用 / 作废。


### 计件工资可以「结」了：按期间 × 工人生成**生成即冻结**的结算单 + 生成/作废留痕（2026-10-16，issue #5653）

计件此前**能算不能结**（只有三个只读聚合，商家得把钱抄出去发）。现在「计件工资」页多了一块
**结算单**：选工人 → 生成 → 列表里看到这张单（金额与上面报表那一行逐字同值）；要改就**作废**
（填原因）再重新生成，作废的旧单**留在列表里可查**（默认折叠，点「已作废 N 张」展开）。
端点 = `/api/admin/production/piecework/settlements`：生成 / 列 / 详情 / 作废四个动作。
用户 2026-10-16 裁定 **A 快照式** —— **生成即冻结、不可改**（接口层物理上没有 PUT/PATCH/DELETE，
服务层与 Mapper 也没有任何改写金额 / 期间 / 工人的方法），要改就**作废 + 重开**（旧单**留在表里可查**，
作废只写下「谁 / 何时 / 为什么」，金额与明细一字不动）；跨月按**期间键 `YYYY-MM`** 隔离；
同期间同工人**已有生效单 ⇒ 具名 409**（可行动提示 = 先作废再重开），并发重复提交由部分唯一索引
+ 原子闸消解为 409（**不是** 500）。**金额只有一份算法**：结算总额**逐值**取自既有
`piecework/summary` 的同一次读数（结算侧不重算、不注入报工表），未定价的行依旧**不计入**
（未定价 ≠ ¥0.00）—— 该期间该工人无可结金额时**不落 0 元单**（具名 422）。
**本轮不做**（用户裁定排除，见 issue #5653 的口径裁定评论）：发放状态字段（已发/未发）、发放动作、
导出、与财务域耦合 —— 重启条件是用户显式要求。
### 成品帘有了独立的质检记录（合格/返工/报废 + 不合格原因），录入权归独立质检员（2026-10-16，issue #5652）

质检验收此前不是「记录」—— 它只是工序库里一道可计价工序，报满即「已完成」，**没有合格判定、没有原因、没有责任**。现在新增质检记录：一条记录 = **一件成品帘**（用户 2026-10-16 逐字裁定「是按成品帘来检查的」⇒ 不逐工序、不逐工序完工检），逐条记下**检验人 / 检验时刻 / 判定（合格 · 返工 · 报废）/ 不合格原因**；判定为返工或报废时**必须填原因**（缺原因直接拒绝，不会静默存一条没有理由的判定）。录入与查看的入口挂在新的**独立质检员**岗位（`inspector`）上，报工人**只报数量**、录不了质检判定。
**与报工的关系是两套并存、互不覆盖**：报工（工人端已可报**返工 / 报废**三态，报的是**数量事实**）与质检（成品帘**判定**）各记各的；计件口径**一个字没改**（返工/报废仍不计件）。

### 商家后台抽出页头/页内容器/筛选卡片三件共享原语 + 配色收敛回暖色 token（2026-10-16，issue #7007）

用户 2026-10-16 逐字「**只有订单管理的设计是非常精美的，其他的页面没有这样的感觉**」。诊断确认
这不是审美差距而是**没有共享件**：外层早已统一（`app/(dashboard)/layout.tsx` 给所有页面套同一张
整页卡片），差距全在卡片内部 —— 全仓**没有**页面头共享件（26 处 `h1` 手写、且全写 `text-xl`
而 `TYPE_SCALE` 规定 h1 = `text-2xl` ⇒ 页面标题与区块标题同档、层级读不出来）；内层容器 15 处
只有 `border` 没有 `shadow-card`（两层视觉权重相同 ⇒ 退化成「边框套边框」）；共用的筛选区有三种
互不相同的形态，而唯一的共享件只有 2 页在用。现在抽出 **`PageHeader` / `PageCard` / `SearchPanel`**
三件原语（值全部取自既有 token，**不新造设计语言**），并把 `SearchBar` 的 `bg-gray-50` 收回 `neutral-50`。
**配色层同时收紧**：中性灰族（`gray`/`slate`/`zinc`/`stone`，本仓**没有**对应 token）**硬禁**
（修前 **8 个文件 / 104 处** ⇒ 0，多为共享件与聊天面 ⇒ 一处漂移污染多页）；冷彩族
（`blue`/`indigo`/`purple` 等，有语义歧义）进**存量台账只许缩短**（**20 个文件 / 74 处**，逐包收口）。
新增类级元守卫（判据 = `frontend/admin-web/tests/unit/warm-token-palette-guard.test.ts`：
新写的漂移当场红、修好必须删死条目）。**行为零变更**：配置键 / 公式 / 米数 / 加工费组合键
与所有 `data-testid` 锚点逐值不变（既有设计基线五条 + `tests/unit/components/**` 全量 1694 passed）。

### admin-web 发布腿不再「报绿即交付」：线上自报的构建 sha 必须等于本次部署（2026-10-16，issue #6611 / #6746）

商家控制台的发布腿此前**没有任何版本自证**（判据停在「镜像/产物存在」）⇒ 两种假绿都发生过：
① 同族的静态落地腿用 `index.html` 的字节哈希当身份判据，而它**跨版本相同**（实测应用代码变了、
sha256 前后都是 `b1f3a2ef2929ec66`）；② schedule 兜底在「该 commit 已构建过」时**秒退并报
`success`**（实测 run 38093028269 只跑 22 秒），而线上产物逐字节未变 —— **镜像存在 != 线上是它**。
现在：构建期把身份（sha / tag / builtAt）烘焙进产物，运维面多一个只读的
`GET https://merchant.migaozn.com/version.json`（与 admin-api 的 `/api/version` 同族形态）；
发布后（**push 部署腿与 schedule 兜底腿都跑**）断言「**响应体里的 sha == 本次部署的 sha**」
—— 不一致 ⇒ 具名判红；取不到 / 响应是 HTML（路径回落）⇒ **fail-closed 判「探不到」，绝不当通过**。
schedule 兜底档另显式打出「本轮未部署 ⇒ 没有发生任何交付」。**不改任何既有门禁的通过条件**。

### B 端改价/批量库存的「确认 → 执行」闭环不再卡在「模型不认自己发出的确认卡」（2026-10-16，issue #6985）

商家在确认卡上点「确认改价 / 确认执行」后，黄金策此前会回「**打字确认不算数**」并把卡片**再发一次**
—— 价格永不落库（商品级统一定价实测 7 轮零写调用、价格恒 ¥168；批量库存调整只走到 `preview`）。
根因不在门禁（同轮批量改价能被放行）而在**模型侧**：模型只看到一条长得像文本的用户消息，看不到
系统内部「消息逐字等于卡值 = 点卡回传」的判定，而 4 处涉钱口径写着绝对措辞「商家打字「确认」不算」
⇒ 模型自造第二条判据「凡文本都不算」。现在：① 点卡轮由系统注入一条上下文事实
（「顾客刚**点击**了确认卡（消息逐字等于卡值）⇒ 本轮应当调用写工具执行，不要重发卡片」）；
② 涉钱口径改写成与判据同源的「**消息逐字等于确认卡 confirmValue 才算点卡**，点卡之后必须立即执行」；
③ 门禁被拦话术从无条件的「不要再次调用 X」改成「**点卡之前**不要 / **点卡之后必须**」。
**护栏一字未动**：确认门禁、`confirmed_write_release` 的放行条件、前端点卡协议均未修改。

### 工人端 H5 新增「我的计件」页：工人能看到自己的合计金额 + 件数 + 逐笔（2026-10-16，issue #6767）

用户 2026-10-12 逐字裁定「需要给工人看」（把计件**金额**给工人看）。新端点
`GET /api/worker/piecework?month=YYYY-MM`（只读）+ H5 新页面 `/w/piecework.html`（`/w/` 页头入口
「我的计件」，受既有「工人端页面」开关控制 —— 闭词表新增 `piecework` 键，商家面标签「计件工资报表」）。
**金额聚合只有一份实现**：复用商家端计件读面同一份 `ProductionService.aggregate`，工人面只做
「按当前工人 + 期间」的过滤投影（端侧自己求和 ⇒ 判据红）。作用域只由 `X-Worker-Session-Id` 解
（请求里带 `worker_id` 不改变结果）；期间默认业务当前自然月（Asia/Shanghai），可切上月，
半开区间 `[月初, 次月初)`；`unit_price IS NULL` 的未定价行**不计入合计**但在屏上显式列出
「N 道未定价（未计入合计）」——**绝不**印 0 元。工人面恒只读（无结算 / 锁定）。

### 商家页面发货会真的建出「发货单」了，且重复提交不会发两次货（2026-10-16，issue #6983）

商家在「商品发货」页点确认发货，改前走的是「先记物流、再改订单状态」**两步**：那两步既不建发货单
（`order_shipments` 长期**全表 0 行** ⇒ 「发货单」列表永远为空、少发/错发无从核对），又**非原子**
（第一步物流写成功、第二步失败就留下「物流已写、状态未变」的部分写入），两步都不带幂等键。
现在收敛到既有的**原子发货端点**（单事务：记物流 + 流转 `shipped` + 落可查的发货单，含加工单前置守卫），
并带 `X-Client-Request-Id`：客户端超时重试**复用同一个键**，服务端同键**回放首次结果**、不重复发货；
提交失败后重试沿用同键，成功后才换新键。**顺带补齐**：发货页采集的「发货人」与
「物流类型（快递/物流专线）」以及「无需物流」这个发货方式，此前在这个端点上**没有落点**（会被静默丢掉）
—— 现在都有落点：「无需物流」允许空运单号/空承运商并照旧建发货单；非法发货方式或**拼错的字段名**
一律 422 具名报出（不再静默丢弃）。**对外契约**：老调用方（只发运单号/承运商）行为一字未改。

### 加工单「发加工 / 开工 / 完工 / 取消」与订单取消的联动不再出现自相矛盾的终态（2026-10-15，issue #6955）

同一张加工单上「发加工」与「取消」严格同时发出时，改前**两个请求都可能回成功**，而单据终态由后写者
决定 —— 而「已发加工」与「已取消」在状态机里互不可达 ⇒ 终态**必然**自相矛盾（其中一个成功是谎话）。
同族形态还有「订单取消 × 加工单发加工」并发 ⇒ 出现「**订单已取消、加工单还在产**」（订单联动的对称性
被破坏）。根因：这两条状态迁移都是「先读状态过状态机、再无条件写回」（`WHERE` 只有主键），判断与写入
不在同一条语句上 ⇒ 读判与写之间没有任何互斥。现在与入库单过账/作废（#6928）**同款**：状态迁移写进
同一条带谓词的语句（`WHERE id=? AND tenant_id=? AND deleted=0 AND status=<状态机授权的前驱>`），
按影响行数判谁抢到迁移权，抢不到的一方得到明确的 409「加工单状态不允许从 [当前态] 变更为 [目标态]，
请刷新后按当前状态重试」。**顺带**：订单的「改内容 / 改跟进状态 / 加备注」三条写路径不再整实体回写
（改前会把读到的**旧状态**一并写回、静默回滚并发的状态变更），只写自己负责的那几列。
**对外契约、字段名、状态取值与合法迁移集合一字未改。**

### 同一张入驻申请被并发审批时不再多建出租户（2026-10-15，issue #6954）

同一张 `pending` 入驻申请单被**严格同时**审批两次（手抖连点 / 两个超管同时点）时，改前两个请求都会
回 200 并**各自真的建出一个租户 + 一个管理员**（6 路并发实测建出 6 个租户、6 个管理员），随后后写覆盖
前写 ⇒ 多出来的租户成为**无主租户**（不可逆：租户与管理员已经落在库里，没人知道该删谁）。
根因：「审批权」这条写路径是**先读状态判 `pending`、再无条件写回**，而且**副作用（建租户 / 管理员 /
初始数据）排在判定之前** —— 判断、副作用与写入不在同一条语句上。现在与入库单作废（#6928）、
工序删除（#6936）**同款**：审批权与驳回权都走条件更新（`WHERE id=? AND status='pending'`）+
影响行数判定，**闸位于任何副作用之前**（拿不到闸就不建租户）；抢不到的一方得到明确的
409「该入驻申请已被审结，当前状态: <实际状态>」（附可行动建议：刷新后若显示已通过即企业已开通，
无需重复审批）。**对外契约、字段名、状态取值与正常路径的行为一字未改**：串行审批照旧成功。

### 余料「回收 / 报废」与 Agent 批量「执行 / 撤销」被并发发起时每次只生效一次（2026-10-15，issue #6960）

**余料**：同一块「可用」余料上 `POST .../remnants/{id}/recover` 被并发发起时（手抖连点 / 两个文员同时点），
改前两个请求都可能回 200 并**各记一次回收额** —— 涉钱的内部成本冲减被记了两遍；并发「回收 × 报废」
同形（两者争的是同一行的同一个「可用」态，却不互斥）。**Agent 批量**：同一个批次的
`POST .../agent/batches/{id}/execute` 被并发发起时，改前两个请求都可能回 200 并**各 apply 一轮**
（对同一批商品重复改价 / 改状态 / 改库存）；`/revert`（撤销）同形。根因同一条：这两处都是
「先读状态判可写、再无条件写回」（`WHERE` 只有主键）。现在四处与入库单过账/作废（#6928）
**同款**：状态迁移写进同一条带谓词的语句（`WHERE id=? AND tenant_id=? AND status='<当前态>'`）+
影响行数判定，抢不到的一方得到明确的 409（余料：`REMNANT_NOT_AVAILABLE`「只有可用的余料才能回收/报废」；
批次：`CONFLICT`「只有 preview 的批次可以执行 / 可撤销状态只有 done / partial」）。
**对外契约、字段名、状态取值与回收额算法一字未改**；批量「不做整体回滚、逐条报告部分失败」的既有语义
也一字未改（有意不加方法级事务）。余料回收仍不写任何批次消耗台账。

### 工序「设为不做并删除」并发点击不再重复回成功（2026-10-14，issue #6936）

同一个工序上 `DELETE /api/admin/production/operations/{id}/detach-and-delete` 被并发发起时（手抖连点 /
两个管理员同时点），改前 5 次并发有 3 次都回 200 —— 摘格与级联软删被多个请求各做一遍（终态虽然正确，
但「我摘了格、我删了它」被说了三遍；实测读数 `[200,200,200,422,422]`）。根因：「删除工序」这条写路径是
「先读已删标志、再无条件写回」，判断与写入不在同一条语句上。现在与入库单作废（#6928）**同款**：
删除权走条件更新（`WHERE id=? AND tenant_id=? AND deleted=0`）+ 影响行数判定，抢不到的一方得到明确的
409「工序已被其他请求删除（并发操作）」。**对外契约、字段名与状态取值一字未改**：已软删的工序仍是
200 幂等空操作，被路线主线/规则引用时仍是原样的 422 + details。

### 入库单「过账」与「作废」严格同时发出时不再账实不符（2026-10-14，issue #6928）

同一张草稿入库单上 `PATCH /api/admin/inbound-orders/{id}` 的 `action=post` 与 `action=cancel`
**严格同时**发出时，改前两个请求都可能回 200，而单据终态落在「已作废」——库存加过的那几米与
`stock_ledger_entries` 里的入库台账行**静默留在库里**（账实不符、无任何报错；独立复现 20 轮命中 3 轮）。
根因：「作废」这一条状态迁移走的是「先读状态判草稿、再无谓词写回」（`WHERE` 只有主键），
与「过账」的条件更新**不互斥**。现在作废与过账**同款**：状态迁移写进同一条带谓词的语句
（`WHERE id=? AND tenant_id=? AND status='draft' AND deleted=0`），抢不到的一方得到明确的
409「只有草稿可以作废 / 只有草稿可以过账」。**对外契约、字段名与状态取值一字未改。**
### 加工单信息补齐：工人端两屏 / A4 纸质加工单 / 商家端加工单面同持一份生产字段口径（2026-10-14，issue #6901）

用户 2026-10-14 逐字「加工单缺乏订单中的规格尺寸和加工信息，工人需要这些信息+商品信息来决定如何生产」
—— 三面（工人 H5 / A4 纸面 / 商家端）此前各自只下发并渲染了一部分字段，工人据以决定「怎么做」的关键信息缺失。

- **工人 H5 `/w/` 两屏**（扫后报工屏 + 机台屏一 订单详情）：新增/补齐「本部位生产信息」——商品身份
  （品名 / 货号 / 颜色 / 门幅 / 售卖方式）、规格尺寸（宽 × 高）、加工信息（部位 / 安装工艺 / 加工类型 /
  开数 / 是否定型 / 理论褶倍 / 实际褶倍 / 总褶数 / 每片褶数 / 幅数 / 用料公式 / 档位 / 特殊选项 /
  算料公式 / 是否对花 / 花距 / 面料米数 / 加工费米数）、派工（批号 / 指派米数 / 组件）。
  两屏**共用同一份标签与格式化口径**（`frontend/worker-h5/src/position-spec.mjs`），不再各写一份。
- **A4 纸质加工单**：新增**工序清单**（逐道显示名 / 应做 / 状态 —— 车间据此知道这一单要做哪几道，
  取数走既有 `GET /api/admin/production/orders/{id}/operations`，不新造端点）；数量列名不再写死单位
  （`数量` / `数量(米)`，单位随行）；商家端加工单块的屏幕明细与「复制全部」文本**同批**补货号
  （后者是发给加工方的那一份，只补屏幕会让车间照旧按老习惯做）。
- **商家端小程序「加工单详情」只读页**：按部位补商品身份 / 规格尺寸 / 加工信息 / 派工 / 部位备注。
- **后端**：工人端**两屏**（扫后报工屏 / 机台屏一 订单详情）的「部位明细键」收敛到**唯一一份键清单**
  （`PositionDetailFields.DETAIL_KEYS`，31 键），修掉「加一个字段、某一屏静默缺失」的成因；
  取值落点为订单行规格快照 `orderSpecByItemId`（补齐只存在于 `processing_info` 的商品身份键）。
  **工序读面**（`getOperations`，商家可见，供 A4 纸面与商家端取数）**有意不在这批键之列** ——
  它保持自己既有的冻结契约（数据缺即不下发该键），两面孔径互不干扰。
- **缺值口径不变**（§4.9 两条硬约束）：缺键**不渲染该行**（纸面显式 `—`）、不补默认值、不折 0；
  加工单**不印金额**（客户实证制式）。
### 工人屏词汇统一到「报」（不再混用「开工 / 领活 / 待领」）（2026-10-14，issue #6868）

工人端页面（H5 `/w/`）此前同一套动作混用了四个词：大按钮写【开工】、回执说「…都**领完了**」、
明细状态列写「已领 / 待领」——工人读到的像是两三件不同的事。现按用户 2026-10-14 逐字口径统一为：

- 一屏大按钮：**【开工】⇒【报工】**；
- 报工回执句尾：「本单/本套工序都**领完了**」⇒「…都**报完了**」；
- 无工序时的说明：「本部位推断不出**待领**工序」⇒「推断不出**待报**工序」；
- 本套工序明细状态列：「**已领 / 待领**」⇒「**已报工 / 待报工**」。

**记账口径一字未动**：扫码那一下仍是推进进度 + 记计件，`started_at` / `done_at` / `done_qty`、
计件金额、端点与请求体、幂等键、以及全部 DOM id / class 均未改 —— 本次只换工人看得见的词。

### 打印加工单前能看见「这张单还没有可扫二维码」，并可就地补一个（2026-10-14，issue #6867）

加工单纸右上角的码是**加工单级短链**（`{base}/o/{短码}`），而**旧的加工单没有短码**
（补码只发生在实例化 / 重新发码那条路径上）⇒ 商家对这些单直接点「打印加工单」时，
纸面会印出**无码占位框**与 `—`：**看起来打好了，纸却扫不了**，而页面上原先**什么都没有说**。

现在打印预览里会明确写出「这张加工单还没有可扫二维码 —— 现在打出来的纸扫不了」，
并给一个「生成二维码」按钮：点它即**就地补码**（复用既有的重新发码能力，只补缺失的码、
不换已有码、不动工序与计件），补完自动刷新 ⇒ 提示消失、纸面出现短链与短码，再打即可扫。
入口只对有生产管理权限的岗位显示；补码失败会给出可见的错误提示，可直接重试。

### 黄金策回复里的加粗不再「露星号」：汉字紧邻中文标点时的 `**` 现在真渲染成加粗（2026-10-14，issue #6910）

用户实测截图：回复里 `下单入口：后台的**「订单列表」页**，…` 的 `**` **原样上屏**，而同一条回复里
其它位置的 `**` 加粗正常。归因不在本仓自写的解析器 —— CommonMark 的左/右 flanking 规则都以
「紧邻字符是不是 Unicode 标点（P/S）」为条件，而 `「」（）《》、，。` 都是标点、中文正文里它们前面
紧跟汉字 ⇒ `的**「…」**` 判「不能开」、`**「重点」**文本` 判「不能闭」，配对不上就按字面输出
（英文 `abc**"x"**` 在 CommonMark 下同样如此）。现在交给 `react-markdown` 之前先做一次**零可见变化**
的归一化（`frontend/admin-web/src/lib/cjk-emphasis.ts`）：只在「汉字 ↔ 中文标点」相邻、且 CommonMark
判它不能开 / 不能闭的那一侧插入不可见的零宽空格，让强调配上对；**行内代码与围栏代码块逐字不动**
（从聊天里复制出去的代码不带隐形字符），本来能配对的标记一个都不动。不新增依赖。

### 「门幅」不再在同一格/同一块里印两遍（订单详情规格格 / 采购明细 / 加工单文本）（2026-10-14，issue #6893）

布艺订单几乎每单都带门幅，而屏幕上**四处**把它印了两遍（同一真值两处 = §31 P2「信息不重复」的反面；
真浏览器读图发现的）：

- 订单详情「商品信息」表的**「规格尺寸」格**：行内已印 `门幅2.8米`，下面的「工艺规格」组**又**印一行
  `门幅 2.8米` —— 且该组常常只剩这一行（看起来像个只有标题的空块）；
- 详情页「采购明细」块、加工单的**快照块**与「复制全部」文本：同构。

**口径收敛**：`craftSpecRows()` 会带出「门幅」行，散落的直调点各自重复；现在统一走
`lib/order-item-sku.ts::craftRowsWithoutDoorWidth()`（= 屏幕面/纸面共用的取值口 `orderItemSku().specRows`
的同一实现 —— 它在 issue #6869 就是这么定的：「门幅已有自己的列，同一真值印两处只是噪音」）。
**门幅本身照旧可见**（属性行 / 门幅列 / 纸面单据都在），砍掉的只是重复那一份。

### 余料台账「按商品行搜索」能搜到行了 + 订单列表「商品货号」搜索不再恒空（2026-10-14，issue #6883 / #6884）

两个都是**屏幕面读到的键与后端实际下发的键对不上**（与 #6882 同族，但得改后端契约才能修）：

- **余料台账 → 按商品行搜索**（#6883）：列表接口**不下发 `order_items.id`**（issue #2916 的副产品），
  而页面候选行的过滤是 `filter((it) => !!it.id)` ⇒ **恒空**，整条链路**搜不出任何一行**；
  更糟的是「选中之后」还要重新拉一次详情、靠「品名 + 颜色 + 规格 + 数量」把那行**猜**回来
  （后两个键详情里也没有 ⇒ 判据恒真 ⇒ **同名同量的两行会被认成同一行，余料可能挂到错行**）。
  现在：列表 DTO **加性**补发行主键 ⇒ 候选行带着**它自己的**主键；选中即用它发起匹配
  （不再二次拉详情、不再猜）。
- **订单列表 → 商品货号搜索**（#6884）：搜索栏的货号被拿去比 `order_items.product_id`（**商品主键**，
  形如 UUID）⇒ 商家输入任何货号都得到**空页**。现在先按 `products.sku_code` 子串匹配（与同块的
  「商品名称」搜索同口径）解析出商品主键，再过滤订单行；货号查不到任何商品时**如实返回空页**
  （不退化成「忽略该条件返回全部」）。

### 屏幕面不再印「读不到的字段」：发货页货号/颜色/门幅、详情「SKU/规格」改印真值（2026-10-14，issue #6882）

商家端屏幕面有六处在读**后端响应里根本不存在的键**（`productCode` / `color` / `specification` / `sku`；
`order_items` 表也没有那几列），于是：**发货页「商品货号 / 颜色 / 规格」三列恒 `-`**、
**订单详情「SKU: …」「规格: …」两行恒不渲染**、**余料页候选行的「颜色 · 规格」恒空** ——
而且该页靠这两列区分订单行 ⇒ 判据退化成「品名 + 数量」，**同名同量的两行会被认成同一行**（错行风险）。

- **取值口收敛**：屏幕面与纸面共用 `frontend/admin-web/src/lib/order-item-sku.ts`
  （本次由 `paperItemSku` 正名为 **`orderItemSku`** —— 它已不只服务纸面）。
- 发货页「规格尺寸」列改印真值**「门幅」**（`processingInfo.doorWidth`；存量形态 `2.8` / `2.8m` 归一到 `2.8米`）。
- 订单详情「SKU: …」改印「**货号**: `skuCode`」；与「门幅:」重复的那行「规格:」**退场**（同一件事实只印一处，§31 P2）。
- 余料页候选行的身份比较改用真字段（改前两侧都是 `undefined` ⇒ `undefined === undefined` **恒真**）。
- **类型面同时收紧**（这才是让同类进不来的那道闸）：`OrderItem` 删掉那四个幽灵键；列表行改用新的
  `OrderBriefItem` / `OrderBrief`（= 后端 `OrderListResponse.OrderItemBrief` —— 它**确实**有 `productCode`，
  但不含行 `id`；`orderApi.getOrders` 的返回类型一并对齐）⇒ 今后「详情行读列表字段 / 读不存在的键」
  **编译期即红**（CI job `admin-web typecheck`）。

**未修（各自单独立单）**：余料「按商品行搜索」候选恒空 —— 列表不下发 `order_items.id`（issue #6883）；
订单列表「商品货号」搜索比对的是商品 UUID ⇒ 恒返回空页（issue #6884）。

### 存量/脏数据下「实例化工序」不再 500（2026-10-14，issue #6878）

- **现象**：订单上有些部位行**点不进「实例化工序」**（接口 500）。触发条件是三条同时成立：部位行 id 非空、
  但该 id 在订单行里**查不到**（行被删 / 跨租户 / 提交 payload 陈旧 / 快照缺 `craftLineId`），
  且该加工单此时**没有套**（套号分配切片未接线或快照为空）。
- **根因**：`ProductionService` 两处把「`组键 → 套`」的查表键写成**派生值** —— `外层表.get(内层表.get(id))`。
  内层查不到时派生键为 `null`，而外层那张表在「没有套」时是**不可变空表** `Map.of()`；
  `Map.of().get(null)` 抛 `NullPointerException`（`HashMap.get(null)` 只是返 null，所以手写单测不红）。
  两处现场：`instantiate` 取套处、`ensurePartTokens` 拼部位码处（后者此前**完全没有**判空）。
- **改法**：两处都先把派生键落局部变量并判空（查不到就留空不猜，不再拿 `null` 去索引），
  ⛔ **不用** `getOrDefault(键, null)` 顶替 —— 不可变表的 `get(null)` 照样抛。
- **判据**：新增实例判据（不可变空表 + 组键查不到 + 非空部位 id ⇒ 实例化照常返回）× 2 条现场，
  外加类级守卫（真源码里**每一个**「外层表取值的实参是派生键」的站点都必须登记 + 具名判空；
  未登记 / 摘掉判空 / 换 `getOrDefault` / 判空错位 ⇒ 具名判红）。
- **不受影响**：`ensureShortCode` / `ensureQrToken` 两条码路径、既有迁移与表结构、前端，逐条未动。

### 打印单据（报价单 / 销售单 / 加工单 / 发货单）明细改印「品名 / 货号 / 颜色 / 门幅」，货运栏改用中文（2026-10-14，issue #6869）

用户逐字：「订单详情中的几种打印功能预览出现的表格内容不符合实际需要，**缺了商品 sku 的信息**。
货运 **express · 顺丰速运**，不要用英文，人家看不懂。**报价单展示部位是啥意思**，你要把打印的
报价单，销售单，加工单三个单据格式和内容重新设计，要求是符合实际」。

- **缺 SKU 的根因不是漏列，是读了一个不存在的字段**：纸面原先读 `item.productCode` / `item.color` /
  `item.specification`，而 `OrderItemResponse` 里**没有这三个键**（真字段 = `skuCode` +
  `processingInfo.colorName` / `doorWidth` / `remark`）⇒ 真单上「货号」「颜色」那几列**恒空**，
  销售单的「货号」还回落成商品名。（`order_items` 表同样没有这些列 —— 只有测试夹具自己造了它们，
  所以一直没红。）
- **列清单改后**：报价单单套 `品名 | 组件 | 货号 | 颜色 | 门幅 | 尺寸 | 数量(米) | 单价(元/米) | 小计`
  ＋ 一行「工艺：…　算料：…」（承载原「部位信息 / 部位备注」两列的内容）；
  销售单 `序号 | 品名 | 货号 | 颜色 | 门幅 | 数量 | 单位 | 单价 | 金额`；
  加工单 `品名 | 货号 | 颜色 | 门幅 | 尺寸 | 数量(米) | 组件 | 批号 | 备注`（备注 = `processingInfo.remark`）；
  发货单的「规格尺寸」列改为印真值「门幅」。
- **「部位」列退场**（用户问「报价单展示部位是啥意思」）：该列取 `processingInfo.curtainType`，而
  「部位」录入字段已按 issue #4521 移除 ⇒ 普通订单恒空，只有「只买纱帘」的行才是「纱帘」。
  现在该信息并入「工艺：…」行，**不再占一列**。
- **货运栏改用中文**：`express · 顺丰速运` → `快递 · 顺丰速运`（词表 = `lib/logistics.ts`）；
  未登记/客户自录的取值**原样回显**（不编「快递」兜底 —— 纸面是给客户的凭证）。
- **判据**：四份单据的组件测试逐格断言新列与取值（夹具改成**真 wire 形态**，读幽灵字段的旧实现必红）；
  类级元守卫 = `tests/unit_ci_workflows/test_print_media_matrix_guard.py` 判据 **C7**
  （打印单据直接读 `item.productCode` / `item.color`，或引用 `logisticsType` 而不过 `freightText()`
  ⇒ 判红；含内存注入的判别力自证）。
- **不受影响**：金额口径（仍只读服务端字段）、打印介质与打印隔离范式、缺值占位（`—` / 「未采集」）
  逐条不变。

### 小程序里工人报工页下架：报工统一走 H5（2026-10-14，issue #6868）

用户 2026-10-14 逐字：「**没有用处的页面就直接删了**，商家小程序壳保留」。

- **改后的形态（用户可见）**：微信里打开「黄金策商家助手」小程序、进工人工作台后，**不再有「扫码报工」主按钮**
  （身份卡 + 拍照入库 / 补打入库标签 / 拍照发货三张行卡**一字未动**）。工人报工统一走 **H5 `/w/`**
  （`app.migaozn.com/w/`）：扫纸上的部位码即开（微信内置浏览器直接打开 H5，**不用 web-view** ——
  依 2026-09-29 的产品形态裁定「一端双编译」），或收藏 / 直达该网址。工人工作台的主按钮
  在删页后是**死链**，故一并删除。
- **为什么删**：工人报工的**唯一实现**早已是 `frontend/worker-h5`（能力更全：工序选择器 / 机台页 / 已上线）；
  小程序里那一页（`frontend/bmini-app/src/pages/production/index/**`）是**第二份实现** ⇒ 按用户裁定整页删除。
  同批清掉它的一切指向物：页面注册、路由常量（`PRODUCTION_PAGE_ROUTE` / `REPORT_PAGE_ROUTE`）、入口台账、
  两份工人面台账（**只许缩短**）、`WASH_CODE_ACTION` 端内跳转（洗水码改为文案说清「报工面在 H5」）、
  以及只服务它的服务端封装（商家发货 / 工人发货 / 计件读面）。
- **商家小程序壳保留**：tabBar、`pages/{chat,dashboard,sessions,profile,auth}`、`pages/admin/**`、
  加工单详情（`pages/production/order-detail`）**一个字节都没删**。
- **判据（会红）**：删页后**先实测判红**（4 suites / 19 failed / 22 passed）——
  `frontend/bmini-app/tests/page-entry-reachability.test.ts`（L0/L2 入口台账）、
  `worker-surface-ledger.test.ts`（台账条目已死）、`input-center-guard.test.ts`（输入面台账）、
  `worker-action-endpoint-ledger.test.ts`（动作端点台账）、`h5-platform-api-guard.test.ts`（`scanCode` 台账条目必须活着）；
  收缩登记后全绿。工人工作台侧另有反向断言（`worker-home-page.test.tsx`：不再渲染「扫码报工」）。
- **有意保留**：`pages/worker/{login,home,inbound,reprint,shipment}` —— H5 没有等价面，且入库 / 补打 / 发货依赖
  **原生蓝牙打印**（`lpapi-ble-wx`）与「不用 web-view」的既有裁定 ⇒ 它们**不是**重复实现。

### 加工单纸上的码从「纯文本单号」变成**可扫开的稳定短链**，纸面加印人可读短码（2026-10-14，issue #6867）

现场：商家打印的 A4 纸质加工单右上角那个二维码，内容一直是**加工单号纯文本**
⇒ 用相机 / 微信扫一扫只显示一串文本、**打不开任何页面**，工人只能回报工页**手输单号**。

- **改后形态**：那张码的内容 = **加工单级稳定短链** `{服务端给的 scan_url}`（形如
  `https://app.migaozn.com/o/7K3M9QP2`）⇒ 扫开由服务端 302 落到既有的报工页
  （加工单纸是**单级**的、结构上指不出部位 ⇒ 落到「选套 → 选部位」，**绝不默认取第 1 套**）；
  码**下方加印一行人可读短码**（扫码失败 / 相机权限被拒 / 手上没有扫码工具时，手输它 = 扫码）。
- 🔴 **不再回落加工单号**：拿不到短链时纸面出「无码」占位框，**短码缺失时印 `—`** ——
  回落 = 退回「扫出来只有一串文本」的旧形态；编造 = 印出一个**扫不开也输不进**的码
  （与既有「缺码不画假码」同口径）。
- **边界**：短链与短码由服务端下发（本改动只做**打印面**消费）⇒ 读面两键尚未下发期间，
  纸面按「无码」如实呈现，**不造兜底值**。版式 / 介质（A4）**未动**（设计 §11.8 N6）。

### 加工单读面下发 `short_code` / `scan_url` 两键：纸上的短链与短码真正生效（2026-10-14，issue #6867）

上一条（打印面）只换了**纸面画什么**，而它要吃的那两个键此前**没有任何接口下发** ⇒
纸面一直停在「无码」+ 短码 `—` 的**如实占位**形态（**有意不造兜底值**）。本改动把**服务端**那一半补齐。

- **改后形态（用户可见）**：商家侧加工单读面（订单详情的加工单块 / 加工单列表）新增两个键 ——
  `short_code` = 加工单级人可读短码（8 位，如 `7K3M9QP2`）；`scan_url` = **服务端拼装**的
  纸面二维码内容 `{稳定域名}/o/{短码}`（如 `https://app.migaozn.com/o/7K3M9QP2`）。
  ⇒ 打印出来的加工单右上角那张码，从「扫出来只是一串单号文本」变成**能扫开、落到报工页**的短链。
- 🔴 **无码不编造值**：存量加工单（尚未实例化）短码为空 ⇒ 这两键**没有码** ——
  **不折成空串、绝不产出 `/o/null` 这种假码**（印出去就是扫不开也输不进的码，
  而**纸一旦打印不可回收**）。⚠️ **线上 JSON 形态（2026-10-14 订正，issue #6890）**：全局
  `spring.jackson.default-property-inclusion: non_null` ⇒ 无码时两键**缺席**（不是 `key: null`）；
  两者语义等价（消费方 `?.short_code ?? null`），前端一并按「无码」印占位（无码框 + 短码 `—`）。
- **域名只有一份来源**：`scan_url` 的 base 取自既有配置 `migao.worker.short-link-base-url`
  （与部位码 `/s/` 的 `scan_url` **同一条配置源**，缺省 `https://app.migaozn.com`）⇒
  换域名 / 改路径段都不会作废已打印的纸；代码里**不写第二份域名**。
- **撤销不废纸**：撤销加工单码 = 把 `qr_token` 置 NULL，**短码不碰** ⇒ 两键**不因撤销变 `null`**
  （纸仍可辨识；`/o/{短码}` 见 token 为空 ⇒ 410 Gone，由公开入口那一包承担）。
- **零新增查询**：两键由该读面**既有**查询已带回的加工单行直接映射（`short_code` 同表列）
  ⇒ 不为它们多查一次库。
- **判据（会红）**：`backend/admin-api/src/test/java/com/migao/admin/service/ProcessingOrderReadFaceShortCodeTest.java`
  （13 条）—— ① 有码 ⇒ 两键逐值正确 + **冻结键名是 snake_case** + 列表/详情同源 + 换 base 跟着换且
  不产出 `//`；② 无码 ⇒ 两键**恒在且为 `null`**（三条负控**实跑红证**：去掉判空 ⇒ 实测产出
  `https://app.migaozn.com/o/null`；折成 `""` ⇒ `short_code` 实测为空串；键被省掉 ⇒ raw JSON 里键缺失）；
  ③ **零新增查询**（既有两次读各一次、`selectByShortCode` 0 次）；④ 租户隔离（跨租户 404 且不下发短码）。
  既有加工单读面判据（`ProcessingOrderServiceTest` 的 list/getDetail 族）同批回归绿。

### 工人端统一口径：扫码页/工作台主按钮写「扫码报工」，回执写「已报工」（2026-10-14，issue #6868）

用户 2026-10-14 逐字：「**扫码领活改成扫码报工**，小程序和 H5 未来都是一套产品，不要单独区分开」。

- **改后的口径**：H5 扫码页标题与登录页标题 = **扫码报工 / 工人报工**；小程序工人工作台常驻主按钮 = **扫码报工**；
  报工成功回执 = **已报工 · 下一道：X**（`set_completed` 时 = **已报工 · 本套/本单工序都领完了 🎉**）；
  副标题同批改口径「扫一次码 = **报一道工序**（先报工再生产，做完不用再扫）」。
- **两端同批改**（下架前同一个产品不能两种说法）：`frontend/worker-h5/src/render.mjs` 与
  `frontend/bmini-app/src/pages/worker/home/index.tsx` 逐字同口径；另含报工页提交中文案「领活中…」⇒「报工中…」、
  本套做满的告知「本套工序都被领走」⇒**「本套工序都已报工」**（H5 主屏两处 + 机台页
  `frontend/worker-h5/src/machine.mjs` + 小程序报工页「…，无需再领」⇒「…，无需再报」）。
- **记账口径一字未动**（issue #4967 的裁定）：扫码仍即时记账（`started_at` 落笔、`done_at` 语义）——
  本单**纯文案**，端点 / 字段名 / 内部标识 / 权限全部未改；报工**动作按钮【开工】一字不动**（见下）。
- **判据（会红）**：`frontend/bmini-app/tests/worker-scan-report-copy-same-source.test.ts`
  （三个工人面的标题 / 副标题 / 回执逐字 + 代码面零 `领活` / `领走` + 四条注入式红证；标注为**过渡期守卫**，
  工人面重复实现下架时同步收缩）+ 既有断言同批改钉
  （`frontend/worker-h5/tests/worker-h5-operation-display.test.mjs` / `worker-h5-page.test.mjs` /
  `worker-h5-scan-complete.test.mjs` / `frontend/bmini-app/tests/worker-home-page.test.tsx` /
  `profile-page.test.tsx` / `production-scan-complete.test.tsx`）。
- **有意不改（边界）**：报工**动作**按钮【开工】保留（它是 issue #4967 的语义裁定「不是完工」，
  且被 `.github/cases/bmini.yml` 的 BM-006 逐字冻结）；回执句尾「…工序都领完了 🎉」与本套明细状态列
  「待领 / 已领」保留（`领完了` / `待领` 说的是**状态**不是入口命名，属另一刀）。

### 已登录工人扫部位码落地即解析：不再停在「输码」空态（2026-10-14，issue #6866）

现场：工人**已登录**（工人会话闲置默认 30 天 ⇒ 已登录是常态）时扫加工单部位码
（`/s/<短码>` → 服务端 302 → `/w/?t=<token>`），页面**不解析 URL 里的码**，停在
「输码（短码 / 加工单号 / 订单号）」空态 ⇒ 读作「扫了还要再输一遍单号」，与设计
（`docs/design/worker-h5-scan-and-report.md` §0.2「一次扫码 = 1 步」）相反。

- **根因**：唯一消费 URL 里码的地方是**登录成功**那一支（`wh5-login` 处理器 → `doScan`），
  而 `boot()` 在**已有 session** 时只拉 `current-worker` + `/me`，从不读 `?t=` ⇒ 两条路只差
  「这次是不是刚登录」。
- **修后形态**：会话就绪（`boot()` 里 `refreshPages()` 之后）**自动解析一次** URL 里的码
  （`GET /api/worker/production/scan?token=<码>`）并直接渲染解析结果。**只在装载时一次**：
  不挂 `visibilitychange` / 定时器（那是 `checkAlive` 的后台对账面，叠上去就是 #6642 的请求风暴形态）；
  **只读**：写路（`POST /production/scan/complete`）仍只在工人点【完成】时发生。
- **没有码 ⇒ 行为一字不变**：`/w/` 不带 `?t=` 仍是输码空态；`?page=cut_calc` 设备级预设门控照旧
  （未登录不换页、已登录按预设换页且不再解析码）；解析失败落到既有错误面（服务端点名的原因逐字上屏）。

### 工人拍照入库 / 拍照发货不再恒报「照片上传失败」（2026-10-14，issue #6864）

线上实测（工人端 H5 `/b/`）：每次上传都被判失败，而**服务端每次都成功了** ——
nginx 对 `POST /api/worker/inbound/upload` 全回 200，admin-api 同时刻逐条打
「[工人入库] 照片已上传: count=1, storage=oss」，照片早已落 OSS。屏幕那句
「照片上传失败，请重试」是**端侧读错回执形状**后的兜底文案。

- **根因**：服务端 `WorkerInboundUploadController#upload` 回的是
  `ApiResponse<List<UploadedFileInfo>>` —— `data` 是**数组**；端侧 `uploadInboundPhoto` 按**对象**读
  `data.url` ⇒ 恒 `undefined` ⇒ 每次上传都落进失败分支（`ApiResponse` 又没有 `message` 字段，
  于是取到兜底文案）。自拍照入库 P3（#5052，2026-09-27）引入端侧消费以来**从未成功过**。
- **改后**：端侧在**服务层一处**把回执归一成单张（一次只传一张 ⇒ 取第 0 张），
  两个消费方（拍照入库 / 拍照发货）不再各判一次形状；**空数组不静默成功**；传输层失败与非 JSON
  响应的既有分诊不变。
- **判据**：`frontend/bmini-app/tests/worker-inbound-upload-receipt.test.ts`（喂服务端**逐字**回执形状）
  + `frontend/bmini-app/tests/inbound-api-contract.test.ts` 判据 **C6**（类级守卫：端点 `ApiResponse<T>`
  的 `T` 是容器时端侧必须有归一化；同族其余 5 个端点为对象 —— 两侧任改一边 ⇒ 红）。
- **不受影响**：服务端契约不动（`List` 与「一次 1~3 张」的设计一致，后端用例已钉住）。

### 「算料口径」域改成行式紧凑：输入框不再整列拉满，行内不再逐项标「默认」（2026-10-13，issue #6857）

用户看到 #6825 交付的形态后逐字：「输入框也太长了吧？如此糟糕的设计」为原话大意；本单逐字裁定为
「不要每行都写个默认，太丑了」+ 方案 B（控件紧跟名称）。

- **病灶**：搬运写面时沿用了**只读时代**的参数卡片（名称 / 提示 / 影响三段 + 右列只读值），
  可编辑输入只能**另起一行**，而 `inputCls` 带 `w-full` ⇒ 两位小数（`0.25`）被拉满整列
  （**真机几何探针实测 748px**；整页 3475px）。仓里**早有定宽基准**（余料尺寸域的 `w-40` / `w-28`），
  本单是把版式对齐回基准。
- **改后形态**：控件**与名称同一行**（`名称 [ 0.25 ]`），提示与「改它会怎样」降为一行小字，
  行间细分割线、**不再用卡片**；所有数值输入定宽 `w-28`（**实测 112px**）+ 数字右对齐
  （`boundedInputCls`；档位表 显示名 `w-40`=160px、备用公式 `w-64`=256px）。
- **默认态不再逐项标**：`param-unset-*` / `param-is-default-*` / `param-changed-*` 三条一并退场
  （域级信号已由顶部横幅 + 标题下口径徽标承担，§31 P2）；替代能力 = 新增 **「恢复为默认值」**
  按钮（把**整份** `defaults` 写回草稿，含档位 / 拼色 / 备用公式；`defaults_source !== 'engine'`
  ⇒ 禁用并说明；**不自动保存**，仍要点「保存」）。
- **判据**：`CalcCaliberPanel.test.tsx` 判据 8（同行 / 定宽 / 行内无徽标 / 恢复默认不自动保存）+
  `lib/domain-write-surface.test.tsx` 判据 5（**类级守护**：本域每个输入/下拉都必须带定宽 token、
  不得 `w-full`；`boundedInputCls` 的替换必须真的生效 ⇒ 防静默退化成整列宽）+ 真机几何探针
  （before 748px → after 112px）与截图。
- **不受影响**：阈值试算块与下单页按用户裁定**不动**；本单只动算料口径域
  （旧参数总览页 `TenantParamsPanel` 已由 #6848 整体退场，与本单无交集）。

### 工人工作台按「菜单」重排：身份条 + 唯一主按钮「扫码领活」+ 行卡（2026-10-13，issue #6858）

用户 2026-10-13 逐字：「这版本的**菜单主页**不太符合我们整体样式设计，为什么搞成纯白色背景了？」
+「工人登录后的页面菜单很少，通常只能看到 1-4 个菜单」。

- **根因**：这一页还停在「三行白卡」的老结构（#6760 补了卡片边界、#6847 补了页面底色，**结构没动**），
  而 2026-10-12 已裁定的菜单设计（`docs/design/worker-home-menu.md`）**一直没落码**（#6764 停在「待派」）。
- **修后（用户选定的 V1「大卡列表」）**：**身份条**（姓名 + 工号 + 本机登录中 + 「退出」）+ **唯一主按钮
  「扫码领活」**（蓝色实心大卡 + 一句「扫一次码 = 把这道活领走」）+ **行卡**（拍照入库 / 补打入库标签 /
  拍照发货，每条 = 彩色左条 + 标题 + 一句「拿它干什么」）。取值只用既有设计 token，**不新增颜色**。
- **为什么 V1**：工人实际只有 1~4 条 ⇒ 宫格会出现「2+1」孤儿格、分组会出现「标题底下孤零零一张卡」；
  行卡对 1~4 条都成立，主按钮永远落在第一屏。
- **行为一字未改**：身份仍读服务端 `fetchCurrentWorker()`；四条入口仍走 `gaps.ts` 的路由常量；
  「退出」仍是 `workerLogout()`（服务端留 `end_reason=logout` 痕）+ 清本机 + 回登录页的工人入口。
- **有意不做（边界）**：不加渐变页头（那是工人端「任务页」的外壳，不是「菜单主页」的语言）；
  菜单仍硬编码在端侧（服务端 `pages` 驱动 = #6764 的第二批）；观感终判属人（§31.4）。

### 下单页「去定价」入口的文案与后端提示对齐：统一写「企业基础设置 → 加工费组合」（2026-10-13，issue #6853）

商家在**下单页**看到未定价告警时，页内那个「去定价」入口此前只写「加工费组合」，
而后端下发的提示写的是**完整坐标**「企业基础设置 → 加工费组合」——同一件事两种写法。

- **改后**：页内入口的可见文案带**完整坐标**（与后端提示逐字一致），商家在两处看到的是**同一个地方**；
  跳转落点不变（仍是那条**仍解析**的兼容路径，直达合并页的「加工费组合」tab）。
- **判据**：新增跨包同源判据（用例 **OR-065**）—— 前端文案必须**逐字包含后端下发的域指针**、
  落点现取自重定向页，改坏任一侧即红；另加**类级守卫**（用例 **MC-098**）：把「消费者 ⇄ 后端下发面」
  搬到 Python 腿判，**删锚点也红**（此前只有前端腿会红，而那条腿不在 main 的 push 腿里 ⇒ 合并后才炸）。
### 商家后台文案里的页面坐标改指现存页面：不再把人指去「工艺配置 / 加工项管理 / 参数总览」（2026-10-13，issue #6826）

「加工项管理」「工艺配置」两个菜单项与「参数总览」一级项已由 #6580 撤掉（功能体并入
**企业基础设置**页内的配置域），但**前端上屏文案**仍逐字写着旧页名 —— 商家照着提示去点，
**找不到那个页面**。本批把 5 处上屏字面量按**动作**改指现存域（不是 1:1 换名）：

- 注册页「其他行业」提示：建工序 / 维护单价 ⇒ **企业基础设置 → 工序与部位单价**；建路线 ⇒ **企业基础设置 → 工艺路线**；
- 下单页工艺规格的档位说明与「算料配置未加载」提示 ⇒ **企业基础设置 → 算料口径**；
- 计件未定价提示的按钮 ⇒ **去定价（企业基础设置 → 工序与部位单价）**；
- 加工单生产页的「路线缺失」补救说明 ⇒ 建路线 / 新增工序各指对应的两个域；
- 用料公式说明里的「要改去哪改」链接文案 ⇒ **企业基础设置 → 算料口径**（`href` 仍是旧路径，属机器跳转，保留）。

同时删掉一处**死代码**：`TenantParamsPanel`（`<h2>参数总览</h2>`，已无任何生产渲染点，唯一消费者是它自己的测试）。

- **类级固化**：`frontend/admin-web/scripts/user-copy-scan.mjs` 新增规则 **R12「已移除的页面名」**
  —— 上屏字面量里出现**已移除集合**里的页面名即红。集合**现取**（`src/config/menu.ts` 菜单名
  ∪ `src/lib/config-center-domains.ts` 域 label，不硬编码目标名），豁免台账 3 条具名**只许缩短**。
  判据 = `frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts`（含注入式红证）。

### 工人工作台整页补上页面底色：白卡片落灰底、不再「白压白」（2026-10-13，issue #6847）

`/b/` 工人工作台登录后，#6760 让卡片看得见了（补了描边 / 阴影），但**整页仍是白的** ——
白卡落在 Taro H5 恒白的 `.taro_page` 上，只能靠阴影勉强分辨（用户 2026-10-13 真机截图问
「这就是最终样式？」，并授权我裁定是否改）。

- **口径**：本仓「有卡片的页面」一律自带灰底（`dashboard` / `chat` / `profile` / `production` /
  `sessions-detail` 的页面根都声明 `background: #f5f7fa`；工人端另三页走共享 `.admin-surface` 同款）
  —— 工人工作台是**唯一**没跟上的那个（`src/pages/**/index.scss` 全量扫描可复算，判据 8）。
- **修后**：`.worker-home` 补 `min-height: 100vh` + `background: #f5f7fa`（与 `dashboard` 同写法；
  内容不足一屏时底色也铺满）。字号 / 类名 / 文案 / 跳转与接口一字未动；#6760 补的卡片边界**保留**。
- **有意不做（边界）**：**不动** `app.scss` / 全局 `.taro_page` —— 那会改**全站**底色（15+ 屏读图验收），
  而已经自带底色的页面白拿不到收益。
- **类级固化**：`frontend/bmini-app/tests/worker-card-contrast-guard.test.ts` 扩到判据 8~11 ——
  「声明了白底卡片的页面，其**页面根**必须声明非白底色」+ 具名回归 + 内存变异红证
  （摘掉底色 / 写成白 / 只写进注释 ⇒ 各自判红）+ fail-closed；台账
  `frontend/bmini-app/tests/worker-card-contrast-ledger.json` 新增 `white_card_pages_without_surface`
  （**现为空 = 真值**，只许缩短）。

### 黄金策解释「算料口径」时不再说已撤掉的页面名（2026-10-13，issue #6842）

B 端助手（黄金策）回答「算料口径是怎么算的」时，会把**来源名**逐字上屏（如「依据：算料口径与术语说明」）。
其中一条来源名里带着**已撤销的页面坐标**「工艺配置页」（issue #6580 已把「工艺配置」入口并进
企业基础设置的配置域）⇒ 商家按它去找**找不到那个页面**。

- **修后**：来源名改指**当前域名**（「算料口径与术语说明（算料口径 · 算料配置）」），
  功能名与口径内容一字未动；助手把商家指去的是**今天真的能打开**的地方。
- **类级固化**：新增判据 —— 真值源登记表的**上屏字段**（`label` / `citation`）里出现的页面名
  必须是**当前存在**的名字（真值源**现取** `frontend/admin-web/src/config/menu.ts` 的菜单名
  ∪ `frontend/admin-web/src/lib/config-center-domains.ts` 的 **`CONFIG_ZONES` 区名 ∪ `CONFIG_DOMAINS` 域名**，**不硬编码**）；
  带注入式红证（把旧名塞回 `label` ⇒ 当场判红并具名）与「只往注释 / docstring 里塞旧名 ⇒ 不红」的对照读数。
- **未固化（照实登记）**：该判据只认**显式引用形态**（引用号 / 以「页」收尾的补充括号）——
  裸写的旧页名判不了；也**判不了**「这句话是否有用 / 是不是假出口」，更**判不了**注释里的旧名
  （那正是它有意排除的面）。

### 车间现场端页头按钮不再折行：「切换」「登出」保持单行（2026-10-13，issue #6763）

`app.migaozn.com/w/`（工人报工页）**登录后**，页头两个按钮的文字被拆成两行（「切 / 换」「登 / 出」）
—— 360 / 390 / 430 三个视口全现。

- **病根**：页头是 flex 行（`.wh5-header`），而 `.wh5-ghost` 走浏览器默认的 `flex: 0 1 auto`（**可收缩**）
  —— 工人姓名一长（`当前工人：<名字>（工号 X）`，它是 `flex: 1 1 auto`），两个按钮被压到 50~55px，
  小于内容宽度（2 字 × 15px + 左右 `padding` 14px×2 = 58px）⇒ 浏览器在字符间断行。
  **不是「少写了一条样式」，是「没有谁显式声明这块空间怎么分」**：换个更长的名字、或再加一个按钮，
  同一个缺陷就能再来一次。
- **修后**：`.wh5-ghost` 显式声明 `flex: 0 0 auto` + `white-space: nowrap` ——
  页头里**被压缩的是名字，不是按钮**。字号 / 类名 / 文案 / 跳转与接口一字未动；按钮触控目标仍 ≥44px。
- **类级固化**：新增判据 `frontend/worker-h5/tests/worker-h5-6763-header-nowrap.test.mjs` ——
  页头的**每个直接子元素**（tag + class 从 `src/render.mjs` 的页头模板**现取**，不写死清单）
  必须**显式声明伸缩性**（`flex` / `flex-shrink` / `flex-grow` / `flex-basis`），
  其中的 `<button>` 还必须 `white-space: nowrap` 且不可收缩；另带内存变异红证
  （抽掉 flex / 抽掉 nowrap / 新增未声明的页头按钮 ⇒ 各自判红）与「注释里写 flex 不算声明」
  「改非页头类不改变判定」两条对照读数。
- **几何读数**：真实浏览器里「文字到底几行」由 `scripts/probe-worker-h5-touch.mjs` 出
  （本机 Chrome + CDP，360/390/430 三视口读 `Range.getClientRects()` 的**行盒数**）——
  ⚠️ 高度与 `scrollWidth` **都不是**判别量（`min-height: 44px` 会把两行包住；折行也没有横向溢出）。

### 服务端未定价 / 未配置提示不再把商家指向已撤掉的页面：一律改指「企业基础设置 → <域>」（2026-10-13，issue #6839）

`#6580` 撤掉「加工项管理」「工艺配置」两个菜单项、配置面收口进「企业基础设置」页内的配置域后，
**admin-api 下发的文案**仍逐字写着旧页面名 —— 商家照着提示去点，**找不到那个页面**。

- **改指真域（10 处 / 6 个服务）**：「加工费管理」⇒「企业基础设置 → 加工费组合」；
  「加工项管理」⇒「企业基础设置 → 加工项与分类」；「工艺配置 → 工艺路线」⇒「企业基础设置 → 工艺路线」；
  部位价目矩阵那两处（未定价补价提示 + 计件未定价提示）⇒「企业基础设置 → 工序与部位单价」
  （**矩阵格确在该域**，不是「工艺路线」域）；顺带删掉已失效的旧路径串 `/production/routings`。
- **两处「假出口」改写动作（不是换个页面名）**：① craft 触发值那条原文「请先在「工艺词表」建这个工艺」——
  该页与写能力**都不存在**（商家面无工艺维护入口）⇒ 改成说清**真边界**（触发值只能取自本店**已有的活跃工艺**，
  换一个已有的，或联系服务方新增）；②「缺工艺」那条不再指向已撤的菜单，保留真出路「下单时给出工艺」。
- **能力名 3 处有意不改**：「查看生产看板/加工项/工艺配置/计件」这类是**岗位职责的显示名**，不是坐标
  ⇒ 改成「企业基础设置 → …」会把能力名读成导航路径（重启条件：若统一岗位命名，只允许**同名收口**）。
- **类级固化**：#6827 的服务端文案守卫台账由 **12 条 / 13 处 ⇒ 3 条 / 3 处**（只剩上面那 3 条能力名），
  新增实例判据 `tests/unit_ci_workflows/test_removed_page_pointer_targets.py`（用例 **MC-097**）：
  逐域**正控**（四个域 label 各被对应服务读到，指错域也红）+ 假出口改写 + 能力名负控 + 注入式红证。
- **顺带销掉 6 处存量「内部端点」泄漏**（§31 P3 不摆内部标识）：`ProcessingOrderService` 的 4 处 +
  `ProductionRoutingCommandService` / `ProcessingFeeCombinationCommandService` 各若干 ——
  商家提示里原先挂着「查看入口 `GET /api/admin/...`」，现在**只删这些从句、不指路**（它们是内部标识，商家读不懂也点不了）。
  仍剩 9 条同类存量按**只许缩短台账**登记（跟踪 issue #6841），并落类级判据（未登记即红 / 幽灵条目即红 / 条数 == 冻结基线）。

### 工人工作台（`/b/` 登录后那一页）的卡片重新看得见：白卡片补可见边界（2026-10-12，issue #6760）

工人端 H5（`app.migaozn.com/b/`）**登录页有样式、登录后「像没样式」**：屏上只剩白底上一堆裸文本。

- **病根（线上 390×844 逐值读数）**：工人工作台是 `frontend/bmini-app/src/pages/**` 里**唯一**
  整页不带自己底色的页面，而 Taro H5 运行时注入的页面容器 `.taro_page` 恒为 `#fff`
  ⇒ 卡片那点「`background:#fff` + `border-radius`」与页面底色**逐值相同**、零边框零阴影
  ⇒ **形状整个消失**（其余页面的根类都自带 `background:#f5f7fa`，白卡落灰底上因此看得见）。
- **修后**：工人工作台的身份卡 / 三条功能入口 / 未登录引导块各补**可见边界**，
  口径**复用**本仓既有卡片 token（`src/styles/admin-surfaces.scss` 的 `.admin-card` 阴影色
  `rgba(10,37,64,0.06)`）：卡片与引导块用浅阴影，入口行用**细描边 + 更浅的阴影**（常驻面克制）。
  字号、类名、文案、跳转与接口一字未动。
- **类级固化**：新增判据 `frontend/bmini-app/tests/worker-card-contrast-guard.test.ts` ——
  扫 `src/pages/**/*.scss`（先剥注释）里**卡片形态**的类（`*__card` / `*-card` / `*__entry` / `*__gate`），
  每个类必须声明**描边或阴影**（`border-radius` **不算**：白卡上的圆角在白底页容器里根本不可见）；
  未登记即红、台账只许缩短、结构坏掉 fail-closed，另带内存变异红证与「只改注释不改变判定」的对照读数。
  存量两条（商家看板 `metric-card` / 加工单详情 `order-detail__card`）作为**具名例外**登记在
  `frontend/bmini-app/tests/worker-card-contrast-ledger.json`，各带理由与**重启条件**。
- **有意不做（边界）**：**不动**全局 `.taro_page` / `app.scss` 的底色 —— 那会改**全站**底色、
  需要全站读图验收，本单只补「卡片自身可见」这一半。
### 工人端「出现哪几页」只剩工人档案这一层：设置里的「工人端页面」整页退场（2026-10-13，issue #6828）

工人端菜单原先有**两个配置面**：企业级「设置 → 工人端页面」（整厂开关）与工人档案上的**逐人**收窄
（2026-10-13 落地的 #6788），实际下发 = 两者求交。用户 2026-10-13 裁定「一步到位移除」：企业级那一层
**整层退场**，页面集只由每位工人档案上的收窄决定。

- **改后形态**：工人端菜单 = 该工人在**工人档案**里被勾选的页面；档案上不勾（默认）⇒ **全部页面**
  （报工 / 订单 / 裁高计算器 / 发货）。配置入口只剩「员工管理 → 工人档案」，逐人勾选。
- **设置页少一页**：`设置 → 工人端页面` 不再存在（旧收藏链接 `?tab=workerPages` 与 `?domain=worker-pages` 都会送到「员工管理」，
  不落空白、也不被静默送到别的域）。原先那一页说的「关掉某页 ≠ 挡住接口」仍然成立，且现在**无处可误解**。
- **能力变化（照实登记）**：没有「一次性把某一页对全厂关掉」的动作了 —— 想全厂关 ⇒ 逐个工人收窄，
  且**新建工人默认拿到全部页面**；已经配过「关掉某页」的企业，**那一页会回来**（不可逆，用户已裁定接受）。
- **授权面一字未动**：工人 session 的 `permissions` 恒为 `[]`、`/api/admin/**` 对工人仍 403；
  页面键**不是**权限码，语义仍是**菜单/入口显隐**。
- 判据：`tests/unit_ci_workflows/test_worker_page_layer_removed.py`（类级元守卫：已退场的符号 / 端点 /
  表 / 设置页域任一复活即具名判红）、`backend/admin-api/src/test/java/com/migao/admin/worker/WorkerPagesTest.java`、
  `backend/admin-api/src/test/java/com/migao/admin/controller/WorkerProfileControllerTest.java`、
  `backend/admin-api/src/test/java/com/migao/admin/controller/WorkerPageCatalogControllerTest.java`、
  `frontend/admin-web/tests/unit/components/WorkerProfilesPanel.test.tsx`。
- 数据迁移：`V154__drop_worker_page_configs.sql`（DROP 表 `worker_page_configs`，带可执行回滚段）。

### 余料尺寸的未配置提示改指「企业基础设置 → 余料尺寸」，「小件（工序名）」改工序库下拉辅助（2026-10-13，issue #6827）

「参数总览」一级项已由 issue #6580 撤掉、配置面收口进「企业基础设置」（`/settings`）页内的配置域，
但**服务端下发的文案**仍逐字写着旧页面名 ⇒ 商家照着提示去点，**找不到那个页面**。

- **文案**：小件尺寸未配置时的提示（`NOTICE_SPECS_UNCONFIGURED`）与「未配置该小件」的 422 拒绝理由
  都改指 **「企业基础设置 → 余料尺寸」**（域 label 真值源 = `frontend/admin-web/src/lib/config-center-domains.ts`
  的 `remnant-sizes`）；该域读失败时的可行动话术由「没有「工艺配置」权限」改指**权限显示名**
  「**加工管理**」+ 去哪配（「岗位权限」）——「工艺配置」页已撤掉，且权限名不该指页面。
- **交互**：「小件（工序名）」由纯自由文本改成**下拉辅助**（原生 `input[list]` + `datalist`）——
  选项来自**既有工序库读面**（`GET /api/admin/production/operations-catalog`，`production:view`），
  取工序名、保序去重；仍可逐字输入，**目录读不到时静默退化为纯文本**（不新增错误条、不降级）。
  服务端按工序名**逐字**校验 ⇒ 这条下拉辅助消灭的是「打错一个字、这一行永远匹配不上」。
- 不改任何算料 / 余料口径，不改权限码，不新增后端端点。同类陈旧指针的其余收敛见 #6826（跟踪单）。

### 「算料口径」配置域就地可改：算料配置只有一个写面，工艺配置页的「算料配置」tab 退役（2026-10-13，issue #6825）

「企业基础设置」的「算料口径」域对这些参数此前**只有读面**：**8 个标量 / 工艺档位表 / 拼色每折吃布表**
都只能看不能改；域内**唯一能改的是「备用用料公式」这一个键**（原 `CalcFormulaPanel` 的
`craft-calc-config-default_formula` 下拉 + `craft-calc-config-save` 保存按钮），而 **8 个标量等真正的算料口径**
只在工艺配置页 `/production/routings` 的「算料配置」tab 里 —— 那个菜单项已在 #6580 删除
（#6585 又摘掉「去算料配置」外链）⇒ **商家从任何导航都到不了这些参数**。

- **改后形态**：「算料口径」域**就地可改** —— 8 个标量（高级项默认收起）、工艺档位表（档位显示名与
  满度**逐行可改**）、拼色每折吃布表、备用公式下拉，底部**一个**「保存配置」按钮；术语与口径说明、
  阈值试算与参数同屏（不丢功能）。
- **保存语义**：保存发**整份配置（全量 11 键）**（后端是整份替换，缺键会被静默回默认值）；
  保存成功 ⇒ 口径徽标变「已保存为您的配置」+ 成功回执；后端拒绝（422）⇒ **逐条**列出不合法之处，
  且**改动不会被回滚、也不会谎报已保存**。
- **工艺配置页**：tab 由三个收敛为两个（「工序管理」「裁高配置」），就绪度第 ④ 步「去处理」改为
  **跳转到「算料口径」域**（不是页内切 tab、也不留死按钮）；旧深链 `/production/routings?tab=calc`
  自动跳到新写面（不 404、不落空白）。
- 判据：`frontend/admin-web/tests/unit/components/CalcCaliberPanel.test.tsx`（就地可改 / 全量键 /
  422 逐条理由不回滚 / 读失败只留一处失败信号）；`frontend/admin-web/tests/unit/pages/routings-calc-tab-redirect.test.tsx`
  （旧深链重定向恰好一次 + 其余形态不跳）；类级元守卫
  `frontend/admin-web/tests/unit/lib/domain-write-surface.test.tsx` + 台账
  `frontend/admin-web/tests/unit/lib/domain-write-surface-ledger.ts`（**每个配置域都必须有可交互写面 +
  本域写出口**，两者成对出现 —— 只留试算框那种「有输入框、没保存」的形态当场红；台账未登记即抛错）。

### 库存台账的「变更前库存」记录精确值：小数库存下 delta 重新等于本次实际变更量（2026-10-13，issue #6816）

库存流水（台账）的「变更前库存」原先被**向上取整到整数**：入库/扣减那条 SQL 取变更前读数时套了
`CEIL(...)`（`CEIL(stock - 数量)` / `CEIL(stock + 数量)`）。而库存列自 V115（issue #5063）起已是
`NUMERIC(12,1)`（0.1 米粒度，本来就带小数）⇒ 只要库存带小数，「变更前」就偏大（最多 +0.9），
`delta = 变更后 − 变更前` 随之偏小 —— 台账不再是「这次到底变了多少」。真库实证（租户 25 /
SKU `MG-JGM-280-14`）：库存 67.2 米入库 1.0 米，台账记成 `68.0 → 68.2 / delta 0.2`（应为
`67.2 → 68.2 / delta 1.0`）；接着入库 67.2 米又记成 `69.0 → 135.4 / delta 66.4`（应为 67.2）。
相邻两行也因此不首尾相接（上一行 after 68.2 ≠ 下一行 before 69.0）。

- **改后形态**：台账的「变更前/后库存」一律记**精确值**，`delta` 等于本次实际变更量，
  相邻两行首尾相接（链式可对账）；库存总数、`delta` 的既有语义（仍是「变更后 − 变更前」）
  与整数/零起点路径的读数**零变化**（0 → 67.2 的首次入库照旧记 `before 0.0 / delta 67.2`）。
- **存量数据不回填**：台账是 append-only 事实账；本次只改**此后新写入**的行的读数口径，
  已经写进去的历史行（含上述三条**证据单** RK-20261013-0001/0002/0003）**原样保留、不回填**。
- 判据：真库 `backend/admin-api/src/test/java/com/migao/admin/service/LedgerBeforeQuantityPrecisionRealDbTest.java`
  （小数入库/扣减 before 精确 + 链式相接 + 零起点正对照）；类级元守卫
  `backend/admin-api/src/test/java/com/migao/admin/service/LedgerBeforeQuantityRoundingMetaGuardTest.java`
  （`ProductSkuMapper` 的库存 `RETURNING` 再出现 `CEIL(`/`FLOOR(`/`ROUND(` 即红，未登记即红、登记台账只许缩短）。
### 工人拍照入库：入库单上「数量」= 卷数（默认 1）、「卷长」= 每卷米数（2026-10-13，issue #6812）

工人拍一卷布入库时，原先把识别到的米数直接当**数量**提交 ⇒ 入库单上是「数量 67.2 / 卷长 -」，
而工人心里那笔账是「**1 卷**，每卷 **67.2 米**」。

- 工人端「数量」改为**卷数**（默认 **1**）、新增「卷长（米/卷）」（识别到的米数预填进去）；
  服务端按 **入库米数 = 卷数 × 卷长** 加库存、写批次与台账（成本/均价同样按米数算）。
- 这类单据的来源由**服务端强制**为 `photo`（V153 放宽来源取值约束）；请求体里写 `source=photo`
  仍按「不支持的来源」拒绝 ⇒ 单位口径不可被客户端伪造。
- 商家端手工入库 / 期初建账 / 存量单据**逐字不变**：那些单的「数量」仍是米数、「卷长」仍是仅记录列。
- fail-closed：卷数非正整数、缺卷长、「卷数 × 卷长」不是 0.1 米的整数倍 ⇒ 明确拒绝，不静默取整。

### 售后详情页不再整页「白交互」：日期块不再落在 `<p>` 里（2026-10-13，issue #6799）

售后详情页（`/after-sales/[id]`）的浏览器控制台原先持续报
`In HTML, <div> cannot be a descendant of <p>`，React 因此判定**整页 hydration 失败** ——
页面看着正常（就是服务端渲染出来的样子），但**后续交互走的是没接上 React 的静态 DOM**，
且每次打开都在控制台留两条错误。

- **原因**：两处「创建时间 / 处理截止时间」的容器是 `<p>`，而里面挂的日期组件
  （两行 `YYYY-MM-DD` + `HH:mm`）根节点是 `<div>`；`<p>` 只允许短语内容，浏览器解析时会把
  `<p>` 就地闭合 ⇒ 服务端 HTML 与 React 树的形状对不上。
- **改法**：两处容器换成 `<div>`（样式类名逐字保留，版式无变化 —— 截图对照见 PR）。
  没有把日期组件改成内联元素：它两行的排版依赖块级子元素，改内联会动版式。
- **同类不再进得来**：新增「块级元素落在 `<p>` 里」的类级守卫（字面 JSX 嵌套扫描 +
  运行期组件台账，双向对齐、新组件未登记即红）；`performance.measure` 加区间守卫
  （负区间不再把页面打成错误）。**已知 console 错误台账已清空**（登记的正是这两条）。

### 工人端页面开关发 `pages:null` 不再被静默接受（2026-10-13，issue #6803）

企业级「工人端页面」设置（设置 → 工人端页面）的保存请求若把 `pages` 发成 `null`（表单未初始化、
`JSON.stringify` 丢掉 `undefined` 字段后手工补 null 等写法都会命中），接口原先**回 200 并落库成空数组**：
工人端把空数组读成「没读到权限」而按**全开**运行 ⇒ 商家本来关掉的几页**静默又开了**，而商家看到的是「已保存」。

- 现在 `{"pages":null}` ⇒ **422**，理由与缺键同一句（「会让页面集合静默回到默认全开」），
  并在逐条理由里给明确出口：想全开发四页全集 `["report","order","cut_calc","shipment"]`、
  想全关发 `{"pages":[]}`。
- 语义未动的部分：`{"pages":[]}`（显式全关）、缺键、未知页面键、重复键、非数组的既有行为**一律不变**。

### 工人档案上可直接设「工人端菜单」：不同岗位的工人只看自己有份的功能（2026-10-13，issue #6788）

工人端「出现哪几页」原先**只有企业级一层**（设置 → 工人端页面，四页全开或整体关掉）
⇒ 一个车间里「只会裁高」「只报工」「只管发货」的工人看到的是**同一套**菜单。

- **档案上多一列「工人端菜单」**：建工人时按页勾选（默认**全勾 = 跟随企业设置**，
  存量档案与新建档案的行为**零变化**）；列表直接标出每位工人被收窄到哪几页，
  未收窄的显示「全部（跟随企业设置）」。
- **企业级仍是天花板**：实际下发给工人端的页面 = 企业开的页 ∩ 这一位工人被勾的页 ——
  企业关掉的页面，逐人勾了也不会出现；工人被收窄到的页恰好都被企业关掉时，回落企业页
  （**不是**下发空集：工人端把空集读成「没读到权限」而按全开运行，那会与「收窄」正好相反）。
- **只影响「菜单/入口显不显」**：这不是权限码（工人 `permissions` 恒为 `[]`，
  可达接口面不变，藏起菜单 ≠ 挡住接口）；写面未知页面键一律 422 并**逐条点名**是第几个键写错；
  一页都不勾也会被拦住并指路「停用」（同上，工人端对空集的口径是全开）；
  读面遇到异常数据按「跟随企业设置」处理（不因存储问题把工人的活挡在外面）。

### 手机端标注在权限树上只出现一次，且只挂在树序首个承载节点上（2026-10-12，issue #6781）

「勾这个权限码 = 员工手机上多一个入口」这条标注原先**按码复制到每个承载节点**上 ⇒ 同一个码
在两个节点上各标一遍（同屏出现两条一模一样的提示），甚至挂到与它名字毫不相干的节点上：
「企业基础设置 · 手机端：计件工资报表、生产待办」——勾它的真实意图是配置生产，却被告知会开通手机端报表。

- **每个权限码只标一处**：标注落在该码在菜单树上的**首个承载节点**（树序确定，无名字匹配启发式）
  ⇒ 「经营看板 · 手机端：数据」不再在「每日简报」上重复，「企业基础设置」上不再出现名实不符的标注。
- 实测读数（同一棵树）：带标注的行 **9 → 6**；授权语义、权限码取值、手机端菜单投影口径**零变化**。
- 相关形态照旧保留：节点名与面名相关的（售后工单 ↔ 售后处理、入库单 ↔ 入库过账）不受影响。

### 岗位权限页不再把权限码字面量摆给商家看（2026-10-12，issue #6770）

权限勾选树的每一行原先在菜单名右侧直接印出内部权限码（`inbound:view` / `processing:update` 这类
英文冒号串）—— 商家既看不懂也无从行动，且与左侧菜单名表达同一件事。

- **码从可见面撤下**：行内不再渲染权限码字面量（与 403 页撤掉权限码回显同口径）。
- **可及性不降级**：鼠标悬停仍能看到该行权限码（`title`），屏幕阅读器仍能读到它（`sr-only` 文本），
  既有的「每个带码菜单节点都能在权限树里勾到」接线判据照旧成立。
- 权限码取值、授权口径、勾选落库**零变化**（只改展示）。

### 权限勾选树上看得见「勾这个码 = 员工手机上多一个入口」，且手机端两个写动作可以直接勾给员工（2026-10-12，issue #6759）

手机端（H5 / 小程序）菜单是**服务端按权限码投影**的，但管理员在权限勾选树上只看得到
「入库单」「智能派单」这类 **PC 菜单名** ⇒ 「H5 菜单权限在哪里配」无法从界面上回答。

- **标注**（员工管理页的个人权限树 + 岗位权限页的权限分配）：权限码在手机端有入口的，
  名字后面出现一处 ` · 手机端：入库过账`；**没有手机端入口的码一个字符都不加**（纯 PC 权限不产生噪音）。
- **真值只有一份**：标注由服务端按下发手机端菜单的那份清单**现取**——手机端的入口改名 / 改读码 /
  下架 ⇒ 树上标注**跟着变**（前端**没有**第二份「码 → 手机端面」映射表）。
- **补两个手机端写动作进个人权限树**：员工管理页现在能直接勾「加工单操作」（手机端派单）与
  「入库单操作」（手机端过账）—— 此前这两个写码只能在岗位权限页的「其它权限」区授予。
  **授权口径零变化**：没有给任何岗位新增权限，只是多了两个可勾选项。

### 缺「经营看板」权限的账号登录后不再落进 403 死页：落点按权限算 + 403 保留导航外壳（2026-10-12，issue #6758）

客服岗位（自建岗位，或员工个人权限没勾「经营看板」⇒ 不含 `dashboard:view`）用它登录观星台时，
改前**无条件**落 `/dashboard` —— 而该页的守卫码正是 `dashboard:view` ⇒ 整页 403；更糟的是 403
分支在渲染侧边栏**之前**就 `return` ⇒ **整个外壳消失**，只剩一张「无权访问该页面」卡片：
该员工明明持 `agent:session` / `knowledge:view` / `after_sales:view` / `customer:view`（客服全套），
**却没有任何导航出口**，只能手输 URL。

- **登录落点按权限算**：没有 `callbackUrl` 时落**第一个可见菜单项**（与侧边栏渲染顺序**同源** ——
  复用菜单过滤的唯一实现，不另写一份菜单顺序）；显式 `callbackUrl` 仍**优先**。
  例：客服账号 ⇒ 直接进「在线接待」。
- **403 不再是死路**：403 只替换**主内容区**，侧边栏 / Header 照常渲染（菜单照常按权限过滤）
  ⇒ 有权限的功能都能从菜单走到。
- **边界（有意不做）**：不改任何权限码、不动服务端 `rbac/manifest.json`、不做「任意深链 403
  自动重定向」（用户明确想看某一页时不该被弹走）；一个可见项都没有的账号回落 `/dashboard`
  （现实菜单下该形态不可达 —— 通知中心无权限码 ⇒ 恒可见）。

### 工人工作台多一条「拍照发货」：拍标签 → 核对 → 发货，实发多少说得清（2026-10-12，issue #6761）

工人（工号 + PIN 登录后）的工作台此前只有三条入口（扫码报工 / 拍照入库 / 补打入库标签）——
**发货这条链在手机上没有入口**，而商家端「工人页面」里「发货」那一项一直是开着的。

- **修后**：工作台第 4 条「拍照发货」→ 拍订单行 / 商品标签 → 识别出订单号等候选 →
  **逐格核对**（没认出来的格子是**空的**并说明要手输，**绝不**替你填 0）→ 用单号定位订单 →
  填实发数量 / 单位（米 · 套 · 件）/ 运单号 → 生成发货单。
- **实发多少说人话**：生成后屏上直接给「实发：12米 / 2套」，另有发货单号、运单号、经手人、照片张数与撤销打包留痕；
  这一维不适用的（服务端给空）**不印 0**，没有发货单就不摆空面板。
- **责任凭证只由服务端认**：谁发的货由工人登录身份决定（请求里不带、也带不了工人身份）；
  同一单重复点「生成发货单」（超时重发）**不会重复发货**（幂等键复用）。
- **零后端改动**：复用既有拍照上传通道与既有发货端点；定位订单用既有读面（识别出的单号直接当扫码 token）。

### 精裁输出清单带上「派工指定批次」：裁床拿到的清单写明「去哪一批拿料」（2026-10-11，issue #6754）

加工单的**精裁输出清单**（给裁床的「裁多长（米）× 几片」）改前只有 套号 / 部位 / 组件 · 货号 /
用料（米）/ 裁多长 × 几片 / 备注 —— 而派工（生成加工单）时文员是**逐面料行指定过批次**的，
清单里却没有它 ⇒ 裁床拿着尺寸不知道该去**哪一批（哪一卷）**拿料。

- **修后**：清单每一行都带**批次号** —— 商家端加工单详情的清单多一列「批次号」，
  工人端扫码详情的精裁清单在同一条行上显示「批次 …」（两端同一份数据，一次修改一起可见）。
- **真值源 = 批次消耗台账**（与工人端**部位规格面**现有的「批次 X · 裁 Y 米」**同一份取数**）：
  扣了多少米是**事实**，指令与账同源才不会出现「告知去裁 A 批、实际扣的是 B 批」。
  **未指派 / 作废后净额归零**的行**不显示**批次（商家端印 `—`）—— 不猜一个批次、
  也不拿加工单纸面「批号」列的另一个口径顶替（那是**面料批号**那条线，两颗概念互不冒充）。
- **只读面加一个键、零写面零迁移**：`set_overview.cut_plan[].batch_no`（键恒在，未指派 ⇒ `null`）；
  商家端是**常驻列**（不省格），工人端只在真指派时显示那一格（不摆空占位）。
- **顺手修掉同表的一处存量缺陷**：精裁清单的**表头**此前没有 `whitespace-nowrap`，窄屏下列会被压到
  「一个汉字宽」而折行（同族缺陷见 issue #6398）——本次给每个表头单元格补上，并把该表从
  `list-table-nowrap-guard` 的存量台账里**除名**（台账 23 → 22）。

### 车间现场端登录成功后再不留着上一次失败的红字：错误位随成功迁移一起清（2026-10-11，issue #6749）

工人端 H5 登录页在**失败之后又登录成功**时，屏上那句「上一次失败」的结论**不被清掉**：
工人第二次输对了 PIN、页头已经换成「当前工人」，`#wh5-error` 里还挂着
「工号或 PIN 不正确，请核对工号与 PIN 后重试」⇒ **把刚成功的操作说成失败**。

- **病根**：`frontend/worker-h5/src/render.mjs::reduce` 的 `case 'worker'` 只换身份、**不清错误位**，
  而同一份 reduce 里别的成功迁移都清（`resolved` / `reportStart` / `completed` 写 `error: null`，
  `logout` 回 `{ ...initialState() }`）⇒ 这是**漏网的一处**，不是有意口径。
- **修后**：成功迁移（`case 'worker'` 且 `worker` 非空）一并清 `state.error`。
  `worker = null`（回落未登录，如被踢回）**照旧留着**错误位 —— 好让"为什么被踢回来"仍然可见。
- **未固化项（照实）**：`case 'pages'` 在「上一次失败 → 页面集读到」时同样留着错误位，但那是
  **每次登录/对账都会发生**的常态路径（不是"行为成功"的语义边界），本单**有意不动**；
  重启条件 = 有真机读数显示它造成可感知的困惑。

### 车间现场端登录失败不再说「请再试一次」：认证失败把服务端的确定原因 + 该做什么说给工人（2026-10-11，issue #6747）

工人端 H5（`https://app.migaozn.com/w/`）登录页在**认证失败**时，服务端已经给了确定原因
（实测 `401 {"code":"AUTH_FAILED","message":"工号或 PIN 不正确"}`），而界面改前只有那一句判定、
**不说该干什么**；响应体读不出来时还会落到「登录已失效，请重新用工号 + PIN 登录」（对**刚按下
登录按钮**的工人是错归因 —— 他没"失效"，他是**打错了**）。现场风险 = 工人把 PIN 打错时被
引向「再试一次」⇒ **反复重试**，而不是去核对工号 / PIN。

- **修后**：401 里 `AUTH_FAILED` 单独一条通道 —— **服务端那句判定逐字保留** + 一句动作
  （改后屏上逐字：「工号或 PIN 不正确，请核对工号与 PIN 后重试」）；响应体什么都没说时也不落到泛化重试。
  口径与 #6738 同一条（服务端点名的原因优先，**不另起第二套**）。
- **两种 401 语义分开**：送凭据的请求（登录）⇒ 凭据不对；其余（读面 / 报工）⇒ 会话没了
  （「登录已失效…」逐字保持改前）。
- **反枚举口径一字未动**：企业不存在 / 工号不存在 / PIN 错 ⇒ 屏上**逐字相同**（不许分辨是哪一项）。
- **网络 / 5xx / 超时**仍是「稍后重试」族，**未**退化成权限或身份归因。

### 库存明细读不到时不再说「可能是没有「商品管理」权限」：只有 403 才谈权限（2026-10-11，issue #6707）

`/stock-ledger`（库存明细 / 批次余量）两处读面失败时**一律**说「库存明细读取失败（可能是当前岗位
没有「商品管理」权限）—— 请联系管理员开权限后重试」：**5xx / 网络 / 超时**都被说成**权限问题**
⇒ 商家去找管理员开一个**本来就有的**权限，真因（服务侧）被话术掩盖（#6702 的同族第二处，
集成侧真机收口读数：该页「权限归因=❌」）。

- **修后（照既有范式，未另创第二套）**：话术按**状态**分流（同 `settings/page.tsx` 的
  `calcReadErrorCopy`（#6580）与 `production/remnants` 的 `remnantReadErrorCopy`（#6702））——
  `403` ⇒ 说「你没有查看「<读面名>」的权限」并点名**本页**对应的读码（本页两个读面的方法级读码
  都是 `product:list`，对商家的可见名 = 菜单「商品管理」）+ 给去处（找管理员）；
  其余 ⇒ 只说事实 + 下一步，并**明说不是你的权限问题**（不再让人白跑一趟）。
- **零值读数一并核**（同批 #6703 口径）：失败态与「零值读数」不并存 —— 覆盖点是**已有的**
  计数行 `共 {error ? '—' : total} 条`（`catch` 里**不清 `total`**）与两个空态行的 `!error` / `!batchError`
  守卫 ⇒ 本单**未重复造**，只加了实例判据直接断言屏上读数（失败态断言「共 — 条」且断言
  「暂无库存流水」不上屏）。
- **类级台账同批缩短**：`read-failure-copy-attribution-scan.mjs` 的 `LEDGER` 里那条
  `src/app/(dashboard)/stock-ledger/page.tsx::B` **已删除**，冻结基线 **1 ⇒ 0**（条目留着就是僵尸、
  基线留着就是给下一个同类留免检额度）；该页改由 `POSITIVE_ANCHORS` 做**正向核**（锚被拆 ⇒ 当场红）。
- **顺带修掉尺子自己的一个假阴性**（实证）：`ERROR_SET_RE` 原先只认 `set[A-Z]\w*(Error|…)`，
  **认不出朴素 `setError(`** ⇒ 该页两处同形态 `catch` 里**只有批次那处被判出**（`第 139 行`），
  流水那处判据**看不见**（有人只把流水那行抄到新页面时不会有任何东西变红）。加宽后两者都认，
  并在 `(dashboard)/**` 全量复算：**新增命中 0 处**（纯强度提升）。同批更正扫描器头部一处**错误登记**
  （原文说「B 形态检不出 #6702 修前那句」，实为上述假阴性所致）。

### 工人登录：企业编码自动转小写，形状校验失败给「该改哪一格」而不是「参数校验失败」（2026-10-11，issue #6738）

用户（真机 390×844）在 `https://app.migaozn.com/w/` 登录页填企业编码后，屏上原样出现
**「参数校验失败」** —— 那是**开发术语**，工人不知道该改哪一格、只能来问人。

- **输入侧归一**：企业编码提交前统一转小写 + 去首尾空白（`-` 与 `_` 原样保留）。**前端不重定义格式**
  —— 字符集与长度仍由服务端 `LoginIdentifiers.TENANT_CODE_PATTERN` 唯一裁定，本处只处理
  「照屏把编码抄成大写 / 多打空格」这一种手误。
- **形状校验失败的文案**：`@Valid` 失败时服务端的顶层 `error.message` 是**写死的开发术语**
  「参数校验失败」，而**真正可行动**的逐字段理由就在同一个响应的 `error.details[].message` 里
  ⇒ 屏上改用后者（如「PIN 不能为空」）；无 details 时用服务端自己写的话
  （如「无法识别租户：请填写企业编码（向商家索取，例如 migao）」）；都没有时给一句
  「请核对企业编码（小写字母、数字、- 和 _）、工号与 PIN」。**技术原文只进日志面**（`err.technical`）。
- **反枚举口径一字未动**：企业编码不存在 / 工号不存在 / PIN 错依旧同一句「工号或 PIN 不正确」（401），
  不泄露企业是否存在。
- **同类收口（同一把尺子）**：车间现场端（`frontend/worker-h5`）挂到既有的**用户可见文案扫描器**
  （`frontend/admin-web/scripts/user-copy-scan.mjs`，与商家后台**同一份规则表**，未新立第二把尺子）。
  首次扫描即揪出 **8 处**开发术语上屏（4 条「**服务端**忙不过来…」、2 条「服务端**回放**」、
  「命中项（服务端预勾）」、「规则值（服务端）」、「**不落库**、不留痕」）⇒ 全改为用户视角措辞
  （「系统忙不过来…」「系统按同一次提交处理，未重复计件」「不会写进订单」），语义一格不放宽。
  worker-h5 面当前 **0 命中 / 0 豁免**（台账只许缩短）。

**复算**（两条都在本仓、可直接跑）：
① 工人端判据 = `node --test frontend/worker-h5/tests/worker-h5-6738-login-tenant-code.test.mjs`；
② 文案尺子 = `cd frontend/admin-web && node scripts/user-copy-scan.mjs --face worker-h5`
（打印 worker-h5 面文件数 / 候选数 / 命中数 / 豁免条数；有命中 ⇒ 非零退出）；
商家后台侧守卫 = `frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts` 的「车间现场端 worker-h5（#6738）」段。

**照实登记（未做/边界）**：① **大写企业编码并不会触发 422** —— 服务端 `WorkerTenantResolver.resolve`
先过 `LoginIdentifiers.normalize()` 再解析（生产实测：大写 + PIN 有值 ⇒ 反枚举 401）；
屏上那句「参数校验失败」的真身是**别的字段为空**（实测空 PIN ⇒ 422 + details「PIN 不能为空」）。
归一是**前后端一致**的加固，不是"修一个 422"。② 服务端在**无 details** 时若自己写了一句开发术语，
前端判不出来（真值在后端）⇒ 本包只保证「有 details 时顶层那句无论写成什么都上不了屏」。

### 宽表冻结的「操作」列在勾选后不再透出下层列内容（2026-10-11，issue #6729）

`/orders`、`/inbound-orders`、`/production` 三张宽表的「操作」列是 `sticky right-0` 的**冻结列**。
改前（#6717 引入）该格的背景写成「继承行底色」，而**选中态的行底色本身是半透明的**
（`rgba(238,242,248,0.4)`）⇒ 冻结列继承到的也半透明 ⇒ 横向滚动时，下层列的内容
（如「姓名 / 电话 / 地址」）会**叠印**进冻结列里，与「查看 / 备注 / 发货 / 处理退款」混在同一像素区
（真机读数：勾选行的冻结格背景 alpha = **0.4**；未选中的行是 1）。

- **改后**：**行底色机制一字未改**（未选中 / 悬停观感逐像素不变），只把冻结列从「继承行底色」
  换成**同一个颜色的不透明版**：未选中用白底（= 行底色的可见色）；选中用同行其它格的选中色
  `bg-primary-50`（不透明）⇒ 冻结列在**任何交互态**下 alpha 恒为 1，横滚不再穿透。
- **反向对照（已实测）**：① 未选中行的冻结格仍是不透明白底；② 冻结格的不透明层色与「同行其它格」
  **同像素等色**（容差 1/255 ⇒ 白底化或改掉选中色都会红）；③ 悬停**本来就不会**触发本缺陷
  （实测悬停时 alpha 仍为 1）⇒ 悬停行为未动。

**判据**（可复算）：

- **实例判据（真实浏览器）**：`tests/e2e/specs/orders/key-columns-reachability.spec.ts` 的
  「选中态」用例 —— 勾选一行 + 横滚 300px 后：① 冻结列数据格的**有效背景 alpha ≥ 1**
  （`getComputedStyle` 实测，接受「不透明底 + 覆盖层」的等效不透明叠加）；
  ② 冻结矩形内 9 个采样点 `elementFromPoint` 命中的都是冻结列自身/其后代；
  ③ 反向对照：未选中行仍不透明、选中色仍在、未勾选时仍是白底。
- **类级元守卫**：`frontend/admin-web/tests/unit/wide-table-action-column-guard.test.ts` 规则 ①b ——
  `sticky` 冻结单元格**必须自己声明不透明背景**；`bg-inherit`（把不透明性外包给可能半透明的祖先）
  **一律判红**、台账（`FROZEN_INHERIT_BG`）**当前为空且只许缩短**、
  判别力自证含「改回 `bg-inherit` ⇒ 必红」「半透明后缀 `bg-primary-50/40` ⇒ 必红」。

### 订单列表读不到时不再说「暂无数据」：一屏三种说法收敛成一种（2026-10-11，issue #6733）

`/orders` 读接口失败时**同一屏三种说法打架**：计数行「共 **—** 条」（#6703 的修正在位、诚实地说
"不可知"）、表体「**暂无数据**」（说"没有订单"）、失败横幅「读失败」。根因是订单列表用的是**自定义表**
（`frontend/admin-web/src/components/orders/OrderTable.tsx` 手写 `<tbody>` 空态行），
它**看不见页面侧的读失败标记** ⇒ 表体那句事实性断言照旧上屏。

- **修后**：`OrderTable` 新增可选 `emptyText`（默认「暂无数据」= 改前行为），`/orders` 读失败时传**空串**
  ⇒ 失败态下屏上**只有**「读失败 + 共 — 条」（两种说法都对同一件事：没读到）；
  **读成功且确实为空** ⇒ 「暂无数据」与「共 0 条」**照旧显示**（真实空态没有被判红）。
- **类级固化（补的是 #6728 的射程盲区，不新立第三把尺子）**：`/orders` 这种**自有空态行**的形态，
  调用图普查（判据 ④）**看不见** —— 所以同一支尺子
  `frontend/admin-web/scripts/read-failure-empty-state-scan.mjs` 里新增**判据 ⑤（运行期）**：
  「注入读面失败 → 渲染页面 → 屏上不得出现任何『没有数据』断言」，**不管那张表是不是共享组件**；
  口径单一源 = `findEmptyDataAssertions()`（运行期用例 import 它，不抄第二份正则）；
  覆盖面登记表 + 台账**只许缩短** + **未登记即红** + 判别力自证（内存里喂坏形态各自判红）。
  判据 = `frontend/admin-web/tests/unit/pages/read-failure-no-empty-assertion-runtime.test.tsx`（运行期）
  + `frontend/admin-web/tests/unit/read-failure-empty-state-guard.test.ts` 判据 ⑤（元守卫）。
- **未做（如实登记）**：同形态的**其它**自有空态行（日志 / 看板类页面）**未逐页取证** ⇒ 登记在判据 ⑤ 的
  `RUNTIME_PENDING_AUDIT`（既不判红也不放行，归零判据 = 下一轮运行期普查逐路由取读数）。

### 报价单段头「本套金额」不再在半可知时印 0.00（缺值印「—」，聚合不得把「未知」摊成 0）（2026-10-11，issue #6731）

**同一张纸自相矛盾**：行「价格」「小计」都印 `—`（#6720 已修），段头却断言「本套金额 **0.00**」
—— 而这正是本批从头治到尾的形态（**未知被印成确定值**），报价单是发给客户的纸面。
根因是**不确定性的算术**：`本套金额 = 面料小计 + 加工费` 的老实现只在「两个加数都缺」时判不可知
⇒ `未知 + 0 = 0`；正确口径是 `未知 + 0 = 未知`。

可达性是**存量数据**（不是理论分支）：`order_items.subtotal` 无 NOT NULL / DEFAULT，2026-05-31 的
`e1f31f351` 之前建单把请求里的 `subtotal` 原样落库（请求侧当时可选）且**没有回填迁移**；而
`processingFee` 后端**恒为 number**（`fee == null ⇒ BigDecimal.ZERO` 也照样下发）⇒
前端真会拿到「`subtotal` 键缺席 + `processingFee: 0`」这一对（全局 Jackson `non_null` 让缺席的键消失）。

改后：**任一加数不可知 ⇒ 和不可知**（印 `—`）；两个加数都已知（**含两个真 0**）⇒ 照常印数值
（`0.00` / `100.00`）。屏幕侧订单明细行的既有口径**有意不动**（两个口径只在「面料小计不可知」
这一格分叉，由一条表驱动判据钉住）。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/components/QuotationDoc.test.tsx` 的「红证（issue #6731）」一组 ——
  修前实测读数 = 段头印 `本套金额 0.00`（同一行小计栏 `—`）；修后印 `本套金额 —`，并含反向对照
  （`subtotal=0, processingFee=0 ⇒ 0.00`；`subtotal=100, processingFee=0 ⇒ 100.00`）。
- **类级固化（同一把尺子，不新立第三把）**：口径扩展在 `frontend/admin-web/src/lib/print-doc-paper.ts`
  的聚合不变量 `assertAggregateUnknownIsContagious`（矩阵含反例：任一加数不可知 ⇒ `null`；
  两加数都已知含真 0 ⇒ 数值）；静态形态扩展在
  `frontend/admin-web/scripts/print-doc-zero-fallback-scan.mjs` 的「聚合摊零补位」
  （`reduce(… + (x.amount || 0), 0)` 一族 ⇒ 红）。**判别力自证**：把实现改回「两者都缺才判不可知」
  ⇒ 当场红；另含注入式红证（把两种旧写法分别注进真源码 ⇒ 判据当真判红）。
- **同类普查**（issue #6731 要求 3，逐处）：纸面家族无第二处「部分未知 ⇒ 印 0」。唯一形似的是
  发货单加工费合计 `reduce(… || 0)` —— **口径上正确**（加工费缺席的含义**就是 0**，后端同口径），
  改它反而会把已知的 0 报成不可知，故**有意不改**并把这条不对称写进形态表的反向对照。

### 会话监控页读不到会话时，顶部统计条不再断言「共 0」（2026-10-11，issue #6721）

`/agent-workspace/sessions` 顶部监控统计条（活跃 / 已结束 / 共 N）是**从 `store.sessions` 派生**的读数，
而 `sessions` 的初值是 `[]` —— 读接口失败时**没有任何东西**告诉它这个空数组不可信，屏上就留下
「**0活跃0已结束0共**」这类**事实性断言**（改后仍可复现：`node frontend/admin-web/scripts/count-row-derived-scan.mjs`
在摘掉锚点后判红）。与 #6691（读面故障不得画成空态）、#6703（读失败不得印派生零值）同族：
**读不到被画成"就是 0"**。
- **改后**：读面失败 ⇒ 统计条三格一律印 `—`（**不印 0**，也不整格不渲染：留着格子才看得出"少了一个读数"），
  统计条整体带 `role="alert"`（**不印 ≠ 不告知**）；并在标题栏上方给一条**常驻**失败面
  （`agent-sessions-load-failed`）+ 重试出口（`agent-sessions-load-failed-retry`，点了**真再发一次**请求）。
  失败面占一行、不随数据增长（§31 P1 常驻面克制）。
- **反向对照（不吃掉真实 0）**：读成功且**真没有会话**（或真只有 0 个活跃）⇒ 照旧显示 `0`。
- **重试仍失败**有可读说法（「重试仍未成功」），不静默；成功后统计条恢复真实计数。
- **判据**：实例判据 = `frontend/admin-web/tests/unit/pages/agent-sessions-read-failure.test.tsx`（5 条）+
  既有 `agent-workspace-sessions.test.tsx`；类级元守卫 = `frontend/admin-web/tests/unit/count-row-derived-guard.test.ts`
  新增两条（坏形态判红 / 摘掉真锚 ⇒ 当场红），判据单一源 = `frontend/admin-web/scripts/count-row-derived-scan.mjs`
  新增第三种承载体 `derived-count-cell`（台账**未加行**：rebase 到 #6718 后的现取值 **1 条**存量债）。

### 打印单据缺值不再印成 0.00：缺值印「—」、合计不可知也印「—」（2026-10-11，issue #6720）

发货单 / 报价单（**客户拿到手的凭证**）此前把「没有这个数」印成 `0.00` / `0`：行级
`unitPrice` / `quantity` / `amount` / `subtotal` 缺值时，纸面与「本来就是 0 元」长得一模一样
—— 客户会把「算不出来」读成「这一项是零元」。修后与打印单据族既有范式一致（`SalesDoc` 的
`SALES_DOC_MISSING` / `ProcessingDoc` 的 `MISSING`）：**缺值印「—」，真值 0 仍印 `0.00`**；
**合计**在任一行缺值时印「—」（不拿「缺的行按 0 算」的假总额糊纸面）。
屏幕侧（订单详情明细行）口径**有意不变**。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/components/ShipmentDoc.test.tsx` 与 `QuotationDoc.test.tsx` 的
  「缺值不印 0」一组 —— 注入缺 `amount` / `unitPrice` / `quantity` / `subtotal` 的订单行 ⇒
  逐格断言价格 / 数量 / 金额栏是 `—`（**修前红在「印了 `0.00` / `0`」这条断言上**，不是找不到元素）；
  **反向对照**同组覆盖：真 0 行仍印 `0.00` 且不得出现 `—`。
- **类级元守卫**：`tests/unit/lib/print-doc-paper.test.ts` + 单一源
  `frontend/admin-web/scripts/print-doc-zero-fallback-scan.mjs` —— 「**纸面不得把『未知』印成 0**」
  落在**打印单据族**（发货单 / 报价单 / 销售单 / 加工单 / 洗水码）的一致判据面：
  **未登记即红**（受管单据里出现 `(x ?? 0).toLocaleString` / `String(x ?? 0)` / `formatAmount(x ?? 0)`
  一族 ⇒ 红，并给出复算命令）、**五份单据的测试都必须挂同一条不变量**（未调用即具名报出）、
  台账**只许缩短**（现取 0 条）、判别力自证（坏形态逐形判红 + 正确形态/算术中性元/注释里的反例不报 +
  注入式红证）。
- **行小计口径**（`src/lib/order-amount.ts` 的 `lineSubtotal`）：两个加数都缺 ⇒ 返回 `null`
  （「算不出来」），纸面据此印 `—`；单个加数为 `0` 仍算得出数（反向对照见
  `tests/unit/lib/order-amount.test.ts`）。

**边界**（照实登记）：洗水码 `TaskCardPrint` 今天不印任何金额 / 数量 ⇒ 对本形态天然免疫，已在判据面登记并注明**死亡条件**（它一旦开始印数值 ⇒ 判据与静态断言同时红）。

### 读不到时不再说「暂无数据」：员工 / 商品列表的失败态与空态彻底分开（2026-10-11，issue #6728）

`/employees` 与 `/products` 在**读接口失败**时，同屏既显示失败面（「加载失败 —— 不是没有员工，是没读到」+ 重试）
**又**显示表体的「暂无数据」—— 同一屏两种互相矛盾的说法，商家会据此认定「这个企业没有商品 / 没有员工」。

**根因**：两页渲染共享 `frontend/admin-web/src/components/ui/Table.tsx` 时**没有传 `emptyText`**，
于是继承了它的默认值「暂无数据」（默认值是**全站几十张表**共用的口径，本单**不动**它）。

- **页面级覆盖（三处）**：`/employees` 自己、`/products` 经 `ProductTable`、以及**同类第三例 `/customers`**
  （由判据 ④ 的调用图普查发现：它早在 #6703 就有常驻失败面与「条数不可信」，**唯独**共享表继承默认文案），
  都显式传 `emptyText={<读失败读数> ? '' : '暂无数据'}` ⇒ 读失败时表体**不再**出现「暂无数据」
  （失败原因由上方常驻失败面说），**读成功且确实为空**时「暂无数据」**照旧显示**（真实空态没有被判红）。
- **类级固化（挂现有那把尺子，不新立第三把）**：新判据 =
  `frontend/admin-web/scripts/read-failure-empty-state-scan.mjs` 的
  「**凡渲染共享 `ui/Table` 且带读失败面的页面（含其本地组件闭包）必须显式把失败读数接进 `emptyText`**」
  —— 未登记即红、台账只许缩短；守卫 =
  `frontend/admin-web/tests/unit/read-failure-empty-state-guard.test.ts` 判据 ④（含判别力自证：把某页的
  `emptyText` 摘掉 ⇒ 当场红并具名）。实例判据 =
  `frontend/admin-web/tests/unit/pages/read-failure-table-emptytext-instances.test.tsx`。
- **未做（如实登记）**：`WorkerProfilesPanel`（`/employees` 的「工人档案」页签）同形态但**没有常驻失败面**
  ⇒ 已记进该判据的台账（只许缩短），等它自己的失败面单子收口时**同批删条目**。
  `ui/Table.tsx` 的默认值**有意不动**（全站影响，本单范围内无法验证）。

### 订单/入库单/生产看板三张宽表的「状态」与「操作」不再被挤出屏幕（2026-10-11，issue #6717）

真机实测（1440×980）：`/orders` 表格宽 1835px、横向容器只有 1044px ⇒ **溢出 791px**，
「状态」列表头落在 1542、「操作」列落在 **1929**（容器右缘 2181）—— 商家必须**横滚 791px**
才能看到**订单状态**、够到**行操作**。同形态另有 `/inbound-orders`（1280×800 下操作列 1317 出屏）
与 `/production`（1280×800 下操作列 1368 出屏）；`/processing-orders` 是 `/production` 的重定向，不单独成页。

- **决策列前置**：`/orders` 的「状态」「加急」由第 10、11 位前移到「订单ID」右侧
  ⇒ 两档视口（1440×980 / 1280×800）下 `scrollLeft=0` 即在可视区内（实测状态列 left 460）。
  列**集合与数据口径一字未动**，只改顺序。
- **操作列右缘冻结**：三张表的「操作」列改 `sticky right-0`（表头 `z-20`、数据格 `z-10` +
  **不透明**背景；行背景显式声明在 `<tr>` 上，选中/hover 变色照旧）⇒ 行内按钮**始终**贴在容器右缘、
  滚动时仍可点（`elementFromPoint(按钮中心)` 命中按钮自身或其内部节点）。
- **未改**：`/shipments`、`/after-sales`、`/production/pool` 三张同族表（不在本单边界）——
  已登记进类级台账（**只许缩短**），由各自的包按同一改法收口。

**判据**（可复算，两档视口逐列坐标 + 逐按钮命中）：

- **实例判据（效果层）**：`tests/e2e/specs/orders/key-columns-reachability.spec.ts` ——
  两档视口下 ①「状态」列表头完全落在横向容器可视区内；②「操作」列**每个**行内按钮中心点
  `elementFromPoint` 命中自身或内部节点（命中祖先 / 被裁掉都不算），且**滚到底**后仍贴容器右缘；
  ③ 列名集合逐字冻结（防「修可达性顺手改列」）。读数以 `testInfo.attach` 输出，改前/改后同源可复算。
- **类级元守卫**：`frontend/admin-web/tests/unit/wide-table-action-column-guard.test.ts` ——
  凡表头含「操作」列的表格，该列必须 `sticky right-0` 或落在**前 3 列**内；**未登记即红**、
  台账与现取违反集合**双向相等**（修好必须删死条目）、`ACTION_OFFSCREEN_BASELINE` 只许缩短，
  另含六种形态的判别力自证（含 `left-0` 这种**假修**必须在内存里判红）。
- **类级元守卫·第二层（几何）**：`frontend/admin-web/tests/unit/orders-key-column-geometry-guard.test.tsx` ——
  渲染**真** `OrderTable`，用列宽模型算累积宽度 ⇒ 两档默认视口（1440×980 / 1280×800）下「状态」必须可见；
  改前列序在内存里注入 ⇒ 当场红（**改前红可复算**）。⚠️ 它守的是「列序 + 宽度量级」，
  **像素级真值仍以 E2E 那条为准**（该 E2E 不在 CI 的必跑列表里，见 PR body 的边界登记）。

### 读不到时不再说成「没有」：/chat 与 /employees /notifications /products /shipments 的读面失败改为常驻失败面 + 重试（2026-10-11，issue #6713 · #6714）

注入「读接口整体不可用」（admin 读接口一律 500）、**每页等 6 秒**（越过错误提示的 ≈4s 存活期）看
**持久面**，实测屏上留着的是一句**事实性断言**：`/chat` 印「暂无会话」、`/employees` 印
「暂无数据」+「共 0 条」、`/notifications` 印「暂无通知」、`/products` 印「暂无数据」、
`/shipments` 是表头在、零行、**没有任何失败面**（与「本就没有发货单」不可区分）；
`/production/remnants` 的失败横幅已在，但**底下同一屏**还印着「还没有余料记录（派工生成排料结果时会自动产生）」。
商家据此以为「今天没有会话 / 没有员工 / 没有通知」——而真相是**读不到**。

- **改后**：这六处的读面失败一律给**常驻失败面**（`data-testid` + `role="alert"`，不再只靠
  4 秒就消失的错误提示）**加**一个**真重发**的重试出口（点击真的再发一次请求），
  并且失败时**不再零值兜底**（保留上次成功值、计数位标为不可信）；
- **反向对照（真为空时照旧）**：读成功且确实没有数据时，「暂无会话 / 暂无通知 / 暂无发货单 /
  还没有余料记录」**照旧显示** —— 治的是「把读不到说成没有」，不是「不许有空态」；
- **一处顺带修**：`/products` 的读失败此前落在一个「Error handled by API layer」的**空 catch** 里
  （屏幕上看不到任何东西），现在同样接上失败面与重试。
- **同族但不在本次范围**（如实登记）：客户详情页的两个内嵌列表（「暂无订单记录 / 暂无会话记录」）、
  售后详情页的「暂无处理记录」、以及三张极小的壳页（`/agent-workspace` `/briefing` `/categories`，
  无可观察的数据区）已在类级扫描器里**显式登记为「待判 / 未分类」**（不是默认放行）；
  `/stock-ledger` 的权限话术归 issue #6707、工作台金额面归 issue #6715。
### 工作台冷启动读不到时，不再印「共 0 单」/「暂无…」，失败横幅也不再承诺做不到的事（2026-10-11，issue #6715）

独立盲复核在 **登录前**就注入 `**/api/admin/dashboard/**` ⇒ 500（**全程无一次成功加载**）后读屏，
抓到两条「界面说的话与事实不符」：① 订单状态分布照旧印「**共 0 单**」（健康基线是「共 308 单」）；
② 失败横幅承诺「下方显示的仍是上次成功取到的值（**不是 0，也不是「暂无数据」**）」，
而同屏事实是四卡 `—` ＋ **5 处「暂无…」** ＋ 那条「共 0 单」—— 它否认的两种误读**同时都在屏上**。

- **改后（冷启动失败 ⇒ 不印任何不可信的读数结论）**：页面把「这一块**有没有过一次成功读**」
  立成状态（`hasBlockValue`）作为**唯一在场门**；从没有过成功读的块，计数位与「暂无…」空态
  **都不渲染**，改为「订单状态分布没读到 / 订单趋势没读到 / …」这类**事实**说法；
  横幅按**有没有历史成功值**分流 —— 无历史值只说「**没有取到数据**」，不再声称「仍是上次成功取到的值」。
- **反向对照（不吃掉真实空态）**：读成功且**真为 0 单** ⇒ 照旧印「共 0 单」；真无数据 ⇒
  「暂无订单数据 / 暂无销售额数据 / 暂无近期订单 / 暂无排行数据」照旧显示。
- **重试也算一次「真取到」**：点「只重试失败项」成功后，计数位与空态**回来**（改前只清失败标记
  不记历史值 ⇒ 重试成功了这两类断言位却再也不出现，属症状漂移）。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/pages/dashboard.test.tsx` 的 #6715 六条 —— 冷启动全挂 ⇒
  ① 横幅只说「没有取到数据」；② 屏上不出现「共 0 单」与任何「暂无…」；③ 真 0 / 真无数据 ⇒ 照旧显示；
  ④ 有历史值后失败 ⇒ 保留原承诺与上次成功值（不清零）；⑤ 单块失败不连坐；⑥ 重试后真值回来。
- **类级元守卫**：`tests/unit/dashboard-read-failure-claims-guard.test.ts` + 单一源
  `frontend/admin-web/scripts/dashboard-read-failure-claims-scan.mjs` —— 「读面失败时的**事实性断言**
  不得与失败面同屏」：`共 … 单` 计数断言与「暂无…」空态断言必须有**在场门**（`blockEnabled(…)` /
  `!readFailed` / `'—'` / `EMPTY_VALUE`），行内判不出门的逐点进 `PINNED_GATE_LINES`（每条要写清
  **点 / 门 / 运行时出口**三重锚，全部逐字机器核），两个台账**只许缩短**。
  与 #6701 的 `scripts/derived-zero-fallback-scan.mjs`（金额 / 数量展示位的零值字面量回退）
  **边界**：本判据只认「`共 … 单` / `暂无…`」文本形态，与零值回退**形态不相交**（判别力自证里
  逐条钉住「`?? 0` 形态必须不报」），两份台账互不判僵尸。

### 余料台账读不到时不再说成「没有权限」、也不再印「共 0 块」（2026-10-10，issue #6702）

`/production/remnants` 的读面失败（真机注入 `GET /api/admin/production/remnants**` ⇒ 500）修前同屏出现三样：
文案一律说「余料台账读取失败（**可能是当前岗位没有「工艺配置」权限**）」、计数行照旧印「**共 0 块**」、
页面 22 个 `data-testid` 里**没有任何失败锚点**。前两条各自都是「界面说的话与事实不符」：
商家被告知去找管理员开一个**跟本页无关**的权限（「工艺配置」属算料配置域），同时又把「读不到」
说成「一块余料都没有」。

- **改后（按状态分流）**：`403` 才谈权限，且说的是**本页**对应的读码（生产管理查看权限）；
  其余（服务未起 / 超时 / 5xx / 网络）只说事实 + 下一步 ——「余料台账暂时读不到（读数服务暂时不可用）
  —— 请稍后重试」。范式同 `settings` 页的 `calcReadErrorCopy`（issue #6580）。
- **计数不再撒谎**：读失败时计数位印 `—`（未知 ≠ 0），并且**分页控件同样不渲染**
  （不会出现「共 0 条」那一半）；放开注入后计数恢复成**服务端真 total**（租户实测 332）。
- **失败锚点 + 真重试**：`data-testid="remnant-ledger-load-failed"` + 「重试」出口
  （`remnant-ledger-retry`，点击**真再发一次请求**）。
- **同族另一处只登记不修**：`stock-ledger` 两处 `catch` 与修前形态同族（500 也说「可能是当前岗位
  没有「商品管理」权限」）—— 它的写面不在本单，已逐条登记进类级台账并另开跟踪单 **#6707**，
  台账只许缩短（修好后同批删条目）。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/pages/production-remnants-read-failure.test.tsx` —— 注入 500 ⇒
  ① 不得出现「共 0 块」（计数位是 `—`）；② 文案不得含「没有…权限」式归因、不得出现「工艺配置」；
  ③ 失败锚点 + 重试出口存在；④ 放开注入后点重试 ⇒ `ledger` 被调第二次且计数恢复 **332**；
  ⑤ 注入 403 ⇒ 才谈权限、且同样不印「共 0 块」。修前红证 = 5 条各自在**自己那条判据**上红。
- **类级元守卫**：`tests/unit/read-failure-copy-attribution-guard.test.ts` + 单一源
  `frontend/admin-web/scripts/read-failure-copy-attribution-scan.mjs` ——
  「**读面失败不许把失败说成别的原因**」：A = 读失败仍印计数/金额的零值；B = 非 403 被归因成权限；
  **未登记即红**、已改对的页面做**正向核**（锚被拆 ⇒ 红）、台账**只许缩短**且条目须仍真命中其形态。
  与 #6701 的工作台金额面（`scripts/derived-zero-fallback-scan.mjs`）**边界**：`dashboard/` 目录
  有意让给 #6701，本扫描器排除它，两份台账不重叠。

**边界（如实登记）**：类级判据只认**逐行源码文本形态**（多行 JSX、以及「先把 `?? 0` 存变量再上屏」
的数据流形态会漏判）；B 的「这一行读不读状态码」是行内判据（状态码比较与 `setError` 分处两行的
形态会假红，本仓未实测到）；本单修前那句「可能是…工艺配置…权限」因措辞夹字**检不出**，
由实例判据逐字承担（如实登记，不放宽成 2 处假红）。

### 工作台读面失败不再把金额画成 ¥0：金额/待办/洞察句一律显示「—」，真 0 仍显示 0（2026-10-10，issue #6701）

商家电脑端 `/dashboard` 在**经营数据读面失败**时，屏上**同时**出现两种信号：失败面
（「数据加载失败：经营数据与待处理、趋势图、近期订单、商品销量排行、订单状态分布」+「只重试失败项」）
**和**金额卡上的 `¥0`（「今日暂无新订单，销售额 **¥0**」、本月销售额同现；屏上 `¥0` 共 3 处）。

- **为什么会误导**：「今天销售额 ¥0」会被读成「**今天没卖出去**」⇒ 商家据此做**错误经营判断**
  （涉钱 + 商家第一屏）；而且它还会**派生**假读数（客单价 = 0 ÷ 0）；同屏两处信号互相打架。
  根因 = 展示位把「**没读到**」折成「**真 0**」（`todaySales={stats?.todaySales ?? 0}` 一族）。
- **改后**：读派生的金额 / 计数 / 待办 / 洞察句在「没读到」时一律渲染 **`—`**（本仓既有形态，
  与 bmini 侧 `formatYuan` 的守卫同一口径），**不再 `?? 0` / `|| 0`**；
  **真 0 仍显示 0**（真实零销售不会被画成「—」）；失败面的措辞与金额区一致（都不说 0）。
  另外「数据更新时间」只在**真有块取到**时刷新（全挂 ⇒ 明说「本次未能取到数据」），不伪造新鲜度。
- **判据**（`frontend/admin-web`，定点 vitest）：
  - **实例判据**：`tests/unit/pages/dashboard.test.tsx` 的 #6701 三条 —— mock 统计接口失败 ⇒
    ① 四张金额/计数卡含 `—`；② 非 SVG 屏面**不含** `¥0`；③ 洞察句说「没读到」而不是「今日暂无新订单」；
    ④ 点「只重试失败项」放开失败后**变回真实数值**；⑤ 真 0（接口成功返回 0）仍显示 `¥0` / `0`；
    外加 `tests/unit/components/TodayOverviewBar.test.tsx` 的 null 分支。
  - **类级元守卫**：`tests/unit/derived-zero-fallback-guard.test.ts` + 单一源
    `frontend/admin-web/scripts/derived-zero-fallback-scan.mjs` —— 「`?? 0` / `|| 0` / `|| '0'`
    落在**读派生展示位**（金额 / 数量 / 计数 / 占比、格式化调用实参）⇒ **未登记即红**；
    台账 `LEDGER` **只许缩短**（本包归零）；判据面不得缩水；判别力自证（坏形态与正确形态各跑一遍）。
- **边界（如实登记）**：类级判据只扫**工作台文件族**（`dashboard/page.tsx` + `src/components/dashboard/**`）；
  全仓同类存量实测另有 4 处（`finance` / `inbound-orders/new` ×2 / `orders/new`，属别的写面，本单未改、未收编）；
  只认**直接落位**的形态（经中间变量 / `{...props}` 传递的 `?? 0` 判不出来，由实例判据兜）；
  `TrendChart` 的 y 轴刻度 `¥0`（坐标轴下限）**有意不判**。

### 读不到时不再印「共 0 条」：列表页计数行与共享分页标注「不可信」，并给出常驻的失败提示与重试入口（2026-10-10，issue #6703）

后端不可用（`/api/admin/**` 注入 500）时，失败**只由瞬时 toast 宣告**（约 4 秒就消失），
而**常驻面**上仍留着事实性断言：「**共 0 条**」/ 分页控件的「**共 0 条记录**」/ 汇总卡片的
「**¥0.00**」—— 商家看一眼提示回到屏幕，只剩零，会读成「今天没有订单 / 没有客户 / 本期没进账」。
`total` 的初值本来就是 0，读失败时没有任何地方告诉它这个 0 不可信（与 #6691「读面故障不得画成
空态」同族，承载体从**列表**换成了**计数行**）。

- **计数行改成「与失败面同源」**：`/orders` 页尾的「共 N 条」、`/stock-ledger` 的「共 N 条」
  在**读面失败标记**置位时印 `—`（不再印 0）；`/finance` 汇总卡片读失败时金额位印 `—`、
  笔数位说「笔数没读到」（改前是 `¥0.00` + 「0 笔」—— 同一次故障两处都在断言「真的没有」）；
  共享 `components/ui/Pagination.tsx` 新增
  `totalReliable`（默认 `true`）—— 调用方在读失败时传 `false`，控件印「共 — 条记录」且不再显示
  「第 X-Y 条」。**正常路径的显示一字未改**（缺省即 `true`，其余调用方零改动）。
- **失败态常驻 + 真重发**：`/orders` `/finance` `/customers` `/after-sales` `/knowledge`
  `/stock-ledger` 补上持久失败提示（`orders-load-error` / `finance-load-error` /
  `customers-load-error` / `after-sales-load-error` / `knowledge-load-error` /
  `stock-ledger-error` 一族）与「重新加载」出口 —— 点它是**真重发**请求，成功后计数行恢复真实
  total。失败时**不冒充空态**：不再说「暂无售后工单 / 暂无知识卡片 / 暂无库存流水」。
  形态抽成共享小件 `components/common/ListLoadError.tsx`（一套写法覆盖 6 页，不复制 6 份）。
- **类级固化**：新增单一源 `frontend/admin-web/scripts/count-row-derived-scan.mjs` ——
  「计数行由**一个可能失败的读**派生（`共 … 条` 或共享分页 + `setXxxTotal`）」而文件里**没有**
  列表读面失败锚 ⇒ 未登记即红；豁免台账**只许缩短**，正向核钉住失败锚被删即红。

**边界（如实登记）**：`/employees` `/notifications` `/products` 与工人档案面板是同族存量债
（如实记账在扫描器台账里，归后续包）；`/production/remnants`（#6702）与工作台金额面（#6701）
不在本单射程。

### 余料台账「共 N 块」现在真能翻到底：接上共享分页（页码 + 每页条数），不再只拉前 100 条（2026-10-10，issue #6697）

`/production/remnants` 修前请求里钉死 `page: 1, size: 100`，而屏上照旧渲染服务端给的
`page.total`（租户 25 实测「**共 332 块**」）⇒ **232 条（70%）没有任何入口**：
商家按那行字去数、去找，找不到就以为数据丢了（与本批「读失败伪装成空态」同族：界面承诺与事实不符）。

- **改后**：复用仓里已有的共享 `Pagination`（`customers` / `after-sales` / `knowledge` /
  `production` / `finance` / `notifications` 六页已在用，不新造控件）—— 表格下方给
  「共 N 条记录（第 X-Y 条）」+ 页码 + 「每页条数」（10/20/50/100，**默认 100 = 修前的一次拉取量，
  首屏观感不变差**）；**翻页真发请求**，全部 `total` 条都可达。
- **两个口径同源**：上面那行「共 332 块」与分页控件的 total 都是**服务端**回的同一个读数
  （前端不重算、不猜）；改筛选条件时回到第 1 页（不把商家停在一个不存在的页上 = 空表）。
- **同形态两处只登记不修**（issue #6697 正文口径；实测该租户 `roles.total = 7`、  `processing-items.total = 3`，均远小于 100 ⇒ 当前无可见危害）：`roles` / `orders/new`；
  类级台账里逐条登记，条目只许缩短。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/pages/production-remnants-paging.test.tsx` —— mock `remnantApi.ledger`
  回 `total = 250 / size = 100`（服务端按页回**不同**的行）⇒ ① 屏上出现分页控件（真 `Pagination`，
  不 stub）；② 点第 2 页 ⇒ **最后一次请求参数 `page` 从 1 变 2**、渲染换成第 2 页的行；
  ③ 换每页条数 ⇒ 回第 1 页且真发新 `size`。修前红证：源码逐字 `page: 1, size: 100` 且零分页引入。
- **类级元守卫**：`tests/unit/lib/displayed-total-reachability-guard.test.ts` + 单一源
  `frontend/admin-web/scripts/displayed-total-reachability-scan.mjs` ——
  「**屏上显示了 total ⇒ 该集合必须可达**」：`production/**` 里命中 A（分页信封 total 上屏）/
  B（请求钉死 `page:1, size:100`）/ C（屏上写「共 … 条」且引 `.total`）且**没接**共享分页的页面
  ⇒ **未登记即红**；已改对的页面还做**正向核**（接线锚被拆 ⇒ 红）；台账**只许缩短**（现取条数 +
  条目须仍真命中其声明的形态）。

**边界（如实登记）**：类级判据只扫 `src/app/(dashboard)/production`（本缺陷所在族），
**不声明全站覆盖** —— `roles` / `orders/new` 两处 B 形态在面外、机器核不了（由条数上界 + PR 评审兜底）；
只认源码文本形态（多行 JSX / 自造分页控件会漏判）。

### 手机端「数据」页：服务端返回 200 但数据为空时，金额卡不再印出 `NaN元`（2026-10-10，issue #6685）

员工手机端 bmini「数据」页在**服务端 200 + 空 data**（`{}` / 缺键）时，「今日销售额」「本月营收」
会渲染成 **`NaN元`** —— 商家屏上出现 `NaN` 读起来是「系统坏了」，而且**这是钱**。

- **改后**：空 / 缺值 / 非有限数一律显示 `--`（与旁边「今日订单」「活跃会话」同款形态，
  且占位后面**不再挂「元」**）；真给 `0` 仍显示 `0.00`（「没有这个数」≠「数是 0」）；
  涨跌幅缺值也落 `--`（不再被当成「持平 +0.0%」）。
- 只改**展示层**（`frontend/bmini-app/src/services/dashboardService.ts` 的 `formatYuan` /
  `formatPercent` + 数字卡渲染），**不动后端口径**、不把「空」当 0。
- 类级固化：新增元守卫 `frontend/bmini-app/tests/money-format-guard.test.ts`
  （bmini 侧所有「形参含 number 且返回 string」的格式化函数必须有有限性守卫，未登记即红）。

### 商家电脑端：右下角黄金策浮球不再压住长列表「操作」列（2026-10-10，issue #6687）

admin-web 满宽表格页（本例 `/products`）的右下角常驻 AI 助手浮球
（`fixed bottom-6 right-6 z-50` 的 56×56 按钮）与表格「操作」列相交 ⇒ 滚到右端时
**点「推荐」实际打开的是 AI 助手**（命中测试实测），观感上还会读成「这一行没有『推荐』」。

- **改后**：`(dashboard)` 布局的 `<main>` 预留右侧安全区（`pr-20` = 80px ≥ 浮球 56px + 16px 余量），
  并把 `/products` 表格的最小宽度由 1200 收到 1120（1200 是在 1440 宽屏上**硬撑**出来的宽度，
  多出来的部分全在横向滚动区里）⇒ 表尾「操作」列的可点区域移到浮球矩形之外。
- **不改** AI 助手面板自身行为，也不改浮球作为黄金策入口的定位（见 UI-011）。
- 类级固化：新增 `frontend/admin-web/tests/unit/floating-assistant-safe-zone.test.ts`
  （几何关系判据：安全区 ≥ 浮球宽 + 16px、宽表不得硬撑出宽于容器的宽度）；
  另附可复用几何探针 `frontend/admin-web/scripts/fab-overlap-check.mjs`（对任意页面断言
  「浮球矩形内不存在其它可点元素」）。
### 算料配置读不到时只留一处提示：一行「算料配置加载失败，请稍后重试」+ 右侧「重试」，不再叠一条 toast（2026-10-10，issue #6669）

`/settings` 的「算料口径」域读不到配置时，同一个故障会在**一屏之内报好几遍**（红条 / 徽标 /
数值位 / 底部再一行）。本批收口最后一处（面板底部的「算料配置加载失败，请稍后重试 [重试]」）：

- **改后**：公式编辑面读不到时**只留一处**失败摘要（一行文案 + 右侧「重试」按钮），
  面板**不再自己弹一条 toast** —— 全站请求失败已由接口层统一提示一次，面板再弹一遍就是同屏两处。
- **撤的是重复、不是可见性**：失败仍在屏上（那行摘要常驻），出口也还在（「重试」就地重发读面）；
  读不到时**不画**公式控件与保存按钮（不拿旧值 / 默认值冒充读数）。
- **同一形态的兄弟挂载**（`/production/routings` 的工艺配置板「算料配置」页签）逐字同源，
  属 v2 要拆掉的那一份 ⇒ 本批**如实登记**（进类级台账），不在本批改它的码。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/components/CalcFormulaPanel.test.tsx` 判据 ③ —— `mock` 读接口 `reject`
  （**不依赖真实服务不可达**）⇒ 断言面板内失败文案节点**恰好 1 处**、可点「重试」入口**恰好 1 个**、
  本面板 `toast.error` **零调用**；另配读成功对照（不是恒显失败）。
- **类级元守卫**（并入既有那条）：`tests/unit/read-failure-empty-state-guard.test.ts` + 单一源
  `scripts/read-failure-empty-state-scan.mjs` —— 扫「同一个 `catch` 里既有内联失败文案、又 `toast.error()`
  播报同一次失败」的形态：**未登记即红**、台账 `DUP_LEDGER` **只许缩短**（失效即红），
  并带判别力自证（坏形态判红 / 只留一处的形态不红 / 写面 `toast.success` 不红）。

**边界（如实登记）**：类级判据只扫 `src/components/production-config`（实测全仓 `src` 按该形态
也只命中该目录的 2 处）；**不声明**全站覆盖。

### 读面故障不再画成「空态」：入库单 / 商品搜索 / 规格明细 / 发货明细 / 加工项目录读不到时都说「没读到」并给重试（2026-10-10，issue #6691）

`#6663` 立的类级元守卫在最新 main 上仍报 7 处「读失败被画成空态」——危害是**商家会以为数据没了**
（原话形态：「我的入库单怎么全不见了」）。本批逐点把**故障**与**空数据**分开（复用既有形态，
不新造组件），每修一点同批删掉台账里对应条目 ⇒ 台账**归零**：

- **入库单列表**：读失败 ⇒ 改前 `setRows([])`、页面显示「暂无入库单」（= 谎报「你没有入库单」）。
  改后失败行「入库单加载失败 —— 没读到数据」+ **重新加载**；真的没有数据时仍是「暂无入库单」。
- **新建入库单 · 商品搜索**：搜索失败 ⇒ 改前画成「输入关键词搜索商品」（= 把故障说成「你还没搜」）。
  改后「商品搜索失败 —— 没读到数据」+ **重试**。
- **新建入库单 · 规格明细**：选中商品后明细读失败 ⇒ 改前画成「该商品还没有 SKU，请先在商品详情维护 SKU」
  （把**读故障**说成**数据事实** ⇒ 商家去商品详情白找一遍）。改后「规格读取失败」+ **重试**。
- **订单详情 · 发货明细**：读失败 ⇒ 改前只有 `console.error`，屏上分不出「还没取到」与「没取到」，
  而这一块决定纸面数量列印的是**实发**还是**订单数量**。改后页面顶部失败行（说清「数量列会按订单数量打印」）
  + **重试**（只重发这一条读面）。
- **新建订单 · 加工项目录**：读失败 ⇒ 改前目录空着，与「这家店根本没配加工项」看不出区别。
  改后常驻**一行**提示「加工项目录加载失败」+ **重试**（§31 P1：不随数据增长占屏）。
- **新建订单 · 算料配置**：读失败 ⇒ 按缺省口径试算**且**在「工艺规格」显式提示
  「算料配置未加载（读取失败）—— 本次按缺省口径试算」（静默按缺省 = 商家以为按自己配的口径算，算错钱无人知道）。
- **库存明细 · 商品搜索（灰区）**：同一 `catch` **早已**分两句 —— 失败 =「商品搜索失败 —— 请稍后重试」、
  搜到 0 条 =「没有匹配的商品 —— 换个关键词试试」⇒ 「失败可见」本来就成立，故裁定**满足**并删台账条目；
  本次补上缺的那一半：失败句加 `role="alert"` + **重试商品搜索** 出口。

**判据**（`frontend/admin-web`，定点 vitest）：

- **实例判据**：`tests/unit/pages/read-failure-empty-state-instances.test.tsx` —— 七点各一组
  「失败态**在屏上** + **不冒充空态** + **重试出口真的重发请求**」，失败一律由 **mock 接口 reject** 造
  （不依赖真实服务不可达）；每组另配**对照读数**（读成功且真的空 / 真的没 SKU ⇒ 空态照旧、无重试出口）。
- **类级元守卫**：`tests/unit/read-failure-empty-state-guard.test.ts` + 单一源
  `scripts/read-failure-empty-state-scan.mjs` —— `LEDGER` **归零**（只许缩短 ⇒ 空是本台账的目标形态）；
  本批修好的 6 点同时进 `FAILURE_ANCHORS` **正向核**（删掉失败态锚点 ⇒ 当场红，防「把 catch 改成
  `setError('')` 绕过扫描」），并把它们逐页钉进守卫的「不再命中」断言。

**边界（如实登记）**：类级判据只认**源码文本形态**（`src/app/(dashboard)` 下、清空读数且不表达失败的 catch）；
「失败态渲染得够不够好看 / 文案是否得体」不在其射程（那是 §15.7 真机读图 + 人裁定）。

### 商家后台余项收口：余料匹配不再要商家手输内部 id、报废走弹层、403 说人话、计件金额与财务同口径（2026-10-10，issue #6669）

项目收尾阶段把「试用现场一点就露怯」的几处一次改掉（三维只读审计里剩下的 admin-web 条目）：

- 🔴 **余料台账「小件优先匹配」原本要商家手输 `订单明细行 id`**（界面上无处能看到 / 选到这个 id ⇒
  这个入口对商家**实际不可用**）。**改后**：按订单号 / 客户搜索 → 选中订单 → 点一行明细
  （商品 · 颜色 · 规格 · 数量）即可；内部 id 只在状态里流转，**不上屏**。
- 🔴 **报废原本走浏览器原生 `window.prompt`**（无上下文、无「不可撤销」说明、样式不可控、**不可测**）。
  **改后**：自研弹层 —— 带「哪一块（来源订单 / 尺寸 / 批次 / 缸号）」+「报废后无法撤销」+ 原因必填。
- **客户详情的「跟进记录」页签**正文逐字是「暂无跟进记录，功能开发中...」（试用现场点一次就是把
  「没做完」写在脸上）。**改后**：功能本期不做 ⇒ **收起页签**（不是把文案改软）。
- **客户列表删标签无二次确认**（标签会被客户绑定）⇒ 补确认弹层（写清「客户档案上的标签会一并解除、
  删除后无法恢复」）；「最后互动」原为**无年份**的 `MM-DD HH:mm`，与同域详情页不一致 ⇒
  收敛到既有唯一组件 `DateTimeCell`（`YYYY-MM-DD` / `HH:mm`）。
- **通知中心「全部标记已读」没有在飞行态**（连点发两次请求）⇒ 加 in-flight 闸 + 禁用；
  一条未读都没有时该动作**不出入口**（不留点了没反应的按钮）。
- 🔴 **403 页把内部权限码原样摆给商家**（「当前账号缺少权限 `production:view`」）⇒ 改成
  「你的岗位没有这个功能的权限，请联系管理员在「员工管理」中调整」；权限码只进日志 / 工单。
- **计件工资金额与财务域两套写法**（`¥123456.78` vs `¥123,456.78`）⇒ 涉钱读数口径收敛到
  `frontend/admin-web/src/lib/money.ts` 一处真值（千分位 + 固定两位小数），
  三个域（财务 / 计件 / 商品列表「销售额」）都 import 它。
- **商品列表「销售额」列同一列两种小数位**（`¥25,049` 与 `¥26,099.8` 并存 —— 只给了
  `maximumFractionDigits` 上限、没有下限）⇒ 同上收敛到 `¥25,049.00` / `¥26,099.80`。

**判据**（`frontend/admin-web/tests/unit/**`，定点 vitest）：

- 实例判据：`pages/production-remnants.test.tsx`（余料台账**首条**页面级判据：选择器替代手输 id、
  明细 id 不上屏、`window.prompt` **零调用**、原因必填才落库）、`pages/customers.test.tsx`
  （删标签确认 + 日期带年份）、`pages/customer-detail.test.tsx`（未完成页签不出入口）、
  `pages/notifications.test.tsx`（在飞行态禁用 + 连点只发一次 + 无未读不出入口）、
  `lib/auth-guard.test.tsx`（403 面**不含**权限码）、`lib/money.test.ts`（口径 + 两域同一真值源）、
  `pages/production-piecework.test.tsx`（页面级：六位数金额带千分位）、
  `components/ProductTable.test.tsx`（销售额列：`26099.8` 与 `25049` 同列 ⇒ 同形态）。
- **类级固化**：`lib/no-native-dialog-for-destructive-copy-guard.test.ts` —— `src/**` 全域
  「破坏性动作不得走原生 `window.prompt`」，**未登记即红 + 台账只许缩短 + 判别力自证**
  （历史坏形态必检出、注释/字符串里的同形态不误伤、裸 `prompt(` 也算）。
- 连带修正：`scripts/user-copy-scan.mjs` 的 `SUBTITLE_EXEMPT` **清空**（403 长文案随提取搬到
  `components/common/AccessDenied.tsx`，已在 `SUBTITLE_SCOPE` 之外 ⇒ 不再需要豁免；台账只许缩短）。

**边界（如实登记）**：追加任务 1（`components/production-config/CalcFormulaPanel.tsx` 的第四处重复失败信号，
属 #6662 文件族）与追加任务 2（读面失败元守卫的 8 条存量债删除，依赖 #6663 的 PR #6677 + #6664 的 PR #6673）
**未做** —— #6663 / #6664 两个包**尚未合入 main**（现读数：两条 PR 均 `OPEN`），照实留待后续包收口；
追加任务 3（商品列表销售额小数位）在 #6676 合入 main **之后**完成（本包已 rebase 到它上面）。
### 配置与权限面说真话：读不到就说读不到、验证码失败不再假成功、引擎键名与环境变量名下屏（2026-10-10，issue #6663）

一次只读审计在「企业基础设置 / 岗位权限 / 员工管理 + 登录三页」这一面抓到同一个病的七处形态，
本批逐条改掉（**修的是「页面会不会骗人」**，不是加功能）：

- **验证码发送失败不再说成「已发送」**：改前 catch 里是 `toast.success('验证码已发送（测试模式）')`
  **+ 开始倒计时** —— 商家会等一条永远不来的短信，还要干等 60 秒才能重试。
  改后：明确说「验证码发送失败 —— 请稍后重试；若一直失败，请联系企业管理员核对手机号」，
  **倒计时只在真发出去之后启动**；「测试模式」这类内部态不再上屏。
- **读失败不再伪装成空态 / 关闭态**（三处，是本批最要紧的部分）：
  - **岗位权限**：岗位清单读失败 ⇒ 改前只弹一句 toast、页面落到「**暂无岗位，点击上方按钮新增**」
    （故障被读成「这个企业没有岗位」）；权限目录读失败 ⇒ 权限树整片空且显示「暂无权限数据」。
    改后两处都给**失败行 + 「重新加载」**，并显式说明「这不是没有岗位」。
  - **员工管理**：岗位下拉读失败 ⇒ 改前是**空 catch**（注释写「岗位为空时可手输」，而岗位用的是
    `Select`、**不能手输**）⇒ **建不出员工**且页面一言不发。改后弹窗内给失败行 + 重试。
  - **企业基础设置**：通知开关读失败 ⇒ 改前开关**画成「关闭」**（谎报状态）；简报开关同样。
    改后**不画开关**，改画失败行（「这不代表通知/简报是关闭的」）+ 重试。
- **引擎键名下屏**：算料口径卡片右侧原本用等宽字体印引擎参数键（`per_fold_single` /
  `oversize_width_threshold` …）—— 商家读不懂也用不上，已删（人话标签与口径说明本来就在同一行）。
- **运维指令与内部标识下屏**：手机端入口未开通时原本印的是
  「部署时设置 `NEXT_PUBLIC_BMINI_H5_URL` 后重新构建即可」—— 商家既改不了也不该看到构建细节；
  改成「尚未开通手机版 —— 需要开通时请联系服务方」。工人端页面 / 小件用料尺寸保存失败时，
  原本贴的是服务端原文（`pages：必须是数组（如 ["report","order"]）`）—— 字段名与 JSON 示例不再上屏，
  但**逐条理由一条不少**（「哪一项、怎么改」照旧）。
- **小件用料尺寸表不再发 `NaN`**：尺寸留空时 `Number('')` 会变成 `NaN` 进请求体（且
  `JSON.stringify` 会把它静默写成 `null`），而校验只在服务端、提交后整表一条报错。
  改后**行内逐格**校验（「填大于 0 的数」），有问题就**一个请求都不发**。
- **登录 / 注册 / 改密三页换成全站暖色 token**（客户第一眼就是这三页）：`from-blue-50 via-white
  to-indigo-50` 这类 Tailwind 默认冷色 ⇒ 改成两停暖色渐变（`from-primary-50 to-neutral-100`），
  注册页里散落的 `blue-*` / `purple-*` 一并归到 `primary` / `accent` / `neutral`。
  **顺带避开 `via-*` 中间站**：它依赖 Tailwind base 层注入的 `--tw-gradient-via-position`，
  该变量缺失时整条 `background-image` 会成为无效值而被丢弃 —— **渐变静默不生效**（页面看起来没上色，且没有任何东西会报）。

**类级固化（两件，防同类重新长回来）**：

- **「读面失败不得伪装成空态」元守卫**：扫 `(dashboard)` 下所有页面，凡「catch 清空读数且不表达失败」
  的形态**未登记即红**；台账只许缩短（改对了不删条目 ⇒ 红）；并有**正向核**——已改对的页面必须逐字含失败态锚点。
- **「内部标识」守卫扩网**：原本只扫**源码字面量**，于是 `{param.key}`、环境变量名、
  `Label[键] || 键` 这类**表达式形态永远不判红**。现已扩到表达式兜底 + 服务端下发字符串两类形态，
  并带判别力自证（坏形态各自判红、好文案一条不红）。

**边界（照实登记）**：服务端下发的 `message` 文案本身不在本批射程（那是展示字段分离，另单）；
守卫台账里另登记了 **8 处本包文件族之外**的同类形态（入库单 / 订单 / 发货单 / 库存流水），
归各自的面去改；三页配色**好不好看**仍需真机读图裁定，本批只保证「不再退回另一个产品的配色」。
### 员工手机端（bmini）：底栏不再吃掉最后一行 + 坐席会话状态配色生效 + 收起「没做完」的入口（2026-10-10，issue #6666）

试用收尾，按移动端只读审计 + 线上实测（`app.migaozn.com/b/`，390×844，API 全桩、零写请求）逐条修：

- **底栏吃掉最后一行（P0，实测）**：`MerchantTabBar` 是 `position: fixed` 的浮层、**不占流内空间**，而
  「数据 / 坐席 / 我的」三页只留了 24 设计 px ⇒ 数据页滚到底后最靠下的**叶子文本** bottom = **799.5px**、
  底栏 top = **794px**（零安全区压 5.5px；按 iPhone 安全区 34px 推算**整行落在底栏之下＝看不见**）。
  改后三页与聊天页**同源**：`box-sizing: border-box` + `padding-bottom: calc(50PX + env(safe-area-inset-bottom))`。
  🔴 **类级固化**：谁挂底栏谁留位 —— 未登记即红、台账只许缩短（`frontend/bmini-app/tests/tabbar-content-inset.test.ts`
  + 台账 `frontend/bmini-app/tests/tabbar-content-inset-ledger.json`）；几何复算 =
  `acceptance/2026-10-09-bmini-three-fixes/bmini-geometry-probe.mjs` 的 `tabbarInset`。
- **坐席会话详情的状态配色一次都没生效（确定性缺陷）**：状态类名写在**单引号**里
  （`className='… detail-header__status--${detail?.status}'`）⇒ 类名是字面量，waiting / active / ended 三套配色
  一条都没应用过。改为模板串；并补**类级判据**「`className` 里出现 `${` 时承载引号必须是反引号」（全仓扫，
  台账只许缩短，`tests/className-interpolation.test.ts`）。
- **商品卡收起「查看详情」入口**：它点了只弹一句「开发中」提示 —— 试用现场点一次就等于把「没做完」写在脸上。
  卡片唯一动作 = 「去下单」（把商品名带进对话下单流程）。
- **SSE 失败不再把技术原文拼进 AI 气泡**：原气泡是「抱歉，发生错误: 请求失败: 500」⇒ 改成一句人类可读的
  「抱歉，这条消息没能回复，请再发一次。」；技术原文只进 console；顶部横幅不再复述同一句（§31 P2 信息不重复）。
- **「数据」页失败态 ≠ 空态**：经营数字 / 待办两条链改为三态（`ok` / `forbidden` / `error`）—— 403 说「无权限」、
  失败给一行「点此重试」，不再渲染一排 `--`，也不再拿「暂无待办，AI 正在处理中」冒充失败。
- **时间口径收敛到一处**：新增 `frontend/bmini-app/src/utils/datetime.ts` 的 `formatMessageTime`
  （今天 `HH:MM` / 非今天 `MM-DD HH:MM`），替换对话气泡 / 坐席详情 / 坐席列表 / 数据页待办**四份各不相同**的
  `slice(...)` 写法。

**照实登记（未做 / 边界）**：① 登录页「获取验证码」失败后**不进冷却是有意保留**（既有判据明写「不把失败装成
成功」，改它等于把失败装成已发送）；② 坐席会话详情页「键盘弹出时输入区是否可见」本机判不了
（几何实测 `inputBelowViewportPx = 0` ⇒ 静态无遮挡），留 §15.7 真机确认；③ `pages/production/index` 不在
本轮清单内 —— 它**不挂底栏**（不是 tab 页），审计把它列进来不成立。

### 官网四页与登录 / 注册的首屏不再是「加载中...」空壳（2026-10-10，issue #6665）

用户可见面：`migaozn.com` 的 `/`、`/about`、`/services`、`/contact`，以及 `/login`、`/register`，
**水合完成前**的可见 DOM 此前恒为 6 字符「加载中...」（生产 `curl` 恒 503 B、`h1/h2/nav` 各 0）
—— 分享预览、搜索引擎、无 JS / 慢网环境第一眼看到的都是转圈。

**改后**：根布局的会话门控按 `frontend/admin-web/src/lib/auth-redirect.ts` 的 `PUBLIC_ROUTES`
（**既有单一真值源**）在首屏就放行公开面 ⇒ 正文与 `h1` 进初始 HTML；
**受保护业务页的跳转行为一条不放宽**（未登录访问 `/orders` 仍跳登录，首屏仍不吐业务正文）。

### 官网静态资源与抓取指引不再被 307 吞掉 + 分享元数据单一真值源（2026-10-10，issue #6665）

- `robots.txt` / `sitemap.xml` / `favicon.svg` / `og-image.png` 此前在裸域上**全部 307 回首页**
  （`proxy.ts` 的 matcher 没排除静态路径）⇒ 现在直达 `public/`；裸域上不存在的路径改为 **404**
  （此前静默回首页，把所有 404 变成假 200）。
- 分享预览补上**真实存在**的 `public/og-image.png`（1200×630，可用 `node scripts/gen-og-image.mjs` 复算）；
  站点地址收敛到 `(corporate)/layout.tsx` 的 `metadataBase` + `alternates.canonical` 一处真值源，
  `www.migaozn.com` → 裸域 **301** 归一。
- 官网小标签不再套对中文无效的 `uppercase`；金色收敛到 `src/lib/brand-palette.ts` 一份
  （页面用 token 类，观感逐值不变）。

### 联系页不再出现「留言提交成功」假成功（2026-10-10，issue #6665）

留言表单按用户裁定**隐藏**（原表单只做本地 `setTimeout` 800ms 就渲染绿框「留言提交成功」并清空，
全仓无任何留言接口）⇒ 页面保留四类常见诉求、常见问题与入驻通道，并去掉指向留言的承诺句与
「留言咨询」CTA（改为「联系我们」）。重启条件 = 用户提供真实联系方式或留言后端接口上线。

### 机台屏上不再字面显示 Markdown 记号（2026-10-10，issue #6679）

机台页（一体机触摸屏）未登录那句提示把 `**当前工人**` 的星号**原样印在屏上**（真 Chrome 1024×768 截图 +
`body.innerText` 均读到 —— 该行由 PR #6675 / issue #6667 引入，属**修复自身带入**的缺陷）。

**改后**：记号换成真正的强调元素 `<strong>`，屏上读数是「这台屏上扫的活记在**当前工人**名下 ⇒ 请先登录
（工号 + PIN）」的纯文本形态（无星号）。文案口径一字未动 —— 只去掉书写记号。

**判据**（`frontend/worker-h5/tests/worker-h5-plain-text-guard.test.mjs`，5 条；`node --test`）：
① 机台页四态 + 报工页三态**真渲染**文本零成对记号；② `frontend/worker-h5/**` 源码（去注释后）零成对记号；
③ 判别力自证（注入 ⇒ 必红；`3*4` / `*必填` / `wh5-machine__panel` / `__requestId` ⇒ 不误伤）；
④ 反向对照（未登录那句**确实**渲染出来，防空跑）。
红读数：修前 `node --test frontend/worker-h5/tests/worker-h5-plain-text-guard.test.mjs` **3 红 / 2 绿**
（`machine.mjs:541` 命中）；修后 **5 绿 / 0 红**；全包 184 条全绿。

**边界（如实登记）**：① 注释里的记号**不算**缺陷（仓库注释风格就是双星号强调）⇒ 扫描前剥注释，
边界有实证用例；② 反引号代码段（`` `**x**` ``，文档在讲记号本身）不判红；③ 扫描面 = 显式文件名集合
（`src/**/*.mjs` / `*.html` / `src/styles.css`），新增文件须显式加入 —— 不放宽、不递归吞 `tests/`。

### 车间现场端能自救了：机台页有登录入口、有「切换工人」，手机报工不再连点两笔（2026-10-10，issue #6667）

用户勾选的收尾范围含**车间现场端**（机台页 + 报工页），现场条件是**手套 + 弱光 + 弱网**。改前有四处
走到屏前就卡住：屏上写着「请先登录」「或手工输入短码」，而**那两件事在这块屏上都做不到**；手机报工按钮
连点两下没有任何反馈；共用设备上换班时**身份不会跟着换**（下一班的报工可能记到上一班头上）。

**改后**：

- **机台页未登录 ⇒ 屏上有一条真的登录入口**（指向 `/w/`，48px 可点；改前全文件零 `<a>`、零「登录」字样
  —— 车间里盯着这块屏的人无路可走）。仍**不**把登录表单搬进机台页：本页刻意零文本输入元素，
  那是「扫码枪的字符不被中文输入法吃掉」的护栏。
- **不再提示做不到的事**：机台页删掉「或手工输入短码」（本页没有任何输入框），错误态只说「请再扫一次
  水洗唛（同一张码再扫 = 领下一道）」。
- **旧码降级态有出口**：套清单里没有手上那张码时，屏上给「重扫」（改前只有页头的切换/登出 ⇒ 死屏）。
- **手机报工按钮加 in-flight 闸**：提交中按钮 `disabled` + 「提交中…」；连点两下**只发一笔**。叠在既有
  幂等键之上 —— 键保证「服务端只算一次」，闸保证「客户端只发一次」。
- **429 不再把技术原文印在卡片上**：网关卡限流（无业务话术）时给「网络繁忙，请再按一次」；技术原文
  只进日志面（`err.technical`）。服务端给了业务 message 时**一律用服务端的**（口径不变）。
- **机台页有「切换工人」**：一键清掉本机身份并回登录页（共用设备上换班时，钱不再记到上一个人头上）。
- **触屏反馈**：可点元素加 `touch-action: manipulation`（双击缩放不再吃掉第二下点击）+ `:active` 按下反馈。
- **「部位备注」带上它挂的商品行名**：多部位单里工人一眼认出说的是哪一幅帘。

**判据**（每条都实测过红 → 绿；`frontend/worker-h5/tests/worker-h5-6667-field-usability.test.mjs`
22 条全绿；把实现撤回 ⇒ 同一份测试 **18 红 / 4 绿**）：
同文件的 ①~⑦ + 触屏两条；真浏览器几何读数（计算样式 + 盒子尺寸，`touch-action` / `:active` / ≥44px 命中区）
由 `scripts/probe-worker-h5-touch.mjs` 出（本机 Chrome + CDP，零依赖；10 条全绿，原始读数见
`acceptance/6667-field-touch-probe.json`）。

**照实登记的边界（未做）**：① 机台页**空闲超时自动回登录态不做** —— 机台是常驻屏，「没人动」≠「没人用」
（工人把料搬过来那几分钟也算空闲），自动踢人会把「计件归属错」换成一个新的「活干不了」现场故障；
本包只落**人主动切**这条最小可行动作。② 发货面（`shipment.mjs`）仍**零入口**（`/w/` 暂无对应面）
—— 试点期不做，重启条件见 PR。

### 工人端报工卡上不再出现「请求失败（HTTP 429）」（2026-10-10，issue #6642）

用户截图：「请求失败（HTTP 429）」，并让去云服务器查日志。

**现场（线上日志实测，SWAS `migao-deploy-nginx-1`）**：2026/10/10 08:12:10，**同一条工人会话在约 4 秒里打出
92 个请求**（15–23 req/s），被 nginx `worker_sess`（2 req/s、burst 60）拒了 4 条 —— 被拒的**只有两个读面**
`GET /api/worker/me` 与 `GET /api/worker/production/current-worker`；**报工写面（扫码 / 完成）一次都没被限流**。

**两个病（各自独立）**：

- 页面回到前台时会做一次**后台对账**（核对工人身份 + 页面权限），它挂在「可见性变化」上 ⇒ 事件一多就
  **「一事件一轮请求」**，把对账放大成 15–23 req/s；
- 对账失败走了报错总出口 ⇒ 工人**没点任何东西**，**报工卡上却出现红字**「请求失败（HTTP 429）」。

**改后**：① 对账**单飞 + 最小间隔 5 秒**（一次事件风暴只允许一轮 = 2 个请求）；
② 对账失败（429 / 5xx / 断网）只在屏上给一句「与服务器核对没成功（网络不稳）：不影响报工，回到本页会自动再核对」，
**不再占用报工卡的错误位**；唯一例外 = **401 / 会话过期**：仍回落登录页（这一条一字未动）。

**照实登记**：那 4 秒的**触发源仍未查清**（nginx 日志不记 UA / session 明细，判不了是谁把可见性事件打成了风暴）
—— 本次保证的是「**无论谁触发，请求都有界、且不污染报工卡**」，**不是**「已找到并消灭了触发源」。
（同一台设备当天 09:30 前后还有 69 次页面加载，属另一种形态，另单跟踪。）

**判据**：`frontend/worker-h5/tests/worker-h5-scan-complete.test.mjs` ⑩（20 次可见性事件 ⇒ 恰好 2 个请求；改前实测 39 个）
/ ⑪（429 ⇒ 报工卡无 `wh5-error`、只有「不影响报工」提示；401 ⇒ 仍回落登录页）。**撤掉修复 ⇒ 这两条必红**（实测）。
### 接待 / 发货 / 订单三面的「状态与反馈」收口：失败可见、失败≠空态、确认动作统一走弹框、内部枚举不上屏（2026-10-10，issue #6664）

**改后形态**（用户可见）：

- **转人工接待发送失败可见**：以前发送失败只有控制台报错（且接口返回 `success: false` 时**什么都不做**）
  —— 客服以为回了、其实没发出去。现在失败时输入区上方出现「「<你发的那句>」发送失败，内容已保留，可重试」
  + 重试按钮；**输入内容不丢**、成功才清空。
- **加载失败不再伪装成「暂无」**：`/agent-workspace/human-sessions`（会话列表与右侧对话区）与
  `/shipments`（发货单）在接口失败时显示「加载失败 + 重试」，不再显示「暂无转人工会话 / 暂无发货单」。
- **确认动作统一走自研弹框**：订单列表的「确认付款 / 确认收货」与加工单的「开始加工 / 加工完成」
  不再用浏览器原生 `confirm`，改为写清动作与**不可撤销**说明的弹框，**点确定在飞时按钮禁用**（防连点重复提交）。
- **内部枚举不上屏**：物流状态（`in_transit`）、订单状态、发货单来源、售卖方式（`bulk_cut`）一律显示中文人话；
  出现没见过的值时显示「状态待确认 / 未知来源 / 未知方式」，**不再把英文内部键直接印在界面上**。
- **日期口径收敛**：接待工作台、订单详情 / 物流轨迹 / 状态时间线、售后工单详情的时间统一走
  `common/DateTimeCell`（日期 + 时刻两行），不再是「有的只有 HH:mm、有的是 MM-DD」的多套口径。
- **备注不再只有鼠标悬停可见**：订单备注的浮层现在**点击、聚焦、回车 / 空格**都能打开（平板触屏可读），
  Esc 收起。
- **发货单金额不再重复币符**：发货页「订单实收款」由「¥1,000.00元」改为「¥1,000.00」。
- **售后新建工单搜订单无结果时**：显示「没有找到匹配订单，请确认订单号 / 客户姓名 / 手机号」，
  不再什么都不显示（以前分不清「没搜」和「没这条单」）。

### 商品改价失焦即落库、存草稿失败不再谎报已存（2026-10-10，issue #6662）

商品域两处**静默失败**（商家会因此不再信任系统里的数字）：

- **SKU 行内改价**：改完单价点一下别处（失焦）—— 改动**无声消失**（没请求、没提示、框收起来了）。
  改后：**失焦 = 保存**（与 Enter 走同一段落库路径）；价格没变则直接收起；坏值（清空 / 非数字 / 负数）
  显式拒绝并**保留编辑态**；保存失败也**保持编辑态** + 明确提示，不再静默回退。
- **「存草稿并离开」**：表单不完整时点它 —— 弹窗关了、**草稿没存、人也没离开**（校验失败是早退、
  不抛异常，而关弹窗写在 `finally` 里 ⇒ 最常见路径 100% 命中）。
  改后：只有**真的提交成功**才关弹窗并离开；失败则弹窗保持打开 + **逐条列出还差什么**并说明「草稿未保存」。

同批三处口径收敛（顺带）：商品详情的**未识别规格键**不再当标签上屏（值改挂「其他」一行，
键名只出现在「键：值」文本里）；库存单位三处（商品详情 / 商品表单 / SKU 矩阵）收敛到**单一源**
`STOCK_UNIT`（原来表单尾缀写「件」、矩阵表头写「米」，而库列与 `getTotalStock()` 汇总口径都是米）；
商品列表的长标题补 `title`（`line-clamp-2` 截断保留，悬停可读全文）。

### 直连打印机的洗水唛纸面改成与「打印预览」同一张（2026-10-10，issue #6656）

用户逐字：「**直连打印机打印的样式和水洗唛预览打印的样式完全不一样，能不能做成一样的**」。

**改前**：同一条加工单的水洗唛有**两条通道、两套版式** ——

- 「打印任务卡」（系统打印 = 预览那张）：加工单号 / 客户 / 第 N 套共 M 套 / 部位 / 件名 / 色号 / 用料 /
  宽高 / 加工方式 / 订单 / 交期 / 备注 / 算料公式 + 底部二维码 + 扫码报工 + 大字短码；
- 「直连打印机打印」（蓝牙免驱动）：纸上**只有**二维码 + 大字短码 + 一行「件名 · 部位」。

**改后**：两条通道读**同一份有序字段清单**（`frontend/admin-web/src/lib/wash-label-content.ts` 的
`washLabelRows`）—— 纸面逐行一致、行序一致；直连那张的几何改读与预览**同一份介质** `label-50x60`
（纸长 **60mm**：改动前位图写死 40mm，而这张单的实际内容就有 43.7mm，40mm 卷装不下）；
字号也对齐预览（表头 7pt 粗体 / 正文 6pt / 短码 8pt 粗体 / 行高 1.2 / 内边距 1.2mm / 二维码 11.906mm）。

**两处物理边界（照实登记，不是漏做）**：

- **宽度**：预览印在 50mm 纸上，而标签机打印头只有 384 点 = **48mm**（`print-media.json` 已登记
  「50mm 纸右侧约 2mm 打不到」）⇒ 直连那张字段齐全、整体窄 2mm；
- **清晰度**：203dpi = 8 点/mm，6pt 汉字约 17 点高 —— 能画，但比浏览器渲染毛糙；真机纸面仍需在打印机旁核对。
  ⇒ 请用 **60mm 长**的水洗唛纸卷（40mm 卷装不下这些字段）。

### B 端工人报工页的「不是这道？改」也改成正常的工序选择器（与 `/w/` 逐字同源）（2026-10-10，issue #6638）

同一个交互的第二份实现（`/b/` 小程序端的工人报工页）此前还是旧形态：屏上只列**备选**几道、
挂在一行小字「**不是这道？改**」下面 —— 形态上是**例外入口**，而车间工序本来就**不按固定顺序**做。

改后（与 `/w/` 同形）：

- 标题 = **「选工序（点哪道就领哪道）」**（与 `/w/` **逐字同源**，两侧文案由判据钉住：改一侧不改另一侧 ⇒ 红）；
- 候选 = **系统推断那道（显式选中）+ 全部备选** —— 工人一眼看出系统给他推的是哪道；
- 点别的候选 ⇒ 仍走既有一键改（归属由**服务端**校验）；点**已选中**那道 ⇒ **一个请求都不发**；
- **记账口径一字未动**（仍是同一次扫码领活/记账链路）。

设计文档（`docs/design/set-code-and-scan-loop.md` §4、`docs/design/worker-h5-scan-and-report.md` §4.1/§5.4）
就地补了改判脚注，原文保留作沿革。

### 订单物流的「发货时刻」不再「一半为空」：改运单号不会改它，早先缺的补上（2026-10-10，issue #6276）

改前：

- 订单物流行（`order_logistics`）的 `shipped_at` **只在「新建物流记录」时**写。已有物流行再改
  运单号 / 再走一次发货，这条路径**完全不碰**它 ⇒ 「物流行先存在、之后才发货」的单**永远没有发货时刻**。
- 真库读数（2026-10-03 现取，与 issue #6276 正文逐字一致）：`order_logistics` 全表 **29** 行、
  发货时刻非空仅 **16** 行 ⇒ **13 行为空**（≈ 一半）。
- 对**商家可见**的后果：订单详情里的物流信息 `shippedAt` 对这些单**恒为 null**（该值就是由这一列带出的）。

改后（口径 = **首次发货时刻**，用户 2026-10-10 裁定；已排除「最近一次改物流的时刻」那条口径）：

- **已有值一律不覆盖**：改一次运单号**不会**改发货时刻（补写是带 `IS NULL` 谓词的条件更新，
  不是「先读再判」）。
- **空值才补、且只补一次**：取值 = 该行自己的建行时刻（建行那一刻就是首次发货时刻 —— 三条建行路径
  都在建行时写发货时刻，两者同刻）⇒ 不需要人工填、不会猜、补多少次结果都一样。
- **历史空值一并补上**（新增迁移 V151，幂等、只影响为空的行）。
- 商家可见面因此变化：订单详情的物流 `shippedAt` 对上述那些单**从空变成可查**（是**补齐旧事实**，
  不是新产生一个时刻）；未发货的单仍是空。

边界（照实登记）：`orders.shipped_at`（V148，用于「发货后 N 天自动完成」）**不在本单射程** ——
它的存量空值是 V148 的显式裁定，改它等于改自动完成的射程，属另一件事。⚠️ 因此**不要**把
「发货后 N 天」的锚点换成物流那一列：那会让这次补出的历史时刻开始驱动自动完成（重启条件见对应 PR）。

### 工人报工页（`/w/`）：工序改成正常的选择器、页头只留「裁高计算（一体机）」、机台那台屏可预设默认页（2026-10-10，issue #6635）

用户 2026-10-10 报回四条（附线上两屏截图），逐条落地：

- **工序可选**：扫一次码后，屏上原来的「**不是这道？**」一行小字候选（形态上是**例外入口**）
  改成**正常的工序选择器** —— 本套 / 本部位的全部待领工序都列出来（稳定 id `wh5-op-picker`，
  当前那道默认选中），点哪道就领哪道。用户逐字：「工人无法选取某个工序报工，因为**工序不是固定顺序的**」。
  **记账口径一字未动**：点别的候选仍走既有一键改（`operation_id` 由**服务端**校验归属，
  不属于本次扫码部位/套 ⇒ 422 零写入）；点当前已选中那道 ⇒ **一个请求都不发**。
- **页头入口收敛**：移除「拍照入库」「补打入库标签」两条跨应用入口（用户逐字要求移除）。
  那两页**没有失去可达性** —— 动线在**工人工作台**（`/b/` 工人首页）上，入口台账照旧逐值核。
- **术语换成商家端既有叫法**：「机台模式」→「**裁高计算（一体机）**」
  （商家端页面开关早就叫「裁高计算器」；改前的名字只有内部人懂 —— 用户逐字问「机台模式是什么含义」）。
  机台页自身的标题（浏览器标题 + 屏上 h1）同步改名。
- **设备级预设（零后端改动）**：机台那台屏打开一次 `/w/?page=cut_calc` 即**记住本机默认页**，
  此后打开 `/w/` 直接落到 `/w/machine.html`（裁高计算页）；其他工人手机打开 `/w/` 仍是报工页。
  只在**已登录**后换页（机台页没有登录面，未登录换过去等于把人关在门外）；`?page=report` 取消钉住；
  机台屏新增「**去报工页（本机不记住）**」出口（`?page=report&keep=1`，只本次、不改机台预设）。

### 引用不存在的 `aiSessionId` 由 500 改为 422，且数据库约束名不再进日志（2026-10-09，issue #6210）

改前（2026-10-03 线①验收留档，`acceptance/2026-10-03/agent-service-sweep/REPORT.md` 的 `F-D1`）：

- 转人工端点 `POST /api/admin/agent-sessions` 收到**不存在的 `aiSessionId`**
  （`agent_sessions.ai_session_id` 有外键指向 `sessions(id)`）⇒ PG 抛外键违例、Spring 包成
  `DataIntegrityViolationException` ⇒ `GlobalExceptionHandler` **没有这一族分支** ⇒ 落兜底 ⇒
  **HTTP 500** + `INTERNAL_ERROR`「服务器内部错误」。
- 兜底那行 `log.error(…, e)` 打**完整堆栈** ⇒ 约束名 `agent_sessions_ai_session_id_fkey` 与表名进日志。

改后：

- 新增 `DataIntegrityViolationException` 具名分支，**射程刻意只到外键**（`SQLState 23503`）：
  外键违例 ⇒ **HTTP 422** + `error.code=VALIDATION_ERROR`，**不落兜底**。
  **其余约束违例（唯一 / 非空 / 检查 / 不可判）保持既有 500 与既有日志形状逐字节不变** ——
  本仓已有判据把「建单写面注入唯一键失败 ⇒ 必须仍 5xx」钉住（`MerchantShipmentAtomicityTest`），
  那是既有契约，不由本单顺手改口径（初版按整族降档，CI 当场判红那两条 ⇒ 已收窄）。
- 外键违例这一类**不打异常本体与堆栈**：日志只留请求坐标（`method` / `uri` / `tenant`）+ 约束**类别**
  （`kind=FOREIGN_KEY`，取自 `SQLState` 短枚举）⇒ 约束名 / 表名 / schema 不进日志。
- 响应体仍是固定文案（这一半改前就没泄漏，如实登记、不冒充修复）。

### 上传按**实际字节流**判类型与大小，且两个存储实现共用同一份护栏（2026-10-09，issue #6207 #6208）

改前（2026-10-03 线②验收实测，两处同源病）：

- 类型只看**文件扩展名**、大小档只按**客户端自报的 `Content-Type`** 选 ⇒
  `big19.png` + `Content-Type: application/pdf` + **19.9MB** 真实内容 ⇒ **HTTP 200**，
  对象落 OSS `images/` 且公共可读（绕过 5MB 图片上限）；
  `.png` 名 + 非图片内容 ⇒ 200（零魔数校验）。
- 同一语义的路径穿越护栏**在两个存储实现里分叉**：本地实现有 `safeResolve`（⇒ 422「非法文件路径」），
  而运行的 OSS 实现零校验 ⇒ `directory=../../l2evil` 的越界 objectKey 由 SDK 抛出、被全局兜底成
  **500 `INTERNAL_ERROR`**（输入错误被报成服务端故障）。

改后：

- 新增 `UploadGuard`（**唯一一份**判据）：类型按**魔数**（PNG/JPEG/GIF/WebP/BMP/PDF/OOXML），
  大小按**服务端计数**；扩展名与内容必须同类，不符即拒；`directory` 的 `../` / 绝对路径 /
  `..%2f` 编码形态一律 **422**（拒绝发生在建目录 / `putObject` **之前**，零副作用）；
  目录另做首尾空白剥离与多斜杠归一（`a//b` ⇒ `a/b`）。
- 护栏挂在 `FileStorageService#upload` 这一层（模板方法），两个实现**不可能**再各写一份 ⇒
  新存储实现自动继承同一护栏（类级元守卫 = `FileStorageServiceTest` 的结构面判据
  + `rejectionSemanticsAreSharedAcrossImplementations` 的同源判据）。
- 触达面：`/api/admin/files/upload`、`/api/admin/files/upload-batch`、`/api/admin/upload/image`、
  `/api/admin/upload/images`、`/api/worker/inbound/upload`（全部走 `FileStorageService`）。
- **合法路径行为不变**：正常 png/jpg/gif/webp/pdf/xlsx/docx 仍 200；
  **有意收严**（重启条件见 PR body）：扩展名与内容不符的（如 `.png` 装 PDF、`.csv` 装 xlsx）由
  200 改为 **422** —— 否则伪装类型会被写进对象元数据、由静态托管原样回给浏览器。

### 建品写面接入服务端幂等：同一次提交并发/重复到达只建一条商品（2026-10-09，issue #6209）

改前：商品创建（表单 `POST /api/admin/products` 与 agent `POST /api/admin/agent/products`）
**从未接**仓内已有的幂等机制 —— 现场读数（`acceptance/2026-10-03/batch-writeface-sweep/out/E1-duplicate-submit.json`）：
同一个 `X-Client-Request-Id` 串行 1 次建 1 条，随后**并发 5 次**全部 200 且各返回一个新 id、
落地商品 **6 条**、`client_request_keys` **0 行**。

- 两个入口现在都把请求头 `X-Client-Request-Id` 接到既有点位 `ClientRequestIdService`
  （与订单 / 售后 / 发货 / 报工 / 入库同一份实现、同一张 `client_request_keys` 表），
  首次执行建品并落结果快照，同键再次到达**回放首次那条**（响应带 `replayed=true`）且不再建品；
- **不带头 ⇒ 原路径逐字不变**（老客户端不受影响，零额外 DB 往返）；
- 判据（会红）：真库 N=4 同键并发 × 3 轮 ⇒ 商品恰 1 条 / 幂等键恰 1 行 / 3 个请求走回放；
  **负向对照** N=4 不同键 ⇒ 各建一份（防「一律只建一条」的假修）；
- 类级固化：新建写面若「读了幂等请求头却不接点位」或「接了却不登记」即判红
  （`tests/unit_ci_workflows/test_idempotency_writeface_coverage.py` + 台账
  `tests/unit_ci_workflows/idempotency_writeface_ledger.json`）；
- 有意未接（登记在台账缺口表、各自开单）：`POST /api/admin/inbound-orders`（入库单创建）、
  `POST /api/admin/orders`（表单建单，agent 侧已接）、`POST /api/admin/products/import`（Excel 导入）。

### 加工单列宽按内容预算重排：批号不再折三行（2026-10-09，issue #6600）

用户 2026-10-09：> 派（同意把批号列加宽）

改前：批号列只占 10%（≈18.6mm），而批号是固定 17 字符的 `PC-yyyyMMdd-####`（单行约 40mm）
⇒ `table-layout: fixed` 下被折成 **3 行**，把整行撑高到 63px；右侧常态为空的「备注」列反而占 14%。

- 列宽改为 **8 / 22 / 11 / 9 / 14 / 8 / 16 / 12**（合计 100%）：批号 10%→16%（≈29.7mm），
  `货号`、`备注` 各让 2 个百分点，`部位信息` 26%→22%；
- 真浏览器实测（Chromium，206mm 可用宽度）：批号 **3 行 → 2 行**、数据行高 **63 → 45px**、
  纸面内容总高 81.8 → **77.0mm**（仍远在 A4 可用 273mm 内）；`部位信息` / `货号` 仍各 2 行；
- 判据（会红）= `frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` 的
  「⑦ 列宽按内容预算：批号列 ≥16% + 列序不变 + 合计 100%」（取真值源上的 `w-[N%]` 声明，注入回 10% ⇒ 必红）；
- 有意接受（重启条件）：**不追「单行」**——17 字符单行需 ≈20%（37mm），会把 `部位信息` 压垮并逼近
  A4 可用高度；若将来批号改短展示（如只印后 8 位）再重启单行目标。

### 加工单打印：备注列在数据行不再缺边框（2026-10-09，issue #6595）

用户 2026-10-09 真机截图：> 我是说备注那列的样式缺失了边框

改前：加工单正文（每套一张 8 列表）的**主体行只渲染 7 格**，而表头是 8 列 ⇒ 第 8 列
（备注）在**数据行没有任何单元格**，那一列的数据段整列没有边框（纸面右侧看起来缺一块）。

- 主体行补上第 8 格（空 `DocTd`，边框由单元格自带）—— 品名规格仍按「有值才出整行补位」渲染，
  纸面文案与列宽分配一字未动；
- 判据（会红）= `frontend/admin-web/tests/unit/components/ProcessingDoc.test.tsx` 的
  「表格列数不变量：正文明细表逐行 Σ(colSpan) = 表头列数」；
- 类级固化 = 五份打印单据（加工单 / 报价单 / 销售单 / 发货单 / 任务卡）的测试都必须挂同一条
  「逐行 Σ(colSpan) = 表头列数」不变量（`frontend/admin-web/src/components/orders/doc-tables.ts`），
  未登记即红（`.github/cases/ui.yml` 的 UI-095）；
- 真浏览器红证：把第 8 格从渲染出的 DOM 摘掉（修前形态）⇒ 数据行右边界 747.8 → 649.5，表头仍 747.8。

### 「问黄金策」输入条改成一行、默认「按住说话」，手机浏览器里也能语音输入了（2026-10-09，issue #6596）

用户 2026-10-09：> 1，米高对话框的样式比较混乱，语音按钮和输入框完全被遮挡了，我建议把输入框，添加图片，语音的按钮放一行，然后定义一个格式的宽高，而且默认文字叫按住说话，通过语音对话，语音和键盘 icon 可以切换文字输入和语音对话
> （补充）黄金策主页也是一样，输入框完全被遮住了

- **改后**：输入条只有**一行** —— 左边键盘/语音切换键、中间输入框或「按住说话」、右边加图与发送，行高固定；
  **默认就是语音态**（显示「按住说话」），点一下键盘图标随时切回打字，再点切回语音。
- **改后**：底部那条自绘栏不再压住输入条（聊天页为它留出位置），整页也不再比屏幕高出一截。
- **改后**：手机浏览器里**语音真的能用了** —— 此前浏览器环境没有录音实现，「语音」等于点不动。
- 判据 = `.github/cases/bmini.yml` 的 BM-049；几何读数（修复前后成对）见
  `acceptance/2026-10-09-bmini-three-fixes`。

### 工人报工放开：整张加工单内任选任意工序，不扫码也能报（2026-10-09，issue #6598）

用户 2026-10-09：> 4，当前工人报工只能按固定顺序报工，这个设计是不对的，允许工人自由报工

- **改后**：报工页**不再要求部位任务码** —— 这一单里任意一道待做工序都能直接报（工序由工人显式选）。
  扫码保留为**快捷定位**（有任务码的部位仍走扫码那条路）。旧提示「本部位暂无任务码，无法报工」同批删除。
- **没有放宽的**：工序必须显式确定（缺工序 ⇒ 422，系统不替工人猜「下一道」）、身份只由服务端从工人
  登录态解（请求体里传谁都不影响这笔活记到谁头上）、只能报本加工单里**活跃**（未软删、同租户）的工序。
- **记账口径只有一份**：一次事务 / 完工时刻 / 幂等键 / 计件固化，与扫码那条路是**同一份实现**
  （判据钉住「两条路记账实参逐值一致」）。
- 判据 = `.github/cases/processing-order.yml` 的 PG-071。

### 「数据」页待办标签不再折行、点进「加工单详情」能看到这一单卡在哪（2026-10-09，issue #6597）

用户 2026-10-09：> 2，卡在哪的样式不对，换行了 3.点击卡在哪进入加工单后也不不出来卡在哪

- **改后**：「数据」页待办左侧那个标签（`卡在哪` / `待排产` / `待发货`）宽度改为**自适应** ——
  此前写死 64px，装不下服务端下发的 3 个汉字，显示成「卡在 / 哪」两行（文字仍是服务端原话，前端不缩字）。
- **改后**：「加工单详情」页新增**只读**「卡在哪」块：从待办点进来就能看到卡住的那道工序、
  已等多久、阈值与来源（数据**全部来自服务端卡点面**，前端不重算等待时长/阈值）；
  **没有卡点就不显示这一块**（不摆「暂无卡点」空壳），卡点面失败也不影响工序进度照常显示。
- **依据**：这一页是 issue #6567 建的「点进去看这一单什么情况」，而它此前**从不请求**已经存在的
  卡点面 ⇒ 入口点进来了、页里却把「为什么是卡点」丢掉了。
- 判据 = `.github/cases/bmini.yml` 的 BM-048；几何/网络读数（修复前后成对）见
  `acceptance/2026-10-09-bmini-three-fixes`。

### 下单页「常用物流」收起时也把已带出的物流摆出来（2026-10-09，issue #6589）

用户 2026-10-09：> 订单这里折叠情况下应该要展示隐藏的具体信息

改前：「常用物流」折叠区收起时 `<summary>` 是一句**静态**提示（「常用物流（必填 · 选客户时自动带出）」），
与内部两个控件的值零绑定 ⇒ 商家选完客户带出了物流、或自己改过，**收起时都看不出来**。

- 收起态 summary 直接显示 `常用物流：快递 · 顺丰`（值走 primary 高亮，与同页 `craft-plan-current` 同一形态）；
- 值 = `lib/logistics.ts::describeLogisticsProfile`（客户档案 / 发货页同一份口径，前端不另拼）；
  两项都缺 ⇒ 退回通用提示 —— **不编造**默认值（「未指定」仍是真值）。
- 判据 = `.github/cases/order.yml` 的 OR-054 判据 8（`frontend/admin-web/tests/unit/pages/orders-new-submit-gate.test.tsx`）；
  红证 = 单点变异（`logisticsSummary` 打成空串 ⇒ 该用例 1 failed / 8 skipped）。

### 侧边栏品牌副标题直接叫「观星台」（2026-10-09，issue #6590）

- **改后**：管理后台侧边栏左上角企业名下方那行灰字，由「观星台商家管理后台」改为「观星台」。
- **依据（用户逐字）**：「观星台商家管理后台 直接叫 观星台」。
- **边界**：只动这一处展示文案 —— 企业名（`tenantName`）行、未设置企业名时的回退、折叠态不渲染文本、
  企业 Logo 回退一律不变；黄金策对商家的自我介绍口径（「XX商家管理后台的 AI 助手」）**不在本次范围**。

### 智能派单默认开启：不用点按钮也会自动合并派单，并删掉那个「合并派单开关」假开关（2026-10-09，issue #6588）

- **改后**：自动成批的**缺省翻为开**（`AUTO_BATCH_DEFAULT_ENABLED = true`；属性
  `migao.production.auto-batch.enabled` 缺失即开）—— 满足成批条件（能填满某批次 ≥80% / 让某批次余量收敛到
  ≤0.2 米 / 池内同物料需求 ≥30 米）或已过最晚派单日（到货日 − 7 天；无到货日 ⇒ 进池日 + 7 天）⇒
  系统自己合并排料并派单；人工「一键合并派单」照旧可用。加急单仍逐单立即派、一单一加工单不变。
- **改前的问题（用户 2026-10-09 逐字：「我觉得是不是不应该有这个开关，默认就应该开启智能派单」）**：
  该能力此前服务级缺省关 —— 省料的默认值落在一个**要人记得去点**的动作上。
- **顺带删掉一个假开关**：「智能派单」状态条原有的「合并派单开关 未开启」徽标是**只读**的服务端缺省值
  （字段 `poolingEnabled`），不可点、没有出口、恒为「未开启」⇒ 用户当场问「在哪开启？」。该徽标已删除；
  **接口字段与 `pooled=true` 的合并派单路径一字未动**（只是不再上屏）。
- **手机端悬空引导**：「（合并需先在电脑端开启池化）」指向一个不存在的出口（电脑端没有这个开入口，
  且手机端自己就能合并派单）⇒ 整条提示删除。
- **回退**：部署侧显式 `migao.production.auto-batch.enabled=false`（不改码）；显式关时行为不变（零读零写、
  零日志）。
- **判据**：`AutoBatchDispatchTest::defaultIsOnAndEvaluates` / `explicitOffDoesNothingAtAll`、
  `AutoBatchDueScanServiceTest::defaultIsOnSoScanRuns` / `explicitOffMeansZeroAction`（红证机具
  `scripts/auto-batch-red-proof.py` 与 `scripts/auto-batch-due-scan-red-proof.py` 的 `default_on` / `off_gate`）
  + 前端「只读状态不得做成开关徽标」类级守卫。

### 配置指挥台 v2：配置域拆到功能粒度（8 → 11 域），域内不再套一层页签（2026-10-09，issue #6585）

- **改后**：`/settings`「企业基础设置」左栏从 **8 个域扩到 11 个**，**一个域只干一件事**：
  一·报价与计费（算料口径 / 加工项与分类 / 加工费组合）→ 二·生产执行（工序与部位单价 / 工艺路线 /
  裁高配置）→ 三·余料与省料（余料尺寸）→ 四·企业与账号（企业信息 / AI 客服 / 工人端页面 / 通知设置）。
- **改前的问题（用户 2026-10-09 逐字：「新的页面功能**不能再是散乱的配置乱放**，必须有**逻辑性和条理**」）**：
  v1 只是把旧页面整块搬进域里 —— 「工艺与路线」域内还套着**工序管理 / 算料配置 / 裁高配置**三个页签，
  「加工项与加工费」域内还套着**加工项 / 加工费组合**两个页签 ⇒ **左栏一套导航、域内又一套**，
  用户分不清该点哪个（这就是 v1 登记的债务）。
- **消灭一处重复入口**：算料的**公式编辑**并进「算料口径」域 —— 改前它在功能体的「算料配置」页签里，
  与左栏「算料口径」域编辑的是**同一份配置**（`production/craft-calc-config`）
  ⇒ 设计真值源里判死线第 1 条「同一配置不许两个入口」。
- **旧链接不失效**：v1 的 `?domain=processing-fee`（一个域装两件事）由**兼容别名**落到「加工项与分类」域
  （域 key 是可分享的 URL 契约，拆域不许让旧链接落到空页）。
- **判据（类级）**：新增「**域内零 tab**」守卫 —— 不看某一个域，而是**遍历全部域**断言 `config-domain-panel-*`
  内不出现 ARIA tablist；尚未拆完的域进**只许缩短**的台账（`TABS_NOT_YET_SPLIT`）+ 无幽灵断言
  （每搬完一个域必须从台账删一行，留着已拆好的条目会红）。域目录仍由
  `frontend/admin-web/src/lib/config-center-domains.ts` 单一真值，11 个 key 逐字钉住（含「四区都不为空」）。
- **不做（照实登记）**：两条旧路由 `/production/processing`、`/production/routings` **仍保留为薄壳**（渲染功能体，
  旧深链行为不变），**没有**改成重定向 —— 依据见设计文档 §6 债务第 4 条（3 份 e2e 规格 + 5 份单测把这两条路由的
  结构钉死；改完功能体将失去生产挂载、只剩测试在用；后端未定价深链还要做参数映射）。
  这两条路由**不在任何导航里**（菜单项已删），只有直接输入 URL 或老书签才会到。

### 菜单收拢：移除「加工项管理」「工艺配置」两个菜单项，「企业基础信息」改名「企业基础设置」并沉底（2026-10-09，issue #6580）

- **改后（用户在 #6580 的逐字裁定）**：①「加工项管理」（`/production/processing`）与「工艺配置」
  （`/production/routings`）**不再是菜单项** —— 功能体并入 `/settings`「企业基础设置」页内的配置域，
  生产管理组**由 5 项收拢为 3 项**（生产看板 → 智能派单 → 计件工资）；②「企业基础信息」改名
  **「企业基础设置」**，并与「通知中心」同类型地**沉到尾部**（紧排在通知中心之前、作为第二个一级项）。
  整树 **24 项 → 21 项**（6 组 18 个组内项 + 2 个一级项「商品管理」「企业基础设置」+ 1 个尾部独立项「通知中心」）。
- **旧链接不 404**：两个旧路径 `/production/processing`、`/production/routings` 保留为**薄壳** ——
  各自只渲染搬出去的那个功能体（`ProcessingBoard` / `ProcessConfigBoard`），**旧深链照常打开、行为不变**
  （不重定向：deep link 上还有锚点与页面级测试在依赖它）。另三条旧链 `/processing`、
  `/production/processing-fees`、`/settings/params` 由**重定向**兜底（后端与前端守卫码都是 `production:view`）。
  ⚠️ 口径登记（v2 待办）：这两条薄壳路由与页内域**编辑同一份配置** ⇒ 它们是设计真值源里
  「同一配置不留两个入口」的**已知过渡例外**（菜单入口已收拢，旧链尚未重定向）。
- **权限**：合并后的菜单项「企业基础设置」节点码取**既有读码** `production:view`（不新造码；
  这也是「谁要配生产口径，谁就该看得见这一页」）。**`system:manage` 不消失**：它仍在权限勾选树上
  以一个**权限码节点**（`MenuController` 的 org-center 组「企业基础设置（经营域）」）保留，页内经营域
  （企业信息 / AI 客服 / 工人端页面 / 通知设置）仍由它把守 ⇒ 该码**仍可授予**，不会只能靠改库。
- **授权 delta（逐条复算，如实登记）**：
  - **可见面放宽一处**：`production:view` 的持有者（operator / product_manager）**新增看见**
    「企业基础设置」一级项（改前该页挂 `system:manage` ⇒ 只有 admin 看得见）。
  - **零端点授权 delta**：本轮**没有改任何端点的权限码** —— 改的是**菜单节点码**
    （`/settings`：`system:manage` → `production:view`）。`P4_AUTHORIZATION_CENSUS` 的读端点变动
    因此由 6 条收窄为 **0 条**（那 6 条全挂在被移除的两个菜单项页上，随菜单项移除销账）。
  - **零 403**（「菜单看得见 ⇒ 点进去打得开」）：该页第一屏 = **本页自身 `useEffect` 驱动面**
    （`load()` 里的五条生产配置域读面），**全部** = `production:view` = 节点码 = 路由守卫码。
    页内的**经营域 / 简报域**由各自码**条件挂载**（`config-center-domains.ts` 的 `requiredCode` +
    页内 `has()` 过滤；#6573 既定口径「不持该码的域不渲染也不请求」）⇒ 不持 `system:manage` 的
    生产岗**不会**触发经营域请求，也不会看到点不开的入口。
    ⚠️ **登记口径的收紧（不是放宽）**：判据 12 的锚点原先按「整页源码里出现的读调用」登记（8 条），
    把**条件挂载的域面**误算成无条件第一屏 ⇒ 凭空造出「菜单看得见、点进去 403」的读数（残留台账 /
    多端点页表 / 可见性 gap 三处同时红）。本轮按仓内既有口径收窄为「本页自身 effect 驱动面」，
    三处登记**整表销账**：`MENU_READ_PARITY_RESIDUALS` 1 → **0**、`MULTI_READ_ENDPOINT_PAGES` 1 → **0**、
    `PAGE_VISIBILITY_GAPS` 2 → **1**（只留 `/notifications` 那条两侧无码的 fail-open 对）。
    **这三处只许缩短**：谁把某个域的无条件调用接回页面自身 effect，投影立刻复现不了 ⇒ 未登记即红。
  - 原「加工项管理」「工艺配置」的可见面**归零**（两个菜单项消失）——它们的页面能力对
    `production:view` 持有者**仍在**（在 `/settings` 页内），对不持该码的岗位本就不可见。
  - 其它角色（admin 恒 `*`、客服/销售/财务/知识编辑）**无变化**：新菜单项不对它们放宽任何码。
- **页面形态（用户 2026-10-09 逐字：「新的页面功能**不能再是散乱的配置乱放**，必须有**逻辑性和条理**」
  「要**清晰的引导用户完成配置**」）**：`/settings` 重构成**配置指挥台** —— 顶部**配置主线**（常驻一行摘要，
  展开才逐项），左栏**四区八域**按「一笔单的钱与活怎么走」排：一·报价与计费（算料口径 / 加工项与加工费）
  → 二·生产执行（工艺与路线）→ 三·余料与省料（余料尺寸）→ 四·企业与账号（企业信息 / AI 客服 /
  工人端页面 / 通知设置）；右栏**只挂当前域**（其余域不渲染也不请求）。域目录是**单一真值模块**
  （`frontend/admin-web/src/lib/config-center-domains.ts` —— 页面不写死任何域名字面量）。三条形态纪律：
  ① 主线「去配置」= **页内跳转**到承载那一步的域（改前是跨页链接：跳过去就回不到主线，
  「一条走得完的路」断在半路）；② 域徽标与主线**同源**，一个域覆盖多步时取**最差**那步
  （报「已配置」会让人漏掉没配的那一步），主线没覆盖的域**不编读数**、不显示徽标；
  ③ 搬进来的两个功能体在**嵌入形态**下不再渲染自带的页头与「配置就绪度」卡（同屏两个就绪面
  本身就是「散乱」的形态），独立路由 `/production/routings`、`/production/processing` 仍按原样渲染。
- **旧链 `/settings/params` 改为重定向**（内容并入「算料口径」域）：同一份配置**不再有两个入口** ——
  该页只做跳转、**不发任何读面**；它在黄金策的页面上下文登记里随之销账（`page_registry.py`）。
- **读失败的归因口径（真实浏览器验收实测的缺陷，当场修）**：算料域读面失败**一律**说
  「可能是当前岗位没有「工艺配置」权限 —— 请联系管理员开权限后重试」；实测本机 ai-agent 未启动时读面 5xx，
  商家被指去找管理员开一个**本来就有的**权限（真因被话术掩盖，且点名了一个已被删除的菜单）。
  改后按**状态**分流：`403` ⇒ 权限话术（终态 + 去处），其余 ⇒「读数服务暂时不可用，
  **不是你的权限问题** —— 请稍后重试」。
- **四处载体同批**（少一处就是「勾得动、看不到」）：`frontend/admin-web/src/config/menu.ts`、
  `MenuController.MENU_TREE`、`AuthService.buildMenusByPermissions`、
  `backend/ai-agent-service/app/context/menu_navigator.py` 的 `MENU_TREE`。
- **RBAC 单一真值源**：`rbac/manifest.json`（`menus` / `menu_nodes` / `pages` / `route_guard`）+
  `rbac/readings.json`（`python3 rbac/generate_readings.py` 重生成，`--check` 逐字节相等）+
  `rbac/sources.json` 的命中数同批更新。
- **判据**：`tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`（组内序列 / 顶层布局序列 /
  org-center 动作码登记）、`test_agent_permission_parity.py`（判据 3 / 10 / 11③ / 12，含
  `ROUTE_WITHOUT_MENU_NODE` 三条旧前缀；两张页面面台账整表销账，坏形态改由**内存合成**夹具继续压）、
  `test_rbac_submenu_granularity.py`（`P4_AUTHORIZATION_CENSUS` 逐页对账：可见面放宽具名
  operator / product_manager、读端点变动 6 → 0）、`test_rbac_derived_pages.py`
  （无页面前缀台账 4 → 7 条、`ACTION_NODE_CODES` 新增「企业基础设置（经营域）」、多码页 / 残留页
  上限 1 → **0**、`PAGE_VISIBILITY_GAPS` 2 → 1）、`test_menu_navigator.py`（`MENU_FEATURES` 与 `menu.ts` 双向同源）、
  各前端用例（`Sidebar` / `SidebarRedesign` / `CommandPalette` / `Header` / `menu-nav` / `menu-icons` /
  `roles` / `production-board` / `processing-merged` / `processing-fees` / `services` / 官网能力地图）。
- **旧链接与深链的面包屑**：`/production/processing`、`/production/routings`、`/processing` 三条统一兜底为
  **单级「企业基础设置」**（§15.2「面包屑末项 == 侧边栏菜单名」的可执行定义由
  `frontend/admin-web/tests/unit/lib/menu-breadcrumb-coverage.test.tsx` 复算）。

### 手机端底部底栏按岗位权限隐藏：没有坐席权限的岗位不再出现「坐席」（2026-10-09，issue #6574）

- **改后**：`GET /api/auth/me` 在 `mobileSurfaces` 之外再下发 `mobileTabs`（服务端 `MobileSurfaces.visibleTabsFor`）；
  手机端**自绘底栏**只画服务端给的 tab（问黄金策 / 我的 = 无需任何码；数据 = `dashboard:view`；坐席 = `agent:session`）
  ⇒ 商品管理员（8 码）/ 财务（9 码）这类**没有** `agent:session` 的岗位，底栏**只有 3 项**（不再出现「坐席」）。
- **改前**：底栏是**构建期静态 4 项**、与岗位无关（`setTabBarItem` 只能改文字/图标、`hideTabBar` 只能整条收起 ⇒ 删不掉某一格）。
- **机制**：原生 `tabBar` 配置**保留**（`Taro.switchTab` 只能落 tabBar 页；Taro 的页面高度算式依赖
  `--taro-tabbar-height`），端侧调 `Taro.hideTabBar()` 收起原生条、在同一条带里画自己的底栏 ⇒ 导航与高度模型零改动。
- **拿不到菜单**（网络 / 服务异常）⇒ **照显 4 项**：tab 是功能入口，藏掉用户有的功能比露出一个点进去 403 的入口更糟
  （「我的」页入口与「数据」页待办块仍是 fail-closed + 显式重试，口径不变）。
- **判据**：`backend/admin-api/src/test/java/com/migao/admin/service/MobileSurfacesTest.java`（无 `agent:session` ⇒ 无 sessions；
  `*` ⇒ 4 项；无码项恒在）、`AuthIntegrationTest.java`（`mobileTabs` 字段与序列化）、
  `frontend/bmini-app/tests/merchant-tabbar.test.tsx`（给 3 项只画 3 格 / 拉不到 ⇒ 照显 4 格 / 收起原生条 /
  点击与选中态 / 三处同源 + 四个 tab 页接线守卫）、`tests/e2e/specs/bmini/bmini-tabbar.spec.ts`
  （几何：贴底 / 条高 50 / 每格图标文字居中 / 四张图标两两不同 / **原生条不可见**）。

### 商家后台配置入口收拢：「参数总览」从「企业基础信息」的页签升为**一级菜单**，并给出**配置主线**（还缺什么、下一步去哪）（2026-10-08，issue #6573）

- **改后**：大菜单新增一级项「参数总览」（页面 `frontend/admin-web/src/app/(dashboard)/settings/params/page.tsx`，
  排在「商品管理」之后、通知中心之前）。页面顶部是**配置主线**：按依赖顺序列出 工序与单价 → 工艺路线 →
  默认路线 → 加工费组合 → 算料配置，每步给状态（已配置 / 待配置 / **读不到**）、「不配会怎样」与可点的「去配置」；
  常驻只有**一行摘要**，明细按需展开。
- **改前**：「参数总览」是「企业基础信息」（`system:manage`）里的一个页签 ⇒ 持 `production:view` 的生产岗
  （operator / product_manager / sales / customer_service / finance）**根本进不去**，而缺配置的正是他们要配的东西；
  「还缺什么」也只锁在「工艺配置」页的第一屏（只覆盖那一页能看见的 5 项）。
- **权限**：新菜单节点取**既有**读码 `production:view`（不新造码）⇒ **不改任何端点的权限码**，只是多一个入口。
  页内各域仍各按自己的码显示（AI 客服 = `system:manage`、余料回收 = `processing:manage`）：不持该码的域
  **不渲染也不请求**（这是「看得见 ⇒ 打得开」在域级的落地）。
- **旧链接**：`/settings?tab=params` 保留为**重定向**到新页面，旧深链不 404；该页签本身从设置页移除（不留两个入口）。
- **黄金策在这一页有上下文**：新菜单页同批登记进
  `backend/ai-agent-service/app/context/page_registry.py` 的 `PAGE_REGISTRY`
  （真值源 = 算料口径与术语说明，页面码 = `production:view`）—— 漏登记的话，用户在「参数总览」页提问时
  助手拿不到任何页面口径（漏登记的形态是沉默，故由 `tests/unit_ci_workflows/test_page_context_registry_coverage.py` 对账）。
- **判据**：`tests/unit_ci_workflows/test_menu_three_sources_are_isomorphic.py`（一级项层 / 顶层布局序列）、
  `tests/unit_ci_workflows/test_agent_permission_parity.py`（`MENU_READ_ENDPOINT_ANCHORS` 新增该页：
  第一屏 5 个读面全是 `production:view` ⇒ 第一屏码集恰好一个码）、
  `tests/unit_ci_workflows/test_rbac_derived_pages.py` + `tests/unit_ci_workflows/test_rbac_submenu_granularity.py`
  （节点码 = 路由守卫码 = 第一屏读码）、`frontend/admin-web/tests/unit/lib/config-readiness.test.ts`（三态判据：
  读失败 ⇒ 读不到、取不到 ≠ 0）、`frontend/admin-web/tests/unit/pages/settings-params.test.tsx`、
  `backend/admin-api/src/test/java/com/migao/admin/controller/MenuControllerTest.java` +
  `backend/admin-api/src/test/java/com/migao/admin/service/AuthServiceTest.java`。
- **未实装（照实登记）**：服务端聚合的就绪度端点、跨页的「加工项 / 余料尺寸」两步、真实浏览器点击 E2E。

### 手机端菜单改由**服务端按岗位下发**（员工只看到自己岗位的面）；「数据」页的生产待办块同步按岗位开关（2026-10-08，issue #6570）

- **改后**：`GET /api/auth/me` 下发 `mobileSurfaces`（服务端 `MobileSurfaces.visibleFor` 按生效权限集合过滤）：
  手机端「我的」页**只渲染服务端给的面**；「数据」页的生产待办块由**同一份清单**开关 —— 没有
  `production:view` 的岗位（客服 / 财务实测）不再看到那块永远无意义的「无权限查看生产待办」。
- **改前**：端侧拿 `permissions` **自己判码**，且「集合未知 ⇒ 照显」（fail-open）⇒ 员工会看到自己没有的入口，
  点进去逐项 403（租户 25 四个岗位的线上读数见 issue #6570）。
- **拿不到菜单**（网络 / 服务异常）⇒ 显式「菜单没加载出来，点这里重试」，**一个面都不渲染**：
  既不静默隐藏（#5642 的禁止形态），也不退回照显。写动作判权与 403 的逐字文案**不变**。
- **判据**：`backend/admin-api/src/test/java/com/migao/admin/service/MobileSurfacesTest.java`（四组线上读数逐值 +
  读码镜像）、`AuthIntegrationTest.java`（`mobileSurfaces` 字段名与能力位 `route` 缺键语义）、
  `frontend/bmini-app/tests/mobile-menu-server-driven.test.tsx`（给什么渲染什么 / 空数组 ≠ 失败 / 拉不到 ⇒ 显式 /
  重试真拉 / 待办块开关）、`admin-surfaces-guard.test.ts`（判据 8：服务端清单 ⇄ `app.config.ts` / 入口台账 /
  读码 / 能力位接线，双向）。

### 「数据」页的三类待办改落到「加工单详情」只读页；手机端加身份护栏：工人设备打开商家页自动回工人工作台（2026-10-08，issue #6567）

- **改后**：在「数据」页点待排产 / 卡在哪 / 待发货任意一张待办卡片 ⇒ 打开**加工单详情**
  （加工单号 / 订单号 / 客户 / 交期 + 工序进度，纯只读，没有写入口）。
- **改前**：三类待办一律落到**报工页** —— 那页是工人面（顶部「扫一扫 + 手输单号」，
  没有工人身份时还整块渲染「去登录工人身份」）⇒ 商家点进一张待办卡片，看到的是「请先登录工人身份」。
- **身份护栏**：工人设备（有工人 session、没有商家凭据）用网址 / 二维码 / 收藏打开商家页
  （问黄金策 / 数据 / 坐席 / 我的 / 管理面 4 项）⇒ 自动回工人工作台，不再是一屏「无权限」；
  有商家凭据的设备（含共用 PAD 上「先工人登录、再商家登录」）**不受影响**。
- **判据**：`frontend/bmini-app/tests/processing-order-detail-page.test.tsx`（抬头 / 工序 / 只读 / 三态）、
  `frontend/bmini-app/tests/role-guard.test.tsx`（护栏行为 + 商家页清单类级守卫）、
  `frontend/bmini-app/tests/page-entry-reachability.test.ts`（新页在册且登记了新入口）、
  `backend/admin-api/src/test/java/com/migao/admin/service/ProductionTodoServiceTest.java`（三类 link 逐值）。

### B 端 H5「我的」菜单撤掉工人三件功能（扫码报工 / 拍照入库 / 补打入库标签），归位到工人登录后的工作台（2026-10-08，issue #6563）

- **改后**：手机端「我的」页只剩**商家面**入口（管理面 4 项 + 关于我们 / 隐私协议 + 退出登录）；
  三个工人功能在**工人用「工号 + PIN」登录后的工作台**（工人首页）里，与身份卡、退出工人身份同屏。
- **改前**：这三条直接铺在商家菜单里（#5747 时代为补「`/b/` 内两页零入口」而加）——
  它们都是工人动作，商家员工点进去只会被页面自身的身份分流挡住（被要求先登录工人身份）。
- **可达性不变**：三页仍各有真入口 —— 工人工作台（三条）、`/w/` 报工页页头（拍照入库 / 补打标签）、
  扫标签深链（补打标签）；入口台账 `frontend/bmini-app/src/utils/pageEntries.ts` 同批撤掉「我的」页那三条登记。
- **判据**：`frontend/bmini-app/tests/profile-page.test.tsx`（渲染面 + 源码面**反向**断言：三条标签与工人面路由记号都不在本页）
  + `frontend/bmini-app/tests/worker-home-page.test.tsx`（工人工作台三入口存活、各自跳对路由，一格未放宽）
  + `frontend/bmini-app/tests/page-entry-reachability.test.ts`（未登记即红 / 登记了没人指向也红）。

### 工人登录改「工号 + 企业编码」，租户只由服务端解析（2026-10-08，issue #6564）

- **改后**：B 端 H5 与工人端 H5 的工人登录 / 「切换工人」多一个**企业编码**输入
  （短链 302 会带 `&tenant_code=` 预填）；服务端按 域名/网关头 → 企业编码 → `工号@企业编码` 解析租户，
  前端**不再**发送 `tenantId`。短链 `/s/{短码}` 的路径段与短码契约一字未动。
- **改前**：前端写死默认租户 1 ⇒ 非 1 号租户（生产现场企业编码 `migao`，租户 25）的工人
  输入**正确**的 PIN 也恒 401 —— 租户谓词把该工人的行过滤掉了。
- **兼容期**：已发布静态包仍发 `tenantId` 时服务端继续接受（打 WARN）；
  删档要等浏览器缓存的旧包全部刷完，由后续单据收口。

### 省料看板「物料」列改显示商品名 × 颜色/门幅，不再是内部键（2026-10-08，issue #6535）

- **改后**：省料看板「省下多少」表的「物料」列显示**商品名 × 颜色/门幅**（如「遮光帘A × 2.8米」），
  与智能派单的料组标题**同一份**展示名口径（服务端 `MaterialLabels` 组装，前端不拼串）。
- **改前**：该列原样渲染内部键 `productId|skuCode`，商家看到的是一长串十六进制 + 竖线 + SKU
  （`productId` 是 UUID）。与已修的智能派单料组标题（#6523）同族，只是换了一个读面。
- **口径一字未动**：`materialKey`、金额与米数读数、分组与对账行为全部逐值不变
  （它仍是机器键：React key / `data-testid`）。

### 建单页图片识别：图上没认准的商品明细也照样去查目录，并直说「目录里没有匹配的商品」；入口与建品页同形（2026-10-08，issue #6529 #6531）

用户 2026-10-08 报告：同一张手写订单照片，米宝会话说得出「型号在店里查不到 / 没有匹配的商品」，
建单页的「拍照 / 上传识别」却只有一句「商品明细：未识别」—— 一片沉默。

- **根因**：识别内核对订单侧一律套 0.85 置信度闸，而「商品明细」读到 0.75 ⇒ 连原文一起丢掉
  ⇒ 页面连「拿什么去查目录」都没有，选品面板（那句「没有匹配的商品」就在里面）根本不出现；
  并且选品面板里那句提示的渲染条件恒假（「都不是」是恒在选项）⇒ 文案**从不显示**。
- **改后**：低置信度的商品明细以「**参考（未采纳）**」形态带给页面 —— `value` 仍为空
  （**不填表单、不进备注**），只用于**按名称查目录**：有候选照旧给候选由人点选；没有候选就明说
  「目录里没有匹配的商品」；查询失败单独说「这次没查成」（不再把故障说成「没有匹配」）。
- **建单页入口与建品页同形**：按钮旁多一个「补充一句（可选）」（如「客厅用、韩褶、遮光」），选图后走
  同一条「识别 + 一次性推理」，结果先落内嵌卡片、点「一键填入」才进表单。
  🔴 订单侧的米宝解读仍然**一格都不填**（客户信息错 ⇒ 货发错人），那句话只用于消歧与给依据。
- **判据**：`backend/ai-agent-service/tests/test_vision/test_recognizer.py::TestReferenceOnlyFields`
  （未登记的键不得带参考原文）、`test_deep_channel.py`（两条同源通道一致透传）、
  `frontend/admin-web/tests/unit/lib/order-line-match.test.ts`（类级：前端消费键集 ⇄ 内核 `REFERENCE_KEYS`）、
  `frontend/admin-web/tests/unit/pages/orders-new-image-lines.test.tsx`（那句提示真的显示 / 参考明细不进备注 /
  查询失败分开说 / 订单侧有「补充一句」入口）。

### 加工项管理的「未定价组合」从逐条常驻改成一行摘要 + 按需展开（2026-10-08，issue #6532）

- **常驻面收敛为一行**：标题 + 条数计数 + 右侧「查看 N 条明细 ⌄」开关（无未定价组合时不出现开关）。
- **明细默认折叠且折叠态不渲染**（不是 CSS 隐藏）：展开后高度封顶 + 内部滚动，再点「收起」即消失 ⇒ 这一段的高度不随未定价组合数增长，不再把下面的内容推走。
- **行为与口径不变**：仍然一条不少地给出组合的项名与「订单出现 N 次」；空态（「没有未定价组合」）与接口错误提示照旧常驻可见；接口、字段与 `data-testid` 一字未动。

### 对外称呼改名为「观星台 / 黄金策 / 元元」（2026-10-08，issue #6525）

用户 2026-10-08 逐字：「我想把我们的产品米高改成观星台，米宝Agent改成黄金策」「把小布改成元元」。

- 产品名「米高」→「观星台」；B 端商家助手「米宝」→「黄金策」；C 端顾客客服「小布」→「元元」（默认客服名 = `tenant_ai_configs.bot_name` 的系统默认值，随之改为「元元」——**只回填仍是默认值的租户**，商户自定义过的名字一个字不动）。
- 内部标识符（`agent_type` / `persona` / `mibao` / `xiaobu`、域名 `migaozn.com`、包名）与历史记录（迁移归档、验收报告、日志、用户逐字引用）**一字未改**。

### 智能派单：料组标题不再出现内部键（改成人话展示名），超时告警文案只说「等你多久以上、该做什么」（2026-10-08，issue #6523、#6524）

- **料组标题**：「可合并的待派订单（按料分组）」的每个料组标题，此前直接把服务端的**机器键**原样上屏 ——
  真机上是 `a61daac33e1a49974577d3ca81c4500b|SD07演示-2.8-8141273`（`productId` 是 UUID）。
  现改渲染服务端下发的**展示名** `商品名 × 颜色/门幅`（如 `遮光布 × 米白/2.8m`）。
  内部键仍照旧承担分组与页面刷新识别（只是不再显示），分组的身份、顺序、勾选行为一字未变。
- **超时未派告警文案**：`订单 20261006439150034 已等待派单 43.1 小时（超过上限 24 小时）：请合并派单或单独派单（不要一直压着不派）`
  → `已超过最长等待 24 小时，请合并派单或单独派单`。去掉口语责备尾巴，也不再重复念**同屏已有的两列**
  （单号、实际等待时长在超时明细表里各自成列；告警对象仍逐单可查，没有被静默压掉）。
  阈值仍按你实际配置的上限渲染（不是写死的 24）。
- **不改行为**：接口字段（含告警的对象字段）、`data-testid`、分组与排序口径、算料与派单链路一字未动；
  本次只改这两处**可见文案**。

### 商家后台页面副标题改成「这个功能干什么」+ 关键规则加粗（2026-10-08，issue #6488）

用户 2026-10-08 在线上验收时给了标准与两条补充：「应该按这样的标准来设计这种文案，参考客户管理的『客户管理 / 管理客户信息、标签和互动记录』」；
「智能派单这种也好，把一些特殊规则也加黑加粗表示出来」；以及「每个企业的标准不一样，我们不用写明这种数值（0.5 米级尾料），只需要告诉用户这个功能是解决什么问题的即可」。

- **副标题回归用途**：入库单 / 新增入库单 / 工艺配置 / 加工项管理 / 发货单 / 智能派单 / 知识库 / 每日经营简报 / 分类管理 / 售后管理 / 计件工资 / 余料台账 / 新增订单 / 库存明细 等页面头，改成「这个页面是干什么的」一句话；
  **关键规则加粗**（如「**过账前不改动库存**」「**加急单不参与合并，立即单独派单**」「**返工、报废不计件**」）。
- **不写机制与口径**：去掉 `工序与计件单价 → 工艺路线 → 算料口径` 这类链路、`每一行 = 一次库存变动` 这类表达式、`按移动加权平均重算成本`（改成「过账时按实际入库量加库存」）、
  `含 0.5 米级尾料`（改成「尾料不足整米也能如实登记」）。
- **不再出现字母代号**：`库存为什么从 X 变成 Y` → 「想查库存为什么变，按时间往下看」；`A 模式 · 只查「没开工」` → 「只看还没开工的单」（#6492 第 1 条随之关闭）。
- **判据**：新增第 9 条机械规则 R9（占位符字母 / 模式代号上屏）+ 副标题四条判据 S1~S4（箭头链路 / 表达式 / 本企业数值口径 / 占位符字母），
  守卫用例**具名到规则**并附判别力自证；规范补 `docs/design/user-facing-copy-standard.md` §6。复算：`node frontend/admin-web/scripts/user-copy-scan.mjs`。

### 智能派单：成批区加「全选」，超时未派告警从整屏红字改成一行摘要 + 按需明细（2026-10-08，issue #6520、#6521）

- **全选**：成批区标题栏新增「全选 N 单 / 取消全选」——一次勾上**跨全部料组**的成批候选（20+ 积压单不再逐个点勾）。候选口径复用 `batchGroups`；**加急单在插队区、不在候选内**，全选勾不到它（否则整批必被 422 拒绝）。无候选时按钮禁用。
- **超时未派告警不再占屏**：旧的「每单一行红字」常驻大红块（10 单 = 整屏，把要操作的「可合并的待派订单」挤出首屏）改为**一行摘要常驻 + 逐单明细按需展开**：摘要 = 条数 + 最长等待阈值 + 最久已等（数字全部来自服务端）；明细默认**不渲染**、展开后高度封顶 + 内部滚动 ⇒ 页面高度不随超时单数增长，而单号 / 已等待 / 服务端建议文案一条不少。
- **不改行为**：三个接口与请求体、算料口径、字段名、`data-testid` 一字未动；只改这一页的可见面。

### 智能派单页「一键成批派单」真的按算法挑批次了：逐行带指派 ⇒ 排料省料与「预计节省」不再恒为 0（2026-10-07，issue #6408）

- **病灶**：界面发出的派单请求体恒为 `batches: []` + `assignmentRule: null` ⇒ 服务端 `buildDesignations` 直接返回空 ⇒ 池级排料求解器**一次都不跑** ⇒ 不落扣料行、不排料、页面「预计节省」恒 `0.00`。实测 300 单四臂对照（云 dev）：空指派臂消耗 **0** 行 / Σsaved **0**；逐行指派 + `fifo` 臂 **75** 行 / **45 米（¥1800）**。
- **改法**：`buildPoolRequest` 逐行带上 `{orderId, itemId}` 并显式给服务端缺省规则 `fifo`（与自动成批路径同一条规则）——「一键成批派单」与「加急插队派单」都走它。用户 2026-10-07 裁定：> 池化派单就是智能派单，当前规则就是根据算法来帮助商家自动挑选批次达到省料目的
- **行为变更**：界面派单**即领料**（此前界面派单一张料都不领）。没有可用批次的行按既有 fail-closed 口径**具名失败**（服务端文案已在页面上可见），不再静默产出一张不领料的加工单。
- **边界**：批次与 SKU 不一致 / 无可用余量时该单会失败并给出可行动文案 —— 这是既有 `#5167`/`#5174` 口径，本次不改。

### 米宝能「定时提醒」了：说「3 天后提醒我跟进张先生」，到点发到通知中心（2026-10-07，issue #6486）

- **能力**：米宝新增「定时提醒」域 —— 商家委托「什么时候 + 提醒什么 + 到点去哪」，米宝建一条待办，到点自动发**站内通知**（复用通知中心与未读铃铛）。入口是一张**确认卡**（三件事说清后点头才落库）。
- **只提醒、不代办（硬边界）**：到点**只发通知**，米宝**不会**替你下单 / 改价 / 发货 —— 到点后要办的事回会话来办。理由是结构性的：定时执行发生在**用户不在场**时，而写操作的安全网是「用户点确认卡」，无人监督的定时执行取不到那个确认。
- **能力面已同步**：米宝自我介绍里新增「⏰ 定时提醒」一行（补回了却不说 = 白补，有机械守卫盯着）。
- **三件套必须齐**：`criterion`（为什么提醒，用商家自己的话）/ `action_label`（去哪办）/ `action_url`（后台页地址）—— 米宝本地先拦一道，服务端还有一道。
- **A 档可逆写第 4 条**：用户 2026-10-07 裁定「按你建议的来执行交付」；裁定留痕见 `docs/wiki/agent-write-boundary.md` §五 裁定 3。

### 商家后台文案不再教研发：全站可见文案去「研发腔」，实现细节与设计辩解一律不上屏（2026-10-07，issue #6488）

用户 2026-10-07：> 我们系统中暴露了大量的这种研发过程产生的文字，适当的文档可以引导和教育用户如何使用我们的产品，但是这类文案明显不是一个好的引导文案
> 最好是扫描下全部商家后台页面，目标是提高文案的真实价值和作用，去除这类看不懂的文字

- **病灶**：写码时**对着 issue / 设计文档写的话**被原样搬上屏 —— 「端点没有关键词参数」「批次读面没有分页参数……本页宁可不查，也不做「一次拉全量」的假方便」「剩余米数是**派生值**」「（issue #4886）」「判定：净窗高 > 超高阈值（`oversize_height_threshold`）」。
- **全量扫描器 + 判据单一源**：新增 `frontend/admin-web/scripts/user-copy-scan.mjs`，用 TypeScript AST 抽**会上屏**的三类候选（JSX 文本 / 白名单 JSX 属性 / 含中文的字符串与模板串字面块；注释、CSS 模板串、`data-testid` 天然不在内）—— 227 个文件 / 5275 条候选（收紧属性白名单后的现取读数）。规则与口径只有这一份，命令行与守卫共用；复算：`node frontend/admin-web/scripts/user-copy-scan.mjs`（在仓库根跑）。
- **五族研发腔**：扫描器命中即红（修复前实测 **78 处 / 25 个文件**，逐条具名 file:line）—— 接口与参数细节、内部机制名（组合键 / 派生值 / 真值源 / 快照 / 兜底 / 插值）、研发过程编号与判据语、代码标识符上屏、行内代码片里塞标识符。
- **类级守卫扩容**：`frontend/admin-web/tests/unit/user-copy-jargon-guard.test.ts` 由三条规则（L2/L3 代号 · 「池」隐喻 · 服务端分组标签）扩到**八条**，与扫描器同一份规则表；含判别力自证（坏形态判红、好文案不红、只改注释不红）与**豁免台账只许缩短**（失效豁免当场判红）。当前唯一豁免 = 岗位编码输入框的 placeholder（编码就是内容本身）。
- **文案规范**：`docs/design/user-facing-copy-standard.md` —— 三档处置（保留真引导 / 改写术语 / 删除实现细节）与 P1~P5，明确「行业术语保留」（#4678）与「承诺与边界保留」（未定价 ≠ ¥0.00、「拼接 / 接高要手选、系统不推算」）。
- **不改行为**：接口、字段名、权限、算料口径、DOM 与 `data-testid` 一字未动；只动给商家看的字。

### 新增定时任务（用户「预约」）服务端底座：到点把待办投递成站内通知（2026-10-07，issue #6486）

- **能力**：新增 `scheduled_tasks` 表 + 每分钟扫描腿 —— 一条待办 = 「在未来某时刻要投递的提醒」；到点后写站内通知（复用既有通知中心与未读铃铛），**不执行任何业务写**（L1 提醒型边界）。
- **三件套建单期强制**：`criterion`（为什么推）/ `action_label`（处置入口文案）/ `action_url`（处置入口地址）三列全 `NOT NULL` + 服务端 fail-closed ⇒ **没有处置入口的待办根本建不出来** —— 把主动引擎「没有处置入口的不发」前移为「建单期不建」（运行期丢弃会让原因变成不可见的静默面）。
- **幂等**：同租户 + 同 `dedup_key` 只提醒一次（部分唯一索引，软删行不占位）；重复创建返回既有行而不报错。
- **疲劳控制**：只有 `pending` 会被投递；`fired` 后不重投；单轮每租户有条数上限（超出的下轮继续，**不丢只延后**）；单条投递失败置 `failed` 且不拖垮同轮其它条。
- **本包不含 agent 入口**：米宝「3 天后提醒我」的工具与 skill 绑定见包 2；本包只落服务端底座与端点（`POST/GET/DELETE /api/admin/agent/scheduled-tasks`，自助语义不加权限码，与通知中心同款）。

### B 端 H5「问米宝」：空态那行小字和六格快捷入口说同一件事，输入条的提示与文字回到设计样式（2026-10-07，issue #6476）

用户 2026-10-07（在 `app.migaozn.com/b/` 实机）：> 我是米宝，下面的文案和快捷对话没对上，而且输入框中有一行小字叫发消息或按住说话的样式不对

- **空态文案与入口同源**：原文案是「查订单、查库存、**算料报价**、售后与物流，都可以问我」——与六格入口（今日经营 / 交付风险 / 库存告急 / 商品健康度 / 售后待办 / 客户回访）**没有交集**，且「算料报价」在 B 端没有对应能力（#5747 那轮只换了 agent 名、没换能力面）。现改为「经营、订单交付、库存、商品、售后、客户，都可以问我」，并落「文案逐组覆盖服务端 `QUICK_ACTIONS`」的判据。
- **输入条提示不再空承诺**：H5 里浏览器没有录音实现，却写着「按住说话」⇒ 按设计口径 §R5 分流为 `打字问米宝，比如「今天经营怎么样？」`（小程序录音可用时保持双语义文案）。
- **输入条样式落到真控件**：Taro H5 把样式类挂在包裹元素 `<taro-textarea-core>` 上，真正绘制文字的是内层原生 `<textarea class="taro-textarea">` —— 此前内层跑的是**浏览器默认**（`monospace 13.33px` + 默认灰占位符 + 右下**原生缩放手柄**）。修后真机读数：字体→App 字体、字号 `13.33px→14.56px`、`resize: both→none`、占位符色 `rgb(117,117,117)→rgb(90,107,124)`、单行行盒 `40px→42px`。⚠️ 踩坑登记：CSS 里用 `textarea` **标签选择器**会被 Taro 的 H5 构建改写成自定义元素（静默打回包裹元素），必须用 `.taro-textarea`。
- 同型顺带发现另开两单（本 PR 不含）：#6479 admin-api CORS 头白名单缺 `X-Client-Type`、#6480 全站 H5 输入面内层控件不继承字体 + 占位符色落默认。

### B 端 H5 登录页不再每次手输账号名（记住上次**成功登录**的账号名）＋ 输入框文字终于垂直居中（2026-10-07，issue #6478）

用户 2026-10-07：> 还要做个小优化，账号名存在cookies中，不要每次都要输入
> 而且H5的输入框中的提示信息都不是居中的，文字偏上了

- **记住账号名**：员工「用户名@企业编码」/ 管理员手机号 / 工人工号**三个登录面各记各的**上次
  **成功登录**用过的账号名，再进登录页直接预填（独立工人登录页同样预填工号）。记的是「成功过」的，
  不是「上次输入过」的 —— 登录失败不写、从未登录过就留空（不编默认值）；**退出登录 / 切换身份不清**它
  （只是输入便利），清浏览器缓存自然清掉。
- 🔴 **绝不记 PIN / 密码 / 短信验证码**（没有例外、也没有「记住密码」开关）—— 工人共用 PAD 上更不能留凭据。
  已落反向判据（把凭据塞进本地存储即红）与类级守卫（存储键面不许出现凭据形态键名）。
- **输入框文字垂直居中**（H5）：此前 Taro H5 的 `<Input>` 是「外层圆角框 + 内层原生 input」两层，
  内层只按行高撑高 ⇒ 文字贴框顶（线上实测：内层 26px 贴在 49.9px 框的顶部，上留白 0.5px / 下留白 23.4px）。
  现在在**共享样式层**统一修（外框居中 + 内层撑满），**不改**任何输入框的尺寸 / 圆角 / 字号；
  登录页与工人登录页实测上下留白各 1px（对称）。
- 🔧 **口径替换（显式登记，不静默改）**：用户口述的「存在 cookies 中」落地为 **localStorage**
  （`Taro.setStorageSync` + `src/utils/constants.ts` 的 `STORAGE_KEYS`，与仓内既有本地记住约定同款）。
  理由：cookie 会随每个请求上行、还要处理 path/expires，而本仓 H5 既有的「本地记住」约定就是 localStorage；
  只记账号名这一条不变。
- 边界（照实登记）：不改登录协议、不改身份判据、不重排登录页版面；小程序端行为逐字不变
  （修复用的选择器只存在于 H5 产物 DOM 里）。

### 跨域形态下两个 H5 端的请求不再被预检拦掉：CORS 头白名单补齐 `X-Client-Type` / `X-Client-Request-Id`（2026-10-07，issue #6479）

- **病根**：两个 H5 端（B 端 `bmini-app`、C 端 `mini-app`）的 `utils/request.ts` / `sse.ts` / `voice.ts` / `imageUpload.ts` **每个**请求都带 `X-Client-Type`，而 admin-api 的 `setAllowedHeaders(...)` 与 ai-agent 的 `allow_headers=[...]` 都没有它 ⇒ 预检的 `Access-Control-Allow-Headers` 不回该头 ⇒ **浏览器根本不发**真实请求（前端只看到 `net::ERR_FAILED` / CORS 报错，**服务端零日志**，极易误判成「后端挂了」）。同一形态 2026-09-27 已在 `X-Worker-Session-Id` 上发生过（现象 = 「登录了但全 401」），当时把部署改成**同源**绕开了它 —— 头白名单本身没修、也**没有判据**。
- **修法**：admin-api 补 `X-Client-Type` / `X-Client-Request-Id`；ai-agent 补 `X-Client-Type` / `X-Client-Request-Id` / `X-Worker-Session-Id`。**origin 白名单一字未动**（放宽 origin 才是越权面）。
- **类级固化**：`tests/unit_ci_workflows/test_cors_custom_headers_contract.py` 扫「前端**代码里**实际发送的 `X-*` 头」⊆「两个后端的白名单」（含反空跑金丝雀）⇒ 漏登记一个头**当场具名红**，不再靠「记得加」。
- **影响面**：生产 H5 与 API **同源**（nginx 反代 `/api`）⇒ 线上行为不变；本地联调与任何分域部署形态由「全挂」变可用。

### 工人登录不再动不动要重登：会话闲置超时 一周 → 30 天（2026-10-07，issue #6473）

用户 2026-10-07：> 把工人的登录 Session 过期时间设置久一点，可以延长到 1 个月

- 全局默认 `WorkerSessionService.DEFAULT_IDLE_MINUTES` **10080 → 43200**（一周 → 30 天）；可配区间随之
  `5 ~ 43200`（单一真值：区间上界直接取默认值）；越界/非法仍回落默认 + WARN。**语义没变**：仍是**闲置**超时
  （用就续期），不新增绝对有效期，「切换工人」仍立即失效旧会话。
- 手机端（`/b/`）与一体机（`/w/`）**同长**（不分设备档）；两端「拿不到服务端配置」时的降级兜底常量同步到 43200。
- 顺手修掉一处会说错话的界面：`WorkerBar` 的「闲置 10080 分钟自动登出」改成按量级说人话（「闲置 30 天自动登出」），
  并去掉与真值不符的 `?? 15` 兜底（拿不到就不编数字）。
- 🔴 **照实登记后果（用户已知情并裁定）**：闲置保护**不再生效**（一个月不碰也不会过期）⇒ 共用设备上
  「上一个人没登出、下一个人的活记到上一个人头上」的唯一护栏只剩手动「切换工人」。

### 纯工人设备的「发货」终于打得通了：报工页按身份选发货端点（工人走 `/api/worker/shipment/**`，商家端逐字不变）（2026-10-07，issue #6472）

现场形态：一台**只有工人身份**（零商家权限）的车间设备，把一单的最后一道报完后，屏上会出现「发货」块；
而它打的是**商家端点** `POST /api/admin/production/orders/{id}/ship` —— 而 `/api/admin/**` 的门禁
把 `worker` 放进拒绝集合 ⇒ 点下去**必被服务端拒绝**，工人读完只看到一句拒绝文案、不知道该做什么
（这是「界面给了做不成的动作」，与 #6467 的 401 误诊同族）。

- **报工页发货按身份选端点**：有工人身份（`hasWorkerSession()`，单一真值）⇒ 走**既有**工人发货端点
  `POST /api/worker/shipment/orders/{id}/ship`（issue #5648 早已存在，端侧此前只有 `/w/` 在接）；
  无工人身份 ⇒ 商家端点与既有文案/校验/幂等/副作用**逐字不变**。
- **入参差异由端侧补齐**（以服务端既有契约为准，零后端改动）：工人端点 body **必填非空 `items[]`**
  （`{order_item_id, shipped_quantity>0, unit}`，缺/空 ⇒ 422「发货明细不能为空」）⇒ 端侧从读面
  `positions[].order_item_id` + 首道工序 `qty`/`unit` 映射一部位一行；工人路径同时带
  `X-Worker-Session-Id` 与幂等键 `X-Client-Request-Id`（发货不可逆，重试要去重）。
- **成功回执照常上屏**「✅ 已发货」；服务端拒绝时上屏服务端原文、**不**谎报已发货。
- 类级固化：新增「工人面动作端点归属」台账 + 元守卫（工人面动作打 `/api/admin/` ⇒ 未登记即红、
  台账只许缩短、admin 条目必须给出工人替代或「有意不搬」理由、工人替代必须真的被调用页用上）。
- 边界（照实登记）：本单只搬**发货**一个动作（`pack`/`unpack`/`recognize` 不在本单）；工人发货的
  实发数量取「应做数量」（发货块只在全部工序报满后出现，此时期望数量 = 实发数量）——
  现场若要按**实际**件数录，需给发货块补数量输入（本单不做）。

### 省料看板首屏只讲「省了多少布 / 多少钱」：删掉内部口径术语与整屏说明文字，换成结论数字 + 「几乎用完的布」批数趋势 + 省料明细（2026-10-07，issue #6459）

用户 2026-10-07（三张截图）：> 省料看板为什么一定要加上切换后（采购入库）这种概念，让新用户如何理解，图中这种数据和概念毫无意义
> 这个功能只需要用数据和规则说清楚我们是如何省下多少布料，节省了多少成本即可
> 这么多废话文字留在页面上只会干扰用户
> 我们有个剩余0.2布料在仓库的数量趋势是不是就能说明问题了

- **首屏只剩三样**：① 本期省下多少布 / 多少钱（服务端原值，带环比一句话）②「几乎用完的布（剩余 ≤0.2 米）· 批数」趋势表 ③ 默认收起的省料明细（合计行 = 服务端合计腿）。口径与边界收进折叠区。
- **删掉的**：门道卡（因果链）、术语词典、逐卡解释、「两条指标并用」说明条、**来源组对照表**（`切换后（采购入库）` / `存量导入（切换前历史包袱）` / `来源未知` 三个内部标签）、单位产出消耗表。页面自带文案只剩页头一句规则 + 趋势一句 + 折叠区口径。
- **这是对 #5144「两条指标必须并用」的有意推翻**（用户亲裁，不是放宽）：指标①的实质（布有没有被用干净）改由「几乎用完的批数」趋势承担；**口径一字未改** —— 历史导入仍不进趋势的分子分母（服务端新序列只含采购腿），前端仍零算术、零好坏判定，无数据不冒充 0。
- 类级固化：`user-copy-jargon-guard` 新增形态③（服务端分组标签进用户可见文案即红），同批修掉米宝会话卡里同族的「存量导入入库（单列）」。

### 工人身份在手机端终于有地方落脚：登录页加「工人登录」入口 + 工人工作台 + 报工页不再对着没身份的人给写入口（2026-10-07，issue #6467）

用户 2026-10-07：> 那 H5 页面应该在登录页面再加个工人 pin 码登录的入口，把工人和管理&员工的菜单以及功能要区分设计，这样才是合理的

背景（现场实测，生产 app.migaozn.com）：管理员账号在 H5 点「完成报工」⇒ 弹「登录已过期，请重新登录」并被踢回登录页，重登再点仍然如此。

- **登录页第三个入口「工人登录」**：工号 + PIN（可选设备标签）⇒ 走**既有** `POST /api/worker/login`；
  报工页 / 工人工作台的引导都直达它（`/pages/auth/login/index?tab=worker`）。工人登录成功进**工人工作台**
  （不再是商家 tabBar：工人零商家权限，落到「问米宝」只会 403/空页）。
- **新页「工人工作台」**（`pages/worker/home/index`）：当前工人（工号 + 姓名，来自服务端工人 session）
  + 扫码报工 / 拍照入库 / 补打入库标签 + 退出工人身份；**不出现**任何商家面入口（问米宝/数据/坐席/管理面）。
- **报工页身份分流**：本机没有工人身份时**不再渲染**「完成报工」/【开工】写入口，改为
  「请先用工号 + PIN 登录工人身份」+「去登录工人身份」（入库页早就是这个形态，报工页此前漏了）。
- **修掉一个被误诊的错误**：任何 401 + 本机有商家登录态都会被读成「商家会话过期」⇒ 清商家 token、
  踢回登录页。而工人端点的 401 与商家会话无关（报工写入口只认工号 + PIN）⇒ 现在只清工人态、
  上屏服务端文案、不跳商家登录页；**商家端点的 401 行为逐字不变**。
- 边界（照实登记）：不改后端、不改 `/w/`、不改 admin-web；有商家身份的设备（管理员 + 没有工人身份）
  仍不能直接报工，会看到可行动的引导 —— 这是有意的（报工归属必须有工人档案 = 计件工资凭证）。

### B 端 H5「问米宝」快捷入口换成 B 端商家场景，并与 PC 端共用服务端单一真值（2026-10-07，issue #6468）

用户 2026-10-07：> B端H5页面米高agent入口的几个快捷菜单直接抄袭的C端设计，应该和B端需求场景相结合，重构下

- 六格内容换成**商家场景**（每条问句逐字取对应工具 `description` 的【触发】词，保证问得出来就答得出来）：
  📊今日经营「今天经营怎么样？」· 🚨交付风险「哪些订单快到交期还卡着工序？」· 📦库存告急「有哪些低库存的商品？」·
  🏷️商品健康度「哪些商品卖得好但退货高？」· 🛠售后待办「有哪些售后工单还没处理？」· 👥客户回访「哪些老客户最近不下单了？」
- 换掉的是**顾客视角**的旧六条（「推荐一下热门窗帘产品」「帮我查一下物流」「我想咨询售后问题」…）——
  那是从 C 端小布主页抄来的；同时消掉**双源**：内容真值收到服务端 `GET /api/chat/quick-actions`
  （`backend/ai-agent-service/app/api/chat.py` 的 `QUICK_ACTIONS`），H5 只渲染服务端下发的那份。
- **PC 端（admin-web）的快捷操作气泡同步换成同一套**（原先展示的是模块名「订单管理 / 商品管理 / 经营看板…」，
  属「拿系统能力名当引导」的反模式）；两个入口共用一份内容 ⇒ 不再各写一套、各自漂移。
- 判据：每条入口必须能追溯到「米宝已绑定 ∧ 该 skill 确实有这条 tool」（引自 `docs/agent-feature-design.md` §九
  「引导了却做不到，比不引导更伤」）；H5 端再硬编码入口内容即判红。形态（六格等权 2 列 × 3 行）与欢迎语不变。

### 登录页 / 首次改密页的产品定位文案由「AI电商管理」改为「AI经营管理平台」（2026-10-07，issue #6463）

用户 2026-10-07：> 米高 / 企业级AI电商管理解决方案，这里的定位已经不太对了，我们不单单管理电商了，你想个更贴切的

- 改的是**用户看得见的字**三处：登录页副标题、首次登录改密页副标题、浏览器标签标题与 SEO 描述 ——
  统一为「企业级AI经营管理平台」/「米高 - AI经营管理平台」。
- 口径：产品已覆盖客服 · 交易 · **生产** · 仓储物料 · 组织五块（加工单 / 智能派单 / 计件工资 /
  入库单 / 余料台账 / 省料看板都与「电商」无关，客户是有加工车间的布艺实体企业）⇒「电商管理」既窄又误导。
- 明确不改：官网企业站首页的「电商零售」是**客户行业举例**（私域询单），不是米高自身定位。
- 类级守卫：生产源码里再冒出旧定位串即判红（`tests/unit_ci_workflows/test_positioning_copy_terms.py`）。

### 左侧大菜单子项重排：客户服务/生产管理/仓储与物料三组按动线排序，「商品管理」沉到所有分组之后（2026-10-06，issue #6457）

用户 2026-10-06：> 商家后台大菜单下的子菜单顺序要重新设计下，让整个产品的菜单顺序也自洽

- **组名、组归属、权限码、路径一字未动**，只改**渲染顺序** ⇒ 对任何岗位的**可见项集合零变化**（纯顺序）。
- **客户服务**：`在线接待 → 知识库 → 售后工单 → 客户列表`（原「客户列表」把「边接待边查知识库」这对动作隔开）；
  改为「接待与工具 → 售后出口 → 客户档案（最低频）」。
- **生产管理**：`加工项管理 → 工艺配置 → 生产看板 → 智能派单 → 计件工资` —— 加工项/工艺是**派单机的输入**
  （加工费组合的 `items[]` 取自加工项目录），原序却把「用结果的人」排在「准备输入的人」之前。
- **仓储与物料**：`入库单 → 库存明细 → 发货单 → 余料台账 → 省料看板` —— 改成「单据（进 → 账 → 出）→ 台账 → 分析」，
  库存明细（#6404 新页）不再被甩在组末、也不再与「省料看板」交叉。
- **「商品管理」一级项沉到所有分组之后**（原插在「工作台」与「客户服务」之间）：组名即「分组」，
  把它渲染在组与组之间会让「大菜单并列」自相矛盾。⚠️ 席位组（组织管理）不可见时，它**挂到当前可见分组的末尾**，
  **不再跳到菜单第一行**（实测：七个种子岗位里只有 admin 持 `system:view` ⇒ 旧回落口径会让 6 个岗位看到的
  「商品管理」跑到最上方，与「沉底」正好相反）。
- 判据：菜单三源同构守卫 + 五处顺序期望表（前端五份、服务端两份、权限矩阵七岗位）逐值写死 ⇒ 无声改回即红。

### 用户可见文案里的「洗水码」统一改为「水洗唛」（2026-10-06，issue #6451）

用户 2026-10-06：> 我们页面展示的洗水码文案是不对的吧，要改成水洗唛？

- 改的是**用户看得见的字**：打印预览层标题、生产明细的两处弹窗说明、工人端扫码结果的按钮与提示。
- 口径：**唛** = 那张缝在布上的标签、**码** = 标签上的二维码 ⇒ 指**标签**时说「水洗唛」，
  指**码**时说「水洗唛上的报工码」（工人端三处按这个分开说，不再把标签当成码）。
- 注释、内部命名（`wash-code` 码空间 / 报工短链）与历史裁定原话**一律不动**（改了会破坏可追溯性）。
- 类级守卫：用户可见文案里再冒出旧词即判红（`tests/unit_ci_workflows/test_wash_label_copy_terms.py`）。

### 加工单生产明细支持「免驱动直连打印机」打洗水码：不装驱动的标签机也能打，与原有系统打印并存（2026-10-06，issue #6439）

用户 2026-10-06：> 其实我们不要做成打印机定制功能，因为可能企业内部用的是其他类型的打印机，只要我们功能支持能连接上不同类型的打印机即可
> 这个需要考虑用户有通过 window 电脑安装打印机驱动或者蓝牙连接，或者 usb 连接各种情况

- 生产明细页在「打印任务卡」旁新增**「直连打印机打印」**：**不装驱动**也能把洗水码送进标签机（浏览器蓝牙 / WebHID 直连），
  打印内容 = **二维码 + 大字短码 + 件名/部位**（水洗唛是缝在布上的小标签，且常见机型只有 203dpi，全字段面打出来会糊）。
- 🔴 **两条通道并存，不是替换**：「打印任务卡」走的仍是**系统打印**，覆盖**任何**装了驱动的打印机
  （Windows 驱动 / USB / 网络 / 已配对蓝牙）；直连那条只覆盖**带打印协议的机型**，胜在**不用装驱动**。
  直连不可用时按钮**直接禁用**并逐条说明该怎么走（换 Chrome / 保持 https / 用系统打印…），不是点下去才失败。
- 纸张尺寸**不按机型写死**：画布宽高由打印机**自报**的分辨率与打印头宽度推出 —— 换别的机器不用改代码。
- **短码绝不因空间不足被裁**：窄纸自动缩字号，窄到连最小字号都放不下就**明确报错中止**，
  而不是打出一张没有短码的废纸（短码是工人手输报工的降级入口）。
- 顺带修掉一处**同根因**缺陷：工人端「入库标签」的蓝牙打印在真机上**必然连不上**（调用方式错，
  系统提示「未搜索到打印机」而机器其实是好的），已按真机实测形态修正。

### 工人档案新增「重置 PIN」：管理员拿到工人 PIN 的唯一出口（原 PIN 查不到 —— 系统只存不可逆加密结果）（2026-10-06，issue #6432）

用户 2026-10-06：> 这里管理员查不到工人的pin码　　　> 应该加个查看Pin码的功能，只有管理员权限才能看

- **员工管理 → 工人档案** 每一行新增「重置 PIN」：弹窗里可手输新 PIN，**留空则由系统随机生成 6 位**；
  确认后当场显示新 PIN，并明确提示「**关掉本窗口后就查不到了**」，请当面告知工人本人。
- 🔴 **口径（照实登记）**：**不提供「查看原 PIN」** —— PIN 在库里是 BCrypt 哈希（不可逆），列表与视图面还显式脱敏
  ⇒ 原值谁都读不出来；**存量工人只有哈希，即使今天改成可逆存储也恢复不了**。所以出口做成「重置并告知新值」，
  存储安全面**不降级**（不落明文、日志不打 PIN）。
- 权限与「新建工人档案」同档（`employee:create`）：只有列表读权限的角色看得到列表，但重置入口不可用。
- 后端新增 `PUT /api/admin/workers/{id}/pin`：**只认工人档案**（拿员工 id 调 ⇒ 404，不会成为「改任意用户密码」的
  第二条路）、租户隔离、只更新 `password_hash`（不动工号 / 姓名 / 状态 / 权限）；重置后**旧 PIN 立即失效**、新 PIN 即可登录。
- 类级固化：新增元守卫「**建号即设口令的能力面必须同时有重置出口**」（未配对即红 / 台账只许缩短），
  防止同族「只能建、不能救」的口令死角再出现。

### 订单详情页的打印入口按订单状态补齐：待付款能打报价单，待发货/生产中能打销售单与加工单（2026-10-06，issue #6434）

用户 2026-10-06：> 之前让你设计过打印销售单，报价单等功能，我在订单详情中没有看到打印功能

- **病根（照实登记）**：四个打印入口（发货单 / 报价单 / 加工单 / 销售单）自 #5651 引入起**只挂在「已发货」「已完成」两个状态区**，
  「**待发货 / 生产中 / 待付款**」下一个打印按钮都没有 —— 而这三张单据恰恰是发货**之前**就要用的
  （销售单随货给客户、加工单下车间、报价单先行）。#5651 条目里写的「待发货」与当时的实现**不符**
  （历史条目已归档只读，此处登记事实，不改写历史）。
- **现在按状态给入口**：**待付款** ⇒ 报价单；**待发货 / 生产中** ⇒ 报价单 + 加工单 + 销售单；
  **已发货 / 已完成** ⇒ 四份单据（**口径一字未变，只做加法**）；已关闭 / 退款售后中 ⇒ 无。
- 四个入口收敛成**一张表**（`PRINT_TARGETS_BY_STATUS`，`frontend/admin-web/src/app/(dashboard)/orders/[id]/OrderDetail.tsx`）
  + 一个渲染器（`PrintActions`）：按钮文案取 `PRINT_TARGET_SPECS[*].title`（与「打印前的纸面自检层」标题**同一份**真值）
  ⇒ 以后再回到「每个状态各抄一份按钮」的写法，类级元守卫当场判红。
- **打印链路一条未改**：仍走 #5914 的共享入口（先开纸面自检层，层里点「打印」才真的出纸）与同一套介质矩阵；
  待付款**不加**发货单入口（未发货谈不上补打）。

### 省料看板重做：先给结论、把「门道」画出来、口径都说人话（2026-10-06，issue #6430）

用户 2026-10-06：> 省料看板看不明白这里是什么意思，如果是新用户这么解释这些概念
> 你需要重新设计整个页面布局，如何把这个省料的故事讲清楚明白，让用户能看懂逻辑和门道

- 页面从「五张表堆在一起」改成**一条布的生命周期体检**：结论条（现在什么状况）→ 门道卡（为什么一次给两个数
  + 术语词典）→ 三张结论卡（用不尽 / 买太多 / 省了多少）→ 来源组对照 → 布剩在哪（异常优先 + 展开全部
  + 一键看批次）→ 省在哪（`公式 − 排料 = 省料` 的减法视觉 + **合计行**）→ 在变好还是变坏（趋势 + 环比）
  → 口径与边界（折叠）。
- **新增环比**：省料米数 / 金额与「剩余最小档占比」在**相邻两个有数据的期间**上对比（没数据的月份
  **不生成 0**，否则「没采购」会被读成「采购下降」）。买 / 省 / 单位消耗各自的方向由**服务端**判定
  （省料 ↑ 更好、采购 ↓ 更好、米每㎡ ↓ 更好）——页面不自己算、也不自己判好坏；
  「剩余占比」**有意不给好坏**：它的方向会被排料省料反向污染（排料省 ⇒ 批次剩更多 ⇒ 占比反而更差，见 #5144）。
- **本期还没过完就先不算环比**：拿「才过 6 天的月份」与整月比大小，会把「这个月还没进货」读成「买得更克制」
  （页面实测打出过「上期 13236.5 米 → 本期 220.5 米 · 变好了」）⇒ 本期是**进行中的期间**（按月 / ISO 周）时不给方向，
  页面写「本期还没过完，环比先不算」。
- **新增逐单省料合计行**：直接渲染服务端合计腿（前端不求和 —— 「看板汇总 == Σ 逐单」逐值相等是本模块的硬口径）。
- 以前只有内行看得懂的口径，现在写在**页面上**：两张表的「时间」是**收货月 vs 消耗月**（不是一回事）；
  「剩余占比」的分母是**批数**不是米数；**无数据 ≠ 0**；**省料金额是下界**（缺均价的行不计入）；
  趋势的产出面积**跨品类不可比**，只跟自己的历史比。
- 存量导入（切换前的历史包袱）依旧**单列、永不相加**；批次数为 0 是事实、占比读不出写「无数据」。

### 库存明细（仓储与物料）新增「批次余量（每卷剩多少）」视图：一卷裁剪后还剩多少米，在同一页就能看（2026-10-06，issue #6417）

用户 2026-10-06：> 库存明细还是缺乏单批次的剩余量，比如 1 卷 = 67 米，经过加工裁剪后应该有个剩余米数

- `/stock-ledger` 加**第二个视图**（与「库存流水（按 SKU）」并列切换）：一行 = 一个**批次**（一卷布）——
  批次号 / 货号·SKU / 缸号 / 入库单 / **入库米数** / **已消耗** / **剩余米数** / 收货日期；
  余量为 0（用尽）的批次**照样列出**（用完了本身是要看的信息），余量 ≤0 用琥珀色标出，不静默吞掉。
- 「剩余米数」是**派生值**（= 入库米数 − 已派工消耗），与「商品详情 → 批次账」**同一读面、同一口径**，
  **不另立一份库存数**：页面只原样渲染服务端值，不自己再减一遍（判据用「见证批次」钉住：
  服务端 67 / 20 / 46.5 而现算是 47 ⇒ 自算即红）。
- 权限**不新造码**：批次读面（`GET /api/admin/batch-stock/batches`）的方法级权限与库存明细页菜单节点码
  **逐字同码**（`product:list`）⇒ 不出现「新码今天无人持有 ⇒ 该视图对所有人不可见」。
- 🔴 **口径（照实登记）**：批次视图**要求先选商品** —— 该端点**没有分页参数**，不选商品就是拉整个租户的
  批次；宁可不查 + 明确提示，也不做「一次拉全量」的假方便。跨商品的「哪些批次快用尽」看省料看板的剩余量分布。
- 两本账**不合并**：流水是 SKU 级（`stock_ledger_entries`）、批次余量是批次加工账
  （`stock_batch_consumptions`）—— 量纲不同，并成一行即造假口径（页面在批次视图下不残留流水行、不显示单据号筛选）。

### 后台新增「库存明细」页：查得到一个 SKU 的库存为什么会从 X 变成 Y（2026-10-06，issue #6404）

用户 2026-10-06：> 我在哪里查批次的剩余布料？我们是不是缺了库存明细这个功能

「批次剩余布料」本来就能查（商品详情 → 批次账 / 余料台账 / 省料看板 / 米宝），但**库存流水查不到**：
后端只读端点 `GET /api/admin/stock-ledger`（issue #4055）与 agent 工具 `stock_ledger_query`（issue #5247）
早就在，`StockLedgerController` 的 javadoc 也把「不做前端页面」逐字登记为**显式延后项**
⇒ 同一个问题**米宝答得出、商家在后台点不出来**（`git grep -c "stock-ledger" origin/main -- frontend/` = 零命中）。

- 侧边栏「仓储与物料 ▸ 库存明细」（`/stock-ledger`）：一行 = 一次 SKU 级库存变更
  （时间 / 货号·SKU / 变动 / 变动前 / 变动后 / 原因 / 单据号 / 操作人 / 成本金额）+ 分页。
- 🔴 **成本 NULL 显示「未知」，不伪造 `¥0.00`**（存量行成本列全为 NULL）；数量 NULL 显示「-」。
- 🔴 **页面不重算**：`delta` / `beforeQty` / `afterQty` / 金额一律原样渲染服务端值，
  判别器 = 测试里的**见证行**（服务端值与「现算」值故意不等的那一行）。
- 商品筛选**分两步**（先按关键词搜商品拿到 `productId`，再按 id 查流水）—— 该端点**没有**关键词参数，
  传了会被服务端静默丢弃 = 拿全量冒充过滤结果。
- 权限码取**既有** `product:list`（与端点注解逐字同码）⇒ 零授权 delta；
  菜单三源（`config/menu.ts` / `MenuController` / `AuthService`）+ 路由守卫 + 面包屑同批补齐。

### 米宝新增「缺料风险」视图：按未完成订单需求核对 SKU 权威库存，回答「哪些商品会被吃空」（2026-10-04，issue #6280）

- 以前：库存侧只有一条静态阈值告警（`sku.stock <= 100`），既不看你手上有多少未完成订单，
  也没有跨域聚合 —— 用户原话「其实没啥用」。
- 现在：米宝可回答「**哪些商品会被未完成订单吃空、缺多少米**」。需求 = 未完成订单
  （`confirmed` + `producing`）的用量，且**只纳入商品档案 `unit = '米'` 的商品**；供给 = SKU 级
  **权威库存**（`SUM(product_skus.stock)` 现场聚合，**不读**派生冗余的 `products.stock`）；
  输出按缺口分层（`blocked` / `critical` / `soon` / `short` / `safe` / `unknown`）排序。
- 边界（如实登记，都是"不许假绿"的落点）：① **单位不可比**的商品（`unit ≠ 米`）显示为**未知**，
  **不显示 0** —— 「读不出」不等于「没有需求」；② **交期未知 ≠ 今天到期**：没填交期的商品落
  `short`（缺口确定、紧迫性未知），不与 `critical`（临近交期）混为一谈；③ **预测层未启用**：
  历史台账真实深度只有 2 周（要求 8 周）⇒ 速率 / 耗尽日一律为**未知**，**不做硬算**；
  重启条件 = 真实周桶深度 ≥ 8 周（约 2026-11-15 后）。
- 未交付面（显式登记，非遗漏）：商家页面与 §15 UI 旅程验收拆到 issue #6282。
