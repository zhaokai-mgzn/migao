"""Layer 0「时间基准」：让模型知道**今天几号**（issue #9467）。

## 病（2026-12-01 线上实测，不是推断）

| 读数 | 值 |
|---|---|
| 问米宝「今天是几月几号」 | 答 **2026 年 9 月 2 日** |
| 真实日期 | **2026-12-01**（差 3 个月） |
| `app/` 内日期注入 grep | **零命中**（模型只能猜） |
| 评测 FN-001 | `get_transactions(2026-09-01~2026-09-30)` ⇒ `items=0`，库里当天有 30 条流水 |

后果不止「问日期答错」：所有**相对时间**（今天 / 本月 / 最近一周 / 上个月对账 / 近 7 天报表）
都被换算到一个编造的窗口上 ⇒ 查出来的数是错的，而且看起来像「业务没数据」。

## 为什么单独一个文件

`base_skill.py` 是 LOC 冻结文件（`tests/unit_ci_workflows/loc_freeze_ledger.json`，2750 行，
「追加一行就红」）。时间基准是**每回合现算**的注入，不该为了它抬高冻结值 ⇒ 独立成模块，
由 `execution/prepare_turn.py` 在组装 System Prompt 后拼接。

## 口径

- 按**本机时区**（Asia/Shanghai）算，不用 UTC（用户口径：一切时间表达用本机时区）；
- **每回合现算，绝不缓存** —— 缓存跨天就是「今天永远是那天」；
- 明令禁止编造日期 / 用猜测的区间查数（只说「今天是 X」不够，模型仍可能换算错）。
"""
import os
from datetime import datetime
from typing import Optional
from zoneinfo import ZoneInfo

# 系统业务时区（部署级配置；缺省 Asia/Shanghai，与 admin-api / 前端同源）
TZ = (os.environ.get("MIGAO_TIMEZONE") or "Asia/Shanghai").strip()
WEEKDAYS = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")

HEADING = "## 时间基准（每次请求现算，勿推测）"


def time_anchor(now: Optional[datetime] = None) -> str:
    """当前时间基准（纯函数，可注入 `now` 以便判据可复现）。"""
    current = now or datetime.now(ZoneInfo(TZ))
    weekday = WEEKDAYS[current.weekday()]
    return (
        f"{HEADING}\n\n"
        f"今天是 {current:%Y-%m-%d}（{weekday}），当前时间 {current:%H:%M}，时区 {TZ}。\n"
        "用户说「今天 / 本月 / 最近 / 上个月 / 近 N 天」等相对时间时，**先按上面的日期换算成具体区间**"
        "再查数据；换算不出就说不知道并反问，**绝不编造日期或用猜测的区间去查**。"
    )


def with_time_anchor(system_prompt: str, now: Optional[datetime] = None) -> str:
    """把时间基准拼到 System Prompt **最顶层**（先于身份/原则 —— 它约束后面每一层对时间的解释）。"""
    return f"{time_anchor(now)}\n\n{system_prompt}"
