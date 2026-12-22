/**
 * 工人端**全局悬浮「扫一扫」**（issue #10022 → #10063 → #10081）。
 *
 * ## 为什么在端内扫码（而不是继续让工人用微信扫）
 *
 * 2026-10-27（issue #7920）把工作台的「扫码报工」菜单删掉，改让工人用微信 / 手机相机扫纸上的码。
 * 现场（2026-12-17 11:45 用户截图）拿到的是 **H5 浏览器页**：没有小程序胶囊菜单、报工完也没有
 * 小程序内的下一步 —— 因为微信自带扫一扫只会打开 URL（除非后台配了「扫普通链接二维码打开小程序」）。
 * ⇒ 把扫码收回端内：工人点本组件调 `Taro.scanCode`，扫到的码经**唯一解析器**
 * `resolveScanLanding` 分流后在端内落到报工页 / 补打页。
 *
 * ## 形态（2026-12-18 用户改判，issue #10063 → #10081）
 *
 * 用户逐字：「这个按钮就改名叫扫一扫，最好是在任何页面都能看到……要所有工人页面都显示，
 * 只有裁高计算页面不展示」。⇒ 不再是工作台顶部 sticky 条，而是**右下角固定悬浮胶囊**
 * （`position: fixed` + safe-area，见 `WorkerScanBar.scss`），由各工人页在根节点末尾挂载；
 * 裁高计算页不挂（它有自己的扫码入口，见 `pages/worker/cut-calc/index.tsx`）。
 * issue #10081：用户要求按钮再小一点，并且**可以拖拽移动**（拖拽不触发扫码，轻点才扫）；
 * 拖拽用位移偏移实现，H5 有 DOM 时按视口边界夹住，不把按钮拖出屏幕。
 * 同一轮用户裁定：**生意管家终端顶部工具栏已有扫码** ⇒ 终端壳内不渲染悬浮「扫一扫」；
 * 小程序没有顶部工具栏扫码 ⇒ 小程序（及微信内置浏览器 H5）仍保留悬浮钮。
 *
 * ## 三条纪律
 *
 * 1. **码原样交给目标页**（`?t=<码>` / `?code=<码>`）：码形态判定（短码 ⇒ token、归一、撤销）
 *    **只在服务端**（`ProductionScanService.normalizeScanKey`）—— 本组件不出现 `/s/` `/o/` 的正则；
 * 2. **没码不跳**：`?t=` 空值 / 扫到非码内容 ⇒ 一句可行动提示，绝不 `navigateTo` 一个空码页面；
 * 3. **不摆按不动的键**：h5 非微信浏览器且非生意管家终端没有原生扫码（`canUseNativeScan()` 为假）⇒ 整个按钮不渲染，
 *    报工页的手输码仍是降级路径；终端 WebView 里走终端桥 `scanCode`（issue #10069）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { isTerminalShell } from '../utils/platform'
import { useNativeScanState } from '../utils/useNativeScanState'
import { scanCode } from '../utils/nativeScan'
import { resolveScanLanding } from '../utils/scanInput'
import { CUT_BATCH_PAGE_ROUTE, REPORT_PAGE_ROUTE, REPRINT_PAGE_ROUTE } from '../utils/inbound/gaps'
import { cutBatchLandingUrl } from '../utils/inbound/deepLink'
import './WorkerScanBar.scss'

/** 按钮文案（用户 2026-12-18 逐字「这个按钮就改名叫扫一扫」）。 */
export const SCAN_BAR_TEXT = '扫一扫'

/** 扫到了但解析不出码（例：`https://…/b/?t=` 空值）—— 明确说清，不静默。 */
export const SCAN_EMPTY_HINT = '没读到二维码里的码，请对准重扫'

/** 扫码失败（非用户取消）—— 可行动的一句话。 */
export const SCAN_FAILED_HINT = '扫码失败，请重试'

/** 位移小于该阈值（CSS px）按「轻点」处理，仍然扫码（手指微抖不算拖拽）。 */
const DRAG_THRESHOLD = 6

/** 拖拽时按钮与视口边缘保留的最小距离（CSS px）。 */
const VIEWPORT_MARGIN = 8

type Point = { x: number; y: number }

