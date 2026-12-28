// case_ids: BM-060, BM-061
/**
 * **50×70 行式标签**（成品入库标签 / 成品出库单）的版面与渲染判据（issue #8287）。
 *
 * ## 判据（每条都能单独变红）
 *
 * | # | 判据 | 红证（怎么让它单独变红） |
 * |---|---|---|
 * | L1 | 纸型 / 像素口径 / 纸长范围**只来自介质矩阵**（`label-50x70`），画布宽 = 有效打宽 | 把布局里的宽度换成矩阵之外的数 ⇒ 红；改矩阵里 `effectiveWidthPx` ⇒ 版面跟着变 |
 * | L2 | 成品入库标签 = **纸长按内容撑开（70~150mm）**；行 / 短码全来自服务端块，缺值印 `—` | 改成固定 70mm ⇒ 字号加大后内容装不下（或 24 行不撑长）⇒ 红 |
 * | L3 | 成品出库单 = **按内容撑开**（70~150mm），行序与 `/w/` 相同；可选附注缺值整行不印 | 把 `remark` 改成必印行 ⇒ 行数变多 / 红 |
 * | L4 | 下单日期按 **Asia/Shanghai** 取日（`16:30Z` ⇒ 次日） | 改回 `toISOString().slice(0,10)` ⇒ 红 |
 * | L5 | 预览与打印**同一份计划**；取不到位图 ⇒ **抛错**（不静默打白图） | 去掉 `requirePixels` ⇒ 红 |
 * | L6 | 多行字段（地址 / 安装位置 / 备注）按显式换行 + 宽度折行 | 把换行当普通字符 ⇒ 两行粘成一行 ⇒ 红 |
 */
import { labelGeometry, labelLengthRange, labelPaperBox, SHIP_LABEL_MEDIA_ID } from '../src/utils/inbound/truth'
import { estimateTextWidth } from '../src/utils/inbound/labelLayout'
import {
  ROWS_LABEL_MISSING,
  layoutRowsLabel,
  renderRowsLabel,
  rowsLabelPaper,
  type RowsLabelSpec,
} from '../src/utils/labels/rowsLabel'
import {
  finishedInboundBinText,
  finishedInboundQualityText,
  finishedInboundRows,
  finishedInboundSpec,
  type FinishedInboundView,
} from '../src/utils/labels/finishedInbound'
import {
  buildShipLabelRows,
  setsText,
  shipLabelDateText,
  shipLabelSpec,
  type ReadyShipmentOrderLike,
} from '../src/utils/labels/shipLabel'

const GEOMETRY = labelGeometry(SHIP_LABEL_MEDIA_ID)
const RANGE = labelLengthRange(SHIP_LABEL_MEDIA_ID)
const PAPER = labelPaperBox(SHIP_LABEL_MEDIA_ID)

/** 计划里的文字（按绘制顺序）——版面判据只看「纸上会出现什么」。 */
function texts(spec: RowsLabelSpec): string[] {
  return layoutRowsLabel(spec)
    .ops.filter((op) => op.kind === 'text')
    .map((op) => (op as { text: string }).text)
}

const FINISHED: FinishedInboundView = {
  already: false,
  bin_code: 'A-01',
  inbound_no: 'RK-20261031-001',
  label: {
    rows: [
      { label: '品名', value: '遮光布' },
      { label: '色号', value: '米白' },
      { label: '入库日期', value: '2026-10-31' },
      { label: '数量', value: '3 米' },
    ],
  },
  quality: { result: 'rework', reason: '跳线' },
}

const SHIP: ReadyShipmentOrderLike = {
  order_no: 'SO-20260901-001',
  created_at: '2026-09-01T16:30:00Z',
  customer_name: '张三',
  customer_phone: '13849944707',
  customer_address: '洛阳市涧西区珠江路 18 号 3 单元 502',
  logistics_type: 'logistics',
  logistics_type_label: '物流专线',
  logistics_company: '四季安',
  total_sets: 3,
  curtain_types: '布帘/纱帘',
  install_community: '珠江路小区',
  install_rooms: '客厅\n主卧',
  remark: '样品货款 600 元',
}

