package com.migao.admin.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 订单详情响应 DTO
 *
 * <p>{@code @JsonIgnoreProperties(ignoreUnknown = true)}（issue #4037）：幂等回放时服务端
 * 会在快照 JSON 里带上 {@code replayed: true} 标记（见 {@code ClientRequestIdService.replay}），
 * 这里**显式**声明"多出来的键不影响反序列化"，不依赖 Spring Boot 默认值 ——
 * 免得哪天默认被收紧后回放路径**静默变 500**。</p>
 */
@Data
@JsonIgnoreProperties(ignoreUnknown = true)
public class OrderDetailResponse {

    /**
     * 幂等回放标记（issue #4037）：{@code true} = 本次响应来自「同键回放」，
     * 服务端**没有**新建记录；首次执行时不出现该键（{@code NON_NULL}）。
     *
     * <p>为什么必须是**真字段**而不是"在快照 JSON 里塞一个键"：Jackson 反序列化时
     * 未声明的键会被丢弃（本类还显式声明了 {@code ignoreUnknown=true}）⇒ 标记会被**静默丢掉**，
     * 响应里永远不会出现它，而调用方（ai-agent）就分不出「首次执行」与「同键回放」，
     * 会把一次重试播报成两笔订单（观察性缺陷）。</p>
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private Boolean replayed;

    /**
     * 订单ID
     */
    private String id;

    /**
     * 订单号
     */
    private String orderNo;

    /**
     * 旧系统订单号（迁移导入幂等键，V233 / issue #9761）；{@code null} = 非迁移单。
     * 由 {@code BeanUtils.copyProperties(order, response)} 从实体同名字段带出。
     */
    private String externalOrderNo;

    /**
     * 客户姓名
     */
    private String customerName;

    /**
     * 客户电话
     */
    private String customerPhone;

    /**
     * 客户地址
     */
    private String customerAddress;

    /**
     * 客户专属水洗唛抬头（issue #10797）：客户档案按手机号关联读出的「水洗唛抬头」；
     * null / 空 = 未配置 ⇒ 水洗唛回落当前单据抬头 → 企业名称。只影响水洗唛抬头行。
     */
    private String washLabelTitle;

    /**
     * 收货——物流类型（issue #4872；{@code orders.logistics_type}，V100）：
     * {@code express} 快递 / {@code logistics} 物流专线。
     *
     * <p>发货页据此**优先读订单**（缺省回落客户档案 {@code customer_profiles.default_logistics_type}）
     * —— 订单是「这一单实际约定的收货方式」，客户档案只是默认值。</p>
     */
    private String logisticsType;

    /**
     * 收货——物流/快递公司（issue #4872；{@code orders.logistics_company}，V100）。
     * 建单未传 = null（发货页回落客户档案的常用公司）。
     */
    private String logisticsCompany;

    /** 收款方式（V254，issue #10357）；NULL = 未采集（不猜）。 */
    private String paymentMethod;

    /** 银行转账（哪家银行）/ 其他（自定义说明）的备注（V254，issue #10357）；其余方式为 NULL。 */
    private String paymentMethodRemark;

    /**
     * **安装小区**（issue #7856）：这批帘子最终装进的那一户人家所在的小区（可带楼栋/单元/门牌）。
     *
     * <p>🔴 语义边界：<b>不是收货地址</b>（{@link #customerAddress} 是「货发到哪儿」——
     * 发给下单的窗帘店），这是「帘子最终装进哪一户人家」。只上纸（水洗唛 / 发货标签 / 入库标签），
     * 不参与算料 / 计价 / 派工 / 库存 / 检索。</p>
     *
     * <p><b>投影字段，不是列</b>：真值在 {@code order_items.processing_info.installCommunity}
     * （已登记 JSONB；用户 2026-10-26 裁定「不能作为订单基础字段」⇒ 数据库零迁移）。
     * 写侧把同一个字符串扇出到该单**每一行**，本字段是**读侧收敛**的结果（第一条非空）。
     * {@code null} = 未采集（存量单 / 未填）⇒ 前端不渲染该行（不印「—」占纸）。</p>
     */
    private String installCommunity;

    /**
     * 总金额（商品小计 + 加工费）
     */
    private BigDecimal totalAmount;

    /**
     * 实收款（当前 = totalAmount，后续支持优惠时可调整）
     */
    private BigDecimal actualAmount;

    /**
     * 优惠金额（应收 totalAmount 与实收 actualAmount 的差额）
     */
    private BigDecimal discountAmount;

