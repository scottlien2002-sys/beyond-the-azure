# PERFORMANCE_BUDGET

> 以下為**初始工程目標，不是已達成的實測結果**。可在實測後提出修訂，但不得藉此降低正式美術標準。

## 1. 總預算

| 項目 | 初始目標 |
|---|---|
| iPhone 平均 FPS | 45～60 |
| 1% Low FPS | ≥ 30 |
| Draw Calls | 優先控制在 250 以內 |
| 可見三角形 | 初始控制在 300,000 以內 |
| GPU 貼圖記憶體（估算） | 優先控制在 128 MB 以內 |
| 主要陰影光源 | 1 個 |
| 初始陰影解析度 | 1024～2048 |
| 連續遊玩測試 | 至少 15 分鐘 |
| WebGL Context Lost | 0 |
| NaN / Infinity | 0 |
| 未處理程式錯誤 | 0 |

## 1.1 效能統計方式（Stage 0-R2 起，`src/performance/perfSampler.ts`、`frameHistogram.ts`）

兩組獨立統計，HUD 與診斷報告同時顯示，**不得只引用較漂亮的一組**：

| 統計 | 取樣範圍 |
|---|---|
| A. 完整工作階段 | 頁面載入後所有有效幀時間（含載入、預熱、恢復、操作卡頓） |
| B. 穩定前景 | Scene 載入完成（所有材質/著色器就緒）後，再經 10 秒**已渲染時間**的預熱才開始；背景期間、Context 遺失期間不取樣；每次 Context 恢復後 10 秒已渲染時間記入獨立的「恢復預熱區間」；正常前景渲染的卡頓**不排除** |

- 背景或 Context 遺失造成的時間空隙**永遠不記為一幀**（恢復後第一幀只重新起算）。
- 預熱以「已渲染時間」計算，因此背景時間不會被當成預熱。
- 每組顯示：目前 FPS（最近 30 幀）、平均 FPS、1% Low、平均 Frame Time、P95、P99、最大 Frame Time、有效取樣時間、有效取樣幀數。

定義：
- **平均 FPS** = 幀數 ÷ 幀時間總和（時間加權，不是各幀 FPS 的平均）。
- **1% Low** = 最慢 1% 幀的平均 FPS = n ÷ Σ(最慢 n 幀的幀時間)，n = max(1, floor(幀數 × 1%))。
- **P95 / P99** = 由小到大排序後第 ceil(幀數 × 95% / 99%) 幀的幀時間。
- 實作：< 1000 ms 的幀放入 0.1 ms 間隔的直方圖（每幀誤差 ±0.05 ms），≥ 1000 ms 的幀保留精確值；15 分鐘測試不需排序全部樣本。
- 「重新開始效能取樣」只清除 A、B 與恢復區間的幀統計；錯誤、Context Lost、生命週期累計數值不受影響。
- Draw Calls 取自 `SceneInstrumentation.drawCallsCounter`；三角形 = active indices ÷ 3。
- iPhone 驗收以 **B. 穩定前景** 判定平均 FPS ≥ 45、1% Low ≥ 30；A 必須同時回報。

## 2. 預算分配草案（翡翠森林，Stage 2–3 參考）

| 類別 | Draw Calls | 三角形 | 貼圖記憶體 |
|---|---|---|---|
| 地形（分區 + 混合材質，含石板路 TEX-TER-005） | 20 | 40k | 26 MB |
| 森林樹木（含 LOD、Impostor） | 50 | 85k | 24 MB |
| 草 / 花 / 蕨 / 灌木 | 45 | 47k | 11 MB |
| 岩石 | 20 | 25k | 8 MB |
| 地標（石橋含木護欄、水車屋含水車與窗燈、巨樹） | 25 | 50k | 24 MB |
| 環境點綴（旗幟 2、圍欄 2、煙囪煙 1、林間光束 1） | 6 | 6k | 2 MB |
| 水、可抵達瀑布、粒子 | 10 | 10k | 6 MB |
| 遠景（山、城堡、遠景大瀑布 3、天空、雲） | 13 | 22k | 10 MB |
| 角色 + 武器 | 10 | 15k（LOD1 常用距離） | 12 MB |
| 場景 NPC（同時可見 ≤ 3 名，LOD1/LOD2 為主） | 6 | — （併入角色三角形時另計 ≤ 18k，見下） | 4 MB |
| 陰影 pass | 30 | （重算） | 4–16 MB 陰影圖 |
| 後處理 / UI | 15 | — | 依解析度 |
| **合計** | **≈250** | **≈300k**（不含 NPC）/ **≈318k**（含 3 名 NPC） | **≈128 MB** |

