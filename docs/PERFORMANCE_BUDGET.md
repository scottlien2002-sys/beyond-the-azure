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

數值定義（與 `src/performance/perfStats.ts` 一致）：
- 平均 FPS = 幀數 ÷ 總時間（時間加權）。
- 1% Low FPS = 最慢 1% 幀的平均 FPS。
- Draw Calls 取自 `SceneInstrumentation.drawCallsCounter`；三角形 = active indices ÷ 3。

## 2. 預算分配草案（翡翠森林，Stage 2–3 參考）

| 類別 | Draw Calls | 三角形 | 貼圖記憶體 |
|---|---|---|---|
| 地形（分區 + 混合材質） | 20 | 40k | 24 MB |
| 森林樹木（含 LOD、Impostor） | 50 | 90k | 24 MB |
| 草 / 花 / 蕨 / 灌木 | 50 | 50k | 12 MB |
| 岩石 | 20 | 25k | 8 MB |
| 地標（石橋、水車屋、巨樹） | 25 | 50k | 24 MB |
| 水、瀑布、粒子 | 10 | 10k | 6 MB |
| 遠景（山、城堡、天空、雲） | 10 | 20k | 10 MB |
| 角色 + 武器 | 10 | 15k（LOD1 常用距離） | 12 MB |
| 陰影 pass | 40 | （重算） | 4–16 MB 陰影圖 |
| 後處理 / UI | 15 | — | 依解析度 |
| **合計** | **≈250** | **≈300k** | **≈128 MB** |

貼圖記憶體估算前提：使用 KTX2→ASTC；若 iPhone 不支援 ASTC 而退回未壓縮 RGBA，記憶體將放大數倍，需重新評估。

## 3. 效能不足時檢查順序

1. Draw Calls　2. 材質切換　3. 貼圖記憶體　4. 植被透明重疊　5. 陰影渲染成本　6. 不必要的場景物件　7. LOD 與剔除　8. Shader 複雜度　9. 渲染解析度　10. CPU 與 GPU Frame Time

**禁止**：直接刪除大量植被、或以低品質幾何替換正式模型來取得表面上的 FPS PASS。所有降級措施必須在報告中列明並經使用者同意。

## 4. 監測工具（Stage 0 已建立）

- `PerfMonitor`：滾動 3600 幀視窗，平均 FPS、1% Low、平均/最大幀時間、無效樣本計數。
- `ErrorMonitor`：未處理錯誤、Promise rejection、Context Lost/Restored、NaN/Infinity。
- `DebugOverlay`：左上角（避開安全區域）顯示即時數據；點擊展開 GPU、DPR、貼圖/材質數。
- 頁面全域：`window.__BTA_PERF__()` 取得快照，供自動化測試讀取。
