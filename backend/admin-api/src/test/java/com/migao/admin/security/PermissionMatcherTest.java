// case_ids: DF-007
package com.migao.admin.security;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 权限码匹配的唯一实现（RBAC v2 / issue #10023 P1b）。
 *
 * <p>三条口径各有一个正例 + 一个反例，防止「顺手放宽」：</p>
 * <ol>
 *   <li>精确码 / 通配；</li>
 *   <li>{@code manage} 隐含 {@code view}（反向不成立）；</li>
 *   <li>旧码兼容集（逐端点；不是整模块粗集合）。</li>
 * </ol>
 */
@DisplayName("权限码匹配：精确 / manage 隐含 view / 旧码兼容")
class PermissionMatcherTest {

    @Test
    @DisplayName("精确码与通配：持有即放行，陌生码拒")
    void exactAndWildcard() {
        assertThat(PermissionMatcher.grants(List.of("order:view"), "order:view")).isTrue();
        assertThat(PermissionMatcher.grants(List.of("*"), "order:manage")).isTrue();
        assertThat(PermissionMatcher.grants(List.of("product:view"), "order:view")).isFalse();
        assertThat(PermissionMatcher.grants(List.of(), "order:view")).isFalse();
        assertThat(PermissionMatcher.grants(null, "order:view")).isFalse();
    }

    @Test
    @DisplayName("manage 隐含 view；反向不成立（view 不放行写）")
    void manageImpliesView() {
        assertThat(PermissionMatcher.grants(List.of("order:manage"), "order:view")).isTrue();
        assertThat(PermissionMatcher.grants(List.of("order:view"), "order:manage")).isFalse();
        // 不同模块不互相蕴含
        assertThat(PermissionMatcher.grants(List.of("product:manage"), "order:view")).isFalse();
    }

    @Test
    @DisplayName("旧码兼容：逐端点生效；别的端点的旧码不放行")
    void legacyIsPerEndpoint() {
        // 建单端点：admin 新码 or 旧码 order:create
        assertThat(PermissionMatcher.grants(List.of("order:create"), "order:manage",
                new String[]{"order:create"})).isTrue();
        // 删单端点：旧码是 order:update —— 只持 create 的人**不许**删
        assertThat(PermissionMatcher.grants(List.of("order:create"), "order:manage",
                new String[]{"order:update"})).isFalse();
        // 空兼容集 = 不额外放行任何人
        assertThat(PermissionMatcher.grants(List.of("order:create"), "order:manage")).isFalse();
    }

    @Test
    @DisplayName("验收：新客服（order:manage）能建单；存量客服快照（无 create / manage）仍不能建单（R3）")
    void customerServiceCanCreateOrdersWithManageButLegacySnapshotCannot() {
        // 建单端点 POST /api/admin/orders：value = order:manage，legacy = {order:create}（见 OrderController）
        String[] createLegacy = {"order:create"};
        // ① 新客服账号（回退/种子默认含 order:manage）⇒ 建单放行
        assertThat(PermissionMatcher.grants(List.of("order:manage"), "order:manage", createLegacy)).isTrue();
        // ② 存量客服快照（order:list/detail/refund/update，按 R3 不重写）⇒ 仍不能建单
        assertThat(PermissionMatcher.grants(
                List.of("order:list", "order:detail", "order:refund", "order:update"),
                "order:manage", createLegacy)).isFalse();
        // ③ 存量销售（有 order:create）经 legacy 仍能建单（不因改码丢能力）
        assertThat(PermissionMatcher.grants(List.of("order:create"), "order:manage", createLegacy)).isTrue();
    }
}
