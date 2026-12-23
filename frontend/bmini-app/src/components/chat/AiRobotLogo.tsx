import { Image } from '@tarojs/components'
import robotLogo from '../../assets/ai/robot.png'

/**
 * 问黄金策 AI 身份图标（issue #10116，承接 admin-web #9994 / #9998）
 *
 * 造型 = 与桌面端 MibaoLogo 同一份新品牌机器人（圆形品牌底 + 天线/耳罩/面罩/双眼/微笑）。
 * 底栏「问黄金策」用同造型派生的 81×81 单色 PNG（`assets/tabbar/robot-tab*.png`），
 * 其余 AI 身份面（顶部品牌栏 / 空态 / 消息来源标识）统一走本组件 —— 换图标只改这一处。
 * 源文件：`assets/ai/robot.svg`（全彩）/ `assets/ai/robot-tab.svg`（底栏单色）。
 */
export const AI_ROBOT_LOGO = robotLogo

interface AiRobotLogoProps {
  className?: string
}

export default function AiRobotLogo({ className }: AiRobotLogoProps) {
  return <Image className={className} src={AI_ROBOT_LOGO} mode='aspectFit' data-testid='ai-robot-logo' />
}
