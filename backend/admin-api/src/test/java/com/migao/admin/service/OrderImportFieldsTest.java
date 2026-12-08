// case_ids: MIG-013

package com.migao.admin.service;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 历史订单 canonical 字段清单（issue #9761）。
 *
 * <p>订单是「一行一个明细」：`externalOrderNo` / 客户 / 日期在每行重复，服务端按旧订单号分组。
 * 清单里**不得**出现商品创建类字段（本期商品不导入）；否则页面会引导用户把商品信息映射进来，
 * 而服务端并不消费它 —— 用户会以为商品被建了。</p>
 */
class OrderImportFieldsTest {

    @Test
    void requiredFieldsAreOrderNoSkuQuantityAndPrice() {
        assertThat(OrderImportFields.ALL)
                .filteredOn(field -> field.required())
                .extracting(field -> field.key())
                .containsExactlyInAnyOrder("externalOrderNo", "skuCode", "quantity", "unitPrice");
    }

    @Test
    void keysAreUniqueAndAliasesCoverLegacyHeaders() {
        assertThat(OrderImportFields.ALL.stream().map(field -> field.key()).toList())
                .doesNotHaveDuplicates()
                .containsExactly("externalOrderNo", "customerName", "customerPhone", "customerAddress",
                        "orderDate", "skuCode", "productName", "quantity", "unitPrice", "remark");
        assertThat(OrderImportFields.byKey("externalOrderNo").orElseThrow().aliases())
                .contains("旧订单号", "订单号", "单据编号");
        assertThat(OrderImportFields.byKey("customerName").orElseThrow().aliases())
                .contains("客户名称", "购货单位");
        assertThat(OrderImportFields.byKey("unitPrice").orElseThrow().aliases())
                .contains("单价", "成交价");
        assertThat(OrderImportFields.byKey("orderDate").orElseThrow().aliases())
                .contains("下单日期", "订单日期");
    }

    @Test
    void productCreationFieldsAreDeliberatelyAbsent() {
        // 商品本期不导入：没有 productId / 颜色 / 门幅 / 库存阈值这些建品字段
        List<String> keys = OrderImportFields.ALL.stream().map(field -> field.key()).toList();
        assertThat(keys).doesNotContain("productId", "color", "doorWidth", "stock");
        assertThat(OrderImportFields.isSupported("productId")).isFalse();
        assertThat(OrderImportFields.byKey("noSuchField")).isEmpty();
    }
}
