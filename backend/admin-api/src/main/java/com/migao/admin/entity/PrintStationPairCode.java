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
 * 打印站配对码（V237，issue #9871）。对应表：{@code print_station_pair_codes}。
 *
 * <p>管理端（已登录的商家）生成，打印站侧输入 → 兑换长期设备 token。
 * <b>一次性、短时效（10 分钟）</b>：{@code UPDATE … SET used_at = NOW() WHERE code = ? AND used_at IS NULL
 * AND expires_at > NOW()} 的受影响行数 = 1 才算兑换成功（并发兑换只有一方赢）。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName("print_station_pair_codes")
public class PrintStationPairCode {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    /** 6 位配对码（字母表去掉了易混字符 0/O/1/I） */
    private String code;

    private OffsetDateTime expiresAt;

    /** 兑换时间（非空 ⇒ 已用） */
    private OffsetDateTime usedAt;

    private String createdBy;

    private OffsetDateTime createdAt;
}
