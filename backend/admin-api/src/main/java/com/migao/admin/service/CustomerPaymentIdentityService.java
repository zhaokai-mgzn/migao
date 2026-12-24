package com.migao.admin.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.dto.CustomerPaymentIdentityRequest;
import com.migao.admin.dto.CustomerPaymentIdentityResponse;
import com.migao.admin.entity.CustomerPaymentIdentity;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.CustomerPaymentIdentityMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.time.BusinessClock;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 客户付款身份（issue #10479）。
 *
 * <p>一个客户可有多条付款身份（渠道 + 付款名 + 账号指纹），匹配时按账号指纹 60 / 归一化名称 35
 * 作为强信号。账号明文不落库；账号唯一性由迁移的部分唯一索引兜底。</p>
 */
@Service
@RequiredArgsConstructor
public class CustomerPaymentIdentityService {

    private final CustomerPaymentIdentityMapper identityMapper;
    private final CustomerProfileMapper customerProfileMapper;
    private final BusinessClock businessClock;

    public List<CustomerPaymentIdentityResponse> list(Long tenantId, String customerId) {
        requireCustomer(tenantId, customerId);
        return listEntities(tenantId, customerId).stream().map(this::toResponse).toList();
    }

    public List<CustomerPaymentIdentity> listEntities(Long tenantId, String customerId) {
        return identityMapper.selectList(new LambdaQueryWrapper<CustomerPaymentIdentity>()
                .eq(CustomerPaymentIdentity::getTenantId, tenantId)
                .eq(CustomerPaymentIdentity::getCustomerId, customerId)
                .orderByDesc(CustomerPaymentIdentity::getCreatedAt));
    }

    @Transactional(rollbackFor = Exception.class)
    public CustomerPaymentIdentityResponse add(Long tenantId, String customerId,
                                               CustomerPaymentIdentityRequest request, String operator) {
        requireCustomer(tenantId, customerId);
        String channel = StatementSupport.normalizeChannel(request.getChannel());
        if (channel == null || !StatementSupport.IDENTITY_CHANNELS.contains(channel)) {
            throw BusinessException.validationError("付款渠道不支持");
        }
        String payerName = request.getPayerName() == null ? "" : request.getPayerName().trim();
        if (payerName.isEmpty()) {
            throw BusinessException.validationError("请填写付款名称");
        }
        String normalizedName = StatementSupport.normalizeName(payerName);
        if (normalizedName.isEmpty()) {
            throw BusinessException.validationError("付款名称无效");
        }
        String accountHash = StatementSupport.hashAccount(request.getPayerAccount());
        String accountTail = StatementSupport.accountTail(request.getPayerAccount());
        if (accountHash != null) {
            CustomerPaymentIdentity existing = identityMapper.selectOne(new LambdaQueryWrapper<CustomerPaymentIdentity>()
                    .eq(CustomerPaymentIdentity::getTenantId, tenantId)
                    .eq(CustomerPaymentIdentity::getChannel, channel)
                    .eq(CustomerPaymentIdentity::getAccountHash, accountHash)
                    .last("LIMIT 1"));
            if (existing != null) {
                throw BusinessException.validationError(existing.getCustomerId().equals(customerId)
                        ? "该付款账号已登记在此客户下"
                        : "该付款账号已绑定其他客户，不能重复绑定");
            }
        }
        OffsetDateTime now = businessClock.nowOffset();
        CustomerPaymentIdentity entity = CustomerPaymentIdentity.builder()
                .tenantId(tenantId)
                .customerId(customerId)
                .channel(channel)
                .payerName(payerName)
                .normalizedName(normalizedName)
                .accountHash(accountHash)
                .accountTail(accountTail)
                .note(request.getNote())
                .source(CustomerPaymentIdentity.SOURCE_MANUAL)
                .createdBy(operator)
                .createdAt(now)
                .updatedAt(now)
                .build();
        try {
            identityMapper.insert(entity);
        } catch (DuplicateKeyException e) {
            throw BusinessException.validationError("该付款账号已绑定其他客户，不能重复绑定");
        }
        return toResponse(entity);
    }

    @Transactional(rollbackFor = Exception.class)
    public void delete(Long tenantId, String customerId, String identityId) {
        CustomerPaymentIdentity entity = identityMapper.selectOne(new LambdaQueryWrapper<CustomerPaymentIdentity>()
                .eq(CustomerPaymentIdentity::getId, identityId)
                .eq(CustomerPaymentIdentity::getTenantId, tenantId)
                .eq(CustomerPaymentIdentity::getCustomerId, customerId)
                .last("LIMIT 1"));
        if (entity == null) {
            throw BusinessException.notFound("付款身份");
        }
        int deleted = identityMapper.deleteById(identityId);
        if (deleted == 0) {
            throw BusinessException.notFound("付款身份");
        }
    }

