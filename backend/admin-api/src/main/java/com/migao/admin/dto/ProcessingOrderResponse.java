package com.migao.admin.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 加工单响应 DTO（issue #3340）
 */
@Data
public class ProcessingOrderResponse {

    private String id;
    private String tenantId;
    private String orderId;
    private String orderNo;
    private String customerName;
    private String customerPhone;
    private String processingOrderNo;
    private String processor;

    /** 外发承接方档案引用（issue #7723）；null = 本厂自做 / 存量单。 */
    private String processorSupplierId;
    private LocalDate expectedDeliveryDate;
    private String status;
    /** 快照明细：不含销售价（决策 2），加工项含 options */
    private List<ProcessingOrderItemBrief> items;
    private String remark;
    private Integer templateVersion;
    private OffsetDateTime generatedAt;
    private OffsetDateTime issuedAt;
    private OffsetDateTime inProcessingAt;
    private OffsetDateTime completedAt;
    /** 出库完成时刻（V246，issue #10135；与加工完成时刻分开）。 */
    private OffsetDateTime outboundCompletedAt;
    private OffsetDateTime cancelledAt;
    private String cancelledReason;
    private Integer printCount;

    /**
     * 本单**实际使用**的路线键「帘种×工艺」（V60，issue #4308）。
     * T1/T2 时 = 默认 {@code 布帘×韩褶}；多部位订单取最需关注的一条
     * （{@code default} &gt; {@code missing_route} &gt; {@code partial} &gt; {@code derived}）。
     */
    private String routeKey;

    /**
     * 本单**派生出来想用**的路线键（V60，issue #4308）；两维全不命中时为 null。
     * {@code missing_route} 的提示靠它说出「识别的 X 在库里没有路线」。
     */
    private String routeRequestedKey;

    /**
     * 路线键来源（V60，issue #4308）：{@code derived} / {@code partial}（补信号）/
     * {@code missing_route}（建路线）/ {@code default}（补信号）。
     */
    private String routeSource;

    /**
     * **单据类型**（V159，issue #7079）：{@code processing} 加工（成品帘；**混合单**也在这一档）/
     * {@code outbound} 出库（卖布单的裁剪/打包作业 —— 快照**每一行** {@code saleForm=布料}）。
     *
     * <p><b>判定在生成那一刻冻结</b>（{@code ProcessingOrderService.deriveOrderKind}，随
     * {@code items_snapshot} 一起落库）⇒ 事后改订单行**不回改**、历史单不改型；存量行 =
     * {@code processing}（V159 的 {@code DEFAULT} 兜底，不回填）。取值常量 =
     * {@code ProcessingOrderService.ORDER_KIND_PROCESSING} / {@code ORDER_KIND_OUTBOUND}
     * （单一出处）。</p>
     *
     * <p>⚠️ 键名**冻结**为 {@code order_kind}（snake_case）：本类在**读面 JSON 键**类级元守卫
     * {@code tests/unit_ci_workflows/test_read_face_json_key_guard.py} 的射程内（已有
     * {@code short_code} / {@code scan_url}）⇒ 新键一律显式 {@code @JsonProperty} 的 snake_case，
     * 且**同 PR**登记 {@code tests/unit_ci_workflows/read_face_json_key_ledger.json} +
     * {@code docs/wiki/CONTRACT-LEDGER.md}（漏一处即判红）。</p>
     */
    @JsonProperty("order_kind")
    private String orderKind;

    /**
     * 加工单级**人可读短码**（V155，issue #6867 / B3；键名**冻结** = 设计
     * {@code docs/design/worker-h5-scan-and-report.md} §11.9）。
     *
     * <p>取值 = {@code po.getShortCode()}（同表列，随既有查询**已经带回** ⇒ 零新增查询）。
     * <b>键恒在</b>：存量行尚未分配 / 未实例化 ⇒ {@code null}（**不编造**）——
     * 前端据此印 {@code —} 并把二维码按「无码」处理。</p>
     *
     * <p>⚠️ 必须显式 {@code @JsonProperty}：全局 ObjectMapper **没有** SNAKE_CASE 命名策略
     * （同本类 {@code formula_text} 等的注记），不标注 ⇒ 键名变成 {@code shortCode} ⇒
     * 消费方（{@code frontend/admin-web} 的 {@code processingOrder.short_code}）读不到会静默退化。</p>
     */
    @JsonProperty("short_code")
    private String shortCode;