/** 取触点 / 鼠标坐标（Taro 事件与 DOM 鼠标事件统一成 {x,y}）。 */
function pointOf(event: any): Point | null {
  const touch = event?.touches?.[0] ?? event?.changedTouches?.[0]
  if (touch && typeof touch.clientX === 'number' && typeof touch.clientY === 'number') {
    return { x: touch.clientX, y: touch.clientY }
  }
  if (typeof event?.clientX === 'number' && typeof event?.clientY === 'number') {
    return { x: event.clientX, y: event.clientY }
  }
  return null
}

type DragState = {
  start: Point
  origin: Point
  /** 未拖拽时的位置与尺寸（H5 DOM 可得；小程序侧没有 DOM 则只做位移、不夹边界）。 */
  base: { left: number; top: number; width: number; height: number } | null
  moved: boolean
  cleanup?: () => void
}

/** 当前页面路由（统一带前导 `/`；读不到 ⇒ 空串 ⇒ 按「不是同一页」走 navigateTo）。 */
function currentRoute(): string {
  const path = String(
    (Taro.getCurrentInstance?.() as { router?: { path?: string } } | undefined)?.router?.path ?? '',
  )
  if (path === '') return ''
  return path.startsWith('/') ? path : `/${path}`
}

/**
 * 扫一扫 ⇒ 端内落地。
 *
 * 导出是为了让「码 ⇒ 哪一页」的判定只有一份（组件渲染与判据共用同一段）。
 * 已在目标页 ⇒ `redirectTo`（换码不把页面栈越叠越深）；否则 `navigateTo`。
 * 🔴 导航写法保持「`Taro.navigateTo({ url: …ROUTE… })` 原文相邻」：入口台账守卫
 * （`tests/page-entry-reachability.test.ts` L3）按这个形态静态证明可达性，包进辅助函数会判红。
 */
export async function scanThenOpen(): Promise<void> {
  let result: any
  try {
    result = await scanCode({ scanType: ['qrCode', 'barCode'] })
  } catch (err) {
    // 用户取消不是错误（小程序会 reject）；只有真失败才提示
    const message = String((err as any)?.errMsg ?? '')
    if (!message.includes('cancel')) {
      void Taro.showToast({ title: SCAN_FAILED_HINT, icon: 'none' })
    }
    return
  }
  const landing = resolveScanLanding({ text: (result as any)?.result })
  if (landing.kind === 'none' || landing.code === '') {
    void Taro.showToast({ title: SCAN_EMPTY_HINT, icon: 'none' })
    return
  }
  if (landing.kind === 'cut_batch') {
    const url = cutBatchLandingUrl(landing.code)
    if (currentRoute() === CUT_BATCH_PAGE_ROUTE) {
      void Taro.redirectTo({ url })
      return
    }
    void Taro.navigateTo({ url })
    return
  }
  if (landing.kind === 'reprint') {
    // 参数名 = 后端 `InboundLabelService.LANDING_CODE_PARAM`（`code`），与补打页同一份约定
    if (currentRoute() === REPRINT_PAGE_ROUTE) {
      void Taro.redirectTo({
        url: `${REPRINT_PAGE_ROUTE}?code=${encodeURIComponent(landing.code)}`,
      })
      return
    }
    void Taro.navigateTo({ url: `${REPRINT_PAGE_ROUTE}?code=${encodeURIComponent(landing.code)}` })
    return
  }
  // 报工页入口参数 `t`（与 `/b/?t=`、A 档 `q`、页面参数同一套，见 utils/scanInput）
  if (currentRoute() === REPORT_PAGE_ROUTE) {
    void Taro.redirectTo({ url: `${REPORT_PAGE_ROUTE}?t=${encodeURIComponent(landing.code)}` })
    return
  }
  void Taro.navigateTo({ url: `${REPORT_PAGE_ROUTE}?t=${encodeURIComponent(landing.code)}` })
}

