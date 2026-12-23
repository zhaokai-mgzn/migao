// case_ids: ST-001, ST-003, UI-135
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.config.GlobalExceptionHandler;
import com.migao.admin.entity.AuditLog;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.TenantAiConfig;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantAiConfigMapper;
import com.migao.admin.mapper.TenantMapper;
import com.migao.admin.mapper.UserMapper;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AuditLogService;
import com.migao.admin.dto.PageResponse;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * SettingsController 单元测试
 * 验证系统设置、AI配置、密码修改、登录日志接口
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SettingsController 设置接口测试")
class SettingsControllerTest {

    private MockMvc mockMvc;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Mock
    private TenantMapper tenantMapper;

    @Mock
    private TenantAiConfigMapper tenantAiConfigMapper;

    @Mock
    private AuditLogService auditLogService;

    @Mock
    private UserMapper userMapper;

    @Mock
    private PasswordEncoder passwordEncoder;

    @Mock
    private com.migao.admin.mapper.TenantPaymentQrcodeMapper paymentQrcodeMapper;

    @Mock
    private com.migao.admin.service.PaymentQrcodeImageService paymentQrcodeImageService;

    @InjectMocks
    private SettingsController settingsController;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(1L);
        mockMvc = MockMvcBuilders.standaloneSetup(settingsController)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
        SecurityContextHolder.clearContext();
    }

    @Nested
    @DisplayName("GET /api/admin/settings")
    class GetSettings {

        @Test
        @DisplayName("租户存在 -> 200 返回设置信息")
        void tenantExists_returnsSettings() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            tenant.setIndustry("布艺");
            tenant.setStatus("active");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);

            mockMvc.perform(get("/api/admin/settings"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.name").value("测试租户"))
                    .andExpect(jsonPath("$.data.industry").value("布艺"));
        }

        @Test
        @DisplayName("租户不存在 -> 404")
        void tenantNotFound_throws404() throws Exception {
            when(tenantMapper.selectById(1L)).thenReturn(null);

            mockMvc.perform(get("/api/admin/settings"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.success").value(false));
        }
    }

    @Nested
    @DisplayName("PUT /api/admin/settings")
    class UpdateSettings {

        @Test
        @DisplayName("更新租户名称 -> 200 返回更新后信息")
        void updateName_returnsUpdated() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("旧名称");
            tenant.setCode("test");
            tenant.setIndustry("布艺");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = Map.of("name", "新名称");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.name").value("新名称"));
        }

        @Test
        @DisplayName("租户不存在 -> 404")
        void tenantNotFound_throws404() throws Exception {
            when(tenantMapper.selectById(1L)).thenReturn(null);

            Map<String, Object> body = Map.of("name", "新名称");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isNotFound());
        }

        @Test
        @DisplayName("通过 companyName 更新名称 -> 200")
        void updateCompanyName_returnsUpdated() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("旧名称");
            tenant.setCode("test");
            tenant.setIndustry("布艺");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = Map.of("companyName", "新公司名");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.name").value("新公司名"))
                    .andExpect(jsonPath("$.data.companyName").value("新公司名"));
        }

        @Test
        @DisplayName("更新行业 -> 200 且归一为受控 code（词表外的值 ⇒ other）")
        void updateIndustry_returnsUpdated() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            tenant.setIndustry("旧行业");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = Map.of("industry", "皮革");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    // issue #4361：`tenants.industry` 是**行业模板键**（开租按它套用生产种子），
                    // 故写面归一为受控 code（`IndustryCodes.normalize`）。词表 v1 = curtain / other，
                    // 「皮革」不在词表内 ⇒ 落 `other`，**不原样存自由文本**
                    // （原样存 ⇒ 模板取不到且失败静默，正是本单要治的形态）。
                    // 本断言是**契约变更**（写面输出从「原样回显」变成「归一后的 code」），
                    // 不是放宽：下面另补一条词表内别名 ⇒ curtain 的正向用例。
                    .andExpect(jsonPath("$.data.industry").value("other"));
        }

        @Test
        @DisplayName("更新行业 -> 归一：词表内别名落 curtain（issue #4361 判据 2）")
        void updateIndustry_normalizesAliasToCurtain() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            tenant.setIndustry("旧行业");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = Map.of("industry", "布艺纺织");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    // 只在注册路径归一 = 受控词表可被绕过（本写面此前接受任意字符串）
                    // ⇒ 两个写面都调同一个 `IndustryCodes.normalize`，此处钉住本写面。
                    .andExpect(jsonPath("$.data.industry").value("curtain"));
        }

        // ============ 品牌与通知设置落库（此前刷新即丢，现持久化） ============

        @Test
        @DisplayName("更新 Logo + 通知设置 -> 200 且落库")
        void updateLogoAndNotification_persisted() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = new java.util.HashMap<>();
            body.put("companyName", "词元通达");
            body.put("logo", "https://oss.example.com/logo.png");
            body.put("notificationEnabled", true);
            body.put("notificationEmail", "admin@migaozn.com");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.logo").value("https://oss.example.com/logo.png"))
                    .andExpect(jsonPath("$.data.notificationEnabled").value(true))
                    .andExpect(jsonPath("$.data.notificationEmail").value("admin@migaozn.com"));

            // 验证落库字段：UpdateWrapper 显式 set（null 亦可清空，MyBatis-Plus 默认跳过 null）
            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<Tenant>> captor =
                    ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
            verify(tenantMapper).update(isNull(), captor.capture());
            String sqlSet = captor.getValue().getSqlSet();
            assertThat(sqlSet).contains("logo=").contains("notification_enabled=").contains("notification_email=");
        }

        @Test
        @DisplayName("清空 Logo / 通知邮箱 -> 落库为 NULL（UpdateWrapper 显式 set 解决 null 被跳过）")
        void clearLogoAndEmail_clearedInDb() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = new java.util.HashMap<>();
            body.put("logo", null);
            body.put("notificationEmail", null);

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.logo").doesNotExist())
                    .andExpect(jsonPath("$.data.notificationEmail").doesNotExist());

            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<Tenant>> captor =
                    ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
            verify(tenantMapper).update(isNull(), captor.capture());
            String sqlSet = captor.getValue().getSqlSet();
            assertThat(sqlSet).contains("logo=").contains("notification_email=");
        }

        @Test
        @DisplayName("通知邮箱格式错误 -> 422")
        void updateInvalidNotificationEmail_throws422() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);

            Map<String, Object> body = new java.util.HashMap<>();
            body.put("notificationEmail", "not-an-email");

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isUnprocessableEntity());
        }

        @Test
        @DisplayName("GET 返回 logo 与通知设置字段")
        void getSettings_returnsBrandingFields() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            tenant.setLogo("https://oss.example.com/logo.png");
            tenant.setNotificationEnabled(true);
            tenant.setNotificationEmail("admin@migaozn.com");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);

            mockMvc.perform(get("/api/admin/settings"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.logo").value("https://oss.example.com/logo.png"))
                    .andExpect(jsonPath("$.data.notificationEnabled").value(true))
                    .andExpect(jsonPath("$.data.notificationEmail").value("admin@migaozn.com"));
        }

        @Test
        @DisplayName("GET 返回批量派单开关（未设置 ⇒ 默认关闭 false）")
        void getSettings_returnsBatchDispatchDefaultOff() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            // batchDispatchEnabled 故意不设置（等价于存量 NULL）⇒ 必须读成 false，不是 null/true
            when(tenantMapper.selectById(1L)).thenReturn(tenant);

            mockMvc.perform(get("/api/admin/settings"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.batchDispatchEnabled").value(false));
        }

        @Test
        @DisplayName("PUT 批量派单开关 ⇒ 落 batch_dispatch_enabled 列并回显")
        void updateBatchDispatchEnabled_persistedAndReturned() throws Exception {
            Tenant tenant = new Tenant();
            tenant.setId(1L);
            tenant.setName("测试租户");
            tenant.setCode("test");
            when(tenantMapper.selectById(1L)).thenReturn(tenant);
            when(tenantMapper.update(any(), any())).thenReturn(1);

            Map<String, Object> body = Map.of("batchDispatchEnabled", true);

            mockMvc.perform(put("/api/admin/settings")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.batchDispatchEnabled").value(true));

            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<Tenant>> captor =
                    ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
            verify(tenantMapper).update(isNull(), captor.capture());
            assertThat(captor.getValue().getSqlSet()).contains("batch_dispatch_enabled=");
        }
    }

    @Nested
    @DisplayName("GET /api/admin/tenant/ai-config")
    class GetAiConfig {

        @Test
        @DisplayName("AI配置存在 -> 200")
        void configExists_returnsConfig() throws Exception {
            TenantAiConfig config = TenantAiConfig.builder()
                    .tenantId(1L)
                    .botName("米宝")
                    .greetingTemplate("你好")
                    .build();
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(config);

            mockMvc.perform(get("/api/admin/tenant/ai-config"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.botName").value("米宝"));
        }

        @Test
        @DisplayName("AI配置不存在 -> 200 返回默认空配置")
        void configNotExists_returnsDefault() throws Exception {
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);

            mockMvc.perform(get("/api/admin/tenant/ai-config"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.tenantId").value(1));
        }
    }

    @Nested
    @DisplayName("PUT /api/admin/tenant/ai-config")
    class UpdateAiConfig {

        @Test
        @DisplayName("配置不存在，插入新配置 -> 200")
        void configNotExists_insertsNew() throws Exception {
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(null);
            when(tenantAiConfigMapper.insert(any(TenantAiConfig.class))).thenReturn(1);

            TenantAiConfig body = TenantAiConfig.builder()
                    .botName("米宝")
                    .greetingTemplate("你好，欢迎光临")
                    .build();

            mockMvc.perform(put("/api/admin/tenant/ai-config")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.botName").value("米宝"));
        }

        @Test
        @DisplayName("配置已存在，更新字段 -> 200")
        void configExists_updates() throws Exception {
            TenantAiConfig existing = TenantAiConfig.builder()
                    .id("cfg-1")
                    .tenantId(1L)
                    .botName("旧名称")
                    .greetingTemplate("旧问候")
                    .build();
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(existing);
            when(tenantAiConfigMapper.updateById(any(TenantAiConfig.class))).thenReturn(1);

            TenantAiConfig body = TenantAiConfig.builder()
                    .botName("新米宝")
                    .greetingTemplate("新问候语")
                    .afterHoursMode("offline_reply")
                    .build();

            mockMvc.perform(put("/api/admin/tenant/ai-config")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.botName").value("新米宝"));
        }

        @Test
        @DisplayName("更新布尔和整数字段 -> 200")
        void updateBooleanAndIntegerFields() throws Exception {
            TenantAiConfig existing = TenantAiConfig.builder()
                    .id("cfg-2")
                    .tenantId(1L)
                    .emotionHandoff(false)
                    .aiFallbackThreshold(3)
                    .build();
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(existing);
            when(tenantAiConfigMapper.updateById(any(TenantAiConfig.class))).thenReturn(1);

            TenantAiConfig body = TenantAiConfig.builder()
                    .emotionHandoff(true)
                    .aiFallbackThreshold(5)
                    .build();

            mockMvc.perform(put("/api/admin/tenant/ai-config")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true));
        }

    }

    @Nested
    @DisplayName("PUT /api/admin/settings/password")
    class ChangePassword {

        @Test
        @DisplayName("未登录 -> 401")
        void notAuthenticated_throws401() throws Exception {
            // SecurityContext is empty by default

            Map<String, String> body = Map.of("oldPassword", "old", "newPassword", "new");

            mockMvc.perform(put("/api/admin/settings/password")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.success").value(false));
        }

        @Test
        @DisplayName("用户已登录，旧密码正确 -> 200")
        void validPasswordChange_returns200() throws Exception {
            // 设置认证上下文
            setAuthenticatedUser();

            com.migao.admin.entity.User user = new com.migao.admin.entity.User();
            user.setId("user-1");
            user.setPasswordHash("hashed_old");
            when(userMapper.selectById("user-1")).thenReturn(user);
            when(passwordEncoder.matches("old", "hashed_old")).thenReturn(true);
            when(passwordEncoder.encode("new")).thenReturn("hashed_new");
            when(userMapper.updateById(any(com.migao.admin.entity.User.class))).thenReturn(1);

            Map<String, String> body = Map.of("oldPassword", "old", "newPassword", "new");

            mockMvc.perform(put("/api/admin/settings/password")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true));
        }

        @Test
        @DisplayName("旧密码错误 -> 400")
        void wrongOldPassword_throws400() throws Exception {
            setAuthenticatedUser();

            com.migao.admin.entity.User user = new com.migao.admin.entity.User();
            user.setId("user-1");
            user.setPasswordHash("hashed_old");
            when(userMapper.selectById("user-1")).thenReturn(user);
            when(passwordEncoder.matches("wrong", "hashed_old")).thenReturn(false);

            Map<String, String> body = Map.of("oldPassword", "wrong", "newPassword", "new");

            mockMvc.perform(put("/api/admin/settings/password")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().is(422))
                    .andExpect(jsonPath("$.success").value(false));
        }

        @Test
        @DisplayName("用户不存在 -> 404")
        void userNotFound_throws404() throws Exception {
            setAuthenticatedUser();

            when(userMapper.selectById("user-1")).thenReturn(null);

            Map<String, String> body = Map.of("oldPassword", "old", "newPassword", "new");

            mockMvc.perform(put("/api/admin/settings/password")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.success").value(false));
        }
    }

    @Nested
    @DisplayName("GET /api/admin/settings/login-logs")
    class GetLoginLogs {

        @Test
        @DisplayName("返回登录日志分页 -> 200")
        void returnLoginLogs() throws Exception {
            PageResponse<AuditLog> pageResponse = new PageResponse<>();
            pageResponse.setItems(List.of());
            pageResponse.setTotal(0L);
            pageResponse.setPage(1L);
            pageResponse.setSize(10L);
            when(auditLogService.getAuditLogPage(anyLong(), anyLong(), any(), any(), any(), any(), any(), any()))
                    .thenReturn(pageResponse);

            mockMvc.perform(get("/api/admin/settings/login-logs"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.items").isArray());
        }

        @Test
        @DisplayName("指定页码和每页大小 -> 200")
        void paginatedLoginLogs() throws Exception {
            PageResponse<AuditLog> pageResponse = new PageResponse<>();
            pageResponse.setItems(List.of());
            pageResponse.setTotal(50L);
            pageResponse.setPage(2L);
            pageResponse.setSize(20L);
            when(auditLogService.getAuditLogPage(eq(2L), eq(20L), any(), any(), any(), any(), any(), any()))
                    .thenReturn(pageResponse);

            mockMvc.perform(get("/api/admin/settings/login-logs")
                            .param("page", "2")
                            .param("size", "20"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.page").value(2))
                    .andExpect(jsonPath("$.data.size").value(20));
        }
    }

    @Nested
    @DisplayName("GET /api/admin/settings/audit-logs（全量操作日志）")
    class GetAuditLogs {
        @Test
        @DisplayName("failedOnly=true ⇒ 透传给服务层（只看失败的读侧开关）")
        void passesFailedOnlyFlag() throws Exception {
            when(auditLogService.getAuditLogPage(anyLong(), anyLong(), any(), any(), any(), any(), any(),
                    any(), anyBoolean())).thenReturn(new PageResponse<>());

            mockMvc.perform(get("/api/admin/settings/audit-logs").param("failedOnly", "true"))
                    .andExpect(status().isOk());

            verify(auditLogService).getAuditLogPage(anyLong(), anyLong(), any(), any(), any(), any(), any(),
                    any(), eq(true));
        }


        @Test
        @DisplayName("无筛选 ⇒ 200，且按当前租户查询")
        void returnsPageForCurrentTenant() throws Exception {
            PageResponse<AuditLog> pageResponse = new PageResponse<>();
            pageResponse.setItems(List.of());
            pageResponse.setTotal(0L);
            pageResponse.setPage(1L);
            pageResponse.setSize(20L);
            when(auditLogService.getAuditLogPage(anyLong(), anyLong(), any(), any(), any(), any(), any(), eq(1L), anyBoolean()))
                    .thenReturn(pageResponse);

            mockMvc.perform(get("/api/admin/settings/audit-logs"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.items").isArray());

            verify(auditLogService).getAuditLogPage(1L, 20L, null, null, null, null, null, 1L, false);
        }

        @Test
        @DisplayName("筛选条件透传；size 超上限夹到 100（审计表只增，不许一次拉全）")
        void passesFiltersAndClampsSize() throws Exception {
            when(auditLogService.getAuditLogPage(anyLong(), anyLong(), any(), any(), any(), any(), any(), any(), anyBoolean()))
                    .thenReturn(new PageResponse<>());

            mockMvc.perform(get("/api/admin/settings/audit-logs")
                            .param("size", "1000")
                            .param("action", "create")
                            .param("resourceType", "order")
                            .param("userId", "u-1")
                            .param("start", "2026-12-05T00:00:00+08:00"))
                    .andExpect(status().isOk());

            verify(auditLogService).getAuditLogPage(
                    eq(1L), eq(100L), eq("create"), eq("order"), eq("u-1"),
                    argThat(t -> t != null && t.getYear() == 2026), isNull(), eq(1L), eq(false));
        }

        @Test
        @DisplayName("时间格式错 ⇒ 422（不静默忽略筛选，否则会读成「这段时间没有记录」）")
        void rejectsBadTimeFormat() throws Exception {
            mockMvc.perform(get("/api/admin/settings/audit-logs").param("start", "2026/12/05"))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.success").value(false));
        }
    }

    private void setAuthenticatedUser() {
        SecurityUser securityUser = new SecurityUser(
                "user-1", 1L, "13800000000",
                List.of("admin"),
                List.of(new SimpleGrantedAuthority("ROLE_admin"))
        );
        Authentication auth = mock(Authentication.class);
        when(auth.getPrincipal()).thenReturn(securityUser);
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    @Test
    @DisplayName("AI 配置读写声明 system:manage 权限注解（审计 07 P1-4）")
    void aiConfigEndpoints_havePermissionAnnotation() throws Exception {
        for (String m : new String[]{"getAiConfig", "updateAiConfig"}) {
            var method = SettingsController.class.getMethod(m, m.equals("getAiConfig")
                    ? new Class<?>[0] : new Class<?>[]{TenantAiConfig.class});
            var ann = method.getAnnotation(com.migao.admin.security.RequirePermission.class);
            assertThat(ann).as(m).isNotNull();
            assertThat(ann.value()).isEqualTo("system:manage");
        }
    }

    @Nested
    @DisplayName("收款二维码（issue #3990）")
    class PaymentQrcodes {

        @Test
        @DisplayName("读 = order:list（销售可打印带码报价单）；写 = system:manage（仅管理员可改，issue #7225）")
        void permissions_readForSales_writeForAdminOnly() throws Exception {
            var read = SettingsController.class.getMethod("getPaymentQrcodes", boolean.class);
            var write = SettingsController.class.getMethod("upsertPaymentQrcode", String.class, Map.class);
            assertThat(read.getAnnotation(com.migao.admin.security.RequirePermission.class).value())
                    .as("销售持 order:list 而不是 system:manage ⇒ 读码必须是 order:list")
                    .isEqualTo("order:list");
            assertThat(write.getAnnotation(com.migao.admin.security.RequirePermission.class).value())
                    .as("上传/更换收款码只允许管理员")
                    .isEqualTo("system:manage");
        }

        @Test
        @DisplayName("GET 收款二维码 -> 200 返回按类型分组")
        void getReturnsGroupedByType() throws Exception {
            var q = com.migao.admin.entity.TenantPaymentQrcode.builder()
                    .id("qr-1").tenantId(1L).paymentType("wechat")
                    .imageUrl("https://img/wechat.png").payeeName("亿家纺织").status("active").deleted(0)
                    .build();
            when(paymentQrcodeMapper.selectList(any())).thenReturn(List.of(q));

            mockMvc.perform(get("/api/admin/settings/payment-qrcodes"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.wechat.payeeName").value("亿家纺织"))
                    .andExpect(jsonPath("$.data.wechat.imageDataUrl").doesNotExist());
        }

        @Test
        @DisplayName("GET 收款二维码带回 imageDataUrl（issue #10169：纸面截图不依赖 OSS CORS）")
        void getIncludesInlineImageDataUrl() throws Exception {
            var q = com.migao.admin.entity.TenantPaymentQrcode.builder()
                    .id("qr-1").tenantId(1L).paymentType("wechat")
                    .imageUrl("https://bucket.oss-cn-hangzhou.aliyuncs.com/qr.png")
                    .payeeName("亿家纺织").status("active").deleted(0)
                    .build();
            when(paymentQrcodeMapper.selectList(any())).thenReturn(List.of(q));
            when(paymentQrcodeImageService.dataUrl(q.getImageUrl())).thenReturn("data:image/png;base64,AAA");

            mockMvc.perform(get("/api/admin/settings/payment-qrcodes").param("inlineImages", "true"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.wechat.imageDataUrl").value("data:image/png;base64,AAA"));
        }

        @Test
        @DisplayName("内联失败 ⇒ 不写 imageDataUrl，仍返回原 imageUrl / payeeName（不因取图失败少数据）")
        void getKeepsOriginalWhenInlineUnavailable() throws Exception {
            var q = com.migao.admin.entity.TenantPaymentQrcode.builder()
                    .id("qr-1").tenantId(1L).paymentType("wechat")
                    .imageUrl("https://img/wechat.png").payeeName("亿家纺织").status("active").deleted(0)
                    .build();
            when(paymentQrcodeMapper.selectList(any())).thenReturn(List.of(q));
            when(paymentQrcodeImageService.dataUrl(q.getImageUrl())).thenReturn(null);

            mockMvc.perform(get("/api/admin/settings/payment-qrcodes").param("inlineImages", "true"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.wechat.imageUrl").value("https://img/wechat.png"))
                    .andExpect(jsonPath("$.data.wechat.payeeName").value("亿家纺织"))
                    .andExpect(jsonPath("$.data.wechat.imageDataUrl").doesNotExist());
        }

        @Test
        @DisplayName("PUT 保存微信收款码 -> 200 返回**落库那一行**（写面是一条原子 upsert，不是 insert + updateById）")
        void upsertCreates() throws Exception {
            var saved = com.migao.admin.entity.TenantPaymentQrcode.builder()
                    .id("qr-1").tenantId(1L).paymentType("wechat")
                    .imageUrl("https://img/wechat.png").payeeName("亿家纺织").status("active").deleted(0)
                    .build();
            when(paymentQrcodeMapper.upsertActive(any(com.migao.admin.entity.TenantPaymentQrcode.class)))
                    .thenReturn(1);
            when(paymentQrcodeMapper.selectOne(any())).thenReturn(saved);

            mockMvc.perform(put("/api/admin/settings/payment-qrcodes/wechat")
                            .contentType("application/json")
                            .content("{\"imageUrl\":\"https://img/wechat.png\",\"payeeName\":\"亿家纺织\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.id").value("qr-1"))
                    .andExpect(jsonPath("$.data.paymentType").value("wechat"));

            // issue #7255：写面只允许**一条**原子 upsert —— 回退成「selectOne 判空 → insert / updateById」
            // 就是把并发下的 500 还回来（真库判据见 PaymentQrcodeAndRoleUniqueWriteRealDbTest）。
            verify(paymentQrcodeMapper).upsertActive(any(com.migao.admin.entity.TenantPaymentQrcode.class));
            verify(paymentQrcodeMapper, never()).insert(any(com.migao.admin.entity.TenantPaymentQrcode.class));
            verify(paymentQrcodeMapper, never()).updateById(any(com.migao.admin.entity.TenantPaymentQrcode.class));
        }

        @Test
        @DisplayName("C 端下单开闸开关落库（issue #9784 / #9786）")
        void persistsAiOrderingEnabled() throws Exception {
            TenantAiConfig existing = TenantAiConfig.builder()
                    .id("cfg-3")
                    .tenantId(1L)
                    .aiOrderingEnabled(false)
                    .build();
            when(tenantAiConfigMapper.selectOne(any())).thenReturn(existing);
            when(tenantAiConfigMapper.updateById(any(TenantAiConfig.class))).thenReturn(1);

            TenantAiConfig body = TenantAiConfig.builder()
                    .aiOrderingEnabled(true)
                    .build();

            mockMvc.perform(put("/api/admin/tenant/ai-config")
                            .contentType("application/json")
                            .content(objectMapper.writeValueAsString(body)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.aiOrderingEnabled").value(true));
        }

        /**
         * 类级元守卫（issue #9784）：`TenantAiConfig` 每加一个字段，`updateAiConfig` 就必须有对应落库分支。
         *
         * 为什么必须有它：`aiOrderingEnabled` 就是这样漏掉的 —— 实体有字段、接口能收，改前**没有**
         * `existing.setAiOrderingEnabled(...)` ⇒ 前端传了也不保存、关掉再打开会回弹，而**没有任何测试会红**
         * （实例判据只测当时关心的那两个字段）。本守卫按**实体反射**穷举，新增字段未接线即红。
         * 白名单只收「有意不在本端点落库」的字段，每项都带理由；不是放宽判据的出口。
         */
        @Test
        @DisplayName("类级守卫：TenantAiConfig 的每个字段在 updateAiConfig 里要么有落库分支、要么显式登记为不落库")
        void everyAiConfigFieldIsPersistedOrRegistered() throws Exception {
            java.util.Set<String> intentionallyNotPersisted = java.util.Set.of(
                    // 主键 / 租户 / 审计时间 / 软删：由框架与 mapping 维护，不由请求体覆盖
                    "id", "tenantId", "createdAt", "updatedAt", "deleted",
                    // 聚合字段：由别的写面维护（渠道接入 / 开闸试运行读数），本端点整份覆盖会抹掉历史
                    "channelConfigs", "orderingGateSessions", "orderingGateAiOrderRate", "orderingGateAiPaidRate");
            String source = java.nio.file.Files.readString(java.nio.file.Path.of(
                    "src/main/java/com/migao/admin/controller/SettingsController.java"));
            for (java.lang.reflect.Field field : TenantAiConfig.class.getDeclaredFields()) {
                if (java.lang.reflect.Modifier.isStatic(field.getModifiers())) {
                    continue;
                }
                String name = field.getName();
                if (intentionallyNotPersisted.contains(name)) {
                    continue;
                }
                String setter = "set" + Character.toUpperCase(name.charAt(0)) + name.substring(1);
                assertThat(source)
                        .as("字段 %s 在 updateAiConfig 里没有 existing.%s(...) 落库分支 ⇒ 前端传了也不会保存",
                                name, setter)
                        .contains("existing." + setter);
            }
        }

        @Test
        @DisplayName("PUT 非法类型 -> 400")
        void upsertRejectsInvalidType() throws Exception {
            mockMvc.perform(put("/api/admin/settings/payment-qrcodes/unionpay")
                            .contentType("application/json")
                            .content("{\"imageUrl\":\"https://img/x.png\"}"))
                    .andExpect(status().is4xxClientError());
        }
    }
}
