// 把 `report-h5/`（原 `frontend/bmini-app/report-h5`，线上 `/w/`）原样拷进 `dist/report/`（issue #10043）。
//
// ## 为什么是拷贝而不是 Taro 页面
// 用户 2026-12-17 裁定「仅仅更改路径，都统一合并到 bmini 方便维护」：这五个页面
// （报工 / 机台 / 计件 / 发货 / 返工）是零构建纯 ESM 多页，**行为一字不改**，只把落地面从
// `/w/` 换成 `/b/report/`（URL 仍在 `/b` 命名空间里），并随 bmini 的 h5 发布腿一起发 ——
// 维护面收敛到一个 app、一条发布腿。
//
// ## 顺序
// 在 `h5-chrome78.mjs` 之后跑：那只腿只扫 `dist/**/*.js`（`.mjs` 不在射程），
// 但先扫后拷能让「降级门禁」只面对 Taro 产物，职责单一。
//
// ## 不入产物
// `tests/`（node --test 夹具）与 `README.md` 不发布：线上静态面只需要页面与 `src/`。
//
// ## 共享业务层（issue #10298 试点）
// 页面源码用 `../../shared/worker/*.mjs` 引用 `frontend/bmini-app/shared/`（源树 `node --test`
// 可直接跑）。发布集只有 `dist/report/` 一棵树 ⇒ 这里把整个 `shared/` 拷到
// `dist/report/shared/`，并把 `dist/report/src/` 里的 `../../shared/` 说明符改写成 `../shared/`；
// 改写后仍残留 `../../shared/` ⇒ 直接抛错（否则线上相对 import 404 = 白屏）。
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 相对 import 说明符：`../../shared/...` → `../shared/...`（只匹配字符串字面量）。 */
export function rewriteSharedImports(code) {
  return code.replace(/(['"])\.\.\/\.\.\/shared\/([^'"]*)\1/g, (_m, quote, rest) => (
    `${quote}../shared/${rest}${quote}`))
}

function isExcluded(rel) {
  if (rel === '') return false
  const segments = rel.split(/[\\/]/)
  if (segments.indexOf('tests') >= 0) return true
  const name = segments[segments.length - 1]
  return name === 'README.md' || /\.test\.mjs$/.test(name)
}

function walkMjs(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name)
    if (statSync(file).isDirectory()) walkMjs(file, out)
    else if (name.endsWith('.mjs')) out.push(file)
  }
  return out
}

/** 纯函数：给定 app 根，把 report-h5 + shared 拷进 `<appRoot>/dist/report/`（测试可传临时目录）。 */
export function copyReportH5(options = {}) {
  const appRoot = resolve(options.appRoot || APP_ROOT)
  const from = join(appRoot, 'report-h5')
  const to = join(appRoot, 'dist', 'report')
  const sharedFrom = join(appRoot, 'shared')
  if (!existsSync(sharedFrom)) {
    throw new Error(`[report-h5] 缺少共享业务层目录：${sharedFrom}（不拷贝 ⇒ 线上相对 import 404）`)
  }

  rmSync(to, { recursive: true, force: true })
  cpSync(from, to, {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(from.length).replace(/^[\\/]/, '')
      if (rel === '') return true
      const top = rel.split(/[\\/]/)[0]
      return top !== 'tests' && rel !== 'README.md'
    },
  })

  // 共享层只发业务模块（tests / README 同样不发布）
  cpSync(sharedFrom, join(to, 'shared'), {
    recursive: true,
    filter: (src) => !isExcluded(src.slice(sharedFrom.length).replace(/^[\\/]/, '')),
  })

  // 页面壳在源码树里是 `../../shared/...`（相对 report-h5/src）⇒ 发布集里只差一层目录
  const srcDir = join(to, 'src')
  if (existsSync(srcDir)) {
    for (const file of walkMjs(srcDir)) {
      const code = readFileSync(file, 'utf8')
      const rewritten = rewriteSharedImports(code)
      if (rewritten !== code) writeFileSync(file, rewritten)
    }
  }

  // 反证：改写后还残留 `../../shared/` ⇒ 发布集里必然 404（宁可构建失败，不要线上白屏）
  const leftovers = []
  for (const file of walkMjs(to)) {
    if (file.slice(to.length).replace(/^[\\/]/, '').split(/[\\/]/)[0] === 'shared') continue
    if (/(['"])\.\.\/\.\.\/shared\//.test(readFileSync(file, 'utf8'))) leftovers.push(file)
  }
  if (leftovers.length > 0) {
    throw new Error(`[report-h5] 发布集仍残留 ../../shared/ 相对 import：${leftovers.join(', ')}`)
  }

  console.log(`[report-h5] ${from} -> ${to}（含 shared/ → shared/）`)
  return { from, to, sharedFrom, sharedTo: join(to, 'shared') }
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry === import.meta.url) copyReportH5()
