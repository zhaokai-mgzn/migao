// case_ids: BM-009
/**
 * 管理面手机端的**类级元守卫**（issue #5654；AGENTS.md 铁律 8「类级固化」/ `migao-dev-flow` §23）
 *
 * 一条缺陷只修一处 = 没修。本单的 4 个管理面会**继续增加**（管理面共 11 项），
 * 所以「4 项各自能用」之外必须钉住**同类进不来的那一层**：
 *
 * 判据 1·**登记即可达**：`ADMIN_SURFACES[].route` 必须逐字出现在 `src/app.config.ts` 的 pages 里
 *   （页面没登记 ⇒ 点进去是空白 —— 手机端最常见的一种「静默失败」）；`pageFile` 必须存在。
 * 判据 2·**平台能力面：声明 == 实测**（双向）：射程内用到的 Taro API 集必须**逐值等于**
 *   `ADMIN_SURFACE_TARO_APIS`。新增一处 Taro 调用而不同步声明 ⇒ 红（这才是 #5654 判据 3/4 的
 *   机械面：**h5 下不调 `Taro.login`** 这类要求不能靠人记得）。
 * 判据 3·**缺口必须显式**：声明的 API 若命中 #5650 的清单（h5 未实现 / 只走微信 JS-SDK），
 *   必须在 `ADMIN_SURFACE_PLATFORM_GAP_HINTS` 登记「用户看到什么」，且该文案被射程内文件**引用**
 *   （登记而不接线 = 台账自我复制的历史文档）。
 * 判据 4·**台账只许缩短且条目必须活着**：hints 的键 ⊆ 清单 ∩ 声明。
 * 判据 5·**权限码真值在后端注解**：台账 `readPermission`/`writePermission` 与
 *   `@RequirePermission` + `@XxxMapping` 逐值相等（改一处不改另一处 ⇒ 红）。
 * 判据 6·**售后状态机镜像**：`afterSalesFlow.ts` 与 `AfterSalesTicketService.java` 的两个
 *   Java 字面量逐值相等。
 * 判据 7·**机制存活读数**：清单 A 条数、射程实测 API 数、每个面的读端点在后端解析得出来
 *   —— 防「面变窄了但没人知道」。
 * 判据 8·**手机端菜单 = 服务端投影**（issue #6570）：`MobileSurfaces.java` 的 `ALL`（服务端按岗位
 *   投影的那份清单）⇄ 端侧落地 —— 有路由的面必须在 `app.config.ts` 在册 + 入口台账登记过 +
 *   读码与端侧台账逐值相等；无路由的能力位必须被对应页面真的消费。
 */
import fs from 'fs'
import path from 'path'
import {
  ADMIN_SURFACES,
  ADMIN_SURFACE_PLATFORM_GAP_HINTS,
  ADMIN_SURFACE_SCOPE_FILES,
  ADMIN_SURFACE_TARO_APIS,
  type AdminEndpoint,
} from '../src/utils/adminPermission'
import {
  AFTER_SALES_STATUS_LABELS,
  AFTER_SALES_STATUS_TRANSITIONS,
  AFTER_SALES_TYPE_LABELS,
} from '../src/utils/afterSalesFlow'
import { parseAppConfigPages } from './helpers/appConfigPages'
import {
  BMINI_ROOT,
  jsSdkOnlyApis,
  taroApisInFile,
  unsupportedApis,
} from './helpers/h5PlatformLists'

/** `<repo>`（本文件在 `frontend/bmini-app/tests/`） */
const REPO_ROOT = path.join(BMINI_ROOT, '..', '..')

const AFTER_SALES_SERVICE =
  'backend/admin-api/src/main/java/com/migao/admin/service/AfterSalesTicketService.java'

interface Mapping {
  index: number
  method: string
  path: string
}

interface ParsedController {
  mappings: Mapping[]
  /** 每个 mapping 的生效权限码（就近 ±3 行的方法级注解优先，否则类级） */
  codeOf(method: string, endpointPath: string): string | null
}

