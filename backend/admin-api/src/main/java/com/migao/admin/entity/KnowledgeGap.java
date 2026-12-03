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
 * 知识缺口（issue #9523，迁移 V223）。
 *
 * <p>一行 = 「本租户被问到 N 次、但知识库没答上」的归一化 query。写面在 ai-agent
 * （`app/knowledge/gaps.py`，未命中的旁路），本实体只服务商家端读面与「忽略」动作。</p>
 *
 * <p><b>不含会话 / 顾客标识</b>：缺口清单回答「缺什么知识」，不回答「谁问的」。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("knowledge_gaps")
public class KnowledgeGap {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long tenantId;

    /** 归一化后的 query（折叠空白、≤100 字；PII 已在写入侧整条拒绝） */
    private String queryText;

    /** 调用方给的分类提示（可空） */
    private String category;

    /** 被问次数（同 query upsert 累加） */
    private Integer hitCount;

    /** open = 待补知识；ignored = 商家已忽略（留行可追溯） */
    private String status;

    private OffsetDateTime firstSeenAt;

    private OffsetDateTime lastSeenAt;
}
