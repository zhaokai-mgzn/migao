package com.migao.admin.dto;

import lombok.Data;

import java.util.List;

/**
 * 下单库存预览请求（issue #10422）：与创建订单**同一份 items 形状**，页面把即将提交的那一份原样送来。
 *
 * <p>本 DTO 只承载 {@code items}（不需要客户/地址等字段），也不做 Bean Validation ——
 * 这是只读预览，表单未填完的行也要能逐行回读数（不因缺字段整批 400）。</p>
 */
@Data
public class OrderStockPreviewRequest {

    private List<OrderCreateRequest.OrderItemRequest> items;
}
