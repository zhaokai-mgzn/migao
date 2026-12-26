// case_ids: FN-008

package com.migao.admin.controller;

import com.migao.admin.dto.CustomerPaymentIdentityRequest;
import com.migao.admin.dto.CustomerPaymentIdentityResponse;
import com.migao.admin.service.CustomerPaymentIdentityService;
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

/** CustomerPaymentIdentityController 端点契约（issue #10479）。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("CustomerPaymentIdentityController 客户付款身份")
class CustomerPaymentIdentityControllerTest extends BaseControllerTest {

    private MockMvc mockMvc;

    @Mock private CustomerPaymentIdentityService identityService;

    @InjectMocks private CustomerPaymentIdentityController controller;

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
    @DisplayName("列表只返回脱敏响应")
    void listReturnsMasked() throws Exception {
        when(identityService.list(TEST_TENANT_ID, "c1"))
                .thenReturn(List.of(CustomerPaymentIdentityResponse.builder()
                        .id("i1").payerName("王老板").accountTail("1234").build()));
        mockMvc.perform(get("/api/admin/customers/c1/payment-identities"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].accountTail").value("1234"));
    }

    @Test
    @DisplayName("新增把请求交给服务并返回尾号")
    void addReturnsTail() throws Exception {
        CustomerPaymentIdentityRequest request = new CustomerPaymentIdentityRequest();
        request.setChannel("bank");
        request.setPayerName("王老板");
        when(identityService.add(eq(TEST_TENANT_ID), eq("c1"), any(), any()))
                .thenReturn(CustomerPaymentIdentityResponse.builder()
                        .id("i1").payerName("王老板").accountTail("1234").build());
        mockMvc.perform(post("/api/admin/customers/c1/payment-identities")
                        .contentType("application/json")
                        .content("{\"channel\":\"bank\",\"payerName\":\"王老板\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accountTail").value("1234"));
    }

    @Test
    @DisplayName("删除按客户与身份 id 调用服务")
    void deleteCallsService() throws Exception {
        mockMvc.perform(delete("/api/admin/customers/c1/payment-identities/i1"))
                .andExpect(status().isOk());
        verify(identityService).delete(TEST_TENANT_ID, "c1", "i1");
    }
}
