# case_ids: PG-099, MC-012
"""V275 / issue #10683：V273 在存量重复数据上建唯一索引失败 ⇒ 去重 + 重建终态索引。

## 病灶（测试环境实测）

V273（issue #10643）把件身份改为「商品行 + 件类型」；测试环境 `processing_set_part_tokens`
同一 `(tenant_id, order_item_id)` 有多条 `deleted = 0` 的 part 行 ⇒
`CREATE UNIQUE INDEX uk_set_part_tokens_part` 抛 `could not create unique index`，整条 V273 事务回滚、
新索引缺失 ⇒ `ProcessingSetPartTokenMapper.insertIgnoreConflict` 的 `ON CONFLICT (...) WHERE ...`
找不到冲突推断目标 ⇒ 批量派单 500。V273 已发布、字节不可改，故新增 V275：先去重，再逐句重建
V273 的全部终态索引与终态断言；即使本轮部署 V273 仍失败，V275 落地后新索引也可用。

## 本文件钉什么

| 面 | 判据 |
|---|---|
| 存在 / 账本 / 版本 | V275 存在、版本唯一、登记进指纹账本；**V273 的指纹逐字不变**（钉死） |
| 复制完整性（类级） | V273 的每一条 `DROP/CREATE INDEX` 语句在 V275 中逐句存在；终态断言点名的索引名集合相同 |
| 只软删 / 可追溯 | 可执行语句零 `DELETE FROM` / `TRUNCATE` / `DROP TABLE`；码表 4 处 `SET deleted = 1`（part/option/成品仓 part/option）；返工重复行不删，改 `cancelled` 并在 `reason` 追加保留单 id |
| 类级元守卫 | 活目录里任何**重建件唯一索引**的迁移（除冻结的历史豁免表）必须含去重（`ROW_NUMBER()` + 软删/收口），否则红；豁免表逐条承重 |
| 真库（V273 失败 → V275 恢复） | 造同键多行（码表 part/option、成品仓 part/option、返工 worker 未完结）⇒ 跑 V273 必失败且旧索引仍在；跑 V275 后每键仅 1 条 `deleted=0`、优先级/保留规则逐行成立、V273 全部终态索引在位、旧索引退场 |
| 真库幂等 | V273 已成功的库上连跑两遍 V275：两遍成功、逐行快照逐字相同（含 `updated_at`） |
| 注入式红证 | 把 part 件码去重的 `PARTITION BY` 注入回含 `set_id` ⇒ V275 建唯一索引失败（证明去重不是空跑） |

真库口径同 `test_v220_bot_name_column_default.py`：经 `realdb_binaries` 收口夹具 + `pg_cluster`
起一次性临时集群；缺 PG 时 CI 判红 / 本机显式 skip（全部在 `pg_cluster.require_pg`）。
"""
from __future__ import annotations

import json
import re
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from unit_ci_workflows._migration_paths import LIVE_DIR  # noqa: E402
from unit_ci_workflows import pg_cluster  # noqa: E402
from unit_ci_workflows.injection import inject  # noqa: E402

MIGRATION_NAME = "V275__dedupe_piece_keys_and_restore_v273_indexes.sql"
MIGRATION = LIVE_DIR / MIGRATION_NAME
V273_NAME = "V273__piece_key_order_item.sql"
V273 = LIVE_DIR / V273_NAME
LEDGER = Path(__file__).resolve().parent / "migration_fingerprints.json"

#: V273 已发布、字节不可改（账号 = 迁移指纹账本的冻结值）。
V273_FINGERPRINT = "sha256:72b59f47acd48082c4a758616f53d6a3c32b98ccfe26dee93c7318f7320832ef"

#: V273 终态要落地的件唯一索引（V275 必须逐句复制）
PIECE_UNIQUE_INDEXES = (
    "uk_set_part_tokens_part",
    "uk_set_part_tokens_option",
    "uk_finished_goods_part_in_stock",
    "uk_finished_goods_option_in_stock",
    "uk_rework_orders_open_per_piece",
)

#: 历史豁免（冻结）：V275 之前创建过这些索引的活迁移 —— 已发布/不可改，故只裁此后新增的迁移。
#: 新增条目须走人工评审；不得为了消红往里加（豁免只许缩短）。
_LEGACY_PIECE_INDEX_MIGRATIONS = frozenset({
    "V202__quality_piece_key_and_rework_piece.sql",
    "V260__piece_labels_and_special_options.sql",
    "V270__repair_finished_goods_piece_unique_indexes.sql",
    "V273__piece_key_order_item.sql",
})


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _strip_comments(sql: str) -> str:
    without_block = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    return "\n".join(re.sub(r"--.*$", "", line) for line in without_block.splitlines())


