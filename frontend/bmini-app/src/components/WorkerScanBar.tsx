/**
 * 工人端**顶部常驻「扫一扫报工」**（issue #10022）。
 *
 * ## 为什么在端内扫码（而不是继续让工人用微信扫）
 *
 * 2026-10-27（issue #7920）把工作台的「扫码报工」菜单删掉，改让工人用微信 / 手机相机扫纸上的码。
 * 现场（2026-12-17 11:45 用户截图）拿到的是 **H5 浏览器页**：没有小程序胶囊菜单、报工完也没有
 * 小程序内的下一步 —— 因为微信自带扫一扫只会打开 URL（除非后台配了「扫普通链接二维码打开小程序」）。
 * ⇒ 现在把扫码收回端内：工人点本组件调 `Taro.scanCode`，扫到的码经**唯一解析器**
 * `resolveScanLanding` 分流后在端内落到报工页 / 补打页。
 *
 * ## 三条纪律
 *
 * 1. **码原样交给目标页**（`?t=<码>` / `?code=<码>`）：码形态判定（短码 ⇒ token、归一、撤销）
 *    **只在服务端**（`ProductionScanService.normalizeScanKey`）—— 本组件不出现 `/s/` `/o/` 的正则；
 * 2. **没码不跳**：`?t=` 空值 / 扫到非码内容 ⇒ 一句可行动提示，绝不 `navigateTo` 一个空码页面；
 * 3. **不摆按不动的键**：h5 非微信浏览器没有原生扫码（`canUseNativeScan()` 为假）⇒ 整个条不渲染，
 *    报工页的手输码仍是降级路径。
 *
 * 常驻形态 = `WorkerScanBar.scss` 的 `position: sticky; top: 0`（菜单再长也滚不掉）。
 */
import { useCallback } from 'react'
import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { canUseNativeScan } from '../utils/platform'
import { resolveScanLanding } from '../utils/scanInput'
import { REPORT_PAGE_ROUTE, REPRINT_PAGE_ROUTE } from '../utils/inbound/gaps'
import './WorkerScanBar.scss'

/** 按钮文案（小程序工人面统一用「扫一扫报工」；与报工页标题「扫码报工」同一件事）。 */
export const SCAN_BAR_TEXT = '扫一扫报工'

/** 扫码条下方的一句使用说明（只在端内可见；不摆内部标识）。 */
export const SCAN_BAR_HINT = '扫纸上的码，直接报这一道工'

/** 扫到了但解析不出码（例：`https://…/b/?t=` 空值）—— 明确说清，不静默。 */
export const SCAN_EMPTY_HINT = '没读到二维码里的码，请对准重扫'

/** 扫码失败（非用户取消）—— 可行动的一句话。 */
export const SCAN_FAILED_HINT = '扫码失败，请重试'

/**
 * 扫一扫 ⇒ 端内落地。
 *
 * 导出是为了让「码 ⇒ 哪一页」的判定只有一份（组件渲染与判据共用同一段），
 * 但**页面不直接调用**它（页面的扫码走自己的就地解析，见 `pages/worker/report/index.tsx`）。
 */
export async function scanThenOpen(): Promise<void> {
  let result: any
  try {
    result = await Taro.scanCode({ scanType: ['qrCode', 'barCode'] })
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
  if (landing.kind === 'reprint') {
    // 参数名 = 后端 `InboundLabelService.LANDING_CODE_PARAM`（`code`），与补打页同一份约定
    void Taro.navigateTo({ url: `${REPRINT_PAGE_ROUTE}?code=${encodeURIComponent(landing.code)}` })
    return
  }
  // 报工页入口参数 `t`（与 `/b/?t=`、A 档 `q`、页面参数同一套，见 utils/scanInput）
  void Taro.navigateTo({ url: `${REPORT_PAGE_ROUTE}?t=${encodeURIComponent(landing.code)}` })
}

export function WorkerScanBar() {
  const onClick = useCallback(() => {
    void scanThenOpen()
  }, [])

  // h5 非微信浏览器没有原生扫码 ⇒ 不渲染（不是渲染一个点了没反应的按钮）
  if (!canUseNativeScan()) return null

  return (
    <View className='worker-scanbar' data-testid='worker-scanbar'>
      <Button
        className='worker-scanbar__button'
        data-testid='worker-scanbar-button'
        onClick={onClick}
      >
        <Text className='worker-scanbar__text'>{SCAN_BAR_TEXT}</Text>
      </Button>
      <Text className='worker-scanbar__hint'>{SCAN_BAR_HINT}</Text>
    </View>
  )
}

export default WorkerScanBar
