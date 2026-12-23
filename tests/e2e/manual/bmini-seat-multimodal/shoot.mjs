/**
 * 移动坐席页多模态验收取证（§15.7 的「真实浏览器 + 截图 + 逐字文本」三件）
 *
 * 与 admin-web 那支工具**同口径、不同登录形态**：admin-web 是「员工/管理员两页签 + 手机验证码」，
 * B 端小程序 H5 是「员工/管理员/工人三个入口 + 管理员手机验证码」⇒ 指纹与操作锚必须按本端页面写。
 * 产出与工具一致：`01-full.png` + `<testid>.png` + `page-text.txt` + `testids.txt` + `summary.json`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// @playwright/test 从仓内 tests/node_modules 解析（与 §15.7 的工具同源）
const REPO_ROOT = process.env.MIGAO_REPO_ROOT || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const require = createRequire(path.join(REPO_ROOT, 'tests/package.json'))
const { chromium } = require('@playwright/test')

const site = process.argv[2] || 'http://localhost:10087'
const sessionId = process.argv[3] || 's-1'
const outDir = process.argv[4] || path.join(process.cwd(), 'ui-acceptance-out')
fs.mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'zh-CN' })
const page = await ctx.newPage()
const http5xx = []
page.on('response', (r) => { if (r.status() >= 500) http5xx.push(`${r.status()} ${r.url()}`) })
page.on('console', (m) => { if (m.type() === 'error') console.log('  [console.error]', m.text().slice(0, 200)) })
page.on('request', (r) => { if (r.url().includes(':8080')) console.log('  [req]', r.method(), r.url()) })
page.on('response', (r) => { if (r.url().includes(':8080')) console.log('  [res]', r.status(), r.url()) })

const step = (m) => console.log(`▶ ${m}`)

// ── ① 真实走登录页（管理员：手机号 + 验证码；后端 = 本地桩，账号 = 本机 SMS_BYPASS 口径）──
step('打开登录页')
await page.goto(`${site}/#/pages/auth/login/index`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.locator('input').first().waitFor({ state: 'visible', timeout: 30000 })

step('切「管理员登录」')
const tab = page.getByText('管理员登录', { exact: true }).first()
await tab.click()
const phoneInput = page.locator('input[placeholder="请输入管理员手机号"]').first()
await phoneInput.waitFor({ state: 'visible', timeout: 15000 })
await phoneInput.fill('13800138000')
await page.locator('input[placeholder="请输入验证码"]').first().fill('123456')
step('提交登录')
// Taro Button 渲染成 <taro-button-core><button>登 录</button></taro-button-core>：点内层 button
const submit = page.locator('taro-button-core', { hasText: '登录' }).last()
await submit.click()
await page.waitForTimeout(2500)
const afterLogin = await page.evaluate(() => ({
  url: location.href,
  hasToken: Boolean(localStorage.getItem('auth_token')),
  storage: Object.keys(localStorage).map((k) => `${k}=${String(localStorage.getItem(k)).slice(0, 40)}`),
  bodyText: document.body.innerText.slice(0, 160),
}))
console.log('  登录后 =', JSON.stringify(afterLogin, null, 1))
if (!afterLogin.hasToken) {
  await page.screenshot({ path: path.join(outDir, '00-login-failed.png'), fullPage: true })
  console.error('❌ 登录未生效（fail-closed）')
  await browser.close()
  process.exit(1)
}

// ── ② 坐席会话详情页 ──────────────────────────────────────────────────────────
step('打开坐席会话详情')
await page.goto(`${site}/#/pages/sessions/detail/index?id=${sessionId}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.getByText('顾客正在企微那边排队等待人工接入').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => null)
await page.waitForTimeout(1500)

const text = await page.evaluate(() => document.body.innerText)
const testids = await page.evaluate(() =>
  Array.from(document.querySelectorAll('[data-testid]')).map((el) => el.getAttribute('data-testid')))
fs.writeFileSync(path.join(outDir, 'page-text.txt'), text)
fs.writeFileSync(path.join(outDir, 'testids.txt'), testids.join('\n'))

await page.screenshot({ path: path.join(outDir, '01-full.png'), fullPage: true })
for (const id of ['kf-blocked', 'kf-image', 'seat-action-error', 'kf-budget-exhausted']) {
  const loc = page.locator(`[data-testid="${id}"]`)
  if (await loc.count()) {
    await loc.first().screenshot({ path: path.join(outDir, `${id}.png`) }).catch(() => null)
  }
}
// 可发态：填一句并点发送（桩返回 422）⇒ 失败原因横幅的**视觉**证据
if (process.argv[5] === 'send-fail') {
  const input = page.locator('input[placeholder="输入回复内容…"]').first()
  if (await input.count()) {
    await input.fill('您好，有的')
    step('点发送（桩返回 422）')
    await page.locator('taro-button-core', { hasText: '发送' }).last().click()
    await page.getByTestId('seat-action-error').waitFor({ state: 'visible', timeout: 15000 }).catch(() => null)
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(outDir, '02-send-failed.png'), fullPage: true })
    const err = await page.locator('[data-testid="seat-action-error"]').first()
    if (await err.count()) await err.screenshot({ path: path.join(outDir, 'seat-action-error.png') }).catch(() => null)
  }
}
// 输入区应当**不在**（kfState=2）
const hasComposer = await page.locator('input[placeholder="输入回复内容…"]').count()
const hasImage = await page.locator('[data-testid="kf-image"]').count()
const imgSrc = hasImage ? await page.locator('[data-testid="kf-image"]').first().getAttribute('src') : null

fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({
  site, sessionId, url: page.url(), hasComposer, hasImage,
  imgSrcPrefix: imgSrc ? imgSrc.slice(0, 32) : null,
  testids, http5xx,
  containsMediaKey: text.includes('in/media'),
  containsCustomerFallback: text.includes('微信顾客 · 1234'),
  containsBlockedCopy: text.includes('本平台发不出消息'),
}, null, 2))

step('DOM 读数')
console.log(JSON.stringify({ hasComposer, hasImage, mediaKeyVisible: text.includes('in/media'),
  customerFallback: text.includes('微信顾客 · 1234'), blockedCopy: text.includes('本平台发不出消息'), http5xx }, null, 2))
await browser.close()
