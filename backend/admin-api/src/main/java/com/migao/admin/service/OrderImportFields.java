package com.migao.admin.service;

import com.migao.admin.dto.MigrationField;

import java.util.List;
import java.util.Optional;

/**
 * 历史订单迁移的 canonical 字段清单（issue #9761）。
 *
 * <p>一类行 = <b>一个订单明细行</b>，订单级字段（旧订单号 / 客户 / 日期）在每一行重复出现，
 * 由服务端按旧订单号分组并校验「同单各行一致」。这是旧 ERP 导出最常见的形态：
 * 一行一个商品行，而不是一单一行（一单一行无法还原订单明细）。</p>
 *
 * <p>V1 刻意不导入：收款状态 / 部分收款 / 退款 / 优惠 / 运费 / 加工项 / 尺寸。
 * 它们是后续口径，混进「历史归档」会让金额与生产、财务的边界立刻失真。</p>
 */
public final class OrderImportFields {

    public static final List<MigrationField> ALL = List.of(
            new MigrationField("externalOrderNo", "旧订单号", true, "string",
                    List.of("旧订单号", "订单号", "订单编号", "单据编号", "销售单号", "销售订单号", "单号")),
            new MigrationField("customerName", "客户名称", false, "string",
                    List.of("客户名称", "客户", "购货单位", "单位名称", "收货人", "姓名")),
            new MigrationField("customerPhone", "客户电话", false, "string",
                    List.of("客户电话", "手机号", "手机号码", "联系电话", "联系方式", "电话")),
            new MigrationField("customerAddress", "收货地址", false, "string",
                    List.of("收货地址", "送货地址", "客户地址", "收货地点", "地址")),
            new MigrationField("orderDate", "下单日期", false, "date",
                    List.of("下单日期", "订单日期", "下单时间", "销售日期", "日期")),
            new MigrationField("skuCode", "货号", true, "string",
                    List.of("货号", "商品货号", "货品编码", "商品编码", "商品编号", "SKU", "SKU编码", "款号", "品号")),
            new MigrationField("productName", "商品名称", false, "string",
                    List.of("商品名称", "品名", "产品名称", "商品", "货品名称")),
            new MigrationField("quantity", "数量", true, "decimal",
                    List.of("数量", "米数", "购买数量", "成交数量", "销售数量", "下单数量")),
            new MigrationField("unitPrice", "单价", true, "decimal",
                    List.of("单价", "成交单价", "成交价", "售价", "销售单价", "价格")),
            new MigrationField("remark", "备注", false, "string",
                    List.of("备注", "订单备注", "说明"))
    );

    private OrderImportFields() {
    }

    public static Optional<MigrationField> byKey(String key) {
        return ALL.stream().filter(f -> f.key().equals(key)).findFirst();
    }

    public static boolean isSupported(String key) {
        return byKey(key).isPresent();
    }
}
