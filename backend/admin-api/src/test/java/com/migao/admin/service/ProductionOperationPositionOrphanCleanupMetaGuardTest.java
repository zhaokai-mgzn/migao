// case_ids: PG-020, PG-039
package com.migao.admin.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🧱 类级元守卫（issue #10160）：残留价目行清理必须覆盖同一逻辑工序的**全部**物理行。
 *
 * <h2>为什么只修一处 = 没修</h2>
 * 读面 {@code collapseToLogical} 只展示一条代表行，而 {@code production_operation_positions}
 * 同一 {@code logical_name} 可能有 通用 / 布帘 / 纱帘 / 帘头 多条行。只要清理实现退化成
 * 「按 id 删一条」，页面就永远删不干净（刷新后下一条顶上来）。行为面的多行判据在
 * {@code ProductionOperationPositionCommandServiceTest#cleaningOrphanRemovesAllPhysicalRowsOfSameLogicalOperation}；
 * 本文把「不得按单 id 删残留」钉在源码形态上，防止以后有人为了省事改回单行删除。
 */
@DisplayName("🧱 类级元守卫（#10160）：残留价目行清理必须遍历同逻辑工序全部候选行")
class ProductionOperationPositionOrphanCleanupMetaGuardTest {

    private static final Path SERVICE = Paths.get(
            "src/main/java/com/migao/admin/service/ProductionOperationPositionCommandService.java");

    @Test
    @DisplayName("#10160 判据 1：同一逻辑工序全量候选 + 不按单 id 直接删")
    void cleanupCoversAllPhysicalRowsOfTheLogicalOperation() throws IOException {
        String body = methodBody(read(), "public Map<String, Object> deleteOrphan(");
        assertThat(violation(body)).as("清理实现必须遍历同逻辑工序候选行（见 deleteOrphan）").isEmpty();
    }

    @Test
    @DisplayName("#10160 判据 2：判别力自证 —— 单行删除的合成语料必须被判红")
    void guardRejectsTheSingleRowShape() {
        String mutant = "public Map<String, Object> deleteOrphan(String id, Long tenantId) {"
                + " int rows = productionOperationPositionMapper.softDelete(id, tenantId, now); }";
        assertThat(violation(mutant)).as("单 id 删除形态必须判红（否则本守卫是空断言）").isNotEmpty();
    }

    private static String violation(String body) {
        if (!body.contains(".eq(ProductionOperationPosition::getLogicalName")) {
            return "缺少同一 logical_name 的候选行查询";
        }
        if (!body.contains("candidates.values()")) {
            return "缺少对同逻辑工序候选行的遍历";
        }
        if (body.contains("softDelete(id, tenantId")) {
            return "仍按单个 id 直接删除残留行（刷新后同逻辑工序的下一条会顶上来）";
        }
        return "";
    }

    private static String methodBody(String source, String signature) {
        int start = source.indexOf(signature);
        assertThat(start).as("找不到方法 %s（签名变了 ⇒ 本守卫失锚）", signature).isGreaterThanOrEqualTo(0);
        int brace = source.indexOf('{', start);
        int depth = 0;
        for (int i = brace; i < source.length(); i++) {
            char c = source.charAt(i);
            if (c == '{') {
                depth++;
            } else if (c == '}' && --depth == 0) {
                return source.substring(brace, i + 1);
            }
        }
        throw new AssertionError("方法体未闭合: " + signature);
    }

    private static String read() throws IOException {
        return Files.readString(SERVICE, StandardCharsets.UTF_8);
    }
}
