// case_ids: MC-015
package com.migao.admin.service;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 管理端记忆读/删的 SQL 边界（issue #9725 F2）：租户谓词 + 用户谓词 + 可选 agent 维度。
 */
class MemoryAdminServiceTest {

    private final JdbcTemplate jdbcTemplate = mock(JdbcTemplate.class);
    private final MemoryAdminService service = newService();

    /** `ObjectProvider` 用 Mockito 替身（自己实现会撞 `Element access not supported`，需实现 stream()）。 */
    @SuppressWarnings("unchecked")
    private MemoryAdminService newService() {
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getObject()).thenReturn(jdbcTemplate);
        return new MemoryAdminService(provider);
    }

    @Test
    void list_filtersByTenantAndUser() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class)))
                .thenReturn(List.of(Map.of("id", "m1")));

        List<Map<String, Object>> rows = service.list(7L, "u1", null);

        assertThat(rows).hasSize(1);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbcTemplate).query(sql.capture(), any(RowMapper.class), eq(7L), eq("u1"));
        assertThat(sql.getValue())
                .contains("tenant_id = ?", "user_id = ?")
                .doesNotContain("agent_type = ?")
                .contains("LIMIT " + MemoryAdminService.MAX_ROWS);
    }

    @Test
    void list_filtersByAgentTypeWhenGiven() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class)))
                .thenReturn(List.of());

        service.list(7L, "u1", "xiaobu");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbcTemplate).query(sql.capture(), any(RowMapper.class), eq(7L), eq("u1"), eq("xiaobu"));
        assertThat(sql.getValue()).contains("agent_type = ?");
    }

    @Test
    void stats_aggregatesTotalByAgentAndTopKeys() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(7L)))
                .thenReturn(List.of(Map.of("agentType", "xiaobu", "count", 5L),
                        Map.of("agentType", "mibao", "count", 2L)))
                .thenReturn(List.of(Map.of("agentType", "xiaobu", "key", "curtain_style", "count", 3L)));

        Map<String, Object> stats = service.stats(7L);

        assertThat(stats.get("total")).isEqualTo(7L);
        assertThat((List<?>) stats.get("byAgentType")).hasSize(2);
        assertThat((List<?>) stats.get("topKeys")).hasSize(1);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbcTemplate, org.mockito.Mockito.times(2)).query(sql.capture(), any(RowMapper.class), eq(7L));
        assertThat(sql.getAllValues()).allMatch(q -> q.contains("tenant_id = ?"));
        assertThat(sql.getAllValues().get(0)).contains("GROUP BY agent_type");
        assertThat(sql.getAllValues().get(1)).contains("LIMIT 10");
    }

    @Test
    void delete_isTenantScoped() {
        when(jdbcTemplate.update(anyString(), eq("m1"), eq(7L))).thenReturn(1);

        assertThat(service.delete(7L, "m1")).isTrue();

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbcTemplate).update(sql.capture(), eq("m1"), eq(7L));
        assertThat(sql.getValue()).contains("tenant_id = ?");
    }

    @Test
    void delete_returnsFalseWhenNothingMatched() {
        when(jdbcTemplate.update(anyString(), eq("ghost"), eq(7L))).thenReturn(0);

        assertThat(service.delete(7L, "ghost")).isFalse();
    }
}
