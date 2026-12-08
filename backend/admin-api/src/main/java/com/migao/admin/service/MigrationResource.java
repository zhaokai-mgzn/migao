package com.migao.admin.service;

/**
 * 迁移助手支持的资源类型（issue #9761）。
 *
 * <p>值是**稳定标识**：出现在 URL、AI 映射端点的资源段、日志与页面；中文标签只用于文案。
 * 商品导入本期**明确不做**（用户 2026-12-08 裁定），所以这里没有 PRODUCT ——
 * 不预留"看起来支持"的枚举项，避免页面/接口提前长出一个半成品入口。</p>
 */
public enum MigrationResource {

    CUSTOMER("customer", "/api/internal/migration/customer-mapping", "客户"),
    INVENTORY("inventory", "/api/internal/migration/inventory-mapping", "期初库存"),
    ORDER("order", "/api/internal/migration/order-mapping", "历史订单");

    private final String code;
    private final String aiPath;
    private final String label;

    MigrationResource(String code, String aiPath, String label) {
        this.code = code;
        this.aiPath = aiPath;
        this.label = label;
    }

    public String code() {
        return code;
    }

    public String aiPath() {
        return aiPath;
    }

    public String label() {
        return label;
    }
}
