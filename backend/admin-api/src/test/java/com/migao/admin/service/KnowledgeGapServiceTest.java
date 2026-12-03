package com.migao.admin.service;

// case_ids: MC-397

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.KnowledgeGap;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.KnowledgeGapMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.apache.ibatis.builder.MapperBuilderAssistant;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 知识缺口读面（issue #9523）：租户隔离 / 忽略留行 / 窗口与上限限幅。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("KnowledgeGapService 知识缺口读面")
class KnowledgeGapServiceTest {

    @InjectMocks
    private KnowledgeGapService service;

    @BeforeAll
    static void initLambdaCache() {
        // MyBatis-Plus 的 LambdaQueryWrapper 需要实体的 TableInfo（单测里没有 MyBatis 容器）
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), KnowledgeGap.class);
    }

    @Mock
    private KnowledgeGapMapper mapper;

    @BeforeEach
    void setUp() {
        TenantContext.setTenantId(7L);
    }

    @AfterEach
    void tearDown() {
        TenantContext.clear();
    }

    private KnowledgeGap gap(long id, long tenantId) {
        return KnowledgeGap.builder()
                .id(id).tenantId(tenantId).queryText("雪尼尔会起球吗")
                .hitCount(3).status(KnowledgeGapService.STATUS_OPEN).build();
    }

    @Test
    @DisplayName("列表：按租户读、只返回 open（窗口/上限由 wrapper 承担）")
    void listReturnsTenantScopedRows() {
        when(mapper.selectList(any())).thenReturn(List.of(gap(1L, 7L)));

        List<KnowledgeGap> rows = service.list(30, 50);

        assertThat(rows).hasSize(1);
        ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<KnowledgeGap>> captor =
                ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
        verify(mapper).selectList(captor.capture());
        String sql = captor.getValue().getSqlSegment();
        assertThat(sql).contains("tenant_id").contains("status").contains("LIMIT 50");
    }

    @Test
    @DisplayName("窗口与 limit 限幅：0 / 超限 ⇒ 30 / 50")
    void windowAndLimitAreClamped() {
        when(mapper.selectList(any())).thenReturn(List.of());

        service.list(0, 1000);

        ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.Wrapper<KnowledgeGap>> captor =
                ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.Wrapper.class);
        verify(mapper).selectList(captor.capture());
        assertThat(captor.getValue().getSqlSegment()).contains("LIMIT 50");
    }

    @Test
    @DisplayName("忽略：只改状态、不删除（留行可追溯）")
    void ignoreFlipsStatusWithoutDeleting() {
        KnowledgeGap ignored = gap(10L, 7L);
        ignored.setStatus(KnowledgeGapService.STATUS_IGNORED);
        when(mapper.selectById("10")).thenReturn(gap(10L, 7L), ignored);

        KnowledgeGap result = service.ignore("10");

        assertThat(result.getStatus()).isEqualTo(KnowledgeGapService.STATUS_IGNORED);
        verify(mapper).update(isNull(), any());
        verify(mapper, never()).deleteById((java.io.Serializable) any());
    }

    @Test
    @DisplayName("跨租户 / 不存在 ⇒ 404（不泄露别家缺口）")
    void crossTenantIsNotFound() {
        when(mapper.selectById("11")).thenReturn(gap(11L, 8L));
        assertThatThrownBy(() -> service.ignore("11")).isInstanceOf(BusinessException.class);

        when(mapper.selectById("12")).thenReturn(null);
        assertThatThrownBy(() -> service.ignore("12")).isInstanceOf(BusinessException.class);
    }

    @Test
    @DisplayName("无租户上下文 ⇒ 直接拒绝")
    void missingTenantIsRejected() {
        TenantContext.clear();
        assertThatThrownBy(() -> service.list(30, 50)).isInstanceOf(BusinessException.class);
    }
}
