package com.migao.admin.service;

import com.migao.admin.dto.MigrationField;

import java.util.List;
import java.util.Optional;

/**
 * 期初库存迁移的 canonical 字段清单（issue #9761）。
 *
 * <p>与客户迁移同一纪律：AI 只做「旧表头 → 这里的 key」的建议；页面下拉、mapping JSON 校验、
 * 落库字段全部由本清单决定。AI 返回清单外的 key 一律丢弃。</p>
 *
 * <p>字段集合刻意与既有期初建账模板（{@code OpeningRegisterImportService.HEADERS}）同口径：
 * 货号 / 剩余米数 / 缸号 / 旧系统批次号 / 入库单价 / 备注。**新增列 = 新增口径**，
 * 不应在迁移里悄悄长出一个固定模板没有的字段。</p>
 */
public final class InventoryImportFields {

    public static final List<MigrationField> ALL = List.of(
            new MigrationField("skuCode", "货号", true, "string",
                    List.of("货号", "商品货号", "货品编码", "商品编码", "商品编号", "SKU", "SKU编码", "款号")),
            new MigrationField("quantity", "剩余米数", true, "decimal",
                    List.of("剩余米数", "剩余数量", "库存数量", "当前库存", "剩余库存", "结存数量",
                            "可用库存", "库存", "数量", "米数")),
            new MigrationField("dyeLot", "缸号", false, "string",
                    List.of("缸号", "缸次", "染色缸号", "色号")),
            new MigrationField("legacyBatchNo", "旧系统批次号", false, "string",
                    List.of("旧系统批次号", "批次号", "批号", "入库批次")),
            new MigrationField("unitCost", "入库单价", false, "decimal",
                    List.of("入库单价", "成本单价", "成本价", "进货价", "单价", "成本")),
            new MigrationField("remark", "备注", false, "string",
                    List.of("备注", "说明", "备注说明"))
    );

    private InventoryImportFields() {
    }

    public static Optional<MigrationField> byKey(String key) {
        return ALL.stream().filter(f -> f.key().equals(key)).findFirst();
    }

    public static boolean isSupported(String key) {
        return byKey(key).isPresent();
    }
}
