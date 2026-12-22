// case_ids: PG-072, PG-096, HR-002, HR-001, UI-091, MC-158
package com.migao.admin.controller;

import com.migao.admin.config.GlobalExceptionHandler;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.entity.User;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.ProductionOperationQueryService;
import com.migao.admin.service.WorkerAdminService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Method;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 工人档案管理端点（issue #4869）：`POST/GET /api/admin/workers`。
 *
 * <p><b>为什么不改 `POST /api/admin/users`</b>：那条路径强制 phone 非空、会走岗位/权限快照与
 * `user_roles` 关联 —— 工人**不是员工**（无菜单权限、无登录用户名、不进后台），
 * 把它塞进员工语义只会污染两侧。本单新开一条**语义明确**的路径，权限码复用 `employee:manage`
 * （不新增权限码：新增要迁移 + 全租户回填，属过度建设）。</p>
 *
 * <p><b>安全面</b>：本类断言新入口落在 `/api/admin/**` 面内且每个处理器都带 `@RequirePermission`
 * —— 即**同一道**既有门禁（`ADMIN_API_REJECTED_ROLES` 含 `worker`）覆盖它，不新造第二套判定。
 * 门禁级判据在 {@code AdminApiWorkerRoleGateTest} / {@code SecurityConfigTest}（worker 角色 ⇒ 403）。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("AdminWorkerController（#4869）：建工人档案 / 列工人档案 / 权限注解")
class AdminWorkerControllerTest {

    private MockMvc mockMvc;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Mock
    private WorkerAdminService workerAdminService;
    /** 逻辑工序目录（issue #7749）：工人档案「工序」下拉的选项来源。 */
    @Mock
    private ProductionOperationQueryService productionOperationQueryService;

