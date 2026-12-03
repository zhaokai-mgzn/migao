# 回归用例草稿（issue #9528）

由 `scripts/export_learning_cases.py` 从线上学习工件导出：

- `PB-*.yml`：已生效口径卡 → 可执行用例（`traces.playbook`，可直接被 `run_case` 执行）；
- `GAP-*.yml`：高频知识缺口 → 检索回归骨架（断言是 TODO，**不会红**，禁止原样入库）。

## 复核清单（挪进 `.github/cases/` 之前）

1. 换成正式 case id（按 `.github/cases/` 的前缀与编号规则）；
2. 补 `truths_ref`（`Case Contract` 会校验）；
3. 给每条判据写**会红**的理由（`migao-acceptance` 要求），骨架里的 TODO 必须替换；
4. 跑 `python3 scripts/generated_artifacts_freshness.py --write`；
5. 删掉本目录里的对应草稿（草稿不是用例库，别堆积）。
