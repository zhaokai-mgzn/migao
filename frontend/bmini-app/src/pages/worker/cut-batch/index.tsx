/**
 * 整单报工页（issue #10453 / #10700）—— `/s/b/<加工单短码>` 的端内落地面（小程序原生页）。
 *
 * 扫码后只做三件事：读整单 → 列出全部套与裁剪项 → 默认勾选可报项。工人可逐套取消、
 * 修改实际裁剪批次，最后点一次“批量报工”。**扫码、登录、默认勾选都不自动记账**。
 *
 * 只报裁剪组工序；计件/批次/CAS/完工仍由服务端 `ProductionCutBatchService` 一次事务落账。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { Button, Input, Text, View } from '@tarojs/components'
import WorkerLoginForm, {
  WORKER_LOGIN_FAILED_FALLBACK,
  type WorkerLoginSubmitResult,
  type WorkerLoginValues,
} from '../../../components/WorkerLoginForm'
import { fetchCurrentWorker, workerLogin } from '../../../services/workerService'
import {
  fetchCutBatch,
  newCutBatchRequestId,
  reportCutBatch,
  type CutBatchCandidate,
  type CutBatchData,
  type CutBatchOperation,
} from '../../../services/cutBatchService'
import { searchBatchCandidates } from '../../../services/workerProductionBatchService'
import {
  buildCutBatchPayload,
  cutBatchSetStatusText,
  defaultCutBatchSelection,
  defaultCutBatchValues,
  eligibleOperations,
  missingCutBatchCount,
  selectedCutBatchOperationCount,
  selectedCutBatchSetIds,
  type CutBatchBatchValues,
  type CutBatchSelection,
} from '../../../utils/cutBatch'
import {
  clearWorkerSession,
  getCachedWorker,
  hasWorkerSession,
  type CurrentWorker,
} from '../../../utils/workerSession'
import { useWorkerReadyOnShow } from '../../../utils/useWorkerReadyOnShow'
import { useFontScale } from '../../../hooks/useFontScale'
import { fontScaleClass } from '../../../utils/fontScale'
import { WorkerBackLink } from '../../../components/WorkerBackLink'
import { WorkerScanBar } from '../../../components/WorkerScanBar'
import FullRollOutboundPanel from '../../../components/FullRollOutboundPanel'
import PrivacyPopup from '../../../components/privacy/PrivacyPopup'
import { currentEntryLanding } from '../../../utils/reportEntry'
import './index.scss'

const useDidShowSafe = typeof useDidShow === 'function' ? useDidShow : (_cb: () => void) => {}
const MISSING = '—'
const NO_CODE_HINT = '没读到整单码：请重新扫加工单上的二维码'
const READ_FAILED_HINT = '读取整单报工清单失败，请重试'
const SUBMIT_FAILED_HINT = '批量报工失败，请重试'
const NO_SELECTION_HINT = '请至少勾选一套再批量报工'
const MISSING_BATCH_HINT = '还有待报工项没确认实际批次'

type PageState = 'loading' | 'login' | 'ready' | 'error'

function initialCode(): string {
  try {
    const params = (Taro.getCurrentInstance?.()?.router?.params as Record<string, any>) ?? {}
    const fromRoute = String(params.t ?? params.code ?? '').trim()
    if (fromRoute !== '') return fromRoute
  } catch {
    /* 读取路由失败 ⇒ 继续看 A 档入口 */
  }
  const landing = currentEntryLanding()
  return landing.kind === 'cut_batch' ? landing.code : ''
}

function fmt(value: unknown): string {
  if (value === null || value === undefined || value === '') return MISSING
  const num = Number(value)
  return Number.isFinite(num) ? String(num) : MISSING
}

function operationTitle(op: CutBatchOperation): string {
  const name = String(op.logical_name || op.operation_name || '').trim() || '报工项'
  const position = String(op.position || op.position_kind || op.position_name || '').trim()
  return position === '' ? name : `${name} · ${position}`
}

