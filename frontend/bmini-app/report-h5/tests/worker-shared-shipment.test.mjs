// case_ids: BM-061, PG-018, BM-006
//
// 工人端共享业务层（issue #10298 试点）—— 待出库单 / 成品出库单标签的独立单测。
// 直接消费 `frontend/bmini-app/shared/worker/shipment.mjs`（不经过任何一个页面壳）：
// 小程序端与工人端 H5 消费同一份，规则只在这里判。

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  EMPTY_HINT,
  MISSING,
  READ_FAILED_HINT,
  SHIP_LABEL_MISSING,
  buildShipLabelRows,
  curtainTitle,
  escapeHtml,
  logisticsText,
  setsText,
  shipLabelDateText,
  shipLabelSpec,
  shipLogisticsTypeText,
  textOrMissing,
} from '../../shared/worker/shipment.mjs'

const FULL = {
  order_id: 'o-1',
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

test('缺值占位符与空态 / 读失败常量保持现有文案', () => {
  assert.equal(SHIP_LABEL_MISSING, '—')
  assert.equal(MISSING, SHIP_LABEL_MISSING)
  assert.equal(EMPTY_HINT, '暂无待出库订单：全部成品打包入库后，这一单会自动出现在这里')
  assert.equal(READ_FAILED_HINT, '读取失败，请重试')
})

test('textOrMissing：null / 空串 / 纯空白 ⇒ —，其余去空白后原样返回', () => {
  for (const blank of [null, undefined, '', '   ']) {
    assert.equal(textOrMissing(blank), '—')
  }
  assert.equal(textOrMissing('  SO-1  '), 'SO-1')
  assert.equal(textOrMissing(0), '0')
})

test('setsText：只读订单总套数；缺 / 非数 / ≤0 ⇒ —', () => {
  assert.equal(setsText({ total_sets: 3 }), '3 套')
  assert.equal(setsText({ total_sets: null }), '—')
  assert.equal(setsText({ total_sets: 0 }), '—')
  assert.equal(setsText({ total_sets: '3' }), '3 套')
  assert.equal(setsText(null), '—')
})

test('shipLogisticsTypeText：只取服务端展示名；缺值 ⇒ —，绝不回退「快递」', () => {
  assert.equal(shipLogisticsTypeText({ logistics_type_label: '物流专线' }), '物流专线')
  assert.equal(shipLogisticsTypeText({ logistics_type_label: null }), '—')
  assert.equal(shipLogisticsTypeText({ logistics_type: 'logistics' }), '—')
})

test('logisticsText：列表行 = 物流类型 · 公司；两侧都缺 ⇒ —', () => {
  assert.equal(logisticsText(FULL), '物流专线 · 四季安')
  assert.equal(logisticsText({ logistics_type_label: '快递' }), '快递')
  assert.equal(logisticsText({ logistics_company: '顺丰' }), '顺丰')
  assert.equal(logisticsText({}), '—')
  assert.equal(logisticsText(null), '—')
})

test('shipLabelDateText：按 Asia/Shanghai 取日（16:30Z ⇒ 次日），缺 / 坏值 ⇒ —', () => {
  assert.equal(shipLabelDateText('2026-09-01T16:30:00Z'), '2026-09-02')
  assert.equal(shipLabelDateText('2026-09-02T00:30:00+08:00'), '2026-09-02')
  assert.equal(shipLabelDateText('2026-09-01T15:30:00Z'), '2026-09-01')
  for (const bad of [null, undefined, '', '   ', 'not-a-date']) {
    assert.equal(shipLabelDateText(bad), '—')
  }
})

test('buildShipLabelRows：行序 / 文案 / 缺值 / 可选附注 / 时区与现状一致', () => {
  const rows = buildShipLabelRows(FULL)
  assert.deepEqual(rows.map((r) => r.label),
    ['订单号', '收货人', '电话', '地址', '帘种', '安装小区', '安装位置',
      '物流类型', '物流公司', '下单日期', '套数', '备注'])
  assert.equal(rows.find((r) => r.key === 'order_no').value, 'SO-20260901-001')
  assert.equal(rows.find((r) => r.key === 'order_no').multiline, true)
  assert.equal(rows.find((r) => r.key === 'logistics_type').value, '物流专线')
  assert.equal(rows.find((r) => r.key === 'order_date').value, '2026-09-02')
  assert.equal(rows.find((r) => r.key === 'sets').value, '3 套')
  assert.equal(rows.find((r) => r.key === 'install_rooms').multiline, true)
  assert.ok(!rows.some((r) => r.label === '物流方式'), '术语必须是「物流类型」')
  assert.ok(!rows.some((r) => r.label === '客户'), '客户 = 收货人，不得印两遍')
  assert.equal(rows.filter((r) => r.value === '张三').length, 1)
})

test('buildShipLabelRows：缺值 ⇒ —；可选附注缺值 ⇒ 整行不印；不补 0 / undefined', () => {
  const blank = buildShipLabelRows({
    order_no: 'SO-2', customer_name: '', customer_phone: null,
    customer_address: '   ', logistics_type: null, logistics_type_label: null,
    logistics_company: null, total_sets: 2, remark: null,
  })
  const byKey = Object.fromEntries(blank.map((r) => [r.key, r.value]))
  assert.equal(byKey.consignee, '—')
  assert.equal(byKey.customer_phone, '—')
  assert.equal(byKey.customer_address, '—')
  assert.equal(byKey.logistics_type, '—')
  assert.equal(byKey.logistics_company, '—')
  for (const label of ['帘种', '安装小区', '安装位置', '备注']) {
    assert.ok(!blank.some((r) => r.label === label), `${label} 缺值必须整行不印`)
  }
  assert.ok(!blank.some((r) => r.value === '0' || r.value === 'undefined'))
})

test('curtainTitle：套号 + 品名；product_name 缺退 option_name；全缺 ⇒ 成品帘', () => {
  assert.equal(curtainTitle({ set_no: '2', product_name: '布帘' }), '第 2 套 · 布帘')
  assert.equal(curtainTitle({ set_index: 1, option_name: '绑带' }), '第 1 套 · 绑带')
  assert.equal(curtainTitle({ set_no: ' 1 ', product_name: ' 纱帘 ' }), '第 1 套 · 纱帘')
  assert.equal(curtainTitle({}), '成品帘')
  assert.equal(curtainTitle(null), '成品帘')
})

test('shipLabelSpec：标题「成品出库单」+ 与 buildShipLabelRows 同一份行', () => {
  const spec = shipLabelSpec(FULL)
  assert.equal(spec.title, '成品出库单')
  assert.equal(spec.shortCode, null)
  assert.deepEqual(spec.rows, buildShipLabelRows(FULL))
})

test('escapeHtml：五类标记转义，null 当空串', () => {
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')
  assert.equal(escapeHtml(null), '')
})
