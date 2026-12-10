# 《蒼穹之境》Stage 1.2 收尾 → Stage 1.6 整合報告（自主開發模式）

證據標示：程式邏輯／瀏覽器模擬（SwiftShader）／實際渲染（CI 截圖）。**本報告沒有任何 iPhone 實機數據與人工美術驗收結果。**

## A. 完成內容
- 1.2 收尾：PCF 1024 穩定基準；PCSS、CSM 2 層為候選；CSM 3 層不作預設；緊縮 RT 能力檢測＋執行期退回。
- 1.3：4 組色彩方案固定鏡頭比較，遊戲區暫定「A 自然寫實」。
- 1.4：五種 CC0 地表材質（KTX2）＋地表測試區。
- 1.5：低／中／高畫質、QualityManager、AreaResidency。
- 1.6：自然環境展示區、遊戲內一鍵自測、壓力／長時間測試。

## B. 決策：見 `docs/decisions/STAGE1_2_SHADOWS.md`、`STAGE1_3_COLOR.md`、`STAGE1_4_GROUND.md`、`STAGE1_5_QUALITY.md`、`STAGE1_6_SHOWCASE.md`
## C. 除錯：見 `docs/decisions/DEBUG_LOG_STAGE1_2_TO_1_6.md`（13 項）
## D. 渲染：`reports/stage1-6/screens/cmp_showcase.png`、`reports/stage1-3/screens/cmp_*.png`、`reports/stage1-4/screens/cmp_ground_zones.png`、`reports/stage1-5/screens/cmp_tiers_gField.png`

## E. 測試（CI run 48419397497 全部套件；Stage 1.6 套件重跑 48446792754）
| 套件 | 結果 |
|---|---|
| 程式邏輯（unit） | 84/84 |
| 型別檢查、資產驗證、正式 Build | 通過 |
| 正式產物啟動 | 22/22 |
| Stage 1.1 Lab | 21/21 |
| Stage 1.1-R1 KTX2 | 20/20 |
| Stage 1.2 陰影 | 25/25 |
| Stage 1.3 色彩 | 15/15 |
| Stage 1.4 地表 | 15/15 |
| Stage 1.5 畫質／資源 | 15/15 |
| Stage 1.6 展示＋壓力（long 模式自測 917 秒） | 15/15 |

## F／G. 畫質與預算：見 STAGE1_5_QUALITY；展示區 33 Draw Calls（陰影 9）、約 3.2 萬三角形、GPU 估算 84.2 MB（高畫質峰值 96.2 MB），長時間執行前後 84.2 → 84.2 MB。
## H. 資產：`docs/ASSET_LICENSES.md`（全部 Poly Haven CC0 1.0）。
