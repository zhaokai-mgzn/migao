// case_ids: MC-226
/**
 * 工人端**读面**的两块共享件（issue #7813 P2b）——「等一张码」与「旧码选一件」。
 *
 * ## 为什么要抽出来
 *
 * 两个读面（裁高计算 / 质检）都以同一件事开场：**先扫到一张码**。两页各写一份
 * ⇒ 一份改了「扫一扫」只在小程序可用、另一份忘了 ⇒ 同一个工人在三页上遇到三种行为
 * （本仓反复复发的形态：同一真值两处推导）。旧码选择块同理 —— `/w/` 的 `selectView`
 * 只有一份，读面也不许各写一份。
 *
 * ## 三条纪律
 *
 * 1. 🔴 **旧码绝不默认取第 1 件**：候选清单只**列出**，点哪一件由工人决定
 *    （V273 / #10643：件 = 商品行；套号/帘种只随行展示，不再先选套再选部位）。
 * 2. 🔴 **不发起任何请求**：本组件只回调（`onPickPiece` / `onResolve`），
 *    解析与取数都在页面里 —— 组件不可测出第二套口径。
 * 3. 🔴 **没有扫码能力时不留死路**：h5 里 `Taro.scanCode` 只在微信内可用（`canUseNativeScan()`），
 *    用不了就**不摆**扫一扫按钮，只留手输码（不是把页面弄死，也不是点了没反应）。
 */
import { Button, Input, Text, View } from '@tarojs/components'
import {
  MISSING,
  readPieceChoices,
  readSelection,
  type ReadFaceState,
} from '../utils/workerReadFaces'
import { useNativeScanState } from '../utils/useNativeScanState'
import './WorkerReadEntry.scss'

/** 手输提示（读面同一句）。 */
export const READ_MANUAL_HINT = '输码（加工单号 / 订单号 / 短码）'

/** 扫码提示（原生扫码不可用时的那一句）。 */
export const READ_SCAN_ENTRY_HINT = '请用微信「扫一扫」或手机相机扫码，或在下面输入单号'

export interface WorkerReadScanEntryProps {
  /** testID 前缀（如 `worker-quality` ⇒ `worker-quality-scan`） */
  prefix: string
  manual: string
  onManualChange: (value: string) => void
  onScan: () => void
  onResolve: () => void
  busy: boolean
}

/** 「等一张码」：扫一扫（仅原生可用时）+ 手输码 + 确定。 */
export function WorkerReadScanEntry({
  prefix,
  manual,
  onManualChange,
  onScan,
  onResolve,
  busy,
}: WorkerReadScanEntryProps) {
  const { nativeScan, terminalCamera } = useNativeScanState()
  return (
    <View className='worker-read' data-testid={`${prefix}-scan`}>
      {nativeScan ? (
        <Button
          className='worker-read__primary'
          data-testid={`${prefix}-scan-button`}
          disabled={busy ? true : undefined}
          onClick={onScan}
        >
          {busy ? '读取中…' : '扫一扫'}
        </Button>
      ) : (
        <Text className='worker-read__hint' data-testid={`${prefix}-scan-entry-hint`}>
          {READ_SCAN_ENTRY_HINT}
        </Text>
      )}
      {!terminalCamera ? (
        <>
          <Text className='worker-read__hint'>{READ_MANUAL_HINT}</Text>
          <Input
            className='worker-read__input'
            data-testid={`${prefix}-manual`}
            value={manual}
            placeholder={READ_MANUAL_HINT}
            onInput={(event) => onManualChange((event as any)?.detail?.value ?? '')}
          />
          <Button
            className='worker-read__ghost'
            data-testid={`${prefix}-manual-submit`}
            disabled={busy || manual.trim() === '' ? true : undefined}
            onClick={onResolve}
          >
            确定
          </Button>
        </>
      ) : null}
    </View>
  )
}

export interface WorkerReadLegacyPickerProps {
  prefix: string
  state: ReadFaceState
  onPickPiece: (orderItemId: string) => void
}

/**
 * 旧码降级选择块（`/w/` 的 `selectView` 同语义，V273 / #10643）：一步选一件。
 *
 * 🔴 候选「一件」一行（商品行 + 件类型）；套号 / 帘种只随按钮展示，不再先选套再选部位。
 */
export function WorkerReadLegacyPicker({
  prefix,
  state,
  onPickPiece,
}: WorkerReadLegacyPickerProps) {
  const pieces = readPieceChoices(state)
  return (
    <View className='worker-read__legacy' data-testid={`${prefix}-legacy`}>
      <Text className='worker-read__notice' data-testid={`${prefix}-legacy-notice`}>
        {state.notice || '这是一张旧码：请选择要查看的一件'}
      </Text>
      <View className='worker-read__choices' data-testid={`${prefix}-pieces`}>
        {pieces.map((piece, index) => (
          <Button
            key={piece.order_item_id}
            className='worker-read__choice'
            data-testid={`${prefix}-piece-${index}`}
            onClick={() => onPickPiece(piece.order_item_id)}
          >
            {piece.position_name || piece.position_kind || MISSING}
            {piece.set_no == null || piece.set_no === '' ? '' : ` · 第 ${piece.set_no} 套`}
          </Button>
        ))}
      </View>
      {readSelection(state) ? null : (
        <Text className='worker-read__hint'>选完这一件才会显示内容</Text>
      )}
    </View>
  )
}
