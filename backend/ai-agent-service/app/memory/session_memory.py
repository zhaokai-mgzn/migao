"""
AI 智能客服系统 - 会话记忆管理

管理会话消息（短期记忆），存储于 PostgreSQL 的 session_messages 表
"""

import json
import uuid
from datetime import datetime, timezone
from typing import Optional, List, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError
from loguru import logger

from app.memory.session_state_store import SessionStateStore

# 单次自动关闭扫描的会话数上限（issue #2915）
# 服务停机数小时/时间戳异常导致的大量积压会话分多轮消化，避免一次性批量误杀
# "正在沟通中"的会话（线上教训：89 个会话在部署过渡期被一批关闭）。
AUTO_CLOSE_SCAN_LIMIT = 25


#: 引用 `sessions(id)` 的子表（issue #9788）：**删会话时必须先按此顺序清空**。
#:
#: 为什么要有这张表：`sessions` 是父表，工具调用会往 `playbook_reproductions` /
#: `session_states` 写行 ⇒ 只删 messages + sessions 会撞外键（生产 500 实测）。
#: 顺序 = 子 → 父（先删最子层，再删会话）。
#: 🔴 新增引用 `sessions(id)` 的表**必须**登记在这里 —— 判据 =
#: `tests/test_session_memory.py::test_child_table_ledger_covers_schema_fks`（读 schema.sql 反查）。
SESSION_CHILD_TABLES: tuple[tuple[str, str], ...] = (
    ("playbook_reproductions", "session_id"),
    ("playbook_reproductions", "ai_session_id"),
    ("session_states", "session_id"),
    ("kf_outbox", "session_id"),
    ("kf_handoff", "session_id"),
    ("kf_send_budget", "session_id"),
    ("kf_session_remote", "session_id"),
)


