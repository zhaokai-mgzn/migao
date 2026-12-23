package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderRequest;
import com.migao.admin.dto.DocHeaderDtos.DocHeaderView;
import com.migao.admin.entity.Tenant;
import com.migao.admin.entity.TenantDocHeader;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.TenantDocHeaderMapper;
import com.migao.admin.mapper.TenantMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 单据抬头（V255，issue #10373）。
 *
 * <h3>三条不变量</h3>
 * <ol>
 *   <li><b>每个租户至少一条抬头</b>：首次读取（管理面 / 打印面）时若一条都没有，按 {@code tenants.name}
 *       惰性补齐一条默认抬头（单语句幂等，见 {@code TenantDocHeaderMapper#insertDefaultIfAbsent}）
 *       —— 老租户由 V255 回填，新租户不依赖注册路径另外接线。</li>
 *   <li><b>有且只有一条默认抬头</b>：设默认 = 先清同租户旧默认再置位（单事务 + 部分唯一索引兜底）；
 *       删除默认抬头时把剩余最早一条提升为默认；删最后一条 ⇒ 422（至少保留一条）。</li>
 *   <li><b>缺值不编值</b>：地址 / 电话为空存 NULL；企业名称必填（去空白后非空）。</li>
 * </ol>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DocHeaderService {

    static final int MAX_COMPANY_NAME_CHARS = 200;
    static final int MAX_ADDRESS_CHARS = 500;
    static final int MAX_PHONE_CHARS = 100;

    private final TenantDocHeaderMapper docHeaderMapper;
    private final TenantMapper tenantMapper;

    /** 管理面列表（system:manage） */
    public List<DocHeaderView> list(Long tenantId) {
        ensureDefault(tenantId);
        return read(tenantId);
    }

    /** 打印面列表（order:view）—— 与列表同源；打印预览默认选 isDefault 的那条 */
    public List<DocHeaderView> listForPrint(Long tenantId) {
        return list(tenantId);
    }

    @Transactional(rollbackFor = Exception.class)
    public DocHeaderView create(Long tenantId, DocHeaderRequest request) {
        Normalized normalized = normalize(request);
        boolean existing = docHeaderMapper.selectCount(activeQuery(tenantId)) > 0;
        // 第一条强制默认（不变量 2）；后续按请求，且设为默认时先清旧默认
        boolean makeDefault = !existing || Boolean.TRUE.equals(request.isDefault());
        if (makeDefault) {
            clearDefault(tenantId);
        }
        TenantDocHeader entity = TenantDocHeader.builder()
                .tenantId(tenantId)
                .companyName(normalized.companyName())
                .address(normalized.address())
                .phone(normalized.phone())
                .isDefault(makeDefault)
                .createdAt(OffsetDateTime.now())
                .updatedAt(OffsetDateTime.now())
                .deleted(0)
                .build();
        try {
            docHeaderMapper.insert(entity);
        } catch (DuplicateKeyException e) {
            // 并发创建第一条 / 并发设默认：部分唯一索引 uk_tenant_doc_headers_default 兜底撞键
            // ⇒ 转 422 让商家刷新重试（不把唯一冲突冒泡成 500）
            throw defaultConflict();
        }
        log.info("新增单据抬头: tenantId={} id={} isDefault={}", tenantId, entity.getId(), makeDefault);
        return toView(entity);
    }

    @Transactional(rollbackFor = Exception.class)
    public DocHeaderView update(Long tenantId, Long id, DocHeaderRequest request) {
        Normalized normalized = normalize(request);
        TenantDocHeader existing = requireActive(tenantId, id);
        boolean wasDefault = Boolean.TRUE.equals(existing.getIsDefault());
        boolean makeDefault = Boolean.TRUE.equals(request.isDefault());
        if (makeDefault && !wasDefault) {
            clearDefault(tenantId);
        }
        // 默认态只允许「改成默认」或保持不变；显式取消默认没有单独入口（要换就必须先指定另一条）
        boolean finalDefault = wasDefault || makeDefault;
        var wrapper = new LambdaUpdateWrapper<TenantDocHeader>()
                .eq(TenantDocHeader::getId, id)
                .eq(TenantDocHeader::getTenantId, tenantId)
                .eq(TenantDocHeader::getDeleted, 0)
                .set(TenantDocHeader::getCompanyName, normalized.companyName())
                .set(TenantDocHeader::getAddress, normalized.address())
                .set(TenantDocHeader::getPhone, normalized.phone())
                .set(TenantDocHeader::getIsDefault, finalDefault)
                .set(TenantDocHeader::getUpdatedAt, OffsetDateTime.now());
        try {
            docHeaderMapper.update(null, wrapper);
        } catch (DuplicateKeyException e) {
            throw defaultConflict();
        }
        existing.setCompanyName(normalized.companyName());
        existing.setAddress(normalized.address());
        existing.setPhone(normalized.phone());
        existing.setIsDefault(finalDefault);
        log.info("更新单据抬头: tenantId={} id={} isDefault={}", tenantId, id, finalDefault);
        return toView(existing);
    }

    @Transactional(rollbackFor = Exception.class)
    public void delete(Long tenantId, Long id) {
        TenantDocHeader existing = requireActive(tenantId, id);
        long activeCount = docHeaderMapper.selectCount(activeQuery(tenantId));
        if (activeCount <= 1) {
            throw BusinessException.validationError("至少保留一个单据抬头（删除会把打印抬头清空）");
        }
        boolean wasDefault = Boolean.TRUE.equals(existing.getIsDefault());
        var wrapper = new LambdaUpdateWrapper<TenantDocHeader>()
                .eq(TenantDocHeader::getId, id)
                .eq(TenantDocHeader::getTenantId, tenantId)
                .eq(TenantDocHeader::getDeleted, 0)
                .set(TenantDocHeader::getDeleted, 1)
                .set(TenantDocHeader::getIsDefault, false)
                .set(TenantDocHeader::getUpdatedAt, OffsetDateTime.now());
        docHeaderMapper.update(null, wrapper);
        if (wasDefault) {
            TenantDocHeader next = docHeaderMapper.selectOne(new LambdaQueryWrapper<TenantDocHeader>()
                    .eq(TenantDocHeader::getTenantId, tenantId)
                    .eq(TenantDocHeader::getDeleted, 0)
                    .orderByAsc(TenantDocHeader::getId)
                    .last("LIMIT 1"));
            if (next != null) {
                next.setIsDefault(true);
                next.setUpdatedAt(OffsetDateTime.now());
                try {
                    docHeaderMapper.updateById(next);
                } catch (DuplicateKeyException e) {
                    throw defaultConflict();
                }
            }
        }
        log.info("删除单据抬头: tenantId={} id={} promoteDefault={}", tenantId, id, wasDefault);
    }

    // ── 内部 ─────────────────────────────────────────────────────────────────

    private LambdaQueryWrapper<TenantDocHeader> activeQuery(Long tenantId) {
        return new LambdaQueryWrapper<TenantDocHeader>()
                .eq(TenantDocHeader::getTenantId, tenantId)
                .eq(TenantDocHeader::getDeleted, 0);
    }

    private void ensureDefault(Long tenantId) {
        if (tenantId == null) {
            throw new BusinessException("DOC_HEADER_TENANT_REQUIRED", "缺少租户上下文");
        }
        if (docHeaderMapper.selectCount(activeQuery(tenantId)) > 0) {
            return;
        }
        Tenant tenant = tenantMapper.selectById(tenantId);
        String name = tenant == null || tenant.getName() == null ? "" : tenant.getName().trim();
        if (name.isEmpty()) {
            // 没有可继承的企业名称 ⇒ 不编造一条抬头（宁缺勿滥）；管理面会显示空态让商家新增
            return;
        }
        docHeaderMapper.insertDefaultIfAbsent(tenantId, name);
    }

    private List<DocHeaderView> read(Long tenantId) {
        return docHeaderMapper.selectList(new LambdaQueryWrapper<TenantDocHeader>()
                        .eq(TenantDocHeader::getTenantId, tenantId)
                        .eq(TenantDocHeader::getDeleted, 0)
                        .orderByDesc(TenantDocHeader::getIsDefault)
                        .orderByAsc(TenantDocHeader::getId))
                .stream().map(this::toView).toList();
    }

    private void clearDefault(Long tenantId) {
        docHeaderMapper.update(null, new LambdaUpdateWrapper<TenantDocHeader>()
                .eq(TenantDocHeader::getTenantId, tenantId)
                .eq(TenantDocHeader::getDeleted, 0)
                .eq(TenantDocHeader::getIsDefault, true)
                .set(TenantDocHeader::getIsDefault, false)
                .set(TenantDocHeader::getUpdatedAt, OffsetDateTime.now()));
    }

    private TenantDocHeader requireActive(Long tenantId, Long id) {
        if (id == null) {
            throw BusinessException.notFound("单据抬头");
        }
        TenantDocHeader existing = docHeaderMapper.selectOne(new LambdaQueryWrapper<TenantDocHeader>()
                .eq(TenantDocHeader::getId, id)
                .eq(TenantDocHeader::getTenantId, tenantId)
                .eq(TenantDocHeader::getDeleted, 0)
                .last("LIMIT 1"));
        if (existing == null) {
            throw BusinessException.notFound("单据抬头");
        }
        return existing;
    }

    private Normalized normalize(DocHeaderRequest request) {
        if (request == null) {
            throw BusinessException.validationError("缺少单据抬头内容");
        }
        String companyName = trimToNull(request.companyName());
        if (companyName == null) {
            throw BusinessException.validationError("企业名称不能为空");
        }
        if (companyName.length() > MAX_COMPANY_NAME_CHARS) {
            throw BusinessException.validationError("企业名称不能超过 " + MAX_COMPANY_NAME_CHARS + " 个字符");
        }
        String address = trimToNull(request.address());
        if (address != null && address.length() > MAX_ADDRESS_CHARS) {
            throw BusinessException.validationError("地址不能超过 " + MAX_ADDRESS_CHARS + " 个字符");
        }
        String phone = trimToNull(request.phone());
        if (phone != null && phone.length() > MAX_PHONE_CHARS) {
            throw BusinessException.validationError("电话不能超过 " + MAX_PHONE_CHARS + " 个字符");
        }
        return new Normalized(companyName, address, phone);
    }

    private DocHeaderView toView(TenantDocHeader header) {
        return new DocHeaderView(
                header.getId(),
                header.getCompanyName(),
                header.getAddress(),
                header.getPhone(),
                Boolean.TRUE.equals(header.getIsDefault()));
    }

    private static BusinessException defaultConflict() {
        return BusinessException.validationError("默认抬头刚被其他操作修改，请刷新后重试");
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private record Normalized(String companyName, String address, String phone) {
    }
}
