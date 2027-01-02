/**
 * 下单页的**布料行**（售卖形态 = 布料）—— issue #8725 第一档切片产物。
 *
 * 单一职责：按米卖布时那一行的**售卖方式 / 米数 / 单价 / 卷数 / 卷长**录入。
 * 不出现宽高 / 工艺规格 / 部位行 / 加工项 / 加工费（issue #4493：布料单无加工）。
 *
 * issue #11055（用户 2027-01-02）：恢复**整卷 / 散剪**选择，并让录入面按售卖方式联动 ——
 * 散剪只出 数量 + 单价；整卷出 卷数 + 每卷米数 + 数量（= 卷数 × 每卷米数，只读）。
 */
import { Button, NumberInput } from '@/components/ui'
import { type OrderLineItem } from '@/lib/order-create/types'
import { Label } from '@/components/orders/order-create/primitives'
import { rollQuantityOf, sellingMethodOptionsOf } from '@/lib/order-create/calc'
import { SellingMethodLabels, type SellingMethod } from '@/types'

/**
 * **布料行**（issue #4493，用户裁定「如果是布料下单就**无加工**了」）：
 * 只有 **米数 / 单价** —— 不出现宽高 / 工艺规格 / 部位行 / 加工项 / 加工费。
 *
 * 为什么不复用部位行：部位行整套（工艺规格 8 项 + 宽高 + 加工项 + 算料）对布料**全是噪音**，
 * 而且宽高对布料没有意义（布料按米卖，没有成品尺寸）。
 */
