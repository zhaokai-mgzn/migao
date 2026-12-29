# 订单附加项通用规则（V280 / issue #10839）

加工项与特殊选项在「配置目录 + 下单选择」层同构：两者都可以有 **算料规则** 和 **收费规则**。
本版本把原先绑在绑带 / 接高布带上的硬编码规则提升为目录项字段，并由算料引擎统一求值。

## 1. 数据模型

目录项（`processing_items` / `production_special_options`）新增两列 JSONB：

```jsonc
// calc_rule：参与算料；NULL = 不影响用料
{
  "type": "extra_material",            // 或 join_band
  "params": {
    "condition": { "field": "height", "op": ">=", "value": 2.4 },
    "basis": "open_count",
    "meters_per_unit": 0.2
  }
}

// fee_rule：收费方式；NULL = 类型默认（特殊选项按套价 / 加工项进加工费组合）
{
  "mode": "manual_row",                 // combo | per_set | manual_row | none
  "enabled": true,
  "count_basis": "open_count",          // fixed_1 | open_count | extra_meters
  "unit": "套",
  "price": 10
}
```

- `extra_material`：窗高 ≥ 门槛时 `max(1, 开数) × 每只米数`，否则 0（余料）。
- `join_band`：勾选且满足 `净窗高 − 门幅 ≤ join_band_max_gap`、单幅装不下时，取最小可接高门幅；
  片数 = `ceil(T / 门幅)`，额外 = 片数 × `strip_height`（默认 0.15）。
- 参数随目录项；`join_band_max_gap` / 卷边 / 进位步长等全租户几何阈值仍在租户算料口径配置。
- 旧字段（特殊选项 `auto_fee_*` / `auto_material_*`）保留兼容：迁移回填规则字段，写面同时镜像旧字段，
  读面规则字段为空时按旧字段推导。

## 2. 算料引擎

- 入参新增 `calc_rules: [{key,label,source_kind,type,params}]`；由 admin-api 按选中项从目录解析
  （`OrderAddonRuleResolver`），前端只传选中的 `processing_items` / `special_options` 名称。
- 引擎（`curtain_calc.build_quote`）按类型求值，输出：
  - `base_meters`：基础米数 T（主加工费口径）
  - `processing_meters`：= base_meters
  - `calc_extras[]`：每一条规则的 `{key,label,source_kind,type,base_meters,pieces,extra_meters,mode?,threshold?,affects_plan?,door_width?}`
  - `fabric_meters = base_meters + Σ extra_meters`（统一进位出口）
- 兼容：旧 `join_band_requested` 布尔仍可用（等价于默认 `join_band` 规则）；旧响应键
  `join_band_*` 继续产出。未知规则类型 / 非法参数 ⇒ 显式报错（fail-closed）。
- 绑带算料从前端 `tieback-auto-fee.ts` 搬入引擎；前端只读 `calc_extras`、叠加操作员手改、写快照。

## 3. 订单与纸面

- `processingInfo` 新增通用快照 `calcExtras` / `autoRules`；旧 `joinBand` / `tieback` 继续写入并兼容读取。
- 费用明细「其中：{选项名}料（加 X 米）」、水洗唛/加工单/销售单/报价单附加行都按快照数组逐项输出，
  不再硬编码「绑带」。
- 自动加工费行按 `fee_rule` 生成：special option 的 manual_row 按 open_count/fixed_1 生成；
  所有带 manual_row 规则的选项各自一行，删除记忆按选项记录。

## 4. 配置界面

- 设置页「加工项 / 特殊选项」合并为同一入口的两个页签（`OrderAddonsPanel`）。
- 通用规则编辑器（`AddonRuleFields`）：算料规则下拉（不参与 / 按开数加料 / 接高布带）+ 收费方式下拉
  （默认 / 自动带一条加工费行 / 不自动收费），只显示相关字段并给实时人话预览；不暴露 JSON。
- 列表摘要以短句展示规则；页头收紧为单行。

## 5. 兼容与测试

- 历史订单按 `processingInfo` 快照展示；前端读快照时兼容旧 `tieback` / `joinBand`。
- Python 引擎以 `tests/test_production/test_calc_rules_generic.py` 等逐值对照旧口径
  （接高布带 14.1 / 基础 13.3；绑带按开数加料）；Java 服务写面、前端规则编辑器与订单页各有判据。