**2026-12-08 修訂說明（因 REF-001 新增需求，確有新增預算需求）**
- 新增：環境點綴 +6 draw calls / +6k 三角形 / +2 MB；遠景大瀑布 +3 draw calls / +2k / 0 MB（共用水體貼圖）；NPC +6 draw calls / ≤ 18k / +4 MB；石板路 +2 MB。
- 為維持總 draw call 250：草花 50→45、陰影 pass 40→30（NPC 與點綴物不投射即時陰影或僅近距離投射）。
- 為維持總貼圖 128 MB：草花 12→11 MB；遠景大瀑布共用水體貼圖。
- 三角形：樹木 90k→85k、草花 50k→47k；**3 名 NPC 同時可見時預計超出 300k 約 18k**。此為已知風險，Stage 5 實測後二選一：NPC 以 LOD1/LOD2 為主降至 ≤ 300k，或依實測數據提出預算修訂申請。不以刪減植被或降低正式模型品質處理。
- 以上皆為初始工程目標，Stage 2–5 以 iPhone 實測修訂。

貼圖記憶體估算前提：使用 KTX2→ASTC；若 iPhone 不支援 ASTC 而退回未壓縮 RGBA，記憶體將放大數倍，需重新評估。

## 3. 效能不足時檢查順序

1. Draw Calls　2. 材質切換　3. 貼圖記憶體　4. 植被透明重疊　5. 陰影渲染成本　6. 不必要的場景物件　7. LOD 與剔除　8. Shader 複雜度　9. 渲染解析度　10. CPU 與 GPU Frame Time

**禁止**：直接刪除大量植被、或以低品質幾何替換正式模型來取得表面上的 FPS PASS。所有降級措施必須在報告中列明並經使用者同意。

## 4. 監測工具（Stage 0-R2）

- `PerfSampler`：A/B 兩組統計 + 恢復預熱區間（見 §1.1）。
- `Telemetry`：工作階段累計計數（Context Lost 自然/測試、恢復、未恢復、恢復耗時、JS Error、Promise Rejection、NaN/Infinity、Engine/Scene 初始化、Render Loop 啟動/停止、背景/前景、旋轉/Resize），與 Ring Buffer 事件紀錄分離；DOM 監聽登錄表。
- `ContextLossTracker`：DOM 事件為唯一計數來源，事件 ID、遺失/恢復配對、重複回呼忽略、手動/自然分類、診斷紀錄（原因一律 Unknown）。
- `DebugOverlay`：HUD；展開後提供「測試 Context Lost」「重新開始效能取樣」「複製完整診斷報告」。
- 頁面全域：`window.__BTA__.snapshot()`、`window.__BTA__.report()` 供自動化測試讀取。

## 5. Stage 1.1 Rendering Lab（暫定測試場預算，不代表正式地圖）

| 項目 | 目標 | CI 量測（SwiftShader，非 iPhone） |
|---|---|---|
| Draw Calls | ≤ 60 | 59（總覽，含陰影 pass） |
| 貼圖 GPU 記憶體估算 | ≤ 64 MB | **80.5 MB（超出 16.5 MB）** |
| 材質 / 貼圖 | — | 44 / 17（GPU 貼圖去重後） |
| Shader 編譯 | — | 275 ms / 31 次（SwiftShader） |
| iPhone FPS / 1% Low | ≥ 45 / ≥ 30 | **PENDING（iPhone 實測）** |

貼圖記憶體明細（估算，含 mip）：9 張 1k 自然材質貼圖 RGBA8 各 5.33 MB = 48.0；背景 cube 512² RGBA16F 16.0；陰影圖 1024² RGBA16F 8.0；IBL cube 256² RGBA16F 4.0；標籤 4 × 1.0；BRDF LUT 0.5。