    @InjectMocks
    private AdminWorkerController adminWorkerController;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.standaloneSetup(adminWorkerController)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
        TenantContext.setTenantId(1L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    private static User worker(String id, String workerNo, String name) {
        return User.builder().id(id).tenantId(1L).workerNo(workerNo).nickname(name)
                .role("worker").status("active").createdAt(OffsetDateTime.now()).build();
    }

    /** 带工人端页面收窄（issue #6788）的档案：库里存的是**原样 JSON 文本**（见 {@code User#workerPages}）。 */
    private static User workerWithPages(String storedJson) {
        return User.builder().id("w-1").tenantId(1L).workerNo("W-1001").nickname("张三")
                .role("worker").status("active").createdAt(OffsetDateTime.now())
                .workerPages(storedJson).build();
    }

    @Test
    @DisplayName("建号：工号 + 姓名 + PIN ⇒ 200，且响应体**不含任何口令字段**")
    void createWorkerReturnsRedactedPayload() throws Exception {
        // 控制器调的是**带页面收窄**的那个重载（issue #6788）⇒ 必须按 4 参签名打桩
        // （只桩 3 参重载 ⇒ Mockito 返回 null ⇒ 500 —— 那正是「mock 掉了真行为」的经典坑）
        // issue #8337：建号多了「岗位」参数 ⇒ 6 参重载（仍按「别只桩少参数重载」的口径打桩）
        when(workerAdminService.createWorker(
                eq("W-1001"), eq("张三"), eq("246810"), any(), any(), any()))
                .thenReturn(worker("w-1", "W-1001", "张三"));

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(
                                Map.of("workerNo", "W-1001", "name", "张三", "pin", "246810"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value("w-1"))
                .andExpect(jsonPath("$.data.workerNo").value("W-1001"))
                .andExpect(jsonPath("$.data.name").value("张三"))
                .andExpect(jsonPath("$.data.role").value("worker"))
                .andExpect(jsonPath("$.data.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.data.password").doesNotExist());

        verify(workerAdminService).createWorker("W-1001", "张三", "246810", null, null, null);
    }

    @Test
    @DisplayName("设工人端菜单（#6788）：PUT /{id}/pages ⇒ 200 + 回显 workerPages，且带 employee:manage")
    void updateWorkerPagesEndpointReturnsTheRestriction() throws Exception {
        when(workerAdminService.updateWorkerPages(eq("w-1"), any()))
                .thenReturn(workerWithPages("[\"report\",\"cut_calc\"]"));

        mockMvc.perform(put("/api/admin/workers/w-1/pages")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerPages\":[\"report\",\"cut_calc\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.workerPages[0]").value("report"))
                .andExpect(jsonPath("$.data.workerPages[1]").value("cut_calc"));
        // 请求体原样透传给服务层（控制器不自己过滤 / 不改写要校验的东西）
        verify(workerAdminService).updateWorkerPages(eq("w-1"), eq(List.of("report", "cut_calc")));

        assertThat(AdminWorkerController.class
                .getDeclaredMethod("updateWorkerPages", String.class, Map.class)
                .getAnnotation(RequirePermission.class).value())
                .as("与建号 / 重置 PIN 同档写权限（不新增权限码）")
                .isEqualTo("employee:manage");
    }

    @Test
    @DisplayName("⑦ #8337 建号带岗位：POST 的 workerPosition 原样进服务层，响应回显岗位")
    void createWorkerPassesThePositionThrough() throws Exception {
        User created = worker("w-2", "W-2005", "王建国");
        created.setPosition("裁剪");
        created.setWorkerPages("[\"report\",\"piecework\"]");
        when(workerAdminService.createWorker(
                eq("W-2005"), eq("王建国"), eq("246810"), isNull(), isNull(), eq("裁剪")))
                .thenReturn(created);

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "workerNo", "W-2005", "name", "王建国", "pin", "246810",
                                "workerPosition", "裁剪"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.workerPosition").value("裁剪"))
                .andExpect(jsonPath("$.data.workerPages[0]").value("report"))
                .andExpect(jsonPath("$.data.workerPages[1]").value("piecework"));
    }

    @Test
    @DisplayName("⑦ #8337 改岗位：PUT /{id}/position ⇒ 200 + 回显岗位与新菜单；权限 employee:manage")
    void updateWorkerPositionReturnsTheDerivedMenu() throws Exception {
        User moved = worker("w-1", "W-1001", "张三");
        moved.setPosition("仓管");
        moved.setWorkerPages("[\"inbound\",\"reprint\",\"stock\"]");
        when(workerAdminService.updateWorkerPosition(eq("w-1"), any())).thenReturn(moved);

        mockMvc.perform(put("/api/admin/workers/w-1/position")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerPosition\":\"仓管\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.workerPosition").value("仓管"))
                .andExpect(jsonPath("$.data.workerPages[0]").value("inbound"))
                .andExpect(jsonPath("$.data.workerPages[2]").value("stock"));

        verify(workerAdminService).updateWorkerPosition("w-1", "仓管");
        assertThat(AdminWorkerController.class
                .getDeclaredMethod("updateWorkerPosition", String.class, Map.class)
                .getAnnotation(RequirePermission.class).value())
                .as("与建号 / 页面收窄同档写权限（不新增权限码）")
                .isEqualTo("employee:manage");
    }

