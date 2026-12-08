# Stage 0-R2 iPhone 實機驗收證據

- 來源：使用者 2026-12-08 回報（iPhone Safari 實機）。本檔逐字保存使用者提供的數值，Claude 未修改、未補算。
- 版本：a04feaf（Stage 0-R2）。
- 結論：使用者正式接受 Stage 0 人工操作驗收（A–F 完成，補充「無異常」），批准進入 Stage 1.1。

## 1. 純前景穩定取樣（使用者提供的診斷數值）

| 項目 | 數值 |
|---|---|
| 穩定前景取樣時間 | 165.078 秒 |
| 平均 FPS | 59.9838 |
| 1% Low | 47.1238 |
| 平均 Frame Time | 16.6712 ms |
| P95 | 17.1 ms |
| P99 | 18.1 ms |
| 最大 Frame Time | 36 ms |
| 自然 Context Lost | 0 |
| JS Error | 0 |
| Promise Rejection | 0 |
| NaN / Infinity | 0 |
| Engine 初始化 | 1 |
| Scene 初始化 | 1 |
| Active Render Loop | 1 |
| 渲染解析度 | 1748×696 |
| Draw Calls | 3 |
| WebGL2 | PASS |
| ASTC / ETC2 / Float RT / Half Float RT | 支援 |

對照 Stage 0-R2 靜置門檻（QA_PROTOCOL §7-A）：平均 FPS ≥ 45、1% Low ≥ 30、自然 Context Lost 0、JS Error 0、NaN 0、Engine/Scene 初始化 1、Render Loop 1 —— 以上數值皆符合。

## 2. 先前手動 Context Lost 恢復測試（使用者提供）

| 項目 | 數值 |
|---|---|
| 測試遺失 | 1 |
| 測試恢復 | 1 |
| 自然遺失 | 0 |
| 恢復耗時 | 1545 ms |
| 未恢復事件 | 0 |

## 3. 各驗收項目狀態

| 項目 | 狀態 | 證據 |
|---|---|---|
| A 靜置 | PASS（使用者驗收） | §1 數值 |
| B 鏡頭操作 | PASS（使用者人工回報「完成、無異常」） | **最終數值證據待補存** |
| C 背景切換 ×3 | PASS（使用者人工回報） | **最終累計診斷數據待補存**（背景/恢復次數、自然遺失數） |
| D 旋轉 ×3 | PASS（使用者人工回報） | **最終累計診斷數據待補存**（旋轉次數、Engine/Scene 初始化） |
| E 手動 Context Lost ×3 | PASS（使用者人工回報） | **最終累計診斷數據待補存**（§2 為先前單次測試，不是 3 次的最終累計） |
| F 15 分鐘穩定性 | PASS（使用者人工回報） | **最終診斷報告待補存** |

B–F 以使用者人工回報為依據；尚未收到的最終累計診斷數據不得補寫或推算。使用者提供後，請把「複製完整診斷報告」的全文存為 `reports/iphone/STAGE0_R2_FINAL_DIAG.txt`。
