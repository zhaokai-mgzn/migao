// case_ids: PG-072, PG-096, HR-002, HR-001, HR-007, UI-091, MC-158
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.mapper.WorkerSessionMapper;
import com.migao.admin.security.LoginFailureGuard;
import com.migao.admin.worker.WorkerPages;
import com.migao.admin.worker.WorkerSessionService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.beans.BeanUtils;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 工人档案建号（issue #4869）：**首个工人怎么建出来**。
 *
 * <p><b>改前形态（红证形态）</b>：全仓零写入方 —— `users.worker_no` 只能靠手工 SQL 落，
 * 于是「工号 + PIN 登录」（#4733 已落码）在真实部署里<b>永远没有可登录的对象</b>；
 * 本测试类引用的 {@code WorkerAdminService} 在改前不存在 ⇒ **连编译都不过**。</p>
 *
 * <p><b>四条判据（逐条对应验收标准）</b>：</p>
 * <ol>
 *   <li>建号 ⇒ 能用该工号 + PIN 走既有 {@code WorkerSessionService.login} 登录成功，且归属当前租户；</li>
 *   <li>重复工号 ⇒ **明确拒绝**（409 + 文案含工号），不是 500、更不是静默建第二个；</li>
 *   <li>工人档案**零商家权限**：{@code role=worker} / 无 permissions / 无 username / 结构上无法写 user_roles；</li>
 *   <li>PIN 形态 fail-closed：工人端 PIN 输入框是数字键盘（`frontend/bmini-app/report-h5/src/render.mjs`），
 *       非数字 PIN 建出来的账号**根本登不进** ⇒ 必须在建号时就拒。</li>
 * </ol>
 *
 * <p><b>为什么用内存假表 + 真 BCrypt、真登录服务</b>：判据要的是「建号 ⇒ 登录」这条链**端到端**成立，
 * 而不是「方法被调用过」。假表只模拟一件事 —— 租户过滤（跨租户查不到行），
 * 其余（BCrypt 编码、PIN 比对、会话签发）全部走**生产实现**。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("工人档案建号（#4869）：工号 + PIN ⇒ 可登录 / 不串租户 / 零商家权限")
class WorkerAdminServiceTest {

    private static final Long TENANT = 7L;
    private static final Long OTHER_TENANT = 8L;
    private static final String WORKER_NO = "W-1001";
    private static final String NAME = "张三";
    private static final String PIN = "246810";

    @Mock
    private UserMapper userMapper;
    @Mock
    private WorkerSessionMapper workerSessionMapper;
    /** 逻辑工序目录（issue #7749）：校验「绑定的工序在本租户工序库里」；不传绑定的用例不会调用它。 */
    @Mock
    private ProductionOperationQueryService productionOperationQueryService;

    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    private WorkerAdminService service;
    private WorkerSessionService loginService;

    /** 内存假表：只存「已成功建号的工人档案」，并**只按租户可见**。 */
    private final AtomicReference<User> workersTable = new AtomicReference<>();

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        // 初始化 MyBatis-Plus lambda 缓存（LambdaQueryWrapper 解析 User::getXxx 需要 TableInfo）
        // —— 不初始化时 `getSqlSegment()` 抛 can not find lambda cache（与 UserServiceTest 同款前置）
        com.baomidou.mybatisplus.core.MybatisConfiguration configuration =
                new com.baomidou.mybatisplus.core.MybatisConfiguration();
        com.baomidou.mybatisplus.core.metadata.TableInfoHelper.initTableInfo(
                new org.apache.ibatis.builder.MapperBuilderAssistant(configuration, ""), User.class);

        service = new WorkerAdminService(userMapper, passwordEncoder, productionOperationQueryService);

        Map<String, String> store = new HashMap<>();
        StringRedisTemplate redis = org.mockito.Mockito.mock(StringRedisTemplate.class);
        ValueOperations<String, String> ops = org.mockito.Mockito.mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(ops);
        when(ops.get(anyString())).thenAnswer(i -> store.get(i.getArgument(0, String.class)));
        when(ops.increment(anyString())).thenAnswer(i -> {
            String k = i.getArgument(0, String.class);
            long v = Long.parseLong(store.getOrDefault(k, "0")) + 1;
            store.put(k, String.valueOf(v));
            return v;
        });
        when(redis.expire(anyString(), anyLong(), any(TimeUnit.class))).thenReturn(true);
        when(redis.delete(anyString())).thenReturn(true);
        LoginFailureGuard guard = new LoginFailureGuard(redis,
                new io.micrometer.core.instrument.simple.SimpleMeterRegistry());
        loginService = new WorkerSessionService(workerSessionMapper, userMapper, passwordEncoder, guard);

