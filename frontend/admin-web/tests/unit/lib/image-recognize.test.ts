// case_ids: API-004, PR-008, OR-008
/**
 * 图片识别**三端契约同步守卫**（issue #5321 包 1）。
 *
 * 病根（本包**实测**踩到一次）：前端 `lib/api.ts` 打的端点路径与 admin-api 控制器的
 * `@RequestMapping` 是**两份手抄的副本**，没有守卫 ⇒ 改一处忘一处，页面按钮**静默 404**
 * （构建绿、单测绿、tsc 绿 —— 没有任何东西会变红）。同一形态在仓库里已有先例与解法：
 * `frontend/admin-web/tests/unit/lib/craft-calc-formula-sync.test.ts`（#4527）——
 * 把「副本」变成「**有守卫的副本**」。
 *
 * 本文件锁两条链（都逐值读**真值源**源文件比对，任一侧漂移即红）：
 *
 * ```
 * ① admin-web  lib/api.ts                      '/api/admin/image-recognition'
 *    └─ admin-api ImageRecognitionController    @RequestMapping("/api/admin/image-recognition")
 *       └─ admin-api ImageRecognitionClient     /api/internal/vision/recognize
 *          └─ ai-agent app/api/internal.py      @router.post("/vision/recognize")
 *
 * ② 前端读的字段 key ⊂ 内核 TARGET_FIELDS 的 key
 *    （前端读一个内核根本不返回的 key = 那一格永远填不上，且不报错）
 * ```
 *
 * 红证：把任一侧的路径改一个字（或前端 `valueOf(fields,'name')` 写成内核没有的 key）⇒ 本文件红。
 */
import { describe, expect, it } from 'vitest'
import { SPEC_EN_TO_CN } from '@/lib/attribute-keys'
import { SPEC_ATTRIBUTE_GROUPS } from '@/lib/product-attribute-options'
import { declaredCellsOf } from '@/lib/declared-facts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** admin-web 根（vitest cwd）；仓库根 = 上溯两级 */
const WEB = process.cwd()
const REPO = resolve(WEB, '../..')

const read = (rel: string) => readFileSync(resolve(REPO, rel), 'utf-8')

const FRONT_API = 'frontend/admin-web/src/lib/api.ts'
const CONTROLLER = 'backend/admin-api/src/main/java/com/migao/admin/controller/ImageRecognitionController.java'
const CLIENT = 'backend/admin-api/src/main/java/com/migao/admin/service/ImageRecognitionClient.java'
const INTERNAL = 'backend/ai-agent-service/app/api/internal.py'
const TARGETS = 'backend/ai-agent-service/app/vision/targets.py'
const PREFILL = 'frontend/admin-web/src/lib/image-recognize.ts'

describe('图片识别 · 端点路径三端同步 (#5321)', () => {
  it('对外路径：admin-web 打的路径 === 控制器注册的路径', () => {
    const front = read(FRONT_API)
    const java = read(CONTROLLER)

    const frontHits = [...front.matchAll(/'(\/api\/admin\/[a-z-]+)'/g)].map((m) => m[1])
    const controllerPath = java.match(/@RequestMapping\("([^"]+)"\)/)?.[1]

    // 前端 api.ts 里唯一的这个新端点
    expect(frontHits).toContain('/api/admin/image-recognition')
    expect(controllerPath).toBe('/api/admin/image-recognition')
    // 两侧必须还能被机器读到同一个串（不是各自硬编码在注释里）
    expect(front).toContain(`'${controllerPath}'`)
  })

  it('控制器暴露的 POST 入口与前端调用面逐一对应（避免「前端打 /x、后端挂 /x/y」）', () => {
    const java = read(CONTROLLER)

    // 先剥掉注释再匹配（issue #6386）：类级 javadoc 里也会**提到** `{@code @PostMapping}`，
    // 不剥就会把「文本提及」误当成「声明」—— 实测 3 个命中里有 1 个是 javadoc。
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

    // 判别力自证：javadoc 里的提及必须被剥掉、真声明必须留下（否则本判据是空断言）
    expect(stripComments('/** 与 {@code @PostMapping} 同族 */\n@PostMapping\n@PostMapping("/interpret")')).toBe(
      '\n@PostMapping\n@PostMapping("/interpret")',
    )

    const mappings = [...stripComments(java).matchAll(/@(Post|Get|Put|Delete|Patch)Mapping\b(\([^)]*\))?/g)]
      .map((m) => `${m[1]}Mapping${m[2] ?? ''}`)
    // 现取两个端点（#6376 起）：类级 `@PostMapping`（recognize）+ `@PostMapping("/interpret")`。
    // 用**穷举**而不是 `toContain`：本判据要防的正是"多出一个没跟前端对齐的入口"。
    expect(mappings).toEqual(['PostMapping', 'PostMapping("/interpret")'])
  })

  it('对内路径：admin-api 客户端 === ai-agent 内部端点（含 /api 前缀）', () => {
    const java = read(CLIENT)
    const py = read(INTERNAL)

    const clientPath = java.match(/RECOGNIZE_PATH\s*=\s*"([^"]+)"/)?.[1]
    expect(clientPath).toBe('/api/internal/vision/recognize')
    // ai-agent 侧：router 以 prefix=/internal 挂载、main 再挂 /api ⇒ 源里写的是 /vision/recognize
    expect(py).toContain('@router.post("/vision/recognize")')
    expect(clientPath).toBe(`/api/internal${'/vision/recognize'}`)
  })
})

