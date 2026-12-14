package com.migao.admin.service;
// case_ids: HR-002, DF-007, HR-007, HR-004, UI-040, OR-053, API-023

import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.Role;
import com.migao.admin.entity.User;
import com.migao.admin.entity.UserRole;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.RoleMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.mapper.UserRoleMapper;
import com.migao.admin.security.PermissionInterceptor;
import com.migao.admin.security.SecurityUser;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * UserService 单元测试
 */
@ExtendWith(MockitoExtension.class)
class UserServiceTest {

    @InjectMocks
    private UserService userService;

    @Mock
    private UserMapper userMapper;

    @Mock
    private RoleMapper roleMapper;

    @Mock
    private UserRoleMapper userRoleMapper;

    /**
     * ⊆ 门禁替身（issue #4104）：{@code UserService} 的授权写面依赖它；本类测的是其它行为
     * ⇒ 用替身（真实判定由 {@code EmployeePermissionGrantGateTest} 覆盖）。
     * ⚠️ 不声明它 ⇒ {@code @InjectMocks} 注入 null ⇒ NPE（**不是**静默放行）；
     * 机械判据 = {@code EmployeeGrantChokepointMetaGuardTest#userServiceTestsDeclarePermissionInterceptorStub}。
     */
    @Mock
    private PermissionInterceptor permissionInterceptor;

    private User testUser;

    @BeforeEach
    void setUp() {
        // 初始化 MyBatis-Plus lambda 缓存（LambdaQueryWrapper 解析 User::getXxx 需要 TableInfo）
        MybatisConfiguration configuration = new MybatisConfiguration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(configuration, ""), User.class);