def _norm(sql: str) -> str:
    return re.sub(r"\s+", " ", sql).strip()


_INDEX_STMT_RE = re.compile(
    r"(?:DROP\s+INDEX\s+IF\s+EXISTS|CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS)\s+"
    r"[a-z_][a-z0-9_]*\s*[^;]*;",
    re.I | re.S,
)


def _index_statements(sql: str) -> list:
    return [_norm(m.group(0)) for m in _INDEX_STMT_RE.finditer(_strip_comments(sql))]


def _asserted_index_names(sql: str) -> set:
    return set(re.findall(r"indexname\s*=\s*'([^']+)'", _strip_comments(sql)))


def _created_piece_unique_indexes(sql: str) -> list:
    code = _strip_comments(sql)
    found = []
    for name in PIECE_UNIQUE_INDEXES:
        if re.search(rf"CREATE\s+UNIQUE\s+INDEX(?:\s+IF\s+NOT\s+EXISTS)?\s+{name}\b", code, re.I):
            found.append(name)
    return found


def _unresolved_piece_index_migrations(sources) -> list:
    """无去重的「重建件唯一索引」迁移清单（纯函数 ⇒ 可用合成语料自证判别力）。"""
    offenders = []
    for name, sql in sources:
        names = _created_piece_unique_indexes(sql)
        if not names or name in _LEGACY_PIECE_INDEX_MIGRATIONS:
            continue
        code = _strip_comments(sql)
        has_window = "ROW_NUMBER()" in code
        has_resolution = bool(
            re.search(r"SET\s+deleted\s*=\s*1", code, re.I)
            or re.search(r"SET\s+status\s*=\s*'cancelled'", code, re.I)
        )
        if not (has_window and has_resolution):
            offenders.append((name, names))
    return offenders


# ══════════════════════════ ① 静态：存在 / 账本 / 复制完整性 / 类级守卫 ══════════════════════════


def test_v275_exists_registered_and_v273_fingerprint_is_unchanged():
    assert MIGRATION.exists(), f"缺少迁移文件：{MIGRATION.name}"
    versions = [
        int(m.group(1)) for p in LIVE_DIR.glob("V*.sql")
        if (m := re.match(r"^V(\d+)__", p.name))
    ]
    assert versions.count(275) == 1, f"V275 版本号重复（{versions.count(275)} 份）"
    ledger = json.loads(_read(LEDGER))["migrations"]
    assert MIGRATION_NAME in ledger, (
        f"`{MIGRATION_NAME}` 未登记进 migration_fingerprints.json；"
        "跑：python3 tests/unit_ci_workflows/test_migration_immutability.py --write-ledger")
    assert ledger.get(V273_NAME) == V273_FINGERPRINT, (
        f"V273 的指纹被改了（期望 {V273_FINGERPRINT}，实际 {ledger.get(V273_NAME)}）—— "
        "已发布迁移字节不可改；补丁只能落新迁移")


def test_v275_replays_every_v273_index_statement_and_terminal_assertion():
    v273_stmts = _index_statements(_read(V273))
    v275_stmts = _index_statements(_read(MIGRATION))
    assert len(v273_stmts) >= 10, f"V273 的索引语句抽取数量不对：{len(v273_stmts)}"
    missing = [stmt for stmt in v273_stmts if stmt not in v275_stmts]
    assert missing == [], (
        "V275 没有逐句复制 V273 的索引语句（V273 本轮可能仍失败，缺一句就建不出终态）：\n  "
        + "\n  ".join(missing))
    assert _asserted_index_names(_read(MIGRATION)) == _asserted_index_names(_read(V273)), (
        "V275 的终态断言点名的索引集合与 V273 不同 ⇒ 终态对账缺项")


def test_v275_is_soft_delete_or_traceable_and_documents_every_priority():
    body = _read(MIGRATION)
    code = _strip_comments(body)
    for forbidden in ("DELETE FROM", "TRUNCATE", "DROP TABLE"):
        assert forbidden not in code.upper(), f"V275 不得硬删/清表（只软删/收口）：出现 {forbidden}"
    assert code.count("SET deleted = 1, updated_at = NOW()") == 4, (
        "expected 4 soft-delete sites: part/option 件码 + part/option 成品仓在库")
    assert "ROW_NUMBER() OVER" in code
    assert "SET status = 'cancelled'" in code, "返工重复未完结行必须显式收口而不是软删"
    assert "V275 自动收口：同件重复未完结车间返工单" in code
    assert code.count("RAISE NOTICE") >= 6, "去重段缺少可观测行数读数"
    # 码表：活跃加工单 > token 非空 > created_at 最新 > id 最大
    assert "'completed', 'outbound_completed'" in code
    assert "(t.token IS NOT NULL AND t.token <> '') DESC" in code
    # 成品仓：对齐在库行 → 保留件码行
    assert "part_token_id = t.id" in code
    # 返工收口段不得把 deleted 置 1
    rework_block = code[code.index("UPDATE rework_orders tgt"):]
    rework_block = rework_block.split("END $$;", 1)[0]
    assert "deleted = 1" not in rework_block, "未完结返工重复行不得静默软删"
    assert re.search(r"^BEGIN;", body, re.M) and re.search(r"^COMMIT;", body, re.M)


