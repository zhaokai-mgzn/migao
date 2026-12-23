/**
 * 工人端「字体大小」入口（issue #10256）。
 *
 * 胶囊按钮，文案本身就是当前档位（`字体大小：标准`）；点开系统单选（标准 / 大 / 特大），
 * 选完即时生效并本机记忆（`utils/fontScale.ts`）。取消选择不改档位、不提示。
 *
 * 挂在**工人首页**与**扫码报工页页头**：报工页是工人反馈字号小的那一页，设置入口就在同屏，
 * 不必先退回首页找设置。页面根由各工人页挂 `fontScaleClass()`，本按钮自身的字号也走缩放混入。
 */
import { useCallback } from 'react'
import { Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import {
  FONT_SCALE_OPTIONS,
  fontScaleLabel,
  setFontScale,
} from '../utils/fontScale'
import { useFontScale } from '../hooks/useFontScale'
import './FontScaleButton.scss'

interface Props {
  /** 供页面测试定位（缺省 `font-scale-entry`）。 */
  testId?: string
}

export function FontScaleButton({ testId = 'font-scale-entry' }: Props) {
  const scale = useFontScale()

  const choose = useCallback(() => {
    void (async () => {
      try {
        const res = await Taro.showActionSheet({
          itemList: FONT_SCALE_OPTIONS.map((option) => option.label),
        })
        const picked = FONT_SCALE_OPTIONS[res?.tapIndex ?? -1]
        if (picked) setFontScale(picked.value)
      } catch {
        // 用户取消（小程序 / H5 都会 reject）—— 不改档位、不提示
      }
    })()
  }, [])

  return (
    <View className='font-scale-entry' data-testid={testId} onClick={choose}>
      <Text className='font-scale-entry__text'>{`字体大小：${fontScaleLabel(scale)}`}</Text>
    </View>
  )
}