export function FabricRow({
  line,
  errors,
  specPicker,
  onChangeQty,
  onChangePrice,
  onChangeSellingMethod,
  onChangeRollCount,
  onChangeRollLength,
}: {
  line: OrderLineItem
  errors: Record<string, string>
  /**
   * **门幅 / 规格**节点（2026-09-30 第四批）—— 由组级传入的**唯一一份** JSX。
   * 布料没有「用料与规格」这一步，但「按什么规格买」仍是这一行的输入 ⇒ 与数量 / 单价同一行。
   */
  specPicker?: React.ReactNode
  onChangeQty: (q: number) => void
  onChangePrice: (p: number) => void
  /** 售卖方式（issue #11055）：散剪 / 整卷 —— 决定下面的录入面与 payload 口径 */
  onChangeSellingMethod: (m: SellingMethod) => void
  /** **卷数**（issue #5846）：整卷模式必填（正整数） */
  onChangeRollCount: (n: number | null) => void
  /** **每卷实际米数**（issue #5846）：默认带出商品 `products.roll_length_m` */
  onChangeRollLength: (n: number | null) => void
}) {
  const errQty = errors[`line_${line.id}_quantity`]
  const errPrice = errors[`line_${line.id}_unitPrice`]
  const errRollCount = errors[`line_${line.id}_rollCount`]
  const errRollLength = errors[`line_${line.id}_rollLengthM`]
  const inputClass =
    'w-full h-9 px-3 rounded border border-neutral-300 text-sm focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/15'

  const method: SellingMethod | null =
    line.sellingMethod === 'full_roll'
      ? 'full_roll'
      : line.sellingMethod === 'bulk_cut'
        ? 'bulk_cut'
        : null
  const isFullRoll = method === 'full_roll'
  const configuredOptions = sellingMethodOptionsOf(line.product)
  // 当前值不在商品可选集里（改单回填的历史值 / 商品配置变更）⇒ 仍展示当前值，不让人看不见原值
  const methodOptions =
    method && !configuredOptions.includes(method) ? [method, ...configuredOptions] : configuredOptions
  const rollsTotal = rollQuantityOf(line.rollCount, line.rollLengthM)
  const rollDiff =
    isFullRoll && rollsTotal !== null
      ? Math.round((Number(line.quantity) - rollsTotal) * 100) / 100
      : null
  return (
    <div className="rounded-lg border border-neutral-200 p-3">
      {/* ===== 售卖方式（issue #11055）：散剪 / 整卷 =====
          选项来自商品 `sellingMethods`（未配置 ⇒ 两者都可选）；与「售卖形态」同款 chips。 */}
      <div className="mb-3 flex items-center gap-2">
        <span className="text-xs font-medium text-neutral-600">售卖方式</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="售卖方式">
          {methodOptions.map((m) => {
            const active = method === m
            return (
              <Button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                variant="secondary"
                size="sm"
                onClick={() => onChangeSellingMethod(m)}
                className={
                  'h-8 px-2.5 text-xs ' +
                  (active
                    ? 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-500/30'
                    : '')
                }
              >
                {SellingMethodLabels[m]}
              </Button>
            )
          })}
        </div>
      </div>
      <div className={'grid gap-4 ' + (specPicker ? 'sm:grid-cols-3' : 'grid-cols-2')}>
        {specPicker && <div>{specPicker}</div>}
        {isFullRoll && (
          <>
            {/* 整卷：卷数 + 每卷实际米数（issue #5846 / #11055）
                ⚠️ 不给 `decimals={0}`：那会把 2.5 **静默改成 3**（`NumberInput` 失焦归一化）；
                卷数非整数由校验**显式拒绝**，人看得见自己填的是什么。 */}
            <div>
              <Label required>卷数</Label>
              <NumberInput
                value={line.rollCount}
                onChange={onChangeRollCount}
                placeholder="填卷数"
                aria-label="卷数"
                className={inputClass}
              />
              {errRollCount && (
                <p data-testid="roll-count-error" className="mt-1 text-sm text-red-600">
                  {errRollCount}
                </p>
              )}
            </div>
            <div>
              <Label required>每卷米数</Label>
              <NumberInput
                value={line.rollLengthM}
                onChange={onChangeRollLength}
                placeholder="每卷实际米数"
                aria-label="每卷米数"
                className={inputClass}
              />
              {errRollLength && (
                <p data-testid="roll-length-error" className="mt-1 text-sm text-red-600">
                  {errRollLength}
                </p>
              )}
            </div>
          </>
        )}
        <div>
          <Label required>数量</Label>
          {/* 整卷：数量 = 卷数 × 每卷米数（自动、只读，与入库单同口径）；散剪：按米手填 */}
          <NumberInput
            value={line.quantity}
            onChange={(next) => (isFullRoll ? undefined : onChangeQty(next ?? 0))}
            decimals={3}
            placeholder="米"
            aria-label="数量"
            readOnly={isFullRoll}
            className={inputClass + (isFullRoll ? ' bg-neutral-50 text-neutral-600' : '')}
          />
          {errQty && <p className="mt-1 text-sm text-red-600">{errQty}</p>}
        </div>
        <div>
          <Label required>单价 (¥/米)</Label>
          <NumberInput
            value={line.unitPrice}
            onChange={(next) => onChangePrice(next ?? 0)}
            decimals={3}
            aria-label="单价 (¥/米)"
            className={inputClass}
          />
          {errPrice && <p className="mt-1 text-sm text-red-600">{errPrice}</p>}
        </div>
      </div>
      {isFullRoll && rollsTotal !== null && (
        <p data-testid="roll-diff" className="mt-2 text-xs text-neutral-500 tabular-nums">
          整卷合计 {line.rollCount} × {line.rollLengthM} = {rollsTotal} 米；数量 {line.quantity} 米
        </p>
      )}
      {isFullRoll && rollDiff !== null && rollDiff !== 0 && (
        <p data-testid="roll-diff-warning" className="mt-1 text-xs text-red-600">
          整卷合计 {rollsTotal} 米与数量 {line.quantity} 米不一致（差 {Math.abs(rollDiff)} 米）——
          请核对卷数 / 每卷米数
        </p>
      )}
      <p className="mt-1.5 text-xs text-neutral-400">
        布料按米计价：没有加工费，也不生成加工单
        {isFullRoll
          ? '；整卷：数量 = 卷数 × 每卷米数（自动计算）'
          : method === 'bulk_cut'
            ? '；散剪：按米填写数量'
            : '；请选择售卖方式'}
      </p>
    </div>
  )
}
