package com.migao.admin.dto.agent;

import lombok.Data;

/**
 * 开闸 / 关闸请求（issue #9702，父单 #9682）。
 *
 * <p>{@code true} = 申请开启：服务端当场重算门槛，**三条全达标才允许**（否则 422）；
 * {@code false} = 关闭：随时可（不需要达标）。</p>
 */
@Data
public class OrderFunnelEnabledRequest {

    /** true=开启（需门槛全达标）；false=关闭（随时可）。 */
    private Boolean enabled;
}
