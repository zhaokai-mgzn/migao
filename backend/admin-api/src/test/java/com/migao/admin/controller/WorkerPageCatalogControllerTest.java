package com.migao.admin.controller;

// case_ids: PG-072, PG-065, BM-056, HR-001, HR-002, MC-158

import com.migao.admin.security.RequirePermission;
import com.migao.admin.worker.WorkerPages;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 工人端页面目录端点测试（issue #6828）：{@code GET /api/admin/worker-pages}。
 *
 * <p>它替代的是随企业级页面开关一起退场的 {@code GET /api/admin/worker-page-config}：
 * 商家面配置**逐人菜单**时的选项来源（页键 + 人话名）仍由服务端给。</p>
 *
 * <p>判据（每条都能红）：</p>
 * <ol>
 *   <li>回**闭词表全部页**（逐值 = {@code WorkerPages.defaultPages()}）+ 逐键人话名 ——
 *       前端因此不需要维护第二份会漂的页面清单；</li>
 *   <li>读面挂 {@code production:view}（与工人档案读面同码）；</li>
 *   <li><b>只读</b>：本面没有写方法（页面开放范围由每位工人档案上的收窄决定）。</li>
 * </ol>
 */
@DisplayName("WorkerPageCatalogController 工人端页面目录（issue #6828）")
class WorkerPageCatalogControllerTest extends BaseControllerTest {

    private static final String URL = "/api/admin/worker-pages";

    private MockMvc mockMvc() {
        return buildMockMvc(new WorkerPageCatalogController());
    }

    @Test
    @DisplayName("回全部页键 + 逐键人话名（页键与人话名的唯一真值 = WorkerPages）")
    void returnsTheWholeClosedVocabularyWithLabels() throws Exception {
        mockMvc().perform(get(URL))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.pages.length()").value(WorkerPages.ALL.size()))
                .andExpect(jsonPath("$.data.pages[0]").value("report"))
                // issue #6767：`piecework`（我的计件，含金额）在闭词表里排第 2
                .andExpect(jsonPath("$.data.pages[1]").value("piecework"))
                .andExpect(jsonPath("$.data.pages[2]").value("order"))
                .andExpect(jsonPath("$.data.pages[3]").value("cut_calc"))
                .andExpect(jsonPath("$.data.pages[4]").value("shipment"))
                // issue #7814：`to_ship`（待出库单）与 `shipment`（拍照发货）是**两个能力**，排在其后
                .andExpect(jsonPath("$.data.pages[5]").value("to_ship"))
                // issue #8104：`stock`（库存修正）默认开（操作工具，与 shipment 同档）
                .andExpect(jsonPath("$.data.pages[6]").value("stock"))
                // issue #8337：`inbound` / `reprint`（拍照入库 / 补打入库标签）进闭词表 + 默认集合
                .andExpect(jsonPath("$.data.pages[7]").value("inbound"))
                .andExpect(jsonPath("$.data.pages[8]").value("reprint"))
                // issue #7162：质检在闭词表里、但**不在默认集合**（逐人开；同时是服务端写准入）
                .andExpect(jsonPath("$.data.pages[9]").value("inspect"))
                .andExpect(jsonPath("$.data.pages[10]").value("rework"))
                // issue #8337：岗位 → 默认菜单（配置面下拉的唯一来源；前端不另抄一份映射）
                .andExpect(jsonPath("$.data.positions.length()").value(WorkerPages.positions().size()))
                .andExpect(jsonPath("$.data.positions[3]").value("发货"))
                .andExpect(jsonPath("$.data.position_labels.仓管").exists())
                .andExpect(jsonPath("$.data.position_defaults.仓管[0]").value("inbound"))
                .andExpect(jsonPath("$.data.position_defaults.仓管[1]").value("reprint"))
                .andExpect(jsonPath("$.data.position_defaults.仓管[2]").value("stock"))
                .andExpect(jsonPath("$.data.position_defaults.裁剪[0]").value("report"))
                .andExpect(jsonPath("$.data.position_defaults.裁剪[1]").value("piecework"))
                // 2026-12-15 去掉「每工人最多 3 项」上限：目录不再下发 max_pages_per_worker
                .andExpect(jsonPath("$.data.max_pages_per_worker").doesNotExist())
                // 默认集合里必须有这两个新键（只加键不加默认 = 存量「未收窄」工人升级即丢入口）
                .andExpect(jsonPath("$.data.default_pages").value(
                        org.hamcrest.Matchers.hasItems("inbound", "reprint")))
                .andExpect(jsonPath("$.data.default_pages.length()").value(WorkerPages.defaultPages().size()))
                .andExpect(jsonPath("$.data.default_pages").value(
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.hasItem("inspect"))))
                .andExpect(jsonPath("$.data.optional_pages[0]").value("inspect"))
                .andExpect(jsonPath("$.data.labels.report").value(WorkerPages.labels().get("report")))
                .andExpect(jsonPath("$.data.labels.shipment").value(WorkerPages.labels().get("shipment")))
                // issue #7814：商家后台「设置工人端菜单」里必须能看到「待出库单」这一项
                // （目录端点漏了它 ⇒ 面板里根本没有勾选项 ⇒ 用户报的那个形态）
                .andExpect(jsonPath("$.data.labels.to_ship").value("待出库单"))
                // issue #8104：商家后台「设置工人端菜单」里必须能看到「库存修正」这一项
                .andExpect(jsonPath("$.data.labels.stock").value("库存修正"));
    }

    @Test
    @DisplayName("读面挂生产域读码 production:view（与工人档案读面同码）")
    void readFaceCarriesProductionViewCode() {
        RequirePermission code = WorkerPageCatalogController.class.getAnnotation(RequirePermission.class);
        assertThat(code).isNotNull();
        assertThat(code.value()).isEqualTo("production:view");
        assertThat(WorkerPageCatalogController.class.getAnnotation(
                org.springframework.web.bind.annotation.RequestMapping.class).value())
                .containsExactly("/api/admin/worker-pages");
    }

    @Test
    @DisplayName("🔴 只读：本面不得有写方法（页面开放范围由工人档案上的收窄决定，不在这里写）")
    void catalogIsReadOnly() throws Exception {
        for (java.lang.reflect.Method method : WorkerPageCatalogController.class.getDeclaredMethods()) {
            assertThat(method.getAnnotations())
                    .as("目录端点只读（issue #6828）：%s 不得是写面", method.getName())
                    .noneMatch(a -> a instanceof org.springframework.web.bind.annotation.PutMapping
                            || a instanceof org.springframework.web.bind.annotation.PostMapping
                            || a instanceof org.springframework.web.bind.annotation.DeleteMapping
                            || a instanceof org.springframework.web.bind.annotation.PatchMapping);
        }
        // 端到端复核：PUT 该路径不存在（405 / 404 皆可 —— 只要不是 2xx）
        assertThat(mockMvc().perform(put(URL)).andReturn().getResponse().getStatus())
                .isGreaterThanOrEqualTo(400);
    }
}
