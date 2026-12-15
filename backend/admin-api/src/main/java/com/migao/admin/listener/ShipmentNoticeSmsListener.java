package com.migao.admin.listener;

import com.migao.admin.config.ShipmentNoticeSmsProperties;
import com.migao.admin.event.ShipmentShippedEvent;
import com.migao.admin.service.ShipmentNoticeNotifier;
import com.migao.admin.service.SmsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 发货单生成后的客户告知短信（issue #9889，用户 2026-12-15 需求：
 * 「成功生成发货单后给订单的客户发一个告知短信，短信内容包含物流号和订单摘要信息」）。
 *
 * <h2>三条口径</h2>
 * <ol>
 *   <li><b>只在生产开启</b>：{@link ShipmentNoticeSmsProperties#isEnabled()} 缺省 false
 *       ⇒ 测试环境（未接短信服务）零外部调用；</li>
 *   <li><b>提交后才发</b>：{@code AFTER_COMMIT} —— 事务回滚 ⇒ 零短信
 *       （{@code fallbackExecution = true}：无事务上下文时也执行，不让事件静默丢失）；</li>
 *   <li><b>失败不冒泡</b>：任何异常只留 {@link ShipmentNoticeNotifier#INCIDENT_NOTICE_FAILED} 痕迹，
 *       发货照旧成功。⚠️ 两种「没发」要分清（口径与实现一致，issue #9895）：
 *       <ul>
 *         <li>{@link #INCIDENT_SMS_SKIPPED}（WARN）= **跳过**：缺通知模板码 / 客户手机号缺失或非法；</li>
 *         <li>{@link ShipmentNoticeNotifier#INCIDENT_NOTICE_FAILED}（ERROR + 堆栈）= **失败**：
 *             阿里云凭据（AK/SK / 签名）没配全、平台返回非 OK、网络异常等 —— 生产配错必须显眼，
 *             不许静默跳过。</li>
 *       </ul>
 *       「无需物流」没有运单号 ⇒ {@link ShipmentNoticeNotifier#SKIPPED_NO_TRACKING_NO}（INFO）。</li>
 * </ol>
 *
 * <p>⚠️ 客户手机号是 PII：本类**不打印手机号**（连脱敏值也不打），只记 {@code orderNo}。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ShipmentNoticeSmsListener {

    /** 「本应发但没发」的痕迹（开关关 / 模板未配 / 手机号缺失或非法）。 */
    public static final String INCIDENT_SMS_SKIPPED = "INCIDENT_SHIPMENT_NOTICE_SMS_SKIPPED";

    /** 中国大陆手机号（与短信渠道口径一致；不做更宽的猜测 —— 猜错就是把别人的短信发给了陌生人）。 */
    private static final Pattern MOBILE = Pattern.compile("^1[3-9]\\d{9}$");

    private final ShipmentNoticeSmsProperties properties;
    private final SmsService smsService;

    @Async
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onShipped(ShipmentShippedEvent event) {
        try {
            if (event == null || !properties.isEnabled()) {
                return;
            }
            if (!StringUtils.hasText(properties.getTemplateCode())) {
                log.warn("{} 发货通知短信未配置模板码（SHIPMENT_NOTICE_SMS_TEMPLATE_CODE）⇒ 本次不发: "
                                + "orderId={}, orderNo={}",
                        INCIDENT_SMS_SKIPPED, event.orderId(), event.orderNo());
                return;
            }
            String phone = normalizePhone(event.customerPhone());
            if (phone == null) {
                log.warn("{} 订单客户手机号缺失或非法 ⇒ 本次不发（不猜号码）: orderId={}, orderNo={}",
                        INCIDENT_SMS_SKIPPED, event.orderId(), event.orderNo());
                return;
            }
            smsService.sendNotice(phone, properties.getTemplateCode().trim(), params(event));
            log.info("[发货通知] 告知短信已提交: orderNo={}, shipmentNo={}, trackingNo={}, company={}",
                    event.orderNo(), event.shipmentNo(), event.trackingNo(), event.logisticsCompany());
        } catch (Exception e) {
            log.error("{} 发货通知短信失败 ⇒ 发货不受影响: orderId={}, orderNo={}",
                    ShipmentNoticeNotifier.INCIDENT_NOTICE_FAILED,
                    event == null ? null : event.orderId(), event == null ? null : event.orderNo(), e);
        }
    }

    /**
     * 模板变量（**契约**，模板正文在阿里云控制台审核）：四个变量名逐字固定，
     * 与 {@link ShipmentNoticeSmsProperties#getTemplateCode()} 的注释同源。
     */
    static Map<String, String> params(ShipmentShippedEvent event) {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("orderNo", nullToEmpty(event.orderNo()));
        params.put("logisticsCompany", nullToEmpty(event.logisticsCompany()));
        params.put("trackingNo", nullToEmpty(event.trackingNo()));
        params.put("summary", nullToEmpty(event.summary()));
        return params;
    }

    /**
     * 手机号归一：去掉空格 / 连字符 / 括号，允许 {@code +86} 前缀；其余**一律判非法**。
     *
     * @return 合法 11 位手机号；不合法 / 缺失 ⇒ {@code null}（调用方跳过，不猜）
     */
    static String normalizePhone(String raw) {
        if (!StringUtils.hasText(raw)) {
            return null;
        }
        String digits = raw.replaceAll("[^0-9]", "");
        if (digits.length() == 13 && digits.startsWith("86")) {
            digits = digits.substring(2);
        }
        return MOBILE.matcher(digits).matches() ? digits : null;
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
