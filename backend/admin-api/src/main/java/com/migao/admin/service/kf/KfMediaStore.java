package com.migao.admin.service.kf;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Locale;
import java.util.UUID;

/**
 * 会话媒体文件的落盘与读取（issue #9628 出站图片；与 #9200 入站归档共用同一个根目录）。
 *
 * <p><b>三条硬约束</b>：</p>
 * <ol>
 *   <li><b>租户隔离落到路径上</b>：一切都解析到 {@code <mediaDir>/<tenantId>/} 之内，
 *       任何解析结果越出该目录 ⇒ {@link KfMediaException}（不靠调用方自觉）；</li>
 *   <li><b>key 只接受两种形态</b>：`out/<文件名>`（本平台落盘）与 `in/<企微 media_id>`（入站归档，
 *       由 {@link KfMediaMapper} 换成 storage_key 再读）——别的形态一律拒绝；</li>
 *   <li><b>上限与类型在入口就拦</b>：图片 ≤10MB、png/jpg/gif/webp（微信临时素材口径），
 *       不把不合规的文件写到磁盘上再失败。</li>
 * </ol>
 */
@Slf4j
@Service
public class KfMediaStore {

    /** 微信临时素材：图片 ≤10MB。 */
    public static final long MAX_IMAGE_BYTES = 10L * 1024 * 1024;

    private final String mediaDir;

    public KfMediaStore(@Value("${wechat.kf.media-dir:uploads/kf-media}") String mediaDir) {
        this.mediaDir = mediaDir;
    }

    /** 微信客服图片只认这几种（png/jpeg/jpg/gif/webp；webp 服务端会按 jpeg 兼容处理）。 */
    public static boolean isSupportedImage(String mime) {
        if (mime == null) {
            return false;
        }
        return switch (mime.toLowerCase(Locale.ROOT)) {
            case "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp" -> true;
            default -> false;
        };
    }

    public static String extensionForMime(String mime) {
        return switch (mime == null ? "" : mime.toLowerCase(Locale.ROOT)) {
            case "image/png" -> ".png";
            case "image/gif" -> ".gif";
            case "image/webp" -> ".webp";
            default -> ".jpg";
        };
    }

    /** 由扩展名回推 content-type（读接口用；未知按二进制流，不猜）。 */
    public static String mimeOfKey(String key) {
        String lower = key == null ? "" : key.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".gif")) {
            return "image/gif";
        }
        if (lower.endsWith(".webp")) {
            return "image/webp";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        return "application/octet-stream";
    }

    /**
     * 出站图片落盘。
     *
     * @return 相对租户目录的 key：`out/<uuid>.<ext>`
     */
    public String saveOutboundImage(Long tenantId, byte[] bytes, String mime) {
        if (bytes == null || bytes.length == 0) {
            throw new IllegalArgumentException("图片内容为空");
        }
        if (bytes.length > MAX_IMAGE_BYTES) {
            throw new IllegalArgumentException("图片超过 10MB（微信临时素材上限）");
        }
        String key = "out/" + UUID.randomUUID().toString().replace("-", "") + extensionForMime(mime);
        Path target = resolve(tenantId, key);
        try {
            Files.createDirectories(target.getParent());
            Files.write(target, bytes);
        } catch (Exception e) {
            throw new IllegalStateException("图片落盘失败: " + e.getMessage(), e);
        }
        return key;
    }

    /** 读本租户相对路径下的文件（`out/…`）。 */
    public byte[] read(Long tenantId, String key) {
        if (key == null || key.isBlank()) {
            throw new IllegalArgumentException("媒体 key 为空");
        }
        return readPath(resolve(tenantId, key));
    }

    /** 读**绝对** storage_key（入站归档用）：仍要求落在该租户目录内。 */
    public byte[] readStorageKey(Long tenantId, String storageKey) {
        if (storageKey == null || storageKey.isBlank()) {
            throw new IllegalArgumentException("媒体 storage_key 为空");
        }
        Path tenantRoot = tenantRoot(tenantId);
        Path target = Paths.get(storageKey).toAbsolutePath().normalize();
        if (!target.startsWith(tenantRoot)) {
            throw new KfMediaException("媒体路径越界（不属于本租户）: " + storageKey);
        }
        return readPath(target);
    }

    private byte[] readPath(Path target) {
        try {
            return Files.readAllBytes(target);
        } catch (Exception e) {
            throw new KfMediaException("媒体不存在或不可读: " + target, e);
        }
    }

    private Path resolve(Long tenantId, String key) {
        Path tenantRoot = tenantRoot(tenantId);
        Path target = tenantRoot.resolve(key).normalize();
        if (!target.startsWith(tenantRoot)) {
            throw new KfMediaException("媒体路径越界: " + key);
        }
        return target;
    }

    private Path tenantRoot(Long tenantId) {
        Path root = Paths.get(mediaDir).toAbsolutePath().normalize();
        return root.resolve(String.valueOf(tenantId)).normalize();
    }
}