/**
 * 解析一个 Controller 的「端点 → 权限码」（唯一真值 = 后端注解）。
 *
 * 顺序**不假设**：两种写法在仓库里都存在 —— `ProductionPoolController` 是
 * `@RequirePermission` 在 `@GetMapping` **之前**，`ProductionController#pieceworkSummary`
 * 是**之后**。故按「就近 ±3 行」关联，取不到的映射回落类级注解。
 */
function parseController(relPath: string): ParsedController {
  const abs = path.join(REPO_ROOT, relPath)
  if (!fs.existsSync(abs)) throw new Error(`找不到 Controller：${relPath}（判红，不静默跳过）`)
  const lines = fs.readFileSync(abs, 'utf8').split('\n')
  const prefix = lines.join('\n').match(/@RequestMapping\("([^"]*)"\)/)?.[1] ?? ''

  const mappings: Mapping[] = []
  const perms: { index: number; code: string }[] = []
  lines.forEach((line, index) => {
    const mapping = line.match(/@(Get|Post|Put|Patch)Mapping(?:\("([^"]*)"\))?/)
    if (mapping) {
      mappings.push({ index, method: mapping[1].toUpperCase(), path: prefix + (mapping[2] ?? '') })
    }
    const perm = line.match(/@RequirePermission\(\s*(?:value\s*=\s*)?"([^"]+)"/)
    if (perm) perms.push({ index, code: perm[1] })
  })

  const isMethodLevel = (permIndex: number) =>
    mappings.some((mapping) => Math.abs(mapping.index - permIndex) <= 3)
  const classLevel = perms.find((perm) => !isMethodLevel(perm.index))?.code ?? null

  return {
    mappings,
    codeOf(method: string, endpointPath: string) {
      const mapping = mappings.find((m) => m.method === method && m.path === endpointPath)
      if (!mapping) return null
      const nearest = perms
        .filter((perm) => Math.abs(perm.index - mapping.index) <= 3)
        .sort((a, b) => Math.abs(a.index - mapping.index) - Math.abs(b.index - mapping.index))[0]
      return nearest?.code ?? classLevel
    },
  }
}

function describeEndpoint(endpoint: AdminEndpoint): string {
  return `${endpoint.method} ${endpoint.path}`
}

function findEndpoint(controller: ParsedController, endpoint: AdminEndpoint): string | null {
  return controller.codeOf(endpoint.method, endpoint.path)
}

/** Java `Map<String, Set<String>> NAME = Map.of(...)` → 逐值对象 */
function javaSetMap(java: string, name: string): Record<string, string[]> {
  const start = java.indexOf(`${name} = Map.of(`)
  if (start < 0) throw new Error(`Java 里找不到 ${name} = Map.of( ⇒ 抽取口径漂移，判红`)
  const body = java.slice(start, java.indexOf(');', start))
  const out: Record<string, string[]> = {}
  for (const match of body.matchAll(/"([a-z_]+)",\s*Set\.of\(([^)]*)\)/g)) {
    out[match[1]] = Array.from(match[2].matchAll(/"([^"]+)"/g)).map((m) => m[1])
  }
  if (Object.keys(out).length < 5) {
    throw new Error(`${name} 只解析出 ${Object.keys(out).length} 个状态（预期 5）⇒ 判红`)
  }
  return out
}

/** Java `Map<String, String> NAME = Map.of("k", "v", ...)` → 逐值对象 */
function javaStringMap(java: string, name: string): Record<string, string> {
  const start = java.indexOf(`${name} = Map.of(`)
  if (start < 0) throw new Error(`Java 里找不到 ${name} = Map.of( ⇒ 抽取口径漂移，判红`)
  const body = java.slice(start, java.indexOf(');', start))
  const out: Record<string, string> = {}
  for (const match of body.matchAll(/"([a-z_]+)",\s*"([^"]+)"/g)) out[match[1]] = match[2]
  if (Object.keys(out).length < 5) {
    throw new Error(`${name} 只解析出 ${Object.keys(out).length} 条（预期 5）⇒ 判红`)
  }
  return out
}