    @Test
    @DisplayName("#7749 工序目录：GET /operations ⇒ 200 + 逻辑工序（与绑定写面同一份归并口径）")
    void workerOperationCatalogIsServed() throws Exception {
        when(productionOperationQueryService.logicalOperations(1L)).thenReturn(Map.of(
                "total", 1,
                "operations", List.of(Map.of("name", "韩褶", "group", "车位", "variants", 2))));

        mockMvc.perform(get("/api/admin/workers/operations"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.operations[0].name").value("韩褶"))
                .andExpect(jsonPath("$.data.operations[0].variants").value(2));
    }

    @Test
    @DisplayName("#7749/#9822 绑定工序（旧单值 payload）：PUT /{id}/operation ⇒ 200 + 回显；权限 employee:manage")
    void updateWorkerOperationReturnsTheBinding() throws Exception {
        User bound = worker("w-1", "W-1001", "张三");
        bound.setWorkerOperations("[\"韩褶\"]");
        when(workerAdminService.updateWorkerOperation(eq("w-1"), any())).thenReturn(bound);

        mockMvc.perform(put("/api/admin/workers/w-1/operation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerOperation\":\"韩褶\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.workerOperation").value("韩褶"))
                .andExpect(jsonPath("$.data.workerOperations[0]").value("韩褶"))
                .andExpect(jsonPath("$.data.workerOperations.length()").value(1));

        // 旧单值照样只走**一套**归一/校验（原样交给服务层，由它包成单元素数组）
        verify(workerAdminService).updateWorkerOperation("w-1", "韩褶");
        assertThat(AdminWorkerController.class
                .getDeclaredMethod("updateWorkerOperation", String.class, Map.class)
                .getAnnotation(RequirePermission.class).value())
                .as("与建号 / 页面收窄同档写权限（不新增权限码）")
                .isEqualTo("employee:manage");
    }

    @Test
    @DisplayName("#9822 绑定多道工序（新 payload）：PUT /{id}/operation ⇒ 数组原样进服务层 + 回显多道")
    void updateWorkerOperationsReturnsTheWholeSet() throws Exception {
        User bound = worker("w-1", "W-1001", "张三");
        bound.setWorkerOperations("[\"韩褶\",\"打孔\"]");
        when(workerAdminService.updateWorkerOperation(eq("w-1"), any())).thenReturn(bound);

        mockMvc.perform(put("/api/admin/workers/w-1/operation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerOperations\":[\"韩褶\",\"打孔\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.workerOperations[0]").value("韩褶"))
                .andExpect(jsonPath("$.data.workerOperations[1]").value("打孔"))
                .andExpect(jsonPath("$.data.workerOperations.length()").value(2))
                .andExpect(jsonPath("$.data.workerOperation").doesNotExist());

        verify(workerAdminService).updateWorkerOperation("w-1", java.util.List.of("韩褶", "打孔"));
    }

    @Test
    @DisplayName("#9822 建号带多道工序：POST 的 workerOperations 原样进服务层 + 响应回显多道")
    void createWorkerPassesTheOperationSetThrough() throws Exception {
        User created = worker("w-3", "W-1003", "赵六");
        created.setWorkerOperations("[\"韩褶\",\"打孔\"]");
        when(workerAdminService.createWorker(eq("W-1003"), eq("赵六"), eq("135791"),
                isNull(), any(), isNull())).thenReturn(created);

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerNo\":\"W-1003\",\"name\":\"赵六\",\"pin\":\"135791\","
                                + "\"workerOperations\":[\"韩褶\",\"打孔\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.workerOperations[0]").value("韩褶"))
                .andExpect(jsonPath("$.data.workerOperations[1]").value("打孔"));

        verify(workerAdminService).createWorker("W-1003", "赵六", "135791", null,
                java.util.List.of("韩褶", "打孔"), null);
    }