export function WorkerScanBar() {
  const { nativeScan, terminalCamera } = useNativeScanState()
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 })
  const offsetRef = useRef<Point>({ x: 0, y: 0 })
  const wrapRef = useRef<any>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)

  // 拖拽中组件被卸载（换页）⇒ 摘掉挂在 window 上的鼠标监听
  useEffect(
    () => () => {
      dragRef.current?.cleanup?.()
      dragRef.current = null
    },
    [],
  )

  const beginDrag = useCallback((point: Point) => {
    const el = wrapRef.current
    const rect =
      el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
    const base =
      rect && rect.width > 0 && rect.height > 0
        ? {
            left: rect.left - offsetRef.current.x,
            top: rect.top - offsetRef.current.y,
            width: rect.width,
            height: rect.height,
          }
        : null
    suppressClickRef.current = false
    dragRef.current = {
      start: point,
      origin: { ...offsetRef.current },
      base,
      moved: false,
    }
  }, [])

  const moveDrag = useCallback((point: Point) => {
    const drag = dragRef.current
    if (!drag) return
    const dx = point.x - drag.start.x
    const dy = point.y - drag.start.y
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    drag.moved = true
    let x = drag.origin.x + dx
    let y = drag.origin.y + dy
    if (drag.base && typeof window !== 'undefined') {
      const minX = VIEWPORT_MARGIN - drag.base.left
      const maxX = window.innerWidth - drag.base.width - VIEWPORT_MARGIN - drag.base.left
      const minY = VIEWPORT_MARGIN - drag.base.top
      const maxY = window.innerHeight - drag.base.height - VIEWPORT_MARGIN - drag.base.top
      x = Math.min(Math.max(x, minX), Math.max(minX, maxX))
      y = Math.min(Math.max(y, minY), Math.max(minY, maxY))
    }
    offsetRef.current = { x, y }
    setOffset({ x, y })
    suppressClickRef.current = true
  }, [])

  const endDrag = useCallback(() => {
    dragRef.current?.cleanup?.()
    dragRef.current = null
  }, [])

  const onTouchStart = useCallback(
    (event: any) => {
      const point = pointOf(event)
      if (point) beginDrag(point)
    },
    [beginDrag],
  )

  const onTouchMove = useCallback(
    (event: any) => {
      const point = pointOf(event)
      if (point) moveDrag(point)
    },
    [moveDrag],
  )

  const onMouseDown = useCallback(
    (event: any) => {
      if (event.button !== undefined && event.button !== 0) return
      const point = pointOf(event)
      if (!point) return
      beginDrag(point)
      if (typeof window === 'undefined') return
      const onMove = (ev: MouseEvent) => moveDrag({ x: ev.clientX, y: ev.clientY })
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
      }
      const onUp = () => {
        cleanup()
        dragRef.current = null
      }
      if (dragRef.current) dragRef.current.cleanup = cleanup
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [beginDrag, moveDrag],
  )

  const onClick = useCallback(() => {
    // 刚拖完的那一下松手不扫码（下一次轻点才扫）
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    void scanThenOpen()
  }, [])

  // 终端壳顶部工具栏自带「扫码」（原生，issue #10081 用户裁定）⇒ 终端内不摆悬浮钮；
  // 小程序没有顶部工具栏扫码 ⇒ 悬浮钮保留。h5 非微信浏览器且非终端没有原生扫码 ⇒ 不渲染。
  if (!nativeScan || terminalCamera || isTerminalShell()) return null

  const style =
    offset.x === 0 && offset.y === 0
      ? undefined
      : { transform: `translate(${offset.x}px, ${offset.y}px)` }

  // Taro 的 ViewProps 类型里没有 DOM 鼠标事件（小程序侧也没有）；H5 桌面端拖拽靠它，
  // 故在下方 View 上用 `{...({ onMouseDown } as any)}` 显式放行（触摸事件是跨端主路径）。
  return (
    <View className='worker-scanbar-wrap'>
      {/* 固定按钮会盖住页面底部 ⇒ 同一组件在文档流末尾留一块净空（页面无需各自改 padding） */}
      <View className='worker-scanbar__space' />
      <View
        className='worker-scanbar'
        data-testid='worker-scanbar'
        ref={wrapRef}
        style={style}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={endDrag}
        onTouchCancel={endDrag}
        {...({ onMouseDown } as any)}
      >
        <Button
          className='worker-scanbar__button'
          data-testid='worker-scanbar-button'
          onClick={onClick}
        >
          <Text className='worker-scanbar__text'>{SCAN_BAR_TEXT}</Text>
        </Button>
      </View>
    </View>
  )
}

export default WorkerScanBar
