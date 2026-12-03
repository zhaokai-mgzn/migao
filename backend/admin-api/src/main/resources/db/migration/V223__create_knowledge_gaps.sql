-- V223 / issue #9523：知识缺口（C 端「问过但没答上」的输入面）
--
-- ## 一句话
-- `knowledge_search` 命中不到卡片时，把**归一化后的 query** 按租户累加一行；
-- 商家在知识页「知识缺口」里按被问次数补卡。这是 C 端飞轮缺的那一环：
-- 现有度量只回答「AI 解决了多少」，回答不了「我们到底缺什么知识」。
--
-- ## 为什么按 `(tenant_id, query_text)` 唯一
-- 同一句话被问 N 次 ⇒ 一行 `hit_count=N`（不是 N 行）：商家要的是排序清单，
-- 不是逐次日志；也避免一次线上高峰把表撑成流水账。
--
-- ## 隐私（写面在 ai-agent 侧另有一次拦截）
-- `query_text` 是**顾客原话**的子串 ⇒ 落库前已在 `app/knowledge/gaps.py` 拒绝
-- 手机号 / 邮箱 / 身份证形态，并截断到 100 字；本表不存会话 id / 顾客 id。
--
-- ## 幂等
-- 全部 `IF NOT EXISTS`；可重复执行。
--
-- ## 回滚（登记，不落码）
-- DROP TABLE IF EXISTS knowledge_gaps;

CREATE TABLE IF NOT EXISTS knowledge_gaps (
    id BIGSERIAL PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    query_text VARCHAR(100) NOT NULL,
    category VARCHAR(32),
    hit_count INTEGER NOT NULL DEFAULT 1,
    status VARCHAR(16) NOT NULL DEFAULT 'open',
    first_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_knowledge_gaps_status CHECK (status IN ('open', 'ignored')),
    CONSTRAINT uk_knowledge_gaps_query UNIQUE (tenant_id, query_text)
);

COMMENT ON TABLE knowledge_gaps IS
    '知识缺口（issue #9523）：knowledge_search 未命中的归一化 query，按 (tenant_id, query_text) 累加 hit_count。';

CREATE INDEX IF NOT EXISTS idx_knowledge_gaps_open
    ON knowledge_gaps (tenant_id, status, hit_count DESC, last_seen_at DESC);
