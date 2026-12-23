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
 * 单据抬头（V255，issue #10373）。对应表：{@code tenant_doc_headers}。
 *
 * <p>一组「企业名称 / 地址 / 电话」，一个租户可维护多条；其中恰好一条为默认抬头
 * （{@code is_default}，由部分唯一索引兜底）。打印单据时默认用默认抬头，可在打印预览内切换
 * —— 切换只影响本次打印，不回写默认。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("tenant_doc_headers")
public class TenantDocHeader {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    /** 企业名称（必填；纸面标题里「公司名称 + 单据名」的前半段） */
    private String companyName;

    /** 地址（可空；空串按无值存 NULL，打印不印空行） */
    private String address;

    /** 电话（可空；空串按无值存 NULL，打印不印空行） */
    private String phone;

    /** 是否默认抬头（一个租户至多一条） */
    private Boolean isDefault;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    private Integer deleted;
}
