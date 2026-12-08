# QA_PROTOCOL

## 1. 狀態定義

| 狀態 | 意義 |
|---|---|
| PASS | 已有實際證據（測試輸出、報告檔、截圖、使用者實機確認）證明通過 |
| PARTIAL | 部分完成或仍有問題 |
| FAIL | 未達標 |
| PENDING | 尚未執行，或等待使用者驗收 |

**所有數據必須來自實際執行結果，不得捏造。** 無法執行的項目標記 PENDING 或 FAIL 並說明原因。

## 2. 證據分類（報告中必須分開標示）

| 類別 | 來源 | 可證明 | 不能證明 |
|---|---|---|---|
| A. 自動化單元測試 | `npm test`（Node） | 邏輯正確性 | 渲染、效能、手感 |
| B. Headless 瀏覽器測試 | Playwright + Chromium（軟體 GPU） | 模組可在瀏覽器執行、無錯誤 | iPhone 相容性、iPhone 效能 |
| C. CI 建置 | GitHub Actions | 可安裝、可型別檢查、可建置、可部署 | 實機表現 |
| D. 使用者 iPhone 實機 | 使用者回報 + 截圖/螢幕錄影 | 相容性、效能、美術、觸控 | — |

- 自動化測試 PASS ≠ 美術驗收 PASS。
- 模擬輸入測試與真實手指觸控驗證分開標示。
- 正式美術必須使用者 iPhone 實機目視驗收。

## 3. 每階段報告必含

1. 實際執行的指令與輸出摘要（保存於 `reports/`）。
2. 版本資訊（Babylon.js、TypeScript、Vite、瀏覽器）。
3. 每個驗收項目的狀態與證據類別。
4. 已知問題與風險。
5. 使用者需執行的實機驗收清單。

## 4. iPhone 實機驗收通用清單

1. 以 Safari 開啟部署網址，橫向持握。
2. 加入主畫面後以全螢幕開啟（如需要）。
3. 記錄除錯 HUD：FPS、1% Low、draw calls、err / ctxLost / NaN。
4. 點擊 HUD 展開，截圖記錄 GPU / GL 版本 / DPR。
5. 依階段要求持續運行指定時間（Stage 6 為 15 分鐘），記錄是否發熱降頻、是否崩潰重載。
6. 切換 App 再回來（測試 Context Lost 復原）。
7. 直向/橫向切換，確認畫面與安全區域。
8. 回報截圖給 Claude 判讀。

## 5. Context Lost / NaN / 錯誤

任何一次 WebGL Context Lost、NaN/Infinity 或未處理錯誤即該項 FAIL，需附重現步驟。

## 6. 執行注意事項（Stage 0-R1 起）

- （Stage 0-R2 起已改為 A/B 兩組統計，見 PERFORMANCE_BUDGET §1.1；不再需要等待 60 秒。）
- 此 repository 的推送事件觸發 Actions 可能延遲；Claude 以手動觸發（workflow_dispatch）執行 CI 與部署，並以 run ID 作為證據。
- 已部署版本以 HUD「版本」列的 commit 短碼核對。

## 7. Stage 0-R2 iPhone 實機驗收規範

驗收時以 HUD「複製完整診斷報告」回傳資料；每項結果由使用者實機確認，Claude 不得代為宣告 PASS。

| 項目 | 操作 | 通過條件 |
|---|---|---|
| A. 靜置 | Safari 橫向開啟，等「取樣狀態」顯示取樣中後，前景靜置 ≥ 120 秒，不按測試按鈕 | 自然 Context Lost 0；JS Error 0；NaN/Infinity 0；Engine 初始化 1；Scene 初始化 1；Render Loop 數量 1；**穩定前景**平均 FPS ≥ 45、1% Low ≥ 30 |
| B. 操作 | 單指旋轉、雙指縮放，持續 60 秒 | 畫面、材質、陰影正常 |
| C. 背景切換 | 切到背景 10 秒再返回，重複 3 次 | 畫面正常恢復；背景/恢復各 +3；記錄自然 Context Lost 是否發生，若發生須附恢復結果與診斷紀錄 |
| D. 旋轉 | 橫→直→橫，重複 3 次 | 比例與 HUD 正常；Engine/Scene 初始化仍為 1 |
| E. 手動 Context Lost | 連按 3 次（每次等恢復完成） | 測試遺失 +3、測試恢復 +3、自然遺失不增加、未恢復 0；畫面/材質/陰影/鏡頭正常 |
| F. 持續穩定 | 前景 15 分鐘 | 無黑屏、凍結、異常重新初始化；保存完整診斷報告 |

自動化測試（headless Chromium + SwiftShader）全部屬**模擬**，不能取代上表。

## 8. Stage 0 結案紀錄（2026-12-08）

- 使用者完成並接受 Stage 0-R2 A–F 人工實機驗收（版本 a04feaf），證據：`reports/iphone/STAGE0_R2_IPHONE_ACCEPTANCE.md`。
- A 項有完整數值；**B–F 的最終累計診斷數值證據尚待補存**（以使用者人工回報為依據）。
- Stage 0 完成備份分支：`backup/stage0-complete` → a04feaf。

## 9. 證據類別（Stage 1 起沿用）

每項驗收必須標示：**程式邏輯測試**（Node 單元測試）、**瀏覽器模擬測試**（headless Chromium + SwiftShader）、**人工美術驗收**（使用者 iPhone 目視）。前兩者通過不等於美術 PASS。

## 10. Stage 1.1 iPhone 實機驗收（Rendering Lab，美術目視 + 效能）

開啟部署網址（橫向）。Lab 控制面板在右下角，短螢幕預設收合，點「展開 ▲」。每項完成後按 HUD「複製完整診斷報告」回傳。

| # | 操作 | 判定（使用者目視 / 數值） |
|---|---|---|
| 1 | 總覽靜置，等 HUD 取樣狀態為「取樣中」後 60 秒 | 穩定前景平均 FPS ≥ 45、1% Low ≥ 30；自然 Context Lost 0；JS Error 0；NaN 0；Engine/Scene 初始化 1；Render Loop 1；Draw Calls ≤ 60 |
| 2 | HDRI 依序切 A → B → C → D（自然材質區） | 亮度逐級增加；C 不泛白、暗部保留細節；D 是否過亮；A 為無環境光基準 |
| 3 | IBL 關 / 背景 關 / 旋轉 ±45° | 天空與物件光照可分別控制；旋轉時天空與光線方向同步 |
| 4 | 金屬/粗糙度矩陣 | 左下（金屬 0、粗糙 0）有清晰反射；右上（金屬 1、粗糙 1）霧面；無失真或過亮 |
| 5 | 自然材質區近看（單指旋轉、雙指縮放） | 岩石、木材、青苔石材無塑膠感、無不合理高反光；比例自然 |
| 6 | Normal 區 + Normal 強度按鈕 | 0 → 2 凹凸逐級增加；無反向、無過度銳利 |
| 7 | 色彩空間區 | 灰/白/黑中性不偏色；白不過曝、黑有細節；綠/木/岩自然 |
| 8 | 背景切換 ×3、旋轉 ×3、測試 Context Lost ×3 | 恢復後 HDRI、材質、陰影、鏡頭正常 |
| 9 | 「回到預設鏡頭」 | 立即回到該區預設角度 |
| 10 | HUD 展開「Rendering Lab」區 | 記錄貼圖 GPU 估算、Shader 編譯、資產載入、材質切換、各 HDRI 設定的穩定 FPS |

自動化測試（程式邏輯 / 瀏覽器模擬）通過不等於美術 PASS；美術以本表使用者目視為準。
