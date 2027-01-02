// case_ids: AS-014, FN-006, OR-087
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 金额入口**小数位准入**的类级元守卫（issue #6221，铁律 8）。
 *
 * <h2>为什么需要它（只修一处 = 没修）</h2>
 * 本单的实例缺陷是「退款金额不校小数位」⇒ 写库静默归零。但**同一形态在别的金额入口照样成立**
 * —— `NUMERIC(·,2)` 列对所有调用方一视同仁地静默四舍五入。只修退款这一处，
 * 下一个人在「建单改价 / 收款 / 售后联动 / 入库单价 / 结算 / 发放 / 调账」上会**原样再犯一遍**，
 * 而没有任何东西会红。本守卫把「**凡写金额列的文件都必须在入口台账里登记**」变成机械判据。
 *
 * <h2>发现规则（自动，不靠人记）</h2>
 * <ol>
 *   <li><b>金额列 → setter</b>：从 {@code src/main/java/com/migao/admin/entity/*.java} 里
 *       {@code private BigDecimal <名含 amount/price/cost/fee/money>} 的字段**现取** setter 名
 *       （现取 15 个金额实体），再扫全仓 {@code src/main/java} 里这些 setter 的**调用点**
 *       （带实参，排除 `totals.setAmount()` 这类**取**名为 setAmount 的字段的形态）
 *       ⇒ 调用点所在文件必须在台账里。</li>
 *   <li><b>金额实体 → builder</b>：含金额字段的实体类的 {@code Xxx.builder()} 调用点同理
 *       （左侧加词边界，防 `InboundOrder.builder()` 被当成 `Order.builder()`）。</li>
 * </ol>
 * ⇒ 新加一个金额列、或在未登记的文件里写一笔金额 ⇒ **当场红并具名**（判据 7）。现取读数：
 * **19 个文件 / 39 处写面**（本包落库时）。
 *
 * <h2>台账四态（每条 = 文件 :: 符号）</h2>
 * <ul>
 *   <li>{@code GATED} —— 该写面在落库前过 {@code MoneyScale.requireTwoDecimals}（判据 9 核文本）；</li>
 *   <li>{@code EQUIVALENT_GATED} —— 该文件已有等价准入
 *       （{@code setScale(2, RoundingMode.UNNECESSARY)}，判据 9' 核文本）；</li>
 *   <li>{@code NO_NEW_INPUT_SOURCE} —— **无准入但不引入新的超精度输入源**：值来自库列回读、
 *       上游已准入值、代码常量，或该写面是同一笔金额的台账/版本/派生化（必须写理由，
 *       并指向它的**根条目**，防「同一笔钱的两次写被记成两个缺口」）；</li>
 *   <li>{@code DEBT} —— **外部输入直接落库**且无小数位准入，登记为债务，必须带 issue 号，
 *       且**只许缩短**（判据 10/11/13：条数现取 ≤ 冻结上限）。</li>
 * </ul>
 *
 * <h2>红证（判别力自证，判据 6~12 在内存里各注入一种坏形态）</h2>
 * 未登记写面 / 台账条目空转（写面被删/改名）/ 声称 GATED 但文件里没有判据文本 /
 * 债务不带 issue 号 / 豁免不带理由 / 债务条数超过冻结上限 / 扫描面为空（空跑）⇒ 各自判红；
 * 同一夹具不注入 ⇒ 不报（判据 6，反向对照）。
 *
 * <h2>边界（如实登记，§19.1）</h2>
 * <ul>
 *   <li>射程 = **实体 setter 调用点 + 金额实体 builder 调用点**。不覆盖：直接拼 SQL 的金额写面
 *       （{@code UpdateWrapper.setSql("... amount = ...")} —— 订单退款本身就是走它写的）、
 *       非实体 POJO 的金额字段、前端 / ai-agent / mini-app。</li>
 *   <li>「只许缩短」的机械半边 = {@code DEBT 条数 ≤ 冻结上限}；**判不了**「有人把冻结上限改大」
 *       —— 那落在 diff 评审里（与本仓既有台账同族边界）。</li>
 *   <li>本守卫**不跑**被它点名的那些测试（否则等于把全量套件再跑一遍）；
 *       判「这段代码真的会执行」也判不了 —— 结构面（调用点在不在、文本在不在）是它保证的全部。</li>
 *   <li>「外部输入 vs 派生化」的归类是**人读 + 代码注释**的判定，不是机械推断 ⇒ 每条 NO_NEW_INPUT_SOURCE
 *       都写了理由，评审可逐条质疑（这是本守卫最软的一环，如实登记）。</li>
 * </ul>
 */
@DisplayName("金额入口小数位准入 · 类级元守卫（issue #6221）")
class MoneyEntryPrecisionMetaGuardTest {

    /** 主源码根（相对 admin-api 模块目录 —— mvn 的工作目录）。 */
    private static final Path MAIN_ROOT = Paths.get("src/main/java");

    /** 金额准入判据的文本锚（不写行号：行号会漂移）。 */
    private static final String GATE_MARKER = "MoneyScale.requireTwoDecimals";
    /** 既有等价准入的文本锚（本仓既有范式，见 ProductionOperationPositionCommandService）。 */
    private static final String EQUIVALENT_MARKER = "RoundingMode.UNNECESSARY";

    /**
     * 债务台账的**冻结上限**（只许缩短）：现取读数（判据 13 现场复核）。
     *
     * <p>#6221 落库时 = **17**（只修了退款一处）；#6228 把其余 16 处入口逐个补上 MoneyScale 准入、
     * 1 处（{@code InboundOrder.builder()}，落的是常量 ZERO）改判为「不引入新输入源」⇒ **现取 = 0**。
     * 🔴 将来**只许改小**（已到底，即**不许再出现 DEBT**）；改大 = 把新缺口塞进豁免
     * （评审可见，判据 11 会给出具名读数）。</p>
     */
    private static final int FROZEN_DEBT_BASELINE = 0;

    /** 金额字段的识别规则（实体里现取，不硬编码字段清单）。 */
    private static final Pattern MONEY_FIELD = Pattern.compile(
            "^\\s*private\\s+BigDecimal\\s+(\\w*(?:[Aa]mount|[Pp]rice|[Cc]ost|[Ff]ee|[Mm]oney)\\w*)\\s*;",
            Pattern.MULTILINE);

    // ════════════════════════════ 台账（本包逐处读数）════════════════════════════

    /** 准入形态。 */
    enum Admission {
        /** 落库前过 {@code MoneyScale.requireTwoDecimals}（本包新增的单点准入）。 */
        GATED,
        /** 已有等价准入（{@code setScale(2, RoundingMode.UNNECESSARY)}）。 */
        EQUIVALENT_GATED,
        /** 无准入但**不引入新的超精度输入源**（库列回读 / 上游已准入 / 代码常量 / 同一笔钱的台账）。 */
        NO_NEW_INPUT_SOURCE,
        /** **外部输入直接落库**且无小数位准入 —— 债务，须带 issue 号，只许缩短。 */
        DEBT
    }

    /** 台账条目：文件 :: 符号 ⇒ 读数。 */
    record Site(String file, String symbol, Admission admission, String note) {
    }

    private static Site site(String file, String symbol, Admission admission, String note) {
        return new Site(file, symbol, admission, note);
    }

    /**
     * **入口台账**（全仓金额入口扫描读数，19 个文件 / 39 处）。
     *
     * <p>读法：`<文件>` 里出现 `<符号>` 写面 ⇒ 该条给出**是否有小数位准入**。</p>
     *
     * <p>沿革：#6221 落库时 17 条 DEBT（只修了退款一处）；**#6228 把其余入口逐个补上准入**
     * （16 条 → {@code GATED}、1 条 {@code InboundOrder.builder()} 改判为不引入新输入源）⇒
     * **现取 DEBT = 0**。台账**只许缩短**：此后任何金额写面若未过 {@code MoneyScale} 且要进台账，
     * 只能进 DEBT，而 DEBT 上限已是 0 ⇒ **当场红**（判据 11 / 13）。</p>
     */
    private static List<Site> registry() {
        return List.of(
                // ── ① 本包修复的入口（GATED）──────────────────────────────────────
                site("com/migao/admin/service/OrderLifecycleService.java", "setRefundAmount", Admission.GATED,
                        "退款（issue #6221）：refund_amount 落库前过 MoneyScale.requireTwoDecimalsOrNull；"
                                + "issue #8191（P2-1d）随 refundOrder 从 OrderService 搬到本文件，准入形态仍是 GATED"),
                site("com/migao/admin/service/OrderFeeSupport.java", "FinanceTransaction.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "收款/退款流水：金额 = 订单实收（actualAmount 兜底 totalAmount，库列 numeric(12,2)）"
                                + "或取消退款 = 实收 − 已退（两个已准入值之差，≤2 位小数不产生新精度）⇒ 不引入新输入源；"
                                + "issue #8191（P2-1c）随 recordFinanceTransaction 从 OrderService 搬到本文件"
                                + "（台账同步：从 GATED 改判 NO_NEW_INPUT_SOURCE —— 该写面**从来**不自己做准入，"
                                + "原先满足 GATE-TEXT 只因同文件恰好有别处的 MoneyScale；根条目 = "
                                + "OrderService.java :: setRefundAmount 仍为 GATED）"),

                // ── ② 已有等价准入（EQUIVALENT_GATED，本仓既有范式）────────────────
                site("com/migao/admin/service/ProductionOperationPositionCommandService.java", "setUnitPrice",
                        Admission.EQUIVALENT_GATED,
                        "部位计件单价走 price() 的 setScale(2, RoundingMode.UNNECESSARY)（填 6.005 直接抛）"),
                site("com/migao/admin/service/ProductionRouteConditionService.java",
                        "ProductionOption.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "P2a 特殊选项对客价是旧 route rules.customer_unit_price 的库列回读/拆出（NUMERIC(12,2)），"
                                + "不新增输入源；NULL 仍为未定价"),
                site("com/migao/admin/service/ProductionRouteConditionService.java",
                        "ProductionRouteRule.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "P2a legacyRules 兼容投影：customer_unit_price 取新特殊选项表的已拆出价（库列回读），"
                                + "不引入新输入源"),
                site("com/migao/admin/service/ProductionOptionCatalogService.java",
                        "ProductionOption.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "issue #10393：开租补齐内置目录只写 customerUnitPrice(null)（未定价占位，不引入新输入源）；"
                                + "外部对客价写面 = 同文件 setCustomerUnitPrice（GATED）"),
                site("com/migao/admin/service/ProductionOptionCatalogService.java", "setCustomerUnitPrice",
                        Admission.GATED,
                        "issue #10393：配置面板对客价经 optionalPrice 的 MoneyScale.requireTwoDecimalsOrNull"
                                + "（≥ 0、最多两位小数，空 = 未定价）后才落库；规则镜像写回用同一个已准入值"),
                site("com/migao/admin/service/ProductionOptionCatalogService.java", "ProductionRouteRule.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "issue #10507：开租补绑带风格路由规则只写 operation / status，customerUnitPrice 保持 null，"
                                + "不引入金额输入源"),
                site("com/migao/admin/service/ProductionOptionCatalogService.java", "setAutoFeeUnitPrice",
                        Admission.GATED,
                        "issue #10507：自动加工费单价经 optionalMoney 的 MoneyScale.requireTwoDecimalsOrNull"
                                + " 后才落库（≥ 0、最多两位小数）"),
                site("com/migao/admin/service/ProductionOptionRuleSupport.java", "setAutoFeeUnitPrice",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "issue #10839：fee_rule 镜像写回的自动加工费单价来自 OrderAddonRuleSchema.validateFeeRule"
                                + "（MoneyScale.requireTwoDecimalsOrNull）已准入值，不新增输入源"),
                // issue #10181：工序定义真值源 —— 单价入口在 parsePrice() 走
                // setScale(2, RoundingMode.UNNECESSARY)（外部输入超两位直接 422）；其余 builder/setter
                // 写入的值是定义/库列已准入值或 0 常量（版本账与旧镜像均派生化，不引入新输入源）。
                site("com/migao/admin/service/ProductionOperationDefinitionService.java", "setUnitPrice",
                        Admission.EQUIVALENT_GATED,
                        "改价入口 parsePrice() 用 setScale(2, RoundingMode.UNNECESSARY)；NULL 表示未定价"),
                site("com/migao/admin/service/ProductionOperationDefinitionService.java",
                        "ProductionOperationDefinition.builder()", Admission.EQUIVALENT_GATED,
                        "定义行单价来自 parsePrice() 或旧矩阵/旧工序库列回读；同文件已有等价准入"),
                site("com/migao/admin/service/ProductionOperationDefinitionService.java",
                        "ProductionOperationDefinitionVersion.builder()", Admission.EQUIVALENT_GATED,
                        "版本行单价 = 定义行已准入单价（同一笔价，派生化）"),
                site("com/migao/admin/service/ProductionOperationDefinitionService.java",
                        "ProductionOperationPosition.builder()", Admission.EQUIVALENT_GATED,
                        "10 键投影行单价 = 定义行已准入单价（同一笔价，派生化）"),
                site("com/migao/admin/service/ProductionOperationDefinitionService.java",
                        "ProductionOperation.builder()", Admission.EQUIVALENT_GATED,
                        "旧执行兼容镜像单价 = 定义行已准入单价；未定价写 0 只是旧 NOT NULL 兼容列，不参与取价"),
                site("com/migao/admin/service/ProductionRoutingCommandService.java", "ProductionRouteRule.builder()",
                        Admission.EQUIVALENT_GATED,
                        "特殊选项对客单价经 optionalCustomerPrice 的 setScale(2, UNNECESSARY) 准入"),

                site("com/migao/admin/service/ProductionOperationPositionCommandService.java",
                        "ProductionOperationPosition.builder()",
                        Admission.EQUIVALENT_GATED,
                        "补价目行（issue #9845）：unit_price 只来自 price() 的准入解析 —— "
                                + "setScale(2, RoundingMode.UNNECESSARY)（超两位直接 422，不静默四舍五入），"
                                + "与本文件既有的 setUnitPrice 同一范式；写面只有这一处"),
                site("com/migao/admin/service/ReceiptAllocationService.java", "setAmount", Admission.GATED,
                        "客户收款核销（issue #7370 段 3）：核销金额落库前过 MoneyScale.requireTwoDecimalsOrNull"
                                + "（超精度输入直接拒，不静默四舍五入）"),
                site("com/migao/admin/service/OrderPricingService.java", "setUnitPrice", Admission.GATED,
                        "下单服务端定价（issue #7375 段 2）：改写单价的值来自 PriceResolution（纯函数内已 setScale(2)"
                                + " 两位小数）⇒ 落库前不缺准入；此处登记的是「写面只有一个、且值只从解析结果来」"),
                site("com/migao/admin/service/ApprovalService.java", "Approval.builder()", Admission.GATED,
                        "具名审批（issue #7374 段 1）：审批金额入库前过 MoneyScale.requireTwoDecimalsOrNull"
                                + "（「批了多少钱」是凭据，超精度直接拒，不静默四舍五入）"),
                site("com/migao/admin/service/StockTransferService.java", "StockTransferItem.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "调拨明细（issue #7373 段 1）：成本是 **stock_batches.unit_cost 的库列回读搬运**，"
                                + "该列是 NUMERIC(12,4)（元/米 四位小数）⇒ **不套 2 位准入**（套了会把合法进价 12.3456 判成超精度）；"
                                + "调拨不重算成本、不引入新的超精度输入源"),
                site("com/migao/admin/service/StocktakeService.java", "StocktakeItem.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "盘点明细（issue #7373 段 2）：`unit_cost` 是 **stock_batches.unit_cost 的库列回读搬运**"
                                + "（NUMERIC(12,4) 元/米），不套 2 位准入；盘点只改数量、不动成本"),
                site("com/migao/admin/service/SupplierPaymentService.java", "SupplierPayment.builder()",
                        Admission.GATED,
                        "供应商付款金额（issue #7369 段 3-B）：落库前过 "
                        + "MoneyScale.requireTwoDecimalsOrNull(amount, \"付款金额\")"),
                site("com/migao/admin/service/SupplierPaymentService.java",
                        "SupplierPaymentAllocation.builder()", Admission.GATED,
                        "付款冲抵金额（issue #7369 段 3-B）：逐行落库前过 "
                        + "MoneyScale.requireTwoDecimalsOrNull(part, \"冲抵金额\")"),

                site("com/migao/admin/service/PurchaseOrderService.java", "PurchaseOrder.builder()",
                        Admission.GATED,
                        "采购单总额（issue #7369 段 4）：逐行 amount 由已准入的 unitPrice × 数量算得并 setScale(2)，"
                        + "总额再 setScale(4)"),
                site("com/migao/admin/service/PurchaseOrderService.java", "PurchaseOrderItem.builder()",
                        Admission.GATED,
                        "采购明细单价/金额（issue #7369 段 4）：单价落库前过 "
                        + "MoneyScale.requireTwoDecimalsOrNull(price, \"采购单价\")，金额由它算出"),
                site("com/migao/admin/service/PurchaseOrderService.java", "setUnitCost", Admission.NO_NEW_INPUT_SOURCE,
                        "采购单收货自动生成入库单（issue #10743）：unitCost 取采购明细已准入的 unitPrice"
                                + "（建单时过 MoneyScale.requireTwoDecimalsOrNull），0 转 null（不记单价）；"
                                + "入库单建单 validateRequest 再次过 MoneyScale"),

                // ── ③ #6228 补齐的金额入口（GATED：落库前复用 MoneyScale 单点准入）────
                site("com/migao/admin/service/AfterSalesTicketService.java", "setRefundAmount", Admission.GATED,
                        "建单入口 createTicket 开头过 MoneyScale：工单 refund_amount 列 NUMERIC(10,2)；"
                                + "完结联动的 applied 由该已准入值派化"),
                site("com/migao/admin/service/AgentBatchService.java", "setBasePrice", Admission.GATED,
                        "apply() 落字段前过 MoneyScale（批次值来自外部表格输入）"),
                site("com/migao/admin/service/FinanceService.java", "FinanceTransaction.builder()", Admission.GATED,
                        "createTransaction 与 recordRefund 两条入口各自过 MoneyScale（流水列 NUMERIC(12,2)）"),
                site("com/migao/admin/service/FinanceStatementService.java", "FinanceStatementLine.builder()", Admission.GATED,
                        "账单流水金额来自图片识别/人工确认，导入草稿前过 MoneyScale（流水列 NUMERIC(12,2)）"),
                site("com/migao/admin/service/InboundOrderService.java", "setUnitCost", Admission.GATED,
                        "建单请求行的 unitCost（DTO 写面）在 validateRequest 过 MoneyScale（先于任何写）"),
                site("com/migao/admin/service/InboundOrderService.java", "InboundOrderItem.builder()", Admission.GATED,
                        "行金额 = 数量×单价（\"积\"）在建单**校验阶段** validateRequest 过 MoneyScale"
                                + "（先于任何写）"),
                // 成品仓 / 出库单（V196，issue #7750）：**不带金额语义** —— 成品入库单的行金额与
                // 总额均留 NULL（成本口径缺失，宁缺不造 0）；出库单的单价/金额值来自
                // `product_skus` 售价列**回读**（无外部输入），且页面只做展示、不参与记账。
                site("com/migao/admin/service/FinishedGoodsService.java", "InboundOrderItem.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "成品入库明细原型（套×部位，V197/#7762）：只写数量 1 / 单位 set，金额与单价留 NULL"),
                site("com/migao/admin/service/OutboundOrderService.java", "OutboundOrder.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "出库单总额留 NULL / 由行金额求和（行金额值 = SKU 售价列回读，无外部输入）"),
                site("com/migao/admin/service/OutboundOrderService.java", "OutboundOrderItem.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "出库行单价/金额 = `product_skus` 售价列回读（不是请求输入；前端不可改价）"),
                site("com/migao/admin/service/OutboundOrderService.java", "setAmount",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "同一笔行金额的落库（根条目 = 本文件的 OutboundOrderItem.builder()）"),
                site("com/migao/admin/service/OutboundOrderService.java", "setTotalAmount",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "出库单总额 = Σ 已从 SKU 售价列派化的行金额（根条目同上）"),
                site("com/migao/admin/service/OutboundOrderService.java", "setUnitCost",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "出库不携带成本口径：留 NULL（不写 0，成本未知就是未知）"),
                site("com/migao/admin/service/OpeningRegisterImportService.java", "setUnitCost", Admission.GATED,
                        "Excel 行单价写入报告行前过 MoneyScale（外部表格输入）"),
                site("com/migao/admin/service/OrderCreationService.java", "setDiscountAmount", Admission.GATED,
                        "建单/改单过 MoneyScale（请求优惠）；issue #8191（P2-1b）随 createOrder 从 OrderService 搬到本文件"
                                + "（准入形态不变，仍是 GATED）"),
                site("com/migao/admin/service/OrderCreationService.java", "setTotalAmount", Admission.GATED,
                        "订单总额（服务端 Σ(单价×数量)+行加工费）在 computeItemsTotal 之后过 MoneyScale；"
                                + "issue #8191（P2-1b）随 createOrder 从 OrderService 搬到本文件（准入形态不变）"),
                site("com/migao/admin/service/OrderSharedParts.java", "setUnitPrice", Admission.GATED,
                        "明细单价在 assertItemAmountsValid（建单/改单唯一共享闸门）过 MoneyScale；"
                                + "issue #8681（P2-1e 第九批）随共享部件族从 OrderService 搬到本文件"
                                + "（准入形态不变，仍是 GATED）"),
                site("com/migao/admin/service/OrderEntityWriteService.java", "setUnitPrice", Admission.GATED,
                        "改单请求明细 → 建单行类型（toCreateItems）：单价原样搬运，准入仍由"
                                + " assertItemAmountsValid（建单/改单唯一共享闸门，唯一实现点留在门面）执行；"
                                + "issue #8681（P2-1e 第七批）随 updatePendingOrderContent 从 OrderService 搬到本文件"
                                + "（准入形态不变，仍是 GATED）"),
                site("com/migao/admin/service/ProcessingFeeCombinationCommandService.java", "setUnitPrice",
                        Admission.GATED,
                        "requiredPrice（create/update 的收集式校验）与 upsertFromOrderOverride 两处过 MoneyScale"),
                site("com/migao/admin/service/ProcessingFeeCombinationCommandService.java",
                        "ProcessingFeeCombination.builder()", Admission.GATED,
                        "同上：两条入口的单价都已过准入后才进 builder"),
                site("com/migao/admin/service/ProductService.java", "setBasePrice", Admission.GATED,
                        "saveColorsAndSkus 收口 + updateProduct 仅改价分支 + Excel 导入 upsertImportedProduct 三处过 MoneyScale"),
                site("com/migao/admin/service/ProductService.java", "setPrice", Admission.GATED,
                        "saveColorsAndSkus（建品/改品/导入/Agent 唯一收口）+ updateSkuPrice / updateSkuPriceById 过 MoneyScale"),
                site("com/migao/admin/service/ProductionOperationCommandService.java", "setUnitPrice", Admission.GATED,
                        "create / update 两条入口在 insert 前过 MoneyScale（本包**只加金额准入**，不动并发/版本逻辑）"),
                site("com/migao/admin/service/ProductionOperationCommandService.java", "ProductionOperation.builder()",
                        Admission.GATED,
                        "同上：单价已过准入后才进 builder"),
                site("com/migao/admin/service/WorkerInboundService.java", "setUnitCost", Admission.GATED,
                        "工人面请求 → 建单请求时过 MoneyScale（工人输入）"),

                site("com/migao/admin/service/PieceworkSettlementService.java", "PieceworkSettlement.builder()",
                        Admission.GATED,
                        "计件结算单金额（issue #5653）：逐值取自 piecework/summary 的按人读数，落库前过 "
                                + "MoneyScale.requireTwoDecimalsOrNull —— 凭证列 NUMERIC(14,2)，"
                                + "而本单的判据是「与报表读数逐值一致」，静默四舍五入会直接破坏它"),

                // ── ④ 无准入但**不引入新的超精度输入源**（逐条给理由）──────────────
                // issue #7257 / #7711：建档写面收口到 CustomerProfileWriter#candidate 之后，
                // 全仓**唯一**的 `CustomerProfile.builder()` 就只剩这一处（CustomerService 的三处
                // 建档入口已全部改走身份收敛服务 ⇒ 不再各自拼 builder）。
                // 它不是新增的金额输入源：candidate() 只写入 totalConsumption = BigDecimal.ZERO
                // （常量占位，真实累计值由订单退款/消费聚合写回）。
                site("com/migao/admin/service/CustomerProfileWriter.java", "CustomerProfile.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "建档种子（issue #7257）：totalConsumption 恒为代码常量 ZERO，真实累计值由订单聚合写回"),
                site("com/migao/admin/service/InboundOrderService.java", "StockBatch.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "同一入库请求的 unitCost/amount 落到批次（根条目 = 本文件的 InboundOrderItem.builder()）"),
                site("com/migao/admin/service/InboundOrderService.java", "InboundOrder.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "该 builder 落的总额是**代码常量 ZERO**（草稿建单时先写 0，行落库后再累加写回）；"
                                + "总额的真实写面 = 同文件的 setTotalAmount，其值 = Σ 已过 amountOf() 准入的行金额"
                                + "（根条目 = 本文件的 InboundOrderItem.builder()）"),
                site("com/migao/admin/service/InboundOrderService.java", "setTotalAmount", Admission.NO_NEW_INPUT_SOURCE,
                        "入库单主表总额 = Σ 行金额，而每条行金额已在唯一积计算点 amountOf() 过 MoneyScale "
                                + "（≤2 位小数之和精确，不引入新精度；根条目 = 本文件的 InboundOrderItem.builder()）"),
                site("com/migao/admin/service/OrderQueryService.java", "setAmount", Admission.NO_NEW_INPUT_SOURCE,
                        "订单明细内的响应 DTO（读面回显 unitPrice×quantity），不落库；"
                                + "issue #8191（P2-1a）随 convertToItemResponse 从 OrderService 搬到本文件（台账同步，准入口径不变）"),
                site("com/migao/admin/service/OrderQueryService.java", "setActualAmount", Admission.NO_NEW_INPUT_SOURCE,
                        "订单列表响应 DTO 的回显（actualAmount 缺省时取 totalAmount），不落库；"
                                + "根条目 = OrderService.java :: setActualAmount（建单/改单的库写入面准入不变）"),
                site("com/migao/admin/service/OrderCreationService.java", "setActualAmount", Admission.NO_NEW_INPUT_SOURCE,
                        "建单/改单时的订单主表回显组装（金额已在唯一积计算点算好），不引入新输入源；"
                                + "issue #8191（P2-1b）随 createOrder 从 OrderService 搬到本文件（台账同步，准入口径不变）；"
                                + "根条目 = OrderService.java :: setActualAmount"),
                site("com/migao/admin/service/ProcessingFeeCombinationCommandService.java",
                        "ProcessingFeeCombinationVersion.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "改价版本台账：记录的是同一笔已写入的 unit_price（根条目 = 本文件的 setUnitPrice）"),
                site("com/migao/admin/service/ProductionInstanceRepricingService.java",
                        "ProductionInstanceRepricingLog.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "补价台账：值来自计件价矩阵库列（currentMatrixPrices 读回值）"),
                site("com/migao/admin/service/ProductionOperationCommandService.java",
                        "ProductionOperationPosition.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "新增部位行的 fallback 价取自工序库既有单价（库列回读值）"),
                site("com/migao/admin/service/ProductionOperationCommandService.java",
                        "ProductionOperationPriceVersion.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "计件改价版本台账：记录同一笔 unit_price（根条目 = 本文件的 setUnitPrice）"),
                site("com/migao/admin/service/ProductionOperationPositionCommandService.java",
                        "ProductionOperationPositionPriceVersion.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "部位改价版本台账：记录同一笔已过 UNNECESSARY 准入的 unit_price"),
                site("com/migao/admin/service/ProductionSeedTemplateService.java", "ProductionOperation.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "开租播种的计件单价是**代码内常量**，没有外部输入面"),
                site("com/migao/admin/service/ProductionSeedTemplateService.java",
                        "ProductionOperationPosition.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "开租播种的部位单价同上（代码内常量）"),
                site("com/migao/admin/service/ProductionSeedTemplateService.java",
                        "ProductionOperationPriceVersion.builder()", Admission.NO_NEW_INPUT_SOURCE,
                        "开租播种的改价版本台账同上（代码内常量）"),
                site("com/migao/admin/service/ProductionSeedTemplateService.java", "ProductionRouteRule.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "开租播种的特殊选项对客单价同上（代码内常量）"),
                site("com/migao/admin/service/ProductionService.java", "ProcessingPositionOperation.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "实例化部位工序时拷的是路线/工序库既有单价（库列回读值）"),
                site("com/migao/admin/service/ProductionService.java", "ProductionWorkLog.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "报工台账的单价快照取自工序库（库列回读值），用于计件工资计算"),
                site("com/migao/admin/service/ProductionProgressService.java", "ProductionWorkLog.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "占工移交的新流水单价快照逐值复制自原流水（库列回读值），不引入新的金额输入源"),
                site("com/migao/admin/service/ProductionReworkService.java", "ProductionWorkLog.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "carry 返工的展示流水（work_type=rework、qualified=0、不带单价）不计件，不引入金额输入源"),
                site("com/migao/admin/service/RemnantService.java", "FabricRemnant.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "余料成本（recoveredUnitCost/recoveredAmount）取自批次库列回读值"),
                site("com/migao/admin/service/StockBatchConsumptionService.java", "StockBatchConsumption.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "批次消耗台账的 unitCost 取自批次库列回读值"),
                site("com/migao/admin/service/StockBatchConsumptionLinkService.java", "StockBatchConsumption.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "报工撤销回冲行的 unitCost 复制原批次消耗行（批次库列回读值），不引入新的金额输入源"),
                site("com/migao/admin/service/FullRollStockService.java", "StockBatchConsumption.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "整卷扫码出库的 unitCost 取自批次库列回读值，不引入新的金额输入源"),
                site("com/migao/admin/service/StockBatchClosureService.java", "StockBatchClosure.builder()",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "批次损耗结清快照的 unitCost 取自批次库列回读值（V277 / issue #10745；不引入新的金额输入源）"),
                site("com/migao/admin/support/fieldtruth/CustomerProfileTruthMask.java", "setTotalRefundAmount",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "PII 脱敏：把金额置 null，不产生任何金额值"),
                // ── 迁移助手（issue #9761）：历史订单金额来自外部 Excel，落库前逐项准入 ──
                site("com/migao/admin/service/OrderImportService.java", "setUnitPrice", Admission.GATED,
                        "历史订单明细单价（外部 Excel 输入）：parseUnitPrice 落库前过 "
                                + "MoneyScale.requireTwoDecimalsOrNull（超 2 位小数直接拒绝，不静默四舍五入）"),
                site("com/migao/admin/service/OrderImportService.java", "setTotalAmount", Admission.GATED,
                        "历史订单总额 = Σ 已准入小计，在 resolveGroups 里再过 "
                                + "MoneyScale.requireTwoDecimalsOrNull（\"积\" 也可能超精度）"),
                site("com/migao/admin/service/OrderImportService.java", "setActualAmount", Admission.GATED,
                        "历史订单实收 = 总额（同一已准入值，不引入新精度）"),
                site("com/migao/admin/service/OrderImportService.java", "setDiscountAmount",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "历史订单恒写 BigDecimal.ZERO（代码常量；本期不迁移优惠）"),
                site("com/migao/admin/service/OrderImportService.java", "setRefundAmount",
                        Admission.NO_NEW_INPUT_SOURCE,
                        "历史订单恒写 BigDecimal.ZERO（代码常量；本期不迁移退款）")
        );
    }

    // ════════════════════════════ 判据 0~5（真实树）════════════════════════════

    @Test
    @DisplayName("判据 0~5：全仓金额入口台账双向对齐（未登记即红 / 台账不许空转 / 准入文本在 / 债务只许缩短）")
    void everyMoneyEntryIsRegisteredAndBacked() throws IOException {
        Map<String, Set<String>> discovered = discover(MAIN_ROOT);
        Map<String, String> texts = fileTexts(MAIN_ROOT, discovered.keySet());
        List<String> violations = validate(discovered, registry(), texts);

        long sites = discovered.values().stream().mapToLong(Set::size).sum();
        System.out.println("[#6221 元守卫] 现取：文件 " + discovered.size() + " 个 / 写面 " + sites
                + " 处；DEBT 现取 = " + registry().stream().filter(s -> s.admission() == Admission.DEBT).count()
                + "（冻结上限 " + FROZEN_DEBT_BASELINE + "）");
        discovered.forEach((f, symbols) -> System.out.println("[#6221 元守卫]   " + f + " ⇒ " + symbols));

        assertThat(violations)
                .as("金额入口台账有 %d 条违规（未登记 / 空转 / 缺准入文本 / 债务增长）", violations.size())
                .isEmpty();
    }

    @Test
    @DisplayName("判据 0'：扫描面非空（扫不到 = 空跑，必须红）")
    void scanSurfaceIsNotEmpty() throws IOException {
        assertThat(discover(MAIN_ROOT)).as("发现规则扫不到任何金额写面 ⇒ 守卫会静默空跑").isNotEmpty();
    }

    // ════════════════════════════ 判据 6~13：判别力自证（内存注入）════════════════════

    /** 干净夹具：一条 GATED + 一条豁免（**无 DEBT** —— 冻结上限已到 0，夹具里留 DEBT 会自证假红）。 */
    private static Map<String, Set<String>> cleanDiscovered() {
        Map<String, Set<String>> d = new TreeMap<>();
        d.put("A.java", new TreeSet<>(Set.of("setRefundAmount")));
        d.put("B.java", new TreeSet<>(Set.of("setUnitPrice")));
        return d;
    }

    private static List<Site> cleanRegistry() {
        return List.of(
                site("A.java", "setRefundAmount", Admission.GATED, "过 MoneyScale"),
                site("B.java", "setUnitPrice", Admission.NO_NEW_INPUT_SOURCE, "库列回读值，不引入新的外部精度"));
    }

    private static Map<String, String> cleanTexts() {
        Map<String, String> t = new LinkedHashMap<>();
        t.put("A.java", "var x = MoneyScale.requireTwoDecimalsOrNull(raw, \"金额\");");
        t.put("B.java", "row.setUnitPrice(raw);");
        return t;
    }

    @Test
    @DisplayName("判据 6：夹具不注入 ⇒ 零违规（证明红由注入引起，不是夹具本身红）")
    void cleanFixture_hasNoViolation() {
        assertThat(validate(cleanDiscovered(), cleanRegistry(), cleanTexts())).isEmpty();
    }

    @Test
    @DisplayName("判据 7：新增金额写面**未登记** ⇒ 具名红")
    void redproof_unregisteredMoneyWriteSite() {
        Map<String, Set<String>> discovered = cleanDiscovered();
        discovered.put("C.java", new TreeSet<>(Set.of("setActualAmount")));

        assertThat(validate(discovered, cleanRegistry(), cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("UNREGISTERED").contains("C.java").contains("setActualAmount"));
    }

    @Test
    @DisplayName("判据 8：台账条目**空转**（条目在、写面已摘）⇒ 红")
    void redproof_staleLedgerEntry() {
        Map<String, Set<String>> discovered = cleanDiscovered();
        discovered.remove("B.java");

        assertThat(validate(discovered, cleanRegistry(), cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("STALE-LEDGER").contains("B.java"));
    }

    @Test
    @DisplayName("判据 9：声称 GATED 但文件里**没有** MoneyScale 调用 ⇒ 红（登记未被兑现）")
    void redproof_gatedClaimWithoutGateText() {
        Map<String, String> texts = cleanTexts();
        texts.put("A.java", "var x = raw; // 声称过了准入，实际没有");

        assertThat(validate(cleanDiscovered(), cleanRegistry(), texts))
                .anySatisfy(v -> assertThat(v).contains("GATE-TEXT-MISSING").contains("A.java"));
    }

    @Test
    @DisplayName("判据 10：DEBT 条目不带 issue 号 ⇒ 红（豁免必须可追）")
    void redproof_debtWithoutIssueReference() {
        List<Site> reg = List.of(
                site("A.java", "setRefundAmount", Admission.GATED, "过 MoneyScale"),
                site("B.java", "setUnitPrice", Admission.DEBT, "无准入（没有跟单号）"));

        assertThat(validate(cleanDiscovered(), reg, cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("DEBT-WITHOUT-ISSUE").contains("B.java"));
    }

    @Test
    @DisplayName("判据 10'：豁免条目不写理由 ⇒ 红（不能空口说「不是输入源」）")
    void redproof_exemptionWithoutReason() {
        List<Site> reg = List.of(
                site("A.java", "setRefundAmount", Admission.GATED, "过 MoneyScale"),
                site("B.java", "setUnitPrice", Admission.NO_NEW_INPUT_SOURCE, " "));

        assertThat(validate(cleanDiscovered(), reg, cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("EXEMPT-WITHOUT-REASON").contains("B.java"));
    }

    @Test
    @DisplayName("判据 11：DEBT 条数**长过冻结上限** ⇒ 红（豁免只许缩短）")
    void redproof_debtGrowth() {
        List<Site> reg = new ArrayList<>(cleanRegistry());
        Map<String, Set<String>> discovered = cleanDiscovered();
        Set<String> b = new TreeSet<>(discovered.get("B.java"));
        for (int i = 0; i <= FROZEN_DEBT_BASELINE; i++) {
            reg.add(site("B.java", "setUnitPrice" + i, Admission.DEBT, "新增缺口（跟单 #6228）"));
            b.add("setUnitPrice" + i);
        }
        discovered.put("B.java", b);

        assertThat(validate(discovered, reg, cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("DEBT-GREW"));
    }

    @Test
    @DisplayName("判据 12：扫描面为空（发现规则失效）⇒ fail-closed 红")
    void redproof_emptyScanFailsClosed() {
        assertThat(validate(new TreeMap<>(), cleanRegistry(), cleanTexts()))
                .anySatisfy(v -> assertThat(v).contains("SCAN-EMPTY"));
    }

    @Test
    @DisplayName("判据 13：现取 DEBT 条数 ≤ 冻结上限（只许缩短；读数现场打印）")
    void liveDebtCountDoesNotExceedFrozenBaseline() {
        long debt = registry().stream().filter(s -> s.admission() == Admission.DEBT).count();
        assertThat(debt)
                .as("DEBT 条数现取 = %d（冻结上限 %d，只许缩短）", debt, FROZEN_DEBT_BASELINE)
                .isLessThanOrEqualTo(FROZEN_DEBT_BASELINE);
    }

    // ════════════════════════════ 发现 + 校验（纯函数，可注入）════════════════════════════

    /**
     * 发现规则（自动）：实体金额字段 ⇒ setter 调用点；金额实体 ⇒ builder 调用点。
     * 返回 `相对主源码根的文件路径 → 命中的符号集`。
     */
    static Map<String, Set<String>> discover(Path mainRoot) throws IOException {
        Set<String> moneyFields = new TreeSet<>();
        Set<String> moneyEntities = new TreeSet<>();
        Path entityRoot = mainRoot.resolve("com/migao/admin/entity");
        for (Path p : javaFiles(entityRoot)) {
            String text = Files.readString(p);
            Matcher m = MONEY_FIELD.matcher(text);
            boolean any = false;
            while (m.find()) {
                moneyFields.add(m.group(1));
                any = true;
            }
            if (any) {
                moneyEntities.add(p.getFileName().toString().replace(".java", ""));
            }
        }

        Map<String, Set<String>> found = new TreeMap<>();
        for (Path p : javaFiles(mainRoot)) {
            String text = Files.readString(p);
            String rel = relative(mainRoot, p);
            for (String field : moneyFields) {
                String setter = "set" + Character.toUpperCase(field.charAt(0)) + field.substring(1);
                // 带实参才算写面（`totals.setAmount()` 是**取**名为 setAmount 的字段，不是写）
                if (Pattern.compile("\\." + setter + "\\s*\\(\\s*[^)\\s]").matcher(text).find()) {
                    found.computeIfAbsent(rel, k -> new TreeSet<>()).add(setter);
                }
            }
            for (String entity : moneyEntities) {
                // 词边界：`InboundOrder.builder()` 不得被当成 `Order.builder()`
                if (Pattern.compile("(?<![A-Za-z0-9_])" + entity + "\\.builder\\(\\)").matcher(text).find()) {
                    found.computeIfAbsent(rel, k -> new TreeSet<>()).add(entity + ".builder()");
                }
            }
        }
        return found;
    }

    /** 台账校验（纯函数，便于内存注入红证）：返回**违规清单**（空 = 通过）。 */
    static List<String> validate(Map<String, Set<String>> discovered,
                                 List<Site> registry,
                                 Map<String, String> fileTexts) {
        List<String> violations = new ArrayList<>();
        if (discovered.isEmpty()) {
            violations.add("SCAN-EMPTY：发现规则没扫到任何金额写面 ⇒ 守卫在空跑（fail-closed）");
            return violations;
        }

        // ① 未登记即红（文件 :: 符号级）
        for (Map.Entry<String, Set<String>> e : discovered.entrySet()) {
            for (String symbol : e.getValue()) {
                boolean registered = registry.stream()
                        .anyMatch(s -> s.file().equals(e.getKey()) && s.symbol().equals(symbol));
                if (!registered) {
                    violations.add("UNREGISTERED：金额写面未登记 ⇒ " + e.getKey() + " :: " + symbol);
                }
            }
        }

        // ② 台账不许空转（登记的条目必须在扫描面里活着）
        for (Site s : registry) {
            if (!discovered.getOrDefault(s.file(), Set.of()).contains(s.symbol())) {
                violations.add("STALE-LEDGER：台账条目已不被扫到（写面被删/改名 ⇒ 同步台账）⇒ "
                        + s.file() + " :: " + s.symbol());
            }
        }

        // ③ 登记未被兑现：声称过准入的文件里必须有那条判据的文本
        for (Site s : registry) {
            String text = fileTexts.getOrDefault(s.file(), "");
            if (s.admission() == Admission.GATED && !text.contains(GATE_MARKER)) {
                violations.add("GATE-TEXT-MISSING：登记为 GATED 但文件里没有 " + GATE_MARKER
                        + " ⇒ " + s.file());
            }
            if (s.admission() == Admission.EQUIVALENT_GATED && !text.contains(EQUIVALENT_MARKER)) {
                violations.add("EQUIVALENT-TEXT-MISSING：登记为等价准入但文件里没有 " + EQUIVALENT_MARKER
                        + " ⇒ " + s.file());
            }
        }

        // ④ 债务必须可追（带 issue 号）；豁免必须给理由
        for (Site s : registry) {
            if (s.admission() == Admission.DEBT && !s.note().matches("(?s).*#\\d{3,}.*")) {
                violations.add("DEBT-WITHOUT-ISSUE：债务条目必须带跟进 issue 号 ⇒ " + s.file() + " :: " + s.symbol());
            }
            if (s.admission() == Admission.NO_NEW_INPUT_SOURCE && s.note().isBlank()) {
                violations.add("EXEMPT-WITHOUT-REASON：豁免条目必须写理由 ⇒ " + s.file() + " :: " + s.symbol());
            }
        }

        // ⑤ 豁免只许缩短（条数现取）
        long debt = registry.stream().filter(s -> s.admission() == Admission.DEBT).count();
        if (debt > FROZEN_DEBT_BASELINE) {
            violations.add("DEBT-GREW：DEBT 条数现取 = " + debt + "，冻结上限 = " + FROZEN_DEBT_BASELINE
                    + "（豁免只许缩短；新增金额写面请落 MoneyScale 准入而不是塞进台账）");
        }
        return violations;
    }

    private static List<Path> javaFiles(Path root) throws IOException {
        if (!Files.isDirectory(root)) {
            return List.of();
        }
        try (Stream<Path> walk = Files.walk(root)) {
            return walk.filter(p -> p.toString().endsWith(".java")).sorted().toList();
        }
    }

    private static String relative(Path root, Path file) {
        return root.relativize(file).toString().replace('\\', '/');
    }

    private static Map<String, String> fileTexts(Path mainRoot, Set<String> relatives) throws IOException {
        Map<String, String> texts = new LinkedHashMap<>();
        for (String rel : relatives) {
            texts.put(rel, Files.readString(mainRoot.resolve(rel)));
        }
        return texts;
    }
}
