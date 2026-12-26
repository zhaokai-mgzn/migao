package com.migao.admin.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import lombok.Data;

import java.math.BigDecimal;
import java.util.List;

/**
 * 订单创建请求 DTO
 */
@Data
public class OrderCreateRequest {

    /**
     * 客户姓名
     */
    @NotBlank(message = "客户姓名不能为空")
    private String customerName;

    /**
     * 客户电话（必填；格式校验与 agent 下单路径一致，保证订单携带有效手机号——
     * 用于售后联系、客户绑定归属回填、以及物流查询手机尾号）
     */
    @NotBlank(message = "客户电话不能为空")
    @Pattern(regexp = "^1[3-9]\\d{9}$", message = "手机号格式不正确，请输入11位中国大陆手机号")
    private String customerPhone;

    /**
     * 客户地址（**表单路径必填**，issue #5840 —— 判在 {@code OrderController.createOrder} 的
     * {@code requireFormOnlyFields}）。
     *
     * <p>用户 2026-10-01 逐字：「物流信息改成客户信息，不能只校验物流，**客户信息都是必填**」。
     * 收敛前它**没有任何注解**（姓名 / 手机号有）⇒ 绕过表单直调 API 即可落一张没有收货地址的单
     * —— 而地址是发货的唯一依据（订单详情 / 发货页 / 物流面单都读它）。</p>
     *
     * <p>🔴 <b>为什么必填判在 Controller 而不是本 DTO 的 {@code @NotBlank}</b>（实测踩过）：
     * agent 路径（{@code createOrderForAgent}）是<b>手工 new 本类</b>再调 service，而
     * {@code OrderDtoContractTest}（「校验双写消除」）钉着一条契约 ——
     * <b>「工具侧合法载荷在服务端必须零违规」</b>。C 端米宝/生意管家的自助下单<b>不采集</b>地址与物流
     * （{@code order_create} 工具 schema 的 required 只有 name/phone/items）⇒ 在本 DTO 上加
     * {@code @NotBlank} 会让「合法 agent 载荷」当场变成非法（判据实跑：{@code legalAgentPayloadHasNoViolations}
     * 与 {@code legalWirePayloadFromToolDeserializesAndValidates} 双双判红，外加 12 条既有建单用例）。
     * ⇒ 这是**表单路径专属**的准入，落在 Controller 才是它该在的层。</p>
     */
    private String customerAddress;

    /**
     * 收货——物流类型（issue #4872）：{@code express} 快递 / {@code logistics} 物流专线
     * （与 {@code order_logistics.logistics_type} V47 / #3984 同词表）。
     *
     * <p><b>未经 #5840 之前</b>：未传 ⇒ 服务端不写该列（落列默认 {@code 'express'}）—— 不猜调用方意图。
     * 「未指定」与「快递」仍是两个真值（缺省值一字未改、也不编造）。</p>
     *
     * <p>🔴 <b>#5840 起：表单路径必填</b>（用户 2026-10-01 就本题选定「两个物流字段也必填」）——
     * 覆盖 #4872 的「可选」口径，改的是<b>准入</b>而不是字段语义。判在 Controller，理由同
     * {@link #customerAddress}（agent 路径不采集它 ⇒ 本 DTO 必须继续接受工具侧载荷）。</p>
     *
     * <p>⚠️ 单侧字段（wire 契约）：ai-agent 的 {@code order_create} 工具 schema 目前不采集它
     * ⇒ agent 路径不填、走列默认；登记见 {@code OrderDtoContractTest} 的
     * {@code REGISTERED_SINGLE_SIDED_FIELDS}。</p>
     */
    private String logisticsType;

    /**
     * 收货——物流/快递公司（issue #4872）：如「顺丰」「四季安」。
     * <b>未传 ⇒ 不写</b>（列可空），不填默认值、不猜。
     *
     * <p>🔴 <b>#5840 起：表单路径必填</b>（同 {@link #logisticsType}，用户裁定「两个物流字段也必填」）。</p>
     */
    private String logisticsCompany;

    /**
     * 备注
     */
    private String remark;

    /**
     * 下单用户 ID（可选；C 端米宝下单时绑定真实用户，供数据隔离查询）
     */
    private String userId;

    /**
     * 实收款（用户输入的实际收款金额，默认等于订单总额）
     */
    private BigDecimal actualAmount;

    /**
     * 优惠金额（默认 0；应收 totalAmount - 优惠 discountAmount 应等于实收 actualAmount）
     */
    private BigDecimal discountAmount;

