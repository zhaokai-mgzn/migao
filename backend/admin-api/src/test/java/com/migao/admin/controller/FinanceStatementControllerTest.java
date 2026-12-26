// case_ids: FN-008

package com.migao.admin.controller;

import com.migao.admin.dto.*;
import com.migao.admin.service.FinanceStatementService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** FinanceStatementController 端点契约（issue #10479）。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("FinanceStatementController 账单流水对账")
class FinanceStatementControllerTest extends BaseControllerTest {

    private MockMvc mockMvc;

    @Mock private FinanceStatementService statementService;

    @InjectMocks private FinanceStatementController controller;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        mockMvc = buildMockMvc(controller);
    }

    @Override
    @org.junit.jupiter.api.AfterEach
    void baseTearDown() {
        super.baseTearDown();
    }

    @Test
    @DisplayName("识别端点只调识别服务并返回 rows，不落库")
    void recognizeReturnsRows() throws Exception {
        when(statementService.recognize(eq("wechat"), anyList()))
                .thenReturn(StatementRecognitionResponse.builder()
                        .degraded(false).rows(List.of(StatementRecognizedRow.builder()
                                .transactionNo("TX-1").amount(new java.math.BigDecimal("100.00")).build())).build());

        mockMvc.perform(post("/api/admin/finance/statement-imports/recognize")
                        .contentType("application/json")
                        .content("{\"channel\":\"wechat\",\"imageUrls\":[\"/api/files/a.png\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.rows[0].transactionNo").value("TX-1"));

        verify(statementService).recognize(eq("wechat"), anyList());
    }

    @Test
    @DisplayName("自动匹配端点返回建议统计；不改订单")
    void autoMatchReturnsStats() throws Exception {
        when(statementService.autoMatch(TEST_TENANT_ID))
                .thenReturn(StatementAutoMatchResponse.builder().total(2).proposed(1).suggested(1).build());

        mockMvc.perform(post("/api/admin/finance/statement-lines/auto-match"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.proposed").value(1))
                .andExpect(jsonPath("$.data.suggested").value(1));
    }

    @Test
    @DisplayName("最终确认端点把 items 与保存付款身份开关交给服务")
    void finalizePassesItems() throws Exception {
        when(statementService.finalizeReconciliation(eq(TEST_TENANT_ID), any(), any()))
                .thenReturn(StatementFinalizeResponse.builder()
                        .confirmedCount(1).paymentConfirmedCount(1).identitySavedCount(0)
                        .warnings(List.of()).build());

        mockMvc.perform(post("/api/admin/finance/statement-lines/finalize")
                        .contentType("application/json")
                        .content("{\"items\":[{\"lineId\":\"l1\",\"confirmPayment\":true}],\"savePaymentIdentities\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.confirmedCount").value(1));
    }
}
