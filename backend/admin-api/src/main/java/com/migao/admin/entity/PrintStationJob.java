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
 * 打印站任务（V240，issue #9871）。对应表：{@code print_station_jobs}。
 *
 * <p>一条 = 一次「把某张单据打印到某打印站的某台打印机」。状态机：
 * {@code pending → dispatched → printing → succeeded}，任一步失败 → {@code failed}（终态）。
 * 无数据库队列：创建任务时若打印站离线直接拒绝（{@code 409}），不排队等人。</p>
 *
 * <p>打印页 token 只存 SHA-256（{@code print_token_hash}），明文只进 SSE 下发的那条 URL；
 * 短时效（10 分钟）+ 一次性（{@code consumePrintToken} 原子消费）。</p>
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
@TableName("print_station_jobs")
public class PrintStationJob {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    private Long stationId;

    /** 目标打印机名（= 打印站上报的 Windows 打印机名，原样回传） */
    private String printerName;

    /** 单据位：quotation / sales / processing / labels */
    private String docTarget;

    private String orderId;

    /** 介质 id（真值在 print-media.json；这里只存 id，不复制 mm 数） */
    private String mediaId;

    private String printTokenHash;

    private OffsetDateTime printTokenExpiresAt;

    private OffsetDateTime printTokenUsedAt;

    /** pending / dispatched / printing / succeeded / failed */
    private String status;

    private String errorMessage;

    private String createdBy;

    private OffsetDateTime createdAt;

    private OffsetDateTime dispatchedAt;

    private OffsetDateTime printingAt;

    private OffsetDateTime finishedAt;

    private Integer deleted;
}
