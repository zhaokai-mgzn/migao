package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.dto.ShipmentListRow;
import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.OrderShipment;
import com.migao.admin.entity.FinishedGoodsStock;
import com.migao.admin.entity.OrderShipmentItem;
import com.migao.admin.entity.Product;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.OrderItemMapper;
import com.migao.admin.mapper.OrderLogisticsMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.mapper.OrderShipmentItemMapper;
import com.migao.admin.mapper.OrderShipmentMapper;
import com.migao.admin.mapper.OrderShipmentQueryMapper;
import com.migao.admin.mapper.ProcessingOrderMapper;
import com.migao.admin.mapper.ProductMapper;
import com.migao.admin.time.BusinessClock;
import com.migao.admin.worker.WorkerIdentity;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ThreadLocalRandom;

/**
 * 工人可达的发货面（issue #5648）：拍照生成发货单 + {@code packed}/{@code shipped} 闭环 + 发货明细。
 *
 * <h2>它拥有什么（真值 owner 声明）</h2>
 * <p>🔴 「<b>发货明细（实发套 / 件 / 卷）</b>」这个真值的<b>唯一 owner = 本服务 + 它背后的两张表</b>
 * （{@code order_shipments} / {@code order_shipment_items}）。issue #5651（A4 加工单 / 销售单三联纸）
 * 只**消费** {@link #readShipment}，不得另建第二份投影 —— 否则就是「同一真值两处投影」，
 * 两处迟早对不上，而这条真值直接决定「少发/错发」能不能核。</p>
 *
 * <h2>三条硬口径（都有会红的判据）</h2>
 * <ol>
 *   <li><b>加工单守卫不许被绕过</b>（issue #3340）：发货前调
 *       {@link OrderShipGuard#assertProcessingCompletedBeforeShip}，且**在任何写之前**。
 *       判定本体与商家侧那条路**同一份实现**（不复制守卫）。</li>
 *   <li><b>发货动作与状态变更同事务</b>：整个 {@link #ship} 是一个
 *       {@code @Transactional(rollbackFor = Exception.class)} 方法；状态流转是**最后一步**，
 *       它失败（并发变更）⇒ 抛 ⇒ 整笔回滚 ⇒ 不出现「明细写了但状态没变」。</li>
 *   <li><b>识别不确定 ⇒ 不预填</b>：识别只回候选（{@link #recognize} **不落库**），
 *       工人确认后随发货请求提交；服务端**不替工人猜**任何数量/单位。</li>
 * </ol>
 *
 * <h2>与 {@link OrderService#shipWithLogistics} 的关系</h2>
 * <p>那条是**商家侧**的原子发货入口（记物流 + 流转状态）。本服务是**工人侧**的：多做了
 * 「打包态」「发货明细（实发数量）」「照片/识别留痕」三件事。物流写入复用**同一份**
 * {@link OrderLogisticsWriter}（不复制「存在则更新、否则新建」口径与发货人规则）。商家侧那条路
 * **也经本服务的 {@link #recordMerchantShipment} 落发货单**（issue #6171 用户裁定「商家发货要建发货单」）
 * —— 真值的 owner 只有这一份，第二条路只**调用**它。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class OrderShipmentService {

    /** 幂等端点标识（同键跨端点复用会留下可查证据，见 {@code ClientRequestIdService}）。 */
    public static final String ENDPOINT_PACK = "POST /api/worker/shipment/orders/{orderId}/pack";
    public static final String ENDPOINT_SHIP = "POST /api/worker/shipment/orders/{orderId}/ship";
    public static final String ENDPOINT_UNPACK = "POST /api/worker/shipment/orders/{orderId}/unpack";
    /**
     * 商家/生产发货路（issue #6157）。这条路的幂等判定在 {@code ProductionController.ship}
     * （它才是端点 owner），**复用**同一份 {@link ClientRequestIdService} 与同一张
     * {@code client_request_keys} 表 —— 不新造第二套幂等机制。
     */
    public static final String ENDPOINT_SHIP_ADMIN = "POST /api/admin/production/orders/{orderId}/ship";

    /** 整单出库完成（issue #10135）：成品出库单预览里的「出库完成」按钮。 */
    public static final String ENDPOINT_OUTBOUND_COMPLETE =
            "POST /api/worker/shipment/orders/{orderId}/outbound-complete";

    /** 发货单来源：工人拍照识别生成。 */
    public static final String SOURCE_WORKER_PHOTO = "worker_photo";
    /** 发货单来源：工人手工录入（识别不确定/没拍照时的兜底，**不是降级**）。 */
    public static final String SOURCE_WORKER = "worker";
    /**
     * 发货单来源：商家/生产发货路（issue #6171）。取值是 {@code db/init/schema.sql} 里
     * {@code order_shipments.source} 注释**逐字预留**的 {@code admin} —— **不新造取值、不改 schema**。
     */
    public static final String SOURCE_ADMIN = "admin";

    /**
     * 商家路实发数量的**单位兜底**：订单行没有可查单位的商品货号（商品被删 / 无 {@code product_id}）时用它。
     *
     * <p>它与列默认值**同值**（{@code products.unit VARCHAR(32) DEFAULT '件'}）—— 即「商品不存在时的单位」
     * 在库里就是这个值，不是新造的语义。取不到单位就拒绝发货会挡住一张本来能发的单，代价大于收益；
     * 而**默认值不可达**（有 {@code product_id} 就查得到）时本兜底不生效。</p>
     */
    public static final String UNIT_FALLBACK = "件";

    /** 幂等回放的标记键（调用方据此区分「首次执行」与「同键回放」）。 */
    public static final String REPLAYED_KEY = "replayed";

    /**
     * 允许发起发货的起始状态（工人路：{@code packed} 是正常路径，另两条 = 车间里一步到底的小单）。
     *
     * <p>🔴 <b>商家/生产发货路共用同一份</b>（issue #6171）：{@link OrderService#shipWithLogistics}
     * 的状态前置此前把这三个字面量抄了一遍 —— 抄两份就会漂移（一条路加了状态、另一条没加），
     * 而两条路都会把订单置 {@code shipped}。现在只有这一份。</p>
     *
     * <p><b>issue #10458 追加 {@code pending}</b>：未收款也可发货 —— 出库由订单闭环（发货）控制，
     * 不再由收款动作控制。未收款订单发货时由本服务/生命周期服务补扣库存与销量一次
     * （订单生成即占用库存的改造在后续库存阶段接入；在此之前 pending 发货仍需补扣）。</p>
     */
    public static final List<String> SHIPPABLE_FROM = List.of(OrderStatusTransitions.PENDING,
            OrderStatusTransitions.CONFIRMED, OrderStatusTransitions.PRODUCING, OrderStatusTransitions.PACKED);

    /**
     * 物流类型白名单（issue #8071）：{@code express} 快递 / {@code logistics} 物流专线。
     *
     * <p>与商家发货页的**同一份词表**（{@code frontend/admin-web/src/lib/logistics.ts} 的
     * {@code LOGISTICS_TYPES}、{@code order_logistics.logistics_type} 的列口径 V47 / #3984）。
     * 工人端此前不采集这一列（车间不做这个选择），用户 2026-10-29 裁定「工人端也要区分物流和快递」。</p>
     */
    private static final java.util.Set<String> LOGISTICS_TYPES = java.util.Set.of("express", "logistics");

    /** 撤销打包理由上限（与 {@code orders.close_reason} 同量级）。 */
    private static final int MAX_UNPACK_REASON = 500;

    /**
     * 发货单**列表**上限（issue #5939）—— 与入库单列表同量级（那里是 {@code LIST_LIMIT = 200}）。
     * 流水型单据不做深分页，但**绝不无界返回**。
     */
    public static final int LIST_LIMIT = 200;

    /** 发货单号当日序号计数器（issue #10466）—— 字段注入，测试切片缺省时退回进程内序列。 */
    @Autowired(required = false)
    private com.migao.admin.mapper.BusinessNoCounterMapper noCounterMapper;
    private static final java.util.concurrent.atomic.AtomicLong SHIPMENT_SEQ =
            new java.util.concurrent.atomic.AtomicLong(0);

    /**
     * 业务时钟（issue #3802）：发货时刻 {@code orders.shipped_at}（V148，issue #6262）的**唯一**取值来源。
     *
     * <p>🔴 <b>可选注入 + 默认实例，与 {@code OrderService} 同款</b>（那里也是
     * {@code @Autowired(required=false) private BusinessClock businessClock = new BusinessClock()}）：
     * 本类的构造签名被多处测试显式装配，把时钟塞进构造器会把那些装配全改一遍；而默认实例同为
     * +08 口径（{@code BusinessClock.BUSINESS_ZONE}）⇒ 行为一致，不因引入它让任何既有上下文启动失败。</p>
     *
     * <p>为什么不能在这里写 {@code OffsetDateTime.now()}：本仓 {@code BusinessClockTestSourceGuardTest}
     * 把无参的「今天 / 现在」读取（日期、日期时间、时刻三种）与业务时区字面量判为 FORBIDDEN ——
     * 「发货时刻」正是那种「同一概念两处口径」的入口（它会被拿去和业务「现在」相减算 N 天）。</p>
     */
    @Autowired(required = false)
    private BusinessClock businessClock = new BusinessClock();

    private final OrderMapper orderMapper;
    private final OrderItemMapper orderItemMapper;
    private final OrderLogisticsMapper orderLogisticsMapper;
    private final OrderShipmentMapper orderShipmentMapper;
    private final OrderShipmentItemMapper orderShipmentItemMapper;
    private final ProcessingOrderMapper processingOrderMapper;

    /** 单据联动工序（issue #7165）：字段注入的理由 = 本类构造签名被多处测试显式装配。 */
    @Autowired(required = false)
    private DocumentOperationLinkage documentOperationLinkage;
    private final ClientRequestIdService clientRequestIdService;
    private final ImageRecognitionClient imageRecognitionClient;
    private final ObjectMapper objectMapper;
    /**
     * 商品货号的**计价单位**（{@code products.unit}）—— 商家路实发数量的单位来源（issue #6171）。
     *
     * <p>🔴 <b>可选注入（{@code @Autowired(required = false)}），不进构造参数</b>：本类的构造签名被
     * 多处测试显式装配（{@code new OrderShipmentService(...)}），把「只有商家路用得到的一个只读查表」
     * 塞进构造器会把那些装配全部改一遍（同 #4308 的「不复制第二份装配」口径）。字段为 null 时
     * 商家路退化为 {@link #UNIT_FALLBACK} —— 而**工人路完全不读它**（工人自己给单位）。</p>
     */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private ProductMapper productMapper;
    /** 发货单**列表**聚合读面（issue #5939）。⚠️ 声明在最后：Lombok 生成的位置参数构造器按字段序。 */
    private final OrderShipmentQueryMapper orderShipmentQueryMapper;

    /**
     * 成品库存（V196 / issue #7750）：打包 ⇒ 成品入库 + 分配仓位；发货 ⇒ 成品出库；撤销打包 ⇒ 冲销。
     *
     * <p>三个时点都**挂在本服务已存在的状态迁移之后/之前**（同一事务）：打包/发货/撤销的状态
     * CAS 只放行一次 ⇒ 成品单据不会重复生成。见 {@link FinishedGoodsService} 的时点说明。</p>
     */
    private final FinishedGoodsService finishedGoodsService;

    /**
     * 原料出库单（issue #10408）：整卷面料单发货时留痕（**不重复扣库存**——订单确认支付时已扣）。
     * 可选注入，理由同 {@link #productMapper}：本类构造签名被多处测试显式装配；生产装配时一定注入。
     */
    @Autowired(required = false)
    private OutboundOrderService outboundOrderService;

    /**
     * 发货单落成后的**客户告知短信**通知点（issue #9889）。
     *
     * <p>可选注入（{@code @Autowired(required = false)}）的理由同 {@link #productMapper}：
     * 本类构造签名被多处测试显式装配，把「只是发一条通知」的东西塞进构造器会把那些装配全改一遍。
     * 字段为 {@code null}（手工装配 / 未启用）⇒ 跳过；⚠️ 它本身是 fail-soft 的
     * （{@link ShipmentNoticeNotifier#notifySafely}），**永不**让发货失败。</p>
     */
    @Autowired(required = false)
    private ShipmentNoticeNotifier shipmentNoticeNotifier;

    /**
     * 出库判定（issue #10071）：全部成品件已打包入库 ⇒ 可发货（即使工序没有全部报满）。
     * 可选注入（不扩构造签名，既有装配的测试不受影响；{@code null} ⇒ 走旧判据）。
     */
    @Autowired(required = false)
    private FinishedGoodsReadinessService finishedGoodsReadinessService;

    /**
     * 未付款发货（issue #10458）：pending 订单从未扣过库存/销量，发货时补扣一次。
     * 字段注入（不扩构造签名）；生产装配一定注入。pending 发货路径若未装配则 fail-closed。
     */
    @Autowired(required = false)
    private OrderStockService orderStockService;

    // ══════════════════════════════════════════════════════════════════════════════
    // 拍照识别（**不落库**，与 #5321 的页面快通道同一份内核）
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 拍照识别：图 → 订单行 / 商品标签上的**文字**候选（不落库、不提交）。
     *
     * <p>链路选择（issue #5648 裁定「识别订单行 / 商品标签」，本单**复用**而非新造）：
     * 走 {@link ImageRecognitionClient} → ai-agent 的
     * {@code POST /api/internal/vision/recognize} → {@code app/vision/recognizer.py}，
     * 只把 target 换成 {@code shipment}。理由：</p>
     * <ul>
     *   <li>「不确定 ⇒ 不预填」的判据（{@code TARGET_POLICY.min_confidence} + 逐格留空理由 +
     *       {@code [图片识别]} 标注）**已经在那一份实现里落码**；新造一条链 = 把这份判据复制一份，
     *       而两份判据迟早分叉（分叉方向：某一条链开始编造数量）。</li>
     *   <li>#5052 的识别链是「条码解码优先 → vision 兜底」；本单按裁定是**文字识别**为主
     *       ⇒ 不引入前端条码解码依赖（全仓 {@code jsqr}/{@code zxing} 零命中，引入即新依赖），
     *       直接走 vision —— **target 不同，基建同一份**。</li>
     * </ul>
     * <p>🔴 工人路径**只认 {@code shipment} 这一个 target**（不给工人开 {@code product}/{@code order}
     * 的识别入口 —— 那是建品/建单页的能力，属商家面）。</p>
     */
    public ImageRecognitionClient.ImageRecognitionResult recognize(List<String> images) {
        return imageRecognitionClient.recognize(OrderShipmentTarget.SHIPMENT, images);
    }

    /** 工人发货识别的 target 名（**唯一字面量**：Java 侧与 ai-agent 的 {@code TARGET_FIELDS} 同名）。 */
    public static final class OrderShipmentTarget {
        public static final String SHIPMENT = "shipment";

        private OrderShipmentTarget() {
        }
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 打包（工人）
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 打包：{@code confirmed|producing → packed}，并落服务端留痕（谁、何时）。
     *
     * <p>口径（用户 2026-09-26 裁定「打包与发货都是工人的动作」）：{@code packed} 由工人在 H5 推进；
     * 非法起始状态（如 {@code pending → packed}）由 {@link OrderStatusTransitions} 拒绝。
     * 打包**不**调加工单守卫 —— 那条守卫的语义是「没加工完不许**发走**」，不是「不许打包」
     * （挡住打包只会让工人多跑一趟，不减少任何风险）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> pack(String orderId, Long tenantId, String clientRequestId,
                                    WorkerIdentity identity) {
        requireWorker(identity);
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_PACK)) {
            return replay(tenantId, clientRequestId, orderId);
        }
        Map<String, Object> result = doPack(orderId, tenantId, identity);
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return result;
    }

    private Map<String, Object> doPack(String orderId, Long tenantId, WorkerIdentity identity) {
        Order order = loadOrder(orderId, tenantId);
        String current = order.getStatus();
        OrderStatusTransitions.assertTransitionAllowed(current, OrderStatusTransitions.PACKED);

        OrderShipment shipment = activeShipment(orderId, tenantId)
                .orElseGet(() -> newShipment(order, SOURCE_WORKER));
        shipment.setPackedAt(OffsetDateTime.now());
        shipment.setPackedByWorkerId(identity.workerId());
        shipment.setPackedByWorkerName(identity.workerName());
        persist(shipment);

        int rows = transition(orderId, current, OrderStatusTransitions.PACKED);
        if (rows == 0) {
            throw BusinessException.validationError("订单状态已并发变更，请刷新后重试");
        }
        // 成品入库不在这里做（issue #10348）：整单打包不得把全单成品一次性入库；
        // 成品入库只来自「打包工序报工」（按当前扫到的套/件入库，见 FinishedGoodsService#receiveByScanReport）。
        log.info("[发货] 订单打包状态已流转: orderId={}, shipmentNo={}, worker={}",
                orderId, shipment.getShipmentNo(), identity.workerName());
        return resultOf(orderId, tenantId, OrderStatusTransitions.PACKED, shipment, List.of());
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 发货（工人）—— 一个动作=一个原子入口
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 发货：记**实发**明细 + 物流 + 原子流转 {@code shipped}（一次事务）。
     *
     * <p><b>为什么是一个入口而不是复用两个端点</b>：与
     * {@link OrderService#shipWithLogistics} 同一条理由 —— 「记明细」「记单号」「改状态」分成三次调用，
     * 中间失败就是「有单号没发货」或「记了实发但状态没变」的静默不一致。发货是**一个动作**。</p>
     *
     * <p>body（字段面与订单行既有列**同名**，不许自造第二套口径）：</p>
     * <pre>
     * {
     *   "trackingNo": "SF123",                 // 必填（没有单号的"发货"在车间不可核对）
     *   "logisticsCompany": "顺丰",             // 可空 ⇒ 取既有物流记录的承运商
     *   "logisticsType": "logistics",          // 可空：express 快递 / logistics 物流专线（issue #8071）
     *   "photoRefs": ["https://..."],          // 可空（手工录入时没有照片，是**正常路径**不是降级）
     *   "recognition": { ... },                // 可空：识别留痕原样搬运
     *   "items": [                             // 必填非空
     *     {"order_item_id": "...", "product_name": "...",
     *      "shipped_quantity": 12.5, "unit": "米", "set_count": null, "roll_count": null}
     *   ]
     * }
     * </pre>
     *
     * <p>🔴 <b>缺值不猜</b>：{@code shipped_quantity} 必须由人给（识别不确定就不预填）；
     * {@code unit} 必须显式给（不从订单行推算 —— 推算错了就是记错单位）；
     * {@code set_count}/{@code roll_count} 缺省为 {@code null}（**不填 0**：0 是「一件都没发」的
     * 另一个意思）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> ship(String orderId, Map<String, Object> body, Long tenantId,
                                    String clientRequestId, WorkerIdentity identity) {
        requireWorker(identity);
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_SHIP)) {
            return replay(tenantId, clientRequestId, orderId);
        }
        Map<String, Object> result = doShip(orderId, body, tenantId, identity);
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return result;
    }

    private Map<String, Object> doShip(String orderId, Map<String, Object> body, Long tenantId,
                                       WorkerIdentity identity) {
        Order order = loadOrder(orderId, tenantId);
        String current = order.getStatus();
        if (!SHIPPABLE_FROM.contains(current)) {
            throw BusinessException.validationError(String.format(
                    "当前状态（%s）不可发货：仅 %s 可发货",
                    OrderStatusTransitions.label(current),
                    SHIPPABLE_FROM.stream().map(OrderStatusTransitions::label).toList()));
        }

        String trackingNo = text(body, "trackingNo");
        if (!StringUtils.hasText(trackingNo)) {
            throw BusinessException.validationError("货运单号不能为空");
        }
        String company = text(body, "logisticsCompany");
        if (!StringUtils.hasText(company)) {
            List<com.migao.admin.entity.OrderLogistics> existing =
                    orderLogisticsMapper.selectByOrderId(orderId, tenantId);
            company = (existing == null || existing.isEmpty()) ? null : existing.get(0).getLogisticsCompany();
        }
        if (!StringUtils.hasText(company)) {
            throw BusinessException.validationError("承运商不能为空（客户档案未带出常用物流时需显式选择）");
        }
        // 物流类型（issue #8071）：**非空且不在白名单 ⇒ 422，且在任何写之前**（不静默落默认值 ——
        // 把物流专线单记成快递，正是本单要消灭的那件事）。**缺席 / 空串不拒绝**：老工人端根本不发
        // 这个键，「没这句话」≠「说了个坏值」⇒ 与商家路（{@code OrderController.updateLogistics}）同口径。
        String logisticsType = text(body, "logisticsType");
        if (StringUtils.hasText(logisticsType) && !LOGISTICS_TYPES.contains(logisticsType.trim())) {
            throw BusinessException.validationError(String.format(
                    "无效的物流类型: %s（只接受 express 快递 / logistics 物流专线）", logisticsType.trim()));
        }

        List<OrderItem> orderItems = OrderShipGuard.loadOrderItems(orderItemMapper, orderId, tenantId);
        List<OrderShipmentItem> details = parseDetails(body, orderId, tenantId, orderItems);

        // 🔴 两条发货写面不变式（issue #6157）——**在任何写之前**（判定本体 = ShipmentInvariants，路由只取数）：
        // ① 累计已发 ≤ 订单量：按 order_item_id **聚合后**比较（同一行在一个请求里出现两次 = 合计语义，
        //    不是两次独立校验 —— 实测 6+6 对上限 10 曾被放行）；两侧夹住：恰好发满放行、超一分拒绝；
        // ② 列精度不容吃数据：0.001 被 numeric(10,2) 吃成 0.00 且仍 200 = 「已发货但实发 0」⇒ 拒绝。
        assertQuantities(orderId, tenantId, orderItems, details);

        // issue #7165：发货单 = 发货工序的完成动作 —— 先联动完成「发货/外帘发货」工序（工人端计件），
        // 再走加工单守卫（否则有发货工序的单会被守卫先拒）。无该工序 ⇒ 零副作用。
        if (documentOperationLinkage != null) {
            documentOperationLinkage.completeShippingOperations(order, identity, tenantId);
        }

        // 🔴 加工单守卫（issue #3340）——**在任何写之前**。判定本体与商家侧那条路同一份实现。
        // issue #10071 + 2026-12-18 口径修正：成品帘订单须本单全部成品件已在库；
        // 卖布单 / 存量无部位码单（三态 null）保留既有作业单完成判定。
        Boolean finishedCurtainReady = finishedGoodsReadinessService == null ? null
                : finishedGoodsReadinessService.finishedCurtainReady(order, tenantId);
        OrderShipGuard.assertProcessingCompletedBeforeShip(
                orderItemMapper, processingOrderMapper, objectMapper, order, finishedCurtainReady);
        // issue #10458：未付款（pending）也可发货；pending 从未扣过库存/销量，这里补一次。
        if (OrderStatusTransitions.PENDING.equals(current)) {
            deductStockForPendingShipment(order, current);
        }

        OrderShipment shipment = activeShipment(orderId, tenantId)
                .orElseGet(() -> newShipment(order, sourceOf(body)));
        // 一步到底（pending/confirmed/producing → shipped）时**补记** packed_at：
        // 「发出去的货必然已经被打包过」是物理事实，不补记就会留下"跳过打包"的无痕形态。
        if (shipment.getPackedAt() == null) {
            shipment.setPackedAt(OffsetDateTime.now());
            shipment.setPackedByWorkerId(identity.workerId());
            shipment.setPackedByWorkerName(identity.workerName());
        }
        shipment.setShippedAt(OffsetDateTime.now());
        shipment.setShippedByWorkerId(identity.workerId());
        shipment.setShippedByWorkerName(identity.workerName());
        shipment.setTrackingNo(trackingNo.trim());
        shipment.setLogisticsCompany(company.trim());
        shipment.setPhotoRefs(body == null ? null : body.get("photoRefs"));
        shipment.setRecognition(body == null ? null : body.get("recognition"));
        persist(shipment);

        for (OrderShipmentItem detail : details) {
            detail.setShipmentId(shipment.getId());
            orderShipmentItemMapper.insert(detail);
        }

        // 物流面复用**同一份**写入口径（存在则更新、否则新建 + 发货人只在新建时解析）。
        // 物流类型（issue #8071）：工人端也采集了 ⇒ 显式非空才覆盖既有值；**没传 ⇒ null = 本次没说这件事
        // ⇒ 不覆盖**（老工人端 / 老客户端的行为逐字不变）。
        // 发货方式（shippingMethod）工人路仍不产生（「无需物流」不是车间能做的决定）⇒ 传 null。
        OrderLogisticsWriter.upsert(orderLogisticsMapper, tenantId, orderId, company.trim(),
                trackingNo.trim(),
                new OrderLogisticsWriter.ShippingDetails(identity.workerName(),
                        StringUtils.hasText(logisticsType) ? logisticsType.trim() : null, null),
                () -> identity.workerName());

        // 成品出库（V196）：只把**已在库**的成品行出库；不在发货时补整单入库（issue #10348：
        // 成品入库只来自打包工序报工，发货不能绕过逐套打包工序）。
        List<FinishedGoodsStock> issued = finishedGoodsService.issueOnShip(
                order, tenantId, workerOperator(identity));
        // 整卷面料单（issue #10408）：无加工单，发货时补一张关联销售订单的原料出库单（只留痕，不扣库存）。
        recordFullRollOutbound(order, orderItems, workerOperator(identity));

        // 🔴 状态流转是**最后一步**：失败（并发变更）⇒ 抛 ⇒ 整笔回滚 ⇒
        // 「明细写了但状态没变」这个形态在结构上不可能出现。
        int rows = transition(orderId, current, OrderStatusTransitions.SHIPPED);
        if (rows == 0) {
            throw BusinessException.validationError("订单状态已并发变更，请刷新后重试");
        }
        log.info("[发货] 完成: orderId={}, shipmentNo={}, trackingNo={}, worker={}, 明细行={}, 成品仓位={}",
                orderId, shipment.getShipmentNo(), trackingNo, identity.workerName(), details.size(),
                issued.stream().map(FinishedGoodsStock::getBinCode).toList());
        // 发货单已落库 ⇒ 通知点（issue #9889）：事件在**事务提交后**才投递（AFTER_COMMIT），
        // 且 notifySafely 永不抛 —— 短信失败不影响本次发货。
        ShipmentNoticeNotifier.notifySafely(shipmentNoticeNotifier, order, shipment, orderItems);
        Map<String, Object> result = resultOf(orderId, tenantId, OrderStatusTransitions.SHIPPED, shipment, details);
        // 仓位号用**出库前**的在库行（发货后它们已置 shipped，不再是 in_stock）
        result.put("finished_bins", finishedBins(issued));
        return result;
    }

    /** pending 发货的库存/销量补扣（issue #10458；库存时点迁到建单占用后此补扣会退场）。 */
    private void deductStockForPendingShipment(Order order, String currentStatus) {
        if (!OrderStatusTransitions.PENDING.equals(currentStatus)) {
            return;
        }
        if (orderStockService == null) {
            throw new IllegalStateException(
                    "待付款订单发货需要补扣库存/销量，但 OrderStockService 未装配（拒绝静默跳过）");
        }
        orderStockService.deductStockAndIncreaseSales(order.getId());
    }

    /**
     * 整卷面料单发货：只为**整卷面料行**生成原料出库单（issue #10408）。
     *
     * <p>库存已在订单确认支付时扣减（{@code OrderStockService}），这里**不再扣**；若出库服务未装配，
     * fail-closed —— 不能把「整卷已发货但没有任何出库单」留成静默缺口。</p>
     */
    private void recordFullRollOutbound(Order order, List<OrderItem> orderItems, String operator) {
        List<OrderItem> fullRollItems = orderItems.stream()
                .filter(item -> OrderShipGuard.isFullRollFabricItem(objectMapper, item))
                .toList();
        if (fullRollItems.isEmpty()) {
            return;
        }
        if (outboundOrderService == null) {
            throw new IllegalStateException(
                    "整卷面料单发货必须生成原料出库单，但 OutboundOrderService 未装配（拒绝静默跳过）");
        }
        outboundOrderService.recordFullRollShipment(order, fullRollItems, operator);
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 整单出库完成（工人，issue #10135）
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 整单出库完成（issue #10135）：成品出库单预览里「出库完成」按钮的唯一写面。
     *
     * <p>与 {@link #ship} 的分工：{@code ship} 是拍照发货（要求运单号 + 实发明细）；
     * 本动作是**车间出库完成**——不要求运单号/照片/实发明细，但同样是一个原子动作：
     * 校验可发货状态 + 出库守卫（成品帘须全部成品件在库）→ 成品在库行出库并生成成品出库单
     * → 订单 {@code → shipped}（同写 {@code shipped_at}）→ 本单未取消加工单
     * {@code → outbound_completed}（出库完成终态）。订单后续仍按 {@code shipped → completed}
     * 走确认收货 / 发货后 N 天自动完成。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> completeOutbound(String orderId, Long tenantId,
                                                String clientRequestId, WorkerIdentity identity) {
        requireWorker(identity);
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_OUTBOUND_COMPLETE)) {
            return replay(tenantId, clientRequestId, orderId);
        }
        Map<String, Object> result = doCompleteOutbound(orderId, tenantId, identity);
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return result;
    }

    private Map<String, Object> doCompleteOutbound(String orderId, Long tenantId, WorkerIdentity identity) {
        Order order = loadOrder(orderId, tenantId);
        String current = order.getStatus();
        if (!SHIPPABLE_FROM.contains(current)) {
            throw BusinessException.validationError(String.format(
                    "当前状态（%s）不可出库：仅 %s 可出库",
                    OrderStatusTransitions.label(current),
                    SHIPPABLE_FROM.stream().map(OrderStatusTransitions::label).toList()));
        }
        // 发货/出库工序联动（issue #7165）：人工「出库完成」= 发货工序完成，与 ship 共用同一份。
        if (documentOperationLinkage != null) {
            documentOperationLinkage.completeShippingOperations(order, identity, tenantId);
        }
        // 🔴 出库守卫在任何写之前（与 ship 同一份）：成品帘须全部成品件已在库；
        // 卖布单 / 存量单保留作业单 completed 判定（issue #10071）。
        Boolean finishedCurtainReady = finishedGoodsReadinessService == null ? null
                : finishedGoodsReadinessService.finishedCurtainReady(order, tenantId);
        OrderShipGuard.assertProcessingCompletedBeforeShip(
                orderItemMapper, processingOrderMapper, objectMapper, order, finishedCurtainReady);
        // issue #10458：未付款（pending）也可整单出库；pending 补扣库存/销量一次。
        if (OrderStatusTransitions.PENDING.equals(current)) {
            deductStockForPendingShipment(order, current);
        }

        OffsetDateTime now = businessClock.nowOffset();
        // 加工单收口到「出库完成」终态（未取消的活跃单；0 行 = 无加工单 / 已出库完成，幂等）。
        processingOrderMapper.markOutboundCompletedByOrderId(orderId, tenantId, now);

        // 发货单留痕：快速出库不要求运单号/照片/实发明细，但谁经手、何时出库必须可查。
        OrderShipment shipment = activeShipment(orderId, tenantId)
                .orElseGet(() -> newShipment(order, SOURCE_WORKER));
        if (shipment.getPackedAt() == null) {
            shipment.setPackedAt(now);
            shipment.setPackedByWorkerId(identity.workerId());
            shipment.setPackedByWorkerName(identity.workerName());
        }
        shipment.setShippedAt(now);
        shipment.setShippedByWorkerId(identity.workerId());
        shipment.setShippedByWorkerName(identity.workerName());
        shipment.setLogisticsCompany(order.getLogisticsCompany());
        persist(shipment);

        // 成品出库：在库行置 shipped + 生成成品出库单（source=ship），与发货同一事务。
        List<FinishedGoodsStock> issued = finishedGoodsService.issueOnShip(
                order, tenantId, workerOperator(identity));
        // 整卷面料单（issue #10408）：无加工单，发货时补一张关联销售订单的原料出库单（只留痕，不扣库存）。
        recordFullRollOutbound(order,
                OrderShipGuard.loadOrderItems(orderItemMapper, orderId, tenantId),
                workerOperator(identity));

        // 状态流转最后一步：失败 ⇒ 整笔回滚（不出现「库存出了、订单没变」）。
        int rows = transition(orderId, current, OrderStatusTransitions.SHIPPED);
        if (rows == 0) {
            throw BusinessException.validationError("订单状态已并发变更，请刷新后重试");
        }
        log.info("[出库完成] tenant={}, orderId={}, worker={}, 加工单→{}, 成品仓位={}",
                tenantId, orderId, identity.workerName(), ProcessingOrderService.STATUS_OUTBOUND_COMPLETED,
                issued.stream().map(FinishedGoodsStock::getBinCode).toList());
        Map<String, Object> result = resultOf(orderId, tenantId, OrderStatusTransitions.SHIPPED,
                shipment, List.of());
        result.put("processing_status", ProcessingOrderService.STATUS_OUTBOUND_COMPLETED);
        result.put("finished_bins", finishedBins(issued));
        return result;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 撤销打包（工人）—— 具名动作，必带理由 + 留痕
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 撤销打包：{@code packed → producing}。
     *
     * <p><b>为什么它是具名动作而不是状态表里的一条边</b>（issue #5648 必须显式回答的问题）：</p>
     * <ul>
     *   <li>打包**会打错**（车间实测常态：装错单、封错箱）。若不允许撤销，唯一的出口是「继续发出去」，
     *       那是把错货发到客户手里 —— 比留痕贵得多。</li>
     *   <li>但「已打包 ⇒ 回退」是**涉责任**的动作（谁拆的包、为什么），所以它**不能**进
     *       {@link OrderStatusTransitions#STATUS_TRANSITIONS} —— 进了那张表，商家侧
     *       {@code PUT /orders/{id}/status} 就能**无理由**把已打包单一键退回生产，
     *       而那条路连理由字段都没有，留不下痕。</li>
     *   <li>⇒ 本方法 = 唯一的撤销入口：**必须带理由**（非空，≤500 字）+
     *       在发货单上留 {@code unpacked_at}/{@code unpacked_by_*}/{@code unpack_reason}。</li>
     * </ul>
     * <p>权限口径：工人侧（有效工人 session 即可，**不挂任何商家权限码**）。
     * 商家侧**不提供**撤销入口 —— 「谁打的包谁拆」是本单采纳的责任口径（若商家也要能拆，
     * 那是另一个裁定，本单不擅自扩面）。</p>
     */
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> unpack(String orderId, String reason, Long tenantId,
                                      String clientRequestId, WorkerIdentity identity) {
        requireWorker(identity);
        if (!StringUtils.hasText(reason) || reason.trim().length() > MAX_UNPACK_REASON) {
            throw BusinessException.validationError(
                    "撤销打包必须说明理由（1~" + MAX_UNPACK_REASON + " 字）—— 已打包是涉责任的状态，不留痕不给撤");
        }
        if (!clientRequestIdService.claim(tenantId, clientRequestId, ENDPOINT_UNPACK)) {
            return replay(tenantId, clientRequestId, orderId);
        }
        Map<String, Object> result = doUnpack(orderId, reason.trim(), tenantId, identity);
        clientRequestIdService.complete(tenantId, clientRequestId, result);
        return result;
    }

    private Map<String, Object> doUnpack(String orderId, String reason, Long tenantId,
                                         WorkerIdentity identity) {
        Order order = loadOrder(orderId, tenantId);
        if (!OrderStatusTransitions.PACKED.equals(order.getStatus())) {
            throw BusinessException.validationError(String.format(
                    "仅「已打包」的订单可撤销打包，当前状态: %s",
                    OrderStatusTransitions.label(order.getStatus())));
        }
        OrderShipment shipment = activeShipment(orderId, tenantId).orElseThrow(() ->
                BusinessException.validationError("未找到可撤销的打包记录，请刷新后重试"));
        shipment.setUnpackedAt(OffsetDateTime.now());
        shipment.setUnpackedByWorkerId(identity.workerId());
        shipment.setUnpackedByWorkerName(identity.workerName());
        shipment.setUnpackReason(reason);
        // 撤销后这一张发货单回到「未打包」——把 packed_* 清掉，让状态与留痕一致。
        // 🔴 issue #6157：**必须走显式 UPDATE SET 列 = NULL**，不能用 updateById ——
        // MyBatis-Plus 默认更新策略跳过 null 字段（本仓 application.yml 未声明
        // update-strategy，也无 @TableField(updateStrategy=IGNORED)）⇒ 这三处置空**静默无效**
        // （实测 fixes：撤销后仍标着 packed_at / 打包人 = 「状态与留痕不一致」）。
        orderShipmentMapper.update(null, new LambdaUpdateWrapper<OrderShipment>()
                .eq(OrderShipment::getId, shipment.getId())
                .set(OrderShipment::getUnpackedAt, shipment.getUnpackedAt())
                .set(OrderShipment::getUnpackedByWorkerId, shipment.getUnpackedByWorkerId())
                .set(OrderShipment::getUnpackedByWorkerName, shipment.getUnpackedByWorkerName())
                .set(OrderShipment::getUnpackReason, shipment.getUnpackReason())
                .set(OrderShipment::getPackedAt, null)
                .set(OrderShipment::getPackedByWorkerId, null)
                .set(OrderShipment::getPackedByWorkerName, null));
        // 内存态一并对齐：readShipment / resultOf 直接读这些 getter，留着旧值会让**响应**仍报已打包
        shipment.setPackedAt(null);
        shipment.setPackedByWorkerId(null);
        shipment.setPackedByWorkerName(null);

        // 🔴 目标状态 producing 是**有意**不在 STATUS_TRANSITIONS 里的（见方法注释）
        int rows = transition(orderId, OrderStatusTransitions.PACKED, OrderStatusTransitions.PRODUCING);
        if (rows == 0) {
            throw BusinessException.validationError("订单状态已并发变更，请刷新后重试");
        }
        // 冲销成品入库（V196）：入库单作废 + 仓位释放 —— 撤销打包后货已不在成品仓，
        // 留着在库行就是账面虚增（与「撤销打包必带理由/留痕」同一条责任口径）。
        List<String> releasedBins = finishedGoodsService.binsOfOrder(tenantId, orderId);
        int released = finishedGoodsService.reverseOnUnpack(
                order, tenantId, workerOperator(identity), reason);
        log.info("[发货] 撤销打包: orderId={}, shipmentNo={}, worker={}, reason={}, 释放仓位={}, 行数={}",
                orderId, shipment.getShipmentNo(), identity.workerName(), reason, releasedBins, released);
        Map<String, Object> result = resultOf(orderId, tenantId, OrderStatusTransitions.PRODUCING, shipment, List.of());
        result.put("released_bins", releasedBins);
        return result;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 发货（商家/生产）—— 商家路也在发货单链上留痕（issue #6171）
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 🔴 <b>商家/生产发货路落可查的发货单</b>（issue #6171，用户裁定「要建」）。
     *
     * <h2>为什么加在这里（而不是在 {@link OrderService} 里另写一份）</h2>
     * <p>「发货明细（实发套/件/卷）」真值的 owner 是 {@link OrderShipmentService} + 它背后那两张表
     * （见类注释）。第二条路要落发货单，就**只能**经 owner 的写面走 —— 在 {@code OrderService} 里
     * 再拼一次 {@code order_shipments} / {@code order_shipment_items} 的列，就是「同一真值两处投影」，
     * 两处迟早对不上（那正是本单要补的漏单形态的成因）。</p>
     *
     * <h2>实发数量 = 订单未发余量（该端点请求体没有数量）</h2>
     * <p>{@code POST /api/admin/production/orders/{orderId}/ship} 的 body 只有
     * {@code trackingNo} / {@code logisticsCompany}（issue #6983 起另有
     * {@code shippingMethod} / {@code logisticsType} / {@code shipperName} 三个可选键，
     * 但它们**不参与建单**：只落 {@code order_logistics}）⇒ 逐 {@code order_item} 记
     * {@code 订单量 − 已发合计}（判定本体 = {@link ShipmentInvariants#remainingLines}，
     * 与「累计已发 ≤ 订单量」共用同一份累计口径）。余量为 0 的订单行 ⇒ <b>整笔 4xx 且零写</b>
     * （不静默建一张空单 —— 「已发货但实发 0」是 #6157 明令拒绝的形态）。</p>
     * <p>「无需物流」（{@code shippingMethod=none}）也建单：那仍是**一次真实的发货**
     * （货已交给客户），只是没有承运商与单号 ⇒ 本方法的 {@code trackingNo} /
     * {@code logisticsCompany} 落空串，实发数量口径一字不变。</p>
     *
     * <h2>🔴 「本次是否发生了流转」由调用方**显式传入**（issue #6181 的根因）</h2>
     * <p>本方法**曾经**用「当前状态是否还在 {@link #SHIPPABLE_FROM} 里」来回答「我们刚刚流转过吗」——
     * 那个谓词<b>区分不了</b>「是我们刚把订单流转成 {@code shipped} 的」与「订单本来就已 {@code shipped}」：
     * 调用方（{@link OrderService#shipWithLogistics}）先流转、再调本方法，于是本方法读到的
     * {@code order.getStatus()} 必然已是 {@code shipped} ⇒ <b>必然 4xx</b>，而流转与物流**已经写下去了**
     * ⇒ 「状态已变 + 返回错误 + 单没建」，而错误文案还声称订单状态没变 —— 与事实相反。</p>
     * <p>修法（issue #6181 要求 2）：调用方把「本次是否真的发生了 {@code →shipped} 流转」当
     * <b>参数</b>传进来 —— 那是<u>发生过的动作</u>，不是能被后续写覆盖的<u>状态快照</u>。
     * {@code transitioned=false} ⇒ 本次没有可记的发货（订单本来就已发货 / 只是纠正运单号）⇒ 拒绝并
     * <b>如实</b>说明；{@code transitioned=true} ⇒ 按余量建单。</p>
     * <p>原子性（issue #6181 要求 1）不靠本方法，靠<b>调用方的单一事务边界</b>：整条商家发货路
     * （流转 + 物流 + 本方法）跑在 {@code ProductionController.ship} 的同一个事务里 ⇒ 本方法抛 ⇒
     * 前两步一起回滚 ⇒ 「状态变了却报错」在结构上不可能出现。</p>
     *
     * <p>⚠️ 本方法**不做** worker 身份判定也不做状态流转：状态流转与守卫（含加工单守卫）在
     * {@link OrderService#shipWithLogistics} 内部，本方法只负责「把已发生的发货记成一张可查的单」。
     * 单位取自订单行的商品货号（{@code products.unit}，缺 ⇒ {@link #UNIT_FALLBACK}）；
     * 数量 / 精度两条不变式与工人路**同一份**判定本体。</p>
     *
     * @param orderId      本次发货的订单（订单的 {@code →shipped} 流转由调用方在同一事务内完成）
     * @param transitioned 本次调用链里**是否真的发生了** {@code confirmed|producing|packed → shipped}
     *                     的流转（由 {@link OrderService#shipWithLogistics} 的返回值显式给出；
     *                     不许用「当前状态」重新推断 —— 见本节「根因」）
     */
    @Transactional(rollbackFor = Exception.class)
    public OrderShipment recordMerchantShipment(String orderId, String trackingNo, String logisticsCompany,
                                                Long tenantId, boolean transitioned) {
        // 没有发生流转 ⇒ 没有可记的发货：拒绝，且措辞**只说我们做了什么**（不许声称订单状态未变更 ——
        // issue #6181 要求 3：文案必须与事实一致）。
        if (!transitioned) {
            throw BusinessException.validationError(
                    "本次未发生订单发货流转，因此未新增发货单（若只是改运单号，请用物流改单入口）");
        }
        Order order = loadOrder(orderId, tenantId);
        List<OrderItem> orderItems = OrderShipGuard.loadOrderItems(orderItemMapper, orderId, tenantId);
        List<OrderShipmentItem> alreadyShipped = orderShipmentItemMapper.selectByOrderId(orderId, tenantId);
        Map<String, BigDecimal> remaining =
                ShipmentInvariants.remainingLines(List.<ShipmentInvariants.ShipmentLine>of(),
                        alreadyShipped, orderItems);
        if (remaining.isEmpty()) {
            throw BusinessException.validationError(
                    "该订单没有可发货的订单行（订单量未知或订单行缺失），无法产出发货单");
        }
        List<ShipmentInvariants.ShipmentLine> lines = new ArrayList<>();
        List<BigDecimal> nothingLeft = new ArrayList<>();
        for (OrderItem item : orderItems) {
            BigDecimal left = remaining.get(item.getId());
            if (left == null) {
                continue;
            }
            if (left.compareTo(BigDecimal.ZERO) <= 0) {
                nothingLeft.add(left);
                continue;
            }
            lines.add(new ShipmentInvariants.ShipmentLine(item.getId(), left, unitOf(item), null, null));
        }
        if (!nothingLeft.isEmpty()) {
            throw BusinessException.validationError(String.format(
                    "订单未发余量为 0（%d 个订单行已发满）：本次不再建发货单（不静默建空单）—— "
                            + "若要改运单号请用物流改单入口，那不等于再发一次货",
                    nothingLeft.size()));
        }
        // 与工人路**同一份**两条不变式（判定本体 = ShipmentInvariants，本方法只取数 + 翻 4xx）。
        List<OrderShipmentItem> details = detailsOf(orderId, tenantId, orderItems, lines);
        assertQuantities(orderId, tenantId, orderItems, details);

        OrderShipment shipment = activeShipment(orderId, tenantId)
                .orElseGet(() -> newShipment(order, SOURCE_ADMIN));
        shipment.setSource(SOURCE_ADMIN);
        shipment.setTrackingNo(trackingNo);
        shipment.setLogisticsCompany(logisticsCompany);
        shipment.setShippedAt(OffsetDateTime.now());
        persist(shipment);

        for (OrderShipmentItem detail : details) {
            detail.setShipmentId(shipment.getId());
            orderShipmentItemMapper.insert(detail);
        }
        // 成品出库（V196 / issue #7750）：商家发货路同样把**已在库**的成品行出库 —— 否则工人打包后、
        // 商家在后台点发货的订单会永久留在成品仓「在库」。不再在发货时补整单入库（issue #10348）。
        // 操作人 = 当前登录用户（StockLedgerService.resolveOperator 的既有口径：无认证上下文 = system）。
        String operator = StockLedgerService.resolveOperator();
        finishedGoodsService.issueOnShip(order, tenantId, operator);
        // 整卷面料单（issue #10408）：商家发货路同样补原料出库单（只留痕，库存已在确认支付扣减）。
        recordFullRollOutbound(order, orderItems, operator);
        log.info("[发货] 商家路落发货单: orderId={}, shipmentNo={}, trackingNo={}, 明细行={}",
                orderId, shipment.getShipmentNo(), trackingNo, details.size());
        // 发货单已落库 ⇒ 通知点（issue #9889）：与工人路**同一份**（事件 AFTER_COMMIT 才发短信）。
        ShipmentNoticeNotifier.notifySafely(shipmentNoticeNotifier, order, shipment, orderItems);
        return shipment;
    }

    /**
     * 把「未发余量」行翻成待落库的实发明细（{@code unit} / 商品名快照都从订单行取，
     * 与工人路同形状 —— **不自造第二套列口径**）。
     */
    private List<OrderShipmentItem> detailsOf(String orderId, Long tenantId, List<OrderItem> orderItems,
                                              List<ShipmentInvariants.ShipmentLine> lines) {
        Map<String, OrderItem> byId = new LinkedHashMap<>();
        for (OrderItem item : orderItems) {
            byId.put(item.getId(), item);
        }
        List<OrderShipmentItem> details = new ArrayList<>();
        for (ShipmentInvariants.ShipmentLine line : lines) {
            OrderItem item = byId.get(line.orderItemId());
            details.add(OrderShipmentItem.builder()
                    .tenantId(tenantId)
                    .orderId(orderId)
                    .orderItemId(line.orderItemId())
                    .productName(item == null ? null : item.getProductName())
                    .shippedQuantity(line.shippedQuantity())
                    .unit(line.unit())
                    // 缺值不填 0（与工人路同口径）：商家路的 body 没有套/卷数，
                    // 订单行上的 roll_count 是**下单时的整卷分配**、不是「实发卷数」⇒ 不得搬过来冒充。
                    .setCount(null)
                    .rollCount(null)
                    .build());
        }
        return details;
    }

    /**
     * 订单行的**单位** = 该行商品的计价单位（{@code products.unit}；商品查不到 ⇒
     * {@link #UNIT_FALLBACK}，与列默认值同值 —— 见该常量的理由）。
     */
    private String unitOf(OrderItem item) {
        if (item == null || !StringUtils.hasText(item.getProductId()) || productMapper == null) {
            return UNIT_FALLBACK;
        }
        Product product = productMapper.selectById(item.getProductId());
        return product == null || !StringUtils.hasText(product.getUnit())
                ? UNIT_FALLBACK : product.getUnit().trim();
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 读面：发货明细（实发套/件/卷）—— **唯一 owner 的读实现**
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 某订单的发货读面：发货单（含照片引用 / 识别留痕 / 撤销留痕）+ 逐行实发 + 汇总。
     *
     * <p>issue #5651（纸面）消费**本方法**，不另建投影。工人端与将来的商家端共用它 ⇒
     * 两端看到的实发数量逐字同源。</p>
     */
    public Map<String, Object> readShipment(String orderId, Long tenantId) {
        Order order = loadOrder(orderId, tenantId);
        List<OrderShipment> shipments = orderShipmentMapper.selectByOrderId(orderId, tenantId);
        if (shipments == null) {
            shipments = List.of();
        }
        List<Map<String, Object>> shipmentViews = new ArrayList<>();
        List<OrderShipmentItem> allItems = new ArrayList<>();
        for (OrderShipment s : shipments) {
            List<OrderShipmentItem> items = orderShipmentItemMapper.selectByShipmentId(s.getId(), tenantId);
            if (items == null) {
                items = List.of();
            }
            allItems.addAll(items);
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("shipment_no", s.getShipmentNo());
            view.put("source", s.getSource());
            view.put("photo_refs", s.getPhotoRefs());
            view.put("recognition", s.getRecognition());
            view.put("packed_at", s.getPackedAt());
            view.put("packed_by", s.getPackedByWorkerName());
            view.put("shipped_at", s.getShippedAt());
            view.put("shipped_by", s.getShippedByWorkerName());
            view.put("tracking_no", s.getTrackingNo());
            view.put("logistics_company", s.getLogisticsCompany());
            view.put("unpacked_at", s.getUnpackedAt());
            view.put("unpacked_by", s.getUnpackedByWorkerName());
            view.put("unpack_reason", s.getUnpackReason());
            view.put("items", items.stream().map(OrderShipmentService::itemView).toList());
            shipmentViews.add(view);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("order_id", order.getId());
        result.put("order_no", order.getOrderNo());
        result.put("status", order.getStatus());
        // 本单**当前生效**的物流类型（issue #8071）：最新物流行的值优先，否则建单时采集的
        // `orders.logistics_type`（V100 / #4872）；两者都缺 ⇒ null（**不在服务端编值**）。
        // 工人发货页据此**预选**单选 —— 否则「订单是物流专线、屏上却默认快递」会让工人直接提交
        // （那正是 #8071 要消灭的那类记错），而端侧想自己判断就得多一条读路径。
        List<com.migao.admin.entity.OrderLogistics> logisticsRows =
                orderLogisticsMapper.selectByOrderId(orderId, tenantId);
        String storedType = (logisticsRows == null || logisticsRows.isEmpty())
                ? null : logisticsRows.get(0).getLogisticsType();
        result.put("logistics_type", StringUtils.hasText(storedType) ? storedType : order.getLogisticsType());
        // 收货与物流信息（issue #10104）：工人拍照发货页定位订单后**直接展示并可修改**。
        // 全部来自订单既有数据（orders / order_logistics，loadOrder 已判租户），不失真、不编造；
        // 缺值保持 null，由端侧显示「—」/提示手输（不在这里补默认值）。
        com.migao.admin.entity.OrderLogistics latestLogistics =
                (logisticsRows == null || logisticsRows.isEmpty()) ? null : logisticsRows.get(0);
        String storedCompany = latestLogistics == null ? null : latestLogistics.getLogisticsCompany();
        result.put("customer_name", order.getCustomerName());
        result.put("customer_phone", order.getCustomerPhone());
        result.put("customer_address", order.getCustomerAddress());
        result.put("logistics_company", StringUtils.hasText(storedCompany)
                ? storedCompany : order.getLogisticsCompany());
        result.put("tracking_no", latestLogistics == null ? null : latestLogistics.getTrackingNo());
        result.put("shipments", shipmentViews);
        result.put("shipped_totals", totals(allItems));
        // 成品仓位（V196）：打包后货在哪一目了然（工人端/商家端读同一份）。
        // 读面容忍未注入（既有只读切片单测直接 new 本服务、没有成品库存上下文）：
        // 缺它就返回空列表而不是 500 —— 仓位列是**追加信息**，读面不该因它整页失败。
        result.put("finished_bins", finishedGoodsService == null
                ? List.of() : finishedGoodsService.binAssignments(tenantId, orderId));
        return result;
    }

    /**
     * 发货单**列表**读面（issue #5939）：本租户的发货单，近的在前，带客户名与实发汇总。
     *
     * <h3>为什么它不是「第二个真值」</h3>
     * <p>它与 {@link #readShipment} 共用**同一份**实发汇总实现（{@link #totals}）⇒ 列表上看到的
     * 「实发」与订单详情/工人端看到的逐字同源。列表只多做一件事：把明细**按发货单分组**后逐单汇总。</p>
     *
     * <h3>边界</h3>
     * <ul>
     *   <li><b>租户</b>：{@code tenantId} 一路传到 SQL（跨租户读 = 查不到）；</li>
     *   <li><b>上限</b>：{@link #LIST_LIMIT} 张；空列表 ⇒ <b>不再查明细</b>（不做无谓查询）；</li>
     *   <li><b>关键词</b>：空白一律当「不过滤」（传 null）—— 「搜空串」会返回空列表，那是另一回事。</li>
     * </ul>
     */
    public List<ShipmentListRow> listShipments(String keyword, Long tenantId) {
        List<ShipmentListRow> rows = orderShipmentQueryMapper.selectListRows(
                tenantId, trimToNull(keyword), LIST_LIMIT);
        if (rows == null || rows.isEmpty()) {
            return List.of();
        }
        List<String> shipmentIds = rows.stream().map(ShipmentListRow::getId).toList();
        List<OrderShipmentItem> items = orderShipmentItemMapper.selectByShipmentIds(shipmentIds, tenantId);
        Map<String, List<OrderShipmentItem>> byShipment = new LinkedHashMap<>();
        if (items != null) {
            for (OrderShipmentItem it : items) {
                byShipment.computeIfAbsent(it.getShipmentId(), key -> new ArrayList<>()).add(it);
            }
        }
        for (ShipmentListRow row : rows) {
            row.setShippedTotals(totals(byShipment.getOrDefault(row.getId(), List.of())));
        }
        return rows;
    }

    /** 空白 ⇒ null（「没填」与「搜空串」是两件事，不能混成一个）。 */
    private static String trimToNull(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    /**
     * 实发汇总：**直接回答「这一单实际发了几套 / 几件 / 几卷」**。
     *
     * <p>口径：{@code set_count}/{@code roll_count} 只对**显式填过**的行求和（空值不参与 ——
     * 把 null 当 0 会把「这一维不适用」算成「一件都没发」）；{@code by_unit} 按单位累计实发数量。</p>
     */
    private Map<String, Object> totals(List<OrderShipmentItem> items) {
        BigDecimal sets = BigDecimal.ZERO;
        BigDecimal rolls = BigDecimal.ZERO;
        Map<String, BigDecimal> byUnit = new LinkedHashMap<>();
        for (OrderShipmentItem it : items) {
            if (it.getSetCount() != null) {
                sets = sets.add(BigDecimal.valueOf(it.getSetCount()));
            }
            if (it.getRollCount() != null) {
                rolls = rolls.add(BigDecimal.valueOf(it.getRollCount()));
            }
            if (it.getUnit() != null) {
                byUnit.merge(it.getUnit(),
                        it.getShippedQuantity() == null ? BigDecimal.ZERO : it.getShippedQuantity(),
                        BigDecimal::add);
            }
        }
        Map<String, Object> totals = new LinkedHashMap<>();
        totals.put("set_count", sets);
        totals.put("roll_count", rolls);
        totals.put("by_unit", byUnit);
        return totals;
    }

    private static Map<String, Object> itemView(OrderShipmentItem it) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("order_item_id", it.getOrderItemId());
        m.put("product_name", it.getProductName());
        m.put("shipped_quantity", it.getShippedQuantity());
        m.put("unit", it.getUnit());
        m.put("set_count", it.getSetCount());
        m.put("roll_count", it.getRollCount());
        return m;
    }

    // ══════════════════════════════════════════════════════════════════════════════
    // 内部
    // ══════════════════════════════════════════════════════════════════════════════

    /**
     * 工人身份 fail-closed：无有效工人身份 ⇒ 拒绝（**不降级到 body 口径**）。
     * 本路径是「谁发的货」的唯一来源，没有第二条来源可用（涉责任）。
     */
    private void requireWorker(WorkerIdentity identity) {
        if (identity == null || !identity.fromSession() || !StringUtils.hasText(identity.workerId())) {
            throw BusinessException.authFailed("尚未登录工人身份，请先用工号 + PIN 登录");
        }
    }

    /** 载入订单并做**跨租户**判定：别的租户的单 = 不存在（不是"无权限"，不给探测面）。 */
    private Order loadOrder(String orderId, Long tenantId) {
        Order order = orderMapper.selectById(orderId);
        if (order == null || tenantId == null || !tenantId.equals(order.getTenantId())) {
            throw BusinessException.notFound("订单");
        }
        return order;
    }

    /** 当前**未发货**的发货单（打包阶段建的那张）；已发货或无记录 ⇒ 空。 */
    private Optional<OrderShipment> activeShipment(String orderId, Long tenantId) {
        List<OrderShipment> all = orderShipmentMapper.selectByOrderId(orderId, tenantId);
        if (all == null) {
            return Optional.empty();
        }
        return all.stream().filter(s -> s.getShippedAt() == null).findFirst();
    }

    private OrderShipment newShipment(Order order, String source) {
        return OrderShipment.builder()
                .tenantId(order.getTenantId())
                .orderId(order.getId())
                .orderNo(order.getOrderNo())
                .shipmentNo(nextShipmentNo(order))
                .source(source)
                .build();
    }

    private String nextShipmentNo(Order order) {
        java.time.LocalDate today = businessClock.today();
        long seq = noCounterMapper != null
                ? noCounterMapper.nextVal(order.getTenantId(), DocNoFormat.bucket("SH", today))
                : SHIPMENT_SEQ.incrementAndGet();
        return DocNoFormat.withSeq(DocNoFormat.prefix("SH", today), (int) seq);
    }

    private void persist(OrderShipment shipment) {
        if (shipment.getId() == null) {
            orderShipmentMapper.insert(shipment);
        } else {
            orderShipmentMapper.updateById(shipment);
        }
    }

    /**
     * 🔴 <b>发货写面的两条不变式</b>（issue #6157）—— 判定本体在 {@link ShipmentInvariants}（**唯一一份**），
     * 本方法只做「取数 → 判 → 把拒绝翻成 4xx」。
     *
     * <p>取数来源 = 本服务自己的 Mapper：订单行（上限）+ 该订单**已落库**的实发明细（跨全部发货单，
     * 已发过第二张单时也要算进累计）+ 本次请求行。⇒ 累计口径 = 已落库 ∪ 本次（按
     * {@code order_item_id} 聚合后比较）。</p>
     *
     * <p>⚠️ <b>位置必须在任何写之前</b>：与加工单守卫同批（见 {@code doShip}）——
     * 判据写在写之后 = 拒绝也要回滚，而回滚失败就是脏数据。</p>
     */
    void assertQuantities(String orderId, Long tenantId, List<OrderItem> orderItems,
                          List<OrderShipmentItem> details) {
        List<ShipmentInvariants.ShipmentLine> lines = details.stream()
                .map(d -> new ShipmentInvariants.ShipmentLine(
                        d.getOrderItemId(), d.getShippedQuantity(), d.getUnit(),
                        d.getSetCount(), d.getRollCount()))
                .toList();
        List<OrderShipmentItem> alreadyShipped = orderShipmentItemMapper.selectByOrderId(orderId, tenantId);
        ShipmentInvariants.assertClean("实发数量不合法",
                ShipmentInvariants.verdict(lines, alreadyShipped, orderItems));
    }

    /**
     * 来源：带了照片引用 ⇒ 拍照生成；否则工人手工录入（两者都是正常路径，无优劣）。
     */
    private String sourceOf(Map<String, Object> body) {
        Object refs = body == null ? null : body.get("photoRefs");
        boolean hasPhoto = refs instanceof List<?> list && !list.isEmpty();
        return hasPhoto ? SOURCE_WORKER_PHOTO : SOURCE_WORKER;
    }

    /**
     * 解析实发明细（**缺值不猜**）。
     *
     * @param orderItems 该订单的既有订单行 —— 用来挡「把别的订单的 order_item_id 塞进来」
     */
    @SuppressWarnings("unchecked")
    private List<OrderShipmentItem> parseDetails(Map<String, Object> body, String orderId,
                                                 Long tenantId, List<OrderItem> orderItems) {
        Object raw = body == null ? null : body.get("items");
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            throw BusinessException.validationError(
                    "发货明细不能为空：需要逐行给出**实发**数量（少发/错发正是靠它才可核）");
        }
        Map<String, OrderItem> byId = new LinkedHashMap<>();
        for (OrderItem it : orderItems) {
            byId.put(it.getId(), it);
        }
        List<OrderShipmentItem> details = new ArrayList<>();
        for (Object element : list) {
            if (!(element instanceof Map)) {
                throw BusinessException.validationError("发货明细每一项都必须是对象");
            }
            Map<String, Object> entry = (Map<String, Object>) element;
            BigDecimal qty = OrderShipGuard.toBigDecimal(entry.get("shipped_quantity"));
            if (qty == null || qty.compareTo(BigDecimal.ZERO) <= 0) {
                throw BusinessException.validationError(
                        "实发数量必须是正数（识别不确定时请手工填写，系统不替你猜）");
            }
            String unit = text(entry, "unit");
            if (!StringUtils.hasText(unit)) {
                throw BusinessException.validationError(
                        "实发单位不能为空（米 / 套 / 件）—— 单位不从订单行推算，推错就是记错单位");
            }
            String orderItemId = text(entry, "order_item_id");
            if (StringUtils.hasText(orderItemId) && !byId.containsKey(orderItemId)) {
                throw BusinessException.validationError(
                        "发货明细引用了不属于该订单的订单行: " + orderItemId);
            }
            OrderItem orderItem = byId.get(orderItemId);
            details.add(OrderShipmentItem.builder()
                    .tenantId(tenantId)
                    .orderId(orderId)
                    .orderItemId(StringUtils.hasText(orderItemId) ? orderItemId : null)
                    .productName(StringUtils.hasText(text(entry, "product_name"))
                            ? text(entry, "product_name").trim()
                            : (orderItem == null ? null : orderItem.getProductName()))
                    .shippedQuantity(qty)
                    .unit(unit.trim())
                    .setCount(intOrNull(entry.get("set_count")))
                    .rollCount(intOrNull(entry.get("roll_count")))
                    .build());
        }
        return details;
    }

    /** {@code null} 保持 {@code null}（**不填 0**：0 与 null 是两个意思）。 */
    private static Integer intOrNull(Object value) {
        BigDecimal d = OrderShipGuard.toBigDecimal(value);
        return d == null ? null : d.intValue();
    }

    private static String text(Map<String, Object> body, String key) {
        if (body == null) return null;
        Object v = body.get(key);
        return v == null ? null : String.valueOf(v);
    }

    /**
     * 原子状态流转（以读取到的状态为条件，防并发重复流转）。
     *
     * <p>🔴 {@code target = shipped} 时**同一条 UPDATE** 里写 {@code orders.shipped_at}
     * （issue #6262，V148）：工人扫码发货路与商家路（{@code OrderService.transitionStatusAtomic}）
     * 是本列的两个写入点，两条路各有一份「真的写了」的判据
     * （{@code OrderAutoCompleteSqlGuardTest}）—— 漏写任何一条，自动完成那条腿就永远扫不到这些单，
     * 而**不会有别的东西变红**（静默漏单）。</p>
     */
    private int transition(String orderId, String expected, String target) {
        LambdaUpdateWrapper<Order> wrapper = new LambdaUpdateWrapper<>();
        wrapper.eq(Order::getId, orderId)
                .eq(Order::getStatus, expected)
                .set(Order::getStatus, target);
        if (OrderStatusTransitions.SHIPPED.equals(target)) {
            wrapper.set(Order::getShippedAt, businessClock.nowOffset());
        }
        return orderMapper.update(null, wrapper);
    }

    private Map<String, Object> resultOf(String orderId, Long tenantId, String status,
                                         OrderShipment shipment, List<OrderShipmentItem> details) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("order_id", orderId);
        result.put("status", status);
        result.put("shipment_no", shipment.getShipmentNo());
        result.put("source", shipment.getSource());
        result.put("tracking_no", shipment.getTrackingNo());
        // 撤销留痕也进快照（issue #6157）：否则「撤销打包」的**幂等回放**只会回一个
        // 没有理由/没有时刻的 status，与首次响应形状不一致（回放要逐字回放首次结果）
        result.put("unpacked_at", shipment.getUnpackedAt());
        result.put("unpacked_by", shipment.getUnpackedByWorkerName());
        result.put("unpack_reason", shipment.getUnpackReason());
        result.put("shipped_items", details.stream().map(OrderShipmentService::itemView).toList());
        result.put("shipped_totals", totals(details));
        return result;
    }

    /** 成品仓位的回执形状（与 {@code readShipment} 的 {@code finished_bins} 同键，前端只认一套）。 */
    private static List<Map<String, Object>> finishedBins(List<FinishedGoodsStock> rows) {
        return rows.stream().map(row -> {
            Map<String, Object> one = new LinkedHashMap<>();
            one.put("order_item_id", row.getOrderItemId());
            one.put("product_name", row.getProductName());
            one.put("bin_code", row.getBinCode());
            one.put("quantity", row.getQuantity());
            one.put("unit", row.getUnit());
            return one;
        }).toList();
    }

    /** 单据/留痕的操作人：工人姓名（无姓名时回落 workerId，**不用「系统」冒充人**）。 */
    private static String workerOperator(WorkerIdentity identity) {
        return identity.workerName() == null ? identity.workerId() : identity.workerName();
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private Map<String, Object> replay(Long tenantId, String clientRequestId, String orderId) {
        Optional<Map> stale = clientRequestIdService.replay(tenantId, clientRequestId, Map.class);
        Map<String, Object> snapshot = (Map<String, Object>) stale.orElseThrow(() -> new BusinessException(
                "REQUEST_IN_PROGRESS",
                "同一 X-Client-Request-Id 的发货请求正在处理中，本次未重复发货",
                409,
                "请勿重复提交；请稍后刷新本单发货状态确认是否已发货（换新幂等键重试会重复记明细）"));
        snapshot.put(REPLAYED_KEY, Boolean.TRUE);
        log.info("[发货幂等] 同键重复请求：跳过执行，回放首次结果 orderId={}", orderId);
        return snapshot;
    }
}