    @Test
    @DisplayName("重复工号 ⇒ 409 + error.code=CONFLICT + 文案含工号（**不是 500**）")
    void duplicateWorkerNoReturnsConflictNotServerError() throws Exception {
        when(workerAdminService.createWorker(any(), any(), any(), any(), any(), any()))
                .thenThrow(BusinessException.conflict("工号已被占用：W-1001（本企业内工号必须唯一）",
                        "换一个工号，或先在列表里找到这位工人并启用其档案"));

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(
                                Map.of("workerNo", "W-1001", "name", "李四", "pin", "135791"))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value(org.hamcrest.Matchers.containsString("W-1001")));
    }

    @Test
    @DisplayName("字段缺失 ⇒ 422（服务端校验是唯一真值源，控制器不吞异常、不 500）")
    void missingFieldsReturnValidationError() throws Exception {
        when(workerAdminService.createWorker(any(), any(), any(), any(), any(), any()))
                .thenThrow(BusinessException.validationError("工号不能为空"));

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    @DisplayName("非字符串入参（如 workerNo 传数字）⇒ 422 而不是 500（不把 ClassCastException 抛给用户）")
    void nonStringFieldReturnsValidationError() throws Exception {
        when(workerAdminService.createWorker(any(), any(), any(), any(), any(), any()))
                .thenThrow(BusinessException.validationError("工号不能为空"));

        mockMvc.perform(post("/api/admin/workers")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workerNo\":1001,\"name\":\"张三\",\"pin\":\"246810\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    @DisplayName("列表 ⇒ 200 + items/total（工人档案独立列表，不混进员工列表）")
    void listWorkersReturnsPagedPayload() throws Exception {
        when(workerAdminService.listWorkers(anyLong(), anyLong(), any(), any()))
                .thenReturn(PageResponse.of(1L, 1L, 10L, List.of(worker("w-1", "W-1001", "张三"))));

        mockMvc.perform(get("/api/admin/workers").param("page", "1").param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.items[0].workerNo").value("W-1001"))
                .andExpect(jsonPath("$.data.items[0].name").value("张三"))
                .andExpect(jsonPath("$.data.items[0].passwordHash").doesNotExist());
    }

    @Test
    @DisplayName("新入口被同一道门禁覆盖：类级映射在 /api/admin/** 面内 + 每个处理器都带 @RequirePermission")
    void endpointsSitInsideTheGuardedAdminSurface() {
        RequestMapping classMapping = AdminWorkerController.class.getAnnotation(RequestMapping.class);
        assertThat(classMapping).isNotNull();
        assertThat(classMapping.value()).isNotEmpty();
        assertThat(classMapping.value())
                .as("必须落在 /api/admin/** 面内 —— 否则绕过既有门禁（ADMIN_API_REJECTED_ROLES 含 worker）")
                .allMatch(path -> path.startsWith("/api/admin/"));

        int handlers = 0;
        for (Method method : AdminWorkerController.class.getDeclaredMethods()) {
            boolean isHandler = method.isAnnotationPresent(GetMapping.class)
                    || method.isAnnotationPresent(PostMapping.class)
                    || method.isAnnotationPresent(PutMapping.class)
                    || method.isAnnotationPresent(DeleteMapping.class);
            if (!isHandler) {
                continue;
            }
            handlers++;
            RequirePermission permission = method.getAnnotation(RequirePermission.class);
            assertThat(permission)
                    .as("端点 " + method.getName() + " 必须声明 @RequirePermission（无注解 = 无细粒度闸门）")
                    .isNotNull();
            assertThat(permission.value())
                    .as("端点 " + method.getName() + " 的权限码不得为空")
                    .isNotBlank();
        }
        assertThat(handlers)
                .as("建号 + 列表 + 重置 PIN + 设工人端菜单（#6788）+ 工序目录/绑定工序（#7749）"
                        + "+ 设岗位（#8337）+ 改姓名（#9911）八个端点是本面交付面，缺一即红")
                .isEqualTo(8);
    }

    @Test
    @DisplayName("权限码复用既有员工域码（employee:manage / employee:view），不新增权限码")
    void permissionCodesReuseEmployeeDomain() throws Exception {
        RequestMapping classMapping = AdminWorkerController.class.getAnnotation(RequestMapping.class);
        assertThat(classMapping.value()).contains("/api/admin/workers");

        Method create = AdminWorkerController.class.getDeclaredMethod("createWorker", Map.class);
        Method list = AdminWorkerController.class.getDeclaredMethod("listWorkers", long.class, long.class,
                String.class, String.class);
        assertThat(create.getAnnotation(RequirePermission.class).value()).isEqualTo("employee:manage");
        assertThat(list.getAnnotation(RequirePermission.class).value()).isEqualTo("employee:view");

        // 重置 PIN 与建号**同档写权限**（issue #6432）：只读角色（仅 employee:view）不得拿到重置口
        Method resetPin = AdminWorkerController.class.getDeclaredMethod("resetPin", String.class, Map.class);
        assertThat(resetPin.getAnnotation(RequirePermission.class).value()).isEqualTo("employee:manage");
    }

    @Test
    @DisplayName("重置 PIN ⇒ 200，响应体**只有新 PIN**（无 passwordHash / 无 password）；省略 pin ⇒ 服务端随机")
    void resetPinReturnsOnlyTheNewPin() throws Exception {
        when(workerAdminService.resetPin("w-1", "246810")).thenReturn("246810");
        when(workerAdminService.resetPin("w-1", null)).thenReturn("654321");

        mockMvc.perform(put("/api/admin/workers/w-1/pin")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("pin", "246810"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.pin").value("246810"))
                .andExpect(jsonPath("$.data.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.data.password").doesNotExist());

        // 空 body ⇒ pin 缺省 ⇒ 由服务端随机生成（页面不自造一套 PIN 规则）
        mockMvc.perform(put("/api/admin/workers/w-1/pin")
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.pin").value("654321"));

        verify(workerAdminService).resetPin("w-1", null);
    }

    @Test
    @DisplayName("重置 PIN 的目标不是工人档案 ⇒ 404（fail-closed 透传到 HTTP，不是 200 假成功）")
    void resetPinOnNonWorkerTargetReturnsNotFound() throws Exception {
        when(workerAdminService.resetPin(any(), any()))
                .thenThrow(BusinessException.notFound("工人档案", "请在「工人档案」列表里按工号找到这位工人"));

        mockMvc.perform(put("/api/admin/workers/emp-1/pin")
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

}
