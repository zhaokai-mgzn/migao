package com.migao.admin.dto;

/**
 * 单据抬头（V255，issue #10373）的请求 / 读数 DTO。
 *
 * <p>键走既有 camelCase（与仓内多数 DTO 一致；本类无显式 {@code @JsonProperty} 冻结键）。</p>
 */
public final class DocHeaderDtos {

    private DocHeaderDtos() {
    }

    /** 新建 / 更新抬头：{@code isDefault} 省略（null）⇒ 不改默认态；true ⇒ 设为默认。 */
    public record DocHeaderRequest(
            String companyName,
            String address,
            String phone,
            Boolean isDefault) {
    }

    /** 管理面 / 打印面读到的抬头。 */
    public record DocHeaderView(
            Long id,
            String companyName,
            String address,
            String phone,
            boolean isDefault) {
    }
}
