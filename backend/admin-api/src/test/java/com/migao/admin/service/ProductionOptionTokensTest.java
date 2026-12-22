// case_ids: PG-018, PG-096, PP-011
package com.migao.admin.service;

import com.migao.admin.entity.ProcessingSetPartToken;
import com.migao.admin.mapper.ProcessingSetPartTokenMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;

/**
 * 专属件码读写助手（V260 / issue #10438）—— 从 ProductionService 拆出的类，确保读面/撤销分流不与成品码串行。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ProductionOptionTokens 专属件码助手")
class ProductionOptionTokensTest {

    private static final Long TENANT = 1L;

    @Mock
    private ProcessingSetPartTokenMapper mapper;

    private static ProcessingSetPartToken token(String id, String itemId, String kind, String optionName) {
        return ProcessingSetPartToken.builder()
                .id(id).tenantId(TENANT).orderItemId(itemId)
                .pieceKind(kind).optionName(optionName)
                .token("tok-" + id).shortCode("SC" + id)
                .deleted(0).build();
    }

    @Test
    @DisplayName("读面 option_codes：逐件带 label / 自己的 token / 短码 / 自己拼出的码")
    void optionCodeViewsCarryOwnCodeAndLabel() {
        List<ProcessingSetPartToken> rows = List.of(
                token("opt1", "item-1", ProcessingSetPartToken.KIND_OPTION, "余料带回"),
                token("opt2", "item-1", ProcessingSetPartToken.KIND_OPTION, "绑带"));

        List<Map<String, Object>> codes = ProductionOptionTokens.optionCodeViews(
                rows, token -> "https://app.migaozn.com/s/" + token.getShortCode());

        assertThat(codes).hasSize(2);
        assertThat(codes.get(0))
                .containsEntry("label", "余料带回")
                .containsEntry("part_token", "tok-opt1")
                .containsEntry("part_short_code", "SCopt1")
                .containsEntry("scan_url", "https://app.migaozn.com/s/SCopt1");
        assertThat(codes.get(1)).containsEntry("label", "绑带");
        assertThat(ProductionOptionTokens.optionCodeViews(null, token -> null)).isEmpty();
    }

    @Test
    @DisplayName("同一部位同时有成品码与专属码：part / option 分桶互不污染")
    void partAndOptionBucketsDoNotCross() {
        ProcessingSetPartToken part = token("part1", "item-1", ProcessingSetPartToken.KIND_PART, "");
        ProcessingSetPartToken option = token("opt1", "item-1", ProcessingSetPartToken.KIND_OPTION, "绑带");

        Map<String, ProcessingSetPartToken> parts = ProductionOptionTokens.partTokensByItemId(List.of(option, part));
        assertThat(parts).containsOnlyKeys("item-1");
        assertThat(parts.get("item-1")).isSameAs(part);

        Map<String, List<ProcessingSetPartToken>> options =
                ProductionOptionTokens.optionTokensByItemId(List.of(option, part));
        assertThat(options).containsOnlyKeys("item-1");
        assertThat(options.get("item-1")).containsExactly(option);
    }

    @Test
    @DisplayName("撤销补码按件类型分流：专属件带 optionName，成品件走原口径")
    void fillRevokedDispatchesByPieceKind() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-22T10:00:00+08:00");
        ProcessingSetPartToken option = token("opt1", "item-1", ProcessingSetPartToken.KIND_OPTION, "余料带回");
        option.setSetId("set-1");
        ProcessingSetPartToken part = token("part1", "item-2", ProcessingSetPartToken.KIND_PART, "");
        part.setSetId("set-2");

        ProductionOptionTokens.fillRevoked(mapper, option, TENANT, now);
        ProductionOptionTokens.fillRevoked(mapper, part, TENANT, now);

        verify(mapper).fillMissingOptionToken(eq(TENANT), eq("set-1"), eq("item-1"), eq("余料带回"),
                anyString(), eq(now));
        verify(mapper).fillMissingToken(eq(TENANT), eq("set-2"), eq("item-2"), anyString(), eq(now));
    }
}