def test_live_piece_unique_index_migrations_must_resolve_duplicates():
    sources = [(p.name, _read(p)) for p in sorted(LIVE_DIR.glob("V*.sql"))]
    assert _unresolved_piece_index_migrations(sources) == [], (
        "活目录里出现「重建件唯一索引但不做去重」的迁移 —— 存量重复会让整条迁移回滚、"
        "而依赖该索引的代码直接 500（issue #10683 形态）")

    # 冻结豁免逐条承重（消失/改名 ⇒ 收窄豁免表）
    live = {name: sql for name, sql in sources}
    for name in sorted(_LEGACY_PIECE_INDEX_MIGRATIONS):
        assert name in live, f"豁免表里的 {name} 已不在活目录 ⇒ 请收窄豁免表"
        assert _created_piece_unique_indexes(live[name]), (
            f"豁免表里的 {name} 已不再创建件唯一索引 ⇒ 请收窄豁免表")

    # 判别力自证：合成一条无去重的 V999 必被判出；加了去重后不再判出
    prefix = ("BEGIN;\nDROP INDEX IF EXISTS uk_set_part_tokens_part;\n"
              "CREATE UNIQUE INDEX IF NOT EXISTS uk_set_part_tokens_part\n"
              "    ON processing_set_part_tokens (tenant_id, order_item_id)\n"
              "    WHERE deleted = 0 AND piece_kind = 'part';\n")
    bad = [("V999__bad.sql", prefix + "COMMIT;")]
    good = [("V999__good.sql", prefix + (
        "UPDATE processing_set_part_tokens SET deleted = 1 WHERE id IN ("
        "SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY tenant_id, order_item_id) rn "
        "FROM processing_set_part_tokens) ranked WHERE rn > 1);\nCOMMIT;"))]
    assert _unresolved_piece_index_migrations(bad) == [
        ("V999__bad.sql", ["uk_set_part_tokens_part"])]
    assert _unresolved_piece_index_migrations(good) == []


# ══════════════════════════ ② 真库（最小 schema + 同键重复） ══════════════════════════

#: 与 schema.sql 同形的最小表集合（只含 V273/V275 触及的列与旧索引形态）
_DDL = """
CREATE TABLE processing_orders (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'generated',
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE processing_set_part_tokens (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    processing_order_id VARCHAR(64) NOT NULL,
    set_id VARCHAR(64) NOT NULL,
    order_item_id VARCHAR(36) NOT NULL,
    position_kind VARCHAR(16),
    piece_kind VARCHAR(16) NOT NULL DEFAULT 'part',
    option_name VARCHAR(64) NOT NULL DEFAULT '',
    token VARCHAR(64),
    short_code CHAR(8),
    print_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE finished_goods_stock (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    order_id VARCHAR(64) NOT NULL,
    order_item_id VARCHAR(64) NOT NULL,
    set_id VARCHAR(64),
    set_no VARCHAR(64),
    set_index INTEGER,
    part_token_id VARCHAR(64),
    short_code VARCHAR(20),
    piece_kind VARCHAR(16) NOT NULL DEFAULT 'part',
    option_name VARCHAR(64) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'in_stock',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE rework_orders (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    order_item_id VARCHAR(36),
    set_id VARCHAR(64),
    set_no VARCHAR(64),
    source VARCHAR(16) NOT NULL DEFAULT 'after_sales',
    status VARCHAR(16) NOT NULL DEFAULT 'draft',
    reason VARCHAR(500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
CREATE TABLE quality_inspections (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    order_item_id VARCHAR(36),
    set_no VARCHAR(64),
    inspected_at TIMESTAMPTZ DEFAULT NOW(),
    deleted INT NOT NULL DEFAULT 0
);
-- V273 之前的旧索引（含 set_id / set_no）
CREATE UNIQUE INDEX uk_set_part_tokens_part
    ON processing_set_part_tokens (tenant_id, set_id, order_item_id)
    WHERE deleted = 0 AND piece_kind = 'part';
CREATE UNIQUE INDEX uk_set_part_tokens_option
    ON processing_set_part_tokens (tenant_id, set_id, order_item_id, option_name)
    WHERE deleted = 0 AND piece_kind = 'option';
CREATE UNIQUE INDEX uk_finished_goods_set_part_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL AND piece_kind = 'part';
CREATE UNIQUE INDEX uk_finished_goods_option_in_stock
    ON finished_goods_stock (tenant_id, set_id, order_item_id, option_name)
    WHERE status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL AND piece_kind = 'option';
CREATE UNIQUE INDEX uk_rework_orders_open_per_piece
    ON rework_orders (tenant_id, set_no, order_item_id)
    WHERE source = 'worker' AND status IN ('draft', 'in_progress') AND deleted = 0;
CREATE INDEX idx_rework_orders_piece
    ON rework_orders (tenant_id, order_item_id, set_no) WHERE deleted = 0;
CREATE INDEX idx_quality_inspections_piece
    ON quality_inspections (tenant_id, set_no, order_item_id, inspected_at) WHERE deleted = 0;
"""

