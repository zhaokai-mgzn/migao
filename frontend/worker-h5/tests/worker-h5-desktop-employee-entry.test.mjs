// case_ids: BM-076
//
// 工人端 /w/ 登录页的桌面端入口（issue #10010）：**仅 Windows / Mac 桌面电脑**显示
// 「企业员工登录 → 生意管家商家后台」，Android / iOS 移动端不渲染（移动终端不需要该功能）。
//
// 判据（每条都能红）：
//   ① OS 判定：Windows / Mac ⇒ true；Android / iPhone / iPad（Macintosh + 多点触控）⇒ false；
//   ② URL 派生：app.<域> → merchant.<域>/login；非 app.* / 非法 URL ⇒ 空串；
//   ③ 渲染：有 employeeLoginUrl 才出 `#wh5-employee-login`（target=_blank / rel=noopener）；空串不渲染；
//   ④ 装配层：Windows/Mac 浏览器打开 /w/ 真出现入口；Android/iPhone 不出现；登出回登录页后仍保持。

import test from 'node:test'
import assert from 'node:assert/strict'

import { createApp } from '../src/app.mjs'
import { isDesktopComputer, merchantLoginUrlFrom } from '../src/desktop-entry.mjs'
import { initialState, renderPage } from '../src/render.mjs'

const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36'
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'

const LOGIN_URL = 'https://merchant.migaozn.com/login'

function stubDoc(userAgent, maxTouchPoints = 0) {
  let html = ''
  const root = {
    get innerHTML() { return html },
    set innerHTML(v) { html = v },
  }
  return {
    visibilityState: 'visible',
    defaultView: { navigator: { userAgent, maxTouchPoints } },
    getElementById: (id) => (id === 'worker-h5-root' ? root : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    get html() { return html },
  }
}

function appWith(ua, touch = 0) {
  const doc = stubDoc(ua, touch)
  const app = createApp({ doc, api: { sessionId: () => null }, location: 'https://app.migaozn.com/w/', storage: null })
  return { doc, app }
}

test('🔴 判据 ①：仅 Windows / Mac 桌面电脑可见；Android / iPhone / iPad 不显示', () => {
  assert.equal(isDesktopComputer(WINDOWS_UA), true, 'Windows 桌面应显示')
  assert.equal(isDesktopComputer(MAC_UA), true, 'Mac 桌面应显示')
  assert.equal(isDesktopComputer(ANDROID_UA), false, 'Android 终端不应显示')
  assert.equal(isDesktopComputer(IPHONE_UA), false, 'iPhone 不应显示')
  assert.equal(isDesktopComputer(IPAD_DESKTOP_UA, 5), false, 'iPad（桌面 UA + 多点触控）不应显示')
})

test('🔴 判据 ②：商家后台登录页由同环境 app.* 域派生，非 app.* fail-closed', () => {
  assert.equal(merchantLoginUrlFrom('https://app.cytda.com/w/'), 'https://merchant.cytda.com/login')
  assert.equal(merchantLoginUrlFrom('https://app.migaozn.com/w/?t=abc'), 'https://merchant.migaozn.com/login')
  assert.equal(merchantLoginUrlFrom('https://merchant.migaozn.com/login'), '', '非 app.* 域不得猜地址')
  assert.equal(merchantLoginUrlFrom('not a url'), '', '非法地址 fail-closed')
})

test('🔴 判据 ③：登录卡渲染桌面端入口；没有 URL 时不渲染（移动端）', () => {
  const desktop = renderPage({ ...initialState(), employeeLoginUrl: LOGIN_URL })
  assert.match(desktop, /id="wh5-employee-login"/)
  assert.match(desktop, /href="https:\/\/merchant\.migaozn\.com\/login"/)
  assert.match(desktop, /target="_blank"/)
  assert.match(desktop, /rel="noopener"/)
  assert.match(desktop, /企业员工登录/)
  assert.match(desktop, /管理打印站/)

  assert.doesNotMatch(renderPage(initialState()), /wh5-employee-login/, '没有桌面入口 URL 时不得摆空壳入口')
})

test('🔴 判据 ④：装配层按设备类型决定是否显示；登出回登录页仍保持', () => {
  for (const [name, ua, touch, visible] of [
    ['Windows', WINDOWS_UA, 0, true],
    ['Mac', MAC_UA, 0, true],
    ['Android', ANDROID_UA, 5, false],
    ['iPhone', IPHONE_UA, 5, false],
  ]) {
    const { doc, app } = appWith(ua, touch)
    try {
      app.dispatch({ type: 'worker', worker: null })
      assert.equal(doc.html.includes('id="wh5-employee-login"'), visible, `${name}：入口可见性不符合口径`)
      if (visible) {
        assert.equal(app.state.employeeLoginUrl, LOGIN_URL, `${name}：入口 URL 应派生为同环境商家后台`)
        assert.match(doc.html, /href="https:\/\/merchant\.migaozn\.com\/login"/)
      } else {
        assert.equal(app.state.employeeLoginUrl, '', `${name}：移动端不得生成入口 URL`)
      }
    } finally {
      app.destroy()
    }
  }

  // 登出（logout）把 state 重置成 initialState，但桌面入口属于设备环境，不能跟着消失。
  const desktop = appWith(WINDOWS_UA)
  try {
    desktop.app.dispatch({ type: 'worker', worker: { workerName: '张三', workerNo: 'W001' } })
    desktop.app.dispatch({ type: 'logout' })
    assert.equal(desktop.doc.html.includes('id="wh5-employee-login"'), true, '登出后入口消失 = 第二次登录时员工找不到入口')
  } finally {
    desktop.app.destroy()
  }
})