describe('管理面手机端类级守卫（issue #5654）', () => {
  const unsupported = unsupportedApis()
  const jsSdkOnly = jsSdkOnlyApis()
  const hazardous = new Set([...unsupported, ...jsSdkOnly])

  it('判据 7·机制存活读数：两张清单现取成功，射程实测到 Taro 用法（判据不许空转）', () => {
    expect(unsupported.size).toBeGreaterThan(100)
    expect(jsSdkOnly.has('scanCode')).toBe(true)
    const measured = new Set(
      ADMIN_SURFACE_SCOPE_FILES.flatMap((rel) => taroApisInFile(path.join(BMINI_ROOT, rel))),
    )
    expect(measured.size).toBeGreaterThan(0)
    expect(ADMIN_SURFACE_TARO_APIS.length).toBeGreaterThan(0)
    expect(ADMIN_SURFACES.length).toBe(4)
  })

  it('判据 1·每个管理面的路由都登记在 app.config.ts，且页面文件存在', () => {
    const appConfig = fs.readFileSync(path.join(BMINI_ROOT, 'src', 'app.config.ts'), 'utf8')
    // 解析口径唯一实现：主包 `pages` + `subPackages` 合成（issue #8979 拆包后，
    // 4 个管理页在分包里、字面量不再是 `'pages/admin/…'` ⇒ 不能再用裸文本包含判）。
    const appConfigPages = parseAppConfigPages(appConfig)
    const missing: string[] = []
    for (const surface of ADMIN_SURFACES) {
      if (!appConfigPages.includes(surface.route)) {
        missing.push(`${surface.key}: app.config 未登记 ${surface.route}（主包 pages 与 subPackages 都没有）`)
      }
      if (!fs.existsSync(path.join(BMINI_ROOT, surface.pageFile))) {
        missing.push(`${surface.key}: 页面文件不存在 ${surface.pageFile}`)
      }
      // route ↔ pageFile 必须指同一个文件（否则「登记的入口」和「被测的页面」是两处，判据会滑走）
      if (`src${surface.route}.tsx` !== surface.pageFile) {
        missing.push(`${surface.key}: route(${surface.route}) 与 pageFile(${surface.pageFile}) 不指向同一文件`)
      }
    }
    expect(missing).toEqual([])
  })

  it('判据 1·每个管理面的端点都能在后端 Controller 里解析出来（拒绝「凭印象写端点」）', () => {
    const unresolved: string[] = []
    for (const surface of ADMIN_SURFACES) {
      const controller = parseController(surface.controllerFile)
      if (findEndpoint(controller, surface.readEndpoint) === null) {
        unresolved.push(`${surface.key}: 读端点解析不到 ${describeEndpoint(surface.readEndpoint)}`)
      }
      if (surface.writeEndpoint && findEndpoint(controller, surface.writeEndpoint) === null) {
        unresolved.push(`${surface.key}: 写端点解析不到 ${describeEndpoint(surface.writeEndpoint)}`)
      }
    }
    expect(unresolved).toEqual([])
  })

  it('判据 2·平台能力面：射程内实测的 Taro API 集 == 声明集（双向，多一个少一个都红）', () => {
    const measured = Array.from(
      new Set(
        ADMIN_SURFACE_SCOPE_FILES.flatMap((rel) => taroApisInFile(path.join(BMINI_ROOT, rel))),
      ),
    ).sort()
    expect(measured).toEqual([...ADMIN_SURFACE_TARO_APIS].sort())
  })

  it('判据 3·命中 h5 清单的 API 必须登记缺口文案，且**用到它的文件**必须接线该台账', () => {
    const hazardousDeclared = ADMIN_SURFACE_TARO_APIS.filter((api) => hazardous.has(api))
    const unregistered = hazardousDeclared.filter(
      (api) => !(api in ADMIN_SURFACE_PLATFORM_GAP_HINTS),
    )
    expect(unregistered).toEqual([])

    // 「登记了」不够：**真的调用该 API 的文件**必须引用台账（否则用户看不到那段文案，
    // 台账就成了自我复制的历史文档）。判据刻意只取「有调用的文件」——
    // `src/utils/adminPermission.ts` 自己只声明不调用，故不入选 ⇒ 这条断言**不是恒真**。
    const usingFiles = ADMIN_SURFACE_SCOPE_FILES.filter((rel) =>
      taroApisInFile(path.join(BMINI_ROOT, rel)).some((api) => hazardous.has(api)),
    )
    const notWired = usingFiles.filter(
      (rel) =>
        !fs
          .readFileSync(path.join(BMINI_ROOT, rel), 'utf8')
          .includes('ADMIN_SURFACE_PLATFORM_GAP_HINTS'),
    )
    expect(notWired).toEqual([])
  })

  it('判据 3·缺口文案非空（占位条目即红）', () => {
    const empty = Object.entries(ADMIN_SURFACE_PLATFORM_GAP_HINTS)
      .filter(([, hint]) => String(hint).trim().length < 10)
      .map(([api]) => api)
    expect(empty).toEqual([])
  })

  it('判据 4·台账条目必须仍然活着（清单 ∩ 声明里已不存在 ⇒ 红；只许缩短）', () => {
    const live = new Set(ADMIN_SURFACE_TARO_APIS.filter((api) => hazardous.has(api)))
    const stale = Object.keys(ADMIN_SURFACE_PLATFORM_GAP_HINTS).filter((api) => !live.has(api))
    expect(stale).toEqual([])
  })

  it('判据 5·权限码台账 == 后端 @RequirePermission 注解（读写逐值）', () => {
    const mismatched: string[] = []
    for (const surface of ADMIN_SURFACES) {
      const controller = parseController(surface.controllerFile)
      const readCode = findEndpoint(controller, surface.readEndpoint)
      if (readCode !== surface.readPermission) {
        mismatched.push(
          `${surface.key}: 读码台账 ${surface.readPermission} ≠ 注解 ${readCode}（${describeEndpoint(surface.readEndpoint)}）`,
        )
      }
      if (surface.writeEndpoint) {
        const writeCode = findEndpoint(controller, surface.writeEndpoint)
        if (writeCode !== surface.writePermission) {
          mismatched.push(
            `${surface.key}: 写码台账 ${surface.writePermission} ≠ 注解 ${writeCode}（${describeEndpoint(surface.writeEndpoint)}）`,
          )
        }
      }
    }
    expect(mismatched).toEqual([])
  })

  it('判据 6·售后状态机与状态文案 == 后端 Java 字面量（逐值）', () => {
    const java = fs.readFileSync(path.join(REPO_ROOT, AFTER_SALES_SERVICE), 'utf8')
    expect(AFTER_SALES_STATUS_TRANSITIONS).toEqual(javaSetMap(java, 'STATUS_TRANSITIONS'))
    expect(AFTER_SALES_STATUS_LABELS).toEqual(javaStringMap(java, 'TICKET_STATUS_LABELS'))
  })

  it('判据 6b·售后工单类型文案 == 后端 TICKET_TYPE_LABELS（逐值，issue #10605 M10）', () => {
    const java = fs.readFileSync(path.join(REPO_ROOT, AFTER_SALES_SERVICE), 'utf8')
    expect(AFTER_SALES_TYPE_LABELS).toEqual(javaStringMap(java, 'TICKET_TYPE_LABELS'))
  })
})

