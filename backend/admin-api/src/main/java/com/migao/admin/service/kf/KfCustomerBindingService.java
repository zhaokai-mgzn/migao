package com.migao.admin.service.kf;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.AgentSessionCustomerView;
import com.migao.admin.dto.KfCustomerCandidate;
import com.migao.admin.dto.KfCustomerCreateRequest;
import com.migao.admin.entity.AgentEmployee;
import com.migao.admin.entity.AgentSession;
import com.migao.admin.entity.AfterSalesTicket;
import com.migao.admin.entity.CustomerProfile;
import com.migao.admin.entity.KfCustomerBinding;
import com.migao.admin.entity.KfSessionRemote;
import com.migao.admin.entity.Order;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.mapper.AgentEmployeeMapper;
import com.migao.admin.mapper.AgentSessionMapper;
import com.migao.admin.mapper.AfterSalesTicketMapper;
import com.migao.admin.mapper.CustomerProfileMapper;
import com.migao.admin.mapper.KfCustomerBindingMapper;
import com.migao.admin.mapper.KfSessionRemoteMapper;
import com.migao.admin.mapper.OrderMapper;
import com.migao.admin.service.CustomerService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * 企微顾客 ↔ 客户档案（issue #9574 P0/P1）。
 *
 * <p>口径：<b>新客户 = 没有客户档案</b>；绑定已有或新建档案后即老客户（与是否下过单无关）。
 * 绑定成功后把该企微身份下的所有人工会话回填 {@code agent_sessions.customer_id}
 * ⇒ 现有列表/详情/订单查询自动生效，不需要另造一套读面。</p>
 *
 * <p>手机号：企微接口不提供，只能顾客留资或坐席录入；没有就保持 null（界面「未留」）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfCustomerBindingService {

    private final KfCustomerBindingMapper bindingMapper;
    private final KfSessionRemoteMapper remoteMapper;
    private final AgentSessionMapper agentSessionMapper;
    private final CustomerProfileMapper customerProfileMapper;
    private final AgentEmployeeMapper agentEmployeeMapper;
    private final AfterSalesTicketMapper afterSalesTicketMapper;
    private final OrderMapper orderMapper;
    private final CustomerService customerService;

    /** 新客户 / 老客户（老客户 = 有客户档案）。 */
    public static final String STAGE_NEW = "new";
    public static final String STAGE_OLD = "old";

    /** 绑定/新建时若客户有负责人且在线 ⇒ 自动把待接待会话分给负责人（P1 路由）。 */
    public AgentSessionCustomerView view(String sessionId) {
        Ctx ctx = context(sessionId);
        KfCustomerBinding binding = bindingMapper.selectIdentity(
                ctx.tenantId, ctx.remote.getOpenKfid(), ctx.remote.getExternalUserid());
        CustomerProfile profile = resolveProfile(ctx, binding);
        return buildView(ctx, binding, profile);
    }

    /** 关联已有客户档案。 */
    @Transactional(rollbackFor = Exception.class)
    public AgentSessionCustomerView bind(String sessionId, String customerId) {
        Ctx ctx = context(sessionId);
        CustomerProfile profile = customerProfileMapper.selectById(customerId);
        if (profile == null || !ctx.tenantId.equals(profile.getTenantId())) {
            throw BusinessException.notFound("客户档案");
        }
        bindIdentity(ctx, customerId, "manual");
        return buildView(ctx, bindingMapper.selectIdentity(
                ctx.tenantId, ctx.remote.getOpenKfid(), ctx.remote.getExternalUserid()), profile);
    }

    /** 新建客户档案并绑定（新客户的唯一入口）。 */
    @Transactional(rollbackFor = Exception.class)
    public AgentSessionCustomerView createAndBind(String sessionId, KfCustomerCreateRequest req) {
        if (req == null || !StringUtils.hasText(req.getName())) {
            throw BusinessException.validationError("请填写客户姓名");
        }
        Ctx ctx = context(sessionId);
        CustomerProfile seed = CustomerProfile.builder()
                .tenantId(ctx.tenantId)
                .wechatNickname(req.getName().trim())
                .phone(StringUtils.hasText(req.getPhone()) ? req.getPhone().trim() : null)
                .sourceChannel("wechat_kf")
                .build();
        CustomerProfile created = customerService.createCustomer(seed);
        bindIdentity(ctx, created.getId(), "create");
        return buildView(ctx, bindingMapper.selectIdentity(
                ctx.tenantId, ctx.remote.getOpenKfid(), ctx.remote.getExternalUserid()), created);
    }

    /** 关联已有客户：手机号精确 / 姓名或手机号模糊；必须人工确认。 */
    public List<KfCustomerCandidate> candidates(String sessionId, String keyword) {
        Ctx ctx = context(sessionId);
        if (!StringUtils.hasText(keyword)) {
            return List.of();
        }
        String kw = keyword.trim();
        LambdaQueryWrapper<CustomerProfile> q = new LambdaQueryWrapper<CustomerProfile>()
                .eq(CustomerProfile::getTenantId, ctx.tenantId)
                .and(w -> w.eq(CustomerProfile::getPhone, kw)
                        .or().like(CustomerProfile::getWechatNickname, kw)
                        .or().like(CustomerProfile::getPhone, kw))
                .orderByDesc(CustomerProfile::getLastOrderAt)
                .last("LIMIT 10");
        List<CustomerProfile> rows = customerProfileMapper.selectList(q);
        List<KfCustomerCandidate> out = new ArrayList<>();
        if (rows != null) {
            for (CustomerProfile p : rows) {
                out.add(KfCustomerCandidate.builder()
                        .customerId(p.getId())
                        .name(p.getWechatNickname())
                        .phone(p.getPhone())
                        .totalOrders(p.getTotalOrders())
                        .lastOrderAt(p.getLastOrderAt())
                        .build());
            }
        }
        return out;
    }

    /** 转人工时把已绑定的客户档案带上（供 KfTransferService 调用）。 */
    public String findCustomerId(Long tenantId, String openKfid, String externalUserid) {
        KfCustomerBinding binding = bindingMapper.selectIdentity(tenantId, openKfid, externalUserid);
        return binding == null ? null : binding.getCustomerId();
    }

    private void bindIdentity(Ctx ctx, String customerId, String source) {
        String openKfid = ctx.remote.getOpenKfid();
        String externalUserid = ctx.remote.getExternalUserid();
        KfCustomerBinding existing = bindingMapper.selectIdentity(ctx.tenantId, openKfid, externalUserid);
        if (existing == null) {
            bindingMapper.insertIfAbsent(KfCustomerBinding.builder()
                    .tenantId(ctx.tenantId)
                    .openKfid(openKfid)
                    .externalUserid(externalUserid)
                    .customerId(customerId)
                    .status(KfCustomerBinding.STATUS_BOUND)
                    .source(source)
                    .boundAt(OffsetDateTime.now())
                    .build());
            existing = bindingMapper.selectIdentity(ctx.tenantId, openKfid, externalUserid);
        }
        if (existing != null && existing.getCustomerId() != null
                && !existing.getCustomerId().equals(customerId)) {
            throw BusinessException.validationError("该微信顾客已关联其他客户档案，请先解除绑定");
        }
        if (existing != null && existing.getCustomerId() == null) {
            existing.setCustomerId(customerId);
            existing.setStatus(KfCustomerBinding.STATUS_BOUND);
            existing.setSource(source);
            existing.setBoundAt(OffsetDateTime.now());
            bindingMapper.updateById(existing);
        }
        int backfilled = agentSessionMapper.backfillCustomerIdByIdentity(
                ctx.tenantId, openKfid, externalUserid, customerId);
        log.info("[kf-customer] 绑定成功 session={} customer={} source={} 回填会话={}",
                ctx.session.getId(), customerId, source, backfilled);
        routeToOwner(ctx, customerId);
    }

    /** 老客户有负责人且在线、会话还没有接待人 ⇒ 自动分给负责人（P1）。 */
    private void routeToOwner(Ctx ctx, String customerId) {
        AgentSession session = ctx.session;
        if (!AgentSession.STATUS_WAITING.equals(session.getStatus()) || StringUtils.hasText(session.getEmployeeId())) {
            return;
        }
        CustomerProfile profile = customerProfileMapper.selectById(customerId);
        if (profile == null || !StringUtils.hasText(profile.getOwnerUserId())) {
            return;
        }
        AgentEmployee owner = agentEmployeeMapper.selectOne(new LambdaQueryWrapper<AgentEmployee>()
                .eq(AgentEmployee::getTenantId, ctx.tenantId)
                .eq(AgentEmployee::getUserId, profile.getOwnerUserId())
                .eq(AgentEmployee::getDeleted, 0)
                .last("LIMIT 1"));
        if (owner == null || "offline".equals(owner.getStatus())) {
            return;
        }
        AgentSession patch = AgentSession.builder()
                .id(session.getId())
                .employeeId(owner.getId())
                .status(AgentSession.STATUS_ACTIVE)
                .build();
        agentSessionMapper.updateById(patch);
        log.info("[kf-customer] 负责人自动接手 session={} owner={}", session.getId(), owner.getName());
    }

    private CustomerProfile resolveProfile(Ctx ctx, KfCustomerBinding binding) {
        String customerId = binding != null && StringUtils.hasText(binding.getCustomerId())
                ? binding.getCustomerId() : ctx.session.getCustomerId();
        if (!StringUtils.hasText(customerId)) {
            return null;
        }
        CustomerProfile profile = customerProfileMapper.selectById(customerId);
        if (profile == null || !ctx.tenantId.equals(profile.getTenantId())) {
            return null;
        }
        return profile;
    }

    private AgentSessionCustomerView buildView(Ctx ctx, KfCustomerBinding binding, CustomerProfile profile) {
        if (profile == null) {
            return AgentSessionCustomerView.builder()
                    .stage(STAGE_NEW)
                    .recentOrders(List.of())
                    .build();
        }
        List<AgentSessionCustomerView.Order> recent = new ArrayList<>();
        if (StringUtils.hasText(profile.getPhone())) {
            List<Order> orders = orderMapper.selectRecentByPhone(ctx.tenantId, profile.getPhone(), 3);
            if (orders != null) {
                for (Order o : orders) {
                    recent.add(AgentSessionCustomerView.Order.builder()
                            .orderNo(o.getOrderNo())
                            .totalAmount(o.getTotalAmount())
                            .orderStatus(o.getStatus())
                            .createdAt(o.getCreatedAt())
                            .build());
                }
            }
        }
        int afterSales = Math.toIntExact(afterSalesTicketMapper.selectCount(
                new LambdaQueryWrapper<AfterSalesTicket>()
                        .eq(AfterSalesTicket::getTenantId, ctx.tenantId)
                        .eq(AfterSalesTicket::getCustomerId, profile.getId())));
        String ownerName = null;
        if (StringUtils.hasText(profile.getOwnerUserId())) {
            AgentEmployee owner = agentEmployeeMapper.selectOne(new LambdaQueryWrapper<AgentEmployee>()
                    .eq(AgentEmployee::getTenantId, ctx.tenantId)
                    .eq(AgentEmployee::getUserId, profile.getOwnerUserId())
                    .eq(AgentEmployee::getDeleted, 0)
                    .last("LIMIT 1"));
            ownerName = owner == null ? null : owner.getName();
        }
        return AgentSessionCustomerView.builder()
                .customerId(profile.getId())
                .name(profile.getWechatNickname())
                .phone(profile.getPhone())
                .tags(profile.getTags())
                .ownerName(ownerName)
                .stage(STAGE_OLD)
                .totalOrders(profile.getTotalOrders())
                .lastOrderAt(profile.getLastOrderAt())
                .afterSalesCount(afterSales)
                .recentOrders(recent)
                .boundAt(binding == null ? null : binding.getBoundAt())
                .build();
    }

    private Ctx context(String sessionId) {
        AgentSession session = agentSessionMapper.selectById(sessionId);
        if (session == null) {
            throw BusinessException.notFound("客服会话");
        }
        Long tenantId = TenantContext.getTenantId();
        if (tenantId == null || !tenantId.equals(session.getTenantId())) {
            throw BusinessException.notFound("客服会话");
        }
        KfSessionRemote remote = StringUtils.hasText(session.getAiSessionId())
                ? remoteMapper.selectBySessionId(session.getAiSessionId())
                : null;
        if (remote == null) {
            throw BusinessException.validationError("只有微信客服会话可以关联客户档案");
        }
        return new Ctx(tenantId, session, remote);
    }

    private record Ctx(Long tenantId, AgentSession session, KfSessionRemote remote) {
    }
}
