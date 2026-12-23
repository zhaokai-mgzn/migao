// case_ids: BM-080
/**
 * 「本部位生产信息」从旧 H5 报工屏迁到 Taro 报工页（issue #10194）。
 *
 * 旧 H5 的标签 / 格式化口径在 `report-h5/src/position-spec.mjs`；本文件钉 Taro 迁移后的**同一份**口径：
 * 有值才上屏、缺值整行不渲染、帘种 / 部位备注由其它位置承担而不重复；加工项走 `fee_combination_items`。
 */
import { currentPositionSpecRows, positionSpecRows } from '../src/utils/workerPositionInfo'

const POSITION = {
  product_name: '遮光窗帘',
  product_code: '2659',
  color_name: '米白',
  door_width: '2.8米',
  selling_method: 'bulk_cut',
  roll_count: 2,
  unit: '件',
  width: 3,
  height: 2.8,
  fee_combination_items: ['定型', '韩褶', '超高', '倒幅'],
  curtain_type: '布帘',
  craft: '韩褶',
  cutting_mode: '定高买宽',
  open_count: 2,
  is_shaped: true,
  style: '韩式',
  pleat_count: 16,
  per_panel_pleats: 8,
  panels: 2,
  has_pattern: true,
  pattern_repeat: 0.32,
  special_options: ['余料带回-布', '布绑带'],
  fabric_meters: 6.6,
  processing_meters: 5.5,
  formula_text: '韩褶公式：6.6×2 = 13.2',
  batch_no: 'B1',
  batch_meters: 3,
  component_role: '主布',
  remark: '这一件先做',
}

function byLabel(position: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(positionSpecRows(position).map((row) => [row.label, row.text]))
}

describe('本部位生产信息（旧 H5 迁移，issue #10194）', () => {
  it('把商品身份 / 工艺规格 / 加工项 / 算料 / 派工都转成旧 H5 的标签与值', () => {
    const rows = byLabel(POSITION)

    expect(rows['商品名称']).toBe('遮光窗帘')
    expect(rows['货号']).toBe('2659')
    expect(rows['颜色']).toBe('米白')
    expect(rows['门幅']).toBe('2.8米')
    expect(rows['售卖方式']).toBe('散剪')
    expect(rows['卷数']).toBe('2卷')
    expect(rows['数量单位']).toBe('件')
    expect(rows['宽']).toBe('3米')
    expect(rows['高']).toBe('2.8米')
    expect(rows['加工费组合']).toBe('定型、韩褶、超高、倒幅')
    expect(rows['安装工艺']).toBe('韩褶')
    expect(rows['加工类型']).toBe('定高买宽')
    expect(rows['开数']).toBe('2')
    expect(rows['是否定型']).toBe('是')
    expect(rows['款式']).toBe('韩式')
    expect(rows['总褶数']).toBe('16')
    expect(rows['每片褶数']).toBe('8')
    expect(rows['幅数']).toBe('2')
    expect(rows['是否对花']).toBe('是')
    expect(rows['花距']).toBe('0.32')
    expect(rows['特殊选项']).toBe('余料带回、绑带')
    expect(rows['面料米数']).toBe('6.6米')
    expect(rows['加工费米数']).toBe('5.5米')
    expect(rows['算料公式']).toBe('韩褶公式')
    expect(rows['批号']).toBe('B1')
    expect(rows['指派米数']).toBe('3米')
    expect(rows['组件']).toBe('主布')

    // 帘种由主卡片的「帘种」行单独显示；部位备注是另一块 —— 都不在这个规格块里重复
    expect(rows['帘种']).toBeUndefined()
    expect(rows['部位备注']).toBeUndefined()
  })

  it('缺值 / 纯空白整行不渲染；真实 0 仍是 0（不把「没填」和「0」混在一起）', () => {
    expect(positionSpecRows({ width: '   ', height: null, craft: '  ', fee_combination_items: [] }))
      .toEqual([])
    expect(byLabel({ width: 0, open_count: 0, is_shaped: false })).toEqual({
      宽: '0米',
      开数: '0',
      是否定型: '否',
    })
  })

  it('按当前部位 order_item_id 从 set_overview.positions 取同一份规格；取不到 ⇒ 空（不编默认值）', () => {
    const view = {
      position: { order_item_id: 'item-1' },
      set_overview: {
        positions: [
          { order_item_id: 'item-1', color_name: '米白', fee_combination_items: ['定型'] },
          { order_item_id: 'item-2', color_name: '白色' },
        ],
      },
    }
    expect(currentPositionSpecRows(view).map((row) => [row.label, row.text])).toEqual([
      ['颜色', '米白'],
      ['加工费组合', '定型'],
    ])
    expect(currentPositionSpecRows({ position: { order_item_id: 'item-x' }, set_overview: { positions: [] } }))
      .toEqual([])
    expect(currentPositionSpecRows({ position: null, set_overview: null })).toEqual([])
  })
})
