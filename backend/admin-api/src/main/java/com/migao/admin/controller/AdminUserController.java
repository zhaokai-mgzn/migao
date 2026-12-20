package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.Role;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.RoleService;
import com.migao.admin.service.UserService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import org.springframework.web.bind.annotation.*;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * 员工（用户）管理控制器
 * 提供用户 CRUD、状态切换、密码重置等管理接口
 *
 * 前端路径前缀: /api/admin/users
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/users")
@RequiredArgsConstructor
public class AdminUserController {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    private final UserService userService;
    private final RoleService roleService;

    /**
     * 分页查询用户列表
     *
     * GET /api/admin/users?page=1&size=10&keyword=xxx&status=active
     * 权限：employee:list
     */
    @GetMapping
    @RequirePermission(value = "employee:view", legacy = {"employee:list"})
    public ApiResponse<PageResponse<Map<String, Object>>> getUsers(
            @RequestParam(defaultValue = "1") long page,
            @RequestParam(defaultValue = "10") long size,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String role) {
        Long tenantId = TenantContext.getTenantId();
        log.info("查询用户列表: page={}, size={}, keyword={}, status={}, tenantId={}", page, size, keyword, status, tenantId);
        PageResponse<User> result = userService.getUserPage(page, size, role, status, keyword, tenantId);

        // 转换为前端期望的 Employee 格式
        List<Map<String, Object>> items = result.getItems().stream()
                .map(this::toEmployeeMap)
                .collect(Collectors.toList());

        PageResponse<Map<String, Object>> mapped = PageResponse.of(
                result.getTotal(), result.getPage(), result.getSize(), items);
        return ApiResponse.success(mapped);
    }

    /**
     * 查询用户详情
     *
     * GET /api/admin/users/{id}
     * 权限：employee:list
     */
    @GetMapping("/{id}")
    @RequirePermission(value = "employee:view", legacy = {"employee:list"})
    public ApiResponse<Map<String, Object>> getUser(@PathVariable String id) {
        log.info("查询用户详情: id={}", id);
        User user = userService.getUserDetail(id);
        return ApiResponse.success(toEmployeeMap(user));
    }

