# case_ids: MC-100
"""评测种子必须**可收敛**（issue #9467 配套）。

## 病（2026-12-01 实测，三条用例同一个根因）

两份种子文件的所有 INSERT 都是 `ON CONFLICT (id) DO NOTHING`（写得很"幂等"），
但**幂等 ≠ 收敛**：一旦记录被写用例/历史跑批改过（扣库存、软删岗位、清主图），
种子**再也修不回来** —— 「种子说 stock=1000」与「库里 stock=0」长期并存，
表现为三条用例恒红且**归因错**（看着像 agent 不干活）：

| 用例 | 现场读数 |
|---|---|
| PR-002 缺货筛选 | `total` 期望 0、实际 **4**（四件种子商品被扣到 0） |
| PR-135 商品图生成 | `IMAGE_SOURCE_MISSING`（`prod_eval_summer.images` 是 `[]`，种子给的是有图） |
| HR-002 建员工 | `role_manage(roles=0)` ⇒「缺少岗位/角色」（岗位被删/软删） |

## 本文件锁什么（结构判据，不连库）

1. 每份种子里都有**收敛段**（`UPDATE ... deleted = 0`）；
2. 收敛段**覆盖该文件声明拥有的每一件 `prod_eval_*` 商品**（新增种子商品忘了收敛 ⇒ 红）；
3. 岗位用 `ON CONFLICT (id) DO UPDATE ... deleted = 0`（不是 `DO NOTHING`）；
4. 收敛段在文件**末尾**（放在中间会被后续 INSERT 抵消 —— 判据必须能分辨顺序）。
"""
import re
from pathlib import Path

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SEEDS = ("xiaobu_eval_seed.sql", "mibao_eval_seed.sql")

CONVERGENCE_MARKER = "0. 收敛段"


def _text(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _convergence_part(text: str) -> str:
    idx = text.find(CONVERGENCE_MARKER)
    return text[idx:] if idx >= 0 else ""


def test_every_seed_has_convergence_section():
    for name in SEEDS:
        assert CONVERGENCE_MARKER in _text(name), (
            f"{name} 缺收敛段：`ON CONFLICT DO NOTHING` 只能保证不重复插入，**不能**把被改过的行修回种子值"
            f"（PR-002 / PR-135 / HR-002 就是这么恒红的）"
        )


def test_convergence_is_last_so_later_inserts_cannot_undo_it():
    for name in SEEDS:
        text = _text(name)
        idx = text.find(CONVERGENCE_MARKER)
        assert idx >= 0, f"{name} 缺收敛段"
        tail = text[idx:]
        # 收敛段之后再出现 INSERT INTO products ⇒ 顺序错了（后写的会覆盖收敛结果）
        assert "INSERT INTO products" not in tail, (
            f"{name} 的收敛段之后还有 `INSERT INTO products` ⇒ 收敛会被后面的插入抵消；收敛段必须在文件末尾"
        )


def test_convergence_covers_every_owned_product():
    """收敛段必须覆盖该文件**拥有**的每一件商品（从 INSERT 段里取 id，避免手抄漏项）。"""
    for name in SEEDS:
        text = _text(name)
        body = text[: text.find(CONVERGENCE_MARKER)]
        owned = set(re.findall(r"\('(prod_eval_[a-z0-9_]+)'", body))
        conv = _convergence_part(text)
        missing = sorted(i for i in owned if i not in conv)
        assert owned, f"{name}: 没扫描到任何 prod_eval_* 商品（判据会静默空跑成绿）"
        assert not missing, (
            f"{name}: 收敛段漏了 {missing} —— 这些商品被改过（库存/主图）后种子修不回来，"
            f"依赖它们的用例会恒红且归因错"
        )


def test_roles_are_upserted_not_do_nothing():
    for name in SEEDS:
        conv = _convergence_part(_text(name))
        assert "INSERT INTO roles" in conv, f"{name}: 收敛段没有岗位（HR-002 靠它恢复）"
        assert re.search(r"ON CONFLICT \(id\) DO UPDATE", conv, re.S), (
            f"{name}: 岗位必须是 `DO UPDATE ... deleted = 0` —— `DO NOTHING` 修不回被删/软删的岗位"
        )
        assert "deleted = 0" in conv, f"{name}: 收敛段必须复位 `deleted = 0`（软删对判据等价于不存在）"

def test_time_sensitive_rows_are_reanchored_to_now():
    """时间敏感夹具必须**每次收敛回「现在」**（issue #9484：跨月即红的夹具时间炸弹）。

    FN-001 断的是 `finance_api` 的 `items` 非空，工具默认查**本月窗口**；
    夹具行若在插入当天写死 `occurred_at = NOW()` 且之后永不更新，一跨月就漂出窗口
    ⇒ 库里明明有流水、用例却红（2026-12-01 实测：模型已用正确的 11-01~12-01 窗口，仍 `items=0`）。
    """
    conv = _convergence_part(_text("mibao_eval_seed.sql"))
    assert "finance_transactions" in conv, "收敛段没有资金流水 —— FN-001 会随月份漂移而红"
    assert "occurred_at = NOW()" in conv, (
        "资金流水的 `occurred_at` 必须在收敛段里复位到「现在」；写死某个日期 = 时间炸弹"
    )
