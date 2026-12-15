package com.migao.admin.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * 发货单生成后的**客户告知短信**配置（issue #9889，用户 2026-12-15 需求）。
 *
 * <p>🔴 <b>缺省关闭，且只应生产开启</b> —— 用户逐字：「因为测试环境没有接入短信服务，只有生产环境接入了，
 * 这个功能只能在生产环境开启」。⇒ 测试 / 本地不配置 {@code SHIPMENT_NOTICE_SMS_ENABLED}
 * 就**一条短消息都不会发、也不会调用阿里云客户端**，行为与改前逐字相同。</p>
 *
 * <p>开启后仍须 {@code aliyun.sms.*} 凭据齐全 + {@link #templateCode} 非空，且两种「没发」要分清
 * （issue #9895：口径必须与实现一致，否则注释漂移 = 假绿来源）：</p>
 * <ul>
 *   <li><b>跳过</b>（{@code INCIDENT_SHIPMENT_NOTICE_SMS_SKIPPED}，WARN）：缺 {@link #templateCode}、
 *       客户手机号缺失或非法、本次发货没有物流单号（{@code SHIPMENT_NOTICE_SKIPPED_NO_TRACKING_NO}）；</li>
 *   <li><b>失败</b>（{@code INCIDENT_SHIPMENT_NOTICE_SMS_FAILED}，ERROR + 堆栈）：阿里云凭据
 *       （AK/SK / 签名）没配全、平台返回非 OK、网络异常 —— 生产配错应当**显眼**。</li>
 * </ul>
 * <p>两种情况都**不静默声称已发送**，也都**不影响发货**。</p>
 */
@Data
@Component
@ConfigurationProperties(prefix = "shipment.notice.sms")
public class ShipmentNoticeSmsProperties {

    /**
     * 是否给订单客户发「已发货」告知短信。**默认 false**（= 与改前逐字相同）。
     * 生产显式置 {@code SHIPMENT_NOTICE_SMS_ENABLED=true}。
     */
    private boolean enabled = false;

    /**
     * 阿里云「发货通知」短信模板码 —— 与登录验证码模板**不是同一个**（变量集不同）。
     *
     * <p>模板变量契约：{@code ${orderNo}} 订单号 / {@code ${logisticsCompany}} 承运商 /
     * {@code ${trackingNo}} 物流单号 / {@code ${summary}} 订单摘要（≤35 字）。</p>
     */
    private String templateCode;
}