        // 假表：insert 存副本（生产实现会清空返回对象的 passwordHash，不能共用引用）；
        // selectOne 模拟「租户隔离」—— 别的租户查不到这一行。
        when(userMapper.insert(any(User.class))).thenAnswer(inv -> {
            User row = inv.getArgument(0);
            if (row.getId() == null) {
                row.setId("worker-1");
            }
            User copy = new User();
            BeanUtils.copyProperties(row, copy);
            workersTable.set(copy);
            return 1;
        });
        when(userMapper.selectOne(any())).thenAnswer(inv -> {
            User row = workersTable.get();
            Long tenant = TenantContext.getTenantId();
            if (row == null || tenant == null || !tenant.equals(row.getTenantId())) {
                return null;
            }
            User copy = new User();
            BeanUtils.copyProperties(row, copy);
            return copy;
        });

        TenantContext.setTenantId(TENANT);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    // ============ ① 建号 ⇒ 能用工号 + PIN 登录 ⇒ 归属租户正确 ============

    @Test
    @DisplayName("① 建号 ⇒ 该工号 + PIN 登录成功，worker_id/worker_no/worker_name 全对（改前无此路径 ⇒ 红）")
    void createdWorkerCanLogInWithWorkerNoAndPin() {
        User created = service.createWorker(WORKER_NO, NAME, PIN);

        assertThat(created.getWorkerNo()).isEqualTo(WORKER_NO);
        assertThat(created.getTenantId()).isEqualTo(TENANT);
        assertThat(created.getRole()).isEqualTo("worker");
        assertThat(created.getStatus()).isEqualTo("active");

        Map<String, Object> payload = loginService.login(TENANT, WORKER_NO, PIN, "PAD-车间-01");

        assertThat(payload.get("worker_id")).isEqualTo(created.getId());
        assertThat(payload.get("worker_no")).isEqualTo(WORKER_NO);
        assertThat(payload.get("worker_name")).isEqualTo(NAME);
    }

