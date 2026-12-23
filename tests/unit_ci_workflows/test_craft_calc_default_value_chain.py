# case_ids: OR-041
"""算料配置**默认值**的单一落点链：引擎常量 ⇄ 迁移链尾的列默认值（issue #9861）。

## 病根（本单要治的静默失效形态）

`上下卷边`（`hem_margin`）的「默认值」在**两个**载体里各有一份，谁也不会因为另一份变了而变红：

| # | 载体 | 改前 |
|---|---|---|
| 1 | 引擎真值源 `backend/ai-agent-service/app/tools/curtain_calc.py` 的 `HEM_MARGIN` | `0.3` |
| 2 | 建库脚本 `backend/admin-api/src/main/resources/db/init/schema.sql` 的列默认值 | `0.3` |
| 3 | 迁移链（`ALTER TABLE … ALTER COLUMN … SET DEFAULT`，`V221`/`V220` 是既有先例） | 无 |

- **2 是逐字节冻结的**（`migration_fingerprints.json` 的内容指纹账本）⇒ 改列默认值**只能新增迁移**，
  回改建库脚本 = 改已发布内容（账本判红）；
- 而「引擎改了常量、列默认值没跟」这种漂移，改前**没有任何判据看得见** ——
  没配置行的租户走引擎默认（`source='default'`）、新建的配置行走列默认，
  两条路径给出**两个不同的数**，而两张门禁都是绿的。

## 本文件钉什么

| 面 | 判据 | 红证（怎么让它红） |
|---|---|---|
| ① 值（需求本身） | 引擎 `HEM_MARGIN` **与**列默认值链尾**都**是 `0.03`（issue #9861 用户裁定） | 只改引擎 / 只改迁移 ⇒ 红 |
| ② 类级（全键） | 引擎 `DEFAULT_CRAFT_CALC_CONFIG` 的**每个数值标量键**与列默认值**逐值相等**（迁移链尾优先，回落建库脚本） | 改 `margin_single` 不改迁移 ⇒ 红；加一条更晚的迁移把默认值设回去 ⇒ 红 |
| ③ 形态（V237） | 恰一条回填 `UPDATE`（`WHERE hem_margin = 0.3` 逐字相等、不碰商家自定义值）、恰一条 `ALTER … SET DEFAULT 0.03`、显式事务、账本已登记 | 把 `WHERE` 改成 `>=` / `<>` ⇒ 红；漏 `COMMIT` ⇒ 红 |
| ④ 真库 | 迁移前 `INSERT`（只给 tenant）落 `0.3`；迁移后落 `0.03`；行值 `0.3 → 0.03`，`0.25` / `0` **原样**；连跑两遍第二遍 `UPDATE 0` | 谓词写成模糊/范围匹配 ⇒ `0.25` 也被改 ⇒ 红（同一测试内 A/B 对照） |

⚠️ **② 是类级判据**（不止管 `hem_margin`）：任何「引擎默认值变了、迁移没跟」都当场红 ——
本单之前它**不存在**，所以同一个病可以再犯一次（`#5130` 的两个阈值也曾是同一形态）。
"""
from __future__ import annotations

import ast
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

# 共享件（同族测试的统一写法）：按**包名**导入迁移路径事实源 + 真库收口件。
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from unit_ci_workflows._migration_paths import LIVE_DIR as _LIVE_DIR  # noqa: E402
from unit_ci_workflows._migration_paths import migration_files as _migration_files  # noqa: E402
from unit_ci_workflows import pg_cluster  # noqa: E402

ENGINE_SRC = REPO / "backend/ai-agent-service/app/tools/curtain_calc.py"
SCHEMA_SQL = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"
MIGRATION = _LIVE_DIR / "V237__set_craft_calc_hem_margin_default_003.sql"
LEDGER = Path(__file__).resolve().parent / "migration_fingerprints.json"