class SessionMemory:
    """会话消息管理（短期记忆）"""
    
    def __init__(self, db_session: Optional[AsyncSession] = None):
        """
        初始化 SessionMemory
        
        Args:
            db_session: 可选的数据库会话，如果不传则每次操作创建新会话
        """
        self._db = db_session
    
    async def _get_session(self) -> AsyncSession:
        """获取数据库会话"""
        if self._db is not None:
            return self._db
        # 创建新会话（用于依赖注入场景）
        from app.utils.database import AsyncSessionLocal
        return AsyncSessionLocal()
    
    def _generate_session_id(self) -> str:
        """生成会话 ID"""
        return f"sess_{uuid.uuid4().hex[:16]}"
    
    def _generate_message_id(self) -> str:
        """生成消息 ID"""
        return f"msg_{uuid.uuid4().hex[:16]}"
    
    def _now_iso(self) -> str:
        """获取当前时间 ISO 格式"""
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    def _now(self) -> datetime:
        """获取当前 UTC 时间（timezone-aware，asyncpg 需要）

        生产缺陷（sess_60238786c0694dbc 实证）：naive datetime.utcnow() 经
        asyncpg 写入 timestamptz 列时按连接时区（Asia/Shanghai）解读再转 UTC，
        落库偏移 8h（created_at 早于 started_at 倒挂）。必须返回 aware UTC。
        """
        return datetime.now(timezone.utc)

    @staticmethod
    def _estimate_tokens(text: str) -> int:
        """估算文本的 token 数量（MiniMax BPE 近似，待校准）

        MiniMax tokenizer 系数待校准。当前使用 Qwen 时代的 0.55 近似值。
        使用 len(text) * 0.55 作为折中近似，误差在 ±15% 内。
        对于 token 预算控制（非精确计费）已足够准确。

        Args:
            text: 待估算的文本

        Returns:
            int: 估算的 token 数量，最小为 1
        """
        if not text:
            return 0
        return max(1, int(len(text) * 0.55))
    
    async def create_session(
        self, 
        tenant_id: int, 
        customer_id: str, 
        title: Optional[str] = None,
        channel: str = "web"
    ) -> str:
        """
        创建新会话，返回 session_id
        
        Args:
            tenant_id: 租户 ID
            customer_id: 客户 ID
            title: 会话标题（存储在 metadata JSON 中）
            channel: 渠道类型 (wechat_mini / wechat_h5 / web)
            
        Returns:
            str: 新创建的会话 ID
        """
        session_id = self._generate_session_id()
        now = self._now()
        
        # 自动生成标题
        if not title:
            title = f"会话 {now.strftime('%Y-%m-%d')}"
        
        # sessions 表无 title 列，存入 metadata JSON
        import json
        metadata = json.dumps({"title": title})
        
        # 使用原始 SQL 插入会话记录
        # 表结构: sessions(id, tenant_id, customer_id, channel, status, metadata, created_at, updated_at)
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    INSERT INTO sessions (id, tenant_id, customer_id, channel, status, metadata, created_at, updated_at)
                    VALUES (:id, :tenant_id, :customer_id, :channel, 'active', CAST(:metadata AS jsonb), :created_at, :updated_at)
                """)
                await db.execute(sql, {
                    "id": session_id,
                    "tenant_id": tenant_id,
                    "customer_id": customer_id,
                    "channel": channel,
                    "metadata": metadata,
                    "created_at": now,
                    "updated_at": now,
                })
                await db.commit()
                logger.info(f"[session-memory] Session created | session_id={session_id} tenant={tenant_id}")
                return session_id
            except IntegrityError as e:
                # #7340：共享云建会话 500 的根因常是 constraints（如
                # `sessions_tenant_id_fkey`）= 评测租户不存在。先把约束名打进日志，
                # 避免下一次只看到裸 `Internal Server Error` 再从头猜。
                await db.rollback()
                orig = getattr(e, "orig", None)
                constraint = getattr(orig, "constraint_name", None) or "unknown"
                sqlstate = getattr(orig, "sqlstate", None) or "unknown"
                logger.error(
                    "[session-memory] IntegrityError | session_id=%s tenant=%s "
                    "constraint=%s sqlstate=%s error=%s",
                    session_id, tenant_id, constraint, sqlstate, e,
                    exc_info=True,
                )
                raise
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] Transaction rolled back | session_id={session_id} error={e}")
                logger.error(f"[session-memory] Operation failed | session_id={session_id} error={type(e).__name__}: {e}", exc_info=True)
                raise

    async def update_session_title(self, session_id: str, title: str) -> bool:
        """更新会话标题（存储在 metadata JSON 中）"""
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                import json as _json
                sql = text("""
                    UPDATE sessions
                    SET metadata = jsonb_set(
                        COALESCE(metadata, '{}'::jsonb),
                        '{title}',
                        CAST(:title_json AS jsonb)
                    ),
                    updated_at = :now
                    WHERE id = :session_id
                """)
                await db.execute(sql, {
                    "session_id": session_id,
                    "title_json": _json.dumps(title),
                    "now": self._now(),
                })
                await db.commit()
                return True
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] update_session_title failed: {e}")
                return False

    async def save_message(
        self, 
        session_id: str, 
        role: str, 
        content: str, 
        tool_calls: Optional[List[dict]] = None,
        tenant_id: Optional[int] = None,
        content_type: str = "text",
        extra_metadata: Optional[Dict[str, Any]] = None,
        interactive: Optional[Dict[str, Any]] = None,
        tool_results: Optional[List[dict]] = None,
    ) -> str:
        """
        保存消息到 session_messages 表
        
        Args:
            session_id: 会话 ID
            role: 消息角色 (user / assistant / system / tool)
            content: 消息内容
            tool_calls: Tool 调用信息（存储在 metadata JSON 中）
            tenant_id: 租户 ID（可选）
            content_type: 内容类型 (text / mixed / image / card 等)
            extra_metadata: 额外的 metadata 字段（如 images 等）
            interactive: 交互组件载荷（choice/confirm/form，存 metadata.interactive，
                用于历史回放渲染只读/可交互变体，issue #3036）
            tool_results: 工具**执行结果**元信息（工具名 / 成败 / 错误码，存
                metadata.tool_results，与 metadata.tool_calls 逐项对齐；默认 None =
                不写该键，向后兼容，issue #4052）
            
        Returns:
            str: 消息 ID
        """
        message_id = self._generate_message_id()
        now = self._now()
        
        # session_messages 表无 tool_calls / user_id 列，tool_calls 存入 metadata
        import json
        meta_dict = {}
        if tool_calls:
            meta_dict["tool_calls"] = tool_calls
        # 工具执行结果元信息（issue #4052）：与 tool_calls 逐项对齐，
        # 让会话记录能区分「调了工具」与「工具成了」（此前只记 tool_calls）
        if tool_results:
            meta_dict["tool_results"] = tool_results
        # 交互组件载荷落库：历史回放按 interactive_answered 渲染只读/可交互变体（issue #3036）
        if interactive:
            meta_dict["interactive"] = interactive
            meta_dict["interactive_answered"] = False
        if extra_metadata:
            meta_dict.update(extra_metadata)
        metadata = json.dumps(meta_dict) if meta_dict else "{}"

        # 估算 token 数（content + metadata 中的 tool_calls 序列化文本）
        token_text = content or ""
        if tool_calls:
            token_text += json.dumps(tool_calls, ensure_ascii=False)
        token_count = self._estimate_tokens(token_text)

        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    INSERT INTO session_messages
                    (id, session_id, role, content_type, content, metadata, tenant_id, token_count, created_at)
                    VALUES (:id, :session_id, :role, :content_type, :content, CAST(:metadata AS jsonb), :tenant_id, :token_count, :created_at)
                """)
                await db.execute(sql, {
                    "id": message_id,
                    "session_id": session_id,
                    "role": role,
                    "content_type": content_type,
                    "content": content,
                    "metadata": metadata,
                    "tenant_id": tenant_id,
                    "token_count": token_count,
                    "created_at": now,
                })
                
                # 更新会话的 updated_at
                update_sql = text("""
                    UPDATE sessions 
                    SET updated_at = :updated_at 
                    WHERE id = :session_id
                """)
                await db.execute(update_sql, {
                    "session_id": session_id,
                    "updated_at": self._now(),
                })
                
                await db.commit()
                logger.debug(f"[session-memory] Message saved | session_id={session_id} role={role}")
                logger.debug(f"[session-memory] Session updated | session_id={session_id}")
                return message_id
            except IntegrityError as e:
                # #7340：共享云建会话 500 的根因常是 constraints（如
                # `sessions_tenant_id_fkey`）= 评测租户不存在。先把约束名打进日志，
                # 避免下一次只看到裸 `Internal Server Error` 再从头猜。
                await db.rollback()
                orig = getattr(e, "orig", None)
                constraint = getattr(orig, "constraint_name", None) or "unknown"
                sqlstate = getattr(orig, "sqlstate", None) or "unknown"
                logger.error(
                    "[session-memory] IntegrityError | session_id=%s tenant=%s "
                    "constraint=%s sqlstate=%s error=%s",
                    session_id, tenant_id, constraint, sqlstate, e,
                    exc_info=True,
                )
                raise
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] Transaction rolled back | session_id={session_id} error={e}")
                logger.error(f"[session-memory] Operation failed | session_id={session_id} error={type(e).__name__}: {e}", exc_info=True)
                raise
    
    async def get_history(
        self, 
        session_id: str, 
        limit: int = 20
    ) -> List[Dict[str, Any]]:
        """
        获取会话历史消息
        
        Args:
            session_id: 会话 ID
            limit: 返回消息数量限制
            
        Returns:
            List[dict]: 消息列表，按时间正序排列
        """
        logger.debug(f"[session-memory] Loading messages | session_id={session_id}")
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    SELECT id, session_id, role, content_type, content, metadata, created_at
                    FROM session_messages
                    WHERE session_id = :session_id
                    ORDER BY created_at DESC
                    LIMIT :limit
                """)
                result = await db.execute(sql, {
                    "session_id": session_id,
                    "limit": limit,
                })
                rows = result.fetchall()
                
                # 转换为字典列表并反转顺序（正序）
                messages = []
                for row in reversed(rows):
                    # 从 metadata 中提取 tool_calls（降级处理）
                    metadata = row[5] or {}
                    tool_calls = metadata.get("tool_calls") if isinstance(metadata, dict) else None
                    # 交互组件载荷 + 已答标记（issue #3036：历史回放透传）
                    interactive = metadata.get("interactive") if isinstance(metadata, dict) else None
                    interactive_answered = False
                    if isinstance(metadata, dict):
                        interactive_answered = metadata.get("interactive_answered", False) is True
                    messages.append({
                        "id": row[0],
                        "session_id": row[1],
                        "role": row[2],
                        "content_type": row[3],
                        "content": row[4],
                        "tool_calls": tool_calls,
                        "interactive": interactive,
                        "interactive_answered": interactive_answered,
                        "metadata": metadata,
                        "created_at": row[6],
                    })
                
                return messages
            except Exception as e:
                logger.error(f"[session-memory] Operation failed | session_id={session_id} error={type(e).__name__}: {e}", exc_info=True)
                return []

    async def mark_last_interactive_answered(self, session_id: str) -> None:
        """把会话中最近一条带 interactive 且未答复的 assistant 消息标记为已答复。

        语义（issue #3036）：用户发出一轮新消息（含点击 choice/confirm/form 按钮
        产生的消息、__PAGE__ 翻页）后，上一条交互组件即视为已答复——前端据此
        渲染只读变体，防止 FAB 重开/会话切换后卡片「复活」导致重复提交。

        Args:
            session_id: 会话 ID
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    UPDATE session_messages
                    SET metadata = jsonb_set(
                        COALESCE(metadata, '{}'::jsonb),
                        '{interactive_answered}',
                        'true'::jsonb,
                        true
                    )
                    WHERE id = (
                        SELECT id FROM session_messages
                        WHERE session_id = :session_id
                          AND role = 'assistant'
                          AND metadata ? 'interactive'
                          AND NOT COALESCE((metadata->>'interactive_answered')::boolean, false)
                        ORDER BY created_at DESC
                        LIMIT 1
                    )
                """)
                await db.execute(sql, {"session_id": session_id})
                await db.commit()
                logger.debug(f"[session-memory] Interactive marked answered | session_id={session_id}")
            except Exception as e:
                await db.rollback()
                logger.warning(
                    f"[session-memory] mark_interactive_answered failed | session={session_id} error={e}"
                )

    async def get_history_by_tokens(
        self,
        session_id: str,
        max_tokens: int = 8000,
        min_messages: int = 4,
    ) -> tuple[List[Dict[str, Any]], bool]:
        """按 token 预算加载会话历史消息

        从最新消息往前累加 token_count，直到达到 max_tokens 预算。
        如果早期消息被截断，返回 needs_compression=True 供调用方
        决定是否压缩。

        Args:
            session_id: 会话 ID
            max_tokens: token 预算上限（默认 8000）
            min_messages: 最少保留消息数（防止截断过狠）

        Returns:
            tuple[List[dict], bool]:
                - 消息列表（按时间正序）
                - needs_compression: 是否有消息被截断需要压缩
        """
        logger.debug(
            f"[session-memory] Loading messages by tokens | "
            f"session={session_id} max_tokens={max_tokens}"
        )
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                # 查询最近 N 条消息，附带到当前行的累积 token 数
                sql = text("""
                    WITH ranked AS (
                        SELECT id, session_id, role, content_type, content,
                               metadata, token_count, created_at,
                               SUM(COALESCE(token_count, 0)) OVER (
                                   ORDER BY created_at DESC
                                   ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                               ) AS cumulative_tokens
                        FROM session_messages
                        WHERE session_id = :session_id
                        ORDER BY created_at DESC
                        LIMIT 200
                    )
                    SELECT id, session_id, role, content_type, content,
                           metadata, token_count, created_at, cumulative_tokens
                    FROM ranked
                    WHERE cumulative_tokens <= :max_tokens
                       OR cumulative_tokens <= (
                           SELECT COALESCE(MIN(cumulative_tokens), 0)
                           FROM ranked
                           WHERE cumulative_tokens > :max_tokens
                       ) + 0
                    ORDER BY created_at ASC
                """)
                result = await db.execute(sql, {
                    "session_id": session_id,
                    "max_tokens": max_tokens,
                })
                rows = result.fetchall()

                # 转换并检测截断
                messages = []
                for row in rows:
                    metadata = row[5] or {}
                    tool_calls = metadata.get("tool_calls") if isinstance(metadata, dict) else None
                    messages.append({
                        "id": row[0],
                        "session_id": row[1],
                        "role": row[2],
                        "content_type": row[3],
                        "content": row[4],
                        "tool_calls": tool_calls,
                        "metadata": metadata,
                        "token_count": row[6] or 0,
                        "created_at": row[7],
                    })

                # 还需要再查一次来确认是否有消息被截断
                # 统计该 session 的总消息数是否 > 返回数
                count_sql = text("""
                    SELECT COUNT(*) FROM session_messages WHERE session_id = :session_id
                """)
                count_result = await db.execute(count_sql, {"session_id": session_id})
                total_count = count_result.scalar() or 0
                needs_compression = total_count > len(messages) and len(messages) > min_messages

                total_tokens = sum(m.get("token_count", 0) for m in messages)
                logger.info(
                    f"[session-memory] History loaded by tokens | "
                    f"session={session_id} messages={len(messages)}/{total_count} "
                    f"tokens={total_tokens}/{max_tokens} "
                    f"needs_compression={needs_compression}"
                )
                return messages, needs_compression

            except Exception as e:
                logger.error(
                    f"[session-memory] get_history_by_tokens failed | "
                    f"session={session_id} error={type(e).__name__}: {e}",
                    exc_info=True,
                )
                # 降级：回退到硬编码 limit
                fallback = await self.get_history(session_id, limit=20)
                return fallback, True
    
    async def get_sessions(
        self, 
        tenant_id: int, 
        customer_id: str, 
        page: int = 1, 
        size: int = 20,
        status: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        获取客户的会话列表
        
        Args:
            tenant_id: 租户 ID
            customer_id: 客户 ID
            page: 页码，从 1 开始
            size: 每页数量
            status: 可选状态过滤（如 "active"）；None 时返回全部状态

        Returns:
            List[dict]: 会话列表
        """
        offset = (page - 1) * size
        status_filter = " AND s.status = :status" if status else ""
        
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                # 获取会话列表及消息数量、状态、最后一条消息、客户名称
                sql = text(f"""
                    SELECT 
                        s.id, s.tenant_id, s.customer_id, s.metadata,
                        s.created_at, s.updated_at,
                        COUNT(m.id) as message_count,
                        s.status,
                        (
                            SELECT SUBSTRING(sm.content FROM 1 FOR 100)
                            FROM session_messages sm
                            WHERE sm.session_id = s.id
                            ORDER BY sm.created_at DESC
                            LIMIT 1
                        ) as last_message,
                        u.nickname as customer_name
                    FROM sessions s
                    LEFT JOIN session_messages m ON s.id = m.session_id
                    LEFT JOIN users u ON s.customer_id = u.id
                    WHERE s.tenant_id = :tenant_id AND s.customer_id = :customer_id
                    {status_filter}
                    GROUP BY s.id, s.tenant_id, s.customer_id, s.metadata,
                             s.created_at, s.updated_at, s.status, u.nickname
                    ORDER BY s.updated_at DESC
                    LIMIT :limit OFFSET :offset
                """)
                params = {
                    "tenant_id": tenant_id,
                    "customer_id": customer_id,
                    "limit": size,
                    "offset": offset,
                }
                if status:
                    params["status"] = status
                result = await db.execute(sql, params)
                rows = result.fetchall()
                
                sessions = []
                for row in rows:
                    metadata = row[3] or {}
                    title = metadata.get("title") if isinstance(metadata, dict) else None
                    sessions.append({
                        "id": row[0],
                        "tenant_id": row[1],
                        "customer_id": row[2],
                        "title": title,
                        "metadata": metadata,
                        "created_at": row[4],
                        "updated_at": row[5],
                        "message_count": row[6],
                        "status": row[7] or "active",
                        "last_message": row[8],
                        "customer_name": row[9],
                    })
                
                return sessions
            except Exception as e:
                logger.error(f"[session-memory] Operation failed | session_id=list tenant={tenant_id} error={type(e).__name__}: {e}", exc_info=True)
                return []
    
    async def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        """
        获取单个会话信息
        
        Args:
            session_id: 会话 ID
            
        Returns:
            Optional[dict]: 会话信息，不存在则返回 None
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    SELECT id, tenant_id, customer_id, metadata, status, channel, created_at, updated_at
                    FROM sessions
                    WHERE id = :session_id
                """)
                result = await db.execute(sql, {"session_id": session_id})
                row = result.fetchone()
                
                if row:
                    metadata = row[3] or {}
                    title = metadata.get("title") if isinstance(metadata, dict) else None
                    return {
                        "id": row[0],
                        "tenant_id": row[1],
                        "customer_id": row[2],
                        "title": title,
                        "metadata": metadata,
                        "status": row[4],
                        "channel": row[5],
                        "created_at": row[6],
                        "updated_at": row[7],
                    }
                return None
            except Exception as e:
                logger.error(f"[session-memory] Operation failed | session_id={session_id} error={type(e).__name__}: {e}", exc_info=True)
                return None
    
    async def session_exists(self, session_id: str) -> bool:
        """
        检查会话是否存在
        
        Args:
            session_id: 会话 ID
            
        Returns:
            bool: 是否存在
        """
        session = await self.get_session(session_id)
        return session is not None

    async def touch_activity(self, session_id: str) -> bool:
        """刷新会话最后活动时间（last_activity_at），供 send 守卫调用。

        空闲判定基于 last_activity_at，替代"最后消息时间 or created_at 回退"。
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    UPDATE sessions
                    SET last_activity_at = :now,
                        updated_at = :now
                    WHERE id = :session_id
                """)
                await db.execute(sql, {
                    "session_id": session_id,
                    "now": self._now(),
                })
                await db.commit()
                return True
            except Exception as e:
                await db.rollback()
                logger.debug(f"[session-memory] touch_activity failed | session={session_id} error={e}")
                return False

    async def close_session(self, session_id: str) -> bool:
        """
        关闭会话：将 status 置为 'closed'，并记录 ended_at；不删除任何消息。

        Args:
            session_id: 会话 ID

        Returns:
            bool: 实际更新的会话是否存在（True 表示已关闭或本就 closed）
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    UPDATE sessions
                    SET status = 'closed',
                        ended_at = COALESCE(ended_at, :now),
                        updated_at = :now
                    WHERE id = :session_id
                """)
                result = await db.execute(sql, {
                    "session_id": session_id,
                    "now": self._now(),
                })
                await db.commit()
                affected = result.rowcount or 0

                # 会话末聚合落库（issue #2815）：关闭前先把累积的记忆候选写入 user_memories
                try:
                    await self._flush_pending_memories(session_id)
                except Exception:
                    pass  # flush 失败不影响主流程

                # 会话工作状态随关闭清理（会话管理重构 P1：SessionStateStore）
                try:
                    await SessionStateStore().clear(session_id)
                except Exception:
                    pass  # 清理失败不影响主流程

                logger.info(
                    f"[session-memory] Session closed | session_id={session_id} affected={affected}"
                )
                return affected > 0
            except Exception as e:
                await db.rollback()
                logger.error(
                    f"[session-memory] Close session failed | session_id={session_id} error={type(e).__name__}: {e}",
                    exc_info=True,
                )
                raise

    async def _flush_pending_memories(self, session_id: str) -> None:
        """会话末聚合落库：把 session_states 中累积的记忆候选写入 user_memories（issue #2815）。

        仅在关闭/删除会话前调用；候选载荷自带 tenant/user/agent_type，无需额外身份参数。
        任何异常不抛出（fire-and-forget 语义，不破坏关闭主流程）。

        issue #3357：flush 前先 drain 在途抽取任务——每轮抽取是 fire-and-forget 的
        LLM 调用，关闭若紧跟最后一轮（评测 harness / 用户说完就退出 / 坐席手动结束 /
        空闲回收）就会在抽取返回前 flush，候选为空 → 偏好静默丢失。drain 有超时上限，
        超时仅告警不阻塞关闭（在途任务不取消，避免丢候选并掩盖故障）。
        """
        try:
            from app.memory.extraction_tasks import drain_inflight_extractions
            await drain_inflight_extractions(session_id)
        except Exception as e:
            logger.warning(f"[session-memory] Drain in-flight memories failed | session={session_id} error={e}")
        try:
            from app.memory.extractor import flush_memories
            await flush_memories(session_id)
        except Exception as e:
            logger.warning(f"[session-memory] Flush pending memories failed | session={session_id} error={e}")

    async def close_other_active_sessions(
        self,
        tenant_id: int,
        customer_id: str,
        except_session_id: Optional[str] = None,
    ) -> int:
        """
        批量关闭某用户在某租户下其他 active 会话。

        Args:
            tenant_id: 租户 ID
            customer_id: 客户/用户 ID
            except_session_id: 排除该会话（一般是新创建/当前活跃的会话）

        Returns:
            int: 被关闭的会话数量
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                params = {
                    "tenant_id": tenant_id,
                    "customer_id": customer_id,
                    "now": self._now(),
                }
                exclude_clause = ""
                if except_session_id:
                    exclude_clause = "AND id <> :except_id"
                    params["except_id"] = except_session_id
                sql = text(f"""
                    UPDATE sessions
                    SET status = 'closed',
                        ended_at = COALESCE(ended_at, :now),
                        updated_at = :now
                    WHERE tenant_id = :tenant_id
                      AND customer_id = :customer_id
                      AND status = 'active'
                      {exclude_clause}
                """)
                result = await db.execute(sql, params)
                await db.commit()
                affected = result.rowcount or 0
                if affected > 0:
                    logger.info(
                        f"[session-memory] Closed other active sessions | "
                        f"tenant={tenant_id} user={customer_id} affected={affected} "
                        f"except={except_session_id}"
                    )
                return affected
            except Exception as e:
                await db.rollback()
                logger.error(
                    f"[session-memory] Close other active sessions failed | "
                    f"tenant={tenant_id} user={customer_id} error={type(e).__name__}: {e}",
                    exc_info=True,
                )
                return 0

    async def set_pending_skill(self, session_id: str, skill_name: str) -> bool:
        """持久化 pending_interact_skill（会话管理重构 P1：经 SessionStateStore）

        用于跨 graph 调用维持交互连续性。
        用户回应交互组件后，下一轮路由时加载此值跳过 L1/L2 分类。

        Args:
            session_id: 会话 ID
            skill_name: 当前 skill 名称；传 None 或空字符串则清除

        Returns:
            bool: 是否成功
        """
        # skill_name 为 None 或空时清除，防止 f'"None"' 被写入 JSON
        if not skill_name:
            return await self.clear_pending_skill(session_id)

        try:
            store = SessionStateStore()
            existing = await store.load(session_id) or {}
            existing["pending_skill"] = skill_name
            ok = await store.commit(session_id, existing)
            if ok:
                # 迁移兼容：清除 metadata 存量，避免双写漂移
                try:
                    await self._remove_metadata_key(session_id, "pending_skill")
                except Exception:
                    pass
            return ok
        except Exception as e:
            logger.warning(f"[session-memory] set_pending_skill failed: {e}")
            return False

    async def _remove_metadata_key(self, session_id: str, key: str) -> bool:
        """从 sessions.metadata 移除单个键（迁移期清理存量）"""
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    UPDATE sessions
                    SET metadata = COALESCE(metadata, '{}'::jsonb) - :key
                    WHERE id = :session_id
                """)
                await db.execute(sql, {"session_id": session_id, "key": key})
                await db.commit()
                return True
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] _remove_metadata_key failed: {e}")
                return False

    async def get_pending_skill(self, session_id: str) -> str:
        """读取 pending_interact_skill（store 优先，回退 metadata 存量）

        Args:
            session_id: 会话 ID

        Returns:
            str: skill 名称，无则空字符串
        """
        try:
            store = SessionStateStore()
            state = await store.load(session_id)
            if state and state.get("pending_skill"):
                return state["pending_skill"]
        except Exception as e:
            logger.warning(f"[session-memory] get_pending_skill store failed: {e}")

        # 迁移兼容：回退读取 metadata 存量
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    SELECT metadata->>'pending_skill' AS pending_skill
                    FROM sessions WHERE id = :session_id
                """)
                result = await db.execute(sql, {"session_id": session_id})
                row = result.fetchone()
                val = row[0] if row else ""
                return val or ""
            except Exception as e:
                logger.warning(f"[session-memory] get_pending_skill failed: {e}")
                return ""

    async def clear_pending_skill(self, session_id: str) -> bool:
        """清除 pending_interact_skill（store + metadata 存量）"""
        try:
            store = SessionStateStore()
            existing = await store.load(session_id)
            if existing:
                existing.pop("pending_skill", None)
                await store.commit(session_id, existing)
            else:
                await store.commit(session_id, {})
        except Exception as e:
            logger.warning(f"[session-memory] clear_pending_skill store failed: {e}")
        # 迁移兼容：清除 metadata 存量
        try:
            return await self._remove_metadata_key(session_id, "pending_skill")
        except Exception:
            return True

    # ── Plan State 读取（Plan-and-Execute 模式，仅保留读取路径）──

    async def get_plan_state(self, session_id: str) -> Optional[str]:
        """读取 P&E Plan 状态"""
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    SELECT COALESCE(metadata->>'plan_state', '') FROM sessions
                    WHERE id = :session_id
                """)
                result = await db.execute(sql, {"session_id": session_id})
                row = result.fetchone()
                return row[0] if row and row[0] else None
            except Exception as e:
                logger.warning(f"[session-memory] get_plan_state failed: {e}")
                return None

    # ── Vision Analysis Cache（会话管理重构 P1：经 SessionStateStore）──

    async def set_vision_analysis(self, session_id: str, analysis: str) -> bool:
        """缓存最近一次 Vision 图片分析结果，用于跨轮追问。

        存入 SessionStateStore（vision_analysis 字段），
        下次上传新图片时自动覆盖。
        """
        try:
            store = SessionStateStore()
            existing = await store.load(session_id) or {}
            existing["vision_analysis"] = analysis[:3000]  # 截断，避免膨胀
            ok = await store.commit(session_id, existing)
            if ok:
                # 迁移兼容：清除 metadata 存量
                try:
                    await self._remove_metadata_key(session_id, "vision_analysis")
                except Exception:
                    pass
            return ok
        except Exception as e:
            logger.warning(f"[session-memory] set_vision_analysis failed: {e}")
            return False

    async def get_vision_analysis(self, session_id: str) -> str:
        """获取缓存的 Vision 图片分析结果（store 优先，回退 metadata 存量）。"""
        try:
            store = SessionStateStore()
            state = await store.load(session_id)
            if state and state.get("vision_analysis"):
                return state["vision_analysis"]
        except Exception as e:
            logger.warning(f"[session-memory] get_vision_analysis store failed: {e}")

        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    SELECT COALESCE(metadata->>'vision_analysis', '') as va FROM sessions
                    WHERE id = :session_id
                """)
                result = await db.execute(sql, {"session_id": session_id})
                row = result.fetchone()
                va = (row[0] or "") if row else ""
                return va
            except Exception as e:
                logger.warning(f"[session-memory] get_vision_analysis failed: {e}")
                return ""

    async def clear_vision_analysis(self, session_id: str) -> bool:
        """清除 Vision 分析缓存（新图片上传时调用）。"""
        try:
            store = SessionStateStore()
            existing = await store.load(session_id)
            if existing:
                existing.pop("vision_analysis", None)
                await store.commit(session_id, existing)
            else:
                await store.commit(session_id, {})
        except Exception as e:
            logger.warning(f"[session-memory] clear_vision_analysis store failed: {e}")
        # 迁移兼容：清除 metadata 存量
        try:
            return await self._remove_metadata_key(session_id, "vision_analysis")
        except Exception:
            return True

    async def delete_session(self, session_id: str) -> bool:
        """
        删除会话及其所有消息
        
        Args:
            session_id: 会话 ID
            
        Returns:
            bool: 是否成功删除
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                # 会话末聚合落库（issue #2815）：删除前先 flush 候选记忆，避免丢失
                try:
                    await self._flush_pending_memories(session_id)
                except Exception:
                    pass  # flush 失败不影响主流程
                # 先删消息
                delete_messages_sql = text("""
                    DELETE FROM session_messages WHERE session_id = :session_id
                """)
                await db.execute(delete_messages_sql, {"session_id": session_id})

                # 🔴 issue #9788（生产实测）：`sessions(id)` 被多张子表外键引用 —— 只删
                # messages + sessions 时，**发过工具调用**的会话（会写 playbook_reproductions /
                # session_states）删除会撞外键 ⇒ 500。按 FK 子 → 父顺序清干净；对没有这些行的
                # 会话是幂等空删（普通会话行为不变）。
                # 清单的单一真值 = 模块常量 `SESSION_CHILD_TABLES`（类级守卫：
                # `tests/test_session_memory.py::test_child_table_ledger_covers_schema_fks`
                # 读 schema.sql 的 `REFERENCES sessions(id)` 反向核对 —— 新增子表漏登记即红）。
                # 清单要按**实际库结构**过滤（issue #9788 现场：测试库的 playbook_reproductions
                # 还没有 ai_session_id 列 ⇒ 无脑 DELETE 报 ProgrammingError，整事务回滚仍 500）。
                # 表名是模块常量，拼进 IN 列表无注入面。
                child_tables = sorted({table for table, _ in SESSION_CHILD_TABLES})
                in_list = ", ".join(f"'{t}'" for t in child_tables)
                existing = await db.execute(text(
                    "SELECT table_name, column_name FROM information_schema.columns "
                    "WHERE table_schema = current_schema() "
                    f"AND table_name IN ({in_list})"
                ))
                present = {(row[0], row[1]) for row in existing.fetchall()}
                for child_table, child_key in SESSION_CHILD_TABLES:
                    if (child_table, child_key) not in present:
                        continue
                    await db.execute(
                        text(f"DELETE FROM {child_table} WHERE {child_key} = :session_id"),
                        {"session_id": session_id},
                    )

                # 再删除会话
                delete_session_sql = text("""
                    DELETE FROM sessions WHERE id = :session_id
                """)
                await db.execute(delete_session_sql, {"session_id": session_id})
                
                await db.commit()
                logger.info(f"[session-memory] Session deleted | session_id={session_id}")
                return True
            except IntegrityError as e:
                # #7340：共享云建会话 500 的根因常是 constraints（如
                # `sessions_tenant_id_fkey`）= 评测租户不存在。先把约束名打进日志，
                # 避免下一次只看到裸 `Internal Server Error` 再从头猜。
                await db.rollback()
                orig = getattr(e, "orig", None)
                constraint = getattr(orig, "constraint_name", None) or "unknown"
                sqlstate = getattr(orig, "sqlstate", None) or "unknown"
                logger.error(
                    "[session-memory] IntegrityError | session_id=%s tenant=%s "
                    "constraint=%s sqlstate=%s error=%s",
                    session_id, tenant_id, constraint, sqlstate, e,
                    exc_info=True,
                )
                raise
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] Transaction rolled back | session_id={session_id} error={e}")
                logger.error(f"[session-memory] Operation failed | session_id={session_id} error={type(e).__name__}: {e}", exc_info=True)
                raise

    async def reopen_session(self, session_id: str) -> bool:
        """
        重新打开已关闭的会话：status 'closed' → 'active'，清除 ended_at。
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                sql = text("""
                    UPDATE sessions
                    SET status = 'active',
                        ended_at = NULL,
                        updated_at = :now
                    WHERE id = :session_id AND status = 'closed'
                """)
                result = await db.execute(sql, {
                    "session_id": session_id,
                    "now": self._now(),
                })
                await db.commit()
                affected = result.rowcount or 0
                logger.info(f"[session-memory] Session reopened | session_id={session_id}")
                return affected > 0
            except Exception as e:
                await db.rollback()
                logger.error(f"[session-memory] Reopen session failed | session_id={session_id} error={e}")
                raise

    async def cleanup_closed_sessions(self, older_than_days: int = 90) -> int:
        """
        清理超过指定天数的已关闭会话及其消息。
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                from datetime import timedelta
                cutoff = self._now() - timedelta(days=older_than_days)

                delete_messages_sql = text("""
                    DELETE FROM session_messages
                    WHERE session_id IN (
                        SELECT id FROM sessions
                        WHERE status = 'closed' AND updated_at < :cutoff
                    )
                """)
                await db.execute(delete_messages_sql, {"cutoff": cutoff})

                delete_sessions_sql = text("""
                    DELETE FROM sessions
                    WHERE status = 'closed' AND updated_at < :cutoff
                """)
                result = await db.execute(delete_sessions_sql, {"cutoff": cutoff})
                await db.commit()
                count = result.rowcount or 0
                logger.info(f"[session-memory] Cleaned up {count} closed sessions older than {older_than_days}d")
                return count
            except Exception as e:
                await db.rollback()
                logger.error(f"[session-memory] Cleanup failed error={e}")
                raise

    async def close_idle_sessions(self, idle_minutes: int = 720, limit: int = AUTO_CLOSE_SCAN_LIMIT) -> int:
        """
        自动关闭空闲超过指定分钟数的活跃会话。

        关闭条件：status='active' 且 last_activity_at 距现在超过 idle_minutes 分钟
        （last_activity_at 由 send 守卫刷新，V13 迁移回填存量）。
        关闭时同步清理会话工作状态（SessionStateStore），与手动 close 语义一致。

        limit（默认 AUTO_CLOSE_SCAN_LIMIT=25，issue #2915）：单次扫描最多关闭的会话数。
        积压（如服务停机数小时/时间戳异常）分多轮消化，避免一次性批量误杀大量
        "正在沟通中"的会话。

        Returns:
            int: 关闭的会话数量
        """
        async with await self._get_session() as db:
            try:
                from sqlalchemy import text
                from datetime import timedelta
                cutoff = self._now() - timedelta(minutes=idle_minutes)

                # 先取回将被关闭的 session_id（用于清理工作状态）
                # SQL LIMIT + 客户端截断双保险（测试/驱动差异下仍保证单次扫描不超限）
                select_sql = text("""
                    SELECT id FROM sessions
                    WHERE status = 'active'
                      AND COALESCE(last_activity_at, created_at) < :cutoff
                    LIMIT :limit
                """)
                rows = await db.execute(select_sql, {"cutoff": cutoff, "limit": limit})
                idle_ids = [r[0] for r in rows.fetchall()][:limit]
                if not idle_ids:
                    return 0

                # 基于 last_activity_at 判定空闲（替代最后消息时间 or created_at 回退）；
                # UPDATE 只针对本次限额内的会话（WHERE id = ANY(...)）
                sql = text("""
                    UPDATE sessions
                    SET status = 'closed',
                        ended_at = COALESCE(ended_at, :now),
                        updated_at = :now
                    WHERE id = ANY(:ids)
                """)
                result = await db.execute(sql, {
                    "now": self._now(),
                    "ids": idle_ids,
                })
                await db.commit()
                count = result.rowcount or 0

                # 会话末聚合落库（issue #2815）：先 flush 候选，再清工作状态
                for sid in idle_ids:
                    try:
                        await self._flush_pending_memories(sid)
                    except Exception:
                        pass  # flush 失败不影响主流程
                # 清理工作状态（决策②：close 后工作状态从空开始）
                for sid in idle_ids:
                    try:
                        await SessionStateStore().clear(sid)
                    except Exception:
                        pass  # 清理失败不影响主流程

                if count > 0:
                    logger.info(
                        f"[session-memory] Auto-closed {count} idle sessions "
                        f"(idle > {idle_minutes}min)"
                    )
                return count
            except Exception as e:
                await db.rollback()
                logger.warning(f"[session-memory] close_idle_sessions failed: {e}")
                return 0
