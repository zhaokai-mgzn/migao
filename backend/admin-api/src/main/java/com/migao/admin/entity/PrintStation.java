package com.migao.admin.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.extension.handlers.JacksonTypeHandler;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.apache.ibatis.type.JdbcType;

import java.time.OffsetDateTime;

/**
 * 生意管家打印站（V239，issue #9871）。对应表：{@code print_stations}。
 *
 * <p><b>它是什么</b>：装在带打印机的 Windows 电脑上的常驻小程序（独立仓
 * {@code migao-print-station}），向 MIGAO 注册为<b>一台设备</b> —— 不是 ERP 登录账号：
 * 谁登录/登出都不影响任务送达（对照壁达「|远程|账号」，那是账号当打印机）。</p>
 *
 * <p><b>token 只存哈希</b>：明文只在配对成功那一刻返回给打印站一次；库里只看得到 SHA-256。
 * 设备认证（{@code selectActiveByTokenHash}）没有租户上下文 ⇒ 按全局唯一的 {@code token_hash} 查。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "print_stations", autoResultMap = true)
public class PrintStation {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    /** 商家给这台打印站起的名字（例如「客服 6 那台电脑」） */
    private String name;

    /** 设备 token 的 SHA-256 十六进制（明文不落库） */
    private String tokenHash;

    /** {@code windows} / {@code macos} / …（打印站自报） */
    private String platform;

    /** 打印站客户端版本（打印站自报） */
    private String agentVersion;

    /** 本机 Windows 打印机清单：{@code [{name, isDefault}]}（打印站自报） */
    @TableField(typeHandler = JacksonTypeHandler.class, jdbcType = JdbcType.OTHER)
    private Object printers;

    /**
     * 站点级默认出纸映射（V274，issue #10665）：{@code [{docTarget, mediaId, printerName}]}。
     * 终端在打印站工作台编辑、同步到这里；admin-web 打印预览在没有浏览器记忆时读取它。
     */
    @TableField(typeHandler = JacksonTypeHandler.class, jdbcType = JdbcType.OTHER)
    private Object printDefaults;

    private OffsetDateTime lastSeenAt;

    private String createdBy;

    private OffsetDateTime createdAt;

    private OffsetDateTime updatedAt;

    /** 撤销时间（非空 ⇒ 设备作废，认证拒绝） */
    private OffsetDateTime revokedAt;

    private Integer deleted;
}