    /**
     * 加工单纸上的码 = {@code {稳定域名}/s/b/{短码}}（issue #6867 / B3；键名**冻结**，同上）。
     * **服务端拼装**（前端不拼 URL）；短码为空 ⇒ 本键也 {@code null}（**不产出 {@code /s/b/null} 假码**）。
     * 印刷面直接把本键当二维码内容（{@code qrValue}）。
     */
    @JsonProperty("scan_url")
    private String scanUrl;

    /**
     * 快照明细项
     */
    @Data
    public static class ProcessingOrderItemBrief {
        /**
         * 订单明细行 id（issue #4354；issue #4387 语义扩展）：**樘窗绑组**用 —— `craftLineId`
         * 按设计文档 §4.8 取「主布行的 {@code order_item.id}」，配布边行填的就是它。进快照是为了让
         * 「一樘窗 = 一组」这件事在**固化真相**里自解释（缺 `craftLineId` 时它就是本行自己的组键）。
         */
        private String itemId;
        private String productName;
        private String sku;
        private String colorName;
        private String sellingMethod;
        private String doorWidth;
        private BigDecimal width;
        private BigDecimal height;
        private BigDecimal quantity;
        private String unit;
        /** 加工项：含 id/name/quantity/unit/options（options 生成时从加工项目录补齐；issue #4882 起快照不再有 unitPrice） */
        private List<ProcessingItemSnapshot> processingItems;
        /**
         * 下单勾选的**特殊选项**（issue #4230 v1a：订单侧新携带 {@code specialOptions: string[]}，
         * 落在既有 processingInfo JSONB 内，无需迁移）。
         *
         * <p>用 {@code Object} 而非 {@code List<String>}：脏数据（非数组形态）不得让整份快照解析
         * 失败 —— 快照里出现本字段而 DTO 没声明时，Jackson 的未知属性会让 {@code items} 整段
         * 变成 null（响应静默退化）；用 Object 同时解决「字段缺失」与「形态不干净」两种形态。</p>
         */
        private Object specialOptions;
        /**
         * 订单级**加急标记**（V120，issue #5177）：随加工单生成**逐行固化**进 `items_snapshot`
         * （订单级事实只能逐行落 —— 快照是**行数组**，没有订单级顶层对象）。
         *
         * <p>恒落键（列 `NOT NULL DEFAULT FALSE`）⇒ `false` 是**真值**，不是「未填」
         * （同 `specialOptions` 的纪律：显式「否」必须写）。</p>
         *
         * <p>用 `Object` 而非 `Boolean`：形态不干净（脏数据）时**不得**让整份快照解析失败
         * —— 快照里出现本字段而 DTO 没声明时，Jackson 的未知属性会让 `items` 整段变成 null
         * （响应静默退化）。</p>
         */
        private Object isUrgent;
        /**
         * **客户要求到货日**（V120，issue #5177；`YYYY-MM-DD`）：同 {@link #isUrgent} 逐行固化，
         * 但**缺值不落键** ⇒ 缺键就是 null（未指定）。供 2b-3 的兜底与分段评估读。
         */
        private Object requiredDeliveryDate;
        /**
         * **部位级备注**（issue #5685）：商家填的一行说明（现场例：`公式--48个折` = 「这个数字怎么来的」）。
         *
         * <p>来源 = 订单行 {@code processing_info.remark}（自由文本），随加工单生成**逐行固化**进
         * `items_snapshot`（白名单见 {@code ProcessingOrderService.CRAFT_SPEC_SNAPSHOT_KEYS}）。
         * **缺值 = 键缺席 = null**（`copyIfPresent` 不造值）⇒ 页面按「没填」处理，不渲染空行。</p>
         */
        private String remark;

