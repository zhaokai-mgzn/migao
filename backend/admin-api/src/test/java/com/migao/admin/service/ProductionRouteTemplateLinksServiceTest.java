// case_ids: PG-020, PG-039
package com.migao.admin.service;

import com.migao.admin.entity.ProcessingItem;
import com.migao.admin.entity.ProductionCraft;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionRouteTemplate;
import com.migao.admin.mapper.ProcessingItemMapper;
import com.migao.admin.mapper.ProductionCraftMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionRouteTemplateMapper;
import com.migao.admin.mapper.ProductionRouteTemplateLinksMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** P2b 路线模板结构化（V253，#10207）：主线名字→定义 ID、无序子表、未解析 fail-closed、craft_id 补填。 */
@ExtendWith(MockitoExtension.class)
@DisplayName("路线模板结构化 / craft_id 服务（P2b，#10207）")
class ProductionRouteTemplateLinksServiceTest {

    private static final Long TENANT = 1L;

    @Mock private ProductionRouteTemplateMapper templateMapper;
    @Mock private ProductionRouteTemplateLinksMapper structureMapper;
    @Mock private ProductionOperationDefinitionMapper definitionMapper;
    @Mock private ProcessingItemMapper processingItemMapper;
    @Mock private ProductionCraftMapper craftMapper;

    @InjectMocks private ProductionRouteTemplateLinksService service;

    @Test
    @DisplayName("sync：主线逐项映射定义 ID、positions 入子表；软删模板只清子行")
    void syncMapsMainlineAndPositionsToChildTables() {
        when(templateMapper.selectList(any())).thenReturn(List.of(
                template("rt-1", List.of("精裁", "三边"), List.of("布帘", "纱帘"), 0),
                template("rt-del", List.of("精裁"), List.of("布帘"), 1)));
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("def-jc", "精裁", 10), definition("def-sb", "三边", 20)));
        when(craftMapper.selectList(any())).thenReturn(List.of());
        when(processingItemMapper.selectList(any())).thenReturn(List.of());

        service.sync(TENANT);

        verify(structureMapper).deleteOperationsByRoute(TENANT, "rt-1");
        verify(structureMapper).deletePositionsByRoute(TENANT, "rt-1");
        verify(structureMapper).insertOperationIgnoreConflict(TENANT, "rt-1", "def-jc");
        verify(structureMapper).insertOperationIgnoreConflict(TENANT, "rt-1", "def-sb");
        verify(structureMapper).insertPositionIgnoreConflict(TENANT, "rt-1", "布帘");
        verify(structureMapper).insertPositionIgnoreConflict(TENANT, "rt-1", "纱帘");
        verify(structureMapper).deleteOperationsByRoute(TENANT, "rt-del");
        verify(structureMapper, never()).insertOperationIgnoreConflict(eq(TENANT), eq("rt-del"), any());
    }

    @Test
    @DisplayName("sync：主线含定义库找不到的工序 ⇒ 显式失败，不静默丢路线工序")
    void syncFailsOnUnresolvedOperation() {
        when(templateMapper.selectList(any())).thenReturn(List.of(
                template("rt-bad", List.of("不存在的工序"), List.of("布帘"), 0)));
        when(definitionMapper.selectList(any())).thenReturn(List.of());

        assertThatThrownBy(() -> service.sync(TENANT))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("路线模板结构化未解析");
        verify(structureMapper, never()).insertOperationIgnoreConflict(eq(TENANT), eq("rt-bad"), any());
    }

    @Test
    @DisplayName("activeTemplates：子表投影回 mainline/positions；显示序按定义 sortOrder/name")
    void activeTemplatesProjectsChildren() {
        ProductionRouteTemplate row = template("rt-1", List.of("旧占位"), List.of(), 0);
        when(templateMapper.selectList(any())).thenReturn(List.of(row));
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("def-jc", "精裁", 10), definition("def-sb", "三边", 20)));
        when(structureMapper.selectOperationIdsByRoute(TENANT, "rt-1")).thenReturn(List.of("def-sb", "def-jc"));
        when(structureMapper.selectPositionsByRoute(TENANT, "rt-1")).thenReturn(List.of("布帘", "纱帘"));

        List<ProductionRouteTemplate> templates = service.activeTemplates(TENANT);

        assertThat(templates).hasSize(1);
        assertThat(templates.get(0).getMainline()).isEqualTo(List.of("精裁", "三边"));
        assertThat(templates.get(0).getPositions()).isEqualTo(List.of("布帘", "纱帘"));
    }

    @Test
    @DisplayName("sync：新租户加工项 craft_hint 按已存在工艺词表补 craft_id；找不到保持 null")
    void syncFillsCraftIdOnlyWhenCraftExists() {
        when(templateMapper.selectList(any())).thenReturn(List.of());
        when(definitionMapper.selectList(any())).thenReturn(List.of());
        when(craftMapper.selectList(any())).thenReturn(List.of(
                ProductionCraft.builder().id("craft-dk").tenantId(TENANT).name("打孔").build()));
        ProcessingItem item = ProcessingItem.builder().id("pi-1").tenantId(TENANT)
                .name("打孔").craftHint("打孔").build();
        ProcessingItem unknown = ProcessingItem.builder().id("pi-2").tenantId(TENANT)
                .name("自定义").craftHint("不存在工艺").build();
        when(processingItemMapper.selectList(any())).thenReturn(List.of(item, unknown));

        service.sync(TENANT);

        assertThat(item.getCraftId()).isEqualTo("craft-dk");
        assertThat(unknown.getCraftId()).isNull();
        verify(processingItemMapper).updateById(item);
        verify(processingItemMapper, never()).updateById(unknown);
    }

    private static ProductionRouteTemplate template(String id, List<String> mainline, List<String> positions,
                                                     int deleted) {
        return ProductionRouteTemplate.builder()
                .id(id).tenantId(TENANT).name(id).mainline(mainline).positions(positions)
                .status("active").deleted(deleted).build();
    }

    private static ProductionOperationDefinition definition(String id, String name, int sortOrder) {
        return ProductionOperationDefinition.builder()
                .id(id).tenantId(TENANT).name(name).sortOrder(sortOrder).status("active").deleted(0).build();
    }
}
