// case_ids: OR-087, PG-020
package com.migao.admin.controller;

import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.service.OrderAddonRuleResolver;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class OrderAddonRuleControllerTest {

    @Mock private OrderAddonRuleResolver resolver;
    @InjectMocks private OrderAddonRuleController controller;

    @AfterEach
    void clearTenant() {
        TenantContext.clear();
    }

    @Test
    void calcRulesReturnsResolvedRulesForTenant() {
        TenantContext.setTenantId(7L);
        Map<String, Object> rule = Map.of("key", "接高布带", "type", "join_band");
        when(resolver.resolveCalcRules(eq(7L), org.mockito.ArgumentMatchers.anyMap()))
                .thenReturn(List.of(rule));

        ApiResponse<Map<String, Object>> response =
                controller.calcRules(List.of("接高布带"), List.of("新式绑带"));

        assertThat(response.isSuccess()).isTrue();
        assertThat(response.getData()).containsKey("rules");
        assertThat((List<?>) response.getData().get("rules")).hasSize(1);
    }
}
