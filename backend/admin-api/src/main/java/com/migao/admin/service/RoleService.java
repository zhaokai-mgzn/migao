package com.migao.admin.service;

import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.Permission;
import com.migao.admin.entity.Role;
import com.migao.admin.entity.RolePermission;
import com.migao.admin.entity.User;
import com.migao.admin.entity.UserRole;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.PermissionMapper;
import com.migao.admin.mapper.RoleMapper;
import com.migao.admin.mapper.RolePermissionMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.mapper.UserRoleMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 角色服务类
 * 处理角色 CRUD、用户角色关联、角色权限等业务逻辑
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RoleService {

    private final RoleMapper roleMapper;
    private final PermissionMapper permissionMapper;
    private final UserRoleMapper userRoleMapper;
    private final UserMapper userMapper;
    private final RolePermissionMapper rolePermissionMapper;

    // ==================== 角色查询 ====================

    /**
     * 根据岗位名（或角色码）查找岗位角色（#2969 岗位=角色体系）
     *
     * 员工创建/编辑时前端只提交岗位名（position），后端按 name（或 code 兜底）
     * 解析出岗位对应的角色，便于 user_roles 关联与 JWT roles claim 保持角色语义。
     *
     * @param position 岗位名（如「客服」）或角色 code（如 customer_service）
     * @param tenantId 租户ID
     * @return 命中角色；未命中返回 null（保持默认 operator 兼容自由输入岗位）
     */
    public Role getRoleByPosition(String position, Long tenantId) {
        if (!StringUtils.hasText(position)) {
            return null;
        }
        // 精确 code 优先（code 唯一）
        Role byCode = roleMapper.selectOne(new LambdaQueryWrapper<Role>()
                .eq(Role::getCode, position)
                .eq(Role::getTenantId, tenantId)
                .eq(Role::getDeleted, 0)
                .last("LIMIT 1"));
        if (byCode != null) {
            return byCode;
        }
        // 其次按 name（岗位名）匹配
        return roleMapper.selectOne(new LambdaQueryWrapper<Role>()
                .eq(Role::getName, position)
                .eq(Role::getTenantId, tenantId)
                .eq(Role::getDeleted, 0)
                .last("LIMIT 1"));
    }

    /**
     * 岗位的**展示名**（面向用户的输出口径 —— 页面不许出现内部标识，§31 P3）。
     *
     * <p>`users.position` 有两种历史写法：**岗位名**（员工管理页建号，如「客服」）与**角色码**
     * （API / 脚本建号，如 {@code knowledge_editor}）。展示层一律解析成角色名（= 岗位名）；
     * 解析不到（自定义岗位名、"车间主任"这类没登记角色的）⇒ **原样返回**（那本来就是人话）。</p>
     *
     * <p>本方法是 {@code /api/auth/me} 与 {@code /api/admin/user/info} 的 {@code position} 字段
     * 唯一取值口径（2026-10-18 用户截图：「这里的岗位不要用英文」—— 改前直接把 users.position 原样上屏）。</p>
     *
     * @param position 岗位名（如「客服」）或角色 code（如 customer_service）
     * @param tenantId 租户ID
     * @return 展示用岗位名；入参为空 ⇒ 原样返回（null / 空串）
     */
    public String displayPosition(String position, Long tenantId) {
        Role role = getRoleByPosition(position, tenantId);
        return role != null && StringUtils.hasText(role.getName()) ? role.getName() : position;
    }

    /**
     * 根据用户ID查询用户的所有角色
     *
     * @param userId 用户ID
     * @return 角色列表
     */
    public List<Role> getUserRoles(String userId) {
        LambdaQueryWrapper<UserRole> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(UserRole::getUserId, userId)
                .eq(UserRole::getDeleted, 0);
        List<UserRole> userRoles = userRoleMapper.selectList(wrapper);

        if (userRoles.isEmpty()) {
            return List.of();
        }

        List<String> roleIds = userRoles.stream()
                .map(UserRole::getRoleId)
                .collect(Collectors.toList());

        return roleMapper.selectBatchIds(roleIds);
    }

    /**
     * 该用户的**生效数据范围**（issue #7372 段 1）：取所有角色里**最宽**的那个。
     *
     * <p>取数复用 {@link #getUserRoles}（本仓「用户有哪些角色」的单一实现点）——
     * 不在这里重写一套关联查询，否则角色表一变就有两份口径。</p>
     *
     * @param userId 用户 id（可空 ⇒ 按最宽处理，见 {@code DataScope.resolve}）
     */
    public String resolveDataScope(String userId) {
        if (!org.springframework.util.StringUtils.hasText(userId)) {
            return com.migao.admin.security.DataScope.TENANT;
        }
        java.util.List<Role> roles = getUserRoles(userId);
        java.util.List<String> scopes = roles.stream()
                .map(Role::getDataScope)
                .collect(java.util.stream.Collectors.toList());
        return com.migao.admin.security.DataScope.resolve(scopes);
    }

    /**
     * 根据用户ID查询用户的所有角色代码
     *
     * @param userId 用户ID
     * @return 角色代码列表
     */
    public List<String> getUserRoleCodes(String userId) {
        List<Role> roles = getUserRoles(userId);
        if (roles.isEmpty()) {
            // 回退到 User 表的 role 字段
            User user = userMapper.selectById(userId);
            if (user != null && StringUtils.hasText(user.getRole())) {
                return List.of(user.getRole());
            }
            return List.of();
        }
        return roles.stream()
                .map(Role::getCode)
                .collect(Collectors.toList());
    }

    // ==================== 权限查询 ====================

    /**
     * 根据角色ID查询角色的所有权限（role_permissions 关联表 → permissions 表）
     *
     * @param roleId 角色ID
     * @return 权限列表
     */
    public List<Permission> getRolePermissions(String roleId) {
        Role role = roleMapper.selectById(roleId);
        if (role == null) {
            return List.of();
        }
        return getPermissionsByRoleId(role.getId());
    }

    /**
     * 根据角色ID查询权限列表（role_permissions 关联）
     */
    private List<Permission> getPermissionsByRoleId(String roleId) {
        List<String> permissionIds = getRolePermissionIds(roleId);
        if (permissionIds.isEmpty()) {
            return List.of();
        }
        return permissionMapper.selectBatchIds(permissionIds);
    }

    /**
     * 根据角色ID查询 role_permissions 中的权限 ID 列表
     */
    private List<String> getRolePermissionIds(String roleId) {
        LambdaQueryWrapper<RolePermission> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(RolePermission::getRoleId, roleId)
                .eq(RolePermission::getDeleted, 0);
        List<RolePermission> rps = rolePermissionMapper.selectList(wrapper);
        if (rps.isEmpty()) {
            return List.of();
        }
        return rps.stream()
                .map(RolePermission::getPermissionId)
                .collect(Collectors.toList());
    }

    /**
     * 根据角色ID查询权限码列表（role_permissions → permissions.code）
     * 无关联记录时返回空集（调用方决定是否回退到硬编码映射）。
     */
    private List<String> getRolePermissionCodes(String roleId) {
        List<Permission> perms = getPermissionsByRoleId(roleId);
        return perms.stream()
                .map(Permission::getCode)
                .filter(Objects::nonNull)
                .collect(Collectors.toList());
    }

    /**
     * 获取单个角色的权限码：优先 role_permissions 关联（角色管理勾选），
     * 无关联时回退到内置角色的硬编码映射（admin/operator/product_manager/knowledge_editor）。
     */
    private List<String> getPermissionCodesForRoleEntity(Role role) {
        if ("admin".equals(role.getCode())) {
            return List.of("*");
        }
        List<String> fromDb = getRolePermissionCodes(role.getId());
        if (!fromDb.isEmpty()) {
            return fromDb;
        }
        return getPermissionCodesForRole(role.getCode());
    }

    /**
     * 角色码 → 该角色**隐含的生效权限码**（issue #4104 的 ⊆ 门禁用它算「授予这个角色会顺带授予哪些码」）。
     *
     * <p>口径与 {@link #getUserPermissions(String)} 的角色分支**同一份**实现：先按角色行取
     * {@code role_permissions}，无关联记录回退内置硬编码映射；{@code admin} 恒为 {@code ["*"]}。
     * 两处若各写一份，必然漂移成「快照面拦得住、角色面拦不住」。</p>
     *
     * <p>租户内查不到该角色码 ⇒ 走内置回退（与运行时一致：运行时的角色解析也走同一回退）；
     * 但**只按传入租户查角色行** ⇒ 不跨租户解析，不泄露他租户的角色/权限是否存在。</p>
     *
     * @param roleCode 角色码（null / 空 ⇒ 空集）
     * @param tenantId 目标租户（null ⇒ 跳过角色行查询，直接走内置回退）
     */
    public List<String> getEffectivePermissionCodesForRoleCode(String roleCode, Long tenantId) {
        if (!StringUtils.hasText(roleCode)) {
            return List.of();
        }
        if ("admin".equals(roleCode)) {
            return List.of("*");
        }
        if (tenantId != null) {
            LambdaQueryWrapper<Role> wrapper = new LambdaQueryWrapper<>();
            wrapper.eq(Role::getCode, roleCode)
                    .eq(Role::getTenantId, tenantId)
                    .eq(Role::getDeleted, 0);
            Role role = roleMapper.selectOne(wrapper);
            if (role != null) {
                return getPermissionCodesForRoleEntity(role);
            }
        }
        return getPermissionCodesForRole(roleCode);
    }

    /**
     * 根据用户ID查询用户的所有权限
     *
     * 岗位权限体系（#2969）快照式语义：员工管理保存的权限勾选 = 员工最终权限，
     * 与岗位脱钩（后续改岗位默认权限不影响已建员工）。admin 恒为全部权限。
     * 兼容存量：无 users.permissions 快照（历史员工 / ai-agent 直接创建）时，
     * 回退角色权限合并逻辑（role_permissions 优先，内置角色回退硬编码）。
     *
     * @param userId 用户ID
     * @return 权限代码列表
     */
    public List<String> getUserPermissions(String userId) {
        User user = userMapper.selectById(userId);
        if (user != null) {
            if ("admin".equals(user.getRole())) {
                return List.of("*");  // admin 恒为全部权限
            }
            List<String> snapshot = parseSnapshotPermissions(user.getPermissions());
            if (snapshot != null) {
                // 快照式：员工管理保存的勾选即最终权限（岗位默认权限已在创建时预填并入快照）
                return snapshot;
            }
        }

        // ── 兼容存量：无快照时回退角色权限逻辑 ──
        List<Role> roles = getUserRoles(userId);

        // 如果用户没有通过 user_roles 分配角色，尝试从 User 表的 role 字段获取
        if (roles.isEmpty()) {
            if (user == null) {
                user = userMapper.selectById(userId);
            }
            if (user != null && StringUtils.hasText(user.getRole())) {
                if ("admin".equals(user.getRole())) {
                    return List.of("*");  // admin 始终拥有全部权限
                }
                Set<String> permSet = new HashSet<>(getPermissionCodesForRole(user.getRole()));
                mergeUserPermissions(user, permSet);
                return new ArrayList<>(permSet);
            }
            if (user != null) {
                Set<String> permSet = new HashSet<>();
                mergeUserPermissions(user, permSet);
                return new ArrayList<>(permSet);
            }
            return List.of();
        }

        // 检查是否为 admin 角色——admin 始终拥有全部权限
        for (Role role : roles) {
            if ("admin".equals(role.getCode())) {
                return List.of("*");
            }
        }

        // 非 admin 角色：合并角色权限（role_permissions 优先，内置角色回退硬编码）+ 用户个人权限
        Set<String> permissionSet = new HashSet<>();
        for (Role role : roles) {
            permissionSet.addAll(getPermissionCodesForRoleEntity(role));
        }

        // 合并 User.permissions 字段（细粒度菜单权限）
        if (user == null) {
            user = userMapper.selectById(userId);
        }
        if (user != null) {
            mergeUserPermissions(user, permissionSet);
        }

        return new ArrayList<>(permissionSet);
    }

    /**
     * 解析 users.permissions 快照（岗位权限体系 #2969）。
     *
     * @param raw users.permissions 原始值（JSON 数组字符串；null/空白 = 无快照）
     * @return 快照权限码列表；无快照（raw 为 null/空白）时返回 null
     */
    private List<String> parseSnapshotPermissions(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return OBJECT_MAPPER.readValue(raw, new TypeReference<List<String>>() {});
        } catch (Exception e) {
            log.warn("解析用户权限快照失败: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 根据角色代码获取权限码列表（直接返回字符串，不依赖 DB 查询）
     *
     * <p>🔴 <b>与种子矩阵的关系（issue #5683：两条机械约束）</b>：本方法对某个角色码返回的集合与
     * {@code RegistrationService.initializeDefaultRolesAndPermissions} 的同一角色码之间的关系，由
     * 判据 14 在 {@code tests/unit_ci_workflows/test_agent_permission_parity.py} 里**逐角色码穷举**守住 ——
     * ① <b>本方法不得比种子更宽</b>（多出种子没有的码 = 绕过岗位权限页的放宽，<b>无登记出口</b>）；
     * ② 两处的<b>逐值差异必须具名登记</b>在只许缩短的台账 {@code ROLE_FALLBACK_DIVERGENCES} 里
     * （未登记即红、差异变了即红、差异消失而条目还在也红）。</p>
     *
     * <p>⚠️ 差异<b>是否应当存在</b>是一次<b>授权决定</b>（改本表 = 改「无权限快照的历史账号」的可见面 /
     * 可做面），判据不替人做这个决定。issue #5683 之前，{@code operator} 的 4 码差距登记在
     * {@code backend/ai-agent-service/tests/test_tool_permission_codes.py} 的那条绊线
     * （{@code test_operator_seed_is_a_superset_of_the_hardcoded_fallback}，断言 {@code fallback < seeded}）里；
     * 本单按用户批准的「补码」把回退补齐到与种子一致。</p>
     *
     * <p>⚠️ 本方法<b>只做计算、不写库</b>（回退路径不落 {@code role_permissions}）⇒ 改它只影响
     * 「无权限快照 / 无岗位权限行」的那些历史账号，<b>不动任何已存的授予行</b>。</p>
     */
    private List<String> getPermissionCodesForRole(String roleCode) {
        return switch (roleCode) {
            case "admin" -> List.of("*");
            case "operator" -> List.of(
                    "product:view", "product:manage", "customer:manage", "inbound:manage", "production:manage", "finance:manage", "employee:view", "agent:session:view", "after_sales:manage",
                    "order:manage",  // RBAC v2（#10023）两态码
                    "dashboard:view",
                    "order:list", "order:detail", "order:refund",
                    "product:list", "product:create", "product:category", "product:category:view",
                    "processing:manage", "production:view",
                    // issue #5683（**授权变更**，用户逐字批准「补码」）：把 operator 的回退**补齐到与种子
                    // 一致** —— 此前回退比种子少这 4 个码（该差距登记在
                    // backend/ai-agent-service/tests/test_tool_permission_codes.py 的那条绊线里，
                    // **不是**无人知道的疏漏）。补齐后，无快照的历史运营账号：「批量派单」不再「菜单看得见、
                    // 点进去 403」（本页第一屏读端点要 `processing:view`，而它持的节点码是 `processing:manage`）、
                    // 「入库单」菜单不再凭空消失（该节点码就是 `inbound:view`）、改得了加工单、建得了入库单。
                    // ⚠️ 只动本回退表：节点码（`frontend/admin-web/src/config/menu.ts`）与前端路由守卫
                    // 都**不需要**动 —— 受害者持管理码，守卫本来就过，403 来自 API 缺读码。
                    // ⚠️ issue #5291 那处注释曾逐字声称「与种子矩阵逐值同步」而实际少码：改注释无用，
                    // 值级不变量由上面 javadoc 点名的判据 14 机械守住。
                    "processing:view", "processing:update", "inbound:view", "inbound:create",
                    // 🔴 issue #8087（用户裁定 C）：运营是本轮**唯一**新增三把读码的岗位
                    "supplier:view", "purchase:view", "stock:view",
                    // issue #5291：两个域读码与种子矩阵逐值同步 —— 回退路径（无 role_permissions 记录）
                    // 若不跟上，「菜单/Agent 面看得见看不见」会按账号有没有权限快照分叉。
                    "customer:view",
                    "finance:view",
                    "agent:session",
                    "employee:list",
                    // issue #5246：与 RegistrationService 的 operator 默认权限表同步 ——
                    // 无 role_permissions 记录（历史/内置角色回退路径）时，运营也要有这两个**读**码，
                    // 否则回退路径下「侧边栏节点可见」与「DB 岗位默认」两套口径不一致。
                    "after_sales:view", "knowledge:view",
                    // issue #5246 追加单（写码）：同样与种子矩阵逐值同步 —— 回退路径若不跟上，
                    // 「老员工（无权限快照）改不了单、新员工能改」会成为只在一部分账号上出现的怪状。
                    // ⚠️ issue #5246（追加单）曾在此登记：「本 switch 只有 admin/operator/
                    // product_manager/knowledge_editor 四个 case：finance 与 customer_service 没有硬编码
                    // 回退（落 default ⇒ 空表），故本单对这两个岗位的**写码**只在种子矩阵与 V124 迁移里
                    // 落地（如实登记，非静默遗漏）」。
                    // 🔴 issue #5683 的复核结论（(b) 类，依据见 PR 正文）：那条登记的**主题是「写码」**、
                    // 且自述范围是「本单（#5246）的可见性变更范围」—— 它**没有**对「这三个角色在回退里
                    // 整体为空」作出决定 ⇒ 该面属**未覆盖**（`sales` 更从未被点名）。人类 2026-09-27
                    // 因此裁定补齐三岗（V124 只补了两个**读**码，且其自述理由「sales/finance 不在本单的
                    // 可见性变更范围内（不扩权）」是**当时那一单的范围声明**，不是长期决定）。
                    // 另一个曾可能的理由（「这些账号必然有 role_permissions 记录 ⇒ 回退永不命中」）
                    // 已被**证伪**：`getUserPermissions` 在**员工没有 user_roles 行**时直接调本方法
                    // （根本不经 role_permissions）—— 历史员工 / ai-agent 直接创建的账号正走这条路。
                    // 补码后本 switch 有 **7 个 case**，与种子矩阵逐角色码一致（判据 14 穷举守着）。
                    "order:update", "order:create", "customer:create", "finance:create",
                    "agent:session:manage",
                    // issue #5699 的 I4：同客服（运营今日持 order:list ⇒ 这四个端点本来就放行）
                    "production:execute"
                    // 注意：不含 system:manage —— 角色管理/企业信息/系统设置归 admin 专属（越权守卫）
            );
            case "product_manager" -> List.of(
                    "product:view", "product:manage",
                    "dashboard:view",
                    // issue #5291：历史岗位（无 roles 行，仅回退口径）原持 `product:category` /
                    // `processing:manage` ⇒ 同批回填两个读码，否则拆码会把它的生产/分类面**收权**
                    //（「只收窄不放宽」的反面：原持管理码者不受影响）。
                    "product:list", "product:create", "product:category", "product:category:view",
                    "processing:manage", "production:view",
                    // issue #5683：补 `processing:view`。⚠️ 本岗位的性质与 operator **不同** ——
                    // 它**不在种子矩阵里**（POC 期的历史角色码，本回退表是它**唯一**的一份默认定义）
                    // ⇒ operator 是「回退落后于种子，补码 = 追上」，本岗位是「只有一份定义、缺的是
                    // 它自己那条链上的读码」。理由：它持节点码 `processing:manage`（看得见「批量派单」）
                    // 而缺该页第一屏读码 ⇒ 点进去 403。
                    // 🔴 它与「节点码是否有意保留管理码」是同一处不一致的一体两面，需同批裁定。
                    "processing:view"
            );
            // ── 以下三个 case 由 issue #5683 新增（人类 2026-09-27 裁定，**授权变更**）──
            // 补码前它们**没有 case** ⇒ 落 `default -> List.of()` ⇒ **空表** ⇒ 走回退路径的历史账号
            // **零权限**（连「经营看板」都看不见）。码集**逐字取自** `RegistrationService` 的
            // 对应默认列表（不增不减），逐角色码的一致性由判据 14 穷举守住。
            case "customer_service" -> List.of(
                    "product:manage",
                    "product:view", "after_sales:manage", "agent:session:view", "production:manage",
                    "order:manage",  // RBAC v2（#10023）两态码
                    "dashboard:view", "order:list", "order:detail", "customer:view", "agent:session",
                    "processing:view", "inbound:view", "after_sales:view", "knowledge:view",
                    "agent:session:manage",
                    // issue #5699 的 I4：生产执行写码 —— 回退路径（无 role_permissions 记录的历史账号）
                    // 若不跟上，这批账号会在「建加工单/报工/打印/发货」上 403（它们今日靠 order:list 放行）。
                    "production:execute",
                    // issue #5988（人类 2026-10-02 裁定「应允许」）：客服**处理售后**是本职，
                    // 而 `after_sales:view`（#5246 补的读码）只让它**看见**售后工单 ⇒
                    // 建单/改状态仍要写码 `order:refund`，缺了就是「菜单看得见、动作做不了」。
                    "order:refund",
                    // 🔴 issue #9893（人类 2026-12-15 裁定 B）：**确认收款**是客服本职 ——
                    // 生产现场「kefu5 点确认收款提示没权限」，裁定逐字「这个不应该做权限拦截才对」，
                    // 并在追问中选定「B 给客服补 order:update（改动最小）」+ 可确认收款的岗位 = 客服/运营。
                    // 该动作的端点是 `PUT /api/admin/orders/{id}/payment`（生效码 `order:update`，
                    // #5246 起从读码拆出）；四源（本回退 / `RegistrationService` 种子 /
                    // `rbac/manifest.json#roles.seed` / 存量迁移 V236）已同批同步。
                    "order:update"
            );
            case "sales" -> List.of(
                    "product:view", "production:manage",
                    "order:manage",  // RBAC v2（#10023）两态码
                    "dashboard:view", "product:list", "order:list", "order:detail", "customer:view",
                    "processing:view", "inbound:view",
                    // issue #5699 的 I4：销售今日持 order:list ⇒ 这四个写端点本来就放行（收窄即现场停线）
                    "production:execute",
                    // issue #5988（人类 2026-10-02 裁定「应允许」）：销售**下单**是本职。
                    // 此前它持 `order:list`/`order:detail`（看得见订单）却没有 `order:create`
                    // ⇒ 建单 403（#5246 有意把写码留给运营；本次裁定改口径）。
                    "order:create"
            );
            case "finance" -> List.of(
                    "production:manage", "finance:manage",
                    "order:view",  // RBAC v2（#10023）两态码
                    "dashboard:view", "order:list", "order:detail", "finance:view",
                    "processing:view", "inbound:view", "finance:create",
                    // issue #5699 的 I4：同销售（财务今日持 order:list）
                    "production:execute",
                    // issue #5988（人类 2026-10-02 裁定「应允许」）：财务**对账**要读客户。
                    // 此前缺 `customer:view` ⇒ 客户列表 403（对账时看不到客户是谁）。
                    "customer:view"
            );
            // issue #5979（人类 2026-10-02 裁定「应允许」）：知识编辑此前 = `[dashboard:view, product:list]`，
            // **一个 knowledge 码都没有** ⇒ 打开「知识库」被守卫拦下、调
            // `/api/admin/knowledge/cards` 得 403 = **岗位做不了本职**。
            // 补**读 + 写**两码：读码决定菜单可见性（节点码 = `knowledge:view`），
            // 写码把守创建/编辑/删除/发布/归档（`KnowledgeCardController` 等）。
            case "knowledge_editor" -> List.of(
                    "product:view",
                    "dashboard:view",
                    "product:list",
                    "knowledge:view",
                    "knowledge:manage"
            );
            // issue #5652：质检员（成品帘质检录入，用户裁定「录入者 = B 独立质检员」）。
            // 码**逐值取自** `RegistrationService` 的 inspector 默认列表与清单 `roles.seed.inspector`
            // （三处逐值相等由判据 14 与收敛判据守着）。🔴 写码是**新码 `production:inspect`**而**不是**
            // `production:execute`：后者由客服/运营/销售/财务持有 ⇒ 复用它 = 「独立质检员」的裁定失效。
            case "inspector" -> List.of(
                    "production:inspect",
                    "production:view"
            );
            default -> List.of();
        };
    }

    /**
     * 合并 User.permissions 字段（JSON 数组）到权限集合
     */
    private void mergeUserPermissions(User user, Set<String> permissionSet) {
        if (user.getPermissions() != null && !user.getPermissions().isEmpty()) {
            try {
                List<String> userPerms = OBJECT_MAPPER.readValue(
                        user.getPermissions(), new TypeReference<List<String>>() {});
                permissionSet.addAll(userPerms);
            } catch (Exception e) {
                log.warn("解析用户 {} 权限 JSON 失败: {}", user.getId(), e.getMessage());
            }
        }
    }

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    /**
     * 检查用户是否拥有指定权限
     */
    public boolean hasPermission(String userId, String permission) {
        List<String> permissions = getUserPermissions(userId);
        return permissions.contains("*") || permissions.contains(permission);
    }

    /**
     * 检查用户是否拥有指定角色
     */
    public boolean hasRole(String userId, String roleCode) {
        List<String> roles = getUserRoleCodes(userId);
        return roles.contains(roleCode);
    }

    // ==================== 角色 CRUD ====================

    /**
     * 分页查询角色列表
     *
     * @param page     页码
     * @param size     每页大小
     * @param keyword  关键词搜索
     * @param tenantId 租户ID
     * @return 分页响应
     */
    public PageResponse<Role> getRolePage(long page, long size, String keyword, Long tenantId) {
        LambdaQueryWrapper<Role> wrapper = new LambdaQueryWrapper<>();

        if (StringUtils.hasText(keyword)) {
            wrapper.and(w -> w.like(Role::getName, keyword)
                    .or()
                    .like(Role::getCode, keyword));
        }

        wrapper.orderByAsc(Role::getCode);

        Page<Role> rolePage = new Page<>(page, size);
        Page<Role> resultPage = roleMapper.selectPage(rolePage, wrapper);

        attachPermissions(resultPage.getRecords());
        applySuperAdminDefaults(resultPage.getRecords());

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), resultPage.getRecords());
    }

    /**
     * 查询所有角色列表
     *
     * @param tenantId 租户ID
     * @return 角色列表
     */
    public List<Role> getAllRoles(Long tenantId) {
        LambdaQueryWrapper<Role> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Role::getDeleted, 0)
                .orderByAsc(Role::getCode);
        List<Role> roles = roleMapper.selectList(wrapper);

        attachPermissions(roles);
        applySuperAdminDefaults(roles);

        return roles;
    }

    /**
     * 根据ID查询角色详情
     *
     * @param roleId 角色ID
     * @return 角色实体
     */
    public Role getRoleById(String roleId) {
        Role role = roleMapper.selectById(roleId);
        if (role == null) {
            throw BusinessException.notFound("角色");
        }
        // 回填角色权限（角色管理页展示/回显勾选）
        role.setPermissions(getPermissionsByRoleId(role.getId()));
        applySuperAdminDefaults(List.of(role));
        return role;
    }

    /**
     * 创建角色
     *
     * @param name         角色名称
     * @param code         角色代码
     * @param description  描述
     * @param tenantId     租户ID
     * @param permissionIds 勾选的权限 ID 列表（role_permissions 落库，可为空）
     * @return 创建的角色
     */
    @Transactional(rollbackFor = Exception.class)
    public Role createRole(String name, String code, String description, Long tenantId, List<String> permissionIds) {
        // 验证 code 唯一性（含逻辑删除记录——唯一索引不带 deleted 条件，逻辑删除后
        // 重建同 code 会撞唯一索引抛 500；此处先给出业务错误，避免笼统的服务器内部错误）
        LambdaQueryWrapper<Role> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Role::getCode, code)
                .eq(Role::getTenantId, tenantId)
                .eq(Role::getDeleted, 0);
        Role existing = roleMapper.selectOne(wrapper);
        if (existing != null) {
            throw BusinessException.validationError("角色代码已存在: " + code);
        }
        LambdaQueryWrapper<Role> deletedWrapper = new LambdaQueryWrapper<>();
        deletedWrapper.eq(Role::getCode, code)
                .eq(Role::getTenantId, tenantId)
                .eq(Role::getDeleted, 1);
        Role deletedRole = roleMapper.selectOne(deletedWrapper);
        if (deletedRole != null) {
            throw BusinessException.validationError(
                    "角色编码已被历史角色占用: " + code + "（该角色此前被删除，编码仍被数据库保留）。"
                            + "请更换新编码，或联系管理员清理历史数据");
        }

        Role role = Role.builder()
                .id(java.util.UUID.randomUUID().toString().replace("-", ""))
                .tenantId(tenantId)
                .name(name)
                .code(code)
                .description(description)
                .status("active")
                .build();

        // issue #7255：唯一性的**守门人**是数据库（roles 的 UNIQUE(tenant_id, code)），上面两次
        // selectOne 只是「给出可读提示」的快路径 —— 并发下两个请求可能都通过快路径。此时由
        // insertIfAbsent（ON CONFLICT (tenant_id, code) DO NOTHING）挡第二次：影响 0 行 ⇒ 与快路径
        // **同一句**业务错误（422），而不是 DuplicateKeyException 冒泡成 500。
        if (roleMapper.insertIfAbsent(role) == 0) {
            throw BusinessException.validationError("角色代码已存在: " + code);
        }

        // 角色权限真实落库（此前为占位实现，勾选权限不生效）
        replaceRolePermissions(role.getId(), permissionIds, tenantId);
        role.setPermissions(getPermissionsByRoleId(role.getId()));

        log.info("创建角色成功: id={}, code={}, permissionCount={}", role.getId(), code,
                permissionIds == null ? 0 : permissionIds.size());
        return role;
    }

    /**
     * 更新角色
     *
     * @param roleId       角色ID
     * @param name         角色名称
     * @param description  描述
     * @param permissionIds 勾选的权限 ID 列表（null 表示不修改权限）
     * @return 更新后的角色
     */
    @Transactional(rollbackFor = Exception.class)
    public Role updateRole(String roleId, String name, String description, List<String> permissionIds) {
        Role role = getRoleById(roleId);
        if (isSuperAdminRole(role)) {
            throw BusinessException.validationError("超级管理员岗位不允许编辑");
        }

        if (StringUtils.hasText(name)) {
            role.setName(name);
        }
        if (description != null) {
            role.setDescription(description);
        }

        roleMapper.updateById(role);

        // 权限变更：全量替换 role_permissions
        if (permissionIds != null) {
            replaceRolePermissions(roleId, permissionIds, role.getTenantId());
        }

        role.setPermissions(getPermissionsByRoleId(roleId));
        log.info("更新角色成功: id={}", roleId);
        return role;
    }

    /**
     * 删除角色（逻辑删除）
     * 删除前检查是否有用户使用该角色
     *
     * @param roleId 角色ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void deleteRole(String roleId) {
        Role role = getRoleById(roleId);
        if (isSuperAdminRole(role)) {
            throw BusinessException.validationError("超级管理员岗位不允许删除");
        }

        // 检查是否有用户使用该角色
        LambdaQueryWrapper<UserRole> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(UserRole::getRoleId, roleId)
                .eq(UserRole::getDeleted, 0);
        long count = userRoleMapper.selectCount(wrapper);
        if (count > 0) {
            throw BusinessException.validationError("该角色下有 " + count + " 个用户，无法删除");
        }

        // issue #6956 · 现象 C：判影响行数（并发双删只许一次成功）
        if (roleMapper.deleteById(roleId) == 0) {
            throw BusinessException.notFound("角色");
        }

        // 清理角色权限关联
        LambdaQueryWrapper<RolePermission> rpWrapper = new LambdaQueryWrapper<>();
        rpWrapper.eq(RolePermission::getRoleId, roleId);
        rolePermissionMapper.delete(rpWrapper);

        log.info("删除角色成功: id={}, code={}", roleId, role.getCode());
    }

    // ==================== 角色用户查询 ====================

    /**
     * 查询某角色下的用户列表
     *
     * @param roleId 角色ID
     * @param page   页码
     * @param size   每页大小
     * @return 用户分页列表
     */
    public PageResponse<User> getRoleUsers(String roleId, long page, long size) {
        // 先查 user_roles 关联
        LambdaQueryWrapper<UserRole> urWrapper = new LambdaQueryWrapper<>();
        urWrapper.eq(UserRole::getRoleId, roleId)
                .eq(UserRole::getDeleted, 0);
        List<UserRole> userRoles = userRoleMapper.selectList(urWrapper);

        if (userRoles.isEmpty()) {
            return PageResponse.of(0L, page, size, List.of());
        }

        List<String> userIds = userRoles.stream()
                .map(UserRole::getUserId)
                .collect(Collectors.toList());

        // 分页查询用户
        LambdaQueryWrapper<User> userWrapper = new LambdaQueryWrapper<>();
        userWrapper.in(User::getId, userIds)
                .eq(User::getDeleted, 0)
                .orderByDesc(User::getCreatedAt);

        Page<User> userPage = new Page<>(page, size);
        Page<User> resultPage = userMapper.selectPage(userPage, userWrapper);

        // 脱敏
        resultPage.getRecords().forEach(u -> u.setPasswordHash(null));

        return PageResponse.of(resultPage.getTotal(), resultPage.getCurrent(), resultPage.getSize(), resultPage.getRecords());
    }

    // ==================== 权限分配 ====================

    /**
     * 为角色分配权限（role_permissions 全量替换）
     *
     * @param roleId        角色ID
     * @param permissionIds 权限ID列表（可空 = 清空该角色的权限）
     * @param tenantId      租户ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void assignPermissions(String roleId, List<String> permissionIds, Long tenantId) {
        Role role = getRoleById(roleId);
        replaceRolePermissions(roleId, permissionIds, tenantId);
        log.info("为角色分配权限: roleId={}, roleCode={}, permissionCount={}",
                roleId, role.getCode(), permissionIds == null ? 0 : permissionIds.size());
    }

    /**
     * 全量替换 role_permissions（不校验角色存在性，供 createRole/updateRole 内部使用）
     */
    private void replaceRolePermissions(String roleId, List<String> permissionIds, Long tenantId) {
        // 清空旧关联
        LambdaQueryWrapper<RolePermission> deleteWrapper = new LambdaQueryWrapper<>();
        deleteWrapper.eq(RolePermission::getRoleId, roleId);
        rolePermissionMapper.delete(deleteWrapper);

        // 插入新关联（权限ID去重，过滤不存在/已删除的权限）
        if (permissionIds != null && !permissionIds.isEmpty()) {
            List<String> validIds = permissionIds.stream()
                    .distinct()
                    .filter(StringUtils::hasText)
                    .collect(Collectors.toList());
            if (!validIds.isEmpty()) {
                List<Permission> existing = permissionMapper.selectBatchIds(validIds);
                Set<String> existingIds = existing.stream()
                        .map(Permission::getId)
                        .collect(Collectors.toSet());
                for (String permissionId : validIds) {
                    if (!existingIds.contains(permissionId)) {
                        continue;
                    }
                    RolePermission rp = RolePermission.builder()
                            .tenantId(tenantId)
                            .roleId(roleId)
                            .permissionId(permissionId)
                            .build();
                    rolePermissionMapper.insert(rp);
                }
            }
        }
    }

    /** 企业超级管理员岗位（code=admin）：默认拥有企业最高权限，名称/权限不可编辑或删除（issue #10998） */
    private static boolean isSuperAdminRole(Role role) {
        return role != null && ("admin".equals(role.getCode()) || "super_admin".equals(role.getCode()));
    }

    private List<Permission> allPermissions() {
        List<Permission> all = permissionMapper.selectList(null);
        return all == null ? List.of() : all;
    }

    private void applySuperAdminDefaults(List<Role> roles) {
        if (roles == null || roles.isEmpty()) {
            return;
        }
        List<Permission> all = null;
        for (Role role : roles) {
            if (!isSuperAdminRole(role)) {
                continue;
            }
            role.setName("超级管理员");
            if (all == null) {
                all = allPermissions();
            }
            role.setPermissions(new ArrayList<>(all));
        }
    }

    /**
     * 批量回填角色权限（role_permissions → permissions 列表）
     */
    private void attachPermissions(List<Role> roles) {
        if (roles == null || roles.isEmpty()) {
            return;
        }
        List<String> roleIds = roles.stream()
                .map(Role::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toList());
        if (roleIds.isEmpty()) {
            return;
        }

        LambdaQueryWrapper<RolePermission> rpWrapper = new LambdaQueryWrapper<>();
        rpWrapper.in(RolePermission::getRoleId, roleIds)
                .eq(RolePermission::getDeleted, 0);
        List<RolePermission> rps = rolePermissionMapper.selectList(rpWrapper);
        if (rps.isEmpty()) {
            roles.forEach(r -> r.setPermissions(List.of()));
            return;
        }

        List<String> permissionIds = rps.stream()
                .map(RolePermission::getPermissionId)
                .filter(Objects::nonNull)
                .distinct()
                .collect(Collectors.toList());
        Map<String, Permission> permMap = new HashMap<>();
        if (!permissionIds.isEmpty()) {
            for (Permission p : permissionMapper.selectBatchIds(permissionIds)) {
                permMap.put(p.getId(), p);
            }
        }

        Map<String, List<Permission>> byRole = new HashMap<>();
        for (RolePermission rp : rps) {
            Permission p = permMap.get(rp.getPermissionId());
            if (p != null) {
                byRole.computeIfAbsent(rp.getRoleId(), k -> new ArrayList<>()).add(p);
            }
        }

        for (Role role : roles) {
            role.setPermissions(byRole.getOrDefault(role.getId(), List.of()));
        }
    }

    /**
     * 为用户分配角色
     *
     * @param userId   用户ID
     * @param roleId   角色ID
     * @param tenantId 租户ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void assignRoleToUser(String userId, String roleId, Long tenantId) {
        // issue #7256：写面收口到单一实现点（复活软删行 → 条件插入 → 撞键幂等收敛）。
        // 原先是「selectOne 判重 + 普通 insert」：并发时第二个请求撞唯一键 ⇒ 500；
        // 而本表唯一键是全表的、删除是逻辑删除 ⇒ 「移除后再授权」也必撞键 ⇒ 500（本单主症状）。
        // 语义变化：重复授权不再抛 422，改为**幂等成功**（并发重试与"用户真的点了两次"服务端不可区分，
        // 报错只会制造 500；授权是幂等动作）。
        boolean changed = UserRoleWriter.ensureGranted(userRoleMapper, tenantId, userId, roleId);
        log.info("为用户分配角色{}: userId={}, roleId={}", changed ? "成功" : "已存在（幂等）", userId, roleId);
    }

    /**
     * 移除用户角色
     *
     * @param userId 用户ID
     * @param roleId 角色ID
     */
    @Transactional(rollbackFor = Exception.class)
    public void removeRoleFromUser(String userId, String roleId) {
        LambdaQueryWrapper<UserRole> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(UserRole::getUserId, userId)
                .eq(UserRole::getRoleId, roleId);
        int deleted = userRoleMapper.delete(wrapper);
        if (deleted == 0) {
            throw BusinessException.validationError("用户未拥有该角色");
        }
        log.info("移除用户角色成功: userId={}, roleId={}", userId, roleId);
    }
}
