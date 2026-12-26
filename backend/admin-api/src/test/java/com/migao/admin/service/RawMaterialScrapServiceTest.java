// case_ids: OR-085
package com.migao.admin.service;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.dto.RemnantViews;
import com.migao.admin.entity.RawMaterialScrap;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.mapper.RawMaterialScrapMapper;
import com.migao.admin.time.BusinessClock;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 报废原料台账（issue #10469）：幂等落账 + 余料台账页的只读列表。 */
@ExtendWith(MockitoExtension.class)
class RawMaterialScrapServiceTest {

    private static final Long TENANT = 1L;

    @Mock
    private RawMaterialScrapMapper scrapMapper;

    private RawMaterialScrapService service;

    @BeforeEach
    void setUp() {
        service = new RawMaterialScrapService(scrapMapper,
                new BusinessClock(Clock.fixed(Instant.parse("2026-12-24T02:00:00Z"), ZoneOffset.UTC)));
    }

    private StockBatch batch() {
        return StockBatch.builder().id(77L).tenantId(TENANT).batchNo("PC-1").productId("prod-1")
                .skuId(12L).skuCode("SKU-1").dyeLot("L1").build();
    }

    @Test
    @DisplayName("登记报废原料：落批次快照 + 原因 + 操作人；不碰库存/金额（零价值）")
    void recordWritesBatchSnapshotAndReason() {
        when(scrapMapper.insertIgnoreConflict(any())).thenReturn(1);

        boolean recorded = service.recordIfAbsent(TENANT, "ORD-1", "JG-1", "item-1",
                batch(), new BigDecimal("2.7"), "布艺遮光帘A", "订单终止，已裁剪原料不可回库");

        assertThat(recorded).isTrue();
        ArgumentCaptor<RawMaterialScrap> captor = ArgumentCaptor.forClass(RawMaterialScrap.class);
        verify(scrapMapper).insertIgnoreConflict(captor.capture());
        RawMaterialScrap row = captor.getValue();
        assertThat(row.getTenantId()).isEqualTo(TENANT);
        assertThat(row.getSourceOrderNo()).isEqualTo("ORD-1");
        assertThat(row.getSourceProcessingOrderNo()).isEqualTo("JG-1");
        assertThat(row.getSourceOrderItemId()).isEqualTo("item-1");
        assertThat(row.getBatchId()).isEqualTo(77L);
        assertThat(row.getBatchNo()).isEqualTo("PC-1");
        assertThat(row.getDyeLot()).isEqualTo("L1");
        assertThat(row.getProductName()).isEqualTo("布艺遮光帘A");
        assertThat(row.getScrapMeters()).isEqualByComparingTo("2.7");
        assertThat(row.getScrapReason()).isEqualTo("订单终止，已裁剪原料不可回库");
        assertThat(row.getCreatedAt()).isEqualTo(OffsetDateTime.parse("2026-12-24T02:00:00Z"));
    }

    @Test
    @DisplayName("幂等：唯一索引已存在 ⇒ mapper 返回 0 时按「已登记」处理，不抛异常")
    void recordIsIdempotentOnConflict() {
        when(scrapMapper.insertIgnoreConflict(any())).thenReturn(0);

        assertThat(service.recordIfAbsent(TENANT, "ORD-1", "JG-1", "item-1",
                batch(), new BigDecimal("2.7"), "布艺", "原因")).isFalse();
    }

    @Test
    @DisplayName("参数不全或数量非正 ⇒ 不登记（不造假报废原料）")
    void recordSkipsIncompleteOrNonPositive() {
        assertThat(service.recordIfAbsent(TENANT, "ORD-1", "JG-1", "item-1",
                batch(), BigDecimal.ZERO, null, null)).isFalse();
        assertThat(service.recordIfAbsent(TENANT, null, "JG-1", "item-1",
                batch(), BigDecimal.ONE, null, null)).isFalse();
        verify(scrapMapper, never()).insertIgnoreConflict(any());
    }

    @Test
    @DisplayName("余料台账页读面：按租户过滤并按 id 倒序，字段映射到 RawScrapLine")
    void pageMapsRowsAndFilters() {
        RawMaterialScrap row = RawMaterialScrap.builder().id(9L).tenantId(TENANT)
                .sourceOrderNo("ORD-1").sourceProcessingOrderNo("JG-1").batchNo("PC-1")
                .dyeLot("L1").productId("prod-1").productName("布艺").skuCode("SKU-1")
                .scrapMeters(new BigDecimal("2.7")).scrapReason("订单终止")
                .createdBy("system").createdAt(OffsetDateTime.parse("2026-12-24T02:00:00Z")).build();
        Page<RawMaterialScrap> result = new Page<>(2, 20);
        result.setRecords(List.of(row));
        result.setTotal(1);
        when(scrapMapper.selectPage(any(Page.class), any())).thenReturn(result);

        PageResponse<RemnantViews.RawScrapLine> page =
                service.page(TENANT, "PC-1", "ORD-1", 2, 20);

        assertThat(page.getTotal()).isEqualTo(1);
        assertThat(page.getItems()).hasSize(1);
        RemnantViews.RawScrapLine line = page.getItems().get(0);
        assertThat(line.id()).isEqualTo(9L);
        assertThat(line.sourceOrderNo()).isEqualTo("ORD-1");
        assertThat(line.sourceProcessingOrderNo()).isEqualTo("JG-1");
        assertThat(line.batchNo()).isEqualTo("PC-1");
        assertThat(line.scrapMeters()).isEqualByComparingTo("2.7");
        assertThat(line.productName()).isEqualTo("布艺");
    }
}
