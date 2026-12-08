# Context Lost 監測程式審查（Stage 0-R1）

> **2026-12-08 更新：本文件提出的修正已於 Stage 0-R2 實作並通過 CI，見 reports/STAGE0_R2_REPORT.md。以下保留為 R1 審查原文。**

審查日期：2026-12-08。審查對象：ee07eb9／4803509（兩者 `src/` 完全相同，`git diff ee07eb9 4803509 -- src` 為空）。
依照要求，本次**只審查並提出修正方案，未修改監測程式**；不歸零計數、不隱藏警告，也不假設這是 iOS 的正常現象。

## 使用者回報（ee07eb9，iPhone）
Context Lost **14**；JS Error 0；FPS 60.0／平均 58.7／1% Low 25.0／平均 17.03 ms／最大 56.0 ms。

## 逐項結論

| # | 檢查項目 | 結論 | 證據 |
|---|---|---|---|
| 1 | Context Lost 事件重複監聽（同一來源掛兩次） | **未發現** | `attachCanvas` 只在 `src/main.ts:30` 呼叫一次；`onContextLostObservable.add` 只在 `src/core/engineBoot.ts:153` 一處 |
| 2 | Babylon 事件與 DOM 事件重複計數 | **確認存在** | 同一次遺失會記兩筆：`src/debug/errorMonitor.ts:49`（DOM `webglcontextlost`）＋ `src/core/engineBoot.ts:155`（Babylon `onContextLostObservable`）。CI 證據 `reports/stage0-r1-e2e.json`（run 47953395354，commit 4803509）：只模擬 **1 次**遺失，錯誤紀錄卻有 **2 筆** `contextlost`（"WebGL context lost"、"Babylon onContextLost"，相差 1 ms）；而 Babylon 自己的計數為 `contextLost: 1` |
| 3 | 引擎重複初始化 | **未發現（但裝置端缺乏證據）** | `bootEngine` 只在唯一一次動態 `import()` 中呼叫（`src/main.ts:131–133`）；正式版沒有 HMR；bfcache 還原不會重新執行模組。CI 啟動時錯誤紀錄為空、生命週期計數全為 0。目前沒有「啟動次數」計數器可在 iPhone 上證明這一點 |
| 4 | 手動測試與自然 Context Lost 混合計數 | **確認存在** | 「測試 Context Lost」按鈕（`src/main.ts:57` → `engineBoot.ts:211`）與自然遺失走同一條計數路徑，沒有來源標記 |
| 5 | 頁面生命週期事件造成重複記錄 | **未發現** | `visibilitychange` 只暫停/恢復渲染（`engineBoot.ts:201`），不寫入 Context Lost；沒有 pagehide/pageshow/freeze 監聽 |
| 6 | HUD 計數顯示錯誤 | **確認存在** | HUD「Context Lost」（`src/main.ts:77`）顯示 `errors.count("contextlost")`，即對紀錄清單的計數：(a) 包含第 2 項的雙重紀錄；(b) 清單上限 200 筆（`errorMonitor.ts:14,19`），長時間執行時舊紀錄被移除會使計數**變少**；JS Error、NaN 計數也有同樣問題。展開 HUD 的「Ctx 恢復 x / 遺失 y」才是 Babylon 的單一計數，兩列數字不一致 |
| — | 自動化測試缺口 | **確認存在** | 啟動測試只檢查 Babylon 計數（lost=1、restored=1），沒有檢查 HUD 顯示值，所以 CI 沒有抓到 HUD 顯示 2 |

## 對「14 次」的解讀

- 依第 2 項，HUD 的 14 代表約 **7 次實際遺失事件**（JS Error 為 0，紀錄清單遠低於 200 筆上限，計數未被截斷）。
- 7 次之中包含驗收清單第 6 步按下「測試 Context Lost」的次數（按 1 次 = 1 次事件）。扣除後若仍有 ≥ 1 次，就是**真實的自然遺失**，原因目前**無法判定**：程式沒有記錄每次遺失發生時是否在背景、是否剛旋轉、執行了多久。
- 請提供同一張展開 HUD 截圖中的「**Ctx 恢復 x / 遺失 y**」，以及第 6 步按了幾次。若 y = 7，即可確認雙重計數的推論。
- 尚未驗證的假設：每次恢復後都要重新編譯著色器，會造成單幀卡頓，可能拉低 1% Low（25.0）並造成 56 ms 的最大幀時間。需要有事件時間軸才能驗證。

## 修正方案（建議列為 Stage 0-R2，需使用者同意）

1. **單一計數來源**：只用 DOM `webglcontextlost/restored` 計數（瀏覽器的權威事件）；Babylon observable 只寫除錯紀錄，不計數。
2. **計數與紀錄分離**：ErrorMonitor 改用不受清單上限影響的累計計數器；紀錄清單只保留最近 N 筆供顯示。JS Error、Rejection、NaN 一併修正。
3. **來源分類**：按下測試按鈕時設定一次性旗標，下一次遺失記為「測試」，其餘記為「自然」。HUD 顯示「Context Lost 自然 N／測試 M」，警示只針對自然遺失。
4. **每次遺失的診斷紀錄**：時間、執行秒數、`visibilityState`、距上次背景切換與旋轉的毫秒數、方向、渲染解析度、恢復所需毫秒數、恢復後首幀耗時。展開 HUD 顯示最近 5 筆，並可一鍵複製成文字回報。
5. **啟動次數計數器**：記錄 `bootEngine` 呼叫次數與頁面 `pageshow.persisted`，在裝置端證明引擎沒有重複初始化。
6. **測試補強**：
   - 單元測試：計數器超過 200 筆仍正確，紀錄清單上限不影響計數。
   - 啟動測試：模擬 1 次遺失後，HUD 必須顯示「自然 0／測試 1」，DOM 與 Babylon 兩事件都觸發但只計 1；背景切換與旋轉不產生 Context Lost；啟動次數 = 1。

修正後以 iPhone 複測：依驗收清單操作，自然遺失次數與每次的診斷紀錄即可判定真正原因（例如背景時間過長、記憶體壓力或旋轉），再決定是否需要針對性處理（例如縮短背景後的恢復流程、降低 GPU 記憶體）。

## 狀態
- 監測程式缺陷：**已確認 3 項**（雙重計數、手動與自然混合、HUD 依賴有上限的紀錄清單）＋ 1 項測試缺口。
- 自然 Context Lost 的真實原因：**PENDING**（需 4803509 複測資料及修正後的診斷紀錄）。
- iPhone 實機驗收：**PENDING**，不宣告 PASS。
