// case_ids: PG-020, PG-039
package com.migao.admin.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.migao.admin.entity.ProductionOperation;
import com.migao.admin.entity.ProductionOperationDefinition;
import com.migao.admin.entity.ProductionOperationDefinitionVersion;
import com.migao.admin.entity.ProductionOperationPosition;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.ProductionOperationDefinitionMapper;
import com.migao.admin.mapper.ProductionOperationDefinitionVersionMapper;
import com.migao.admin.mapper.ProductionOperationMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 工序定义真值源读 / 写面（V249，#10181）。
 *
 * <p>守三件本轮最容易回退的事：① 一行 = 一道逻辑工序，未定价保持 NULL（不折 0）；
 * ② 改价只写定义 + 版本，不动实例快照；③ 删除定义时同步旧变体表，残留价目行失去载体。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ProductionOperationDefinitionService 定义真值源")
class ProductionOperationDefinitionServiceTest {

    private static final Long TENANT = 1L;

    @Mock
    private ProductionOperationDefinitionMapper definitionMapper;
    @Mock
    private ProductionOperationDefinitionVersionMapper versionMapper;
    @Mock
    private ProductionOperationMapper legacyOperationMapper;
    @Mock
    private ProductionOperationCommandService legacyCommandService;
    @Mock
    private ProductionOperationQueryService queryService;

