package com.migao.admin.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/** 关联已有客户的候选（按手机号精确 / 姓名模糊），必须人工确认，避免错绑。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class KfCustomerCandidate {
    private String customerId;
    private String name;
    private String phone;
    private Integer totalOrders;
    private OffsetDateTime lastOrderAt;
}
