// case_ids: MIG-008

package com.migao.admin.service;

import com.migao.admin.dto.MappingSuggestion;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/**
 * AI 映射客户端契约（issue #8295 / #9761）：失败返回 null，不阻断迁移；成功按字段解析；
 * 三类资源各走各的内部端点（路径错 = 库存/订单拿到客户映射的静默错配）。
 */
class MigrationAiClientTest {

    private RestTemplate restTemplate;
    private MockRestServiceServer server;
    private MigrationAiClient client;

    @BeforeEach
    void setUp() {
        restTemplate = new RestTemplate();
        server = MockRestServiceServer.bindTo(restTemplate).build();
        client = new MigrationAiClient(restTemplate);
        ReflectionTestUtils.setField(client, "baseUrl", "http://ai.test");
        ReflectionTestUtils.setField(client, "serviceToken", "svc-token");
    }

    @Test
    void parsesMappingsAndDegradedFlag() {
        server.expect(requestTo("http://ai.test/api/internal/migration/customer-mapping"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("""
                        {"success":true,"data":{"mappings":[
                          {"source_index":0,"source_header":"购货单位","target_field":"displayName",
                           "confidence":0.95,"reason":"购货单位是客户名称"},
                          {"source_index":1,"source_header":"联系方式","target_field":"phone",
                           "confidence":0.8,"reason":"联系方式"}
                        ],"degraded":false,"message":""}}
                        """, MediaType.APPLICATION_JSON));

        MigrationAiClient.Result result = client.suggest(
                MigrationResource.CUSTOMER,
                List.of("购货单位", "联系方式"), List.of(List.of("张三", "13800138000")),
                CustomerImportFields.ALL);

        assertThat(result).isNotNull();
        assertThat(result.degraded()).isFalse();
        assertThat(result.suggestions()).extracting(MappingSuggestion::targetField)
                .containsExactly("displayName", "phone");
        assertThat(result.suggestions().get(0).sourceIndex()).isZero();
        server.verify();
    }

    @Test
    void serverErrorReturnsNull() {
        server.expect(requestTo("http://ai.test/api/internal/migration/customer-mapping"))
                .andRespond(withServerError());

        MigrationAiClient.Result result = client.suggest(
                MigrationResource.CUSTOMER,
                List.of("客户名称"), List.of(List.of("张三")), CustomerImportFields.ALL);

        assertThat(result).isNull();
    }

    @Test
    void inventoryUsesInventoryEndpoint() {
        server.expect(requestTo("http://ai.test/api/internal/migration/inventory-mapping"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("""
                        {"success":true,"data":{"mappings":[
                          {"source_index":0,"source_header":"货品编码","target_field":"skuCode",
                           "confidence":0.95,"reason":"货号"},
                          {"source_index":1,"source_header":"库存数量","target_field":"quantity",
                           "confidence":0.9,"reason":"数量"}
                        ],"degraded":false,"message":""}}
                        """, MediaType.APPLICATION_JSON));

        MigrationAiClient.Result result = client.suggest(
                MigrationResource.INVENTORY, List.of("货品编码", "库存数量"),
                List.of(List.of("SKU-1", "12.5")), InventoryImportFields.ALL);

        assertThat(result).isNotNull();
        assertThat(result.suggestions()).extracting(MappingSuggestion::targetField)
                .containsExactly("skuCode", "quantity");
        server.verify();
    }

    @Test
    void orderUsesOrderEndpoint() {
        server.expect(requestTo("http://ai.test/api/internal/migration/order-mapping"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("""
                        {"success":true,"data":{"mappings":[
                          {"source_index":0,"source_header":"单据编号","target_field":"externalOrderNo",
                           "confidence":0.95,"reason":"旧订单号"}
                        ],"degraded":false,"message":""}}
                        """, MediaType.APPLICATION_JSON));

        MigrationAiClient.Result result = client.suggest(
                MigrationResource.ORDER, List.of("单据编号"),
                List.of(List.of("SO-1")), OrderImportFields.ALL);

        assertThat(result).isNotNull();
        assertThat(result.suggestions()).extracting(MappingSuggestion::targetField)
                .containsExactly("externalOrderNo");
        server.verify();
    }

    @Test
    void successFalseReturnsNull() {
        server.expect(requestTo("http://ai.test/api/internal/migration/customer-mapping"))
                .andRespond(withSuccess("{\"success\":false}", MediaType.APPLICATION_JSON));

        assertThat(client.suggest(MigrationResource.CUSTOMER,
                List.of("客户名称"), List.of(List.of("张三")),
                CustomerImportFields.ALL)).isNull();
    }
}