TABLE = "craft_calc_configs"
COLUMN = "hem_margin"
VERSION = 237
#: 改前的列默认值 = 本迁移的**匹配面**（只回填「等于旧默认值」的行）
OLD_VALUE = "0.3"
#: issue #9861 用户裁定的新默认值（0.03 米 = 3cm；门店实际口径）
NEW_VALUE = "0.03"

_SET_DEFAULT_RE = re.compile(
    rf"ALTER\s+TABLE\s+{TABLE}\s+ALTER\s+COLUMN\s+(\w+)\s+SET\s+DEFAULT\s+([0-9.]+)",
    re.IGNORECASE,
)


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _strip_comments(sql: str) -> str:
    """SQL 注释 → 空，供**可执行语句**判据用（头注里会引用旧值 / 回滚 SQL，不剥会当成真语句）。"""
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    return re.sub(r"--[^\n]*", "", sql)


def _code(path: Path) -> str:
    return _strip_comments(_read(path))


# ══════════════════════════ 解析面（读源，不抄现值） ══════════════════════════

def _engine_numeric_defaults(src: str = None) -> dict:
    """引擎 `DEFAULT_CRAFT_CALC_CONFIG` 里的**数值标量**键（名字引用解析到模块常量）。"""
    src = _read(ENGINE_SRC) if src is None else src
    tree = ast.parse(src)
    consts = {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 \
                and isinstance(node.targets[0], ast.Name):
            try:
                consts[node.targets[0].id] = ast.literal_eval(node.value)
            except (ValueError, TypeError):
                continue
    out = {}
    for node in tree.body:
        target = node.target if isinstance(node, ast.AnnAssign) else (
            node.targets[0] if isinstance(node, ast.Assign) and len(node.targets) == 1 else None)
        if not (isinstance(target, ast.Name) and target.id == "DEFAULT_CRAFT_CALC_CONFIG"):
            continue
        call = node.value
        assert isinstance(call, ast.Call) and call.args, (
            "`DEFAULT_CRAFT_CALC_CONFIG` 不再是 `MappingProxyType({…})` 形态 ⇒ 本判据的解析面要同步")
        payload = call.args[0]
        assert isinstance(payload, ast.Dict), "`DEFAULT_CRAFT_CALC_CONFIG` 的入参不是字典字面量"
        for key_node, value_node in zip(payload.keys, payload.values):
            key = ast.literal_eval(key_node)
            if isinstance(value_node, ast.Name) and value_node.id in consts:
                value = consts[value_node.id]
            elif isinstance(value_node, ast.Constant):
                value = value_node.value
            else:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                continue
            out[key] = float(value)
    return out


def _schema_numeric_defaults(src: str = None) -> dict:
    """建库脚本里 `craft_calc_configs` 的**数值**列默认值（`DEFAULT '<字面量>'` 的非数值列自然落选）。"""
    src = _read(SCHEMA_SQL) if src is None else src
    matched = re.search(
        rf"CREATE TABLE IF NOT EXISTS {TABLE} \((.*?)\n\);", src, re.I | re.S)
    assert matched, f"建库脚本里找不到 `CREATE TABLE {TABLE}` 块（表被删/改名？）"
    out = {}
    for line in matched.group(1).split("\n"):
        line = line.split("--")[0].strip().rstrip(",")
        found = re.match(r"^([a-z_]+)\s+[A-Za-z].*?\bDEFAULT\s+([0-9.]+)\s*$", line, re.I)
        if found:
            out[found.group(1).lower()] = float(found.group(2))
    return out


def _chain_setters() -> dict:
    """迁移链里**最后**一条设置 `craft_calc_configs` 某列默认值的迁移 → `{列: (版本, 值)}`。"""
    last = {}
    for path in _migration_files("V*.sql"):
        version = int(re.match(r"^V(\d+)__", path.name).group(1))
        for column, value in _SET_DEFAULT_RE.findall(_strip_comments(_read(path))):
            column = column.lower()
            if column not in last or version > last[column][0]:
                last[column] = (version, float(value))
    return last


def _effective_defaults(schema: dict, setters: dict) -> dict:
    """生效默认值 = 迁移链尾优先、回落建库脚本（这就是「真库里的列默认值」）。"""
    out = dict(schema)
    for column, (_version, value) in setters.items():
        if column in out:
            out[column] = value
    return out


def _drift(engine: dict, schema: dict, setters: dict) -> list:
    """引擎默认值 vs 生效列默认值的**漂移清单**（纯函数；红证喂载荷用）。"""
    effective = _effective_defaults(schema, setters)
    problems = []
    for key, value in sorted(engine.items()):
        if key not in effective:
            problems.append(f"{key}: 引擎默认 {value} 没有对应的列默认值")
        elif abs(effective[key] - value) > 1e-9:
            problems.append(f"{key}: 引擎默认 {value} ≠ 列默认值 {effective[key]}")
    return problems


# ══════════════════════════ ① 值（需求本身，会红） ══════════════════════════

def test_hem_margin_default_is_003_on_both_carriers():
    """issue #9861：`HEM_MARGIN`（引擎）**与**列默认值链尾**都**是 0.03。"""
    engine = _engine_numeric_defaults()
    assert COLUMN in engine, f"引擎 `DEFAULT_CRAFT_CALC_CONFIG` 里没有 `{COLUMN}`"
    setters = _chain_setters()
    assert COLUMN in setters, (
        f"迁移链里没有任何一条把 `{TABLE}.{COLUMN}` 的列默认值设成新值 —— "
        f"建库脚本是**冻结内容**，只改引擎常量等于只改了一半（新建配置行仍是旧值）")
    version, value = setters[COLUMN]
    assert engine[COLUMN] == float(NEW_VALUE), (
        f"引擎 `HEM_MARGIN` 仍是 {engine[COLUMN]}（应为 {NEW_VALUE}）")
    assert value == float(NEW_VALUE), (
        f"迁移链尾（V{version}）把 `{COLUMN}` 的列默认值设成了 {value}（应为 {NEW_VALUE}）")


# ══════════════════════════ ② 类级：每个数值键逐值同源 ══════════════════════════

def test_every_engine_default_matches_the_effective_column_default():
    """类级判据：任一「引擎默认值变了、迁移没跟」（或反过来）都当场红 —— 不止 `hem_margin`。"""
    engine = _engine_numeric_defaults()
    schema = _schema_numeric_defaults()
    setters = _chain_setters()
    # 自证非空（解析面坏了 ⇒ 本判据会变成恒真的空断言）
    assert len(engine) >= 8, f"引擎数值默认值只解析到 {len(engine)} 个（解析面失效？）：{engine}"
    assert len(schema) >= 8, f"建库脚本数值列默认值只解析到 {len(schema)} 个：{schema}"
    problems = _drift(engine, schema, setters)
    assert not problems, (
        "算料配置的默认值在两个载体上不一致（改默认值必须**同批**改引擎常量 + 新增迁移）：\n  "
        + "\n  ".join(problems))
    print(f"[#9861 静态] 生效默认值 = {_effective_defaults(schema, setters)}；链上设置者 = {setters}")


def test_chain_tail_wins_over_the_frozen_schema():
    """判别力：合成载荷 —— `schema 0.3` + 一条更晚的 `SET DEFAULT 0.03` ⇒ 生效值是 0.03。"""
    schema = {"hem_margin": 0.3}
    assert _effective_defaults(schema, {}) == {"hem_margin": 0.3}, "无迁移 ⇒ 回落建库脚本"
    assert _effective_defaults(schema, {"hem_margin": (237, 0.03)}) == {"hem_margin": 0.03}, (
        "迁移链尾必须压过建库脚本的冻结默认值")


def test_guard_reds_when_only_one_carrier_changes():
    """判别力自证（反恒真）：只改引擎 / 只改迁移，都必须出现在漂移清单里。"""
    engine = {"hem_margin": 0.03}
    schema = {"hem_margin": 0.3}
    assert any("hem_margin" in p for p in _drift(engine, schema, {})), (
        "只改引擎、没新增迁移 ⇒ 必须判红")
    assert any("hem_margin" in p for p in _drift(engine, schema, {"hem_margin": (237, 0.3)})), (
        "引擎 0.03、迁移链尾仍 0.3 ⇒ 必须判红")
    assert _drift(engine, schema, {"hem_margin": (237, 0.03)}) == [], "两侧都在 0.03 ⇒ 应绿"
    assert _drift({"ghost": 1.0}, schema, {}), "引擎有、库没有的键必须判红（否则新增键会静默）"


# ══════════════════════════ ③ 形态（静态） ══════════════════════════

def test_migration_exists_with_a_unique_version_at_or_after_v237():
    assert MIGRATION.exists(), f"缺少迁移文件：{MIGRATION.name}"
    versions = [int(m.group(1)) for p in _migration_files("V*.sql")
                if (m := re.match(r"^V(\d+)__", p.name))]
    assert versions.count(VERSION) == 1, f"V{VERSION} 版本号重复（{versions.count(VERSION)} 份）"
    # ⚠️ 只许 `>=`（主张「我是最大号」是自毁式真值主张：下一个迁移落地它必红）
    assert max(versions) >= VERSION, f"V{VERSION} 不在迁移链上（当前最大 V{max(versions)}）"


def test_migration_is_registered_in_the_fingerprint_ledger():
    ledger = json.loads(_read(LEDGER))["migrations"]
    assert MIGRATION.name in ledger, (
        f"`{MIGRATION.name}` 未登记进 `tests/unit_ci_workflows/migration_fingerprints.json`。\n"
        f"  跑：python3 tests/unit_ci_workflows/test_migration_immutability.py --write-ledger")


def test_backfill_where_clause_is_literal_equality_not_range_or_fuzzy():
    """核心：`WHERE hem_margin = 0.3`（逐字等于**旧默认值**）—— 商家自定义过的值一律不动。"""
    code = _code(MIGRATION)
    updates = [s for s in re.findall(rf"UPDATE\s+{TABLE}[\s\S]*?;", code) if "SET" in s]
    assert len(updates) == 1, f"V{VERSION} 应恰好一条回填 UPDATE（实际 {len(updates)}）"
    stmt = updates[0]
    assert f"WHERE {COLUMN} = {OLD_VALUE}" in stmt, (
        f"V{VERSION} 的 WHERE 不是逐字相等（`WHERE {COLUMN} = {OLD_VALUE}`）：\n{stmt}")
    for fuzzy in ("LIKE", "ILIKE", "~", "%", ">=", "<=", "<>", "!=", "BETWEEN"):
        assert fuzzy not in stmt, (
            f"V{VERSION} 的 UPDATE 里出现 `{fuzzy}` ⇒ 会把商家**显式改过**的卷边一起改掉：\n{stmt}")


def test_migration_moves_the_column_default_for_future_rows():
    code = _code(MIGRATION)
    statements = [s.strip() for s in code.split(";") if s.strip()]
    alters = [s for s in statements if s.upper().startswith("ALTER")]
    assert len(alters) == 1, f"V{VERSION} 应恰好一条 ALTER（列默认值），实际 {len(alters)}：{alters}"
    normalize = re.sub(r"\s+", " ", alters[0]).strip()
    assert normalize == f"ALTER TABLE {TABLE} ALTER COLUMN {COLUMN} SET DEFAULT {NEW_VALUE}", (
        f"V{VERSION} 的 ALTER 不是把 `{COLUMN}` 的默认值设成 {NEW_VALUE}：\n{alters[0]}")


def test_backfill_only_writes_hem_margin_and_updated_at():
    stmt = [s for s in re.findall(rf"UPDATE\s+{TABLE}[\s\S]*?;", _code(MIGRATION)) if "SET" in s][0]
    assert re.search(rf"SET\s+{COLUMN}\s*=\s*[0-9.]+\s*,\s*updated_at\s*=\s*NOW\(\)", stmt), (
        f"V{VERSION} 的 SET 子句不是「显式写 {COLUMN} + updated_at」：\n{stmt}")
    upper = _code(MIGRATION).upper()
    for forbidden in ("INSERT ", "DELETE ", "DROP ", "TRUNCATE "):
        assert forbidden not in upper, (
            f"V{VERSION} 出现 `{forbidden.strip()}` —— 本迁移只回填行值 + 改列默认值")


def test_migration_is_explicitly_transactional():
    body = _read(MIGRATION)
    assert re.search(r"^BEGIN;", body, re.M), f"V{VERSION} 缺显式 `BEGIN;`"
    assert re.search(r"^COMMIT;", body, re.M), f"V{VERSION} 缺显式 `COMMIT;`"


def test_migration_documents_why_literal_equality_and_how_to_observe():
    body = _read(MIGRATION)
    assert "旧默认值" in body, f"V{VERSION} 没写「为什么只匹配旧默认值」（自定义值必须被保护）"
    assert "UPDATE 0" in body, f"V{VERSION} 没写可观测性（psql 的 `UPDATE n` / 幂等时 `UPDATE 0`）"
    assert "schema.sql" in body and "不回改" in body, (
        f"V{VERSION} 没写「不回改建库脚本」（它是已发布内容、指纹冻结）")


def test_schema_still_carries_the_old_default_as_the_match_face():
    """真值锚：建库脚本里这条列默认值**仍是旧值** —— 它既是病根、也是本迁移匹配面的出处。"""
    schema = _schema_numeric_defaults()
    assert COLUMN in schema and abs(schema[COLUMN] - float(OLD_VALUE)) < 1e-9, (
        f"建库脚本的 `{TABLE}.{COLUMN}` 列默认值不再是 {OLD_VALUE}（现取 {schema.get(COLUMN)}）—— "
        f"本迁移的匹配面失去依据：先核 `git show origin/main:{SCHEMA_SQL.relative_to(REPO)}`")


# ══════════════════════════ ④ 真库判据（临时 PG） ══════════════════════════

#: 与建库脚本同形的**最小** DDL：列默认值取 **V237 之前**的真实形态（0.3）。
_DDL = f"""
CREATE TABLE tenants (id BIGINT PRIMARY KEY, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE {TABLE} (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id),
    {COLUMN} NUMERIC(6,3) NOT NULL DEFAULT {OLD_VALUE},
    margin_single NUMERIC(6,3) NOT NULL DEFAULT 0.2,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER NOT NULL DEFAULT 0);
"""

#: 夹具：旧默认值 / 商家**显式改过**的值（0.25）/ 用户裁定的 0（= 不留边，issue #7548）
_SEED = f"""
INSERT INTO tenants (id) VALUES (1), (2), (3), (10), (11);
INSERT INTO {TABLE} (id, tenant_id, {COLUMN}) VALUES
    ('cfg-legacy', 1, {OLD_VALUE}),
    ('cfg-custom', 2, 0.25),
    ('cfg-zero',   3, 0);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    """临时 PG 集群（unix socket，不占 TCP 端口）；退出时停库删目录。"""
    datadir = tmp_path / "pgdata"
    sockdir = Path(tempfile.mkdtemp(prefix="pg9861-"))   # socket 路径有长度上限 ⇒ 短名
    log = tmp_path / "pg.log"
    port = _free_port()
    pg_cluster.start_cluster(realdb_binaries, datadir, sockdir=sockdir, port=port, log=log)

    def _argv(*extra: str) -> list:
        return [realdb_binaries["psql"], "-h", str(sockdir), "-p", str(port), "-U", "postgres",
                "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1", *extra]

    def raw(sql: str, *extra: str):
        return subprocess.run(_argv(*extra), input=sql, text=True, capture_output=True)

    def run(sql: str) -> str:
        proc = raw(sql, "-q", "-t", "-A")
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return proc.stdout

    def tags(sql: str) -> list:
        proc = raw(sql)
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return [line.strip() for line in proc.stdout.splitlines()
                if re.fullmatch(r"(UPDATE|INSERT|DELETE|BEGIN|COMMIT) ?\d*", line.strip())]

    run.raw = raw
    run.tags = tags
    try:
        yield run
    finally:
        pg_cluster.stop_cluster(realdb_binaries["pg_ctl"], datadir)
        shutil.rmtree(sockdir, ignore_errors=True)


def _as_runner_would(sql: str) -> str:
    """复现 `MigrationRunner` 的 `jdbc.execute(整份文件)` 语义（整份文件一个事务）。"""
    return "BEGIN;\n" + sql + "\nCOMMIT;\n"


def _values(run) -> list:
    """夹具行读数（`cfg-new-*` 是「只给 tenant 插入」的探针行，不进这份读数）。"""
    out = run(f"SELECT id || '=' || {COLUMN} FROM {TABLE} "
              f"WHERE id NOT LIKE 'cfg-new-%' ORDER BY id;")
    return [line for line in out.splitlines() if line.strip()]


def _column_default(run) -> str:
    out = run("SELECT coalesce(column_default, '<NULL>') FROM information_schema.columns "
              f"WHERE table_name = '{TABLE}' AND column_name = '{COLUMN}';")
    return out.strip()


def _insert_default(run, tenant_id: int) -> str:
    """只给 tenant ⇒ 读回落库值 = 列默认值。"""
    out = run(f"INSERT INTO {TABLE} (id, tenant_id) VALUES ('cfg-new-{tenant_id}', {tenant_id}) "
              f"RETURNING {COLUMN};")
    return out.strip()


def test_real_db_backfills_only_the_old_default_and_moves_the_column_default(psql):
    """核心（真库）：新行落 0.03；旧默认值的行跟到 0.03；`0.25` / `0` 原样；列默认值同步。"""
    psql(_DDL + _SEED)
    assert _values(psql) == ["cfg-custom=0.250", "cfg-legacy=0.300", "cfg-zero=0.000"]
    assert _insert_default(psql, 10) == "0.300", "迁移前列默认值应为旧默认值（病根）"

    psql(_as_runner_would(_read(MIGRATION)))

    assert _values(psql) == ["cfg-custom=0.250", "cfg-legacy=0.030", "cfg-zero=0.000"], (
        "只许把「等于旧默认值」的那行改成新值：商家自定义值（0.25）与「0 = 不留边」必须原样")
    assert _insert_default(psql, 11) == "0.030", "迁移后新建行应落新默认值"
    assert _column_default(psql).startswith(NEW_VALUE), (
        f"`information_schema.column_default` 没同步到 {NEW_VALUE}：{_column_default(psql)}")


def test_real_db_migration_is_idempotent(psql):
    """连跑两遍：第二遍 `UPDATE 0`，且净效果逐值相同（`MigrationRunner` 硬要求）。"""
    psql(_DDL + _SEED)
    first = psql.tags(_as_runner_would(_read(MIGRATION)))
    snapshot = _values(psql)
    second = psql.tags(_as_runner_would(_read(MIGRATION)))
    assert "UPDATE 1" in first, f"第一遍应恰好回填 1 行，实际命令标签：{first}"
    assert "UPDATE 0" in second, f"第二遍应匹配 0 行（幂等闸），实际命令标签：{second}"
    assert _values(psql) == snapshot, "第二遍后净效果必须逐值相同"


def test_real_db_range_predicate_would_clobber_custom_values(psql):
    """判别力自证（反恒真）：把谓词换成范围匹配 ⇒ 商家自定义值真的会被改 —— 所以「逐字相等」不是空话。"""
    psql(_DDL + _SEED)
    drifted = _read(MIGRATION).replace(f"WHERE {COLUMN} = {OLD_VALUE}", f"WHERE {COLUMN} <> {NEW_VALUE}")
    psql(_as_runner_would(drifted))
    assert _values(psql) == ["cfg-custom=0.030", "cfg-legacy=0.030", "cfg-zero=0.030"], (
        "注入「范围匹配」版本后应把 0.25 / 0 也一起改掉（证明严格谓词有判别力）")
