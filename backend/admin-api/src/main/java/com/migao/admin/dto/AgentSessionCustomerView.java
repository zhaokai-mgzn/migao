package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * 工作台「顾客档案」视图（issue #9574）。
 *
 * <p>口径：<b>新客户 = 没有客户档案</b>（stage=new）；绑定已有/新建档案后 stage=old。
 * 手机号来自客户档案；企微接口不提供手机号，未留就是 null（不伪造）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentSessionCustomerView {

    private String customerId;

    private String name;

    private String phone;

    /** 档案标签（customer_profiles.tags 原样） */
    private Object tags;

    private String ownerName;

    /** new（没有客户档案）/ old（已绑定客户档案） */
    private String stage;

    private Integer totalOrders;

    private OffsetDateTime lastOrderAt;

    private Integer afterSalesCount;

    /** 最近 3 单（老客户才有；没有就是空列表，不编造） */
    private List<Order> recentOrders;

    private OffsetDateTime boundAt;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Order {
        private String orderNo;
        private BigDecimal totalAmount;
        private String orderStatus;
        private OffsetDateTime createdAt;
    }
}
