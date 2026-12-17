# 已驗收角色動畫基準（Accepted Animation Baseline）

- 基準版本：Stage 4-R3，commit `958193a`，備份分支 `backup/stage4-r3-visual-accepted`
- 依據：使用者 iPhone Safari 實機目視驗收 28／28 PASS（`STAGE4_R2_R3_VISUAL_ACCEPTANCE.md`，2026-12-17）
- 目的：後續開發不得任意破壞已驗收的動作品質。本檔定義「什麼算基準」與「改到它時要做什麼」。

## 1. 基準涵蓋的行為

| 項目 | 內容 | 規格與數據 |
|---|---|---|
| 跳躍（R2） | 原地／行走／奔跑三種跳躍、起跳速度時機、落地與恢復、Foot IK 銜接、持劍／收劍 | `STAGE4_R2_REPORT.md`；`data/r2_unit_metrics.json`、`data/r2_jump_trace.json` |
| 三段普通攻擊（R3） | A1 橫斬、A2 反向斜上斬、A3 下劈；上身累加轉動、手臂求解、手腕限制、時間曲線、腳步固定、跑步出刀停穩、自動拔劍 | `STAGE4_R3_REPORT.md`；`data/r3_unit_metrics.json`、`data/r3_attack_trace.json`、`data/r3_trace_r3.json` |
| 骨架求解器 | twoBone／armIK／legIK、攻擊手臂搜尋、鎖骨上限 0.05 rad | 同上 |
| 披風 | 模擬參數、空中跟隨、領口固定點 | R1-R13、R3-12（拉伸 < 1.15／< 1.1） |
| 武器掛載 | 手部／劍鞘掛點、拔劍收劍、跳躍中不切換掛點 | R1 測試 |
| 鏡頭與手機操作 | 跳躍垂直平滑、鏡頭淡出、HUD、觸控輸入 | R1／R2 測試 |

## 2. 基準檔案（`958193a` 的 git blob）

| 檔案 | blob |
|---|---|
| `src/character/animator.ts` | `b2f60f45dcdf` |
| `src/character/combat.ts` | `dde5f8a6f612` |
| `src/character/controller.ts` | `fa474f48d333` |
| `src/character/jumpPose.ts` | `9a2522618861` |
| `src/character/locomotion.ts` | `5135d5e42dca` |
| `src/character/cape.ts` | `da3cad8d6762` |
| `src/character/weapon.ts` | `b3978714f048` |
| `src/character/skeleton.ts` | `48dbdbd32cb1` |
| `src/character/characterSystem.ts` | `f21321e4789d` |

可用 `git rev-parse HEAD:<檔案>` 比對；不同即表示該檔在基準之後改過。

## 3. 自動防護（全部保留，不得刪除或放寬）

- 單元測試 183 項：`tests/stage4r1.test.ts`、`tests/stage4r2.test.ts`（R2-01～R2-13）、`tests/stage4r3.test.ts`（R3-01～R3-12）等。
- 瀏覽器測試：`e2e-r1`（24）、`e2e-r2`（12）、`e2e-r3`（6），以及入口、人物、森林、啟動／Lab、地面／畫質／壓力回歸；部署關卡 `deploy.yml` 全部通過才部署。
- 量測工具：`scripts/stage4r2-jump-trace.ts`、`scripts/stage4r3-attack-trace.ts`、`scripts/stage4r3-hit-lowfps.ts`，可在任一版本重跑並與上列數據檔比較。

自動測試通過只代表沒有偏離量測到的數值，**不等於**目視品質仍然通過。

## 4. 變更規則

1. 與動作無關的開發，不得修改第 2 節的檔案中屬於跳躍、攻擊、求解器、披風、掛載、鏡頭的行為。
2. 若必須修改（例如修錯或效能最佳化）：先說明原因與範圍 → 修改前後各跑一次量測工具並附上差異 → 全部既有測試以原標準通過 → 在報告中標明「已驗收動作有變更，需使用者重新目視確認」，取得使用者確認前不視為已驗收。
3. 不得以降低標準、刪除測試或隱藏差異的方式通過。
4. 效能最佳化若影響畫面上的動作（例如降低更新頻率、簡化求解），一律視為第 2 點的變更。
5. 需要回復時，以 `backup/stage4-r3-visual-accepted` 為準。
