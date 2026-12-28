'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Image as ImageIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Modal, Select } from '@/components/ui'
import { uploadApi } from '@/lib/api'
import {
  financeStatementApi,
  type StatementCandidate,
  type StatementChannel,
  type StatementFinalizeResult,
  type StatementLine,
  type StatementRecognitionResult,
} from '@/lib/finance-statement-api'

const CHANNELS = [
  { value: 'wechat', label: '微信' },
  { value: 'alipay', label: '支付宝' },
  { value: 'bank', label: '银行' },
]
const CHANNEL_LABEL: Record<string, string> = { wechat: '微信', alipay: '支付宝', bank: '银行' }
const MATCH_LABEL: Record<string, string> = {
  unmatched: '无候选', suggested: '有候选待人工', proposed: '待最终确认', matched: '已确认',
}

interface EditableRow {
  key: string
  transactionTime: string
  transactionNo: string
  amount: string
  direction: string
  payerName: string
  payerAccount: string
  payerAccountHash?: string
  summary: string
  lowConfidence?: boolean
  warnings?: string[]
}

const editableOf = (row: StatementRecognitionResult['rows'][number], i: number): EditableRow => ({
  key: `r-${i}-${Date.now()}`,
  transactionTime: row.transactionTime ?? '',
  transactionNo: row.transactionNo ?? '',
  amount: row.amount == null ? '' : String(row.amount),
  direction: row.direction ?? 'income',
  payerName: row.payerName ?? '',
  payerAccount: row.payerAccount ?? '',
  payerAccountHash: row.payerAccountHash ?? undefined,
  summary: row.summary ?? '',
  lowConfidence: row.lowConfidence,
  warnings: row.warnings,
})
const money = (v?: number | null) => (v == null ? '—' : `¥${Number(v).toFixed(2)}`)
const timeText = (v?: string | null) => (v ? v.replace('T', ' ').slice(0, 19) : '—')
const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message

