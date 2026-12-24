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
 * 客户付款身份（V264，issue #10479）。
 *
 * <p>一个客户可以有多条：微信/支付宝/银行、本人/家人/员工代付。匹配时按渠道 + 账号指纹
 * （强）或渠道 + 归一化付款名（弱）命中；账号明文不落库，只存 SHA-256 指纹与尾号。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("customer_payment_identities")
public class CustomerPaymentIdentity {

    public static final String CHANNEL_ALL = "all";

    public static final String SOURCE_MANUAL = "manual";
    public static final String SOURCE_LEARNED = "learned";

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;
    private String customerId;
    /** wechat / alipay / bank / all */
    private String channel;
    private String payerName;
    private String normalizedName;
    /** 账号归一化后的 sha256；无账号时为 null */
    private String accountHash;
    private String accountTail;
    private String note;
    /** manual / learned */
    private String source;
    private String createdBy;
    private OffsetDateTime createdAt;
    private OffsetDateTime updatedAt;
}
