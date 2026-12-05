package com.migao.admin.controller;

import com.migao.admin.audit.AuditLog;
import com.migao.admin.config.TenantContext;
import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.AgentMessage;
import com.migao.admin.mapper.KfMediaMapper;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.security.SecurityUser;
import com.migao.admin.service.AgentSessionService;
import com.migao.admin.service.kf.KfMediaException;
import com.migao.admin.service.kf.KfMediaStore;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 在线接待的**图片消息**（issue #9628）：坐席发图 + 顾客/坐席图片回读。
 *
 * <p>为什么单独一个 controller：这两个端点只在微信客服启用时有意义
 * （{@code wechat.kf.enabled=true}），挂在通用 {@code AgentSessionController} 上会让未启用 KF 的
 * 部署也暴露一条只能失败的路径；权限与人工会话同域（{@code agent:session}）。</p>
 *
 * <p>🔴 媒体 key 的可信边界：只接受 `out/<文件名>`（本平台落盘）与 `in/<企微 media_id>`
 * （入站归档）。**不接受**绝对路径、`..`、任意前缀；租户隔离在 {@link KfMediaStore} 里落成路径前缀约束，
 * `in/` 还要先按 `tenant_id + media_id` 查 `kf_media`（查不到 = 不是本租户的媒体）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/kf/media")
@RequiredArgsConstructor
@RequirePermission("agent:session")
@ConditionalOnProperty(prefix = "wechat.kf", name = "enabled", havingValue = "true")
public class KfMediaController {

    private final AgentSessionService agentSessionService;
    private final KfMediaStore mediaStore;
    private final KfMediaMapper mediaMapper;

    /**
     * 坐席发一张图片（multipart，字段名 `file`）。
     *
     * <p>顺序 = 校验 → 落盘 → 落库 + 入 outbox；任一步失败都明确报错（不产生「看着发了、其实没排队」）。</p>
     */
    @AuditLog(action = "send_image", resourceType = "agent_session")
    @PostMapping(value = "/images", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<Map<String, String>> sendImage(@RequestParam("sessionId") String sessionId,
                                                      @RequestParam("file") MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("请选择要发送的图片");
        }
        String mime = file.getContentType();
        if (!KfMediaStore.isSupportedImage(mime)) {
            throw new IllegalArgumentException("只支持 png / jpg / gif / webp 图片");
        }
        Long tenantId = TenantContext.getTenantId();
        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new IllegalStateException("读取上传图片失败", e);
        }
        String key = mediaStore.saveOutboundImage(tenantId, bytes, mime);
        AgentMessage msg = agentSessionService.sendImageMessage(sessionId, currentOperator(), key);
        Map<String, String> body = new LinkedHashMap<>();
        body.put("id", msg.getId());
        body.put("contentType", msg.getContentType());
        body.put("content", msg.getContent());
        log.info("[kf-media] 坐席发图 session={} key={} size={}", sessionId, key, bytes.length);
        return ApiResponse.success(body);
    }

    /**
     * 读会话里的图片（坐席端渲染用）。
     *
     * <p>前端用带 Authorization 的请求取 blob（JWT 在 header 里，`<img src>` 带不上 token）。</p>
     */
    @GetMapping
    public ResponseEntity<byte[]> media(@RequestParam("key") String key) {
        Long tenantId = TenantContext.getTenantId();
        String outKey;
        byte[] bytes;
        try {
            if (key != null && key.startsWith("in/")) {
                String mediaId = key.substring("in/".length());
                String storageKey = mediaMapper.selectInboundStorageKeyByTenant(tenantId, mediaId);
                if (storageKey == null || storageKey.isBlank()) {
                    return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
                }
                bytes = mediaStore.readStorageKey(tenantId, storageKey);
                outKey = storageKey;
            } else if (key != null && key.startsWith("out/")) {
                bytes = mediaStore.read(tenantId, key);
                outKey = key;
            } else {
                return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
            }
        } catch (KfMediaException e) {
            // 越界 / 文件不存在 / 归档还没落盘：一律 404，不把内部路径回显给前端
            log.warn("[kf-media] 读取失败 key={} err={}", key, e.getMessage());
            return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
        }
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.parseMediaType(KfMediaStore.mimeOfKey(outKey)));
        headers.setCacheControl("private, max-age=3600");
        return new ResponseEntity<>(bytes, headers, HttpStatus.OK);
    }

    private String currentOperator() {
        var auth = org.springframework.security.core.context.SecurityContextHolder
                .getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof SecurityUser user) {
            return user.getUsername();
        }
        return "system";
    }
}
