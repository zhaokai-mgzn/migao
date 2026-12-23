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
import { cpSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FROM = join(APP_ROOT, 'report-h5')
const TO = join(APP_ROOT, 'dist', 'report')

rmSync(TO, { recursive: true, force: true })
cpSync(FROM, TO, {
  recursive: true,
  filter: (src) => {
    const rel = src.slice(FROM.length).replace(/^[\\/]/, '')
    if (rel === '') return true
    const top = rel.split(/[\\/]/)[0]
    return top !== 'tests' && rel !== 'README.md'
  },
})
console.log(`[report-h5] ${FROM} -> ${TO}`)
