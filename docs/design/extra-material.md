# 额外用料统一表达（issue #10510）

## 口径

订单行的总用料永远由系统派生，操作员不能直接改总用料：

```text
T = 基础面料米数
额外用料 = [接高布带额外, 绑带额外, ...]
fabric_meters = T + Σ 额外用料
processing_meters = T
订单数量 = fabric_meters
```

接高布带 / 绑带是前两个实例；后续涉及额外用料的工艺都按同一模型在订单表达，不再各写一套字段与界面。

## 行状态

```ts
extraMaterialOverrides?: Record<string, number | null> // key = kind；数字含 0；缺键/null = 自动
```

自动值保存在算料结果里：`plan.join_band_auto_extra_m`、`tieback.autoExtraMeters`。

## 快照

每个工艺的 `processingInfo` 快照都保存：

```ts
extraMeters          // 实际生效
autoExtraMeters      // 自动值，用于恢复自动
extraOverridden      // 是否手改过；改单回填只看这个
baseMeters           // 基础 T
mode?                // 余料 / 加料（绑带）
```

接高布带快照在 `processingInfo.joinBand`，绑带在 `processingInfo.tieback`。

## 订单页

- 命中额外用料时，`用料米数` 只读，显示 `总用料 = 基础 T + 额外 X 米（总用料不可直接改）`。
- 「额外用料」区只在命中时出现：任一工艺自动额外 > 0，或该工艺已被手改（含手改成 0）。自动为 0 且未手改时不常驻，总用料恢复可编辑。
- 区内的行按 `EXTRA_MATERIAL_KINDS` 顺序渲染，样式沿用页面既有的 `rounded border-neutral-200 bg-neutral-50/60` 详情条：
  - 左侧工艺名 + 右对齐数字输入 + 单位「米」；
  - 绑带显示当前模式徽标（`余料` / `加料`，hover 提示 `0 = 余料；大于 0 = 加料`）；
  - 未手改显示「自动」，手改后显示带图标的「恢复自动（自动值 米）」；
  - 填 `0` 是合法手改值，不等同于恢复自动。
- 无额外用料的普通行保持原有总用料可编辑行为。

## 加工费行联动

只有费用行的计量口径等于额外米数时，数量才跟随额外用料：

| 工艺 | 费用行 | 数量 | 联动 |
|---|---|---|---|
| 接高布带 | 接高布带 / 米 | 额外米数 J | 改额外用料 ⇄ 改费用行数量 |
| 绑带 | 新式/老式绑带 / 套 | 开数（或固定 1） | 数量只读、随开数；额外用料走单独字段 |
| 后续工艺 | 由 `feeRowQuantityFollowsExtra` 声明 | 按工艺 | 按声明决定是否联动 |

## 费用 / 纸面

- 额外用料并入主布行 `fabric_meters`，按主布单价收费，不新增独立材料费行。
- 费用明细显示「其中：接高布带料 / 绑带料（已含在主布行）」，不参与加总。
- 水洗唛、加工单、销售单、报价单、订单详情都读实际生效的额外用料。
- `processing_meters` 仍为 T，主加工费组合价不受额外用料影响。
- `autoFeeOptionKeys` 双算防护不变。

## 改单与历史

- 改单回填只在 `extraOverridden === true` 时恢复手改值；历史未手改单按自动值重算。
- 历史单总用料是人工指定且带额外用料的：保持只读，显示「人工指定 / 恢复按公式计算」，不静默改数量。
- 取消勾选工艺清掉对应覆盖值，下次重选不携带旧手改。

## 实现落点

- `frontend/admin-web/src/lib/extra-material.ts`：统一注册表、条目读取、`T + Σ 额外` 写回。
- `frontend/admin-web/src/lib/order-create/types.ts`：`extraMaterialOverrides`。
- `frontend/admin-web/src/lib/order-create/calc.ts`：快照 `autoExtraMeters` / `extraOverridden`。
- `frontend/admin-web/src/components/orders/order-create/LineItemBlock.tsx`：只读总用料 + 额外用料区。
- `frontend/admin-web/src/app/(dashboard)/orders/new/page.tsx`：覆盖值回调、接高布带费用行数量同步。
- `frontend/admin-web/src/lib/order-edit-prefill.ts`：改单恢复手改值。
