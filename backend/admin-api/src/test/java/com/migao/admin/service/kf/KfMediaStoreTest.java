// case_ids: KF-059
package com.migao.admin.service.kf;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 媒体文件落盘/读取（issue #9628）：租户目录约束、越界拒绝、类型/体积入口拦截。
 */
class KfMediaStoreTest {

    @TempDir
    Path root;

    private KfMediaStore store() {
        return new KfMediaStore(root.toString());
    }

    @Test
    @DisplayName("出站落盘 → 读回（同租户）；key 形如 out/<uuid>.<ext>")
    void saveAndReadOutbound() {
        KfMediaStore store = store();
        String key = store.saveOutboundImage(1L, new byte[]{1, 2, 3}, "image/png");

        assertThat(key).startsWith("out/").endsWith(".png");
        assertThat(store.read(1L, key)).containsExactly(1, 2, 3);
    }

    @Test
    @DisplayName("跨租户读不到：同一个 key 在别的租户目录下不存在")
    void cannotReadOtherTenant() {
        KfMediaStore store = store();
        String key = store.saveOutboundImage(1L, new byte[]{1}, "image/png");

        assertThatThrownBy(() -> store.read(2L, key)).isInstanceOf(KfMediaException.class);
    }

    @Test
    @DisplayName("越界 key（../）一律拒绝")
    void rejectsTraversal() {
        KfMediaStore store = store();
        assertThatThrownBy(() -> store.read(1L, "out/../../etc/passwd"))
                .isInstanceOf(KfMediaException.class);
    }

    @Test
    @DisplayName("入口拦截：空内容 / 超 10MB / 非支持类型")
    void validates() {
        KfMediaStore store = store();
        assertThatThrownBy(() -> store.saveOutboundImage(1L, new byte[0], "image/png"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> store.saveOutboundImage(1L, new byte[(int) KfMediaStore.MAX_IMAGE_BYTES + 1], "image/png"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("10MB");
        assertThat(KfMediaStore.isSupportedImage("application/pdf")).isFalse();
        assertThat(KfMediaStore.isSupportedImage("image/webp")).isTrue();
    }

    @Test
    @DisplayName("读过期的入站 storage_key：落在本租户目录内才放行")
    void readStorageKeyEnforcesTenantRoot() {
        KfMediaStore store = store();
        String key = store.saveOutboundImage(1L, new byte[]{5}, "image/jpeg");
        Path absolute = root.resolve("1").resolve(key);

        assertThat(store.readStorageKey(1L, absolute.toString())).containsExactly(5);
        assertThatThrownBy(() -> store.readStorageKey(2L, absolute.toString()))
                .isInstanceOf(KfMediaException.class);
    }
}
