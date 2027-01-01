/**
 * 单据抬头（issue #10373）—— 纯类型 + 取值口径（无 React / 无请求依赖）。
 *
 * 一个抬头 = 企业名称 + 地址 + 电话；打印单据时默认用默认抬头，可在打印预览里切换。
 * 这里只放「怎么选」「怎么拆成纸面要印的两行」这类纯函数，页面 / 单据组件都不另写一份。
 */
export interface DocHeader {
  id: number
  companyName: string
  address?: string | null
  phone?: string | null
  isDefault: boolean
}

export interface DocHeaderInput {
  companyName: string
  address?: string
  phone?: string
  isDefault?: boolean
}

/** 默认抬头：优先 `isDefault`，没有标记时回落第一条（宁缺勿滥，不编值） */
export function defaultDocHeader(headers: readonly DocHeader[]): DocHeader | null {
  return headers.find((header) => header.isDefault) ?? headers[0] ?? null
}

/**
 * 按 id 选抬头；id 缺失 / 不在列表里 ⇒ 回落默认抬头。
 * 调用方会传「当前选中的 id」，而列表会在重读后变化（被删 / 换租户），因此必须回落而不是返回空。
 */
export function pickDocHeader(
  headers: readonly DocHeader[],
  id?: number | null
): DocHeader | null {
  if (id != null) {
    const hit = headers.find((header) => header.id === id)
    if (hit) return hit
  }
  return defaultDocHeader(headers)
}

/** 纸面附加行：地址 / 电话（缺值 ⇒ 空串，调用方整行不渲染；不编「未设置」） */
export function docHeaderMeta(header: DocHeader | null | undefined): {
  address: string
  phone: string
} {
  return {
    address: header?.address?.trim() ?? '',
    phone: header?.phone?.trim() ?? '',
  }
}

/** 水洗唛抬头选项里「客户定制 title」的占位 id（真实单据抬头 id 均为正数） */
export const CUSTOMER_TITLE_HEADER_ID = 0

export interface HeaderChoice {
  id: number
  label: string
  isDefault?: boolean
}

/**
 * 水洗唛（labels）的抬头选项（issue #11017）：**客户定制 title（若已配置，排第一且默认选中）
 * + 公司单据抬头列表**。未配置客户定制 title ⇒ 与其它单据一致（只有公司抬头，默认选中默认抬头）。
 */
export function washLabelHeaderOptions(
  headers: readonly DocHeader[],
  washLabelTitle?: string | null
): HeaderChoice[] {
  const title = washLabelTitle?.trim() ?? ''
  const companyChoices: HeaderChoice[] = headers.map((header) => ({
    id: header.id,
    label: header.companyName,
    isDefault: title === '' && header.isDefault,
  }))
  return title === ''
    ? companyChoices
    : [{ id: CUSTOMER_TITLE_HEADER_ID, label: title, isDefault: true }, ...companyChoices]
}

/** 水洗唛默认选中项：有客户定制 title ⇒ 它；否则默认单据抬头 */
export function defaultWashLabelHeaderId(
  headers: readonly DocHeader[],
  washLabelTitle?: string | null
): number | null {
  return (washLabelTitle?.trim() ?? '') !== ''
    ? CUSTOMER_TITLE_HEADER_ID
    : defaultDocHeader(headers)?.id ?? null
}
