// case_ids: ST-001, ST-003
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderRequest;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderView;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.TenantDocHeader;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantDocHeaderMapper;
import com.migao.admin.mapper.TenantMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 单据抬头服务（V255，issue #10373）：
 * 至少一条（惰性补齐）、有且只有一条默认、地址/电话缺值不编值、删最后一条 422。
 */
@DisplayName("DocHeaderService 单据抬头（V255，issue #10373）")
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class DocHeaderServiceTest {

    private static final Long TENANT = 1L;

    @BeforeAll
    static void initLambdaCache() {
        // LambdaQueryWrapper / LambdaUpdateWrapper 的列名解析需要实体元数据（单测没有 MyBatis 容器）
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), TenantDocHeader.class);
    }

    @Mock
    private TenantDocHeaderMapper docHeaderMapper;

    @Mock
    private TenantMapper tenantMapper;

    @InjectMocks
    private DocHeaderService service;

    @BeforeEach
    void setUp() {
        doAnswer(invocation -> {
            TenantDocHeader header = invocation.getArgument(0);
            if (header.getId() == null) {
                header.setId(100L);
            }
            return 1;
        }).when(docHeaderMapper).insert(any(TenantDocHeader.class));
    }

    @Test
    void create_firstHeader_isForcedDefaultAndTrimsText() {
        when(docHeaderMapper.selectCount(any())).thenReturn(0L);

        DocHeaderView view = service.create(TENANT,
                new DocHeaderRequest("  门店 A  ", "  杭州市西湖区  ", "  13800138000  ", false));

        ArgumentCaptor<TenantDocHeader> captor = ArgumentCaptor.forClass(TenantDocHeader.class);
        verify(docHeaderMapper).insert(captor.capture());
        TenantDocHeader inserted = captor.getValue();
        assertThat(inserted.getTenantId()).isEqualTo(TENANT);
        assertThat(inserted.getCompanyName()).isEqualTo("门店 A");
        assertThat(inserted.getAddress()).isEqualTo("杭州市西湖区");
        assertThat(inserted.getPhone()).isEqualTo("13800138000");
        assertThat(inserted.getIsDefault()).isTrue();
        assertThat(view.isDefault()).isTrue();
    }

    @Test
    void create_secondHeaderNotDefault_keepsExistingDefault() {
        when(docHeaderMapper.selectCount(any())).thenReturn(1L);

        DocHeaderView view = service.create(TENANT, new DocHeaderRequest("门店 B", "", " ", null));

        ArgumentCaptor<TenantDocHeader> captor = ArgumentCaptor.forClass(TenantDocHeader.class);
        verify(docHeaderMapper).insert(captor.capture());
        assertThat(captor.getValue().getIsDefault()).isFalse();
        assertThat(captor.getValue().getAddress()).isNull();
        assertThat(captor.getValue().getPhone()).isNull();
        // 没有改成默认 ⇒ 不触发「清旧默认」的 update
        verify(docHeaderMapper, never()).update(any(), any());
        assertThat(view.isDefault()).isFalse();
    }

    @Test
    void create_secondHeaderAsDefault_clearsOldDefaultFirst() {
        when(docHeaderMapper.selectCount(any())).thenReturn(1L);

        service.create(TENANT, new DocHeaderRequest("门店 B", null, null, true));

        verify(docHeaderMapper, times(1)).update(any(), any());
        ArgumentCaptor<TenantDocHeader> captor = ArgumentCaptor.forClass(TenantDocHeader.class);
        verify(docHeaderMapper).insert(captor.capture());
        assertThat(captor.getValue().getIsDefault()).isTrue();
    }

    @Test
    void create_blankCompanyName_rejected422() {
        BusinessException error = assertError(() ->
                service.create(TENANT, new DocHeaderRequest("   ", "杭州", "138", null)));

        assertThat(error.getCode()).isEqualTo("VALIDATION_ERROR");
        assertThat(error.getHttpStatus()).isEqualTo(422);
        verify(docHeaderMapper, never()).insert(any(TenantDocHeader.class));
    }

    @Test
    void update_setDefault_makesItDefaultAndKeepsFields() {
        TenantDocHeader existing = header(9L, false, "旧店");
        when(docHeaderMapper.selectOne(any())).thenReturn(existing);

        DocHeaderView view = service.update(TENANT, 9L,
                new DocHeaderRequest("新店", "新地址", "0571-1", true));

        assertThat(view.isDefault()).isTrue();
        assertThat(view.companyName()).isEqualTo("新店");
        // clearDefault + 更新本身 = 两次 update
        verify(docHeaderMapper, times(2)).update(any(), any());
    }

    @Test
    void update_defaultHeader_cannotBeSilentlyUnset() {
        TenantDocHeader existing = header(9L, true, "默认店");
        when(docHeaderMapper.selectOne(any())).thenReturn(existing);

        DocHeaderView view = service.update(TENANT, 9L,
                new DocHeaderRequest("默认店", null, null, false));

        // 没有「取消默认」的单独入口：false / null 都保持默认（要换必须显式指定另一条为默认）
        assertThat(view.isDefault()).isTrue();
    }

    @Test
    void update_missingHeader_404() {
        when(docHeaderMapper.selectOne(any())).thenReturn(null);

        BusinessException error = assertError(() ->
                service.update(TENANT, 404L, new DocHeaderRequest("门店", null, null, null)));

        assertThat(error.getHttpStatus()).isEqualTo(404);
    }

    @Test
    void delete_lastHeader_rejected422() {
        when(docHeaderMapper.selectOne(any())).thenReturn(header(9L, true, "默认店"));
        when(docHeaderMapper.selectCount(any())).thenReturn(1L);

        BusinessException error = assertError(() -> service.delete(TENANT, 9L));

        assertThat(error.getHttpStatus()).isEqualTo(422);
        assertThat(error.getMessage()).contains("至少保留一个单据抬头");
        verify(docHeaderMapper, never()).update(any(), any());
    }

    @Test
    void delete_defaultHeader_promotesOldestRemaining() {
        TenantDocHeader doomed = header(9L, true, "默认店");
        TenantDocHeader next = header(2L, false, "第二家店");
        when(docHeaderMapper.selectOne(any())).thenReturn(doomed, next);
        when(docHeaderMapper.selectCount(any())).thenReturn(2L);

        service.delete(TENANT, 9L);

        verify(docHeaderMapper).update(any(), any());
        verify(docHeaderMapper).updateById(next);
        assertThat(next.getIsDefault()).isTrue();
    }

    @Test
    void delete_nonDefault_doesNotPromote() {
        when(docHeaderMapper.selectOne(any())).thenReturn(header(3L, false, "分店"));
        when(docHeaderMapper.selectCount(any())).thenReturn(2L);

        service.delete(TENANT, 3L);

        verify(docHeaderMapper).update(any(), any());
        verify(docHeaderMapper, never()).updateById(any(TenantDocHeader.class));
    }

    @Test
    void list_lazilySeedsDefaultFromTenantNameWhenEmpty() {
        Tenant tenant = new Tenant();
        tenant.setId(TENANT);
        tenant.setName("  米高布艺  ");
        when(docHeaderMapper.selectCount(any())).thenReturn(0L);
        when(tenantMapper.selectById(TENANT)).thenReturn(tenant);
        when(docHeaderMapper.selectList(any())).thenReturn(List.of(header(1L, true, "米高布艺")));

        List<DocHeaderView> list = service.list(TENANT);

        verify(docHeaderMapper).insertDefaultIfAbsent(TENANT, "米高布艺");
        assertThat(list).hasSize(1);
        assertThat(list.get(0).isDefault()).isTrue();
    }

    @Test
    void list_doesNotSeedWhenHeadersExist() {
        when(docHeaderMapper.selectCount(any())).thenReturn(2L);
        when(docHeaderMapper.selectList(any())).thenReturn(List.of(
                header(1L, true, "默认店"), header(2L, false, "分店")));

        service.listForPrint(TENANT);

        verify(docHeaderMapper, never()).insertDefaultIfAbsent(any(), any());
        verify(tenantMapper, never()).selectById(any());
    }

    private static TenantDocHeader header(Long id, boolean isDefault, String name) {
        return TenantDocHeader.builder()
                .id(id).tenantId(TENANT).companyName(name).isDefault(isDefault).deleted(0).build();
    }

    private static BusinessException assertError(Runnable action) {
        Throwable thrown = catchThrowable(action::run);
        assertThat(thrown).isInstanceOf(BusinessException.class);
        return (BusinessException) thrown;
    }
}
