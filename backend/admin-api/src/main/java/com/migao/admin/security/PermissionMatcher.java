package com.migao.admin.security;

import java.util.Collection;

/**
 * 权限码匹配的**唯一实现**（RBAC v2 / issue #10023 的 P1b）。
 *
 * <p>三条放行口径，缺一不可：</p>
 * <ol>
 *   <li>持有所需码（或 {@code *} 通配）；</li>
 *   <li>命中该端点的**旧码兼容集**（{@link RequirePermission#legacy()}）—— 存量快照不重写，
 *       所以旧码必须在**同一端点**上继续生效；</li>
 *   <li>{@code manage} 隐含 {@code view}：需要 {@code X:view} 时，持 {@code X:manage} 也放行。
 *       反向**不成立**（view 不放行写操作）。</li>
 * </ol>
 *
 * <p>为什么做成纯函数：{@link PermissionInterceptor} 的 AOP 与 preHandle 两条路径、以及
 * 将来的端点等价性判据都要用同一份判定 —— 各写一份必然漂移（本仓 issue #4105 / #6063 的教训）。</p>
 */
public final class PermissionMatcher {

    private PermissionMatcher() {
    }

    /**
     * @param userPermissions 当前用户的有效权限码（可含 {@code *}）
     * @param required        本端点在新模型下的权限码
     * @param legacy          该端点的旧码兼容集（可为空）
     * @return 是否放行
     */
    public static boolean grants(Collection<String> userPermissions, String required, String... legacy) {
        if (userPermissions == null || required == null || required.isBlank()) {
            return false;
        }
        if (userPermissions.contains("*") || userPermissions.contains(required)) {
            return true;
        }
        if (required.endsWith(":view")) {
            String module = required.substring(0, required.length() - ":view".length());
            if (userPermissions.contains(module + ":manage")) {
                return true;
            }
        }
        if (legacy != null) {
            for (String code : legacy) {
                if (code != null && !code.isBlank() && userPermissions.contains(code)) {
                    return true;
                }
            }
        }
        return false;
    }
}
