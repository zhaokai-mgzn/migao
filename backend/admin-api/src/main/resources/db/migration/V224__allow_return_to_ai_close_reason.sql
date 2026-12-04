-- issue #9556：`return_to_ai` / `return_to_ai_direct` 一直被 CHECK 约束拒绝。
--
-- 现场（2026-12-03）：`return-to-ai` 已成功让企微走完 2→3→4，但本地关段时：
--   ERROR: new row for relation "kf_session_remote" violates check constraint
--          "ck_kf_session_remote_close_reason"
-- 因为 V217 的约束只允许 ('human_end','api_end','expired_48h')，而 #9436 起代码写的是
-- 'return_to_ai'（#9549 又加了 'return_to_ai_direct'）⇒ 这条救援路径**从来没关过段**，
-- 每次都把企微已结束的会话留在本地「当前段」里（closed_at 仍为 NULL）。
--
-- 口径：close_reason 是**枚举台账**，新增原因必须同批放行；约束只放行代码里真会写的值。
ALTER TABLE kf_session_remote DROP CONSTRAINT IF EXISTS ck_kf_session_remote_close_reason;
ALTER TABLE kf_session_remote ADD CONSTRAINT ck_kf_session_remote_close_reason
    CHECK (close_reason IS NULL OR close_reason IN (
        'human_end', 'api_end', 'expired_48h', 'return_to_ai', 'return_to_ai_direct'
    ));