        /**
         * **安装小区**（issue #7856）：这批帘子最终装进的那一户人家所在的小区。
         *
         * <p>来源 = 订单行 {@code processing_info.installCommunity}（已登记 JSONB 顶层键；
         * 订单级语义由写侧**扇出到每行同一字符串**），随加工单生成**逐行固化**进
         * `items_snapshot`（白名单见 {@code ProcessingOrderService.CRAFT_SPEC_SNAPSHOT_KEYS}）。
         * 🔴 **不是收货地址**（货发给下单的窗帘店）、不是客户所在地。只上纸，不参与算料/计价/派工/库存。</p>
         *
         * <p>缺值 = 键缺席 = null（{@code copyIfPresent} 不造值）⇒ 纸面该行不印（前端缺值不印，
         * 不渲染空的「安装小区: 」）。用 {@code Object}：形态不干净时不得让整份快照解析失败。</p>
         */
        private Object installCommunity;

        /**
         * **安装位置**（issue #7856）：这一扇窗装在那户人家的哪个空间（主卧 / 客厅 / 阳台 …）。
         *
         * <p>🔴 **不是部位/帘种**（那个是 {@link #curtainType}）。来源 = 订单行
         * {@code processing_info.installRoom}（**件级**），随加工单生成逐行固化进 `items_snapshot`。
         * 缺值 = 键缺席 = null ⇒ 纸面不印。</p>
         */
        private Object installRoom;

        // ── 工艺规格（craft spec，issue #4354 / 设计文档 §4.9 第③处展示）──────────────
        //
        // 快照（`items_snapshot`）是加工单的**固化真相**；下面这些键由订单侧下单时原样落库
        // （§4.2 / §4.3），本 DTO 逐键声明 —— **漏一个键，响应里 `items` 就整段变 null**
        // （Jackson 未知属性 ⇒ `toResponse` 的 convertValue 抛错被 catch ⇒ 静默退化）。
        //
        // 一律用 `Object`（同 `specialOptions` 的理由）：工艺规格来自多个写面（ai-agent /
        // 下单页 / 商家补录），形态不干净时**不得**让整份快照解析失败；取值一律**逐字透传**
        // 订单已落库的值，Java 不发明、不归一（缺键就是 null）。

        /** 部位/帘种（`布帘` / `纱帘` / `帘头`，与工序库 `production_routings.curtain_type` 同枚举）。 */
        private Object curtainType;
        /** 安装工艺（`韩褶` / `打孔` / `穿杆` / `平幔`；`四爪钩` 是**加工项/配件**、不是工艺 —— issue #4365 起不再进合法值域，存量值仍原样透传）。 */
        private Object craft;
        /** 加工类型（`定高买宽` / `定宽买高`）。 */
        private Object cuttingMode;
        /** 打开方式（**开数**，正整数：`1` / `2` / `3` / `4` …，不是固定枚举；issue #4387 判据 1）。 */
        private Object openCount;
        /** 是否定型：`false` ⇒ 实例化时已剔除 `定型-布` / `复烫-布`（本包接线）。 */
        private Object isShaped;
        /** 褶距（米）。 */
        private Object pleatSpacing;
        /** 是否对花。 */
        private Object hasPattern;
        /** 花距（米）。 */
        private Object patternRepeat;
        /** 款式（`单色` / `拼色`）。 */
        private Object style;
        /** 房间名。 */
        private Object room;
        /** 面料批号。 */
        private Object batchNo;
        /** 明细行角色（`主布` / `配布边` / `纱`；缺省视为 `主布`）。 */
        private Object componentRole;
        /**
         * **樘窗**（一个窗户）的绑组标识（issue #4354 引入；issue #4387 语义扩展为「樘窗分组」）：
         * 同组 = 同一樘窗，是套级工序（#4384）与加工费（#4386）的归属层级。
         *
         * <p>⚠️ **不是「同组只生成一个部位」**（那是 #4354 只用于配布边吸收时的旧口径）：
         * 部位 = `order_items` 行 = 一件帘（布帘 / 纱帘 / 帘头）⇒ **布行与纱行同组时各成一个部位**，
         * 只有 `componentRole=配布边` 的行不独立成部位。判据见
         * {@code ProcessingOrderServiceTest#clothPlusSheerWindowProducesTwoPositions}。</p>
         */
        private Object craftLineId;
        /** 配布边米数来源（`跟随主布` / `人工指定`）。 */
        private Object metersSource;
        /** 加工费米数（= 主布行米数；配布边米数不参与）。 */
        private Object processingMeters;

