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

import java.time.OffsetDateTime;
import java.util.List;

/** 账单图片导入批次（V264，issue #10479）。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName(value = "finance_statement_imports", autoResultMap = true)
public class FinanceStatementImport {

    @TableId(type = IdType.ASSIGN_UUID)
    private String id;

    private Long tenantId;
    private String channel;

    @TableField(typeHandler = JacksonTypeHandler.class)
    private List<String> imageUrls;

    private String importedBy;
    private OffsetDateTime importedAt;
    private Integer recognizedCount;
    private Integer insertedCount;
    private Integer duplicateCount;
    private Integer skippedCount;
}
