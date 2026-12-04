package com.migao.admin.dto;

import lombok.Data;

/** 新建客户档案并绑定（issue #9574）：新客户唯一入口。 */
@Data
public class KfCustomerCreateRequest {
    private String name;
    private String phone;
    /** 逗号分隔标签，可空 */
    private String tags;
}
