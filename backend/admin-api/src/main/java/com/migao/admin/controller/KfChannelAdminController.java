package com.migao.admin.controller;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.exception.BusinessException;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.kf.KfChannelAdminService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** 微信客服渠道自助接入（issue #9230）；仅系统设置权限可用。 */
@RestController
@RequestMapping("/api/admin/kf/channels")
@RequiredArgsConstructor
@RequirePermission("system:manage")
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfChannelAdminController {

    private final KfChannelAdminService service;

    @GetMapping
    public ApiResponse<List<KfChannelAdminService.ChannelView>> list() {
        return ApiResponse.success(service.list(TenantContext.getTenantId()));
    }

    /** 绑定接待人员（应用托管账号的唯一入口；issue #9555）。 */
    @PostMapping("/{id}/servicers")
    public ApiResponse<Map<String, Object>> bindServicer(@PathVariable String id,
                                                         @RequestBody BindServicerRequest request) {
        service.bindServicer(TenantContext.getTenantId(), id, request.userid());
        return ApiResponse.success(Map.of("bound", true, "userid", request.userid()));
    }

    /** 可绑定的成员（应用可见范围）；读不到抛错，不返回空列表。 */
    @GetMapping("/{id}/servicer-candidates")
    public ApiResponse<List<Map<String, String>>> servicerCandidates(@PathVariable String id) {
        return ApiResponse.success(service.servicerCandidates(TenantContext.getTenantId(), id));
    }

    public record BindServicerRequest(String userid) {
    }

    /** 接入页要客户复制到企微后台的部署级值（回调 URL/Token/AESKey + 可信 IP）。 */
    @GetMapping("/setup-info")
    public ApiResponse<KfChannelAdminService.SetupInfo> setupInfo() {
        return ApiResponse.success(service.setupInfo());
    }

    /** 用「企业ID + Secret」拉取该企业下的客服账号（让商户**勾选**，不再手填 open_kfid）。 */
    @PostMapping("/discover")
    public ApiResponse<List<KfChannelAdminService.AccountOption>> discover(@RequestBody DiscoverRequest request) {
        return ApiResponse.success(service.discover(TenantContext.getTenantId(),
                request.corpId(), request.secret()));
    }

    /** 勾选多个客服账号 ⇒ 一次建多条渠道（单条失败不整体回滚，失败原因逐条返回）。 */
    @PostMapping("/batch")
    public ApiResponse<KfChannelAdminService.ListResult> createMany(@RequestBody BatchRequest request,
                                                                   HttpServletRequest http) {
        return ApiResponse.success(service.createMany(TenantContext.getTenantId(),
                request.corpId(), request.secret(), request.openKfids(), operator(http)));
    }

    @PostMapping
    public ApiResponse<KfChannelAdminService.CreateResult> create(@RequestBody CreateRequest request,
                                                                 HttpServletRequest http) {
        return ApiResponse.success(service.create(TenantContext.getTenantId(),
                new KfChannelAdminService.CreateCommand(request.corpId(), request.openKfid(), request.secret(),
                        operator(http))));
    }

    /**
     * 操作人 = 当前登录用户（取法同 {@code SettingsController.changePassword}）。
     * 拿不到就**失败**，不静默降级成匿名 —— 接入留痕（issue #9577）不允许「谁知道是谁接的」。
     */
    private static KfChannelAdminService.Operator operator(HttpServletRequest request) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof SecurityUser securityUser)) {
            throw BusinessException.authFailed("用户未认证");
        }
        return new KfChannelAdminService.Operator(securityUser.getUserId(), clientIp(request),
                request.getHeader("User-Agent"));
    }

    /** nginx 覆盖 X-Real-IP → X-Forwarded-For 首位 → remoteAddr（同 RegistrationController 口径）。 */
    private static String clientIp(HttpServletRequest request) {
        String realIp = request.getHeader("X-Real-IP");
        if (realIp != null && !realIp.isBlank()) {
            return realIp.trim();
        }
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            String first = forwarded.split(",")[0].trim();
            if (!first.isEmpty()) {
                return first;
            }
        }
        return request.getRemoteAddr();
    }

    /** 删除渠道：仅「待自检 / 已停用」且**无历史会话**的渠道可删（有会话请改用停用）。 */
    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable String id) {
        service.delete(TenantContext.getTenantId(), id);
        return ApiResponse.success(null);
    }

    @PostMapping("/{id}/verify")
    public ApiResponse<KfChannelAdminService.ChannelView> verify(@PathVariable String id) {
        return ApiResponse.success(service.verify(TenantContext.getTenantId(), id));
    }

    @PostMapping("/{id}/disable")
    public ApiResponse<KfChannelAdminService.ChannelView> disable(@PathVariable String id) {
        return ApiResponse.success(service.disable(TenantContext.getTenantId(), id));
    }

    @PostMapping("/{id}/link")
    public ApiResponse<Map<String, String>> link(@PathVariable String id,
                                                 @RequestBody(required = false) LinkRequest request) {
        String scene = request == null ? null : request.sceneParam();
        return ApiResponse.success(Map.of("url", service.link(TenantContext.getTenantId(), id, scene)));
    }

    public record CreateRequest(@JsonProperty("corp_id") String corpId,
                                @JsonProperty("open_kfid") String openKfid,
                                String secret) {
    }

    public record LinkRequest(@JsonProperty("scene_param") String sceneParam) {
    }

    public record DiscoverRequest(@JsonProperty("corp_id") String corpId, String secret) {
    }

    public record BatchRequest(@JsonProperty("corp_id") String corpId, String secret,
                               @JsonProperty("open_kfids") List<String> openKfids) {
    }
}
