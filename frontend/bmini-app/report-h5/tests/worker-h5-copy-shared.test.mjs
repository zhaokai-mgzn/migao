// case_ids: BM-061, PG-018
//
// 发布拷贝检查（issue #10298 试点）：`scripts/copy-report-h5.mjs` 必须把共享业务层拷进
// `dist/report/shared/`，并把 `dist/report/src/*.mjs` 的 `../../shared/...` 改写成 `../shared/...`
// —— 否则线上相对 import 404 ⇒ 整页白屏。这里**实际执行拷贝到临时目录**验证。

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { copyReportH5, rewriteSharedImports } from '../../scripts/copy-report-h5.mjs'

function seed(appRoot) {
  mkdirSync(join(appRoot, 'report-h5', 'src'), { recursive: true })
  mkdirSync(join(appRoot, 'report-h5', 'tests'), { recursive: true })
  mkdirSync(join(appRoot, 'shared', 'worker', 'tests'), { recursive: true })
  writeFileSync(join(appRoot, 'report-h5', 'index.html'), '<script type="module" src="./src/shipment-app.mjs"></script>\n')
  writeFileSync(
    join(appRoot, 'report-h5', 'src', 'shipment.mjs'),
    "import { buildShipLabelRows } from '../../shared/worker/shipment.mjs'\n"
      + "export { buildShipLabelRows } from '../../shared/worker/shipment.mjs'\n",
  )
  writeFileSync(join(appRoot, 'report-h5', 'tests', 'shell.test.mjs'), '// 不发布\n')
  writeFileSync(join(appRoot, 'report-h5', 'README.md'), '# 不发布\n')
  writeFileSync(join(appRoot, 'shared', 'worker', 'shipment.mjs'), 'export function buildShipLabelRows() { return [] }\n')
  writeFileSync(join(appRoot, 'shared', 'worker', 'shipment.test.mjs'), '// 不发布\n')
  writeFileSync(join(appRoot, 'shared', 'worker', 'tests', 'x.test.mjs'), '// 不发布\n')
  writeFileSync(join(appRoot, 'shared', 'README.md'), '# 不发布\n')
}

test('rewriteSharedImports：只把 ../../shared/ 降一层，其它说明符原样', () => {
  assert.equal(
    rewriteSharedImports("import x from '../../shared/worker/shipment.mjs'"),
    "import x from '../shared/worker/shipment.mjs'",
  )
  assert.equal(
    rewriteSharedImports('export { x } from "../../shared/worker/shipment.mjs"'),
    'export { x } from "../shared/worker/shipment.mjs"',
  )
  assert.equal(rewriteSharedImports("import x from './api.mjs'"), "import x from './api.mjs'")
})

test('发布拷贝：shared → dist/report/shared/，src 说明符改写，tests / README 不发布', () => {
  const appRoot = mkdtempSync(join(tmpdir(), 'migao-copy-shared-'))
  try {
    seed(appRoot)
    const out = copyReportH5({ appRoot })
    const dist = join(appRoot, 'dist', 'report')

    assert.ok(existsSync(join(dist, 'src', 'shipment.mjs')), '页面壳必须发布')
    assert.ok(existsSync(join(dist, 'shared', 'worker', 'shipment.mjs')), 'shared 必须拷进 dist/report/shared/')
    assert.equal(out.sharedTo, join(dist, 'shared'))

    const shipped = readFileSync(join(dist, 'src', 'shipment.mjs'), 'utf8')
    assert.match(shipped, /from '\.\.\/shared\/worker\/shipment\.mjs'/, '发布集说明符必须是 ../shared/')
    assert.doesNotMatch(shipped, /\.\.\/\.\.\/shared\//, '不得残留 ../../shared/（会 404）')

    assert.equal(existsSync(join(dist, 'tests')), false, 'report-h5/tests 不发布')
    assert.equal(existsSync(join(dist, 'README.md')), false, 'report-h5/README 不发布')
    assert.equal(existsSync(join(dist, 'shared', 'README.md')), false, 'shared/README 不发布')
    assert.equal(existsSync(join(dist, 'shared', 'worker', 'shipment.test.mjs')), false, 'shared 测试文件不发布')
    assert.equal(existsSync(join(dist, 'shared', 'worker', 'tests')), false, 'shared/tests 不发布')

    // 幂等：同一输入连跑两次，发布集逐文件一致
    copyReportH5({ appRoot })
    assert.equal(
      readFileSync(join(dist, 'src', 'shipment.mjs'), 'utf8'),
      shipped,
      '重复拷贝结果必须一致',
    )
  } finally {
    rmSync(appRoot, { recursive: true, force: true })
  }
})

test('缺少 shared 目录 ⇒ 拷贝直接失败（不静默产出会 404 的发布集）', () => {
  const appRoot = mkdtempSync(join(tmpdir(), 'migao-copy-noshared-'))
  try {
    mkdirSync(join(appRoot, 'report-h5', 'src'), { recursive: true })
    writeFileSync(join(appRoot, 'report-h5', 'index.html'), '<script type="module" src="./src/app.mjs"></script>\n')
    assert.throws(() => copyReportH5({ appRoot }), /缺少共享业务层目录/)
  } finally {
    rmSync(appRoot, { recursive: true, force: true })
  }
})

test('源树现状：H5 壳引用的共享文件真实存在（node --test 可解析）', () => {
  const source = readFileSync(new URL('../src/shipment.mjs', import.meta.url), 'utf8')
  assert.match(source, /from '\.\.\/\.\.\/shared\/worker\/shipment\.mjs'/)
  assert.ok(existsSync(new URL('../../shared/worker/shipment.mjs', import.meta.url)), '共享业务层文件不存在')
})
