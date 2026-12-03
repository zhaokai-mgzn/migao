package com.migao.admin.controller;

import com.migao.admin.dto.ApiResponse;
import com.migao.admin.entity.KnowledgeGap;
import com.migao.admin.security.RequirePermission;
import com.migao.admin.service.KnowledgeGapService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 知识缺口（issue #9523）：顾客问过但知识库没答上的问题清单。
 *
 * <ul>
 *   <li>{@code GET  /api/admin/knowledge/gaps?days=30&limit=50} → 待补清单（按被问次数倒序）</li>
 *   <li>{@code POST /api/admin/knowledge/gaps/{id}/ignore} → 忽略（不删除，留行可追溯）</li>
 * </ul>
 *
 * <p>读面 {@code knowledge:view}、忽略 {@code knowledge:manage} —— 与知识卡片同码，
 * 不新造权限码（新码没有岗位持有 ⇒ 接口对所有人 403）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/knowledge/gaps")
@RequiredArgsConstructor
public class KnowledgeGapController {

    private final KnowledgeGapService knowledgeGapService;

    @GetMapping
    @RequirePermission("knowledge:view")
    public ApiResponse<List<KnowledgeGap>> list(
            @RequestParam(defaultValue = "30") int days,
            @RequestParam(defaultValue = "50") int limit) {
        return ApiResponse.success(knowledgeGapService.list(days, limit));
    }

    @PostMapping("/{id}/ignore")
    @RequirePermission("knowledge:manage")
    public ApiResponse<KnowledgeGap> ignore(@PathVariable String id) {
        return ApiResponse.success(knowledgeGapService.ignore(id));
    }
}
