// case_ids: BM-088
/**
 * 工人端「字体大小」偏好的纯函数 / 持久化判据（issue #10256）。
 *
 * ## 这份判据锁什么
 * 1. 三档（标准 / 大 / 特大）的取值、文案与页面根类名映射；
 * 2. 本机持久化（Taro storage）与非法值回落标准（存储被污染不崩、不出现第四档）；
 * 3. 档位变化会通知订阅者（已挂载页面即时切换，不必重进页面）。
 *
 * 红证（每条都能单独变红）：
 * - 把 `DEFAULT_FONT_SCALE` 改成 `'large'` ⇒ 第一条红；
 * - 去掉 `isFontScale` 校验（直接返回 storage 值）⇒ 第二条红（`huge` / `123` 原样透出）；
 * - 去掉 `listeners.forEach(...)` ⇒ 第三条红。
 */
import Taro from '@tarojs/taro'
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_OPTIONS,
  fontScaleClass,
  fontScaleLabel,
  getFontScale,
  setFontScale,
  subscribeFontScale,
} from '../src/utils/fontScale'
import { STORAGE_KEYS } from '../src/utils/constants'

describe('fontScale 工人端字体大小偏好（issue #10256）', () => {
  beforeEach(() => {
    ;(Taro as any).__clearStorage()
  })

  it('默认标准档；三档文案与页面根类名映射正确', () => {
    expect(DEFAULT_FONT_SCALE).toBe('standard')
    expect(FONT_SCALE_OPTIONS.map((option) => option.label)).toEqual(['标准', '大', '特大'])
    expect(FONT_SCALE_OPTIONS.map((option) => option.value)).toEqual(['standard', 'large', 'xlarge'])
    expect(getFontScale()).toBe('standard')
    expect(fontScaleLabel('standard')).toBe('标准')
    expect(fontScaleLabel('large')).toBe('大')
    expect(fontScaleLabel('xlarge')).toBe('特大')
    // 标准档不挂类（与既有页面 className 逐字一致）；大 / 特大挂缩放类（SCSS 混入只认这两个类）
    expect(fontScaleClass('standard')).toBe('')
    expect(fontScaleClass('large')).toBe('font-scale--large')
    expect(fontScaleClass('xlarge')).toBe('font-scale--xlarge')
  })

  it('写入后读回；非法存储值回落标准（不崩、不产生第四档）', () => {
    setFontScale('large')
    expect(Taro.setStorageSync).toHaveBeenCalledWith(STORAGE_KEYS.FONT_SCALE, 'large')
    expect(getFontScale()).toBe('large')

    setFontScale('xlarge')
    expect(getFontScale()).toBe('xlarge')

    Taro.setStorageSync(STORAGE_KEYS.FONT_SCALE, 'huge')
    expect(getFontScale()).toBe('standard')
    Taro.setStorageSync(STORAGE_KEYS.FONT_SCALE, 123)
    expect(getFontScale()).toBe('standard')
  })

  it('写入通知订阅者（已挂载页面即时切换）；退订后不再通知', () => {
    const listener = jest.fn()
    const off = subscribeFontScale(listener)
    setFontScale('large')
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    setFontScale('xlarge')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
