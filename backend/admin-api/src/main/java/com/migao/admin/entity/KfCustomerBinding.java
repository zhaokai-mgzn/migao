package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.OffsetDateTime;

/**
 * 企微顾客 ↔ 客户档案绑定（issue #9574 P0）。
 *
 * <p>身份键 = {@code (tenant_id, open_kfid, external_userid)}：企微 external_userid 按 corp 唯一，
 * 一个企微顾客至多一条有效绑定；一个客户可被多个企微身份绑定（一人两个微信号）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("kf_customer_bindings")
public class KfCustomerBinding {

    public static final String STATUS_UNBOUND = "unbound";
    public static final String STATUS_BOUND = "bound";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;

    private String openKfid;

    private String externalUserid;

    /** 绑定的客户档案；{@code status=unbound} 时为空。 */
    private String customerId;

    /** unbound / bound */
    private String status;

    /** manual（关联已有）/ create（新建档案） */
    private String source;

    private String boundBy;

    private OffsetDateTime boundAt;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;
}
