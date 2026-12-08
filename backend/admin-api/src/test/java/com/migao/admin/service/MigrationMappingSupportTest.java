// case_ids: MIG-011, MIG-013

package com.migao.admin.service;

import com.migao.admin.dto.MigrationField;
import com.migao.admin.dto.MappingSuggestion;
import com.migao.admin.exception.BusinessException;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 迁移映射算法的**唯一实现点**（issue #9761，从客户导入抽出）。
 *
 * <p>三类资源共用这套「谁赢」的规则：精确表头优先于包含匹配、同一源列/目标字段只映射一次、
 * AI 只补空位且非法建议一律丢弃。各写一份必然出现「同一份表头在库存页和订单页映射不同」，
 * 而两边都"看起来能用" —— 没有任何运行期断言会因此变红。</p>
 */
class MigrationMappingSupportTest {

    private static final List<MigrationField> FIELDS = List.of(
            new MigrationField("displayName", "名称", true, "string", List.of("客户名称", "客户")),
            new MigrationField("vipLevel", "等级", false, "string", List.of("客户等级")),
            new MigrationField("phone", "电话", false, "string", List.of("手机号")));

    @Test
    void exactHeaderWinsOverGenericAlias() {
        List<MappingSuggestion> suggestions = MigrationMappingSupport.deterministic(
                FIELDS, List.of("客户等级", "客户"));

        assertThat(suggestions).extracting(MappingSuggestion::targetField)
                .containsExactly("vipLevel", "displayName");
        assertThat(suggestions).extracting(MappingSuggestion::sourceIndex)
                .containsExactly(0, 1);
    }

    @Test
    void fuzzyContainmentIsUsedWhenExactIsAbsent() {
        List<MappingSuggestion> suggestions = MigrationMappingSupport.deterministic(
                FIELDS, List.of("客户名称（全称）", "联系手机号"));

        assertThat(suggestions).extracting(MappingSuggestion::targetField)
                .contains("displayName", "phone");
        assertThat(suggestions.get(0).confidence()).isLessThan(1.0);
    }

    @Test
    void aiOnlyFillsEmptySlotsAndDropsInvalidSuggestions() {
        List<MappingSuggestion> deterministic = MigrationMappingSupport.deterministic(
                FIELDS, List.of("客户"));
        MigrationAiClient.Result ai = new MigrationAiClient.Result(List.of(
                new MappingSuggestion(0, "客户", "phone", 0.9, "同一源列重复"),
                new MappingSuggestion(1, "手机号", "phone", 0.9, "补空位"),
                new MappingSuggestion(2, "编造", "unknownField", 0.9, "未知字段"),
                new MappingSuggestion(9, "越界", "vipLevel", 0.9, "越界下标"),
                new MappingSuggestion(2, "低置信", "vipLevel", 0.2, "低置信度")
        ), false, "");

        List<MappingSuggestion> merged = MigrationMappingSupport.merge(
                deterministic, ai, List.of("客户", "手机号", "其它"), FIELDS);

        assertThat(merged).extracting(MappingSuggestion::targetField)
                .containsExactly("displayName", "phone");
        assertThat(merged).extracting(MappingSuggestion::sourceHeader)
                .containsExactly("客户", "手机号");
    }

    @Test
    void parseMappingRejectsEveryKnownBadShape() {
        List<String> headers = List.of("客户", "手机号");
        List<MigrationField> fields = List.of(
                new MigrationField("displayName", "名称", true, "string", List.of()),
                new MigrationField("phone", "电话", false, "string", List.of()));

        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping("", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("缺少列映射");
        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping("not-json", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("不是合法 JSON");
        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping("{\"noSuch\":0}", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("未知目标字段");
        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping("{\"displayName\":9}", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("下标越界");
        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping(
                "{\"displayName\":0,\"phone\":0}", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("同一源列");
        assertThatThrownBy(() -> MigrationMappingSupport.parseMapping("{\"phone\":1}", headers, fields))
                .isInstanceOf(BusinessException.class).hasMessageContaining("缺少必填字段映射");
    }

    @Test
    void parseMappingReturnsTargetToSourceIndex() {
        List<String> headers = List.of("客户", "手机号");
        List<MigrationField> fields = List.of(
                new MigrationField("displayName", "名称", true, "string", List.of()),
                new MigrationField("phone", "电话", false, "string", List.of()));

        Map<String, Integer> mapping = MigrationMappingSupport.parseMapping(
                "{\"displayName\":0,\"phone\":1}", headers, fields);

        assertThat(mapping).containsEntry("displayName", 0).containsEntry("phone", 1);
        assertThat(MigrationMappingSupport.value(List.of(" 张三 ", ""), mapping, "displayName"))
                .isEqualTo("张三");
        assertThat(MigrationMappingSupport.value(List.of(" 张三 ", ""), mapping, "phone")).isEmpty();
    }

    @Test
    void normalizeFoldsFullWidthWhitespaceAndPunctuation() {
        assertThat(MigrationMappingSupport.normalize(" 客户名称（全称） "))
                .isEqualTo(MigrationMappingSupport.normalize("客户名称全称"));
        assertThat(MigrationMappingSupport.normalize("ＳＫＵ－编码")).isEqualTo("sku编码");
        assertThat(MigrationMappingSupport.normalize("")).isEmpty();
    }
}