    /**
     * 创建用户
     *
     * POST /api/admin/users
     * Body: { "phone": "xxx", "password": "xxx", "name": "xxx", "roleIds": [] }
     * 权限：employee:create（由 PermissionInterceptor 拦截校验）
     */
    @AuditLog(action = "create", resourceType = "employee")
    @PostMapping
    @RequirePermission(value = "employee:manage", legacy = {"employee:create"})
    public ApiResponse<User> createUser(@RequestBody Map<String, Object> body) {
        Long tenantId = TenantContext.getTenantId();
        // 手机号**选填**（2026-12-14 用户裁定「新增员工时手机号要改成选填，不能必填」）：
        // 员工登录走「用户名@企业编码 + 密码」（#5485），手机号只是档案/通知字段 ⇒ 缺省 = NULL
        // （不是空串：null 才是「未填写」，也避开唯一性查询里的 `phone = ''` 误命中）。
        String phone = StringUtils.hasText((String) body.get("phone")) ? ((String) body.get("phone")).trim() : null;
        // 员工登录用户名（issue #5485）：`username` 是**新列的实名**，不再是 phone 的兜底别名
        // （口径见 LoginIdentifiers：格式校验 + 租户内唯一 + 统一转小写）。
        String username = (String) body.get("username");
        // 但「一个登录标识都没有」的账号永远登不进来（短信登录拒绝员工角色，见 auth.employee-login 族）
        // ⇒ 手机号与用户名至少一个（页面新建本就强制用户名，这条只拦 API 直连）。
        if (phone == null && !StringUtils.hasText(username)) {
            throw BusinessException.validationError("手机号与登录用户名至少填写一个：两个都为空时员工无法登录");
        }
        String password = (String) body.get("password"); // 可选，不传则该账号无密码
        String name = (String) body.getOrDefault("name", "");
        String position = (String) body.getOrDefault("position", "");

        // 岗位/角色必须显式给出（issue #5987，fail-closed）：三样都没有时**不再**兜底成
        // `operator`（运营级 26 码含 order:create / inbound:create / finance:create / order:refund
        // 等写权限）—— 缺省 = 「没选岗位」，不是「运营」；缺省权限只许由调用方**显式声明**。
        // 页面（员工管理）本就强制选岗位 ⇒ 这条只拦 API 直连（AI 工具面 / 集成方 / 脚本）。
        // ⚠️ 闸门在任何解析/落库**之前**（BusinessException.validationError ⇒ 422 VALIDATION_ERROR）。
        boolean hasRoleKey = StringUtils.hasText((String) body.get("role"));
        boolean hasRoleId = body.get("roleIds") instanceof List<?> roleIdsSent && !roleIdsSent.isEmpty();
        if (!hasRoleKey && !hasRoleId && !StringUtils.hasText(position)) {
            throw BusinessException.validationError("请选择岗位或角色：创建员工必须显式指定 position 或 role/roleIds");
        }

        // 从请求体读取角色，支持 role 字段（字符串）或 roleIds（数组取第一个对应的角色代码）
        String role = null;
        List<?> roleIdList = null;
        if (hasRoleKey) {
            role = (String) body.get("role");
        } else if (hasRoleId) {
            roleIdList = (List<?>) body.get("roleIds");
            try {
                Role roleEntity = roleService.getRoleById(String.valueOf(roleIdList.get(0)));
                if (roleEntity != null) {
                    role = roleEntity.getCode();
                }
            } catch (Exception e) {
                log.warn("根据 roleId 查找角色失败: {}", roleIdList.get(0), e);
            }
        } else {
            // 岗位=角色体系（#2969）：只传岗位时，按岗位名解析岗位角色，
            // 使 user_roles 关联 / JWT roles claim / ai-agent allowed_roles 保持岗位角色语义
            Role positionRole = roleService.getRoleByPosition(position, tenantId);
            if (positionRole != null) {
                role = positionRole.getCode();
            }
        }
        if (hasRoleKey && !StringUtils.hasText((String) body.get("role"))) {
            // 「显式传了 role 但值是空白」是缺省的另一种写法 ⇒ 同样拒绝（不得被空串骗过落下游）
            throw BusinessException.validationError("角色不能为空，请选择有效的岗位或角色");
        }
        if (!StringUtils.hasText(role)) {
            // 传了岗位/roleId 但解析不出角色 ⇒ 拒绝，不落到任何默认角色（fail-closed）
            throw BusinessException.validationError("无法解析该岗位/角色，请选择有效的岗位");
        }

        // 岗位展示值兜底：未传岗位时回退为角色名（既有契约 employee-role.position-fallback）
        if (!StringUtils.hasText(position)) {
            position = role;
        }

        // 权限快照来源（#2969）：只传岗位（未显式传 role/roleIds）时按岗位默认权限预填
        Role positionRole = null;
        if (!hasRoleKey && !hasRoleId) {
            positionRole = roleService.getRoleByPosition(position, tenantId);
        }

        // 从请求体读取权限列表（前端 TreeCheckbox 发送的菜单权限码 JSON 数组）
        String permissions = null;
        Object permsObj = body.get("permissions");
        if (permsObj instanceof List<?> list) {
            try {
                permissions = OBJECT_MAPPER.writeValueAsString(list);
            } catch (Exception e) {
                log.warn("序列化 permissions 失败", e);
            }
        }
        // 快照式兜底（#2969）：未传权限或为空时，自动带出岗位默认权限（role_permissions）作为快照
        if ((permissions == null || "[]".equals(permissions))
                && positionRole != null && !"admin".equals(positionRole.getCode())) {
            List<String> defaultCodes = roleService.getRolePermissions(positionRole.getId()).stream()
                    .map(com.migao.admin.entity.Permission::getCode)
                    .filter(java.util.Objects::nonNull)
                    .distinct()
                    .collect(Collectors.toList());
            if (!defaultCodes.isEmpty()) {
                try {
                    permissions = OBJECT_MAPPER.writeValueAsString(defaultCodes);
                    log.info("员工无显式权限，按岗位默认权限兜底: position={}, permissions={}", position, defaultCodes);
                } catch (Exception e) {
                    log.warn("序列化岗位默认权限失败", e);
                }
            }
        }

        log.info("创建用户: phone={}, name={}, role={}, position={}, tenantId={}", phone, name, role, position, tenantId);
        // 初始密码 ⇒ 置强制改密（issue #5485）：管理员知道这个密码，它只是「初始密码」。
        // ⚠️ 只在**确实设了密码**时置 true —— 没密码的账号被标成强制改密会永久锁死
        //    （改密要校验旧密码，而旧密码是 null）。短信登录的管理员因此不受影响。
        User user = userService.createUser(phone, password, name, role, position, permissions, tenantId,
                username, password != null && !password.isBlank());

        // 如果传了 roleIds，同步写入 user_roles 关联表（岗位场景已由 UserService.createUser 按 role code 关联）
        if (roleIdList != null && !roleIdList.isEmpty()) {
            for (Object rid : roleIdList) {
                try {
                    roleService.assignRoleToUser(user.getId(), String.valueOf(rid), tenantId);
                } catch (Exception e) {
                    log.warn("为用户分配角色失败: userId={}, roleId={}", user.getId(), rid, e);
                }
            }
        }

        return ApiResponse.success(user);
    }

