package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.migao.admin.dto.PageResponse;
import com.migao.admin.dto.RemnantViews;
import com.migao.admin.entity.RawMaterialScrap;
import com.migao.admin.entity.StockBatch;
import com.migao.admin.mapper.RawMaterialScrapMapper;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/**
 * 报废原料台账（V264 / issue #10469）。
 *
 * <p>写面：订单终止时把「已裁剪（{@code order_items.material_consumed_at} 非空）且不可回补」
 * 的批次净消耗登记为报废原料（幂等，不改库存、不计价）。读面：余料台账页的「报废原料」列表。</p>
 */
@Service
@RequiredArgsConstructor
public class RawMaterialScrapService {

    private final RawMaterialScrapMapper scrapMapper;
    private final BusinessClock businessClock;

    /** 操作人显示名解析（issue #10742）；字段注入不扩构造签名，旧单测缺它时跳过解析。 */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private OperatorNameResolver operatorNameResolver;

    /**
     * 幂等登记一条报废原料：同一 (租户, 加工单, 订单行, 批次) 只保留一条。
     *
     * @return true = 本次新增；false = 已存在（幂等重放）或参数不完整/非正数（跳过）
     */
    @Transactional(rollbackFor = Exception.class)
    public boolean recordIfAbsent(Long tenantId, String orderNo, String processingOrderNo,
                                  String orderItemId, StockBatch batch, BigDecimal meters,
                                  String productName, String reason) {
        if (tenantId == null || batch == null || batch.getId() == null
                || !StringUtils.hasText(orderNo) || !StringUtils.hasText(processingOrderNo)
                || !StringUtils.hasText(orderItemId) || meters == null || meters.signum() <= 0) {
            return false;
        }
        RawMaterialScrap row = RawMaterialScrap.builder()
                .tenantId(tenantId)
                .sourceOrderNo(orderNo)
                .sourceProcessingOrderNo(processingOrderNo)
                .sourceOrderItemId(orderItemId)
                .batchId(batch.getId())
                .batchNo(batch.getBatchNo())
                .dyeLot(batch.getDyeLot())
                .productId(batch.getProductId())
                .productName(productName)
                .skuId(batch.getSkuId())
                .skuCode(batch.getSkuCode())
                .scrapMeters(meters)
                .scrapReason(StringUtils.hasText(reason) ? reason : "订单终止，已裁剪原料不可回库")
                .createdBy(StockLedgerService.resolveOperator())
                .createdAt(businessClock.nowOffset())
                .deleted(0)
                .build();
        return scrapMapper.insertIgnoreConflict(row) > 0;
    }

    /** 报废原料读面（余料台账页）：按租户、批次号、订单号过滤，最新在前。 */
    public PageResponse<RemnantViews.RawScrapLine> page(Long tenantId, String batchNo,
                                                        String orderNo, long page, long size) {
        LambdaQueryWrapper<RawMaterialScrap> wrapper = new LambdaQueryWrapper<RawMaterialScrap>()
                .eq(RawMaterialScrap::getTenantId, tenantId)
                .eq(StringUtils.hasText(batchNo), RawMaterialScrap::getBatchNo, batchNo)
                .eq(StringUtils.hasText(orderNo), RawMaterialScrap::getSourceOrderNo, orderNo)
                .orderByDesc(RawMaterialScrap::getId);
        Page<RawMaterialScrap> result = scrapMapper.selectPage(
                new Page<>(page < 1 ? 1 : page, size < 1 ? 20 : Math.min(size, 200)), wrapper);
        java.util.Map<String, String> names = operatorNameResolver == null ? java.util.Map.of()
                : operatorNameResolver.resolveAll(tenantId,
                        result.getRecords().stream().map(RawMaterialScrap::getCreatedBy).toList());
        List<RemnantViews.RawScrapLine> lines = new ArrayList<>(result.getRecords().size());
        for (RawMaterialScrap row : result.getRecords()) {
            String createdByName = row.getCreatedBy() == null ? null
                    : names.get(row.getCreatedBy().trim());
            lines.add(new RemnantViews.RawScrapLine(row.getId(), row.getSourceOrderNo(),
                    row.getSourceProcessingOrderNo(), row.getBatchNo(), row.getDyeLot(),
                    row.getProductId(), row.getProductName(), row.getSkuCode(),
                    row.getScrapMeters(), row.getScrapReason(), row.getCreatedBy(),
                    createdByName, row.getCreatedAt()));
        }
        return PageResponse.of(result.getTotal(), result.getCurrent(), result.getSize(), lines);
    }
}