/**
 * 判据 8（issue #6570）·**手机端菜单的服务端投影 ⇄ 端侧落地**（双向）
 *
 * 真值 = `backend/.../service/MobileSurfaces.java` 的 `ALL`（服务端按岗位投影、`/api/auth/me` 下发）。
 * 端侧（bmini）必须处处对得上 —— 否则「服务端说有一个面」而端侧点进去是空白 / 没人指向它：
 * ① 每个**有路由**的面 ⇒ 路由逐字出现在 `src/app.config.ts` 的 pages 里（没登记 = 空白页）；
 * ② 每个有路由的面 ⇒ 在入口台账 `src/utils/pageEntries.ts` 里登记过（谁是它的入口）；
 * ③ 导航面的读码 ⇒ 与端侧台账 `ADMIN_SURFACES[key].readPermission` 逐值相等（两份镜像同源）；
 * ④ **无路由的能力位必须接线**：`production-todos` 必须被「数据」页真的消费
 *    （登记而不接线 = 台账自我复制的历史文档，§28.2）。
 *
 * 红证（怎么让它单独变红）：给 Java 清单加一条 bmini 没登记的 `new Surface(...)` ⇒ ①/② 判红；
 * 把 `piecework` 的读码改一个字母 ⇒ ③ 判红。
 */