describe('L1 纸型与像素口径：只从介质矩阵取', () => {
  it('纸型 = 50×70，画布宽 = 有效打宽，纸长范围 = 70~150mm', () => {
    expect(PAPER).toEqual({ widthMm: 50, heightMm: 70 })
    expect(rowsLabelPaper()).toEqual(PAPER)
    expect(GEOMETRY.canvasWidthPx).toBe(GEOMETRY.effectiveWidthPx)
    expect(GEOMETRY.canvasHeightPx).toBe(GEOMETRY.heightPx)
    expect(RANGE).toEqual({ minMm: 70, maxMm: 150 })
  })

  it('画布尺寸跟着矩阵走（不是布局里另写一份）', () => {
    const plan = layoutRowsLabel({ rows: [{ key: 'a', label: 'A', value: '1' }] })
    expect(plan.widthPx).toBe(GEOMETRY.effectiveWidthPx)
    expect(plan.heightPx).toBeGreaterThanOrEqual(Math.round(RANGE.minMm * GEOMETRY.dotsPerMm))
    expect(plan.heightPx).toBeLessThanOrEqual(Math.round(RANGE.maxMm * GEOMETRY.dotsPerMm))
  })
})

describe('L2 成品入库标签：固定 70mm + 服务端字段原样', () => {
  it('卡片文案：仓位缺值 = 未分配；质检无记录 = 正常，有记录 = 词 + 原因', () => {
    expect(finishedInboundBinText(FINISHED)).toBe('A-01')
    expect(finishedInboundBinText({})).toBe('未分配')
    expect(finishedInboundQualityText(FINISHED)).toBe('已记做工返工（原因：跳线）')
    expect(finishedInboundQualityText({ quality: { result: 'pass' } })).toBe('正常')
    expect(finishedInboundQualityText({})).toBe('正常')
  })

  it('行 = 服务端 `label` 块原样；成品入库标签不印短码（issue #8673）', () => {
    expect(finishedInboundRows(FINISHED).map((row) => [row.label, row.value])).toEqual([
      ['品名', '遮光布'],
      ['色号', '米白'],
      ['入库日期', '2026-10-31'],
      ['数量', '3 米'],
    ])

    const plan = layoutRowsLabel(finishedInboundSpec(FINISHED))
    expect(plan.heightPx).toBe(Math.round(PAPER.heightMm * GEOMETRY.dotsPerMm))
    expect(plan.qr).toBeNull()
    expect(plan.codeText).toBe('')
    const printed = texts(finishedInboundSpec(FINISHED))
    for (const expected of ['品名', '遮光布', '色号', '米白', '入库日期', '2026-10-31', '数量', '3 米']) {
      expect(printed).toContain(expected)
    }
    expect(plan.warnings).toEqual([])
  })

  it('成品入库标签底部居中二维码（出库页面码）：qr_value 来自服务端，缺码不画假码；纸长随之撑开', () => {
    const withQr = layoutRowsLabel(
      finishedInboundSpec({
        ...FINISHED,
        label: { ...FINISHED.label, qr_value: 'https://app.migaozn.com/b/report/shipment.html?order=order-1' },
      }),
    )
    expect(withQr.qr?.payload).toBe('https://app.migaozn.com/b/report/shipment.html?order=order-1')
    // 水平居中（取整误差 ≤ 1px）
    const horizontalSlack = withQr.widthPx - (withQr.qr!.x * 2 + withQr.qr!.sizePx)
    expect(Math.abs(horizontalSlack)).toBeLessThanOrEqual(1)
    // 底部：码下沿距纸边 ≥ 底部安全白边（5mm）
    expect(withQr.heightPx - (withQr.qr!.y + withQr.qr!.sizePx)).toBeGreaterThanOrEqual(
      Math.round(5 * GEOMETRY.dotsPerMm),
    )
    // 纸长必须给二维码留出高度（同一份行内容，有码 > 无码）
    const twelveRows = Array.from({ length: 12 }, (_, index) => ({ label: `行${index + 1}`, value: '内容' }))
    const withQrTall = layoutRowsLabel(
      finishedInboundSpec({ ...FINISHED, label: { rows: twelveRows, qr_value: 'https://app.migaozn.com/b/report/shipment.html?order=order-1' } }),
    )
    const withoutQr = layoutRowsLabel(finishedInboundSpec({ ...FINISHED, label: { rows: twelveRows } }))
    expect(withQrTall.heightPx).toBeGreaterThan(withoutQr.heightPx)
    expect(withoutQr.qr).toBeNull()
    // 缺码不画假码
    expect(layoutRowsLabel(finishedInboundSpec({ ...FINISHED, label: { rows: [] } })).qr).toBeNull()
  })

  it('长字段值不截断缩略：换行印全文（用户 2026-12-20 明确要求）', () => {
    const longNo = '202612205400000001'
    const plan = layoutRowsLabel(
      finishedInboundSpec({ ...FINISHED, label: { rows: [{ label: '订单编号', value: longNo }] } }),
    )
    const textOps = plan.ops.filter((op) => op.kind === 'text') as Array<{ text: string; truncated: boolean }>
    expect(textOps.map((op) => op.text).join('')).toContain(longNo)
    expect(textOps.some((op) => op.truncated)).toBe(false)
    expect(textOps.some((op) => op.text.includes('…'))).toBe(false)
  })

  it('缺值印 —（不是 0、不是空串）', () => {
    const printed = texts({ rows: [{ key: 'remark', label: '备注', value: '' }] })
    expect(printed).toContain(ROWS_LABEL_MISSING)
  })
  it('纸长按内容撑开（70~150mm）：成品入库标签也能随字号加大而变长；超长要登记 warnings', () => {
    expect(finishedInboundSpec(FINISHED).fixedLengthMm).toBeUndefined()
    const plan = layoutRowsLabel(finishedInboundSpec(FINISHED))
    expect(plan.heightPx).toBeGreaterThanOrEqual(Math.round(RANGE.minMm * GEOMETRY.dotsPerMm))
    expect(plan.heightPx).toBeLessThanOrEqual(Math.round(RANGE.maxMm * GEOMETRY.dotsPerMm))
    expect(plan.warnings).toEqual([])
    // 正向：行数多到超过最短纸长 ⇒ 纸长跟着内容变长（不是固定 70mm）
    const twelveRows = Array.from({ length: 12 }, (_, index) => ({
      label: `行${index + 1}`,
      value: '内容',
    }))
    const expanded = layoutRowsLabel(
      finishedInboundSpec({ ...FINISHED, label: { rows: twelveRows } }),
    )
    expect(expanded.heightPx).toBeGreaterThan(Math.round(RANGE.minMm * GEOMETRY.dotsPerMm))
    // 超过上限 ⇒ 夹在 150mm 并登记 warnings（不静默裁切）
    const manyRows = Array.from({ length: 40 }, (_, index) => ({
      label: `行${index + 1}`,
      value: '内容',
    }))
    const longPlan = layoutRowsLabel(
      finishedInboundSpec({ ...FINISHED, label: { rows: manyRows } }),
    )
    expect(longPlan.heightPx).toBeLessThanOrEqual(Math.round(RANGE.maxMm * GEOMETRY.dotsPerMm))
    expect(longPlan.warnings.length).toBeGreaterThan(0)
  })

  it('字号加大：正文 12pt、抬头 14pt、标签栏 18mm（四字标签仍一行放得下）', () => {
    const dpi = GEOMETRY.dpi
    const plan = layoutRowsLabel({
      title: '成品出库单',
      rows: [{ key: 'logistics_type', label: '物流类型', value: '物流专线' }],
    })
    const ops = plan.ops.filter((op) => op.kind === 'text') as Array<{
      text: string
      x: number
      fontPx: number
      truncated: boolean
    }>
    const title = ops.find((op) => op.text === '成品出库单')
    const label = ops.find((op) => op.text === '物流类型')
    const value = ops.find((op) => op.text === '物流专线')
    expect(title?.fontPx).toBe(Math.round((14 * dpi) / 72))
    expect(label?.fontPx).toBe(Math.round((12 * dpi) / 72))
    expect(value?.fontPx).toBe(Math.round((12 * dpi) / 72))
    expect(label?.truncated).toBe(false)
    expect((value?.x ?? 0) - (label?.x ?? 0)).toBeGreaterThanOrEqual(Math.round(19 * GEOMETRY.dotsPerMm))
  })

})

