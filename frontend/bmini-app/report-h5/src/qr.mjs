/**
 * 二维码 SVG（成品入库标签底部居中；内容 = 服务端 `label.qr_value`，与水洗唛同一枚码）。
 *
 * 为什么在 H5 侧生成：打印走终端抓屏，页面上必须是**已经画好的**二维码（不依赖外网图片，
 * CSP `img-src` 也不需要放开）。用矢量 SVG，203dpi 下不糊。
 *
 * 缺码（空 / null）⇒ 返回 `''`（**不画假码**；与入库标签链路同一口径）。
 */
import qrcode from './qrcode-generator.mjs'

/** 把内容编成点阵（容错级别 M = 标签有磨损也能扫）；空值 ⇒ null */
export function qrSvg(value) {
  const text = value == null ? '' : String(value).trim()
  if (text === '') return ''
  try {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    const n = qr.getModuleCount()
    let d = ''
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`
      }
    }
    // 用 CSS 颜色名而不是 #fff/#000：文案扫描器把 #000 当研发编号（R3）
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" role="img" aria-label="二维码"><rect width="${n}" height="${n}" fill="white"/><path fill="black" d="${d}"/></svg>`
  } catch (e) {
    // 内容超长等异常 ⇒ 不画假码、也不把报工页打挂
    return ''
  }
}