export default function StatementReconciliationPanel() {
  const [channel, setChannel] = useState<StatementChannel>('wechat')
  const [files, setFiles] = useState<File[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  // 已选图片的本地预览（与商品图片识别同款草稿条）：选图后立刻看得见，不必等上传
  const [previews, setPreviews] = useState<string[]>([])
  const [recognition, setRecognition] = useState<StatementRecognitionResult | null>(null)
  const [rows, setRows] = useState<EditableRow[]>([])
  const [recognizing, setRecognizing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importMessage, setImportMessage] = useState('')
  const [lines, setLines] = useState<StatementLine[]>([])
  const [loadingLines, setLoadingLines] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [matching, setMatching] = useState(false)
  const [autoMatching, setAutoMatching] = useState(false)
  const [manualLineId, setManualLineId] = useState<string | null>(null)
  const [manualKeyword, setManualKeyword] = useState('')
  const [manualOrders, setManualOrders] = useState<StatementCandidate[]>([])
  const [manualLoading, setManualLoading] = useState(false)
  const [finalOpen, setFinalOpen] = useState(false)
  const [confirmPayment, setConfirmPayment] = useState<Record<string, boolean>>({})
  const [savePaymentIdentities, setSavePaymentIdentities] = useState(true)
  const [finalizing, setFinalizing] = useState(false)
  const [finalResult, setFinalResult] = useState<StatementFinalizeResult | null>(null)

  const loadLines = useCallback(async () => {
    setLoadingLines(true)
    try {
      const res = await financeStatementApi.list({
        page: 1, size: 100, keyword: keyword || undefined, status: statusFilter || undefined,
      })
      setLines(res.data.data?.items ?? [])
    } catch {
      toast.error('加载账单流水失败')
    } finally {
      setLoadingLines(false)
    }
  }, [keyword, statusFilter])

  useEffect(() => { void loadLines() }, [loadLines])

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file))
    setPreviews(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [files])

  const handleRecognize = async () => {
    if (!files.length) return toast.error('请先选择账单图片')
    setRecognizing(true)
    setImportMessage('')
    try {
      const urls: string[] = []
      for (const file of files) {
        const up = await uploadApi.uploadImage(file)
        urls.push(up.data.data.url)
      }
      const res = await financeStatementApi.recognize(channel, urls)
      const data = res.data.data
      setRecognition(data)
      setRows((data.rows ?? []).map(editableOf))
      if (data.degraded) toast.error(data.message || '未识别到流水，请重试或手工补录')
      else toast.success(`识别到 ${data.rows.length} 条流水，请逐条核对`)
    } catch { toast.error('图片识别失败，请检查 ai-agent 服务或换一张清晰图片') }
    finally { setRecognizing(false) }
  }

  const updateRow = (key: string, patch: Partial<EditableRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const handleImport = async () => {
    const valid = rows.filter((r) => Number(r.amount) > 0)
    if (!valid.length) return toast.error('请至少填写一条有效金额的流水')
    setImporting(true)
    try {
      const res = await financeStatementApi.importRows({
        channel, imageUrls: [],
        rows: valid.map((r) => ({
          transactionTime: r.transactionTime || null, transactionNo: r.transactionNo || null,
          amount: Number(r.amount), direction: r.direction, payerName: r.payerName || null,
          payerAccount: r.payerAccount || null, payerAccountHash: r.payerAccountHash || null,
          summary: r.summary || null,
        })),
      })
      const d = res.data.data
      setImportMessage(`已生成草稿 ${d.insertedCount} 条，重复跳过 ${d.duplicateCount} 条，未计入 ${d.skippedCount} 条。自动匹配/人工匹配后，还需最终核对确认才会写入订单。`)
      setRecognition(null); setRows([]); setFiles([])
      await loadLines()
    } catch { toast.error('导入草稿失败，请检查识别结果或稍后重试') }
    finally { setImporting(false) }
  }

  const handleAutoMatch = async () => {
    setAutoMatching(true)
    try {
      const d = (await financeStatementApi.autoMatch()).data.data
      toast.success(`自动匹配建议：${d.proposed} 条建议匹配、${d.suggested} 条候选、${d.unmatched} 条无候选`)
      await loadLines(); setSelectedIds([])
    } catch { toast.error('自动匹配失败') }
    finally { setAutoMatching(false) }
  }

  const handleManualMatch = async (lineId: string, orderId: string) => {
    setMatching(true)
    try {
      await financeStatementApi.manualMatch(lineId, orderId, false)
      toast.success('已标记为匹配建议，请在最终核对中确认')
      setManualLineId(null); await loadLines()
    } catch (e) { toast.error(errMsg(e) || '人工匹配失败') }
    finally { setMatching(false) }
  }

  const handleUnmatch = async (lineId: string) => {
    try { await financeStatementApi.unmatch(lineId); toast.success('已取消匹配；已确认的收款不回滚'); await loadLines() }
    catch { toast.error('取消匹配失败') }
  }
  const handleIgnore = async (lineId: string) => {
    try { await financeStatementApi.ignore(lineId); toast.success('已忽略该流水'); await loadLines() }
    catch { toast.error('忽略失败') }
  }
  const searchOrders = async () => {
    setManualLoading(true)
    try { setManualOrders((await financeStatementApi.searchOrders(manualKeyword)).data.data ?? []) }
    catch { toast.error('搜索待付款订单失败') }
    finally { setManualLoading(false) }
  }
  const openManualSearch = (line: StatementLine) => {
    setManualLineId(line.id)
    setManualKeyword(line.transactionNo || line.payerName || line.matchedOrderNo || '')
    setManualOrders(line.candidates ?? [])
  }
  const toggleSelected = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const selectedLines = lines.filter((l) => selectedIds.includes(l.id))

  const handleOpenFinal = () => {
    if (!selectedLines.length) return toast.error('请先勾选待最终确认的流水')
    const next: Record<string, boolean> = {}
    selectedLines.forEach((l) => { next[l.id] = confirmPayment[l.id] ?? true })
    setConfirmPayment(next); setFinalResult(null); setFinalOpen(true)
  }
  const handleFinalize = async () => {
    setFinalizing(true)
    try {
      const d = (await financeStatementApi.finalize(
        selectedLines.map((l) => ({ lineId: l.id, confirmPayment: confirmPayment[l.id] ?? true })),
        savePaymentIdentities,
      )).data.data
      setFinalResult(d); setFinalOpen(false); setSelectedIds([])
      toast.success(`已确认对账 ${d.confirmedCount} 条，确认收款 ${d.paymentConfirmedCount} 张订单`)
      await loadLines()
    } catch (e) { toast.error(errMsg(e) || '最终确认失败：请检查订单状态/金额/占用后重试') }
    finally { setFinalizing(false) }
  }

  return (
    <div className="space-y-4" data-testid="statement-reconciliation-panel">
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <div className="mb-2 flex flex-wrap items-end gap-3">
          <div className="w-36">
            <Select label="账单渠道" value={channel} onChange={(e) => setChannel(e.target.value as StatementChannel)} options={CHANNELS} />
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium text-neutral-700">账单图片（支持多张/截图）</span>
            <Button
              type="button"
              variant="secondary"
              icon={<ImageIcon className="w-4 h-4" />}
              onClick={() => fileInputRef.current?.click()}
              disabled={recognizing}
              data-testid="statement-image-pick"
            >
              拍照 / 上传图片
            </Button>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleRecognize()}
            loading={recognizing}
            disabled={!files.length}
            data-testid="statement-recognize"
          >
            上传并识别
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            data-testid="statement-image-input"
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []))
              // 清空 value：同一张图再选一次也要能触发 onChange
              e.target.value = ''
            }}
          />
        </div>
        {files.length > 0 && (
          <div
            data-testid="statement-image-draft"
            className="w-full rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              {previews.map((url, index) => (
                <Image
                  key={`${url}:${index}`}
                  src={url}
                  alt={`已选账单图片 ${index + 1}`}
                  width={36}
                  height={36}
                  unoptimized
                  data-testid={`statement-image-draft-thumb-${index}`}
                  className="h-9 w-9 shrink-0 rounded border border-neutral-200 object-cover"
                />
              ))}
              <span data-testid="statement-image-draft-summary" className="text-xs leading-5 text-neutral-600">
                已选 {files.length} 张，点「上传并识别」开始识别（重新选图会替换已选图片）
              </span>
            </div>
          </div>
        )}
        <p className="mt-2 text-xs leading-5 text-neutral-600">只支持图片（微信/支付宝/银行账单截图或拍照），不接受 Excel/CSV。识别结果先由你核对，再生成草稿流水。</p>
        {importMessage && <p className="mt-2 rounded bg-green-50 px-3 py-2 text-sm text-green-700">{importMessage}</p>}
      </div>

      {recognition && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-neutral-900">识别结果确认</h3>
              <p className="text-xs text-neutral-500">{recognition.degraded ? recognition.message : '逐行核对/修正后点「确认导入并生成草稿」；低置信度行已高亮。'}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setRows((p) => [...p, { key: `m-${Date.now()}`, transactionTime: '', transactionNo: '', amount: '', direction: 'income', payerName: '', payerAccount: '', summary: '' }])}>手工补一行</Button>
              <Button onClick={() => void handleImport()} loading={importing} data-testid="statement-import">确认导入并生成草稿</Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="list-table w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-600"><tr className="bg-neutral-50 text-left text-neutral-600 border-b border-neutral-200">
                {['交易时间', '交易号', '金额', '付款人', '付款账号', '摘要', '提示'].map((h) => <th key={h} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{h}</th>)}
                <th className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap" />
              </tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className={row.lowConfidence ? 'bg-amber-50/60' : 'border-b border-neutral-100'}>
                    {[
                      ['transactionTime', 'w-40', '2026-12-24 10:30:00'],
                      ['transactionNo', 'w-36', ''],
                      ['amount', 'w-24', ''],
                      ['payerName', 'w-32', ''],
                      ['payerAccount', 'w-32', ''],
                      ['summary', 'w-48', ''],
                    ].map(([field, width, placeholder]) => (
                      <td key={field} className="p-1">
                        <input className={`${width} rounded border border-neutral-300 px-2 py-1`}
                          inputMode={field === 'amount' ? 'decimal' : undefined} placeholder={placeholder}
                          value={row[field as keyof EditableRow] as string}
                          onChange={(e) => updateRow(row.key, field === 'payerAccount'
                            ? { payerAccount: e.target.value, payerAccountHash: undefined }
                            : { [field]: e.target.value })} />
                      </td>
                    ))}
                    <td className="max-w-[220px] p-1 text-xs text-amber-700">{(row.warnings ?? []).join('；')}</td>
                    <td className="p-1"><button type="button" className="text-neutral-400 hover:text-red-600" onClick={() => setRows((p) => p.filter((r) => r.key !== row.key))}>删除</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="w-56">
            <label className="block text-sm font-medium text-neutral-700 mb-1">搜索</label>
            <input className="w-full rounded border border-neutral-300 px-3 py-2 text-sm" placeholder="交易号 / 付款人 / 摘要"
              value={keyword} onChange={(e) => setKeyword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void loadLines()} />
          </div>
          <div className="w-36">
            <Select label="流水状态" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              options={[{ value: '', label: '全部' }, { value: 'draft', label: '草稿' }, { value: 'confirmed', label: '已确认' }, { value: 'ignored', label: '已忽略' }]} />
          </div>
          <Button variant="secondary" onClick={() => void loadLines()} loading={loadingLines}>刷新</Button>
          <Button onClick={() => void handleAutoMatch()} loading={autoMatching} data-testid="statement-auto-match">自动匹配（只产生建议）</Button>
          <Button onClick={handleOpenFinal} disabled={!selectedLines.length} data-testid="statement-open-final">最终核对（{selectedLines.length}）</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="list-table w-full text-sm">
            <thead className="bg-neutral-50 text-neutral-600"><tr className="bg-neutral-50 text-left text-neutral-600 border-b border-neutral-200">
              {['选', '交易时间', '渠道', '交易号', '金额', '付款人', '摘要', '状态', '匹配', '操作'].map((h) => <th key={h} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {!lines.length && <tr><td colSpan={10} className="p-6 text-center text-neutral-500">{loadingLines ? '加载中…' : '还没有流水：请先上传账单图片识别并导入草稿'}</td></tr>}
              {lines.map((line) => {
                const selectable = line.status === 'draft' && line.matchStatus === 'proposed'
                return (
                  <tr key={line.id} className="border-b border-neutral-100 align-top">
                    <td className="p-2"><input type="checkbox" aria-label={`选择流水 ${line.id}`} disabled={!selectable}
                      checked={selectedIds.includes(line.id)} onChange={() => toggleSelected(line.id)} className="h-4 w-4" /></td>
                    <td className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{timeText(line.transactionTime)}</td>
                    <td className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{CHANNEL_LABEL[line.channel] ?? '未知渠道'}</td>
                    <td className="max-w-[150px] break-all p-2">{line.transactionNo || '—'}</td>
                    <td className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{money(line.amount)}</td>
                    <td className="p-2">{line.payerName || '—'}</td>
                    <td className="max-w-[180px] break-all p-2">{line.summary || '—'}</td>
                    <td className="p-2 text-xs"><div>{line.status === 'confirmed' ? '已确认' : line.status === 'ignored' ? '已忽略' : '草稿'}</div><div className="text-neutral-500">{MATCH_LABEL[line.matchStatus] ?? '未知状态'}</div></td>
                    <td className="p-2">
                      {line.matchedOrderNo ? (
                        <div><div className="font-medium">{line.matchedOrderNo}</div><div className="text-xs text-neutral-500">{line.matchedCustomerName}</div><div className="text-xs text-neutral-500">{line.matchReason}</div></div>
                      ) : (
                        <div><div className="text-xs text-neutral-500">暂无建议</div>
                          {(line.candidates ?? []).map((c) => (
                            <div key={c.orderId} className="mt-1">
                              <button type="button" disabled={matching} onClick={() => void handleManualMatch(line.id, c.orderId)} className="text-left text-xs text-primary-600 hover:underline">{c.orderNo} · {c.customerName} · {money(c.amount)}</button>
                              <div className="text-xs text-neutral-400">{c.reasons.join('、')}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">
                      <div className="flex flex-col gap-1">
                        {line.status === 'draft' && line.matchStatus !== 'proposed' && line.matchStatus !== 'matched' && (
                          <button type="button" className="text-left text-xs text-primary-600 hover:underline" onClick={() => openManualSearch(line)}>选择订单</button>
                        )}
                        {line.status === 'draft' && line.matchStatus === 'proposed' && (
                          <><button type="button" className="text-left text-xs text-neutral-600 hover:underline" onClick={() => openManualSearch(line)}>改匹配</button>
                            <button type="button" className="text-left text-xs text-neutral-500 hover:underline" onClick={() => void handleUnmatch(line.id)}>取消匹配</button></>
                        )}
                        {line.status === 'confirmed' && line.matchedOrderId && (
                          <button type="button" className="text-left text-xs text-neutral-500 hover:underline" onClick={() => void handleUnmatch(line.id)}>取消匹配</button>
                        )}
                        {line.status === 'draft' && line.matchStatus !== 'proposed' && (
                          <button type="button" className="text-left text-xs text-neutral-400 hover:text-red-600" onClick={() => void handleIgnore(line.id)}>忽略</button>
                        )}
                      </div>
                      {manualLineId === line.id && (
                        <div className="mt-2 min-w-[260px] rounded border border-neutral-200 bg-neutral-50 p-2">
                          <div className="flex gap-1">
                            <input className="w-full rounded border border-neutral-300 px-2 py-1 text-xs" value={manualKeyword}
                              onChange={(e) => setManualKeyword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void searchOrders()} placeholder="订单号/客户名/手机号" />
                            <Button size="sm" variant="secondary" onClick={() => void searchOrders()} loading={manualLoading}>搜索</Button>
                          </div>
                          {manualOrders.map((o) => (
                            <button key={o.orderId} type="button" disabled={matching} onClick={() => void handleManualMatch(line.id, o.orderId)}
                              className="mt-1 block w-full rounded px-1 py-0.5 text-left text-xs hover:bg-white">{o.orderNo} · {o.customerName} · {money(o.amount)}</button>
                          ))}
                          <button type="button" className="mt-1 text-xs text-neutral-400 hover:underline" onClick={() => setManualLineId(null)}>收起</button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {finalResult && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          已完成：确认对账 {finalResult.confirmedCount} 条，确认收款 {finalResult.paymentConfirmedCount} 张订单，保存付款身份 {finalResult.identitySavedCount} 条。
          {finalResult.warnings?.length > 0 && <ul className="mt-1 list-disc pl-5 text-amber-700">{finalResult.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </div>
      )}

      <Modal open={finalOpen} onClose={() => setFinalOpen(false)} title="最终核对（确认后才会保存并更新订单状态）" width={760}
        footer={<div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setFinalOpen(false)}>返回修改</Button>
          <Button onClick={() => void handleFinalize()} loading={finalizing} data-testid="statement-finalize">确认对账并保存</Button>
        </div>}>
        <div className="space-y-3 text-sm">
          <p className="rounded bg-amber-50 p-3 text-amber-800">自动匹配/人工匹配目前只是建议，订单状态尚未改变。请检查下面的流水与订单；点击「确认对账并保存」后才会写入正式对账，并对勾选的订单确认收款、更新为已收款。</p>
          <p>本次将确认 <b>{selectedLines.length}</b> 条流水，关联 <b>{selectedLines.length}</b> 张订单，其中勾选确认收款 <b>{selectedLines.filter((l) => confirmPayment[l.id] ?? true).length}</b> 张。</p>
          <div className="max-h-[360px] overflow-auto rounded border border-neutral-200">
            <table className="list-table w-full text-sm">
              <thead className="bg-neutral-50 text-neutral-600"><tr className="bg-neutral-50 text-left text-neutral-600 border-b border-neutral-200">
                {['流水', '金额', '匹配订单', '确认收款并改状态'].map((h) => <th key={h} className="bg-neutral-50 px-4 py-3 text-left text-sm font-semibold text-neutral-600 whitespace-nowrap">{h}</th>)}
              </tr></thead>
              <tbody>{selectedLines.map((line) => (
                <tr key={line.id} className="border-b border-neutral-100">
                  <td className="p-2">{CHANNEL_LABEL[line.channel]} · {line.payerName || line.transactionNo || '—'}</td>
                  <td className="p-2">{money(line.amount)}</td>
                  <td className="p-2">{line.matchedOrderNo || line.matchedOrderId} · {line.matchedCustomerName}</td>
                  <td className="p-2"><label className="flex items-center gap-1"><input type="checkbox" checked={confirmPayment[line.id] ?? true}
                    onChange={(e) => setConfirmPayment((p) => ({ ...p, [line.id]: e.target.checked }))} className="h-4 w-4" />确认收款</label></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={savePaymentIdentities}
            onChange={(e) => setSavePaymentIdentities(e.target.checked)} className="h-4 w-4" />把本次付款账号/名称保存到客户档案（下次自动匹配；已绑定其他客户时不会覆盖）</label>
          <p className="text-xs text-neutral-500">未勾选「确认收款」的订单只建立对账关系，订单保持待付款；之后仍可在「应收对账」确认收款。</p>
        </div>
      </Modal>
    </div>
  )
}