describe('L3 成品出库单：行序 / 套数 / 可选附注 / 动态纸长', () => {
  it('行序与 /w/ 相同（含随货标识），物流类型**不**拼公司', () => {
    const rows = buildShipLabelRows(SHIP)
    expect(rows.map((row) => row.label)).toEqual([
      '订单号',
      '收货人',
      '电话',
      '地址',
      '帘种',
      '安装小区',
      '安装位置',
      '物流类型',
      '物流公司',
      '下单日期',
      '套数',
      '备注',
    ])
    expect(rows.find((row) => row.key === 'logistics_type')?.value).toBe('物流专线')
    expect(rows.find((row) => row.key === 'sets')?.value).toBe('3 套')
  })

  it('可选附注缺值 ⇒ 整行不印；必印行缺值 ⇒ —', () => {
    const rows = buildShipLabelRows({ order_no: 'SO-2' })
    expect(rows.map((row) => row.label)).toEqual([
      '订单号',
      '收货人',
      '电话',
      '地址',
      '物流类型',
      '物流公司',
      '下单日期',
      '套数',
    ])
    expect(rows.find((row) => row.key === 'consignee')?.value).toBe(ROWS_LABEL_MISSING)
    expect(rows.find((row) => row.key === 'order_date')?.value).toBe(ROWS_LABEL_MISSING)
    expect(rows.some((row) => row.key === 'remark')).toBe(false)
  })

  it('套数只显示订单总套数（不展示各套完工进度；缺 total ⇒ —）', () => {
    expect(setsText({ total_sets: 3 })).toBe('3 套')
    expect(setsText({ total_sets: 3, completed_sets: 1 } as any)).toBe('3 套')
    expect(setsText({ total_sets: null })).toBe(ROWS_LABEL_MISSING)
  })

  it('纸长按内容撑开（70~150mm 内），标题「成品出库单」在纸上', () => {
    const plan = layoutRowsLabel(shipLabelSpec(SHIP))
    expect(plan.heightPx).toBeGreaterThanOrEqual(Math.round(RANGE.minMm * GEOMETRY.dotsPerMm))
    expect(plan.heightPx).toBeLessThanOrEqual(Math.round(RANGE.maxMm * GEOMETRY.dotsPerMm))
    expect(texts(shipLabelSpec(SHIP))).toContain('成品出库单')
    expect(plan.warnings).toEqual([])
  })
})

