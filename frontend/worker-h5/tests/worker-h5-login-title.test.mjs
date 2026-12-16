// case_ids: BM-057
//
// 登录页品牌名（issue #9948，用户 2026-12-16 逐字「生意管家终端登录页面的大写的工人报工要改成
// 生意管家终端」）—— `/w/` 未登录首屏的**大字标题**与静态页 `<title>` 都必须是产品名「生意管家终端」。
//
// 为什么单独钉：改前 `.wh5-title` 写的是「工人报工」（工序动作名），与产品名不是一回事；
// 而跨端 parity 守卫（frontend/bmini-app/tests/worker-login-parity.test.ts）的**真值**是
// `render.mjs::loginView()` —— 它只保证「两端相等」，不保证「等于产品名」⇒ 两端一起改回
// 「工人报工」时 parity 仍会绿。本文件补的就是这一条**独立**判据。
//
// 判据（每条都能红）：
//   ① 登录卡 `<h1 class="wh5-title">` 逐字 =「生意管家终端」；
//   ② 静态页 `index.html` 的 `<title>` 逐字 =「生意管家终端」（浏览器标签 / kiosk 标题栏念它）；
//   ③ 反向：登录卡里不再出现「工人报工」（改回旧标题 ⇒ ①②③ 同时红）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { initialState, renderPage } from '../src/render.mjs'

/** 产品名（`/w/` 登录页的品牌名）。 */
const LOGIN_TITLE = '生意管家终端'

/** 未登录首屏 = 登录卡。 */
const loginHtml = () => renderPage(initialState())

test('🔴 判据 ①：登录卡大字标题 =「生意管家终端」', () => {
  const m = loginHtml().match(/<h1 class="wh5-title">([^<]+)<\/h1>/)
  assert.ok(m, '登录卡必须有大字标题（`.wh5-title`）')
  assert.equal(m[1], LOGIN_TITLE, `登录卡标题实际「${m[1]}」⇒ 用户看到的不是产品名`)
})

test('🔴 判据 ②：`index.html` 的 <title> =「生意管家终端」', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const m = html.match(/<title>([^<]+)<\/title>/)
  assert.ok(m, 'index.html 必须有 <title>')
  assert.equal(m[1], LOGIN_TITLE, `静态页标题实际「${m[1]}」⇒ 标签页与大字标题不一致`)
})

test('🔴 判据 ③：登录卡不再出现旧标题「工人报工」', () => {
  assert.doesNotMatch(loginHtml(), /工人报工/, '旧标题还在 = 改回旧文案不会被判红')
})
