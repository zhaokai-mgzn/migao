package com.migao.admin.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.migao.admin.entity.KnowledgeGap;
import org.apache.ibatis.annotations.Mapper;

/** 知识缺口 Mapper（issue #9523）：写面在 ai-agent 侧，本层只读 + 状态忽略。 */
@Mapper
public interface KnowledgeGapMapper extends BaseMapper<KnowledgeGap> {
}
