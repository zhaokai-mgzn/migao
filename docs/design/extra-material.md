# 额外用料统一表达（issue #10510 / #10516）

## 口径

订单行的总用料由系统派生，操作员不能直接改总用料；但有额外用料时，**主布（基础 T）可以输入**：

```text
T = 主布（基础面料米数，可手改）
加工 = [接高布带额外, 绑带额外, ...]（可手改/恢复系统值）
fabric_meters = T + Σ 加工
processing_meters = T
订单数量 = fabric_meters
```

接高布带 / 绑带是前两个实例；后续涉及额外用料的工艺都按同一模型在订单表达，不再各写一套字段与界面。

## 行状态

```ts
extraMaterialOverrides?: Record<string, number | null> // key = kind；数字含 0；缺键/null = 系统值
baseMaterialOverride?: number | null                   // 主布手改值；null = 跟随算料引擎基础 T
```

系统值保存在算料结果里：`plan.join_band_auto_extra_m`、`tieback.autoExtraMeters`。

## 快照

每个工艺的 `processingInfo` 快照都保存：

```ts
extraMeters          // 实际生效
autoExtraMeters      // 系统值，用于恢复
extraOverridden      // 是否手改过额外用料；改单回填只看这个
baseMeters           // 当前主布（基础 T）
baseOverridden       // 是否手改过主布；改单回填只看这个
mode?                // 余料 / 加料（绑带；订单页不再展示徽标）
```

接高布带快照在 `processingInfo.joinBand`，绑带在 `processingInfo.tieback`。

## 订单页

- **无额外用料**：沿用原来的 `用料米数` 输入，它就是主布，可直接修改；没有单独的主布/加工/总拆段。
- **命中额外用料**时，`用料米数` 下出现一条组合输入条：
  - `主布 [可输入] 米 + 加工 [接高布带 可输入] 米 [绑带 可输入] 米 = 总 [只读] 米`；
  - 主布、加工都在同一条内联组合条里；总用料用灰底只读显示，由主布 + 加工实时派生；
  - 标签使用「主布 / 加工 / 总」；订单行不展示「自动 / 加料 / 余料」字样；
  - 手改额外用料后只出现恢复图标，hover / aria 文案为「恢复系统值（X 米）」；不手改不占位；
  - 填 `0` 是合法手改值，不等同于恢复系统值；
  - 只在命中时出现：任一工艺系统值 > 0，或该工艺已有手改（含手改成 0）；系统值为 0 且未手改时不常驻。
- 提示行：`总用料 = 主布 X 米 + 加工 Y 米（总用料不可直接改，改主布或加工会重新计算）`。

## 加工费行联动

只有费用行的计量口径等于额外米数时，数量才跟随额外用料：

| 工艺 | 费用行 | 数量 | 联动 |
|---|---|---|---|
| 接高布带 | 接高布带 / 米 | 额外米数 J | 改额外用料 ⇄ 改费用行数量 |
| 绑带 | 新式/老式绑带 / 套 | 开数（或固定 1） | 数量只读、随开数；额外用料走单独字段 |
| 后续工艺 | 由 `feeRowQuantityFollowsExtra` 声明 | 按工艺 | 按声明决定是否联动 |

## 费用 / 纸面

- 额外用料并入主布行 `fabric_meters`，按主布单价收费，不新增独立材料费行。
- 费用明细显示「其中：接高布带料 / 绑带料（加 X 米）」（如 `绑带料（加 0.4 米）`），不参与加总。
- 水洗唛、加工单、销售单、报价单、订单详情都读实际生效的额外用料。
- `processing_meters` 仍为 T，主加工费组合价不受额外用料影响。
- `autoFeeOptionKeys` 双算防护不变。

## 改单与历史

- 改单回填：`extraOverridden === true` 时恢复额外用料手改值；`baseOverridden === true` 时恢复主布手改值。
- 历史未手改单按系统值重算。
- 历史单总用料是人工指定且带额外用料的：保持只读，显示「人工指定 / 恢复按公式计算」，不静默改数量。
- 取消勾选工艺清掉对应覆盖值，下次重选不携带旧手改。

## 实现落点

- `frontend/admin-web/src/lib/extra-material.ts`：统一注册表、条目读取、`主布 + Σ 加工` 写回。
- `frontend/admin-web/src/lib/order-create/types.ts`：`extraMaterialOverrides`、`baseMaterialOverride`。
- `frontend/admin-web/src/lib/order-create/calc.ts`：快照 `autoExtraMeters` / `extraOverridden` / `baseOverridden`。
- `frontend/admin-web/src/components/orders/order-create/LineItemBlock.tsx`：无额外用料 = 原输入；命中 = 主布/加工/总组合输入条。
- `frontend/admin-web/src/app/(dashboard)/orders/new/page.tsx`：主布 / 额外用料覆盖值回调、接高布带费用行数量同步。
- `frontend/admin-web/src/lib/order-edit-prefill.ts`：改单恢复主布 / 额外用料手改值。
- `frontend/admin-web/src/lib/fabric-extra-display.ts`：费用明细「绑带料（加 X 米）」。