describe('L4 下单日期按业务时区取日', () => {
  it('16:30Z ⇒ 上海次日；带 +08:00 偏移 ⇒ 当日；坏值 ⇒ —', () => {
    expect(shipLabelDateText('2026-09-01T16:30:00Z')).toBe('2026-09-02')
    expect(shipLabelDateText('2026-09-01T00:00:00+08:00')).toBe('2026-09-01')
    expect(shipLabelDateText('2026-09-01T15:59:59Z')).toBe('2026-09-01')
    expect(shipLabelDateText('')).toBe(ROWS_LABEL_MISSING)
    expect(shipLabelDateText('not-a-date')).toBe(ROWS_LABEL_MISSING)
  })
})

describe('L5 渲染与预览同一份计划；取不到位图 ⇒ 抛错', () => {
  function fakeCanvas(withPixels: boolean): any {
    const ctx = {
      fillStyle: '',
      font: '',
      textBaseline: '',
      fillRect: () => undefined,
      fillText: () => undefined,
      ...(withPixels
        ? {
            getImageData: (x: number, y: number, width: number, height: number) => ({
              data: new Uint8ClampedArray(width * height * 4),
              width,
              height,
            }),
          }
        : {}),
    }
    return { width: 0, height: 0, getContext: () => ctx }
  }

  it('位图尺寸 = 计划尺寸（1:1，不缩放）', () => {
    const spec = finishedInboundSpec(FINISHED)
    const plan = layoutRowsLabel(spec)
    const rendered = renderRowsLabel(spec, (width, height) => fakeCanvas(true))
    expect(rendered.widthPx).toBe(plan.widthPx)
    expect(rendered.heightPx).toBe(plan.heightPx)
    expect(rendered.image.width).toBe(plan.widthPx)
    expect(rendered.image.height).toBe(plan.heightPx)
  })

  it('画布取不到位图 ⇒ 抛错（不静默打印白图）', () => {
    expect(() => renderRowsLabel(finishedInboundSpec(FINISHED), () => fakeCanvas(false))).toThrow(
      /取不到位图/,
    )
  })
})

