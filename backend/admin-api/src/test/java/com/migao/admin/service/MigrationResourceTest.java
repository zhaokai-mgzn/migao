// case_ids: MIG-016

package com.migao.admin.service;

import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 迁移资源枚举（issue #9761）：code / AI 路径 / 中文标签是**稳定契约**。
 *
 * <p>路径写错 ⇒ admin-api 请求打到不存在的内部端点 ⇒ 映射永远降级（页面还能手工映射，
 * 所以不会报红，只会「AI 好像不太好用」）—— 这正是需要静态判据钉住它的原因。</p>
 */
class MigrationResourceTest {

    @Test
    void exposesExactlyTheThreeSupportedResources() {
        assertThat(Arrays.stream(MigrationResource.values()).map(MigrationResource::code).toList())
                .containsExactly("customer", "inventory", "order");
        // 商品本期不做：枚举里不能提前长出一个「看起来支持」的值
        assertThat(MigrationResource.values()).extracting(MigrationResource::code)
                .doesNotContain("product");
    }

    @Test
    void aiPathsAreUniqueAndPointToInternalMigrationNamespace() {
        List<String> paths = Arrays.stream(MigrationResource.values())
                .map(MigrationResource::aiPath).toList();
        assertThat(paths).doesNotHaveDuplicates()
                .allSatisfy(path -> assertThat(path)
                        .startsWith("/api/internal/migration/")
                        .endsWith("-mapping"));
        assertThat(MigrationResource.CUSTOMER.aiPath())
                .isEqualTo("/api/internal/migration/customer-mapping");
        assertThat(MigrationResource.INVENTORY.aiPath())
                .isEqualTo("/api/internal/migration/inventory-mapping");
        assertThat(MigrationResource.ORDER.aiPath())
                .isEqualTo("/api/internal/migration/order-mapping");
    }

    @Test
    void labelsAreChineseAndNonEmpty() {
        assertThat(Arrays.stream(MigrationResource.values()).map(MigrationResource::label).toList())
                .containsExactly("客户", "期初库存", "历史订单");
    }
}