        // ── 算料输出（§4.3；键名 snake_case 与 CALC_INFO_KEYS / routing.py 同口径，**不改名**）──
        //
        // ⚠️ 必须显式 `@JsonProperty`：全局 ObjectMapper **没有** SNAKE_CASE 命名策略
        // （快照其余键都是 camelCase），不标注 ⇒ 键映射不上 ⇒ 这几个字段恒为 null（静默）。

        /** 面料米数。 */
        @JsonProperty("fabric_meters")
        private Object fabricMeters;
        /** 总褶数。 */
        @JsonProperty("pleat_count")
        private Object pleatCount;
        /** 褶数（每片）。 */
        @JsonProperty("per_panel_pleats")
        private Object perPanelPleats;
        /** 幅数（定宽买高）。 */
        @JsonProperty("panels")
        private Object panels;
        /** 打孔孔数。 */
        @JsonProperty("holes")
        private Object holes;
        /** 理论褶倍。 */
        @JsonProperty("fullness")
        private Object fullness;
        /** 实际褶倍。 */
        @JsonProperty("fullness_actual")
        private Object fullnessActual;
        /**
         * 可读**算料公式串**（issue #4555）：车间/任务卡纸面据此告知「用料是怎么算出来的」。
         * 快照键族是 snake_case，而订单层落的是 camelCase {@code processingInfo.formulaText}
         * （取值键名映射见 {@code ProcessingOrderService} 的 {@code CALC_OUTPUT_SOURCE_KEY_ALIASES}）。
         * 存量加工单无该键 ⇒ 恒 null（前端缺值不渲染）。
         */
        @JsonProperty("formula_text")
        private Object formulaText;

        // ── 排料结果（V119，issue #5158）────────────────────────────────────────────
        //
        // 生成加工单那一刻随快照固化（`ProcessingOrderService#stampCuttingPlan`），前端据此显示
        // 「应领 X 米 / 公式 Y 米 / 省 Z 米」。⚠️ 三个键**必须**在这里声明：快照里出现 DTO 没声明的
        // 键 ⇒ Jackson 未知属性 ⇒ `items` 整段变 null（响应静默退化）。
        // 未指派批次 / 排不了料的加工单没有这三个键 ⇒ 恒 null（前端「缺值不渲染」）。

        /** **公式口径**米数（= 行业公式口径 = 改前的扣减口径，与销售账扣减同源同函数）。 */
        private Object formulaMeters;
        /** **排料口径**米数 = **应领米数**（= 改后的扣减口径）—— 车间按它领料。 */
        private Object plannedMeters;
        /** 排料省下的米数 = {@code formulaMeters − plannedMeters}（不可并排时为 0）。 */
        private Object savedMeters;

        /** 接高布带快照（issue #10490）：条数/片数/额外米数/基础米数。 */
        private Object joinBand;
        /** 绑带快照（issue #10507）：风格/片数/额外米数/余料或加料模式。 */
        private Object tieback;
        /** 通用算料规则结果（V280）：每条规则一条（接高布带 / 绑带 / 后续规则）。 */
        private Object calcExtras;
        /** 选项加料快照（V280）：与 calcExtras 同源，按选项一组；供旧读面/新读面共用。 */
        private Object autoRules;
    }

    @Data
    public static class ProcessingItemSnapshot {
        private String id;
        private String name;
        private BigDecimal quantity;
        private String unit;
        private Object options;
    }
}