    /**
     * 收款方式（V254，issue #10357）：复用财务支付方式词表（{@code wechat} 微信 / {@code alipay} 支付宝 /
     * {@code bank_transfer} 银行转账 / {@code cash} 现金 / {@code other} 其他）。
     * 不传 / 空白 ⇒ 不写列（NULL = 未采集、不猜）。
     *
     * <p>⚠️ 单侧字段（wire 契约）：ai-agent 的 {@code order_create} 工具 schema 不采集它，
     * 登记见 {@code OrderDtoContractTest} 的 {@code REGISTERED_SINGLE_SIDED_FIELDS}。</p>
     */
    private String paymentMethod;

    /** 银行转账（哪家银行）/ 其他（自定义说明）的备注（≤64 字；其余方式忽略）。 */
    private String paymentMethodRemark;

    /**
     * 订单级**加急标记**（V120，issue #5177）。
     *
     * <p>{@code null} / 不传 ⇒ <b>不加急</b>（服务器**不写该列** ⇒ 落列默认 {@code FALSE}）
     * —— **缺省值不变**：不填的行为与今天**逐字相同**（不启用池化、逐单派、错误文案都不动）。</p>
     *
     * <p>🔴 与售后工单的 {@code priority} **不共享来源、不联动、不派生**（用户裁定：
     * 「加急不能跟售后工单绑定，得在订单上直接做」）。它**只影响是否入池/派单时机**，
     * 不参与任何金额计算（对客价格、售价、成品口径逐值不变）。</p>
     *
     * <p>⚠️ <b>单侧字段（wire 契约）</b>：ai-agent 的 {@code order_create} 工具 schema 目前
     * **不采集**它（agent 路径不填、走列默认 ⇒ 与今天逐字相同）；登记见
     * {@code OrderDtoContractTest} 的 {@code REGISTERED_SINGLE_SIDED_FIELDS}。</p>
     */
    private Boolean isUrgent;

    /**
     * **交付日期**（V120，issue #5177；issue #10465 起默认 +7 天、支持显式清空）。
     *
     * <p>三态（建单）：{@code null} / 不传 ⇒ 服务端取业务日 + 7 个自然日；
     * {@code ""} ⇒ 显式未指定（不写该列）；{@code YYYY-MM-DD} ⇒ 该日期；其它形态 ⇒ 422。
     * 消费者 = 批量派单排序（交付日期升序、NULL 排最后）。</p>
     *
     * <p>⚠️ <b>单侧字段（wire 契约）</b>：同 {@link #isUrgent}（agent 工具 schema 不采集，
     * 单侧登记见 {@code OrderDtoContractTest}）。</p>
     */
    private String requiredDeliveryDate;

    /**
     * **外发加工标记**（V194，issue #7746 的后续裁定）。
     *
     * <p>{@code null} / 不传 ⇒ **不写列**（落默认 FALSE = 本厂自做，与今天逐字相同）；
     * {@code true} ⇒ 该单不进成批候选、进派单页「外发区」逐单立即派，派单时必须选承接方。
     * 它**只影响是否入池/派单时机**，不参与任何金额计算。</p>
     */
    private Boolean isOutsourced;

    /**
     * **安装小区**（issue #7856；用户 2026-10-26 逐字需求：「窗帘的安装位置…还有客户要求我们备注
     * 窗帘未来安装给哪个小区」）。
     *
     * <p>语义 = 这批帘子最终装进的那一户人家所在的**小区**（可带楼栋 / 单元 / 门牌）。
     * 🔴 **不是收货地址**（货是发给下单的窗帘店）、不是客户所在地 —— 两个地址是**两个事实**。
     * 只上纸（水洗唛 / 发货标签 / 入库标签），**不参与**算料 / 计价 / 派工 / 库存 / 检索。</p>
     *
     * <p>🔴 <b>它不是订单表的基础字段</b>（用户 2026-10-26 当场裁定「不能作为订单基础字段吧？」）：
     * 落点是 {@code order_items.processing_info.installCommunity}（已登记的 JSONB 扩展点，
     * 与 {@code formulaText} / {@code remark} 同一层）⇒ <b>数据库零迁移</b>。写入由
     * {@code OrderService.persistOrderItems} 这一个写点**扇出到该单每一行**（同一个字符串，
     * 供加工单快照逐行固化、纸面逐行打印）；读面用「第一条非空」收敛回订单级。
     * 件级的「安装位置」由明细行的 {@code processingInfo.installRoom} 承载（同一载体）。</p>
     *
     * <p>校验（服务端唯一实现点 = {@code OrderInstallInfo}）：去首尾空白、内部换行/制表折叠为
     * 一个空格、≤40 字；超长 **422**。{@code null} / 空白 ⇒ <b>不落键</b>（缺值不印）。</p>
     *
     * <p>⚠️ <b>单侧字段（wire 契约）</b>：ai-agent 的 {@code order_create} 工具 schema 不采集它
     * （C 端米宝澄清清单里没有这个问题）⇒ 登记在 {@code OrderDtoContractTest} 的
     * {@code REGISTERED_SINGLE_SIDED_FIELDS}（不登记 ⇒ 「未登记的单侧字段」判红）。</p>
     */
    private String installCommunity;

