package com.migao.admin.service;

import com.migao.admin.entity.Order;
import com.migao.admin.entity.OrderItem;
import com.migao.admin.entity.OrderShipment;
import com.migao.admin.event.ShipmentShippedEvent;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.math.RoundingMode;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;

/**
 * 「发货单已落成」的**通知点**（issue #9889：发货单生成后给订单客户发告知短信）。
 *
 * <h2>它是什么 / 不是什么</h2>
 * <ul>
 *   <li>它是：两条发货路（工人 {@code OrderShipmentService#ship} / 商家
 *       {@code OrderShipmentService#recordMerchantShipment}）在**发货单已落库之后**追加的一句
 *       「这张单发出去了」的事件；真正发短信在
 *       {@link com.migao.admin.listener.ShipmentNoticeSmsListener}（{@code AFTER_COMMIT}）。</li>
 *   <li>🔴 它<b>不是</b>主流程的正确性前提：短信是外部副作用，失败/未装配都必须对发货**逐字无影响**。</li>
 * </ul>
 *
 * <h2>为什么发布事件而不是直接发短信</h2>
 * 两个调用点都在 {@code @Transactional} 方法里，且商家路在「落发货单」之后还有取号运单绑定等步骤
 * （同一事务）—— 在事务内发短信，一旦后续步骤回滚，客户就会收到「一条不存在的发货」
 * ⇒ 只能交给 {@code AFTER_COMMIT} 相位。同族先例见 {@link PoolChangeNotifier}。
 *
 * <h2>fail-soft（唯一落点 = {@link #notifySafely}）</h2>
 * 调用点只写这一行，且**它绝不抛**；失败记 {@link #INCIDENT_NOTICE_FAILED}（incident 级、可 grep），
 * 发货成功与否不受影响。红证：去掉 {@code catch} ⇒ 本包测试
 * {@code ShipmentNoticeNotifierTest#notifyFailureDoesNotBreakWorkerShip} 当场红。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ShipmentNoticeNotifier {

    /** 通知点自身失败（含未装配）的 incident 标记：{@code grep INCIDENT_SHIPMENT_NOTICE_SMS_FAILED}。 */
    public static final String INCIDENT_NOTICE_FAILED = "INCIDENT_SHIPMENT_NOTICE_SMS_FAILED";

    /**
     * 「本次发货没有物流单号」（{@code shippingMethod = none} 的无需物流单）⇒ **不发**告知短信。
     *
     * <p>不发是**正确行为**（需求要的短信内容是物流号 + 订单摘要，没有物流号就没有这条内容），
     * 但它**必须留痕**：否则「这张单为什么客户没收到短信」在日志里零证据（复核发现 #9895）。</p>
     */
    public static final String SKIPPED_NO_TRACKING_NO = "SHIPMENT_NOTICE_SKIPPED_NO_TRACKING_NO";

    /**
     * 订单摘要上限（字）。阿里云短信模板变量的内容长度上限 = 35 字符
     * ⇒ 摘要在**产生处**就截断，不把超限值交给平台（超限是模板审核/发送期的错，而不是发货的错）。
     */
    static final int MAX_SUMMARY_CHARS = 35;

    private final ApplicationEventPublisher events;

    /**
     * 发布「这张发货单发出去了」。
     *
     * <p>缺对象 / 缺物流单号 ⇒ 无动作：没有运单号就不是一条有内容的发货通知（不造噪声事件）。</p>
     */
    public void notifyShipped(Order order, OrderShipment shipment, List<OrderItem> items) {
        if (order == null || shipment == null) {
            return;
        }
        if (!StringUtils.hasText(shipment.getTrackingNo())) {
            // 「无需物流」单：没有物流号 ⇒ 不发（正确），但**留痕可 grep**（不静默跳过，issue #9895）。
            log.info("{} 本次发货无物流单号（无需物流）⇒ 不发告知短信: orderId={}, shipmentNo={}",
                    SKIPPED_NO_TRACKING_NO, order.getId(), shipment.getShipmentNo());
            return;
        }
        events.publishEvent(new ShipmentShippedEvent(
                order.getTenantId(),
                order.getId(),
                order.getOrderNo(),
                shipment.getShipmentNo(),
                order.getCustomerPhone(),
                shipment.getLogisticsCompany(),
                shipment.getTrackingNo(),
                summaryOf(order, items)));
    }

    /**
     * 🔴 <b>fail-soft 的唯一落点</b>：两条发货路都只调它，且**它绝不抛**。
     *
     * @param notifier 由调用方字段注入（{@code @Autowired(required = false)}）——
     *                 {@code null} = 本次装配里没有通知点（如既有单测的手工装配）⇒ 跳过
     */
    public static void notifySafely(ShipmentNoticeNotifier notifier, Order order, OrderShipment shipment,
                                    List<OrderItem> items) {
        try {
            if (notifier != null) {
                notifier.notifyShipped(order, shipment, items);
            }
        } catch (RuntimeException e) {
            log.error("{} 发货通知点失败 ⇒ 本次不发短信（发货主流程不受影响）: orderId={}",
                    INCIDENT_NOTICE_FAILED, order == null ? null : order.getId(), e);
        }
    }

    /**
     * 订单摘要（需求里的「订单摘要信息」）：首个商品名 + 项数 + 金额，例
     * {@code 遮光窗帘等2项，¥1200.00}。
     *
     * <p>口径：项数 = 订单行数（含无商品名的行 —— 那是「这一行没记名字」，不是「没有这一行」）；
     * 金额取 {@code orders.total_amount}，缺失就**不写金额**（不填 0：0 是「这单不要钱」的另一个意思）。</p>
     */
    static String summaryOf(Order order, List<OrderItem> items) {
        int lineCount = items == null ? 0 : (int) items.stream().filter(Objects::nonNull).count();
        LinkedHashSet<String> names = new LinkedHashSet<>();
        if (items != null) {
            for (OrderItem item : items) {
                if (item != null && StringUtils.hasText(item.getProductName())) {
                    names.add(item.getProductName().trim());
                }
            }
        }
        StringBuilder text = new StringBuilder();
        if (!names.isEmpty()) {
            text.append(names.iterator().next());
            if (lineCount > 1) {
                text.append("等").append(lineCount).append("项");
            }
        } else {
            text.append("订单商品");
        }
        if (order != null && order.getTotalAmount() != null) {
            text.append("，¥").append(order.getTotalAmount().setScale(2, RoundingMode.HALF_UP).toPlainString());
        }
        return cap(text.toString());
    }

    /** 按 {@link #MAX_SUMMARY_CHARS} 截断（按 **码点** 计，避免把 emoji 劈成半个）。 */
    private static String cap(String text) {
        int length = text.codePointCount(0, text.length());
        if (length <= MAX_SUMMARY_CHARS) {
            return text;
        }
        return text.substring(0, text.offsetByCodePoints(0, MAX_SUMMARY_CHARS - 1)) + "…";
    }
}
