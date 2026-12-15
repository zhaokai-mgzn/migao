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
 * <p>开启后仍须 {@code aliyun.sms.*} 凭据齐全 + {@link #templateCode} 非空；缺一即跳过并留
 * {@code INCIDENT_SHIPMENT_NOTICE_SMS_SKIPPED} 痕迹 —— 不静默声称「已发送」（同验证码路的 fail-closed 口径）。</p>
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