    /**
     * 更新用户
     *
     * PUT /api/admin/users/{id}
     * Body: { "name": "xxx", "phone": "xxx", "password": "xxx", "roleIds": ["xxx"] }
     * 权限：employee:create
     */
    @AuditLog(action = "update", resourceType = "employee")
    @PutMapping("/{id}")
    @RequirePermission(value = "employee:manage", legacy = {"employee:create"})
    public ApiResponse<User> updateUser(@PathVariable String id, @RequestBody Map<String, Object> body) {
        String name = (String) body.get("name");
        String avatar = (String) body.get("avatar");
        String role = (String) body.get("role");
        String position = (String) body.get("position");
        String phone = (String) body.get("phone");
        Long tenantId = TenantContext.getTenantId();

        // 角色解析（issue #3550）：与 createUser 同语义 —— 显式 role 优先，否则 roleIds
        // （角色表主键 ID 列表）取首个解析角色 code。原先 updateUser 完全忽略 roleIds
        // → 生意管家/前端「改成某角色」HTTP 200 假成功，user.role 与 user_roles 均未变。
        if (!org.springframework.util.StringUtils.hasText(role)
                && body.get("roleIds") instanceof List<?> roleIdList && !roleIdList.isEmpty()) {
            String roleId = String.valueOf(roleIdList.get(0));
            try {
                Role roleEntity = roleService.getRoleById(roleId);
                role = roleEntity.getCode();
            } catch (Exception e) {
                log.warn("根据 roleId 查找角色失败: {}", roleId, e);
            }
        }

        // 岗位=角色体系（#2969）：未显式传 role/roleIds 时，按岗位名解析岗位角色（编辑切岗位联动角色）
        if (role == null && org.springframework.util.StringUtils.hasText(position)) {
            Role positionRole = roleService.getRoleByPosition(position, tenantId);
            if (positionRole != null) {
                role = positionRole.getCode();
            }
        }

        // 如果有密码，同步修改（issue #5485：管理员设的密码是「初始密码」⇒ 一并置强制改密）
        String password = (String) body.get("password");
        if (password != null && !password.isEmpty()) {
            userService.changePassword(id, password, true);
        }

        // 从请求体读取权限列表（快照式：员工权限 = 员工管理保存的勾选）
        String permissions = null;
        Object permsObj = body.get("permissions");
        if (permsObj instanceof List<?> list) {
            try {
                permissions = OBJECT_MAPPER.writeValueAsString(list);
            } catch (Exception e) {
                log.warn("序列化 permissions 失败", e);
            }
        }
        // 快照式兜底（#2969）：未传权限或为空且指定了岗位时，自动带出岗位默认权限（role_permissions）作为快照
        if ((permissions == null || "[]".equals(permissions))
                && org.springframework.util.StringUtils.hasText(position)) {
            Role positionRole = roleService.getRoleByPosition(position, tenantId);
            if (positionRole != null && !"admin".equals(positionRole.getCode())) {
                List<String> defaultCodes = roleService.getRolePermissions(positionRole.getId()).stream()
                        .map(com.migao.admin.entity.Permission::getCode)
                        .filter(java.util.Objects::nonNull)
                        .distinct()
                        .collect(Collectors.toList());
                if (!defaultCodes.isEmpty()) {
                    try {
                        permissions = OBJECT_MAPPER.writeValueAsString(defaultCodes);
                        log.info("员工无显式权限，按岗位默认权限兜底: position={}, permissions={}", position, defaultCodes);
                    } catch (Exception e) {
                        log.warn("序列化岗位默认权限失败", e);
                    }
                }
            }
        }

        log.info("更新用户: id={}, name={}, position={}", id, name, position);
        // username（issue #5485）：null = 不改；非空 ⇒ 转小写 + 格式校验 + 租户内唯一（排除自己）
        String username = (String) body.get("username");
        User user = userService.updateUser(id, name, avatar, role, position, permissions, phone, username);
        return ApiResponse.success(user);
    }