    /**
     * 订单明细列表
     */
    @NotEmpty(message = "订单明细不能为空")
    @Valid
    private List<OrderItemRequest> items;

    /**
     * 订单明细请求 DTO
     */
    @Data
    public static class OrderItemRequest {

        /**
         * 商品ID
         */
        private String productId;

        /**
         * 商品名称
         */
        @NotBlank(message = "商品名称不能为空")
        private String productName;

        /**
         * 数量（issue #3666 放宽为 DECIMAL(10,2)/BigDecimal；issue #3682 收紧下限为 1）：
         * 口径按计价方式——per_meter=米数、per_set=件数、per_area=宽×高（㎡）。
         * 这些口径**不都是整数**（2.8m × 3m = 8.4 ㎡），Integer 会截断成 8 →
         * 30 元/㎡ 的刺绣工艺少收 12.00 元。与 base_price/amount 的金额口径一致。
         *
         * <p>下限为什么是 1（而不是「&gt; 0」）：`OrderService` 对 quantity 取整数部分驱动
         * 库存/销量（`:1051` 库存校验 / `:1408` `deductStock` / `:1409` `increaseSalesCount`）
         * —— 0.5 → `needed = 0` 校验恒通过、扣 0 库存、销量 +0 → **订单成交但库存/销量零变动
         * 且无任何告警**。下限与表单页 `orders/new/page.tsx` 的 `min={1}` 同口径。</p>
         */
        @NotNull(message = "数量不能为空")
        @DecimalMin(value = "1", message = "数量不能小于 1")
        private BigDecimal quantity;

        /**
         * 单价
         */
        @NotNull(message = "单价不能为空")
        @Positive(message = "单价必须大于 0")
        private BigDecimal unitPrice;

        /**
         * 宽度(米)
         *
         * <p>非负（issue #4089 · A17 收敛，分歧 D6）：收敛前该边界**只有 ai-agent 工具侧**有
         * （schema {@code minimum: 0} + 本地 {@code _reject_invalid_amount}），服务端裸
         * {@code BigDecimal} 零注解 —— 绕过工具直调即可落负宽度，而负尺寸会进面积/单价数学
         * （{@code per_area} 按宽×高计价）。唯一生产者本就只发非负值，故对合法输入零影响。</p>
         */
        @DecimalMin(value = "0", message = "宽度不能为负数")
        private BigDecimal width;

        /**
         * 高度(米)
         *
         * <p>非负（issue #4089 · A17 收敛，分歧 D6）：与宽度同口径，见上。</p>
         */
        @DecimalMin(value = "0", message = "高度不能为负数")
        private BigDecimal height;

        /**
         * **安装位置**（issue #7856，**件级** = 一行 = 一扇窗）：这一扇窗装在那户人家的哪个空间
         * （主卧 / 次卧 / 客厅 / 阳台 …）。
         *
         * <p>🔴 **不是部位/帘种**（布帘 / 纱帘 / 帘头 = {@code processingInfo.curtainType}）——
         * 两个事实。也不是房间 {@code processingInfo.room}（那是下单行的另一个键）。</p>
         *
         * <p>落点 = 本行 {@code processing_info.installRoom}（**已登记** JSONB 顶层键，与
         * {@code formulaText} / {@code remark} 同层 ⇒ <b>数据库零迁移</b>）；本字段是**API 级的显式入口**
         * （前端不必自己往 JSONB 里塞），服务端在 {@code OrderService.persistOrderItems} 这一个写点落键。
         * 与 {@code processingInfo.installRoom} 同时给时**本字段优先**（显式 &gt; 自由字典）。</p>
         *
         * <p><b>可选</b>（用户 2026-10-26：「C 端/客服收单允许先空、后台再补」）：不传 ⇒ 不落键
         * （不写空串）。校验：去空白 / 折叠内部换行 / ≤12 字，超长 422。</p>
         */
        private String installRoom;

        /**
         * 加工项详情 JSON
         */
        private Object processingInfo;

        /**
         * 本行售卖方式（**订单级偏好**，V111）：{@code bulk_cut}(散剪) / {@code full_roll}(整卷)。
         *
         * <p>用户裁定 2026-09-21：「在订单中再体现<b>客户要求优先整卷发货</b>」。它是<b>顾客要求</b>，
         * 不是 SKU 维度（SKU 组合只有 颜色 × 门幅）⇒ 与 {@code processingInfo.sellingMethod}
         * 同义，此处是**列**形态。{@code null} = 下单未指定（**不猜**）。</p>
         */
        private String sellingMethod;