    /** 对某个订单客户计算付款身份命中分：账号指纹 60 / 归一化名称 35。 */
    public int scoreForCustomer(Long tenantId, String customerId, String channel,
                                String payerName, String payerAccountHash) {
        if (customerId == null || customerId.isBlank()) {
            return 0;
        }
        String normalizedPayer = StatementSupport.normalizeName(payerName);
        for (CustomerPaymentIdentity identity : listEntities(tenantId, customerId)) {
            if (!channelMatches(identity.getChannel(), channel)) {
                continue;
            }
            if (payerAccountHash != null && payerAccountHash.equals(identity.getAccountHash())) {
                return 60;
            }
            if (!normalizedPayer.isEmpty() && normalizedPayer.equals(identity.getNormalizedName())) {
                return 35;
            }
        }
        return 0;
    }

    /**
     * 匹配确认后沉淀付款身份（source=learned）。
     * 不抛冲突异常：返回 warning 给最终核对页提示；只有同客户同账号重复时静默不重复建。
     */
    @Transactional(rollbackFor = Exception.class)
    public SaveResult saveLearned(Long tenantId, String customerId, String channel, String payerName,
                                  String accountHash, String accountTail, String operator) {
        if (customerId == null || customerId.isBlank()) {
            return new SaveResult(false, "未找到客户档案，付款身份未保存");
        }
        String normalizedChannel = StatementSupport.normalizeChannel(channel);
        if (normalizedChannel == null || !StatementSupport.STATEMENT_CHANNELS.contains(normalizedChannel)) {
            return new SaveResult(false, "付款渠道无效，付款身份未保存");
        }
        String name = payerName == null ? "" : payerName.trim();
        if (name.isEmpty()) {
            if (accountTail == null || accountTail.isBlank()) {
                return new SaveResult(false, "缺少付款名称/账号，付款身份未保存");
            }
            name = "付款账号" + accountTail;
        }
        String normalizedName = StatementSupport.normalizeName(name);
        if (accountHash != null) {
            CustomerPaymentIdentity existing = identityMapper.selectOne(new LambdaQueryWrapper<CustomerPaymentIdentity>()
                    .eq(CustomerPaymentIdentity::getTenantId, tenantId)
                    .eq(CustomerPaymentIdentity::getChannel, normalizedChannel)
                    .eq(CustomerPaymentIdentity::getAccountHash, accountHash)
                    .last("LIMIT 1"));
            if (existing != null) {
                if (customerId.equals(existing.getCustomerId())) {
                    return new SaveResult(false, null);
                }
                return new SaveResult(false, "付款账号已绑定其他客户，未覆盖原绑定");
            }
        } else {
            CustomerPaymentIdentity existing = identityMapper.selectOne(new LambdaQueryWrapper<CustomerPaymentIdentity>()
                    .eq(CustomerPaymentIdentity::getTenantId, tenantId)
                    .eq(CustomerPaymentIdentity::getCustomerId, customerId)
                    .eq(CustomerPaymentIdentity::getChannel, normalizedChannel)
                    .eq(CustomerPaymentIdentity::getNormalizedName, normalizedName)
                    .last("LIMIT 1"));
            if (existing != null) {
                return new SaveResult(false, null);
            }
        }
        OffsetDateTime now = businessClock.nowOffset();
        try {
            identityMapper.insert(CustomerPaymentIdentity.builder()
                    .tenantId(tenantId)
                    .customerId(customerId)
                    .channel(normalizedChannel)
                    .payerName(name)
                    .normalizedName(normalizedName)
                    .accountHash(accountHash)
                    .accountTail(accountTail)
                    .source(CustomerPaymentIdentity.SOURCE_LEARNED)
                    .createdBy(operator)
                    .createdAt(now)
                    .updatedAt(now)
                    .build());
        } catch (DuplicateKeyException e) {
            return new SaveResult(false, "付款账号已被其他客户占用，付款身份未保存");
        }
        return new SaveResult(true, null);
    }

    private boolean requireCustomer(Long tenantId, String customerId) {
        if (customerProfileMapper.selectById(customerId) == null
                || !tenantId.equals(customerProfileMapper.selectById(customerId).getTenantId())) {
            throw BusinessException.notFound("客户");
        }
        return true;
    }

    private static boolean channelMatches(String identityChannel, String statementChannel) {
        return StatementSupport.CHANNEL_ALL.equals(identityChannel)
                || identityChannel == null
                || identityChannel.equals(statementChannel);
    }

    private CustomerPaymentIdentityResponse toResponse(CustomerPaymentIdentity entity) {
        return CustomerPaymentIdentityResponse.builder()
                .id(entity.getId())
                .channel(entity.getChannel())
                .payerName(entity.getPayerName())
                .accountTail(entity.getAccountTail())
                .note(entity.getNote())
                .source(entity.getSource())
                .createdAt(entity.getCreatedAt())
                .build();
    }

    public record SaveResult(boolean created, String warning) {
    }
}
