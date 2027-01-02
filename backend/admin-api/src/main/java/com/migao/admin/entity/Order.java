package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;

/**
 * 订单实体类
 * 对应表：orders
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("orders")
public class Order {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String orderNo;

    /**
     * **旧系统订单号**（迁移导入幂等键，V233 / issue #9761）：{@code NULL} = 非迁移单
     * （存量 / 正常建单，**不回填、不猜**）。系统订单号 {@link #orderNo} 仍由服务端生成；
     * 本列只登记外部事实，供「按旧单号查回 MIGAO 单」与重跑去重。
     */
    private String externalOrderNo;

    private String customerName;

    private String customerPhone;

    private String customerAddress;

    /**
     * 收货——物流类型（issue #4872；V100：{@code orders.logistics_type VARCHAR(16) DEFAULT 'express'}）：
     * {@code express} 快递 / {@code logistics} 物流专线。NULL = 建单未传 ⇒ 由列默认承担。
     */
    private String logisticsType;

    /**
     * 收货——物流/快递公司（issue #4872；V100：{@code orders.logistics_company VARCHAR(128)}）。
     * NULL = 建单未传（不猜）。
     */
    private String logisticsCompany;

    /**
     * 收款方式（V254，issue #10357）：复用财务支付方式词表（{@code wechat} 微信 / {@code alipay} 支付宝 /
     * {@code bank_transfer} 银行转账 / {@code cash} 现金 / {@code other} 其他）。
     * NULL = 未采集（不猜、不回填）。
     */
    private String paymentMethod;

    /**
     * 银行转账（哪家银行）/ 其他（自定义说明）的备注（V254，issue #10357）；其余方式为 NULL。
     */
    private String paymentMethodRemark;

    /**
     * 订单级**加急标记**（V120，issue #5177）—— {@code true} = 该单**插队**：**不进池**、
     * 立刻走既有**单订单**路径派工（{@code pooled=false}）；把它混进 {@code pooled=true} 的
     * 成批批次 ⇒ **整批显式拒绝**（{@code ProcessingOrderService.assertNoUrgentInPooledBatch}）。
     *
     * <p>🔴 <b>与售后工单的 {@code priority} 不共享来源、不联动、不派生</b>（用户裁定逐字：
     * 「加急不能跟售后工单绑定，得在订单上直接做」）—— 售后 {@code priority} 描述「工单处理的
     * 紧急度」，本列描述「这张单要不要插队派工」，是**两个事实**：绑定会同时坏掉两边
     * （给订单标加急会改掉售后排班序，改售后优先级又会让生产插队）。售后 {@code priority}
     * 只作**命名/文案风格**先例，**不是**数据来源。</p>
     *
     * <p>列 {@code NOT NULL DEFAULT FALSE}（V120）⇒ <b>没有第三态</b>：「未标加急」与
     * 「明确不加急」同值。建单/改单都不传 ⇒ 落 {@code FALSE} ⇒ 行为与今天逐字相同
     * （记录期零污染）。</p>
     *
     * <p>⚠️ 类型必须是 {@code Boolean} 而**不是** {@code boolean}：字段名以 {@code is} 开头时，
     * 原生布尔的 Lombok getter 是 {@code isUrgent()}，JavaBeans 推出的属性名会变成
     * {@code urgent} ⇒ 与列名 {@code is_urgent} 及 DTO 的 JSON 键 {@code isUrgent} 双双对不上
     * （读面静默丢值）。</p>
     */
    private Boolean isUrgent;

    /**
     * 订单级**外发加工**标记（V194，issue #7746 的后续裁定：外单应该和加急单一样）。
     *
     * <p>{@code true} ⇒ 不进成批候选、进派单页「外发区」逐单立即派，且派单时**必须**选承接方
     * （加工厂）。与 {@link #isUrgent} 可同时为真（加急优先：进插队区，外发标记仍生效在
     * 「必须选承接方」这一条上）。</p>
     *
     * <p>⚠️ 类型必须是 {@code Boolean}（同 {@code isUrgent} 的 Lombok/JavaBeans 命名理由）。</p>
     */
    private Boolean isOutsourced;

    /**
     * **客户要求到货日**（V120，issue #5177；{@code orders.required_delivery_date DATE}）。
     *
     * <p>NULL = <b>未指定</b>（**不猜、不回填** —— 存量单从未采集过这个外部事实，
     * 回填就是编一个日期）。消费者 = **批量派单的排序/筛选**（到货日升序、NULL 排**最后**，
     * 不得当成「最紧急」）。它**不影响**对客价格、售价、成品、交期承诺（判据 6）。</p>
     */
    private LocalDate requiredDeliveryDate;

    /**
     * 下单用户 ID（users.id，C 端数据隔离依据；
     * 商户代下单可为空或商户员工 ID）
     */
    private String userId;

    /**
     * **制单人** = 建单的操作者（B 端员工账号 `users.id`）—— issue #5835，V142。
     *
     * <p>🔴 <b>与 {@link #userId} 是两个事实，不可互换</b>：{@code userId} 是「下单用户 / C 端隔离依据」，
     * 本列是「谁在后台把这张单建出来的」。C 端顾客自助下单时 {@code userId} = 顾客，
     * 而他**不是**制单人（后台没人在建单）⇒ 那种情况本列为 NULL。</p>
     *
     * <p>NULL = **未采集**（存量单 / 内部服务占位 {@code internal-service} / 匿名 / C 端自助下单）
     * —— 不猜、不回填。列表显示「—」且不参与「按制单人」筛选。不填 FK
     * （同 {@code agent_batches.created_by}）。</p>
     */
    private String createdBy;

    /**
     * **制单人姓名快照**（建单时取 {@code users.nickname}，缺失回落 {@code users.username}）—— V142。
     *
     * <p>列表展示与模糊筛选都用本列（快照避免改名 / 删号后历史失真）。取值口径
     * 见 {@code OrderService.resolveCurrentOperator}（单一解析点）。</p>
     */
    private String createdByName;

    /**
     * 订单来源（V228，issue #9690）：{@code ai} = AI 客服建单 / {@code admin} = 后台 /
     * {@code human} = 工作台。NULL = **未采集**（存量单 / 表单路径未接线，不猜、不回填）。
     */
    private String source;

    /**
     * 来源会话 ID（{@code sessions.id}，V228）：AI 建单时由 {@code order_create} 透传
     * {@code context.session_id}。NULL = **未采集**。不建 FK —— 会话可能归档/删除，归因是弱引用。
     */
    private String sourceSessionId;

    private BigDecimal totalAmount;

    /**
     * 实收款（用户输入的实际收款金额，默认等于 totalAmount）
     */
    private BigDecimal actualAmount;

    /**
     * 优惠金额（应收 totalAmount 与实收 actualAmount 之间的差额，默认 0）
     */
    private BigDecimal discountAmount;

    /**
     * 累计已退款金额（退款/售后完结时累加，默认 0；>0 表示"已退款"）
     */
    private BigDecimal refundAmount;

    /**
     * 最近一次退款时间
     */
    private OffsetDateTime refundAt;

    private String status;

    /**
     * 跟进状态: pending/following/completed
     */
    private String followStatus;

    private String remark;

    /**
     * 关闭原因
     */
    private String closeReason;

    /**
     * 发货时刻（issue #6262，V148）：该单最近一次 {@code →shipped} 流转发生的时刻。
     *
     * <p><b>为什么它是订单自己的列</b>：它是「发货后 N 天自动完成」定时腿的**判定锚点**，
     * 而那条腿的并发安全口径（人工确认收货 vs 自动扫描，单机 / 集群同一套代码）要求
     * <b>一条带谓词的原子 UPDATE</b> —— 谓词里放不了「另一张表的聚合」
     * （见 {@code AutoCompleteShippedScanService}）。</p>
     *
     * <p>谁写：{@code OrderService.transitionStatusAtomic}（{@code to=shipped} 时）与
     * {@code OrderShipmentService.transition}（工人扫码发货路）—— 两条发货路各有一份判据
     * （{@code OrderAutoCompleteSqlGuardTest}），漏写任何一条 ⇒ 判红。</p>
     *
     * <p>NULL = 未采集（存量回填不全 / 从未发货）⇒ 该行**不参与**自动完成，只能人工确认收货
     * —— 「查不到发货时刻就不猜」是刻意的 fail-closed，不是缺口。</p>
     */
    private OffsetDateTime shippedAt;

    /**
     * **收款时刻**（列 `orders.paid_at`，V160 / issue #7078）。
     *
     * <p>语义 = 该单 {@code pending → confirmed}（确认收款）发生的时刻 —— 由
     * {@code OrderService.transitionStatusAtomic} 在「新态 confirmed + <b>期望前驱 pending</b>」
     * 这条边上写入。限定前驱是**必须**的：{@code producing → confirmed}（作废加工单退回待发货）
     * 是一条**回退边**，在那里写会把「支付时间」顶成当天（判据见
     * {@code OrderPaidAndReceivedAtWriteGuardTest}）。</p>
     *
     * <p>NULL = 未采集（从未确认收款 / 存量无收款流水）⇒ 屏幕显示「-」，不猜。</p>
     */
    private OffsetDateTime paidAt;

    /**
     * **完成（收货）时刻**（列 `orders.received_at`，V160 / issue #7078）。
     *
     * <p>= 该单进入 {@code completed} 的时刻。两条完成路各写一次：商家「确认收货」走
     * {@code OrderService.transitionStatusAtomic}（{@code to=completed}）；「发货后 N 天自动完成」
     * 走 {@code OrderMapper.autoCompleteShippedOrders} 自己的条件 UPDATE（那条腿**不经**
     * {@code transitionStatusAtomic}）。⇒ 自动完成的单本列 = <b>自动完成时刻</b>。</p>
     *
     * <p>NULL = 未采集（存量 completed 单不回填 —— 没有 durable 的完成时刻）⇒ 屏幕显示「-」。</p>
     */
    private OffsetDateTime receivedAt;

    /** 订单作废时刻（V250，issue #10182）；null = 生效。作废数据仅展示，不参与计算/衍生/操作。 */
    private OffsetDateTime voidedAt;

    /** 订单作废人（users.id；无认证上下文为 null）。 */
    private String voidedBy;

    /** 订单作废原因（必填，留痕）。 */
    private String voidReason;

    /**
     * 库存占用时刻（列 {@code orders.stock_reserved_at}，V261 / issue #10463）。
     * 建单占用 SKU 库存时写入；老待付款单在确认收款/发货时补记，避免对老「已确认」单重复扣减。
     */
    private OffsetDateTime stockReservedAt;

    /**
     * 销量确认时刻（列 {@code orders.sales_confirmed_at}，V261 / issue #10463）。
     * 发货确认销量时写入；收款只记财务，不再改销量；老「已确认」单按旧口径回填。
     */
    private OffsetDateTime salesConfirmedAt;

    /**
     * 整卷面料扫码出库登记时刻（列 {@code orders.full_roll_outbound_at}，issue #11062）。
     * 工人按卷指定批次并登记出库时写入；发货守卫据此要求整卷单先完成批次出库，
     * 订单仍保持待发货状态，不因本时刻自动流转。
     */
    private OffsetDateTime fullRollOutboundAt;

    @TableField(fill = FieldFill.INSERT)
    private OffsetDateTime createdAt;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private OffsetDateTime updatedAt;

    @TableLogic
    private Integer deleted;
}