    /**
     * 删除用户
     *
     * DELETE /api/admin/users/{id}
     * 权限：employee:create
     */
    @AuditLog(action = "delete", resourceType = "employee")
    @DeleteMapping("/{id}")
    @RequirePermission(value = "employee:manage", legacy = {"employee:create"})
    public ApiResponse<Void> deleteUser(@PathVariable String id) {
        log.info("删除用户: id={}", id);
        userService.deleteUser(id);
        return ApiResponse.success();
    }

    /**
     * 重置用户密码
     *
     * PUT /api/admin/users/{id}/reset-password
     * Body: { "newPassword": "xxx" }
     * 权限：employee:create
     */
    @AuditLog(action = "reset_password", resourceType = "employee")
    @PutMapping("/{id}/reset-password")
    @RequirePermission(value = "employee:manage", legacy = {"employee:create"})
    public ApiResponse<Map<String, String>> resetPassword(@PathVariable String id,
                                                           @RequestBody(required = false) Map<String, String> body) {
        String newPassword = null;
        if (body != null) {
            newPassword = body.get("newPassword");
        }

        if (newPassword != null && !newPassword.isEmpty()) {
            userService.changePassword(id, newPassword);
            log.info("重置用户密码(自定义): id={}", id);
            return ApiResponse.success(Map.of("message", "密码已重置"));
        } else {
            String defaultPwd = userService.resetPassword(id);
            log.info("重置用户密码(默认): id={}", id);
            return ApiResponse.success(Map.of("message", "密码已重置", "defaultPassword", defaultPwd));
        }
    }

    /**
     * 切换用户状态（启用/禁用）
     *
     * PUT /api/admin/users/{id}/status
     * Body: { "status": "active" | "disabled" }
     * 权限：employee:create
     */
    @AuditLog(action = "toggle_status", resourceType = "employee")
    @PutMapping("/{id}/status")
    @RequirePermission(value = "employee:manage", legacy = {"employee:create"})
    public ApiResponse<Void> toggleUserStatus(@PathVariable String id, @RequestBody Map<String, String> body) {
        String status = body.get("status");
        log.info("切换用户状态: id={}, status={}", id, status);
        if ("active".equals(status)) {
            userService.enableUser(id);
        } else {
            userService.disableUser(id);
        }
        return ApiResponse.success();
    }

    /**
     * 将 User 实体转换为前端 Employee 格式
     */
    private Map<String, Object> toEmployeeMap(User user) {
        Map<String, Object> map = new HashMap<>();
        map.put("id", user.getId());
        map.put("username", user.getPhone());
        map.put("name", user.getNickname());
        map.put("phone", user.getPhone());
        // 员工登录用户名（issue #5485）：`username` 这个键历史上等于手机号，**不动它**（存量消费者很多）；
        // 新列以 `employeeUsername` 下发（null = 尚未补设）。前端员工管理页显示/编辑用这个键。
        map.put("employeeUsername", user.getUsername());
        map.put("mustChangePassword", Boolean.TRUE.equals(user.getMustChangePassword()));
        map.put("email", null);
        map.put("role", user.getRole());
        // position 为空时回退到 role 名称
        String position = user.getPosition();
        if (position == null || position.isBlank()) {
            position = user.getRole() != null ? user.getRole() : "";
        }
        map.put("position", position);
        map.put("status", user.getStatus());
        map.put("createdAt", user.getCreatedAt());
        map.put("updatedAt", user.getUpdatedAt());

        // 构建 roles 数组
        List<Role> roles = roleService.getUserRoles(user.getId());
        if (roles.isEmpty() && user.getRole() != null) {
            // 回退到 User.role 字段构造伪角色对象
            map.put("roles", List.of(Map.of("id", 0, "name", user.getRole(), "code", user.getRole())));
        } else {
            map.put("roles", roles.stream().map(r -> {
                Map<String, Object> rm = new HashMap<>();
                rm.put("id", r.getId());
                rm.put("name", r.getName());
                rm.put("code", r.getCode());
                return rm;
            }).collect(Collectors.toList()));
        }

        // 解析 permissions JSON 数组，返回给前端
        try {
            if (user.getPermissions() != null && !user.getPermissions().isEmpty()) {
                map.put("permissions", OBJECT_MAPPER.readValue(
                    user.getPermissions(), List.class));
            } else {
                map.put("permissions", List.of());
            }
        } catch (Exception e) {
            map.put("permissions", List.of());
        }

        return map;
    }
}
