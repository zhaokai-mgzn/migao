// case_ids: PP-024
// issue #10385：从报工流水挑出「分配批次 ≠ 实际裁剪批次」的行（纯函数，页面只负责渲染）。
import { describe, expect, it } from 'vitest'
import { batchChangeRows } from '@/lib/batch-change'

describe('batchChangeRows', () => {
  it('只保留两键都在且不等的行；一致 / 缺键 / 空白一律跳过', () => {
    const rows = batchChangeRows([
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-A', actual_batch_no: 'PC-B' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-A', actual_batch_no: 'PC-A' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: null, actual_batch_no: 'PC-B' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-A' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: '  ', actual_batch_no: 'PC-B' },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      operationName: '裁剪 · 布帘',
      assignedBatchNo: 'PC-A',
      actualBatchNo: 'PC-B',
    })
  })

  it('同一 (工序, 分配批, 实际批) 的重复报工只留第一行（最新的那条）', () => {
    const rows = batchChangeRows([
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-A', actual_batch_no: 'PC-B', worker_name: '张三' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-A', actual_batch_no: 'PC-B', worker_name: '李四' },
      { logical_name: '裁剪', position: '布帘', assigned_batch_no: 'PC-B', actual_batch_no: 'PC-C', worker_name: '王五' },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0].workerName).toBe('张三')
    expect(rows[1]).toMatchObject({ assignedBatchNo: 'PC-B', actualBatchNo: 'PC-C' })
  })

  it('空 / 缺省入参 ⇒ 空数组（不编造提示）', () => {
    expect(batchChangeRows()).toEqual([])
    expect(batchChangeRows(null)).toEqual([])
    expect(batchChangeRows([])).toEqual([])
  })
})
