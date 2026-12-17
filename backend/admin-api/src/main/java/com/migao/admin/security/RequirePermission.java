package com.migao.admin.security;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 权限注解 —— **生产授权主路径**（issue #4105 F9 修正：旧 javadoc 写「预留，当前未被任何
 * Controller/Service 使用」，与事实相反）。
 *
 * <p>{@link PermissionInterceptor} 以 AOP 拦截带本注解的方法与类，按
 * {@code RoleService.getUserPermissions(userId)} 校验权限码；拒绝时抛
 * {@link com.migao.admin.exception.PermissionDeniedException}，由
 * {@code GlobalExceptionHandler} 生成 403 + 可执行 suggestion。</p>
 *
 * <p>与路径级门禁的分工：{@code SecurityConfig#adminApiAuthorizationManager()} 只区分
 * 平台管理员/{@code service}/C 端消费者角色，其余商户员工角色一律放行到业务层，
 * 由本注解决定具体接口能否访问。RBAC 全貌见 {@code docs/wiki/RBAC.md}。</p>
 *
 * <p>用法：类级声明整个 Controller 的所需权限，方法级可覆盖为更精确的权限码
 * （解析顺序：方法级优先，其次类级），如 {@code @RequirePermission(value = "product:view", legacy = {"product:list"})}。</p>
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface RequirePermission {
    /**
     * 所需权限，格式为 "模块:操作"
     * 如："product:manage", "knowledge:manage"
     *
     * @return 权限字符串
     */
    String value();

    /**
     * **旧码兼容集**（RBAC v2 / issue #10023 的 P1b）：本端点在新模型下用 {@link #value()}，
     * 但**存量员工的权限快照**里可能还是旧码（快照式权限，不重写）⇒ 命中这里任意一个旧码同样放行。
     *
     * <p>口径（三选一即放行）：① 持 {@link #value()}；② 命中 {@link #legacy()} 中任意一个；
     * ③ {@code value} 是 {@code X:view} 且持同模块 {@code X:manage}（manage 隐含 view）。</p>
     *
     * <p>🔴 {@code legacy} 必须是**该端点切换前真正生效的码**（逐端点，不是整模块的粗集合）——
     * 否则「只持 create 的人」会顺带获得删单权。切换时按
     * {@code rbac/endpoint-permissions.json} 的改前基线逐条填，并由判据核对。</p>
     */
    String[] legacy() default {};
}