        /**
         * 整卷数（V111）：优先整卷发货时发出的整卷数。
         *
         * <p>🔄 <b>2026-10-01（issue #5846）口径改判：<u>显式 &gt; 派生 + 缺的那半回落</u></b>。
         * 用户裁定 A（原话：「订单中售卖整卷布料时，应该有卷数和实际米数两字段」）之前，本字段
         * <b>由服务端按货号 {@code products.roll_length_m} 计算，调用方传了也会被覆盖</b>；现在：</p>
         * <ul>
         *   <li>给了本字段 ⇒ <b>采用</b>（不再被派生覆盖）；</li>
         *   <li>没给 ⇒ {@code floor(quantity / effectiveLength)}，其中
         *       {@code effectiveLength = 显式 rollLengthM ?? 商品 roll_length_m}
         *       —— 卷长两边都没有 ⇒ 本字段保持 {@code null}（未分配，<b>不猜</b>）。</li>
         * </ul>
         *
         * <p>🔴 <b>「成对」不是前提</b>（用户 2026-10-01 二次裁定<b>取消成对契约</b>）：
         * 只给卷数（哪怕卷长两边都没配）、只给每卷米数、两个都给 —— 三种都合法，
         * 缺的那一半走回落。见 {@code OrderSharedParts.applyRollAllocation} 与
         * {@code ProductRollAllocation.resolve}（回落点唯一）。</p>
         *
         * <p>🔴 <b>不变式（改判后仍一字不动）</b>：一次分配里<b>同一个字段只有一个权威来源</b>
         * （<b>显式 XOR 派生</b>）—— 不允许「同一单两个整卷数」。类级元守卫见
         * {@code OrderRollAllocationAuthorityTest}（写入点唯一 / 回落点唯一 / 派生入口唯一）。</p>
         *
         * <p>🔻 <b>新的合法态</b>：显式给了本字段、而卷长两边都没有 ⇒ {@code roll_count = 本值}、
         * {@code roll_length_m = null} —— 「客户要 N 卷」是<b>真实意图</b>（不是未分配，
         * 也不是「一卷 0 米」）。</p>
         *
         * <p>{@code 0} 是<b>真实结论</b>（全散剪），与「没给」（{@code null} = 走派生）两回事
         * ⇒ 本字段必须是可空对象类型（不允许写成 primitive {@code int}）。
         * 声明为 {@link BigDecimal}（而不是 {@code Integer}）是为了能<b>拒绝</b> {@code 2.5}：
         * Jackson 默认 {@code ACCEPT_FLOAT_AS_INT=true}，声明成 {@code Integer} 会把
         * {@code 2.5} <b>静默截断成 2 卷</b>；现在它原样落到服务端并由
         * {@code intValueExact()} 显式 422。</p>
         */
        @DecimalMin(value = "0", message = "卷数不能为负数")
        private BigDecimal rollCount;

        /**
         * <b>每卷实际米数</b>（V111 的「1 卷 = 多少米」快照；issue #5846 起可<b>由客户端显式录入</b>）：
         * 下单页默认带出商品 {@code products.roll_length_m}，也允许改成**这一批的实际米数**
         * （行业卷长是区间值，「一卷 60 米<i>左右</i>」⇒ 实际米数 ≠ 卷数 × 卷长是常态）。
         *
         * <p>它是 {@code effectiveLength} 的<b>显式来源</b>（优先于商品值）：给了 ⇒ 采用并作为快照落库
         * （订单是快照不是视图 ⇒ 货号后来改卷长不改变历史单的口径）；没给 ⇒ <b>回落</b>商品当前值；
         * 两边都没有 ⇒ {@code roll_length_m} 保持 {@code null}（<b>不猜</b>）。
         * <b>只给本字段、不给卷数</b>也是合法的：服务端据此派生卷数（{@code floor(quantity / 本值)}）。</p>
         */
        @DecimalMin(value = "0", inclusive = false, message = "每卷米数必须大于 0")
        private BigDecimal rollLengthM;

        /**
         * 小计
         *
         * <p>必填（issue #4089 · A17 收敛）：收敛前 agent 侧 DTO 是平行定义且 {@code subtotal} 可选，
         * 表单侧必填 —— 同一字段两种必填性（分歧 D3）。收敛为单一类型后取**更严**的一份：
         * ai-agent 工具 schema 也把 {@code subtotal} 放在 {@code required} 里（唯一生产者本来就必传），
         * 故对 agent 路径**不产生新增摩擦**，只是让服务端与工具侧同口径。</p>
         */
        @NotNull(message = "小计不能为空")
        @Positive(message = "小计必须大于 0")
        private BigDecimal subtotal;
    }
}