function listText(value: unknown): string {
  if (!Array.isArray(value)) return MISSING
  const names = value.map((entry) => String(entry ?? '').trim()).filter(Boolean)
  return names.length > 0 ? names.join('、') : MISSING
}

function itemSizeText(item: { width?: number | string | null; height?: number | string | null }): string {
  if (item.width == null && item.height == null) return MISSING
  return `${fmt(item.width)} × ${fmt(item.height)} 米`
}

export default function WorkerCutBatchPage() {
  const fontScale = useFontScale()
  useWorkerReadyOnShow()
  const [code] = useState(initialCode)
  const [worker, setWorker] = useState<CurrentWorker | null>(() => getCachedWorker())
  const [data, setData] = useState<CutBatchData | null>(null)
  const [state, setState] = useState<PageState>(() => (hasWorkerSession() ? 'loading' : 'login'))
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [selection, setSelection] = useState<CutBatchSelection>({})
  const [batches, setBatches] = useState<CutBatchBatchValues>({})
  /**
   * 每项「实际批次」输入框的候选列表（issue #10798）：
   *  · 点输入框（focus）⇒ 先展示服务端给的「余量够裁剪」的同 SKU 前 8 条；
   *  · 输入关键词 ⇒ 在满足条件的批次里做模糊匹配；
   *  · 点选候选 / 失焦即收起。
   */
  const [batchOpen, setBatchOpen] = useState<Record<string, boolean>>({})
  /** 每项搜索词（'' = 未输入，展示前 8 条满足条件的批次） */
  const [batchSearch, setBatchSearch] = useState<Record<string, string>>({})
  /** 每项搜索回执（缺键 = 还在搜；null = 搜索失败；数组 = 结果） */
  const [batchResults, setBatchResults] = useState<Record<string, CutBatchCandidate[] | null>>({})
  const batchSearchSeqRef = useRef<Record<string, number>>({})
  const batchBlurTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  useEffect(() => () => {
    Object.values(batchBlurTimersRef.current).forEach((timer) => clearTimeout(timer))
  }, [])

  /** 拉取某项的候选批次：空关键词 = 前 8 条够裁批次；有关键词 = 模糊匹配。 */
  const loadBatchCandidates = useCallback((operationId: string, keyword: string) => {
    const seq = (batchSearchSeqRef.current[operationId] ?? 0) + 1
    batchSearchSeqRef.current[operationId] = seq
    setBatchResults((prev) => {
      const next = { ...prev }
      delete next[operationId]
      return next
    })
    void searchBatchCandidates(operationId, keyword.trim()).then((res) => {
      if (batchSearchSeqRef.current[operationId] !== seq) return
      setBatchResults((prev) => ({
        ...prev,
        [operationId]: res.success
          ? ((res.data?.batch_candidates ?? []) as CutBatchCandidate[])
          : null,
      }))
    })
  }, [])
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    if (!code) {
      setState('error')
      setError(NO_CODE_HINT)
      return
    }
    if (!hasWorkerSession()) {
      setState('login')
      return
    }
    setState('loading')
    setError('')
    const current = await fetchCurrentWorker()
    if (!current.success || !current.data) {
      clearWorkerSession()
      setState('login')
      return
    }
    setWorker(current.data as CurrentWorker)
    const res = await fetchCutBatch(code)
    if (!res.success || !res.data) {
      if (res.statusCode === 401) {
        clearWorkerSession()
        setState('login')
        return
      }
      setState('error')
      setError(res.message || READ_FAILED_HINT)
      return
    }
    setData(res.data)
    setSelection(defaultCutBatchSelection(res.data))
    setBatches(defaultCutBatchValues(res.data))
    setBatchOpen({})
    setBatchSearch({})
    setBatchResults({})
    setState('ready')
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  useDidShowSafe(
    useCallback(() => {
      if (hasWorkerSession() && state === 'login') {
        void load()
      }
    }, [state, load]),
  )

  const submitLogin = useCallback(
    async (values: WorkerLoginValues): Promise<WorkerLoginSubmitResult> => {
      const res = await workerLogin(values.workerNo, values.pin, undefined, values.enterpriseCode)
      if (!res.success) {
        return { ok: false, message: res.message || WORKER_LOGIN_FAILED_FALLBACK }
      }
      return { ok: true, workerName: res.data?.worker_name ?? null }
    },
    [],
  )

  const onLoginSuccess = useCallback(
    (result: WorkerLoginSubmitResult) => {
      void Taro.showToast({ title: `已登录：${result.workerName || '工人'}`, icon: 'success' })
      void load()
    },
    [load],
  )

  const selectableSetIds = useMemo(
    () => (data?.sets ?? []).filter((set) => set.selectable).map((set) => set.set_id),
    [data],
  )
  const selectedSetIds = useMemo(
    () => selectedCutBatchSetIds(data, selection),
    [data, selection],
  )
  const selectedOpCount = useMemo(
    () => selectedCutBatchOperationCount(data, selection),
    [data, selection],
  )
  const missingBatchCount = useMemo(
    () => missingCutBatchCount(data, selection, batches),
    [data, selection, batches],
  )
  const allSelectableSelected =
    selectableSetIds.length > 0 && selectableSetIds.every((id) => Boolean(selection[id]))
  const summary = data?.summary ?? {}

  const toggleAll = useCallback(() => {
    const next: CutBatchSelection = {}
    for (const id of selectableSetIds) {
      next[id] = !allSelectableSelected
    }
    setSelection(next)
    setSuccess('')
  }, [selectableSetIds, allSelectableSelected])

  const toggleSet = useCallback(
    (setId: string) => {
      setSelection((prev) => ({ ...prev, [setId]: !prev[setId] }))
      setSuccess('')
    },
    [],
  )

  const setBatchValue = useCallback((operationId: string, value: string) => {
    setBatches((prev) => ({ ...prev, [operationId]: value }))
    setSuccess('')
  }, [])

  const submit = useCallback(async () => {
    if (submitting || !data || selectedSetIds.length === 0 || missingBatchCount > 0) return
    if (!hasWorkerSession()) {
      clearWorkerSession()
      setState('login')
      return
    }
    setSubmitting(true)
    setError('')
    setSuccess('')
    const payload = buildCutBatchPayload(data, selection, batches)
    const res = await reportCutBatch(code, payload.setIds, payload.batches, newCutBatchRequestId())
    setSubmitting(false)
    if (!res.success || !res.data) {
      if (res.statusCode === 401) {
        clearWorkerSession()
        setState('login')
        return
      }
      setError(res.message || SUBMIT_FAILED_HINT)
      return
    }
    const reportedSets = Number(res.data?.reported_sets ?? payload.setIds.length)
    const reportedOps = Number(res.data?.reported_operations ?? 0)
    setSuccess(
      data.order_kind === 'outbound'
        ? `已报工：${reportedOps} 项`
        : `已批量报工：${reportedSets} 套 / ${reportedOps} 项`,
    )
    await load()
  }, [submitting, data, selectedSetIds.length, missingBatchCount, selection, batches, code, load])

  // 整卷面料单（issue #11062）：同一个整单扫码入口，读面返回整卷模式 ⇒ 走逐卷选批次/登记出库面板。
  if (state === 'ready' && data?.mode === 'full_roll') {
    return (
      <View className={`cut-batch-page ${fontScaleClass(fontScale)}`} data-testid='cut-batch-page'>
        <View className='cut-batch-page__header'>
          <View className='cut-batch-page__topbar'>
            <WorkerBackLink />
          </View>
          <Text className='cut-batch-page__title'>整卷出库</Text>
          {worker?.worker_name ? (
            <Text className='cut-batch-page__worker'>当前工人：{worker.worker_name}</Text>
          ) : null}
        </View>
        <FullRollOutboundPanel code={code} data={data} onDone={load} />
        <WorkerScanBar />
        <PrivacyPopup />
      </View>
    )
  }

  return (
    <View className={`cut-batch-page ${fontScaleClass(fontScale)}`} data-testid='cut-batch-page'>
      <View className='cut-batch-page__header'>
        <View className='cut-batch-page__topbar'>
          <WorkerBackLink />
        </View>
        <Text className='cut-batch-page__title'>整单报工</Text>
        {worker?.worker_name ? (
          <Text className='cut-batch-page__worker'>当前工人：{worker.worker_name}</Text>
        ) : null}
      </View>

      {state === 'login' ? (
        <View className='cut-batch-page__panel' data-testid='cut-batch-login'>
          <WorkerLoginForm onSubmit={submitLogin} onSuccess={onLoginSuccess} />
        </View>
      ) : null}

      {state === 'loading' ? (
        <View className='cut-batch-page__panel' data-testid='cut-batch-loading'>
          <Text className='cut-batch-page__hint'>正在读取整单报工清单…</Text>
        </View>
      ) : null}

      {state === 'error' ? (
        <View className='cut-batch-page__panel' data-testid='cut-batch-error'>
          <Text className='cut-batch-page__error'>{error || READ_FAILED_HINT}</Text>
          <Button className='cut-batch-page__secondary' onClick={() => void load()}>
            重试
          </Button>
        </View>
      ) : null}

      {state === 'ready' && data ? (
        <>
          {data.mode === 'mixed' ? (
            <FullRollOutboundPanel code={code} data={data} onDone={load} />
          ) : null}
          <View className='cut-batch-page__panel' data-testid='cut-batch-summary'>
            <Text className='cut-batch-page__order' data-testid='cut-batch-order-no'>
              {data.order_kind === 'outbound' ? '面料单' : '加工单'} {data.processing_order_no}
            </Text>
            <Text className='cut-batch-page__counts'>
              {data.order_kind === 'outbound'
                ? `待报工 ${summary.pending_sets ?? 0} 项 · 已报工 ${summary.completed_sets ?? 0} 项`
                : `共 ${summary.total_sets ?? 0} 套 · 待报工 ${summary.pending_sets ?? 0} 套 · 已报工 ${summary.completed_sets ?? 0} 套`}
            </Text>
            <View className='cut-batch-page__order-info' data-testid='cut-batch-order-info'>
              <Text className='cut-batch-page__meta'>订单号：{data.order_no || MISSING}</Text>
              <Text className='cut-batch-page__meta'>客户：{data.customer_name || MISSING}</Text>
              <Text className='cut-batch-page__meta'>制单人：{data.created_by_name || MISSING}</Text>
            </View>
            <Text className='cut-batch-page__hint'>
              本页为整单报工：按套列出本单可报工项。待报工套已默认勾选，可逐套取消；确认实际批次后一次批量报工。
            </Text>
            {success !== '' ? (
              <Text className='cut-batch-page__success' data-testid='cut-batch-success'>
                {success}
              </Text>
            ) : null}
            {error !== '' ? (
              <Text className='cut-batch-page__error' data-testid='cut-batch-submit-error'>
                {error}
              </Text>
            ) : null}
            <View className='cut-batch-page__bulk'>
              <Button
                className='cut-batch-page__secondary'
                data-testid='cut-batch-toggle-all'
                disabled={selectableSetIds.length === 0 ? true : undefined}
                onClick={toggleAll}
              >
                {allSelectableSelected ? '取消全选' : '全选待报工'}
              </Button>
              <Text className='cut-batch-page__selected' data-testid='cut-batch-selected-count'>
                已选 {selectedSetIds.length} 套 / {selectedOpCount} 项
              </Text>
            </View>
          </View>

          {(data.sets ?? []).length === 0 ? (
            <View className='cut-batch-page__panel'>
              <Text className='cut-batch-page__hint'>本单还没有套件，暂时没有可报工的成品套帘。</Text>
            </View>
          ) : null}

          {(data.sets ?? []).map((set) => {
            const checked = Boolean(selection[set.set_id])
            const eligibleOps = (set.cut_operations ?? []).filter(eligibleOperations)
            return (
              <View className='cut-batch-page__set' key={set.set_id} data-testid={`cut-batch-set-${set.set_index}`}>
                <View className='cut-batch-page__set-head'>
                  <Button
                    className={`cut-batch-page__check${checked ? ' is-checked' : ''}`}
                    data-testid={`cut-batch-set-toggle-${set.set_index}`}
                    disabled={!set.selectable ? true : undefined}
                    onClick={() => toggleSet(set.set_id)}
                  >
                    {checked ? '☑' : '☐'}
                  </Button>
                  <View className='cut-batch-page__set-title-wrap'>
                    <Text className='cut-batch-page__set-title'>
                      {data.order_kind === 'outbound'
                        ? '本单报工'
                        : `第 ${set.set_index} 套 / 共 ${summary.total_sets ?? 0} 套`}
                    </Text>
                    <Text className='cut-batch-page__set-meta'>
                      {cutBatchSetStatusText(set.status)} · 可报工 {eligibleOps.length}/{set.pending_count ?? 0} 项
                    </Text>
                  </View>
                </View>
                {(set.items ?? []).map((item) => {
                  const product = [item.product_name || item.position_name, item.color_name]
                    .map((part) => String(part ?? '').trim())
                    .filter(Boolean)
                    .join(' ')
                  return (
                    <View
                      className='cut-batch-page__item'
                      key={item.order_item_id ?? item.position_name ?? ''}
                      data-testid={`cut-batch-item-${set.set_index}-${item.order_item_id ?? ''}`}
                    >
                      <Text className='cut-batch-page__item-name'>{product || MISSING}</Text>
                      <Text className='cut-batch-page__item-meta'>尺寸：{itemSizeText(item)}</Text>
                      <Text className='cut-batch-page__item-meta'>加工项：{listText(item.fee_combination_items)}</Text>
                      <Text className='cut-batch-page__item-meta'>特殊选项：{listText(item.special_options)}</Text>
                      <Text className='cut-batch-page__item-meta'>布料批次号：{item.batch_no || MISSING}</Text>
                    </View>
                  )
                })}
                {(set.cut_operations ?? []).map((op) => {
                  const required = Boolean(op.batch_required)
                  const canEditBatch = Boolean(op.eligible) && required
                  return (
                    <View className='cut-batch-page__op' key={op.operation_id} data-testid={`cut-batch-op-${op.operation_id}`}>
                      <Text className='cut-batch-page__op-name'>{operationTitle(op)}</Text>
                      <Text className='cut-batch-page__op-meta'>
                        应做 {fmt(op.qty)} {op.unit || ''}
                        {op.status === 'done' ? ' · 已报工' : ''}
                        {op.status !== 'done' && !op.worker_allowed ? ' · 不属于你的工序' : ''}
                      </Text>
                      {canEditBatch ? (
                        <View className='cut-batch-page__batch'>
                          <Text className='cut-batch-page__batch-label'>实际批次</Text>
                          <Input
                            className='cut-batch-page__input'
                            data-testid={`cut-batch-batch-input-${op.operation_id}`}
                            value={batches[op.operation_id] ?? ''}
                            placeholder='点此查看可用批次，输入批次号搜索'
                            onFocus={() => {
                              const timer = batchBlurTimersRef.current[op.operation_id]
                              if (timer) {
                                clearTimeout(timer)
                                delete batchBlurTimersRef.current[op.operation_id]
                              }
                              setBatchSearch((prev) => ({ ...prev, [op.operation_id]: '' }))
                              setBatchOpen((prev) => ({ ...prev, [op.operation_id]: true }))
                              loadBatchCandidates(op.operation_id, '')
                            }}
                            onBlur={() => {
                              const timer = batchBlurTimersRef.current[op.operation_id]
                              if (timer) clearTimeout(timer)
                              batchBlurTimersRef.current[op.operation_id] = setTimeout(() => {
                                setBatchOpen((prev) => ({ ...prev, [op.operation_id]: false }))
                              }, 150)
                            }}
                            onInput={(event: any) => {
                              const value = String(event?.detail?.value ?? '')
                              setBatchSearch((prev) => ({ ...prev, [op.operation_id]: value }))
                              setBatchOpen((prev) => ({ ...prev, [op.operation_id]: true }))
                              setBatchValue(op.operation_id, value)
                              loadBatchCandidates(op.operation_id, value)
                            }}
                          />
                          {(() => {
                            if (!batchOpen[op.operation_id]) return null
                            const query = (batchSearch[op.operation_id] ?? '').trim()
                            const results = batchResults[op.operation_id]
                            if (results === undefined) {
                              return (
                                <Text
                                  className='cut-batch-page__hint'
                                  data-testid={`cut-batch-batch-searching-${op.operation_id}`}
                                >
                                  搜索中…
                                </Text>
                              )
                            }
                            if (results === null) {
                              return (
                                <Text
                                  className='cut-batch-page__hint'
                                  data-testid={`cut-batch-batch-search-failed-${op.operation_id}`}
                                >
                                  搜索失败，可直接照卷上批次号填写
                                </Text>
                              )
                            }
                            if (results.length === 0) {
                              return (
                                <Text
                                  className='cut-batch-page__hint'
                                  data-testid={`cut-batch-batch-no-match-${op.operation_id}`}
                                >
                                  {query === ''
                                    ? '没有余量够裁剪的候选批次（照卷上批次号填写即可）'
                                    : '没有匹配的候选批次（照卷上批次号填写即可）'}
                                </Text>
                              )
                            }
                            return (
                              <View
                                className='cut-batch-page__candidates'
                                data-testid={`cut-batch-batch-candidates-${op.operation_id}`}
                              >
                                {results.map((candidate, index) => (
                                  <Button
                                    key={candidate.batch_no}
                                    className='cut-batch-page__candidate'
                                    data-testid={`cut-batch-batch-candidate-${op.operation_id}-${index}`}
                                    onClick={() => {
                                      const timer = batchBlurTimersRef.current[op.operation_id]
                                      if (timer) {
                                        clearTimeout(timer)
                                        delete batchBlurTimersRef.current[op.operation_id]
                                      }
                                      setBatchValue(op.operation_id, candidate.batch_no)
                                      setBatchSearch((prev) => ({ ...prev, [op.operation_id]: '' }))
                                      setBatchOpen((prev) => ({ ...prev, [op.operation_id]: false }))
                                      setBatchResults((prev) => {
                                        const next = { ...prev }
                                        delete next[op.operation_id]
                                        return next
                                      })
                                    }}
                                  >
                                    {candidate.batch_no}
                                    {candidate.remaining_meters != null ? ` · 余${fmt(candidate.remaining_meters)}m` : ''}
                                  </Button>
                                ))}
                              </View>
                            )
                          })()}
                        </View>
                      ) : null}
                    </View>
                  )
                })}
                {(set.cut_operations ?? []).length === 0 ? (
                  <Text className='cut-batch-page__hint'>
                    {data.order_kind === 'outbound' ? '本单没有可报工项' : '本套没有可报工项'}
                  </Text>
                ) : null}
              </View>
            )
          })}

          <View className='cut-batch-page__panel'>
            <Text className='cut-batch-page__hint'>
              {selectedSetIds.length === 0
                ? NO_SELECTION_HINT
                : missingBatchCount > 0
                  ? `${MISSING_BATCH_HINT}（${missingBatchCount} 项）`
                  : '报工后仍按每套工序记账与计件；本次只提交已勾选的套。'}
            </Text>
            <Button
              className='cut-batch-page__primary'
              data-testid='cut-batch-submit'
              disabled={submitting || selectedSetIds.length === 0 || missingBatchCount !== 0 ? true : undefined}
              onClick={() => void submit()}
            >
              {submitting
                ? '提交中…'
                : `批量报工（${selectedSetIds.length} 套 / ${selectedOpCount} 项）`}
            </Button>
          </View>
        </>
      ) : null}

      <WorkerScanBar />
      <PrivacyPopup />
    </View>
  )
}