describe('图片识别 · 字段 key 契约同步 (#5321)', () => {
  /** 解析内核 TARGET_FIELDS 的 key（真值源；不 import Python，只读源） */
  function targetKeys(): Record<string, string[]> {
    const py = read(TARGETS)
    const out: Record<string, string[]> = {}
    for (const target of ['product', 'order']) {
      const block = py.match(new RegExp(`"${target}": \\(([\\s\\S]*?)\\n    \\),`))?.[1] || ''
      // ⚠️ `\s*` 不能省：字段是可以**折行**声明的（`TargetField(\n  "curtain_width", …`）——
      // 旧正则要求 `TargetField("key"` 同行 ⇒ 折行字段**静默漏收**（守卫绿、而少读的键看不见）
      const parsed = [...block.matchAll(/TargetField\(\s*"([a-z_]+)"/g)].map((m) => m[1])
      // 漏收必须**变红**，不许静默（同族：判据自己静默失效）
      const declared = [...block.matchAll(/TargetField\(/g)].length
      if (parsed.length !== declared) {
        throw new Error(
          `TARGET_FIELDS["${target}"] 解析漏收：声明 ${declared} 个 TargetField，只解析出 ${parsed.length} 个`,
        )
      }
      out[target] = parsed
    }
    return out
  }

  /**
   * 「前端声称要从**响应**里读」的 key —— **六种写法**都收。
   *
   * ⚠️ 这是本守卫的**扫描面**：新增一种读法而不补这里 ⇒ 那部分消费就是**盲区**
   * （守卫绿、而"读了一个内核不返回的 key"照样溜过去）。判别力由下面的
   * `扫描器对六种消费写法都有判别力` 逐条钉住（红证式自检）。
   */
  function consumedKeys(src: string): Set<string> {
    const consumed = new Set<string>()
    for (const m of src.matchAll(/(?:valueOf|pickField)\(fields,\s*'([a-z_]+)'\)/g)) consumed.add(m[1])
    for (const m of src.matchAll(/for \(const key of \[([^\]]+)\]/g)) {
      for (const k of m[1].matchAll(/'([a-z_]+)'/g)) consumed.add(k[1])
    }
    for (const m of src.matchAll(/fillBlank\('([a-z_]+)'/g)) consumed.add(m[1])
    for (const m of src.matchAll(/ORDER_DETAIL_KEYS\s*=\s*\[([^\]]+)\]/g)) {
      for (const k of m[1].matchAll(/'([a-z_]+)'/g)) consumed.add(k[1])
    }
    // ⑤ **常量引用式**消费（issue #5349）：按键走 `ORDER_DERIVATION_INPUT_KEYS` 的映射
    //    （`metersOf(fields, ORDER_DERIVATION_INPUT_KEYS.width)`）—— 前四种写法都看不见它。
    for (const m of src.matchAll(/ORDER_DERIVATION_INPUT_KEYS\s*=\s*\{([\s\S]*?)\n\}/g)) {
      for (const k of m[1].matchAll(/:\s*'([a-z_]+)'/g)) consumed.add(k[1])
    }
    // ⑥ **常量键集引用式**消费（issue #7528）：`for (const key of Object.keys(SPEC_EN_TO_CN))`
    //    —— 键集不写在调用点上，而是引用登记表；前五种写法都看不见它。
    if (/Object\.keys\(SPEC_EN_TO_CN\)/.test(src)) {
      for (const k of Object.keys(SPEC_EN_TO_CN)) consumed.add(k)
    }
    return consumed
  }

  it('扫描器对六种消费写法都有判别力（缺一种 ⇒ 那一种的消费是盲区）', () => {
    const samples: Array<[string, string]> = [
      ["const a = valueOf(fields, 'name')", 'name'],
      ["for (const key of ['material']) { void key }", 'material'],
      ["fillBlank('customer_name', 'customerName', current)", 'customer_name'],
      ["const ORDER_DETAIL_KEYS = ['items'] as const", 'items'],
      [
        "const ORDER_DERIVATION_INPUT_KEYS = {\n  width: 'curtain_width',\n} as const",
        'curtain_width',
      ],
      ['for (const key of Object.keys(SPEC_EN_TO_CN)) { void key }', 'material'],
    ]
    for (const [src, key] of samples) {
      expect({ src, hit: consumedKeys(src).has(key) }).toEqual({ src, hit: true })
    }
    // 不消费的源码不得凭空长出 key（否则守卫会被自己的文案喂绿）
    expect([...consumedKeys('const x = 1 // valueOf(fields, ) 说明文字')]).toEqual([])
  })

  it('内核两个 target 的字段表就是我们承诺的那两份（且两份不同 —— 不是一套字段两个页面填）', () => {
    const keys = targetKeys()
    expect(keys.product).toEqual([
      'name', 'color', 'material', 'craft', 'door_width', 'price',
      // 2026-10-05（issue #6362）：「商品描述」文案 —— 识别的**第 7 格**，
      // 落点是建品页既有富文本区（`description`），只允许由 `[生意管家解读]` 填值。
      'description',
    ])
    expect(keys.order).toEqual([
      'customer_name',
      'customer_phone',
      'customer_address',
      'items',
      'quantity',
      'curtain_width',
      'curtain_height',
      // 2026-09-29（issue #5794）：客户写明的**工艺要求**三格（打开方式 / 款式 / 加工项）——
      // 用户口径「根据图中客户要求来决定工艺规格和加工项选择了，**不能选错**」
      'open_count',
      'style',
      'processing_items',
      // 2026-12-15（issue #9688 D-4）：图上写明的整单备注
      'remark',
    ])
    const overlap = keys.product.filter((k) => keys.order.includes(k))
    expect(overlap).toEqual([])
  })

  it('前端读的每个 key 都在内核字段表或「商家填写」来源里（读一个不存在的 key = 那格永远填不上且不报错）', () => {
    const known = new Set(Object.values(targetKeys()).flat())
    const front = read(PREFILL)

    const consumed = consumedKeys(front)

    // 🔴 **第二来源**（issue #7528）：`[商家填写]` 的键由前端自己的解析器产出，内核字段表里没有。
    // 键集**从产出方现取**（不在这里再抄一份清单 —— 抄一份必然漂）：
    const declared = new Set(
      declaredCellsOf({
        skuCode: 'X',
        doorWidths: ['2.8'],
        colorRule: null,
        attributes: SPEC_ATTRIBUTE_GROUPS.map((group) => ({ key: group.key, value: '雪尼尔' })),
      }).map((cell) => cell.key),
    )
    // 登记表本身的自证：解析器能产出的键 = 货号 + 门幅 + 六个规格属性（多/少一个都要红）
    expect([...declared].sort()).toEqual([
      'craft', 'door_width', 'function', 'material', 'pattern', 'sku_code', 'style', 'weight',
    ])

    // 逐值钉住（不是"非空"）：少读一个键 / 多读一个键都要变红
    expect([...consumed].sort()).toEqual([
      'color', 'craft', 'curtain_height', 'curtain_width', 'customer_address',
      'customer_name', 'customer_phone', 'description', 'door_width', 'function',
      'items', 'material', 'name', 'open_count', 'pattern', 'processing_items',
      'quantity', 'remark', 'sku_code', 'style', 'weight',
    ])
    expect([...consumed].filter((k) => !known.has(k) && !declared.has(k))).toEqual([])
  })

  it('`[图片识别]` 标注串两端逐字一致（前端徽标文案 === 内核 FIELD_MARKER）', () => {
    const py = read('backend/ai-agent-service/app/vision/recognizer.py')
    const ts = read(PREFILL)
    const marker = py.match(/FIELD_MARKER\s*=\s*"([^"]+)"/)?.[1]
    expect(marker).toBe('[图片识别]')
    expect(ts).toContain(`RECOGNIZE_SOURCE_TAG = '${marker}'`)
  })
})