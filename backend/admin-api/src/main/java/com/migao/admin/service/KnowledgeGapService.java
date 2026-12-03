package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.entity.KnowledgeGap;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.KnowledgeGapMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 知识缺口读面（issue #9523）。
 *
 * <p>只做三件事：按被问次数倒序列出「未忽略 + 窗口内最近被问」的缺口；忽略一条；租户隔离。
 * **写面不在这里** —— 缺口由 ai-agent 在 `knowledge_search` 未命中时旁路写入，
 * 原因是只有那一层能拿到「本次检索真的没命中」这个事实。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class KnowledgeGapService {

    public static final String STATUS_OPEN = "open";
    public static final String STATUS_IGNORED = "ignored";
    public static final int DEFAULT_DAYS = 30;
    public static final int MAX_DAYS = 365;
    public static final int DEFAULT_LIMIT = 50;
    public static final int MAX_LIMIT = 200;

    private final KnowledgeGapMapper knowledgeGapMapper;

    /** 待补知识清单：窗口内出现过、未被忽略，按被问次数倒序。 */
    public List<KnowledgeGap> list(int days, int limit) {
        Long tenantId = requireTenant();
        int window = (days < 1 || days > MAX_DAYS) ? DEFAULT_DAYS : days;
        int size = (limit < 1 || limit > MAX_LIMIT) ? DEFAULT_LIMIT : limit;
        LambdaQueryWrapper<KnowledgeGap> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(KnowledgeGap::getTenantId, tenantId)
                .eq(KnowledgeGap::getStatus, STATUS_OPEN)
                .ge(KnowledgeGap::getLastSeenAt, OffsetDateTime.now().minusDays(window))
                .orderByDesc(KnowledgeGap::getHitCount)
                .orderByDesc(KnowledgeGap::getLastSeenAt)
                .last("LIMIT " + size);
        return knowledgeGapMapper.selectList(wrapper);
    }

    /** 忽略：不删除（保留可追溯），只从清单里拿掉。跨租户 / 不存在一律 404。 */
    public KnowledgeGap ignore(String id) {
        Long tenantId = requireTenant();
        KnowledgeGap gap = knowledgeGapMapper.selectById(id);
        if (gap == null || !tenantId.equals(gap.getTenantId())) {
            throw BusinessException.notFound("知识缺口");
        }
        if (!STATUS_IGNORED.equals(gap.getStatus())) {
            knowledgeGapMapper.update(null, new LambdaUpdateWrapper<KnowledgeGap>()
                    .eq(KnowledgeGap::getId, id)
                    .eq(KnowledgeGap::getTenantId, tenantId)
                    .set(KnowledgeGap::getStatus, STATUS_IGNORED));
        }
        // 回读一次：返回体必须反映**已忽略**（不在内存里手改状态 —— 那是第二份写面，
        // 且会被状态写面元守卫按「写点」收走；这里只读）
        KnowledgeGap updated = knowledgeGapMapper.selectById(id);
        return updated != null ? updated : gap;
    }

    private Long requireTenant() {
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null) {
            throw BusinessException.tenantInvalid();
        }
        return tenantId;
    }
}