        testUser = User.builder()
                .id("user-001")
                .tenantId(1L)
                .phone("13800138000")
                .passwordHash("$2a$10$hashedPassword")
                .nickname("测试管理员")
                .avatar("https://example.com/avatar.png")
                .role("admin")
                .status("active")
                .deleted(0)
                .build();
    }

    // ======================== getUserByUsernameAndTenant 测试 ========================

    @Test
    @DisplayName("根据用户名和租户查询 - 用户存在")
    void getUserByUsernameAndTenant_Found() {
        // given
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testUser);

        // when
        User result = userService.getUserByUsernameAndTenant("13800138000", 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getPhone()).isEqualTo("13800138000");
        assertThat(result.getTenantId()).isEqualTo(1L);
    }

    @Test
    @DisplayName("根据用户名和租户查询 - 用户不存在")
    void getUserByUsernameAndTenant_NotFound() {
        // given
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);

        // when
        User result = userService.getUserByUsernameAndTenant("nonexistent", 1L);

        // then
        assertThat(result).isNull();
    }

    // ======================== getUserById 测试 ========================

    @Test
    @DisplayName("根据ID查询用户 - 用户存在")
    void getUserById_Found() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        // when
        User result = userService.getUserById("user-001");

        // then
        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo("user-001");
        assertThat(result.getNickname()).isEqualTo("测试管理员");
    }

    @Test
    @DisplayName("根据ID查询用户 - 用户不存在，抛异常")
    void getUserById_NotFound() {
        // given
        when(userMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> userService.getUserById("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                    assertThat(bex.getHttpStatus()).isEqualTo(404);
                });
    }

    // ======================== getUserPage (getAllUsers) 测试 ========================

    @Test
    @DisplayName("分页查询用户列表 - 无筛选条件")
    void getUserPage_DefaultPagination() {
        // given
        Page<User> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testUser));
        mockPage.setTotal(1);

        when(userMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<User> result = userService.getUserPage(1, 20, null, null, null, 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getTotal()).isEqualTo(1);
        assertThat(result.getItems()).hasSize(1);
        // 验证密码已脱敏
        assertThat(result.getItems().get(0).getPasswordHash()).isNull();
    }

    @Test
    @DisplayName("分页查询用户列表 - 带角色和关键词筛选")
    void getUserPage_WithFilters() {
        // given
        Page<User> mockPage = new Page<>(1, 10);
        mockPage.setRecords(List.of(testUser));
        mockPage.setTotal(1);

        when(userMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when
        PageResponse<User> result = userService.getUserPage(1, 10, "admin", "active", "测试", 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getItems()).hasSize(1);
        verify(userMapper).selectPage(any(Page.class), any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("分页查询用户列表 - 空结果")
    void getUserPage_EmptyResult() {
        // given
        Page<User> emptyPage = new Page<>(1, 20);
        emptyPage.setRecords(List.of());
        emptyPage.setTotal(0);

        when(userMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(emptyPage);

        // when
        PageResponse<User> result = userService.getUserPage(1, 20, null, null, null, 1L);

        // then
        assertThat(result.getTotal()).isEqualTo(0);
        assertThat(result.getItems()).isEmpty();
    }

    @Test
    @DisplayName("员工分页查询 - 默认排除 C 端消费者账号（role=customer，issue #3004）")
    void getUserPage_ExcludesCustomerRole() {
        // given（员工列表：行政/运营等员工角色）
        Page<User> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testUser));  // role=admin
        mockPage.setTotal(1);
        when(userMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when：不传角色筛选（员工管理默认列表）
        userService.getUserPage(1, 20, null, null, null, 1L);

        // then：查询条件必须包含 role <> 'customer'（C 端消费者不进 B 端员工列表）
        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaQueryWrapper<User>> captor =
                ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(userMapper).selectPage(any(Page.class), captor.capture());

        LambdaQueryWrapper<User> wrapper = captor.getValue();
        assertThat(wrapper.getSqlSegment()).contains("role <>");
        assertThat(wrapper.getParamNameValuePairs()).containsValue("customer");
    }

    @Test
    @DisplayName("员工分页查询 - 默认排除工人档案（role=worker，issue #4869）")
    void getUserPage_ExcludesWorkerArchives() {
        // given（员工列表：行政/运营等员工角色）
        Page<User> mockPage = new Page<>(1, 20);
        mockPage.setRecords(List.of(testUser));
        mockPage.setTotal(1);
        when(userMapper.selectPage(any(Page.class), any(LambdaQueryWrapper.class)))
                .thenReturn(mockPage);

        // when：不传角色筛选（员工管理默认列表）
        userService.getUserPage(1, 20, null, null, null, 1L);

        // then：工人复用 users 表（worker_no 非空 + role=worker）⇒ 必须被排除，
        // 否则工人会以「员工」的样子出现在员工列表里（改前只排除了 customer ⇒ 必红）
        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaQueryWrapper<User>> captor =
                ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(userMapper).selectPage(any(Page.class), captor.capture());

        LambdaQueryWrapper<User> wrapper = captor.getValue();
        assertThat(wrapper.getSqlSegment()).contains("role <>");
        assertThat(wrapper.getParamNameValuePairs()).containsValue("worker");
    }

    // ======================== createUser 测试 ========================

    @Test
    @DisplayName("创建用户成功")
    void createUser_Success() {
        // given
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null); // 手机号不重复
        when(userMapper.insert(any(User.class))).thenAnswer(invocation -> {
            User u = invocation.getArgument(0);
            u.setId("user-new");
            return 1;
        });
        // assignRoleToUser 内部查询角色
        Role adminRole = Role.builder().id("role-001").code("admin").tenantId(1L).build();
        when(roleMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(adminRole);
        // issue #7256：授权走 UserRoleWriter（复活 → 条件插入）；本用例没有软删行 ⇒ 复活 0 行、插入命中
        when(userRoleMapper.reviveSoftDeleted(any(), anyString(), anyString())).thenReturn(0);
        when(userRoleMapper.insertIfAbsent(any(UserRole.class))).thenReturn(1);

        // when
        User result = userService.createUser("13900139000", "password123", "新用户", "admin", "管理员", null, 1L);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo("user-new");
        assertThat(result.getPhone()).isEqualTo("13900139000");
        assertThat(result.getRole()).isEqualTo("admin");
        assertThat(result.getStatus()).isEqualTo("active");
        // 密码已脱敏
        assertThat(result.getPasswordHash()).isNull();
        verify(userMapper).insert(any(User.class));
    }

    @Test
    @DisplayName("创建用户失败 - 禁止分配系统保留角色 super_admin（防垂直越权，审计 07 P0-2）")
    void createUser_ForbiddenRole_Rejected() {
        // when & then
        assertThatThrownBy(() -> userService.createUser(
                "13600136000", "password123", "越权测试", "super_admin", "管理员", null, 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("系统保留角色");
    }

    @Test
    @DisplayName("创建用户失败 - 禁止分配 B2C/内部角色（customer/agent/service）")
    void createUser_ForbiddenB2cRoles_Rejected() {
        assertThatThrownBy(() -> userService.createUser(
                "13500135000", null, "客户", "customer", null, null, 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("系统保留角色");

        assertThatThrownBy(() -> userService.createUser(
                "13400134000", null, "客服", "agent", null, null, 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("系统保留角色");
    }

    @Test
    @DisplayName("创建用户失败 - 禁止授予通配权限 *（超管全权限，审计 07 P0-2）")
    void createUser_WildcardPermissions_Rejected() {
        // when & then
        assertThatThrownBy(() -> userService.createUser(
                "13300133000", "password123", "通配权限", "operator", "客服", "[\"*\"]", 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("通配权限");
    }

    @Test
    @DisplayName("更新用户失败 - 禁止将角色改为 super_admin（提权拦截，审计 07 P0-2）")
    void updateUser_ForbiddenRole_Rejected() {
        // when & then（校验在查询用户之前即拒绝，无需 stub 用户）
        assertThatThrownBy(() -> userService.updateUser("user-001", "改名", null, "super_admin", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("系统保留角色");
    }

    @Test
    @DisplayName("更新用户失败 - 禁止授予通配权限 *")
    void updateUser_WildcardPermissions_Rejected() {
        // when & then（校验在查询用户之前即拒绝）
        assertThatThrownBy(() -> userService.updateUser("user-001", null, null, null, "[\"*\"]"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("通配权限");
    }

    @Test
    @DisplayName("创建用户成功 - 密码被加密存储")
    void createUser_PasswordEncrypted() {
        // given
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);
        when(userMapper.insert(any(User.class))).thenAnswer(invocation -> {
            User u = invocation.getArgument(0);
            u.setId("user-enc");
            // 验证密码已被 BCrypt 加密
            assertThat(u.getPasswordHash()).startsWith("$2a$");
            assertThat(u.getPasswordHash()).isNotEqualTo("password123");
            return 1;
        });
        when(roleMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null); // 角色不存在，仅日志

        // when
        User result = userService.createUser("13700137000", "password123", "加密测试", "operator", "客服", null, 1L);

        // then
        assertThat(result).isNotNull();
        verify(userMapper).insert(any(User.class));
    }

    @Test
    @DisplayName("创建用户失败 - 手机号已注册")
    void createUser_PhoneDuplicate() {
        // given
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(testUser);

        // when & then
        assertThatThrownBy(() -> userService.createUser("13800138000", "password123", "重复用户", "admin", "管理员", null, 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("手机号已被注册");
    }

    @Test
    @DisplayName("创建用户 - 手机号选填：留空 ⇒ 跳过唯一性查询且落 NULL（不落空串），账号仍可建")
    void createUser_PhoneOptional_SkipsUniquenessAndStoresNull() {
        // 2026-12-14 用户裁定「新增员工时手机号要改成选填，不能必填」。
        // 没 stub userMapper.selectOne ⇒ 一旦还去查手机号唯一性，这里会因 strict stubs / 落库前
        // 读到 null 而暴露；同时用 never() 钉住「没填就不查」。
        when(userMapper.insert(any(User.class))).thenAnswer(invocation -> {
            User u = invocation.getArgument(0);
            u.setId("user-no-phone");
            return 1;
        });
        Role adminRole = Role.builder().id("role-001").code("admin").tenantId(1L).build();
        when(roleMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(adminRole);
        when(userRoleMapper.reviveSoftDeleted(any(), anyString(), anyString())).thenReturn(0);
        when(userRoleMapper.insertIfAbsent(any(UserRole.class))).thenReturn(1);

        User result = userService.createUser(null, "password123", "无手机号", "admin", "管理员", null, 1L);

        assertThat(result.getId()).isEqualTo("user-no-phone");
        // phone 必须是 NULL（未填写），不是 ""（空串会变成一个可被「别人也留空」争用的唯一值）
        verify(userMapper).insert(argThat((User u) -> u.getPhone() == null));
        verify(userMapper, never()).selectOne(any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("创建用户 - 角色为空白 ⇒ 拒绝（fail-closed，issue #5987；修前会静默落成 operator）")
    void createUser_BlankRole_Rejected() {
        // issue #5987：`.role(role != null ? role : "operator")` 把「没传角色」静默变成运营级
        // 26 码（含写权限）⇒ 反回归防线改为断言拒绝，且不落库（insert 一次都不应发生）。
        assertThatThrownBy(() -> userService.createUser("13600136000", "password123", "默认角色", null, "运营",
                null, 1L))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("岗位");
        verify(userMapper, never()).insert(any(User.class));
    }

    // ======================== updateUser 测试 ========================

    @Test
    @DisplayName("更新用户信息成功")
    void updateUser_Success() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        User result = userService.updateUser("user-001", "新昵称", "https://example.com/new-avatar.png", null, null);

        // then
        assertThat(result).isNotNull();
        assertThat(result.getNickname()).isEqualTo("新昵称");
        assertThat(result.getAvatar()).isEqualTo("https://example.com/new-avatar.png");
        assertThat(result.getPasswordHash()).isNull(); // 已脱敏
        verify(userMapper).updateById(any(User.class));
    }

    @Test
    @DisplayName("更新用户信息 - 变更角色")
    void updateUser_ChangeRole() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);
        when(userRoleMapper.delete(any(LambdaQueryWrapper.class))).thenReturn(1);
        when(roleMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null); // 角色不存在仅日志

        // when
        User result = userService.updateUser("user-001", null, null, "operator", null);

        // then
        assertThat(result.getRole()).isEqualTo("operator");
        verify(userRoleMapper).delete(any(LambdaQueryWrapper.class));
    }

    @Test
    @DisplayName("更新用户信息失败 - 用户不存在")
    void updateUser_NotFound() {
        // given
        when(userMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> userService.updateUser("nonexistent", "新昵称", null, null, null))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== updateUser 手机号更新（issue #3550） ========================

    @Test
    @DisplayName("更新用户手机号 - 新号未被占用则落库")
    void updateUser_ChangePhone_Success() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null); // 新号未被占用
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        userService.updateUser("user-001", null, null, null, null, null, "13900000002");

        // then
        assertThat(testUser.getPhone()).isEqualTo("13900000002");
        verify(userMapper).updateById(any(User.class));
    }

    @Test
    @DisplayName("更新用户手机号 - 租户内已被他人占用则报错，不落库")
    void updateUser_ChangePhone_Conflict() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.selectOne(any(LambdaQueryWrapper.class)))
                .thenReturn(User.builder().id("other-user").phone("13900000002").tenantId(1L).build());

        // when & then
        assertThatThrownBy(() ->
                userService.updateUser("user-001", null, null, null, null, null, "13900000002"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("手机号已被注册");

        assertThat(testUser.getPhone()).isEqualTo("13800138000"); // 未改
        verify(userMapper, never()).updateById(any(User.class));
    }

    @Test
    @DisplayName("更新用户手机号 - 与现有号相同/为空则不校验不修改")
    void updateUser_SameOrBlankPhone_Noop() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        userService.updateUser("user-001", null, null, null, null, null, "13800138000");
        userService.updateUser("user-001", null, null, null, null, null, "  ");

        // then
        assertThat(testUser.getPhone()).isEqualTo("13800138000");
        verify(userMapper, never()).selectOne(any(LambdaQueryWrapper.class));
    }

    // ======================== toggleUserStatus (disable/enable) 测试 ========================
    @Test
    @DisplayName("禁用用户成功")
    void disableUser_Success() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        userService.disableUser("user-001");

        // then
        verify(userMapper).updateById(argThat((User u) -> "disabled".equals(u.getStatus())));
    }

    @Test
    @DisplayName("禁用用户失败 - 已是禁用状态")
    void disableUser_AlreadyDisabled() {
        // given
        testUser.setStatus("disabled");
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        // when & then
        assertThatThrownBy(() -> userService.disableUser("user-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已处于禁用状态");
    }

    @Test
    @DisplayName("启用用户成功")
    void enableUser_Success() {
        // given
        testUser.setStatus("disabled");
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        userService.enableUser("user-001");

        // then
        verify(userMapper).updateById(argThat((User u) -> "active".equals(u.getStatus())));
    }

    @Test
    @DisplayName("启用用户失败 - 已是启用状态")
    void enableUser_AlreadyActive() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        // when & then
        assertThatThrownBy(() -> userService.enableUser("user-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("已处于启用状态");
    }

    @Test
    @DisplayName("禁用/启用 - 用户不存在")
    void toggleUserStatus_UserNotFound() {
        // given
        when(userMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> userService.disableUser("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== resetPassword 测试 ========================

    @Test
    @DisplayName("重置密码成功 - 默认密码为手机号后6位")
    void resetPassword_Success() {
        // given
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        String defaultPassword = userService.resetPassword("user-001");

        // then
        assertThat(defaultPassword).isEqualTo("138000"); // 13800138000 后6位
        verify(userMapper).updateById(argThat((User u) -> {
            // 验证密码已被 BCrypt 加密
            return u.getPasswordHash() != null && u.getPasswordHash().startsWith("$2a$");
        }));
    }

    @Test
    @DisplayName("重置密码成功 - 短手机号回退")
    void resetPassword_ShortPhone() {
        // given
        testUser.setPhone("12345");
        when(userMapper.selectById("user-001")).thenReturn(testUser);
        when(userMapper.updateById(any(User.class))).thenReturn(1);

        // when
        String defaultPassword = userService.resetPassword("user-001");

        // then
        assertThat(defaultPassword).isEqualTo("12345"); // 短于6位直接用全部
    }

    @Test
    @DisplayName("重置密码 - 未填手机号 ⇒ 明确 422 文案（修前 NPE ⇒ 500），且不改库")
    void resetPassword_NoPhone_RejectedWithActionableMessage() {
        // 手机号选填（2026-12-14）⇒ 「默认密码 = 手机号后 6 位」这条路对无手机号员工不成立；
        // 必须给出可行动出口（直接指定新密码），不能 NPE 成 500。
        testUser.setPhone(null);
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        assertThatThrownBy(() -> userService.resetPassword("user-001"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("手机号")
                .satisfies(ex -> assertThat(((BusinessException) ex).getCode()).isEqualTo("VALIDATION_ERROR"));
        verify(userMapper, never()).updateById(any(User.class));
    }

    @Test
    @DisplayName("重置密码失败 - 用户不存在")
    void resetPassword_UserNotFound() {
        // given
        when(userMapper.selectById("nonexistent")).thenReturn(null);

        // when & then
        assertThatThrownBy(() -> userService.resetPassword("nonexistent"))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException bex = (BusinessException) ex;
                    assertThat(bex.getCode()).isEqualTo("NOT_FOUND");
                });
    }

    // ======================== getUserRoles 测试 ========================

    @Test
    @DisplayName("获取用户角色 - 有角色")
    void getUserRoles_HasRole() {
        // given / when
        List<String> roles = userService.getUserRoles(testUser);

        // then
        assertThat(roles).containsExactly("admin");
    }

    @Test
    @DisplayName("获取用户角色 - 角色为空")
    void getUserRoles_NoRole() {
        // given
        testUser.setRole(null);

        // when
        List<String> roles = userService.getUserRoles(testUser);

        // then
        assertThat(roles).isEmpty();
    }

    // ============== resolveCurrentUserDisplayName（发货人兜底，issue #3768 / UI-040）==============

    /**
     * 被锁住的不变量：**必须用 SecurityUser.userId 查 users 拿姓名，不能取 displayName** ——
     * displayName 在内部服务调用（agent 代发）时恒为 "internal-service"、在 B 端登录时是
     * JWT 的 username（手机号），直接取会把发货单「经手人」印成 internal-service。
     * 故下面 authenticateAs 故意把 username 传成手机号，让「误取 displayName」立刻红。
     */
    private void authenticateAs(String userId) {
        SecurityUser principal = new SecurityUser(
                userId, 1L, "13800138000", List.of("tenant_admin"), List.of());
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(principal, null, principal.getAuthorities()));
    }

    @AfterEach
    void clearSecurityContextAfterTest() {
        SecurityContextHolder.clearContext();
    }

    @Test
    @DisplayName("当前登录用户姓名 - 有昵称则返回昵称（不是手机号/服务占位名）")
    void resolveCurrentUserDisplayName_Nickname() {
        // given
        authenticateAs("user-001");
        when(userMapper.selectById("user-001")).thenReturn(testUser); // nickname=测试管理员

        // when / then
        assertThat(userService.resolveCurrentUserDisplayName()).isEqualTo("测试管理员");
    }

    @Test
    @DisplayName("当前登录用户姓名 - 昵称为空退化为手机号")
    void resolveCurrentUserDisplayName_PhoneFallback() {
        // given
        authenticateAs("user-001");
        testUser.setNickname("   ");
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        // when / then
        assertThat(userService.resolveCurrentUserDisplayName()).isEqualTo("13800138000");
    }

    @Test
    @DisplayName("当前登录用户姓名 - 无可展示姓名返回 null（打印显示「-」，不编造）")
    void resolveCurrentUserDisplayName_NoName() {
        // given
        authenticateAs("user-001");
        testUser.setNickname(null);
        testUser.setPhone(null);
        when(userMapper.selectById("user-001")).thenReturn(testUser);

        // when / then
        assertThat(userService.resolveCurrentUserDisplayName()).isNull();
    }

    @Test
    @DisplayName("当前登录用户姓名 - 用户查不到（平台管理员/纯服务调用）返回 null 且不抛异常")
    void resolveCurrentUserDisplayName_UserMissing() {
        // given
        authenticateAs("internal-service");
        when(userMapper.selectById("internal-service")).thenReturn(null);

        // when / then
        assertThat(userService.resolveCurrentUserDisplayName()).isNull();
    }

    @Test
    @DisplayName("当前登录用户姓名 - 未认证返回 null 且不抛异常")
    void resolveCurrentUserDisplayName_Unauthenticated() {
        // given
        SecurityContextHolder.clearContext();

        // when / then
        assertThat(userService.resolveCurrentUserDisplayName()).isNull();
    }
    // ======================== 当前操作者（制单人解析，issue #5835）========================
    // `OrderService.createOrder` 的制单人来自这里 —— 口径单独在这里守（那边是 mock）。
    // 快照口径（用户 2026-09-30 裁定）：**昵称优先，缺失回落 `username`**（员工登录名）——
    // ⚠️ 与上面 `resolveCurrentUserDisplayName` 的「回落手机号」**不同**（那是发货单的展示口径）。

    @Test
    @DisplayName("当前操作者 - 有昵称 ⇒ 昵称 + 员工 userId（制单人两列的直接来源）")
    void resolveCurrentOperator_NicknamePreferred() {
        // given
        authenticateAs("staff-001");
        when(userMapper.selectById("staff-001")).thenReturn(User.builder()
                .id("staff-001").tenantId(1L).nickname("蒋雪云").username("jiangxy")
                .phone("13900139000").role("admin").status("active").build());

        // when
        UserService.CurrentOperator operator = userService.resolveCurrentOperator();

        // then
        assertThat(operator).isNotNull();
        assertThat(operator.userId()).isEqualTo("staff-001");
        assertThat(operator.displayName()).isEqualTo("蒋雪云");
    }

    @Test
    @DisplayName("当前操作者 - 昵称缺失 ⇒ 回落 `username`（**不是**手机号：与发货单口径有意不同）")
    void resolveCurrentOperator_FallsBackToUsername() {
        // given
        authenticateAs("staff-002");
        when(userMapper.selectById("staff-002")).thenReturn(User.builder()
                .id("staff-002").tenantId(1L).nickname(null).username("jiangxy")
                .phone("13900139000").role("admin").status("active").build());

        // when
        UserService.CurrentOperator operator = userService.resolveCurrentOperator();

        // then
        assertThat(operator.displayName()).isEqualTo("jiangxy");
    }

    @Test
    @DisplayName("当前操作者 - 服务占位身份（internal-service）⇒ null（服务身份不是「某个人建的单」）")
    void resolveCurrentOperator_InternalServicePlaceholderIsNotAnOperator() {
        authenticateAs("internal-service");

        assertThat(userService.resolveCurrentOperator()).isNull();
        // 占位身份连查库都不该发生（不浪费一次查询、也不拿 C 端顾客行冒充员工）
        verify(userMapper, never()).selectById("internal-service");
    }

    @Test
    @DisplayName("当前操作者 - 未认证 / 用户查不到 ⇒ null（不抛异常，建单不许被留痕字段打断）")
    void resolveCurrentOperator_UnauthenticatedOrMissing() {
        SecurityContextHolder.clearContext();
        assertThat(userService.resolveCurrentOperator()).isNull();

        authenticateAs("ghost");
        when(userMapper.selectById("ghost")).thenReturn(null);
        assertThat(userService.resolveCurrentOperator()).isNull();
    }

    @Test
    @DisplayName("当前操作者 - 查库失败 ⇒ 吞掉异常返回 null（留痕失败不得打断建单主流程）")
    void resolveCurrentOperator_SwallowsLookupFailure() {
        authenticateAs("staff-003");
        when(userMapper.selectById("staff-003")).thenThrow(new RuntimeException("db down"));

        assertThat(userService.resolveCurrentOperator()).isNull();
    }
}