describe('L6 多行字段：显式换行 + 宽度折行', () => {
  it('L6b 同一列里不许有两条文字落在同一个 y（同 y = 纸上两层字叠在一起）', () => {
    // 真机 2026-11-01（商米 V2s，成品出库单 50×70）：15 字的地址折成两行，两行都画在**同一个 y**
    // ⇒ 纸上就是两层字叠在一起（屏幕 DOM 预览正常，只有 canvas 出的纸面错位 —— 预览 ≠ 打印）。
    const plan = layoutRowsLabel(shipLabelSpec({
      ...SHIP,
      customer_address: '上海市徐汇区漕溪北路 88 号 3 楼 501 室（前台代收）',
    }))
    const texts = plan.ops.filter((op) => op.kind === 'text') as Array<{ text: string; x: number; y: number }>
    // 按 x（列）分组：标签列与值列在同一行 y 相同是**设计**，同一列里 y 相同才是叠字
    const byColumn = new Map<number, number[]>()
    for (const op of texts) {
      const list = byColumn.get(op.x) ?? []
      list.push(op.y)
      byColumn.set(op.x, list)
    }
    for (const [x, ys] of byColumn) {
      expect({ x, duplicated: ys.length !== new Set(ys).size }).toEqual({ x, duplicated: false })
    }
    // 这条判据必须真的覆盖到折行：值列里至少有两条起点相同的行文本
    const valueColumn = [...byColumn.entries()].sort((a, b) => b[1].length - a[1].length)[0]
    expect(valueColumn[1].length).toBeGreaterThanOrEqual(2)
  })

  it('安装位置/备注里的换行各自成行（不是粘成一行）', () => {
    const plan = layoutRowsLabel(shipLabelSpec(SHIP))
    const all = plan.ops.filter((op) => op.kind === 'text').map((op) => (op as { text: string }).text)
    expect(all).toContain('客厅')
    expect(all).toContain('主卧')
    expect(all.some((text) => text.includes('客厅主卧'))).toBe(false)
  })
})

describe('L7 成品入库标签：分类标题 + 套数行加粗（issue #10714）', () => {
  const VIEW: FinishedInboundView = {
    ...FINISHED,
    label: {
      title: '余料带回入库单',
      rows: [
        { label: '订单编号', value: 'SO-10714' },
        { label: '套数', value: '第1套/共3套' },
        { label: '尺寸', value: '3*2.7' },
      ],
    },
  }

  function opsOf(spec: RowsLabelSpec) {
    return layoutRowsLabel(spec).ops.filter((op) => op.kind === 'text') as Array<{
      text: string
      bold: boolean
      fontPx: number
      x: number
      y: number
    }>
  }

  it('标题原样取服务端 label.title，画在标签行之前（14pt 粗体），水平居中（issue #10717）', () => {
    const spec = finishedInboundSpec(VIEW)
    expect(spec.title).toBe('余料带回入库单')
    const ops = opsOf(spec)
    const title = ops.find((op) => op.text === '余料带回入库单')
    expect(title?.bold).toBe(true)
    expect(title?.fontPx).toBe(Math.round((14 * GEOMETRY.dpi) / 72))
    expect(title!.y).toBeLessThan(ops.find((op) => op.text === '订单编号')!.y)
    const padding = Math.round(1.5 * GEOMETRY.dotsPerMm)
    const titleWidth = estimateTextWidth('余料带回入库单', title!.fontPx)
    expect(title!.x).toBe(padding + Math.round((GEOMETRY.canvasWidthPx - padding * 2 - titleWidth) / 2))
    expect(title!.x).toBeGreaterThan(padding)
  })

  it('套数 行的标签列与值列都加粗；其余行不加粗', () => {
    const ops = opsOf(finishedInboundSpec(VIEW))
    expect(ops.find((op) => op.text === '套数')?.bold).toBe(true)
    expect(ops.find((op) => op.text === '第1套/共3套')?.bold).toBe(true)
    expect(ops.find((op) => op.text === '订单编号')?.bold).toBe(false)
    expect(ops.find((op) => op.text === 'SO-10714')?.bold).toBe(false)
    expect(ops.find((op) => op.text === '尺寸')?.bold).toBe(false)
  })

  it('服务端没给 title ⇒ 不画假标题（旧后端兼容）；成品 = 成品入库单亦原样透传', () => {
    const legacy = finishedInboundSpec({ ...FINISHED, label: { rows: FINISHED.label!.rows } })
    expect(legacy.title).toBeNull()
    expect(opsOf(legacy).some((op) => op.text.includes('入库单'))).toBe(false)
    expect(finishedInboundSpec({ ...VIEW, label: { ...VIEW.label, title: '成品入库单' } }).title).toBe(
      '成品入库单',
    )
  })
})