const MOBILE_SURFACES_JAVA =
  'backend/admin-api/src/main/java/com/migao/admin/service/MobileSurfaces.java'

interface MobileSurfaceRow {
  key: string
  title: string
  route: string | null
  code: string
}

/** 现取服务端清单（逐条 `new Surface("key", "标题", "路由"|null, "码")`） */
function parseMobileSurfacesCatalog(): MobileSurfaceRow[] {
  const text = fs.readFileSync(path.join(REPO_ROOT, MOBILE_SURFACES_JAVA), 'utf8')
  // 🔴 只取 `ALL` 段：同一文件里还有**底栏清单** `TABS`（issue #6574，
  // 它的判据在 `tests/merchant-tabbar.test.tsx` —— 两张清单各守各的三处同源）
  const block = text.split('public static final List<Surface> ALL = List.of(')[1]
  if (!block) throw new Error('拿不到 `ALL` 段（改结构了？判据不许静默跳过）')
  const body = block.split(');')[0]
  const rows: MobileSurfaceRow[] = []
  const re = /new Surface\("([^"]+)",\s*"([^"]+)",\s*(null|"[^"]*"),\s*"([^"]+)"\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(body))) {
    rows.push({
      key: match[1],
      title: match[2],
      route: match[3] === 'null' ? null : match[3].slice(1, -1),
      code: match[4],
    })
  }
  return rows
}

describe('判据 8·手机端菜单 = 服务端投影（issue #6570）', () => {
  const catalog = parseMobileSurfacesCatalog()

  it('清单现取到 5 项（反空跑：空集上「每项都在册」恒真）', () => {
    expect(catalog.map((row) => row.key)).toEqual([
      'pool',
      'inbound',
      'after-sales',
      'piecework',
      'production-todos',
    ])
  })

  it('有路由的面 ⇒ 逐字在 `app.config.ts` 的 pages 里 + 入口台账里登记过', () => {
    const appConfig = fs.readFileSync(path.join(BMINI_ROOT, 'src/app.config.ts'), 'utf8')
    const ledger = fs.readFileSync(path.join(BMINI_ROOT, 'src/utils/pageEntries.ts'), 'utf8')
    // 唯一解析口径（主包 pages + subPackages 合成）：拆包后分包页的绝对路由不在裸文本里
    const appConfigPages = parseAppConfigPages(appConfig)

    catalog
      .filter((row) => row.route)
      .forEach((row) => {
        expect({
          route: row.route,
          inAppConfig: appConfigPages.includes(row.route!),
        }).toEqual({ route: row.route, inAppConfig: true })
        expect({ route: row.route, inLedger: ledger.includes(`'${row.route}'`) }).toEqual({
          route: row.route,
          inLedger: true,
        })
      })
  })

  it('导航面的读码 == 端侧台账（两份镜像同源；改一处即红）', () => {
    catalog
      .filter((row) => row.route)
      .forEach((row) => {
        const surface = ADMIN_SURFACES.find((item) => item.key === row.key)
        expect({ key: row.key, code: surface?.readPermission }).toEqual({ key: row.key, code: row.code })
      })
  })

  it('无路由的能力位必须**接线**：「数据」页真的按它开关生产待办块', () => {
    const dashboard = fs.readFileSync(
      path.join(BMINI_ROOT, 'src/pages/dashboard/index/index.tsx'),
      'utf8',
    )
    const featureKeys = catalog.filter((row) => !row.route).map((row) => row.key)
    expect(featureKeys.length).toBeGreaterThan(0)
    featureKeys.forEach((key) => {
      expect({ key, consumed: dashboard.includes(`'${key}'`) }).toEqual({ key, consumed: true })
    })
  })
})