    @BeforeEach
    void setUp() {
        // LambdaQueryWrapper 的 lambda 解析需要实体元数据；与既有测试同一份最小初始化。
        MybatisConfiguration configuration = new MybatisConfiguration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(configuration, ""),
                ProductionOperationDefinition.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(configuration, ""),
                ProductionOperationDefinitionVersion.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(configuration, ""),
                ProductionOperation.class);
    }

    private ProductionOperationDefinitionService service() {
        return new ProductionOperationDefinitionService(definitionMapper, versionMapper,
                legacyOperationMapper, legacyCommandService, queryService);
    }

    private ProductionOperationDefinition definition(String id, String name, String price) {
        return ProductionOperationDefinition.builder()
                .id(id).tenantId(TENANT).name(name).groupName("裁剪").unit("米")
                .scope("position").unitPrice(price == null ? null : new BigDecimal(price))
                .isStartMarker(false).sortOrder(0).status("active").source("占位待确认")
                .createdAt(java.time.OffsetDateTime.now()).updatedAt(java.time.OffsetDateTime.now())
                .deleted(0).build();
    }

    private ProductionOperation legacy(String id, String name, String position, String price) {
        return ProductionOperation.builder()
                .id(id).tenantId(TENANT).name(name).groupName("裁剪").position(position)
                .unit("米").unitPrice(price == null ? null : new BigDecimal(price))
                .isMustFinish(false).isStartMarker(false).sortOrder(0).status("active")
                .deleted(0).build();
    }

    private ProductionOperationPosition priceRow(String name, String position, String price, boolean applicable) {
        return ProductionOperationPosition.builder().tenantId(TENANT).logicalName(name).position(position)
                .unitPrice(price == null ? null : new BigDecimal(price)).applicable(applicable)
                .status("active").deleted(0).build();
    }

    @Test
    @DisplayName("价目投影：一行一道工序；id = 定义 id；未定价保持 NULL")
    void operationPositionsProjectsDefinitionsAndPreservesNullPrice() {
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("d1", "精裁", "0.40"),
                definition("d2", "配料", null)));

        List<Map<String, Object>> rows = service().operationPositions(TENANT);

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0)).containsEntry("operation", "精裁")
                .containsEntry("id", "d1").containsEntry("unit_price", new BigDecimal("0.40"))
                .containsEntry("is_must_finish", false);
        assertThat(rows.get(1)).containsEntry("operation", "配料")
                .containsEntry("id", "d2").containsEntry("variant_operation_id", "d2")
                .containsEntry("position", "通用").containsEntry("unit_price", null);
        assertThat(rows.get(1)).containsEntry("unit_price", null)
                .doesNotContainValue(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("目录：同一逻辑工序一行；未定价不折 0；不读旧矩阵")
    void catalogHasOneRowPerDefinitionAndKeepsNull() {
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("d1", "精裁", "0.40"),
                definition("d2", "配料", null)));

        Map<String, Object> catalog = service().catalog(TENANT, true);

        assertThat(catalog.get("total")).isEqualTo(2);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> ops = (List<Map<String, Object>>) ((List<Map<String, Object>>) catalog.get("groups"))
                .get(0).get("operations");
        assertThat(ops).extracting(op -> op.get("name")).containsExactly("精裁", "配料");
        assertThat(ops.get(1).get("unit_price")).isNull();
        verify(legacyOperationMapper, never()).selectList(any());
    }


    @Test
    @DisplayName("实例化价行适配：定义价 -> 旧位置形态（NULL 保留）；不读旧矩阵")
    void priceRowsAdaptDefinitionsAndKeepNull() {
        when(definitionMapper.selectList(any())).thenReturn(List.of(
                definition("d1", "精裁", "0.40"),
                definition("d2", "配料", null)));

        List<ProductionOperationPosition> rows = service().priceRows(TENANT);

        assertThat(rows).hasSize(2);
        assertThat(rows).extracting(ProductionOperationPosition::getLogicalName)
                .containsExactlyInAnyOrder("精裁", "配料");
        assertThat(rows.stream().filter(r -> "配料".equals(r.getLogicalName())).findFirst().orElseThrow()
                .getUnitPrice()).isNull();
        assertThat(rows.stream().filter(r -> "精裁".equals(r.getLogicalName())).findFirst().orElseThrow()
                .getPosition()).isEqualTo("通用");
        verify(legacyOperationMapper, never()).selectList(any());
    }

    @Test
    @DisplayName("改价：写定义 + 追加版本 + 同步旧镜像；同价不记版本")
    void updatePriceWritesDefinitionAndVersionButNotInstances() {
        ProductionOperationDefinition def = definition("d1", "精裁", "0.40");
        when(definitionMapper.selectById("d1")).thenReturn(def);
        when(legacyOperationMapper.selectList(any())).thenReturn(List.of(
                legacy("op-bu", "精裁-布", "布帘", "0.40")));
        when(definitionMapper.update(any(), any())).thenReturn(1);
        when(legacyOperationMapper.update(any(), any())).thenReturn(1);
        when(versionMapper.insert(any(ProductionOperationDefinitionVersion.class))).thenReturn(1);

        Map<String, Object> view = service().updatePrice("d1", Map.of("unit_price", "0.50"), TENANT);

        assertThat(view.get("unit_price")).isEqualTo(new BigDecimal("0.50"));
        ArgumentCaptor<ProductionOperationDefinitionVersion> version =
                ArgumentCaptor.forClass(ProductionOperationDefinitionVersion.class);
        verify(versionMapper).insert(version.capture());
        assertThat(version.getValue().getOperationId()).isEqualTo("d1");
        assertThat(version.getValue().getUnitPrice()).isEqualByComparingTo("0.50");
        verify(legacyOperationMapper).update(any(), any());
        verify(legacyCommandService, never()).update(any(), any(), any());
    }

    @Test
    @DisplayName("改回未定价：定义价 NULL，不回落 0；旧列 NOT NULL 不被写 0")
    void updatePriceToNullDoesNotCoolToZero() {
        ProductionOperationDefinition def = definition("d1", "精裁", "0.50");
        when(definitionMapper.selectById("d1")).thenReturn(def);
        when(definitionMapper.update(any(), any())).thenReturn(1);
        when(versionMapper.insert(any(ProductionOperationDefinitionVersion.class))).thenReturn(1);
        Map<String, Object> body = new HashMap<>();
        body.put("unit_price", null);

        Map<String, Object> view = service().updatePrice("d1", body, TENANT);

        assertThat(view.get("unit_price")).isNull();
        verify(versionMapper).insert(any(ProductionOperationDefinitionVersion.class));
        verify(legacyOperationMapper, never()).update(any(), any());
    }

    @Test
    @DisplayName("改价写入词表外键 ⇒ 422 且不写库")
    void updatePriceRejectsUnknownKeysBeforeWrite() {
        when(definitionMapper.selectById("d1")).thenReturn(definition("d1", "精裁", "0.40"));

        assertThatThrownBy(() -> service().updatePrice("d1", Map.of("applicable", true), TENANT))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("校验");
        verify(definitionMapper, never()).update(any(), any());
        verify(versionMapper, never()).insert(any(ProductionOperationDefinitionVersion.class));
    }

    @Test
    @DisplayName("补价行 / 清理残留行入口在新模型显式拒绝，不静默写回旧矩阵")
    void legacyPriceRowEndpointsAreExplicitlyRejected() {
        assertThatThrownBy(() -> service().createPriceRow(Map.of("logical_name", "配料"), TENANT))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service().deletePriceRow("old-row", TENANT))
                .isInstanceOf(BusinessException.class);
        verify(legacyCommandService, never()).create(any(), any());
    }

    @Test
    @DisplayName("删除定义：逐个旧变体走一键删除（保留护栏/规则/矩阵清理），最后软删定义")
    void deleteCascadesLegacyVariantsThenDefinition() {
        ProductionOperationDefinition def = definition("d1", "精裁", "0.40");
        when(definitionMapper.selectById("d1")).thenReturn(def);
        when(legacyOperationMapper.selectList(any())).thenReturn(List.of(
                legacy("op-bu", "精裁-布", "布帘", "0.40"),
                legacy("op-sha", "精裁-纱", "纱帘", "0.40")));
        Map<String, Object> one = Map.of("detached_positions", 1, "deleted_positions", 2,
                "deleted_rules", 1);
        when(legacyCommandService.deleteDetaching("op-bu", TENANT)).thenReturn(one);
        when(legacyCommandService.deleteDetaching("op-sha", TENANT)).thenReturn(one);
        when(definitionMapper.update(any(), any())).thenReturn(1);

        Map<String, Object> result = service().delete("d1", TENANT, true);

        verify(legacyCommandService, times(2)).deleteDetaching(any(), eq(TENANT));
        verify(definitionMapper).update(any(), any());
        assertThat(result.get("detached_positions")).isEqualTo(2);
        assertThat(result.get("deleted_positions")).isEqualTo(4);
        assertThat(result.get("deleted_rules")).isEqualTo(2);
        assertThat(result.get("id")).isEqualTo("d1");
    }

    @Test
    @DisplayName("ensureDefinitions：旧变体按逻辑名归并、价沿用 collapseToLogical（未定价保持 NULL）")
    void ensureDefinitionsMergesLegacyVariantsAndKeepsUnpriced() {
        when(legacyOperationMapper.selectList(any())).thenReturn(List.of(
                legacy("op-bu", "精裁-布", "布帘", "9.99"),
                legacy("op-sha", "精裁-纱", "纱帘", "9.99"),
                legacy("op-c" , "配料", null, "0.00")));
        when(definitionMapper.selectList(any())).thenReturn(List.of());
        when(queryService.operationPositions(TENANT)).thenReturn(List.of(
                priceRow("精裁", "布帘", "0.40", true),
                priceRow("精裁", "纱帘", "0.50", true),
                priceRow("配料", "通用", null, true)));
        when(definitionMapper.insert(any(ProductionOperationDefinition.class))).thenReturn(1);
        when(versionMapper.insert(any(ProductionOperationDefinitionVersion.class))).thenReturn(1);

        int inserted = service().ensureDefinitions(TENANT);

        assertThat(inserted).isEqualTo(2);
        ArgumentCaptor<ProductionOperationDefinition> defs =
                ArgumentCaptor.forClass(ProductionOperationDefinition.class);
        verify(definitionMapper, times(2)).insert(defs.capture());
        assertThat(defs.getAllValues()).extracting(ProductionOperationDefinition::getName)
                .containsExactlyInAnyOrder("精裁", "配料");
        ProductionOperationDefinition jingcai = defs.getAllValues().stream()
                .filter(d -> "精裁".equals(d.getName())).findFirst().orElseThrow();
        ProductionOperationDefinition peiliao = defs.getAllValues().stream()
                .filter(d -> "配料".equals(d.getName())).findFirst().orElseThrow();
        assertThat(jingcai.getUnitPrice()).isEqualByComparingTo("0.40");
        assertThat(jingcai.getStatus()).isEqualTo("active");
        assertThat(peiliao.getUnitPrice()).isNull();
        assertThat(defs.getAllValues()).extracting(ProductionOperationDefinition::getDeleted)
                .containsOnly(0);
    }

    @Test
    @DisplayName("新增定义重复名 ⇒ 409 且不调用旧写面")
    void createRejectsDuplicateDefinitionBeforeLegacyWrite() {
        when(definitionMapper.selectOne(any())).thenReturn(definition("d1", "精裁", "0.40"));

        assertThatThrownBy(() -> service().create(Map.of("name", "精裁", "unit_price", "0.40"), TENANT))
                .isInstanceOf(BusinessException.class);
        verify(legacyCommandService, never()).create(any(), any());
    }
}
