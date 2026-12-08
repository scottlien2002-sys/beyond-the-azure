# 決策紀錄：Stage 1.5 畫質分級與資源管理（2026-12-09）

證據：`reports/stage1-5-quality-e2e.json`（CI run 48114175606，15/15，SwiftShader 瀏覽器模擬，DPR 2、640×296 橫向）、`reports/stage1-5/screens/cmp_tiers_gField.png`、`tests/quality.test.ts`（9 項程式邏輯）。**沒有任何一級經過 iPhone 實測；不得宣稱任何一級為 iPhone 最佳配置。**

## 1. 原始問題
同一套渲染框架要能在不同 iPhone 上降級或升級，且切換時不重建 Engine／Scene、不洩漏 GPU 資源；地圖區域要能「進入時載入、離開時釋放」，為 Stage 2 的區域串流打底。

## 2. 三個等級
| 項目 | 低 | **中（預設）** | 高（待 iPhone 驗證） |
|---|---|---|---|
| 解析度策略 | DPR 上限 1.5 | DPR 上限 2（＝Stage 0/1.1 實測配置） | DPR 上限 2 |
| 陰影技術 | PCF（品質 low） | PCF（品質 medium） | CSM 2 層＋PCF |
| 陰影解析度／數量 | 1024 ×1 | 1024 ×1 | 1024 ×2 |
| 陰影距離 | 30 m | 30 m | 60 m |
| 貼圖 | KTX2（UASTC→ASTC/BC7/ETC2）＋JPG 後備；各向異性 1× | 同左；各向異性 4×（Stage 1.1 值） | 同左；各向異性 8× |
| 抗鋸齒 | 原生 MSAA | 原生 MSAA | HDR 管線內 4× MSAA RT（原生 MSAA 在管線內不生效） |
| 後處理 | 無管線（材質內 Image Processing） | 無管線 | Bloom（依色彩方案） |
| 畫面緩衝估算（iPhone 844×390、DPR 3；原生 MSAA 以 4 倍樣本計，iOS 實際可能因 tile memory 較低） | 22.6 MB | 40.2 MB | 103.0 MB |
| SwiftShader 相對 Draw Calls（gField） | 8 | 8 | 21（CSM 第二層陰影 pass） |
| 視覺差異（實際渲染） | 遠處地面較糊（各向異性 1×），mean|Δ| 2.2 | 基準 | 遠處陰影存在、極輕微 Bloom，mean|Δ| 0.35 |
| 預期成本 | 像素量 −44% | 基準 | 陰影 pass ×2、HDR RT＋4× MSAA resolve、Bloom 鏈 |

FXAA 不列入任何等級：Stage 1.3 C10 實測 FXAA 邊緣品質僅與原生 MSAA 相當（+0.6% 高頻能量），卻需要整個後處理管線。

## 3. 選擇理由
- **預設中畫質**：與已在 iPhone 實測過的 Stage 0／1.1 成本完全相同（同 DPR 上限、同陰影、同後處理），風險最低。
- 低畫質只降低最昂貴的兩項（像素數、陰影濾波），不改變美術方向。
- 高畫質的 CSM 2 層與 HDR 管線在 SwiftShader 下成本約為中畫質的 2 倍（相對值），iPhone 是否 ≥45 FPS 未知 → 標示「待 iPhone 驗證」，不作預設。

## 4. 資源管理
- `QualityManager`：一次套用解析度上限、陰影、各向異性、後處理（含管線 MSAA samples）；旋轉／resize 後保持該等級上限；保存在本機瀏覽器並於下次啟動恢復。切換 20 次 GPU 記憶體、貼圖、材質、管線建立／釋放完全平衡（Q06）。
- `AreaResidency`：同時多次請求共用一次載入（連點 3 次只建立 1 次，Q08）、載入後顯示前預先編譯材質與陰影深度 Shader（顯示後前 60 幀 0 次新編譯，Q09）、載入中離開會在完成後立即釋放（Q11）、進出 10 次回到基準（Q10）、`keepOnly()` 一次只保留一個區域 — Stage 2 區域串流沿用此介面。
- 貼圖去重：`TextureCache` 以 URL＋參數為鍵、引用計數，兩個區域用同一張貼圖只佔一份 GPU 記憶體（Stage 1.6 展示區與地表區共用 15 張 KTX2）。
- Context Lost：高畫質（HDR 管線＋CSM）恢復 3 次畫面差 0（Q12）。

## 5. 成本與風險
- 高畫質的 4× MSAA 半浮點管線 RT 估算使畫面緩衝達 103 MB（中畫質 40 MB）；iOS Safari 的實際記憶體與頻寬成本未知，若 iPhone 實測不足，第一個調整是管線 samples 4→2。
- Lab 區（Stage 1.1 測試場）的 9 張 PBR 貼圖目前常駐；Stage 2 正式地圖應改為區域駐留。
- 地表區＋Lab 同時常駐時 GPU 估算約 84.5 MB（SwiftShader，640×296）；正式地圖預算需在 Stage 2 重新分配。

## 6. 需要 iPhone 驗證
三個等級的 FPS／1% Low（遊戲內「一鍵自測」會自動量測並產生報告）、高畫質是否發熱、切換時是否卡頓。