    /**
     * 累计已退款金额（>0 表示"已退款"）
     */
    private BigDecimal refundAmount;

    /**
     * 最近一次退款时间
     */
    private OffsetDateTime refundAt;

    /**
     * 加工费合计（所有订单明细加工项金额之和）
     */
    private BigDecimal processingFee;

    /**
     * 订单状态
     */
    private String status;

    /**
     * 备注
     */
    private String remark;

    /**
     * 关闭/取消原因
     */
    private String closeReason;

    /** 订单作废时刻（V250，issue #10182）；null = 未作废。作废数据仅展示。 */
    private OffsetDateTime voidedAt;

    /** 订单作废人（users.id）。 */
    private String voidedBy;

    /** 订单作废原因。 */
    private String voidReason;

    /**
     * 订单级**加急标记**（V120，issue #5177）。恒有值（列 `NOT NULL DEFAULT FALSE`）
     * ⇒ `false` 是**真值**（明确不加急），不是「未填」。
     * 由 `BeanUtils.copyProperties(order, response)` 从实体同名字段带出，不另立第二份取值口径。
     */
    private Boolean isUrgent;

    /** 外发加工标记（V194，issue #7746 后续）：true = 不进成批候选、进派单页「外发区」逐单立即派。 */
    private Boolean isOutsourced;

    /**
     * **客户要求到货日**（V120，issue #5177；`YYYY-MM-DD`）。`null` = **未指定**（不猜）。
     */
    private LocalDate requiredDeliveryDate;

    /**
     * **制单人姓名**（列快照 `orders.created_by_name`，issue #5835 引入；issue #5914 起**详情面也下发**）。
     *
     * <p>{@code null} = **未采集**（存量单 / 内部服务占位 / 匿名 / C 端自助下单）—— 与「客户没填」
     * 是两件事，纸面用 {@code —} 占位、**不编数**（加工单「制单人」栏读它）。</p>
     *
     * <p>⚠️ **不是** {@code userId}（那是「下单用户 ID / C 端数据隔离依据」）。取值与实体同名字段，
     * 由 {@code BeanUtils.copyProperties(order, response)} 带出 —— 不另立第二份口径。</p>
     */
    private String createdByName;

    /**
     * **该订单发货前是否有需要报工的作业**（issue #7079 第 5 包）：{@code true} = 含加工项 **或** 有卖布行。
     *
     * <p>后端判据的**唯一实现点** = {@code com.migao.admin.service.OrderShipGuard.needsWork}
     * （发货守卫 {@code assertProcessingCompletedBeforeShip} 与生产待办读的是同一份）——
     * 本键只是把**同一个答案**交给读面，<b>不是</b>第二份口径。</p>
     *
     * <p>🔴 下它的理由（不是「顺手加」）：前端在此之前只有「含加工项」这**单侧**信号
     * （{@code processingItems} 的长度），于是卖布单在订单详情**没有生成出口**、空态还写着
     * 「无加工项订单无需加工环节」（对卖布单**不实**），发货页的前置守卫也**完全不拦**
     * —— 用户填完整张表单才在提交时撞服务端拒绝，而服务端文案说的正是「须先完成出库作业单的裁剪与打包报工」。</p>
     *
     * <p>⚠️ 键名**冻结**为 {@code needs_work}：本类已在**读面 JSON 键**类级元守卫
     * {@code tests/unit_ci_workflows/test_read_face_json_key_guard.py} 的射程内 ⇒ 新键一律显式
     * {@code @JsonProperty} 的 snake_case，且**同 PR** 登记
     * {@code tests/unit_ci_workflows/read_face_json_key_ledger.json}（漏一处即判红）。</p>
     */
    @JsonProperty("needs_work")
    private Boolean needsWork;

    /**
     * **没有作业单时该生成哪一型**（issue #7079 第 5 包）：{@code processing} 加工单 /
     * {@code outbound} 出库作业单；{@code null}（缺键）= 无需要报工的作业（订单直发）。
     *
     * <p>取值常量 = {@code ProcessingOrderService.ORDER_KIND_*}（与 {@code order_kind} 同一份词表，
     * 本单**不改**它）；判定 = {@code OrderShipGuard.requiredOrderKind}，与生成那一刻落库的
     * {@code deriveOrderKind} **同源** ⇒ 屏上说的「要生成哪一型」与真生成出来的那一型不会分叉。</p>
     *
     * <p>为什么读面要给型而不只给布尔：卖布单与含加工项单的**动作文案不同**
     * （「生成出库作业单」vs「生成加工单」），前端自己按「有没有加工项」推型 = 第四份口径。</p>
     */
    @JsonProperty("work_order_kind")
    private String workOrderKind;