超出原因與選項（**未自行降低畫質，待使用者決定**）：
1. **KTX2 / ASTC 壓縮 9 張材質貼圖**（建議）：每張約 1.33 MB → 共省約 36 MB，總計約 44 MB；需 CI 轉檔工具鏈，屬原 Stage 1 規劃但不在 1.1 範圍。
2. 背景天空 512 → 256：省 12 MB，但天空明顯變糊（降低畫質）。
3. ORM 改 512：省約 12 MB，粗糙度/AO 細節略減。

## 6. Stage 1.1-R1 KTX2 / ASTC 後（CI run 48014239203，瀏覽器模擬，非 iPhone）

| 項目 | 原始 JPG（Stage 1.1） | KTX2（R1，正式模式） |
|---|---|---|
| 9 張 PBR 貼圖 GPU（估算） | 48.0 MB（RGBA8 + mips，9 × 5,592,404 B） | **12.0 MB**（ASTC 4×4，16 B/區塊，11 層，9 × 1,398,128 B） |
| 背景 cube 512² RGBA16F | 16.0 | 16.0（未變） |
| IBL cube 256² RGBA16F | 4.0 | 4.0（未變） |
| 陰影 RT 1024² RGBA16F（render target） | 8.0 | 8.0（未變） |
| 標籤 4 × 1024 RGBA8 | 4.0 | 4.0 |
| BRDF LUT | 0.5 | 0.5 |
| **GPU 總計（估算）** | **80.5 MB** | **44.5 MB**（目標 ≤ 64 MB；理想約 44 MB） |
| 材質貼圖下載量 | 6.40 MB（JPG） | 9.52 MB（KTX2，UASTC + zstd 19） |
| CPU 解碼暫存（Estimated） | 每張 4 MB RGBA | 約 33.5 MB 合計峰值上限（每張：檔案 + 轉碼輸出 × 2），載入後釋放 |
| 比較模式切換暫態峰值（Estimated） | — | 92.5 MB（兩套同時存在僅於切換期間 ≈ 0.2–0.3 s，切換後回到單套） |

- 「KTX2 檔案大小 ≠ GPU 記憶體」：KTX2 下載比 JPG 大約 49%（UASTC 為可轉碼的高品質格式），但 GPU 只佔 1/4。
- 實際 GPU 格式以 `InternalTexture.format` 回報（CI SwiftShader：ASTC 4×4 RGBA 0x93B0）；**iPhone 實際格式待實機確認**。
- 沒有降低任何貼圖、天空或陰影解析度，材質參數未改。

## 7. Stage 1.2 陰影成本（CI SwiftShader，非 iPhone；frame time 只供相對比較）

| 模式 | Shadow RT（估算） | GPU 總計（估算） | Draw Calls（S1／S4） | 陰影 Draw Calls |
|---|---|---|---|---|
| 關閉 | 0 | 42.2 MB | 14／18 | 0 |
| Hard 1024 | 12 MB（RGBA16F 8 + DEPTH32F 4） | 54.2 MB | 35／36 | 21／18 |
| PCF 512 | 3 MB | 45.2 MB | 35／36 | 21／18 |
| **PCF 1024（預設）** | 12 MB | **54.2 MB** | 35／36 | 21／18 |
| PCF 1024 R16F | 6 MB | 48.2 MB | 35／36 | 21／18 |
| PCF 2048 | 48 MB | 90.2 MB（超出 80） | 35／36 | 21／18 |
| PCSS 1024 | 12 MB | 54.2 MB | 35／36 | 21／18 |
| CSM 2 層 PCF 1024 | 24 MB | 66.2 MB | 84／88 | 70 |
| CSM 2 層 PCF 1024 R16F | 12 MB | 54.2 MB | 84／88 | 70 |
| CSM 3 層 PCF 1024 | 36 MB | 78.2 MB | **119／123（超出 100）** | 105 |
| CSM 3 層 PCF 1024 R16F | 18 MB | 60.2 MB | 119／123 | 105 |
| CSM 3 層 PCF 2048 | 144 MB | 186.2 MB（診斷） | 119／123 | 105 |

- 更正：Stage 1.1／R1 的估算漏算 PCF 比較用的深度貼圖（DEPTH32F 1024²＝4 MB）；Stage 1.2 起改為列舉引擎全部貼圖。Shadow Lab 另增 4 個標籤（4 MB）與 2 張程序遮罩（1.7 MB）。
- 陰影 Pass 的 GPU 時間：WebGL 無計時器 → Unavailable。iPhone FPS／1% Low：PENDING。
