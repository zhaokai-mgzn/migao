// case_ids: KF-011, KF-054
package com.migao.admin.mapper;

import com.baomidou.mybatisplus.annotation.InterceptorIgnore;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

class KfSessionRemoteMapperTest {

    @Test
    @DisplayName("当前段唯一：并发建会话用部分索引冲突静默忽略")
    void insertIgnore() throws Exception {
        Method m = KfSessionRemoteMapper.class.getMethod("insertIgnore",
                String.class, Long.class, String.class, String.class);
        String sql = String.join(" ", m.getAnnotation(Insert.class).value());
        assertThat(sql).contains("INSERT INTO kf_session_remote")
                .contains("ON CONFLICT (open_kfid, external_userid) WHERE closed_at IS NULL DO NOTHING");
        assertThat(m.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }

    @Test
    @DisplayName("AI 列表排除已结束(4)，但 2/3 保留给分档（issue #9541）")
    void selectAiHandledExcludesOnlyClosedState() throws Exception {
        Method m = KfSessionRemoteMapper.class.getMethod("selectAiHandled", Long.class, int.class);
        String sql = String.join(" ", m.getAnnotation(Select.class).value());

        // 只排 4：2（企微待接入）/3（企微人工）必须可见，否则顾客会从工作台消失；
        // 它们的「不是 AI 接待」由前端按 state 分档表达（KfAiRow.badge/hint）
        assertThat(sql).contains("r.state <> 4");
        assertThat(sql).doesNotContain("r.state IN (0, 1)");
        assertThat(m.getAnnotation(InterceptorIgnore.class).tenantLine()).isEqualTo("true");
    }
}