#: 同键多行存量：覆盖 优先级 / 软删保真 / 指针对齐 / 租户隔离 / 非 worker 与 NULL 不动
_SEED = """
INSERT INTO processing_orders (id, tenant_id, status, deleted) VALUES
    ('po-active', 1, 'in_processing', 0),
    ('po-cancelled', 1, 'cancelled', 0),
    ('po-t2', 2, 'generated', 0),
    ('po-t2-cancelled', 2, 'cancelled', 0);

INSERT INTO processing_set_part_tokens
    (id, tenant_id, processing_order_id, set_id, order_item_id, piece_kind, option_name,
     token, short_code, created_at, updated_at, deleted) VALUES
    ('pt-active-live', 1, 'po-active', 'set-a1', 'item-a', 'part', '', 'TOK-ACT', 'ACT00001',
     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0),
    ('pt-active-revoked', 1, 'po-active', 'set-a2', 'item-a', 'part', '', NULL, 'REV00001',
     '2026-01-04T00:00:00Z', '2026-01-04T00:00:00Z', 0),
    ('pt-cancelled', 1, 'po-cancelled', 'set-a3', 'item-a', 'part', '', 'TOK-CANC', 'CANC0001',
     '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z', 0),
    ('pt-pre-deleted', 1, 'po-active', 'set-a4', 'item-a', 'part', '', 'TOK-DEL', 'DEL00001',
     '2026-01-05T00:00:00Z', '2020-01-01T00:00:00Z', 1),
    ('pt-b-old', 2, 'po-t2', 'set-b1', 'item-b', 'part', '', 'TOK-B1', 'B1000001',
     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0),
    ('pt-b-new', 2, 'po-t2', 'set-b2', 'item-b', 'part', '', 'TOK-B2', 'B2000001',
     '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', 0),
    ('pt-b-canc', 2, 'po-t2-cancelled', 'set-b3', 'item-b', 'part', '', 'TOK-B3', 'B3000001',
     '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z', 0),
    ('pt2-a-old', 2, 'po-t2', 'set-b4', 'item-a', 'part', '', 'TOK-2A1', 'A1000002',
     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0),
    ('pt2-a-new', 2, 'po-t2', 'set-b5', 'item-a', 'part', '', 'TOK-2A2', 'A2000002',
     '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', 0),
    ('ot-old', 1, 'po-active', 'set-a1', 'item-a', 'option', '余料带回', 'TOK-OPT-OLD', 'OPT00001',
     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0),
    ('ot-new', 1, 'po-active', 'set-a2', 'item-a', 'option', '余料带回', 'TOK-OPT-NEW', 'OPT00002',
     '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', 0),
    ('ot-canc', 1, 'po-cancelled', 'set-a3', 'item-a', 'option', '余料带回', 'TOK-OPT-CAN', 'OPT00003',
     '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z', 0),
    ('ot-tie', 1, 'po-active', 'set-a1', 'item-a', 'option', '绑带', 'TOK-TIE', 'TIE00001',
     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0);

INSERT INTO finished_goods_stock
    (tenant_id, order_id, order_item_id, set_id, set_no, set_index, part_token_id, short_code,
     piece_kind, option_name, status, updated_at, deleted) VALUES
    (1, 'ord-a', 'item-a', 'set-a1', '1', 1, 'pt-active-live', 'ACT00001', 'part', '', 'in_stock',
     '2026-01-01T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', 'set-a2', '2', 2, 'pt-cancelled', 'CANC0001', 'part', '', 'in_stock',
     '2026-01-02T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', NULL, NULL, NULL, NULL, NULL, 'part', '', 'in_stock',
     '2020-01-01T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', 'set-a3', '3', 3, 'pt-active-live', 'ACT00001', 'part', '', 'shipped',
     '2026-01-03T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', 'set-a1', '1', 1, 'ot-old', 'OPT00001', 'option', '余料带回', 'in_stock',
     '2026-01-01T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', 'set-a2', '2', 2, 'ot-canc', 'OPT00003', 'option', '余料带回', 'in_stock',
     '2026-01-02T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', NULL, NULL, NULL, 'ot-old', 'OPT00001', 'option', '余料带回', 'in_stock',
     '2026-01-03T00:00:00Z', 0),
    (1, 'ord-a', 'item-a', 'set-a1', '1', 1, 'ot-tie', 'TIE00001', 'option', '绑带', 'in_stock',
     '2026-01-01T00:00:00Z', 0);

INSERT INTO rework_orders
    (id, tenant_id, order_item_id, set_id, set_no, source, status, reason, created_at, deleted) VALUES
    ('rw-mid', 1, 'item-a', 'set-a1', '1', 'worker', 'in_progress', '原返工原因',
     '2026-01-01T00:00:00Z', 0),
    ('rw-draft', 1, 'item-a', 'set-a2', '2', 'worker', 'draft', NULL,
     '2026-01-02T00:00:00Z', 0),
    ('rw-done', 1, 'item-a', 'set-a3', '3', 'worker', 'done', '已完成',
     '2026-01-03T00:00:00Z', 0),
    ('rw-as', 1, 'item-a', 'set-a4', '4', 'after_sales', 'draft', '售后',
     '2026-01-04T00:00:00Z', 0),
    ('rw-null-1', 1, NULL, NULL, '5', 'worker', 'draft', NULL,
     '2026-01-05T00:00:00Z', 0),
    ('rw-null-2', 1, NULL, NULL, '6', 'worker', 'draft', NULL,
     '2026-01-06T00:00:00Z', 0),
    ('rw2-a', 2, 'item-a', 'set-b1', '1', 'worker', 'in_progress', NULL,
     '2026-01-01T00:00:00Z', 0),
    ('rw2-b', 2, 'item-a', 'set-b2', '2', 'worker', 'draft', NULL,
     '2026-01-02T00:00:00Z', 0);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    """临时 PG 集群（unix socket）；退出时停库删目录。"""
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg10683-"))
    log = tmp_path / "pg.log"
    port = _free_port()
    pg_cluster.start_cluster(realdb_binaries, datadir, sockdir=sockdir, port=port, log=log)

    def run(sql: str, *, check: bool = True):
        proc = subprocess.run(
            [realdb_binaries["psql"], "-h", str(sockdir), "-p", str(port), "-U", "postgres",
             "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A"],
            input=sql, text=True, capture_output=True)
        if check:
            assert proc.returncode == 0, f"psql 失败：\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        return proc

    try:
        yield run
    finally:
        pg_cluster.stop_cluster(realdb_binaries["pg_ctl"], datadir)
        shutil.rmtree(sockdir, ignore_errors=True)


def _scalar(psql, sql: str) -> str:
    return psql(sql).stdout.strip()


def _snapshot(psql) -> dict:
    tables = ("processing_orders", "processing_set_part_tokens",
              "finished_goods_stock", "rework_orders")
    return {
        t: _scalar(psql, f"SELECT COALESCE(string_agg(row_to_json(x)::text, '\\n' ORDER BY x.id), '') "
                         f"FROM (SELECT * FROM {t}) x;")
        for t in tables
    }


def _indexdef(psql, name: str) -> str:
    return _scalar(psql, "SELECT COALESCE(max(indexdef), '') FROM pg_indexes "
                         f"WHERE schemaname = current_schema() AND indexname = '{name}';")


def test_real_pg_v273_fails_then_v275_dedupes_and_restores_indexes(psql):
    psql(_DDL + _SEED)

    failed = psql(_read(V273), check=False)
    assert failed.returncode != 0, (
        "夹具不成立：V273 在重复数据上应失败（否则后面的 V275 恢复断言是空的）")
    assert "uk_set_part_tokens_part" in failed.stderr, failed.stderr
    old_def = _indexdef(psql, "uk_set_part_tokens_part")
    assert "set_id" in old_def, f"V273 失败后旧索引应仍保留（事务已回滚）：{old_def}"
    # 复现派单 500 的 SQL 层根因：New code 的 ON CONFLICT 目标找不到可推断的唯一索引
    part_conflict_insert = (
        "INSERT INTO processing_set_part_tokens (id, tenant_id, processing_order_id, set_id, "
        "order_item_id, piece_kind, option_name, token, short_code, created_at, updated_at, deleted) "
        "VALUES ('pt-conflict-probe', 1, 'po-active', 'set-probe', 'item-a', 'part', '', "
        "'TOK-PROBE', 'PROBE001', NOW(), NOW(), 0) "
        "ON CONFLICT (tenant_id, order_item_id) WHERE deleted = 0 AND piece_kind = 'part' "
        "DO NOTHING;")
    before_v275_conflict = psql(part_conflict_insert, check=False)
    assert before_v275_conflict.returncode != 0, (
        "V273 失败后 ON CONFLICT 目标应找不到唯一索引（= 派单 500 的根因）")

    applied = psql(_read(MIGRATION))
    assert "V275" in applied.stderr, f"V275 应输出去重读数（NOTICE）：\n{applied.stderr}"

    # V275 之后：新代码的 ON CONFLICT 推断目标存在，重复件码走 DO NOTHING（不再 500）
    after_v275_conflict = psql(
        "WITH ins AS (" + part_conflict_insert.replace(";", " RETURNING id") + ") "
        "SELECT count(*) FROM ins;")
    assert after_v275_conflict.stdout.strip() == "0", (
        f"V275 后 ON CONFLICT DO NOTHING 应不插重复行：{after_v275_conflict.stdout!r}")
    option_conflict = psql(
        "WITH ins AS (INSERT INTO processing_set_part_tokens (id, tenant_id, processing_order_id, "
        "set_id, order_item_id, piece_kind, option_name, token, short_code, created_at, updated_at, "
        "deleted) VALUES ('ot-conflict-probe', 1, 'po-active', 'set-probe', 'item-a', 'option', "
        "'余料带回', 'TOK-OPT-PROBE', 'PROB0001', NOW(), NOW(), 0) "
        "ON CONFLICT (tenant_id, order_item_id, option_name) "
        "WHERE deleted = 0 AND piece_kind = 'option' DO NOTHING RETURNING id) SELECT count(*) FROM ins;")
    assert option_conflict.stdout.strip() == "0", (
        f"V275 后专属件码 ON CONFLICT DO NOTHING 应不插重复行：{option_conflict.stdout!r}")

    # ① 每唯一键仅 1 条 deleted = 0；保留优先级逐行成立
    for sql in (
        "SELECT count(*) FROM (SELECT 1 FROM processing_set_part_tokens WHERE deleted = 0 "
        "AND piece_kind = 'part' GROUP BY tenant_id, order_item_id HAVING count(*) > 1) d;",
        "SELECT count(*) FROM (SELECT 1 FROM processing_set_part_tokens WHERE deleted = 0 "
        "AND piece_kind = 'option' GROUP BY tenant_id, order_item_id, option_name "
        "HAVING count(*) > 1) d;",
        "SELECT count(*) FROM (SELECT 1 FROM finished_goods_stock WHERE status = 'in_stock' "
        "AND deleted = 0 AND set_id IS NOT NULL AND piece_kind = 'part' "
        "GROUP BY tenant_id, order_item_id HAVING count(*) > 1) d;",
        "SELECT count(*) FROM (SELECT 1 FROM finished_goods_stock WHERE status = 'in_stock' "
        "AND deleted = 0 AND piece_kind = 'option' GROUP BY tenant_id, order_item_id, option_name "
        "HAVING count(*) > 1) d;",
        "SELECT count(*) FROM (SELECT 1 FROM rework_orders WHERE deleted = 0 AND source = 'worker' "
        "AND status IN ('draft', 'in_progress') AND order_item_id IS NOT NULL "
        "GROUP BY tenant_id, order_item_id HAVING count(*) > 1) d;",
    ):
        assert _scalar(psql, sql) == "0", f"去重后仍有重复唯一键：{sql}"

    def live_token_ids(tenant, item, kind, option=None):
        opt = "" if option is None else f" AND option_name = '{option}'"
        return _scalar(
            psql, f"SELECT COALESCE(string_agg(id, ',' ORDER BY id), '') "
                  f"FROM processing_set_part_tokens WHERE tenant_id = {tenant} "
                  f"AND order_item_id = '{item}' AND piece_kind = '{kind}'{opt} AND deleted = 0;")

    # 活跃加工单 > token 非空 > 最新创建；租户与 piece_kind / option_name 各自分组
    assert live_token_ids(1, "item-a", "part") == "pt-active-live"
    assert live_token_ids(2, "item-b", "part") == "pt-b-new"
    assert live_token_ids(2, "item-a", "part") == "pt2-a-new"
    assert live_token_ids(1, "item-a", "option", "余料带回") == "ot-new"
    assert live_token_ids(1, "item-a", "option", "绑带") == "ot-tie"
    # 软删保留 token / short_code；已删行与 updated_at 不动
    assert _scalar(psql, "SELECT deleted || '|' || COALESCE(token, '<NULL>') || '|' || "
                         "COALESCE(short_code, '<NULL>') FROM processing_set_part_tokens "
                         "WHERE id = 'pt-cancelled';") == "1|TOK-CANC|CANC0001"
    assert _scalar(psql, "SELECT deleted || '|' || COALESCE(token, '<NULL>') || '|' || short_code "
                         "FROM processing_set_part_tokens WHERE id = 'pt-active-revoked';") == \
        "1|<NULL>|REV00001"
    assert _scalar(psql, "SELECT deleted = 1 AND updated_at = TIMESTAMPTZ '2020-01-01T00:00:00Z' "
                         "FROM processing_set_part_tokens WHERE id = 'pt-pre-deleted';") == "t"

    # ② 成品仓：保留最新 id；在库行 part_token_id / short_code 对齐到保留码行
    assert _scalar(psql, "SELECT COALESCE(set_id, '<NULL>') || '|' || part_token_id || '|' || short_code "
                         "FROM finished_goods_stock WHERE tenant_id = 1 AND order_item_id = 'item-a' "
                         "AND status = 'in_stock' AND deleted = 0 AND set_id IS NOT NULL "
                         "AND piece_kind = 'part';") == "set-a2|pt-active-live|ACT00001"
    assert _scalar(psql, "SELECT count(*) FROM finished_goods_stock WHERE tenant_id = 1 "
                         "AND order_item_id = 'item-a' AND set_id IS NOT NULL "
                         "AND piece_kind = 'part' AND deleted = 1;") == "1"
    assert _scalar(psql, "SELECT count(*) FROM finished_goods_stock WHERE tenant_id = 1 "
                         "AND order_item_id = 'item-a' AND set_id IS NULL AND status = 'in_stock' "
                         "AND piece_kind = 'part' AND deleted = 0;") == "1", (
        "V273 part 索引不覆盖 set_id IS NULL 的遗留行")
    assert _scalar(psql, "SELECT deleted = 0 AND updated_at = TIMESTAMPTZ '2020-01-01T00:00:00Z' "
                         "FROM finished_goods_stock WHERE tenant_id = 1 AND order_item_id = 'item-a' "
                         "AND set_id IS NULL AND piece_kind = 'part';") == "t"
    assert _scalar(psql, "SELECT count(*) FROM finished_goods_stock WHERE tenant_id = 1 "
                         "AND order_item_id = 'item-a' AND status = 'shipped' AND deleted = 0;") == "1"
    assert _scalar(psql, "SELECT COALESCE(set_id, '<NULL>') || '|' || part_token_id || '|' || short_code "
                         "FROM finished_goods_stock WHERE tenant_id = 1 AND order_item_id = 'item-a' "
                         "AND status = 'in_stock' AND deleted = 0 AND piece_kind = 'option' "
                         "AND option_name = '余料带回';") == "<NULL>|ot-new|OPT00002"
    assert _scalar(psql, "SELECT count(*) FROM finished_goods_stock WHERE tenant_id = 1 "
                         "AND order_item_id = 'item-a' AND status = 'in_stock' AND deleted = 1 "
                         "AND piece_kind = 'option' AND option_name = '余料带回';") == "2"
    assert _scalar(psql, "SELECT count(*) FROM finished_goods_stock WHERE tenant_id = 1 "
                         "AND order_item_id = 'item-a' AND status = 'in_stock' AND deleted = 0 "
                         "AND piece_kind = 'option' AND option_name = '绑带';") == "1"

    # ③ 返工：in_progress 优先；重复未完结改 cancelled（reason 可追溯），不软删；非 worker / NULL 不动
    assert _scalar(psql, "SELECT COALESCE(string_agg(id, ',' ORDER BY id), '') FROM rework_orders "
                         "WHERE tenant_id = 1 AND order_item_id = 'item-a' AND source = 'worker' "
                         "AND status IN ('draft', 'in_progress') AND deleted = 0;") == "rw-mid"
    assert _scalar(psql, "SELECT status || '|' || deleted || '|' || (reason LIKE 'V275 自动收口%') "
                         "|| '|' || (reason LIKE '%rw-mid%') FROM rework_orders "
                         "WHERE id = 'rw-draft';") == "cancelled|0|true|true"
    assert _scalar(psql, "SELECT status || '|' || COALESCE(reason, '<NULL>') FROM rework_orders "
                         "WHERE id = 'rw-done';") == "done|已完成"
    assert _scalar(psql, "SELECT source || '|' || status FROM rework_orders WHERE id = 'rw-as';") \
        == "after_sales|draft"
    assert _scalar(psql, "SELECT count(*) FROM rework_orders WHERE id IN ('rw-null-1', 'rw-null-2') "
                         "AND status = 'draft' AND deleted = 0;") == "2"
    assert _scalar(psql, "SELECT COALESCE(string_agg(id, ',' ORDER BY id), '') FROM rework_orders "
                         "WHERE tenant_id = 2 AND order_item_id = 'item-a' AND source = 'worker' "
                         "AND status IN ('draft', 'in_progress') AND deleted = 0;") == "rw2-a"
    assert _scalar(psql, "SELECT count(*) FROM rework_orders WHERE deleted = 1;") == "0", (
        "返工重复未完结行不得静默软删")

    # ④ V273 全部终态索引在位、旧索引退场
    assert "set_id" not in _indexdef(psql, "uk_set_part_tokens_part")
    assert "(tenant_id, order_item_id)" in _indexdef(psql, "uk_set_part_tokens_part")
    assert "set_id" not in _indexdef(psql, "uk_set_part_tokens_option")
    assert "(tenant_id, order_item_id, option_name)" in _indexdef(psql, "uk_set_part_tokens_option")
    part_stock_def = _indexdef(psql, "uk_finished_goods_part_in_stock")
    assert "(tenant_id, order_item_id)" in part_stock_def and "set_id IS NOT NULL" in part_stock_def
    option_stock_def = _indexdef(psql, "uk_finished_goods_option_in_stock")
    assert "(tenant_id, order_item_id, option_name)" in option_stock_def
    assert "set_id" not in option_stock_def
    assert _indexdef(psql, "uk_finished_goods_set_part_in_stock") == ""
    assert _indexdef(psql, "idx_quality_inspections_piece") == ""
    rework_open_def = _indexdef(psql, "uk_rework_orders_open_per_piece")
    assert "(tenant_id, order_item_id)" in rework_open_def and "set_no" not in rework_open_def
    rework_piece_def = _indexdef(psql, "idx_rework_orders_piece")
    assert "(tenant_id, order_item_id)" in rework_piece_def and "set_no" not in rework_piece_def

    # ⑤ 下一轮部署 V273 自然成功（这次去重已完成），随后 V275 再跑一遍逐行不变
    v273_again = psql(_read(V273), check=False)
    assert v273_again.returncode == 0, (
        f"V275 落地后 V273 重跑应成功（下一轮部署自然通过）：\n{v273_again.stderr}")
    before = _snapshot(psql)
    second = psql(_read(MIGRATION))
    assert "V275" in second.stderr
    assert _snapshot(psql) == before, "V275 第二遍改动了行数据 ⇒ 不幂等"


def test_real_pg_v275_is_idempotent_on_a_database_where_v273_already_succeeded(psql):
    psql(_DDL)
    first_v273 = psql(_read(V273), check=False)
    assert first_v273.returncode == 0, (
        f"夹具不成立：无重复数据时 V273 应成功：\n{first_v273.stderr}")
    before = _snapshot(psql)
    for _ in range(2):
        applied = psql(_read(MIGRATION))
        assert "V275" in applied.stderr
    assert _snapshot(psql) == before, "V273 已成功的库上 V275 不应改动任何行"
    assert "set_id" not in _indexdef(psql, "uk_set_part_tokens_part")
    assert "(tenant_id, order_item_id)" in _indexdef(psql, "uk_set_part_tokens_part")


def test_real_pg_injection_removing_part_token_dedupe_breaks_index_creation(psql):
    psql(_DDL + _SEED)
    mutated = inject(
        _read(MIGRATION),
        "PARTITION BY t.tenant_id, t.order_item_id\n",
        "PARTITION BY t.tenant_id, t.order_item_id, t.set_id\n",
        where=MIGRATION_NAME,
    )
    assert "PARTITION BY t.tenant_id, t.order_item_id, t.set_id" in _strip_comments(mutated), (
        "注入未生效 ⇒ 本红证是空断言")
    broken = psql(mutated, check=False)
    assert broken.returncode != 0, (
        "去掉 part 件码去重（分区加回 set_id）后 V275 仍成功 ⇒ 去重判据没有判别力")
    assert "uk_set_part_tokens_part" in broken.stderr, broken.stderr
