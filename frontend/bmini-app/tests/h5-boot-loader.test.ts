// case_ids: BM-034, MC-158
/**
 * H5 冷启动占位（issue #10638 F6）：Taro 尚未挂载到 `#app` 时，WebView 区不能是一整块空白。
 * 真正的视觉验收在 SUNMI testenv；这里只锁占位存在 + 挂载后隐藏的机制，防被顺手删掉。
 */
import { readFileSync } from 'fs'
import { join } from 'path'

const html = readFileSync(join(__dirname, '..', 'src', 'index.html'), 'utf8')

describe('H5 冷启动占位（issue #10638 F6）', () => {
  it('模板带启动占位和隐藏机制', () => {
    expect(html).toContain('id="app-boot"')
    expect(html).toContain('正在加载…')
    expect(html).toContain('app.childElementCount')
    expect(html).toContain('MutationObserver')
    // issue #10646：Taro H5 会把 #app 换成 #container ⇒ 不能只观察旧 #app。
    expect(html).toContain('#container:not(:empty) ~ #app-boot')
    // issue #10649：容器先出、首屏后到，占位延迟 1s 再撤，避免中间闪白。
    expect(html).toContain('app-boot-hide')
    expect(html).toContain('1s forwards')
  })

  it('启动占位只做视觉，不拦截 Taro 首屏交互（issue #10662）', () => {
    expect(html).toMatch(/#app-boot\s*\{[\s\S]*?pointer-events\s*:\s*none\s*;/)
  })
})
