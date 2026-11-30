# case_ids: CH-046
"""V221（`tenant_ai_configs.greeting_template`：列默认值 + 存量行值 → 智能客服）的形态 + 真库两遍幂等判据（issue #9400）。

## 病根（为什么"只改代码兜底"不够）

- PR #9396 改了代码侧兜底：`KfSyncWorker.DEFAULT_GREETING` = 「您好，我是智能客服，有什么可以帮您？」；
- #9374 让欢迎语**真的发出去**之后，这条旧默认值第一次有了**用户可见后果**；
- 取值是**租户配置优先**（行里非空就照用）⇒ 用**列默认值**建过 `tenant_ai_configs` 行的租户，
  顾客进会话收到的仍是旧文案「您好，我是 **AI 客服助手**，有什么可以帮您？」—— 与 C 端口径不一致；
- 而列默认值的真值在**建库脚本**里（`backend/admin-api/src/main/resources/db/init/schema.sql`），
  它是**已发布内容**（sha256 指纹账本冻结）⇒ 只能靠**新增迁移**把它推到新文案。

## 本文件钉什么

| 面 | 判据 |
|---|---|
| 存在 / 账本 | 迁移文件存在、版本号唯一且不早于 V221（`>=`，不是 `==`）、已登记进内容指纹账本（否则以后能被静默改） |
| 形态（静态） | 回填的 `WHERE` 是**逐字相等**（`greeting_template = '<旧文案>'`），**不许** `LIKE` / `ILIKE` / `~` / `%`；`SET` 只写 `greeting_template` + `updated_at`；**恰好一条** `ALTER … SET DEFAULT '<新文案>'`；显式 `BEGIN;` / `COMMIT;` |
| 链尾守卫（静态） | 迁移链里**最后**一条设置该列默认值的迁移必须设成新文案 —— 后人再加一条更晚的设回旧文案，当场变红 |
| 真库（临时 PG） | 四行夹具：旧文案 → 新文案、**含旧文案的更长自定义串原样**、另一条自定义欢迎语原样、NULL 原样；行数不变 |
| 真库（列默认值） | 迁移**前**只给 `tenant_id` 插一行 ⇒ 落旧文案；迁移**后**再插一行 ⇒ 落新文案；`information_schema.column_default` 同步 |
| 真库幂等 | 连跑两遍：第一遍 `UPDATE 1`、第二遍 **`UPDATE 0`**，净效果逐值相同 |
| 判别力（注入红证） | 把 `WHERE` 注入成 `LIKE '%AI 客服助手%'` ⇒ 含旧文案的**商户自定义欢迎语会被改**（另一条自定义欢迎语仍不受影响）⇒ 证明「保护自定义值」不是恒真断言 |

## 真库口径

照 `tests/unit_ci_workflows/test_v219_bot_name_backfill.py` 的范式：`initdb` / `pg_ctl` / `psql`
起**临时集群**真跑（缺 PG 的处置收口在 `pg_cluster.py`：CI 判**红** / 本机显式 skip，issue #5203）。
静态文本判据不够 —— 「逐字相等 vs 模糊匹配」的差别、以及「列默认值到底变成什么」，
只有**真行 / 真插入**上才看得见。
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

# 共享件（同族测试的统一写法）：按**包名**导入迁移路径事实源 + 真库收口件。
# 直接以脚本方式运行时包不在路径上，故显式补一次。
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from unit_ci_workflows._migration_paths import LIVE_DIR as _LIVE_DIR  # noqa: E402
from unit_ci_workflows._migration_paths import migration_files as _migration_files  # noqa: E402
from unit_ci_workflows import pg_cluster  # noqa: E402  （起/停集群的唯一收口，issue #5263）
from unit_ci_workflows.injection import inject  # noqa: E402  （注入的唯一原语：锚点漂移 / 不唯一 / 空操作都会抛错，issue #7017）

MIGRATION = _LIVE_DIR / "V221__set_greeting_template_default_smart_service.sql"
LEDGER = Path(__file__).resolve().parent / "migration_fingerprints.json"
SCHEMA_SQL = REPO / "backend/admin-api/src/main/resources/db/init/schema.sql"

TABLE = "tenant_ai_configs"
COLUMN = "greeting_template"
VERSION = 221

#: 旧默认文案 = 建库脚本里那条 `DEFAULT '<旧文案>'`（本迁移唯一的匹配面）
OLD_COPY = "您好，我是 AI 客服助手，有什么可以帮您？"
#: C 端口径的默认欢迎语（= PR #9396 的 `KfSyncWorker.DEFAULT_GREETING`）
NEW_COPY = "您好，我是智能客服，有什么可以帮您？"
#: 商户自定义欢迎语但**含**旧文案 ⇒ 「逐字相等 vs 模糊匹配」的判别力靶子
DECOY_COPY = OLD_COPY + "如有需要请回复 1，人工客服会尽快联系您。"
#: 商户自定义欢迎语（不含旧文案）：一个字都不许动
CUSTOM_COPY = "您好，欢迎光临亿家纺织，我是小美"

#: 「设置本列默认值」的语句形态（静态判据与链尾守卫共用同一份正则）
_SET_DEFAULT_RE = re.compile(
    r"ALTER\s+TABLE\s+tenant_ai_configs\s+ALTER\s+COLUMN\s+greeting_template\s+SET\s+DEFAULT\s+'([^']*)'",
    re.IGNORECASE,
)


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _strip_comments(sql: str) -> str:
    """SQL 注释 → 空，供**可执行语句**判据用。

    ⚠️ 必须去注释：本迁移的头注**故意**写着 `LIKE '%AI 客服助手%'`（解释为什么不用它）、
    旧文案原文与回滚 SQL —— 不剥注释会把这些说明文字当成真语句（#4595 同族）。
    """
    sql = re.sub(r"/\*.*?\*/", "", sql, flags=re.S)
    return re.sub(r"--[^\n]*", "", sql)


def _code() -> str:
    return _strip_comments(_read(MIGRATION))


def _update_stmts(sql: str) -> list:
    return [u for u in re.findall(r"UPDATE\s+tenant_ai_configs[\s\S]*?;", sql) if "SET" in u]


def _default_setters(sources) -> list:
    """`[(version, 设置成的默认值)]`，按版本号升序 —— 「迁移链里谁改过这个默认值」的唯一取法。"""
    found = []
    for version, text in sources:
        for value in _SET_DEFAULT_RE.findall(_strip_comments(text)):
            found.append((version, value))
    return sorted(found)


def _live_sources() -> list:
    """真迁移链（归档 ∪ 活目录，`_migration_paths` 的单一事实源）→ `[(version, sql)]`。"""
    out = []
    for path in _migration_files("V*.sql"):
        matched = re.match(r"^V(\d+)__", path.name)
        assert matched, f"迁移文件名不合 `V<n>__` 约定：{path.name}"
        out.append((int(matched.group(1)), _read(path)))
    return out


# ══════════════════════════ ① 存在性 / 账本 / 形态（静态，零 DB） ══════════════════════════

def test_migration_exists_with_a_unique_version_at_or_after_v221():
    assert MIGRATION.exists(), f"缺少迁移文件：{MIGRATION.name}"
    versions = [int(m.group(1)) for p in _migration_files("V*.sql")
                if (m := re.match(r"^V(\d+)__", p.name))]
    assert versions.count(VERSION) == 1, f"V{VERSION} 版本号重复（{versions.count(VERSION)} 份）"
    # ⚠️ 只许 `>=`，**不许** `== 221`：主张「我是当前最高迁移版本号」是**自毁式真值主张** ——
    # 下一个迁移一落地它必然变红，且报错文案把人指向「新迁移写错了」这个错误行动
    # （守卫 = `tests/unit_ci_workflows/test_self_destruct_assert_guard.py`，issue #5166/#5493）。
    assert max(versions) >= VERSION, (
        f"V{VERSION} 不在迁移链上（当前最大 V{max(versions)}）—— 同步 main 时若被并行包占号，"
        f"按 `test_migration_version_uniqueness.py` 的「后合入者让号」改名")


def test_migration_is_registered_in_the_fingerprint_ledger():
    """迁移不可变护栏：新增迁移必须在内容指纹账本里，否则它以后能被静默改。"""
    ledger = json.loads(_read(LEDGER))["migrations"]
    assert MIGRATION.name in ledger, (
        f"`{MIGRATION.name}` 未登记进 `tests/unit_ci_workflows/migration_fingerprints.json`。\n"
        f"  跑：python3 tests/unit_ci_workflows/test_migration_immutability.py --write-ledger")


def test_backfill_where_clause_is_literal_equality_not_fuzzy():
    """核心判据：`WHERE greeting_template = '<旧文案>'` —— 逐字相等，**不是**模糊匹配。

    为什么这一条是硬要求：旧文案是**旧默认值**，而商户自定义欢迎语里可能含着同一段字
    （如「<旧文案> 如有需要请回复 1」）⇒ 模糊匹配会把商户自己写的欢迎语一起改掉。
    """
    stmts = _update_stmts(_code())
    assert len(stmts) == 1, f"V{VERSION} 应恰好一条回填 UPDATE（实际 {len(stmts)}）"
    stmt = stmts[0]
    assert f"WHERE {COLUMN} = '{OLD_COPY}'" in stmt, (
        f"V{VERSION} 的 WHERE 不是逐字相等匹配（`WHERE {COLUMN} = '<旧文案>'`）：\n{stmt}")
    for fuzzy in ("LIKE", "ILIKE", "~", "%"):
        assert fuzzy not in stmt, (
            f"V{VERSION} 的 UPDATE 里出现模糊匹配关键字 `{fuzzy}` ⇒ 会把含旧文案的"
            f"**商户自定义欢迎语**一起改掉：\n{stmt}")


def test_migration_moves_the_column_default_for_future_rows():
    """列默认值：**恰好一条** `ALTER … SET DEFAULT '<新文案>'`（堵「新建配置行未显式给欢迎语」的洞）。"""
    statements = [s.strip() for s in _code().split(";") if s.strip()]
    alters = [s for s in statements if s.upper().startswith("ALTER")]
    expected = (f"ALTER TABLE {TABLE} ALTER COLUMN {COLUMN} SET DEFAULT '{NEW_COPY}'")
    normalize = re.sub(r"\s+", " ", alters[0]).strip() if alters else ""
    assert len(alters) == 1, f"V{VERSION} 应恰好一条 ALTER（列默认值），实际 {len(alters)}：{alters}"
    assert normalize == expected, (
        f"V{VERSION} 的 ALTER 不是把 `{COLUMN}` 的默认值设成新文案：\n{alters[0]}")


def test_backfill_only_writes_greeting_template_and_updated_at():
    """只许改值：写面 = `greeting_template` + `updated_at`；不 INSERT / DELETE / DROP。"""
    stmt = _update_stmts(_code())[0]
    assert re.search(r"SET\s+greeting_template\s*=\s*'[^']*'\s*,\s*updated_at\s*=\s*NOW\(\)", stmt), (
        f"V{VERSION} 的 SET 子句不是「显式写 {COLUMN} + updated_at」：\n{stmt}")
    upper = _code().upper()
    for forbidden in ("INSERT ", "DELETE ", "DROP ", "TRUNCATE "):
        assert forbidden not in upper, (
            f"V{VERSION} 的可执行语句里出现 `{forbidden.strip()}` —— 本迁移只回填行值 + 改列默认值")


def test_migration_is_explicitly_transactional():
    """`psql -f` 默认逐条 autocommit ⇒ 不显式 `BEGIN/COMMIT` 会留半完成态（V97/V102 的实测口径）。"""
    body = _read(MIGRATION)
    assert re.search(r"^BEGIN;", body, re.M), f"V{VERSION} 缺显式 `BEGIN;`"
    assert re.search(r"^COMMIT;", body, re.M), f"V{VERSION} 缺显式 `COMMIT;`"


def test_migration_documents_why_it_matches_literal_equality_and_how_to_observe():
    """注释里必须写清三件事：为什么改 / 为什么逐字相等 / 可观测性（`UPDATE n`）。"""
    body = _read(MIGRATION)
    assert "旧文案" in body and "商户数据" in body, (
        f"V{VERSION} 没写「为什么只匹配逐字相等」（含旧文案片段的商户欢迎语必须被保护）")
    assert "LIKE" in body, f"V{VERSION} 没写「为什么不用模糊匹配」"
    assert "UPDATE 0" in body, (
        f"V{VERSION} 没写可观测性（psql 的 `UPDATE n` 命令标签 / 幂等时 `UPDATE 0`）")
    assert "schema.sql" in body and "不回改" in body, (
        f"V{VERSION} 没写「不回改建库脚本」（它是已发布内容、指纹冻结）")


def test_schema_still_declares_the_column_with_the_old_copy():
    """真值锚：建库脚本里该列**存在**、且默认值**仍是旧文案** —— 这既是病根、也是本迁移匹配面的出处。

    ⚠️ 这一列是在 `CREATE TABLE tenant_ai_configs (…)` 里声明的（不像 `bot_name` 那样由
    后来的 `ALTER … ADD COLUMN` 追加）⇒ 锚点取「列定义 + 默认字面量」，不锚 DDL 载体形态。
    """
    schema = _read(SCHEMA_SQL)
    assert re.search(rf"{COLUMN}\s+VARCHAR\(\d+\)\s+DEFAULT\s+'{re.escape(OLD_COPY)}'", schema), (
        f"`backend/admin-api/src/main/resources/db/init/schema.sql` 里找不到 "
        f"`{TABLE}.{COLUMN}` 的列定义 +\n  默认值 {OLD_COPY!r} —— 本迁移的靶子/匹配面失去依据："
        f"先去 `git show origin/main:backend/admin-api/src/main/resources/db/init/schema.sql` 复核真值")


# ══════════════════════════ ② 链尾守卫（防后人把默认值改回旧文案） ══════════════════════════

def test_the_last_migration_setting_the_default_sets_the_new_copy():
    """类级判据：迁移链里**最后**一条设置本列默认值的迁移必须设成新文案。

    为什么这条比「V221 文件里有 SET DEFAULT '<新文案>'」更强：后者只钉住**我这一个文件**，
    后人完全可以在 V3xx 里再加一条把默认值设回旧文案（单看 V221 依然绿）。
    判据只看**链尾**（不钉版本号）⇒ 不承担「我是最大号」这种自毁式主张。
    """
    setters = _default_setters(_live_sources())
    assert len(setters) >= 1, (
        f"迁移链里设置 `{TABLE}.{COLUMN}` 默认值的迁移一条都没扫到 ⇒ 扫描口径或靶子变了")
    last_version, last_value = setters[-1]
    assert last_value == NEW_COPY, (
        f"迁移链里**最后**一条设置 `{TABLE}.{COLUMN}` 默认值的迁移是 V{last_version}，"
        f"它把默认值设成了 {last_value!r}（应为 {NEW_COPY!r}）—— "
        f"新增/更晚的迁移把默认值改回旧文案了")
    assert last_version >= VERSION, (
        f"链尾默认值来自 V{last_version}（早于 V{VERSION}）⇒ 本迁移的效果丢了")
    print(f"[#9400 静态] 迁移链里的默认值设置者（版本, 值）= {setters}")


def test_chain_guard_catches_a_later_regression():
    """判别力自证：合成一条**更晚**的「设回旧文案」迁移 ⇒ 链尾守卫必须点名它。

    注入锚在**逻辑**上（合成 sources），不在真文件上 —— 本条不需要改任何仓内文件。
    """
    synthetic = [
        (150, f"ALTER TABLE {TABLE} ALTER COLUMN {COLUMN} SET DEFAULT '您好，我是小布';"),
        (220, f"ALTER TABLE {TABLE} ALTER COLUMN {COLUMN} SET DEFAULT '{NEW_COPY}';"),
        (999, f"ALTER TABLE {TABLE} ALTER COLUMN {COLUMN} SET DEFAULT '{OLD_COPY}';"),
    ]
    setters = _default_setters(synthetic)
    assert setters == [(150, "您好，我是小布"), (220, NEW_COPY), (999, OLD_COPY)], (
        f"链尾守卫的取数面不对（合成的 3 条迁移应全部命中）：{setters}")
    assert setters[-1] != (VERSION, NEW_COPY), "合成链里更晚的那条没有影响到链尾 ⇒ 红证是空断言"
    # 真链的链尾仍是新文案 ⇒ 同一个谓词对真链给绿、对合成链给红（判别力成立）
    assert _default_setters(_live_sources())[-1][1] == NEW_COPY


# ══════════════════════════ ③ 真库判据（临时 PG 集群） ══════════════════════════

#: 与 `backend/admin-api/src/main/resources/db/init/schema.sql` 同形的**最小** DDL：
#: `greeting_template` 的默认值取 **V221 之前**的真实形态（旧文案）—— 这正是「病根」的证据面。
_DDL = f"""
CREATE TABLE tenants (id BIGINT PRIMARY KEY, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE {TABLE} (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id BIGINT NOT NULL REFERENCES tenants(id) UNIQUE,
    {COLUMN} VARCHAR(1024) DEFAULT '{OLD_COPY}',
    bot_name VARCHAR(64) DEFAULT '智能客服',
    channel_configs JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted INTEGER DEFAULT 0);
"""

#: 真库夹具：四行覆盖「旧默认文案 / 含旧文案的自定义串 / 另一条自定义欢迎语 / 未配置」
_SEED = f"""
INSERT INTO tenants (id) VALUES (1), (2), (3), (4), (5), (6), (7);
INSERT INTO {TABLE} (id, tenant_id, {COLUMN}) VALUES
    ('cfg-legacy', 1, '{OLD_COPY}'),
    ('cfg-decoy',  2, '{DECOY_COPY}'),
    ('cfg-custom', 3, '{CUSTOM_COPY}'),
    ('cfg-null',   4, NULL);
"""


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture
def psql(tmp_path, realdb_binaries):
    """临时 PG 集群（unix socket，不占 TCP 端口）；退出时停库删目录。"""
    datadir = tmp_path / "pgdata"
    # ⚠️ socket 目录必须**短**：unix socket 路径有 ~104 字节上限。
    sockdir = Path(tempfile.mkdtemp(prefix="pg9400-"))
    log = tmp_path / "pg.log"
    port = _free_port()
    # 起集群的**唯一实现**（失败 / 中止路径也停库 —— issue #5263 判据①）
    pg_cluster.start_cluster(realdb_binaries, datadir, sockdir=sockdir, port=port, log=log)

    def _argv(*extra: str) -> list:
        return [realdb_binaries["psql"], "-h", str(sockdir), "-p", str(port), "-U", "postgres",
                "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1", *extra]

    def psql_raw(sql: str, *extra: str):
        """不抛异常的入口（红证要断言「注入版**确实**改了不该改的行」）。"""
        return subprocess.run(_argv(*extra), input=sql, text=True, capture_output=True)

    def run(sql: str) -> str:
        proc = psql_raw(sql, "-q", "-t", "-A")
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return proc.stdout

    def tags(sql: str) -> list:
        """读 psql 的**命令标签**（`UPDATE n` / `BEGIN` / `COMMIT`）—— 就是迁移日志里那一行。"""
        proc = psql_raw(sql)
        assert proc.returncode == 0, f"psql 失败：\n{proc.stdout}\n{proc.stderr}"
        return [line.strip() for line in proc.stdout.splitlines()
                if re.fullmatch(r"(UPDATE|INSERT|DELETE|BEGIN|COMMIT) ?\d*", line.strip())]

    run.raw = psql_raw
    run.tags = tags
    try:
        yield run
    finally:
        pg_cluster.stop_cluster(realdb_binaries["pg_ctl"], datadir)
        shutil.rmtree(sockdir, ignore_errors=True)


def _as_runner_would(sql: str) -> str:
    """复现 `MigrationRunner` 的 `jdbc.execute(整份文件)` 语义（整份文件一个事务）。

    ⚠️ 文件内另有自己的 `BEGIN; … COMMIT;` ⇒ 外层再包一层会得到 PG 的
    `WARNING: there is already a transaction in progress`（**不是错误**，无害）。
    """
    return "BEGIN;\n" + sql + "\nCOMMIT;\n"


def _values(run) -> list:
    """逐行读数（`<NULL>` 显式可见，防「没配」被读成「改成了空」）。"""
    out = run(f"SELECT id || '=' || coalesce({COLUMN}, '<NULL>') FROM {TABLE} ORDER BY id;")
    return [line for line in out.splitlines() if line.strip()]


def _insert_default(run, tenant_id: int) -> str:
    """**只给 tenant_id** 插一行（不给欢迎语）⇒ 读回落库值 = 列默认值。"""
    out = run(f"INSERT INTO {TABLE} (id, tenant_id) VALUES ('cfg-new-{tenant_id}', {tenant_id}) "
              f"RETURNING {COLUMN};")
    return out.strip()


def _column_default(run) -> str:
    out = run("SELECT coalesce(column_default, '<NULL>') FROM information_schema.columns "
              f"WHERE table_name = '{TABLE}' AND column_name = '{COLUMN}';")
    return out.strip()


def test_backfills_only_the_literal_legacy_copy(psql):
    """核心：只把逐字等于旧文案的行改成新文案；含旧文案的自定义串、自定义欢迎语、NULL 原样。"""
    psql(_DDL + _SEED)
    before = _values(psql)
    assert before == [
        f"cfg-custom={CUSTOM_COPY}",
        f"cfg-decoy={DECOY_COPY}",
        f"cfg-legacy={OLD_COPY}",
        "cfg-null=<NULL>",
    ], f"夹具没造出预期的四行：{before}（红证前提不成立）"

    psql(_as_runner_would(_read(MIGRATION)))
    after = _values(psql)

    print(f"[#9400 真库] 改前 = {before}")
    print(f"[#9400 真库] 改后 = {after}")
    assert f"cfg-legacy={NEW_COPY}" in after, f"旧文案没被回填成新文案：{after}"
    assert f"cfg-decoy={DECOY_COPY}" in after, (
        f"含旧文案的**商户自定义欢迎语**被改了（必须原样）—— 这说明匹配面变成了模糊匹配：{after}")
    assert f"cfg-custom={CUSTOM_COPY}" in after, f"商户自定义欢迎语被改了（必须原样）：{after}"
    assert "cfg-null=<NULL>" in after, f"未配置（NULL）的行被写了值：{after}"
    assert psql(f"SELECT count(*) FROM {TABLE};").strip() == "4", (
        f"V{VERSION} 增删了行（它只许改值）")


def test_future_rows_get_the_new_default_and_legacy_rows_are_backfilled(psql):
    """列默认值真库读数：迁移**前**新行落旧文案、迁移**后**新行落新文案；存量行逐值符合预期。"""
    psql(_DDL + _SEED)

    before_default = _column_default(psql)
    before_value = _insert_default(psql, 5)         # 迁移前插一行（= 病根现场）

    psql(_as_runner_would(_read(MIGRATION)))

    after_default = _column_default(psql)
    after_value = _insert_default(psql, 6)         # 迁移后再插一行（= 修好后的现场）

    print(f"[#9400 真库] 迁移前 column_default = {before_default} ／ 新建行 = {before_value!r}")
    print(f"[#9400 真库] 迁移后 column_default = {after_default} ／ 新建行 = {after_value!r}")

    assert before_value == OLD_COPY, (
        f"夹具不成立：迁移**前**新插入的行应落旧文案，实际 {before_value!r}"
        f"（column_default={before_default}）—— 靶子没造出来，后面的断言就是空的")
    assert after_value == NEW_COPY, (
        f"迁移后新插入的行应落新文案：expected {NEW_COPY!r} but was {after_value!r}"
        f"（column_default={after_default}）—— 列默认值没被改过来？")
    assert NEW_COPY in after_default, (
        f"`information_schema` 的 column_default 不是新文案：{after_default}")
    assert f"cfg-legacy={NEW_COPY}" in _values(psql), "同一条迁移里的回填没生效"


def test_second_run_updates_zero_rows_and_net_effect_is_identical(psql):
    """真库两遍幂等：第一遍 `UPDATE 1`、第二遍 **`UPDATE 0`**，净效果逐值相同。

    `UPDATE n` 是 psql 的命令标签 —— 也就是**迁移日志里那一行**；本判据直接把它当读数
    （`MigrationRunner` 走 `jdbc.execute` 不回显行数，见迁移头注「可观测性」）。
    """
    psql(_DDL + _SEED)

    first_tags = psql.tags(_as_runner_would(_read(MIGRATION)))
    after_first = _values(psql)
    second_tags = psql.tags(_as_runner_would(_read(MIGRATION)))
    after_second = _values(psql)

    first_update = [t for t in first_tags if t.startswith("UPDATE")]
    second_update = [t for t in second_tags if t.startswith("UPDATE")]

    print(f"[#9400 真库] 第 1 遍命令标签 = {first_tags}")
    print(f"[#9400 真库] 第 2 遍命令标签 = {second_tags}  （UPDATE 0 ⇒ 幂等闸生效）")

    assert first_update == ["UPDATE 1"], (
        f"第一遍应恰好改 1 行（只有旧文案那行），实际 {first_update}")
    assert second_update == ["UPDATE 0"], (
        f"第二遍命中 {second_update} 行 ⇒ 幂等闸失效（旧值谓词丢了？）")
    assert after_first == after_second, (
        f"V{VERSION} **不幂等**：第二遍改了净效果\n  第一遍：{after_first}\n  第二遍：{after_second}")


def test_like_injection_would_clobber_a_greeting_that_quotes_the_old_copy(psql):
    """注入式红证：把 WHERE 换成 `LIKE '%AI 客服助手%'` ⇒ **含旧文案的自定义欢迎语会被改**。

    这条证明「保护自定义值」不是一句注释、也不是恒真断言 —— 匹配面一旦变成模糊匹配，
    上一条测试会**具名**报出 `cfg-decoy` 被改。
    """
    psql(_DDL + _SEED)
    # 注入原语 = `inject()`（不是裸 `str.replace`）：锚点漂移 / 命中不唯一 / 空操作**当场抛错**，
    # 否则「注入没生效」会被读成「判据没牙」（issue #7017；判据 =
    # `tests/unit_ci_workflows/test_red_proof_anchor_liveness.py`）。
    injected = inject(
        _read(MIGRATION),
        f"WHERE {COLUMN} = '{OLD_COPY}'",
        f"WHERE {COLUMN} LIKE '%AI 客服助手%'",
        where=MIGRATION.name,
    )
    assert "LIKE" in _strip_comments(injected), "注入没生效 ⇒ 本红证是空断言"

    psql(_as_runner_would(injected))
    after = _values(psql)
    print(f"[#9400 真库 · 红证] 注入 LIKE 后 = {after}")

    assert f"cfg-decoy={NEW_COPY}" in after, (
        "注入模糊匹配后「含旧文案的自定义欢迎语」**没有**被改 ⇒ 上一条测试里的保护断言是恒真的（红证失败）")
    assert f"cfg-custom={CUSTOM_COPY}" in after, (
        f"不含旧文案的自定义欢迎语本就不该被任何匹配面命中：{after}")