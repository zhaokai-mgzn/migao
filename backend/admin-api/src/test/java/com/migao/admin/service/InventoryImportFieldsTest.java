// case_ids: MIG-011, MIG-018

package com.migao.admin.service;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 期初库存 canonical 字段清单（issue #9761）。
 *
 * <p>这些断言不是「字段名好看」：清单是页面下拉、AI 白名单与 mapping JSON 校验的**同一份真值**。
 * 漏一个必填字段 ⇒ 文件里那列永远导不进来；别名撞车 ⇒ 确定性映射会把值填到错误的语义上。</p>
 */
class InventoryImportFieldsTest {

    @Test
    void requiredFieldsAreSkuAndQuantity() {
        assertThat(InventoryImportFields.ALL)
                .filteredOn(field -> field.required())
                .extracting(field -> field.key())
                .containsExactlyInAnyOrder("skuCode", "quantity");
    }

    @Test
    void keysAreUniqueAndAliasesArePresent() {
        List<String> keys = InventoryImportFields.ALL.stream().map(field -> field.key()).toList();
        assertThat(keys).doesNotHaveDuplicates();
        assertThat(keys).containsExactly("skuCode", "quantity", "dyeLot", "legacyBatchNo", "unitCost", "remark");
        assertThat(InventoryImportFields.ALL)
                .allSatisfy(field -> assertThat(field.aliases()).isNotEmpty());
    }

    @Test
    void aliasesCoverRealLegacyHeadersAndDoNotStealOtherFields() {
        assertThat(InventoryImportFields.byKey("skuCode").orElseThrow().aliases())
                .contains("货号", "货品编码", "商品编码");
        assertThat(InventoryImportFields.byKey("quantity").orElseThrow().aliases())
                .contains("剩余米数", "库存数量");
        assertThat(InventoryImportFields.byKey("dyeLot").orElseThrow().aliases())
                .contains("缸号");
        assertThat(InventoryImportFields.byKey("legacyBatchNo").orElseThrow().aliases())
                .contains("旧系统批次号");
        // 字段集合与既有期初建账模板同口径：不悄悄长出一个模板没有的字段
        assertThat(new HashSet<>(InventoryImportFields.ALL.stream().map(f -> f.key()).toList()))
                .isEqualTo(new HashSet<>(List.of("skuCode", "quantity", "dyeLot", "legacyBatchNo",
                        "unitCost", "remark")));
    }

    /**
     * 红证（issue #9772）：真机验收时 AI 以 99% 置信度把「色号」映射到「缸号」——
     * 因为 dyeLot 的别名里有「色号」。色号 = 颜色编号，缸号 = 染色批次，不是一回事；
     * 库存是资金级数据，这种别名撞车会让错映射被静默写进去。
     */
    @Test
    void colorCodeIsNotAnAliasOfDyeLot() {
        assertThat(InventoryImportFields.byKey("dyeLot").orElseThrow().aliases())
                .doesNotContain("色号", "颜色", "颜色编号", "色名");
        // 也不能被别的字段「捡走」：清单里没有色号这个口径（SKU 已编码颜色）
        assertThat(InventoryImportFields.ALL)
                .noneSatisfy(field -> assertThat(field.aliases()).contains("色号"));
    }

    @Test
    void unknownAndProductFieldsAreRejected() {
        assertThat(InventoryImportFields.isSupported("productId")).isFalse();
        assertThat(InventoryImportFields.isSupported("noSuchField")).isFalse();
        assertThat(InventoryImportFields.byKey("noSuchField")).isEmpty();
        assertThat(InventoryImportFields.isSupported("skuCode")).isTrue();
    }
}