    @Test
    @DisplayName("① 反向：PIN 错 ⇒ 401（建号确实落了可校验的 BCrypt 哈希，不是明文、不是空）")
    void wrongPinIsRejected() {
        service.createWorker(WORKER_NO, NAME, PIN);

        assertThatThrownBy(() -> loginService.login(TENANT, WORKER_NO, "000000", null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("工号或 PIN 不正确");
    }

    @Test
    @DisplayName("① 归属租户：别个租户用同一工号 + 正确 PIN ⇒ 401（档案不跨租户可见）")
    void workerArchiveIsNotVisibleFromAnotherTenant() {
        service.createWorker(WORKER_NO, NAME, PIN);

        assertThatThrownBy(() -> loginService.login(OTHER_TENANT, WORKER_NO, PIN, null))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("工号或 PIN 不正确");
    }

    // ============ ② 重复工号 ⇒ 明确拒绝（不是 500） ============

    @Test
    @DisplayName("② 重复工号 ⇒ 409 + 文案含工号 + 不落第二行（改前 ⇒ 建出两个同名工号 / 库层 500）")
    void duplicateWorkerNoIsRejectedExplicitly() {
        service.createWorker(WORKER_NO, NAME, PIN);

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, "李四", "135791"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "CONFLICT")
                .hasMessageContaining(WORKER_NO);

        verify(userMapper, times(1)).insert(any(User.class));
    }

    @Test
    @DisplayName("② 并发兜底：唯一索引撞车（DuplicateKeyException）⇒ 409 而不是 500")
    void duplicateKeyRaceIsRejectedExplicitly() {
        when(userMapper.insert(any(User.class)))
                .thenThrow(new DuplicateKeyException("uk_users_tenant_worker_no"));

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, PIN))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "CONFLICT")
                .hasMessageContaining(WORKER_NO);
    }

    // ============ ③ 工人档案零商家权限 ============

    @Test
    @DisplayName("③ 工人档案零商家权限：role=worker / 无 permissions / 无 username / 不置强制改密 / 无 phone")
    void workerArchiveCarriesNoMerchantAuthority() {
        service.createWorker(WORKER_NO, NAME, PIN);

        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(captor.capture());
        User row = captor.getValue();

        assertThat(row.getRole()).isEqualTo("worker");
        assertThat(row.getPermissions()).isNull();
        assertThat(row.getUsername()).isNull();
        assertThat(row.getPhone()).isNull();
        assertThat(row.getMustChangePassword()).isNotEqualTo(Boolean.TRUE);
        // 落库的那一行是 BCrypt 哈希；返回给调用方的对象已脱敏（与 UserService.createUser 同口径）
        assertThat(workersTable.get().getPasswordHash()).startsWith("$2");
        assertThat(row.getPasswordHash()).isNull();
    }

    @Test
    @DisplayName("③ 结构级：建号服务**不得**持有任何角色/权限写入依赖（新增 ⇒ 必红 = 工人会拿到 user_roles）")
    void createServiceCannotWriteUserRoles() {
        List<String> dependencyTypes = new ArrayList<>();
        for (java.lang.reflect.Field f : WorkerAdminService.class.getDeclaredFields()) {
            dependencyTypes.add(f.getType().getSimpleName());
        }

        assertThat(dependencyTypes)
                .as("工人**不得**有任何 user_roles 行 —— 建号服务一旦能写角色/权限，工人就会拿到商家权限")
                .doesNotContain("RoleService", "RoleMapper", "UserRoleMapper", "PermissionInterceptor");
    }

    @Test
    @DisplayName("③ 角色码单一字面量：建号用的角色 = 登录服务用的角色（两处不一致 ⇒ 建出来登不进 / 或登进后台）")
    void workerRoleLiteralIsSingleSource() {
        assertThat(WorkerAdminService.WORKER_ROLE)
                .isEqualTo(WorkerSessionService.WORKER_ROLE)
                .isEqualTo("worker");
    }

    // ============ ④ 入参 fail-closed ============

    @Test
    @DisplayName("④ 非数字 PIN ⇒ 422 且零写入（工人端 PIN 输入框是数字键盘，非数字 PIN 建了也登不进）")
    void nonNumericPinIsRejected() {
        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, "pin123"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("PIN");

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, "123"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("PIN");

        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    @DisplayName("④ 工号/姓名缺失或空白 ⇒ 422 且零写入（不建出「无工号工人」这种登不进的档案）")
    void blankWorkerNoOrNameIsRejected() {
        assertThatThrownBy(() -> service.createWorker("   ", NAME, PIN))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("工号");

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, "", PIN))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("姓名");

        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    @DisplayName("④ 工号首尾空白被规整（与登录侧 trim 同口径 ⇒ 复制粘贴带空格的工号也能登）")
    void workerNoIsTrimmedOnCreate() {
        User created = service.createWorker("  " + WORKER_NO + "  ", NAME, PIN);

        assertThat(created.getWorkerNo()).isEqualTo(WORKER_NO);
        assertThat(loginService.login(TENANT, WORKER_NO, PIN, null).get("worker_no")).isEqualTo(WORKER_NO);
    }

    // ============ 列表（只列工人档案，且脱敏） ============

    @Test
    @DisplayName("列表：只查 role=worker 的行，且响应脱敏（不返回 password_hash）")
    @SuppressWarnings("unchecked")
    void listWorkersOnlyReturnsWorkerArchives() {
        User worker = User.builder().id("worker-1").tenantId(TENANT).workerNo(WORKER_NO)
                .nickname(NAME).role("worker").status("active")
                .passwordHash(passwordEncoder.encode(PIN)).build();
        Page<User> page = new Page<>(1, 10);
        page.setRecords(List.of(worker));
        page.setTotal(1);
        when(userMapper.selectPage(any(), any())).thenReturn(page);

        PageResponse<User> result = service.listWorkers(1, 10, null, null);

        assertThat(result.getTotal()).isEqualTo(1);
        assertThat(result.getItems()).hasSize(1);
        assertThat(result.getItems().get(0).getPasswordHash()).isNull();

        ArgumentCaptor<Wrapper<User>> captor = ArgumentCaptor.forClass(Wrapper.class);
        verify(userMapper).selectPage(any(), captor.capture());
        Wrapper<User> wrapper = captor.getValue();
        assertThat(wrapper.getSqlSegment()).contains("role =");
        assertThat(((LambdaQueryWrapper<User>) wrapper).getParamNameValuePairs()).containsValue("worker");
    }

    @Test
    @DisplayName("列表：关键词同时搜工号与姓名（管理员手上有的是纸上的工号）")
    @SuppressWarnings("unchecked")
    void listWorkersSupportsKeywordSearch() {
        Page<User> page = new Page<>(1, 10);
        page.setRecords(List.of());
        page.setTotal(0);
        when(userMapper.selectPage(any(), any())).thenReturn(page);

        service.listWorkers(1, 10, WORKER_NO, "active");

        ArgumentCaptor<Wrapper<User>> captor = ArgumentCaptor.forClass(Wrapper.class);
        verify(userMapper).selectPage(any(), captor.capture());
        // ⚠️ MP 的 paramNameValuePairs 是在 getSqlSegment() 期间惰性填充的 ⇒ 必须先取 SQL 段再读参数
        LambdaQueryWrapper<User> wrapper = (LambdaQueryWrapper<User>) captor.getValue();
        assertThat(wrapper.getSqlSegment()).contains("worker_no");
        Map<String, Object> params = wrapper.getParamNameValuePairs();
        assertThat(params.values().toString())
                .as("工号是管理员手上唯一能对着纸抄的东西 ⇒ 关键词必须能搜工号（LIKE，值含 %）")
                .contains(WORKER_NO)
                .contains("active");
    }

    @Test
    @DisplayName("建号必须落 `worker_no IS NOT NULL`（这是「只认工人档案」的机械判据，登录侧靠它）")
    void createdArchiveIsIdentifiableAsWorker() {
        service.createWorker(WORKER_NO, NAME, PIN);

        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(captor.capture());

        assertThat(Arrays.asList(captor.getValue().getWorkerNo(), captor.getValue().getRole()))
                .doesNotContainNull();
    }

    // ============ ⑤ 重置 PIN（issue #6432）：工人忘记 PIN ⇒ 管理员唯一的兜底出口 ============

    /**
     * 接上「按 id 取 / 按 id 部分更新」两个 Mapper 调用，并保持与 {@code selectOne} 同一口径的**租户隔离**
     * （别租户查不到这一行）—— 生产实现走的就是 {@code selectById} + {@code updateById}。
     */
    private void stubWorkerRowById() {
        when(userMapper.selectById(anyString())).thenAnswer(inv -> {
            User row = workersTable.get();
            Long tenant = TenantContext.getTenantId();
            if (row == null || tenant == null || !tenant.equals(row.getTenantId())) {
                return null;
            }
            User copy = new User();
            BeanUtils.copyProperties(row, copy);
            return copy;
        });
        when(userMapper.updateById(any(User.class))).thenAnswer(inv -> {
            User patch = inv.getArgument(0);
            User row = workersTable.get();
            if (row == null || patch.getId() == null || !patch.getId().equals(row.getId())) {
                return 0;
            }
            if (patch.getPasswordHash() != null) {
                row.setPasswordHash(patch.getPasswordHash());
            }
            return 1;
        });
    }

    /** 页面收窄的**真写点**：{@code update(null, LambdaUpdateWrapper)} 的 SET 值（已解析回真值）。 */
    private static String storedPagesOf(LambdaUpdateWrapper<User> wrapper) {
        return storedColumnOf(wrapper, "worker_pages");
    }

    /** 任一列的 SET 真值（issue #7749：绑定工序与页面收窄共用同一份解析）。 */
    private static String storedColumnOf(LambdaUpdateWrapper<User> wrapper, String column) {
        for (String fragment : wrapper.getSqlSet().split(",")) {
            String part = fragment.trim();
            if (!part.startsWith(column)) {
                continue;
            }
            String value = part.substring(part.indexOf('=') + 1).trim();
            if (value.startsWith("#{") && value.endsWith("}")) {
                // 占位符形如 `#{ew.paramNameValuePairs.MPGENVAL1}` ⇒ 键是**最后一个点**之后那一段
                String placeholder = value.substring(2, value.length() - 1);
                String key = placeholder.substring(placeholder.lastIndexOf('.') + 1);
                Object param = wrapper.getParamNameValuePairs().get(key);
                return param == null ? null : param.toString();
            }
            return "null".equals(value) ? null : value;
        }
        return null;
    }

    private LambdaUpdateWrapper<User> capturedPagesWrapper() {
        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaUpdateWrapper<User>> captor = ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(userMapper).update(isNull(), captor.capture());
        return captor.getValue();
    }

    @Test
    @DisplayName("⑤ 重置 PIN ⇒ 新 PIN 能登录 / 旧 PIN 立即失效；且**只改 password_hash**（不动工号/姓名/状态/权限）")
    void resetPinReplacesTheOldPinAndTouchesNothingElse() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        String returned = service.resetPin("worker-1", "135791");

        assertThat(returned).isEqualTo("135791");
        // 效果层（不是「方法被调用过」）：新 PIN 真能登进来，旧 PIN 真登不进来
        assertThat(loginService.login(TENANT, WORKER_NO, "135791", null).get("worker_no")).isEqualTo(WORKER_NO);
        assertThatThrownBy(() -> loginService.login(TENANT, WORKER_NO, PIN, null))
                .isInstanceOf(BusinessException.class);

        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).updateById(captor.capture());
        User patch = captor.getValue();
        assertThat(patch.getId()).isEqualTo("worker-1");
        assertThat(patch.getPasswordHash())
                .as("落库的必须是 BCrypt 哈希（不得落明文）")
                .isNotEqualTo("135791");
        assertThat(passwordEncoder.matches("135791", patch.getPasswordHash())).isTrue();
        assertThat(Arrays.asList(patch.getRole(), patch.getWorkerNo(), patch.getNickname(),
                patch.getStatus(), patch.getPermissions(), patch.getUsername(), patch.getTenantId()))
                .as("部分更新：重置 PIN 不得顺带改身份 / 权限 / 状态（那会变成越权面）")
                .containsOnlyNulls();
    }

    @Test
    @DisplayName("⑤ 不传 PIN ⇒ 服务端随机生成 6 位数字，且该随机值**当场可用**（产物必过同一条形态判据）")
    void blankPinIsRandomisedAndUsable() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        String generated = service.resetPin("worker-1", "   ");

        assertThat(generated).matches("\\d{6}");
        assertThat(loginService.login(TENANT, WORKER_NO, generated, null).get("worker_no")).isEqualTo(WORKER_NO);
    }

    @Test
    @DisplayName("⑤ 目标必须是工人档案：拿**员工** id 调重置 ⇒ 404 且零写入（不得成为「改任意用户密码」的第二条路）")
    void resetPinRefusesNonWorkerTarget() {
        workersTable.set(User.builder().id("emp-1").tenantId(TENANT).nickname("管理员")
                .role("admin").status("active").passwordHash(passwordEncoder.encode("old-pwd")).build());
        stubWorkerRowById();

        assertThatThrownBy(() -> service.resetPin("emp-1", "135791"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND");

        verify(userMapper, never()).updateById(any(User.class));
        assertThat(passwordEncoder.matches("old-pwd", workersTable.get().getPasswordHash()))
                .as("员工的密码一字未动")
                .isTrue();
    }

    @Test
    @DisplayName("⑤ 租户隔离：别租户的工人 id ⇒ 拒绝且零写入（跨租户重置 = 拿到别人家的身份）")
    void resetPinIsTenantScoped() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();
        TenantContext.setTenantId(OTHER_TENANT);

        assertThatThrownBy(() -> service.resetPin("worker-1", "135791"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND");

        verify(userMapper, never()).updateById(any(User.class));
    }

    @Test
    @DisplayName("⑤ 形态 fail-closed：非数字 / 过短 / 过长的 PIN ⇒ 422 且零写入（先校验再落库）")
    void resetPinValidatesShapeBeforeWriting() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        for (String bad : List.of("12ab", "123", "1234567890123")) {
            assertThatThrownBy(() -> service.resetPin("worker-1", bad))
                    .as("非法 PIN：%s", bad)
                    .isInstanceOf(BusinessException.class)
                    .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                    .hasMessageContaining("PIN");
        }
        verify(userMapper, never()).updateById(any(User.class));
    }

    // ════════════════════════════════════════════════════════════════════════════
    // ⑥ 工人端菜单权限（issue #6788；用户 2026-10-13 逐字「工人档案上也应该设置 h5 工人端的
    //    菜单权限，这样让不同岗位的工人只关注他自己有权限的功能了」）
    // ════════════════════════════════════════════════════════════════════════════

    @Test
    @DisplayName("⑥ 不传收窄 ⇒ 落库为 null = 全部页面（存量/新建工人的默认行为零变化）")
    void createWorkerWithoutPagesFollowsTheEnterpriseSetting() {
        User created = service.createWorker(WORKER_NO, NAME, PIN);

        // 建号走 insert：实体上那一格**原样**入库（库里存 JSON 文本，见 User#workerPages）
        assertThat(created.getWorkerPages()).isNull();
        ArgumentCaptor<User> inserted = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getWorkerPages()).isNull();
        // 🔴 页面收窄**不是**权限码：无论怎么配，这一格恒为 null（V141/V152 红线）
        assertThat(inserted.getValue().getPermissions()).isNull();
        assertThat(inserted.getValue().getRole()).isEqualTo("worker");
    }

    @Test
    @DisplayName("⑥ 建号即可带收窄：真键落库（JSON 文本），未知键 ⇒ 422 逐条理由 + **不建号**（fail-closed）")
    void createWorkerCanCarryWorkerPages() {
        // 非法配置 ⇒ 连号都不建（不留下「半份配置」的档案）
        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, PIN, List.of("resport")))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("不合法")
                // 逐条理由**点名下标**（错在第几个键要能一眼看出；只有 message 里没有它）
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("field").containsExactly("workerPages[0]"));
        verify(userMapper, never()).insert(any(User.class));

        User created = service.createWorker(WORKER_NO, NAME, PIN, List.of("report", "cut_calc"));

        // 存储形态 = JSON 文本（**不是** JacksonTypeHandler 的对象：手写 select 必须绑 resultMap 才认，
        // 见 JacksonTypeHandlerMappingGuardTest 与 User#workerPages 的说明）
        assertThat(created.getWorkerPages()).isEqualTo("[\"report\",\"cut_calc\"]");
        ArgumentCaptor<User> inserted = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getWorkerPages()).isEqualTo("[\"report\",\"cut_calc\"]");
        assertThat(inserted.getValue().getPermissions()).isNull();
    }

    @Test
    @DisplayName("⑥ 改收窄：显式 set 落库、可见性生效（不碰任何授权面）")
    void updateWorkerPagesStoresTheRestriction() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        User updated = service.updateWorkerPages("worker-1", List.of("report"));

        assertThat(updated.getWorkerPages()).isEqualTo("[\"report\"]");
        assertThat(updated.getPasswordHash()).isNull();
        // 真写点 = wrapper 的 SET 值（**不是** updateById 的实体：那一路在 NOT_NULL 策略下会漏掉这一列）
        LambdaUpdateWrapper<User> wrapper = capturedPagesWrapper();
        assertThat(storedPagesOf(wrapper)).isEqualTo("[\"report\"]");
        // 部分更新：SET 子句只有 worker_pages 一列（没有第二个字段被顺手改掉）
        assertThat(wrapper.getSqlSet().split(",")).hasSize(1);
        // 授权面（permissions）一字未动：页面码永不进权限快照
        assertThat(workersTable.get().getPermissions()).isNull();
        assertThat(updated.getRole()).isEqualTo("worker");
    }

    @Test
    @DisplayName("⑥ 清回收窄：传 null ⇒ **真的写进 NULL**（NOT_NULL 策略下「塞 null 再 updateById」会静默不生效）")
    void nullClearsTheRestriction() {
        service.createWorker(WORKER_NO, NAME, PIN, List.of("report"));
        stubWorkerRowById();

        service.updateWorkerPages("worker-1", null);

        // 清空必须**显式 set 成 NULL**（wrapper 的 SET 子句里带上这一列且值为 null）——
        // 否则 SQL 里根本没它，接口回 200「不限制」而库里留着旧收窄（评审实测的静默失效形态）
        LambdaUpdateWrapper<User> wrapper = capturedPagesWrapper();
        assertThat(wrapper.getSqlSet()).contains("worker_pages");
        assertThat(storedPagesOf(wrapper)).isNull();
    }

    @Test
    @DisplayName("⑥ 空数组 ⇒ 422（**不是**「一页都不给」：工人端把空集读成「没读到权限 ⇒ 全开」，与意图相反）")
    void emptyListIsRejectedBecauseTheWorkerSideWouldOpenEverything() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        assertThatThrownBy(() -> service.updateWorkerPages("worker-1", List.of()))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("field").containsExactly("workerPages"));

        // 零写入：老值原样保留（不是「被清成未收窄」）
        assertThat(workersTable.get().getWorkerPages()).isNull();
        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("⑥ 非法值 fail-closed：未知键 / 非数组 ⇒ 422 逐条理由 + 零写入")
    void invalidPagesAreRejectedWithoutWriting() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        assertThatThrownBy(() -> service.updateWorkerPages("worker-1", List.of("resport")))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("不合法")
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("field").containsExactly("workerPages[0]"));
        assertThatThrownBy(() -> service.updateWorkerPages("worker-1", "report"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("field").containsExactly("workerPages"));

        verify(userMapper, never()).update(isNull(), any());
        assertThat(workersTable.get().getWorkerPages()).isNull();
    }

    @Test
    @DisplayName("⑥ 租户隔离：别租户改不动这一行（404 + 零写入 —— 与重置 PIN 同一条归属判据）")
    void updateWorkerPagesIsTenantScoped() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();
        TenantContext.setTenantId(OTHER_TENANT);

        assertThatThrownBy(() -> service.updateWorkerPages("worker-1", List.of("report")))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "NOT_FOUND");

        verify(userMapper, never()).update(isNull(), any());
    }

    // ============ ⑦ 岗位 → 默认菜单（issue #8337；用户 2026-11-01「根据工人岗位来定菜单的」）============

    @Test
    @DisplayName("⑦ 建号带岗位、不带菜单 ⇒ 按岗位带出默认菜单（仓管 = 入库 + 补打 + 库存修正 3 项）")
    void createWorkerWithPositionDerivesTheDefaultMenu() {
        User created = service.createWorker(WORKER_NO, NAME, PIN, null, null, "仓管");

        assertThat(created.getPosition()).isEqualTo("仓管");
        assertThat(created.getWorkerPages()).isEqualTo("[\"inbound\",\"reprint\",\"stock\"]");
        ArgumentCaptor<User> inserted = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getPosition()).isEqualTo("仓管");
        assertThat(inserted.getValue().getWorkerPages()).isEqualTo("[\"inbound\",\"reprint\",\"stock\"]");
        // 🔴 岗位不是权限：授权面一格不动
        assertThat(inserted.getValue().getPermissions()).isNull();
        assertThat(inserted.getValue().getRole()).isEqualTo("worker");
    }

    @Test
    @DisplayName("⑦ 岗位 + 显式菜单 ⇒ **显式集合优先**（管理员可覆盖岗位默认，判据 ③ 的正向）")
    void explicitPagesWinOverThePositionDefaults() {
        User created = service.createWorker(WORKER_NO, NAME, PIN, List.of("report"), null, "仓管");

        assertThat(created.getPosition()).isEqualTo("仓管");
        assertThat(created.getWorkerPages()).isEqualTo("[\"report\"]");
        assertThat(WorkerPages.defaultPagesFor("仓管")).doesNotContain("report");
    }

    @Test
    @DisplayName("⑦ 未设岗位 ⇒ 与今天一字不差（null = 未收窄 = 全部页面，存量零回归）")
    void withoutPositionTheBehaviourIsUnchanged() {
        User created = service.createWorker(WORKER_NO, NAME, PIN, null, null, null);

        assertThat(created.getPosition()).isNull();
        assertThat(created.getWorkerPages()).isNull();
    }

    @Test
    @DisplayName("⑦ 未知岗位 ⇒ 422（点名 + 可选岗位）且**不建号**（不静默落回全部页面）")
    void unknownPositionIsRejectedWithoutCreatingAnything() {
        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, PIN, null, null, "仓储"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("仓储")
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("field").containsExactly("workerPosition"));
        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    @DisplayName("⑦ 超过旧上限（4 项）照常建号成功并原样落库（2026-12-15 去掉 3 项上限）")
    void moreThanThreePagesAreAccepted() {
        User created = service.createWorker(WORKER_NO, NAME, PIN,
                List.of("inbound", "reprint", "stock", "report"));
        assertThat(created.getWorkerPages())
                .isEqualTo("[\"inbound\",\"reprint\",\"stock\",\"report\"]");
        verify(userMapper).insert(any(User.class));
    }

    @Test
    @DisplayName("⑦ 改岗位 ⇒ 菜单按新岗位重新带出（两列一起显式 set，别的列不动）")
    void updateWorkerPositionReDerivesTheMenu() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        User updated = service.updateWorkerPosition("worker-1", "发货");

        assertThat(updated.getPosition()).isEqualTo("发货");
        assertThat(updated.getWorkerPages()).isEqualTo("[\"shipment\",\"to_ship\"]");
        LambdaUpdateWrapper<User> wrapper = capturedPagesWrapper();
        assertThat(storedColumnOf(wrapper, "position")).isEqualTo("发货");
        assertThat(storedPagesOf(wrapper)).isEqualTo("[\"shipment\",\"to_ship\"]");
        // 部分更新：SET 子句只有 岗位 + 菜单 两列
        assertThat(wrapper.getSqlSet().split(",")).hasSize(2);
        // 授权面一格未动
        assertThat(workersTable.get().getPermissions()).isNull();
    }

    @Test
    @DisplayName("⑧ 改名 ⇒ **只** SET nickname 一列（工号 / 岗位 / 菜单 / 权限一格不动）；回读新名")
    void updateWorkerNameOnlyTouchesTheNickname() {
        service.createWorker(WORKER_NO, NAME, PIN, null, null, "仓管");
        stubWorkerRowById();

        User updated = service.updateWorkerName("worker-1", "  张三（已改）  ");

        assertThat(updated.getNickname()).isEqualTo("张三（已改）");
        assertThat(updated.getWorkerNo()).isEqualTo(WORKER_NO);
        LambdaUpdateWrapper<User> wrapper = capturedPagesWrapper();
        assertThat(wrapper.getSqlSet().split(",")).hasSize(1);
        assertThat(storedColumnOf(wrapper, "nickname")).isEqualTo("张三（已改）");
        assertThat(workersTable.get().getPermissions()).isNull();
        assertThat(workersTable.get().getStatus()).isEqualTo("active");
    }

    @Test
    @DisplayName("⑧ 空名 / 纯空白 / 超长 ⇒ 422 且零写入")
    void updateWorkerNameRejectsBlankAndTooLongNames() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        assertThatThrownBy(() -> service.updateWorkerName("worker-1", "   "))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("工人姓名不能为空");
        assertThatThrownBy(() -> service.updateWorkerName("worker-1", "张".repeat(65)))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("不能超过");
        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("⑧ 改名是幂等的：值已相同 ⇒ 不写库")
    void updateWorkerNameIsIdempotentWhenUnchanged() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        User same = service.updateWorkerName("worker-1", NAME);

        assertThat(same.getNickname()).isEqualTo(NAME);
        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("⑦ 清岗位（null）⇒ 菜单回到「未收窄」（全部页面）—— 两列都真的写成 NULL")
    void clearingThePositionReturnsToAllPages() {
        service.createWorker(WORKER_NO, NAME, PIN, null, null, "仓管");
        stubWorkerRowById();

        User updated = service.updateWorkerPosition("worker-1", null);

        assertThat(updated.getPosition()).isNull();
        assertThat(updated.getWorkerPages()).isNull();
        LambdaUpdateWrapper<User> wrapper = capturedPagesWrapper();
        assertThat(wrapper.getSqlSet()).contains("position").contains("worker_pages");
        assertThat(storedColumnOf(wrapper, "position")).isNull();
        assertThat(storedPagesOf(wrapper)).isNull();
    }

    @Test
    @DisplayName("⑦ 改岗位用未登记岗位名 ⇒ 422 + 零写入（岗位拼错不许静默落回全部页面）")
    void updateWorkerPositionRejectsAnUnknownPosition() {
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        assertThatThrownBy(() -> service.updateWorkerPosition("worker-1", "车位工"))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("没有这个工人岗位");
        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("⑦ 岗位默认之上仍可逐人微调（显式菜单优先），超过 3 项也不再被拒（2026-12-15 去掉上限）")
    void perWorkerOverrideStillWinsAndIsNotCapped() {
        service.createWorker(WORKER_NO, NAME, PIN, null, null, "仓管");
        stubWorkerRowById();

        User overridden = service.updateWorkerPages("worker-1", List.of("report"));
        assertThat(overridden.getWorkerPages()).isEqualTo("[\"report\"]");

        User wide = service.updateWorkerPages("worker-1",
                List.of("report", "piecework", "inbound", "reprint"));
        assertThat(wide.getWorkerPages())
                .isEqualTo("[\"report\",\"piecework\",\"inbound\",\"reprint\"]");
    }

    // ============ ⑥ 绑定逻辑工序（issue #9822；单值口径 #7749 的扩展）============
    //
    // 三态口径（用户 2026-12-14：「工人档案中允许设置多个工序，这个现在落地」）：
    //   空 = 不设工序（合法终态）· 恰好 1 道 = 与改前单值行为逐字相同 · ≥2 道 = 只在本集合里选。

    @Test
    @DisplayName("⑥ 建号带**单值字符串**（旧调用方）⇒ 归一成单元素数组写入 users.worker_operations")
    void createWorkerStoresTheBoundOperationAsSingleElementArray() {
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "韩褶")).thenReturn(true);

        User created = service.createWorker(WORKER_NO, NAME, PIN, null, "韩褶");

        assertThat(created.getWorkerOperations()).isEqualTo("[\"韩褶\"]");
        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(captor.capture());
        assertThat(captor.getValue().getWorkerOperations()).isEqualTo("[\"韩褶\"]");
    }

    @Test
    @DisplayName("⑥ 建号带**数组** ⇒ 逐项 trim + 去重后按原顺序落库（多道工序）")
    void createWorkerStoresMultipleOperationsTrimmedAndDeduped() {
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "韩褶")).thenReturn(true);
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "打孔")).thenReturn(true);

        User created = service.createWorker(WORKER_NO, NAME, PIN, null,
                List.of(" 韩褶 ", "打孔", "韩褶", "   "));

        assertThat(created.getWorkerOperations()).isEqualTo("[\"韩褶\",\"打孔\"]");
        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(captor.capture());
        assertThat(captor.getValue().getWorkerOperations()).isEqualTo("[\"韩褶\",\"打孔\"]");
    }

    @Test
    @DisplayName("⑥ 空数组 / 全空白 ⇒ 不设工序（合法终态，库里落 NULL 而不是空 JSON）")
    void emptyOperationSetIsStoredAsNull() {
        User created = service.createWorker(WORKER_NO, NAME, PIN, null, List.of("  ", ""));

        assertThat(created.getWorkerOperations()).isNull();
        ArgumentCaptor<User> captor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(captor.capture());
        assertThat(captor.getValue().getWorkerOperations()).isNull();
    }

    @Test
    @DisplayName("⑥ 任一道不在工序库 ⇒ 422 + error.details 逐条（点名那道），零写入")
    void unknownOperationInSetIsRejectedWithoutWriting() {
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "韩褶")).thenReturn(true);
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "不存在的工序")).thenReturn(false);

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, PIN, null,
                List.of("韩褶", "不存在的工序")))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("不存在的工序")
                .satisfies(e -> assertThat(((BusinessException) e).getDetails())
                        .extracting("message")
                        .anySatisfy(text -> assertThat(String.valueOf(text))
                                .contains("工序库里没有这道工序")
                                .contains("不存在的工序")));

        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    @DisplayName("⑥ 超过 10 道 ⇒ 422 + 可行动文案（说明填了几道），零写入（不静默截断）")
    void tooManyOperationsIsRejectedWithoutWriting() {
        when(productionOperationQueryService.hasLogicalOperation(anyLong(), anyString())).thenReturn(true);
        List<String> eleven = new ArrayList<>();
        for (int i = 1; i <= 11; i++) {
            eleven.add("工序" + i);
        }

        assertThatThrownBy(() -> service.createWorker(WORKER_NO, NAME, PIN, null, eleven))
                .isInstanceOf(BusinessException.class)
                .hasFieldOrPropertyWithValue("code", "VALIDATION_ERROR")
                .hasMessageContaining("最多绑定 10 道工序")
                .hasMessageContaining("你填了 11 道");

        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    @DisplayName("⑥ 改绑成多道 ⇒ 只写 worker_operations 一列；空集合 = 清空绑定（回到扫码后自己选工序）")
    void updateWorkerOperationRebindsMultiOrClears() {
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "韩褶")).thenReturn(true);
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "打孔")).thenReturn(true);
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        User rebound = service.updateWorkerOperation("worker-1", List.of(" 韩褶 ", "打孔"));
        User cleared = service.updateWorkerOperation("worker-1", List.of());

        assertThat(rebound.getWorkerOperations()).isEqualTo("[\"韩褶\",\"打孔\"]");
        assertThat(cleared.getWorkerOperations()).isNull();

        @SuppressWarnings("unchecked")
        ArgumentCaptor<LambdaUpdateWrapper<User>> captor = ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
        verify(userMapper, times(2)).update(isNull(), captor.capture());
        assertThat(storedColumnOf(captor.getAllValues().get(0), "worker_operations"))
                .isEqualTo("[\"韩褶\",\"打孔\"]");
        assertThat(storedColumnOf(captor.getAllValues().get(1), "worker_operations"))
                .as("清空绑定必须真的写 NULL（MyBatis-Plus 默认 NOT_NULL 策略会静默漏掉这一列）")
                .isNull();
    }

    @Test
    @DisplayName("⑥ 改绑兼容旧单值字符串 ⇒ 落成单元素数组（只有一套归一/校验）")
    void updateWorkerOperationAcceptsLegacySingleString() {
        when(productionOperationQueryService.hasLogicalOperation(TENANT, "韩褶")).thenReturn(true);
        service.createWorker(WORKER_NO, NAME, PIN);
        stubWorkerRowById();

        User rebound = service.updateWorkerOperation("worker-1", " 韩褶 ");

        assertThat(rebound.getWorkerOperations()).isEqualTo("[\"韩褶\"]");
    }

}