    /**
     * 整卷面料批次是否已扫码登记出库（issue #11062）：无整卷行 ⇒ true；
     * 有整卷行且未登记 ⇒ false（发货页据此前置拦住）。
     */
    @JsonProperty("full_roll_outbound_ready")
    private Boolean fullRollOutboundReady;

    /**
     * 订单明细列表
     */
    private List<OrderItemResponse> items;

    /**
     * 加工项列表（聚合所有订单明细的加工项，便于前端单独展示）
     */
    private List<ProcessingItemBrief> processingItems;

    /**
     * 物流信息
     */
    private LogisticsInfo logistics;

    /**
     * 创建时间
     */
    private OffsetDateTime createdAt;

    /**
     * **收款时刻**（列 {@code orders.paid_at}，V160；issue #7078 起下发）。
     *
     * <p>取值与实体同名字段，由 {@code BeanUtils.copyProperties(order, response)} 带出 —— 不另立第二份口径。
     * {@code null} = 未采集（从未确认收款 / 存量无收款流水）⇒ 屏幕显示「-」，**不猜**。</p>
     *
     * <p>🔴 下它的理由（不是"顺手加"）：在这之前详情页读的是**后端从不下发的键**，
     * 「支付时间」**恒 `-`**，而状态引导第 1 步「已付款 ✓」却是从 {@code status} 推出来的
     * ⇒ 同屏自相矛盾（#7078 / #6882 同类）。</p>
     */
    private OffsetDateTime paidAt;

    /**
     * **发货时刻**（列 {@code orders.shipped_at}，V148 / #6262；issue #7078 起**下发**）。
     *
     * <p>该列此前只在库里有、详情响应没透出 ⇒ 「发货时间」行与状态引导第 3 步**恒空**。
     * 取值与实体同名字段（{@code BeanUtils} 带出）。{@code null} = 未采集（存量回填不全 / 从未发货）。</p>
     */
    private OffsetDateTime shippedAt;

    /**
     * **完成（收货）时刻**（列 {@code orders.received_at}，V160；issue #7078 起下发）。
     *
     * <p>{@code null} = 未采集（存量 completed 单不回填）。自动完成的单本列 = 自动完成时刻。</p>
     */
    private OffsetDateTime receivedAt;

    /**
     * 更新时间
     */
    private OffsetDateTime updatedAt;


    /**
     * 订单明细响应 DTO
     */
    @Data
    public static class OrderItemResponse {

        /**
         * 明细ID
         */
        private String id;

        /**
         * 商品ID
         */
        private String productId;

        /**
         * 商品名称
         */
        private String productName;

        /**
         * 商品货号（SKU 编号，用于采购商品列展示）
         */
        private String skuCode;

        /**
         * 数量（口径按计价方式：per_meter=米数 / per_set=1 / per_area=宽×高㎡，可为小数）
         */
        private BigDecimal quantity;

        /**
         * 单价
         */
        private BigDecimal unitPrice;

        /**
         * 宽度(米)
         */
        private BigDecimal width;

        /**
         * 高度(米)
         */
        private BigDecimal height;

        /**
         * 加工项详情
         */
        private Object processingInfo;

        /**
         * **安装位置**（issue #7856）：这一扇窗装在那户人家的哪个空间（主卧 / 次卧 / 客厅 / 阳台 …）。
         *
         * <p>🔴 **不是部位/帘种**（布帘 / 纱帘 / 帘头 = {@code curtainType}）—— 两个事实。来源 =
         * 本行 {@code processingInfo.installRoom}（已登记 JSONB 顶层键，写侧下单时原样落库），
         * 本字段只做**投影**。{@code null} = 未填 ⇒ 纸面该行不印（不猜）。</p>
         */
        private String installRoom;

        /**
         * 小计
         */
        private BigDecimal subtotal;

        /**
         * 金额 = unitPrice * quantity（前端展示用，后端从 unitPrice 与 quantity 计算）
         */
        private BigDecimal amount;

        /**
         * 本行加工费（issue #4406）：= 选配组合单价 × 加工费米数，**读落库值**（不重算）。
         * 未定价组合 / 缺米数 = 0（见 {@code processingFeeDetail.fee_source=unpriced}）。
         *
         * <p>订单级 {@code processingFee} = Σ 本字段。**仍是 number**（{@code OrderItemList} /
         * {@code OrderTable} 直接读）—— 新增信息一律进 {@link #processingFeeDetail}，
         * 不改既有字段类型。</p>
         */
        private BigDecimal processingFee;

