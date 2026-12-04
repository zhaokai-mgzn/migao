package com.migao.admin.dto;

import lombok.Data;

/** 关联已有客户（issue #9574）。 */
@Data
public class KfCustomerBindRequest {
    private String customerId;
}