        /**
         * 加工费可审计构成（issue #4406）：组合 / 命中哪条规则 / 单价 / 单价来源 /
         * 加工费米数 / 米数来源 / {@code fee_source} 三态（matched / unpriced / manual） / 金额 / 提示。
         *
         * <p>与 {@code processing_info.processingFeeDetail} 是**同一份**（落库原样透出）——
         * 同族纪律见工序实例 {@code qty_source}：**不许静默**（算错钱要答得出「按什么算的」）。</p>
         */
        private Object processingFeeDetail;

        /**
         * 本行售卖方式（**订单级偏好**，V111）：{@code bulk_cut}(散剪) / {@code full_roll}(整卷)。
         * {@code null} = 下单未指定（不猜）。用户裁定 2026-09-21「在订单中再体现客户要求优先整卷发货」。
         */
        private String sellingMethod;

        /**
         * 整卷数（V111）：优先整卷发货时发出的整卷数。
         * {@code null} = 未要求整卷或货号未配卷长（**禁止**推算，前端据此不渲染分配文案）。
         */
        private Integer rollCount;

        /**
         * 下单时该货号「1 卷 = 多少米」的**快照**（V111）。
         * 与 {@link #rollCount} 配对渲染「整卷 N + 散剪 M 米」，其中
         * {@code M = quantity - rollCount × rollLengthM}。
         */
        private BigDecimal rollLengthM;

        /**
         * 创建时间
         */
        private OffsetDateTime createdAt;
    }

    /**
     * 加工项简要响应 DTO（issue #4882：加工项目录已删「单价」与「计价方式」⇒ 本 DTO 不再有
     * {@code unitPrice} / {@code amount}）。
     *
     * <p>保留 {@code id} / {@code name} / {@code quantity}：{@code OrderService.extractProcessingItems(...).isEmpty()}
     * 与前端「含加工项」守卫仍要用 {@code size}；{@code quantity} 供加工单 / 报工侧复用。
     * 加工费的真值源**不是**这里（它是 {@code processing_fee_combinations} 的组合价 × 加工费米数），
     * 见 {@link OrderItemResponse#processingFee}。</p>
     */
    @Data
    public static class ProcessingItemBrief {

        /**
         * 加工项ID
         */
        private String id;

        /**
         * 加工项名称
         */
        private String name;

        /**
         * 加工数量（可为小数；#4882 起加工项目录不再声明计价方式，行业口径按米，
         * 单位见加工项目录 {@code unit}）
         */
        private BigDecimal quantity;
    }

    /**
     * 物流信息响应 DTO
     */
    @Data
    public static class LogisticsInfo {

        private String id;

        private String logisticsCompany;

        private String trackingNo;

        /** 物流类型：express 快递 / logistics 物流专线（四季安等，issue #3984，V47） */
        private String logisticsType;

        /**
         * 发货方式（issue #6239，V147）：{@code logistics} 物流发货 / {@code none} 无需物流。
         *
         * <p>未采集（存量行 / 老客户端 / 不经本字段采集的写面）时为 {@code null} —— 前端
         * <b>不再</b>据此兜底成 {@code 'logistics'}（该兜底已由 issue #6254 收口）：回填口径的
         * 单一实现点是 {@code frontend/admin-web/src/lib/data-adapter.ts::shippingMethodForEdit}，
         * {@code null} / {@code undefined} ⇒ {@code undefined}（=「未记录」，不猜）。</p>
         *
         * <p>⚠️ 本段曾写作「前端据此兜底成 'logistics' 的现行口径保持不变」，与 #6254 收口后的
         * 实际行为<b>直接矛盾</b>（注释漂移 = 假绿来源，见 {@code migao-acceptance}）。改口径时
         * 必须同步改本注释。</p>
         */
        private String shippingMethod;

        /**
         * 发货人姓名（发货单纸面「经手人」，issue #3768）。
         * ⚠️ 仅供 B 端发货单/订单详情展示；**不得**透传给 C 端顾客——
         * 本字段不在任何 C 端读面透出（原 C 端物流链路 customer_logistics_track 已随 issue #9570 整体退场）。
         */
        private String shipperName;

        private String status;

        private Object trackingInfo;

        private OffsetDateTime shippedAt;

        private OffsetDateTime deliveredAt;
    }
}
