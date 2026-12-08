# Stage 1.2 — Cinematic Sunlight & Shadow Foundation 報告

證據類別：程式邏輯測試／瀏覽器模擬測試（GitHub Actions、headless Chromium、SwiftShader）／實際渲染證據（即時渲染截圖）。**非 iPhone 實測、非美術驗收。** 全綠 CI：run 48075868692。

## 陰影技術比較（S1 邊緣區，太陽 B，曝光 1.0，IBL C）
| 技術 | 邊緣（柱底／1.5 m 懸空板，px） | Shadow RT | 備註 |
|---|---|---|---|
| Hard 1024 | 18.9／49.1 | 12 MB | 鋸齒明顯 |
| PCF 1024（預設） | 18.9／50.0 | 12 MB | 柔和、穩定 |
| PCSS 1024 光源 0.02 | 19.7／53.5 | 12 MB | 接觸處銳利、遠處較柔；SwiftShader 下最貴 |
| CSM 3 層 PCF 1024，60 m | — | 36 MB | 近遠皆清楚；Draw Calls 119–123 |

CSM 分割（60 m，lambda 0.7）：2 層 10.73／60 m；3 層 6.61／16.99／60 m（Babylon 實際值與公式一致）。

## Bias 研究
Stage 1.2 讓光源深度範圍緊貼投射物（約 21 m），Babylon 預設 bias 0.00005 出現 acne。bias 0.002＋normal bias 0.03 是研究中能讓 Hard／PCF／PCSS／CSM 都沒有 acne、且接觸陰影不分離的最小組合（`reports/stage1-2-shadow-e2e.json` → biasStudy）。

## 低／中／高畫質建議（待 iPhone 實測，不是正式配置）
| | 低 | 中 | 高 |
|---|---|---|---|
| 技術 | 單張 PCF | CSM 2 層 + PCF | CSM 3 層 + PCF（近景可評估 PCSS） |
| 解析度 | 1024 | 1024 | 1024 |
| 品質 | 低 | 中 | 中 |
| 有效距離 | 30 m | 60 m | 60 m |
| Shadow RT | 12 MB（R16F 6 MB） | 24 MB（R16F 12 MB） | 36 MB（R16F 18 MB） |
| GPU 總計（測試場） | 54.2 MB | 66.2 MB | 78.2 MB |
| Draw Calls（測試場） | 35–36 | 84–88 | 119–123（超出 100） |
| 風險 | 遠處無陰影 | 第二層解析度有限 | Draw Calls 與 GPU 成本最高 |

2048 單張 90 MB、CSM 3 層 2048 186 MB，只作診斷。R16F 尚待 iPhone 驗證。

## 尚未解決
- iPhone 實測（FPS、1% Low、記憶體、實際格式、美術目視）：PENDING；Stage 1.1-R1 最終診斷仍待補存。
- CSM 3 層在測試場 Draw Calls 超過 100；需 Stage 2 合併／實例化或改用 2 層。
- 陰影 Pass GPU 時間無法量測（Unavailable）。
- 低成本接觸陰影：Babylon 9.38.1 沒有不需 SSAO 的內建方案；目前靠 bias 調校＋PCSS＋材質 AO。
- 測試光照 C 在 IBL C 下暖色感偏弱；色彩與曝光留到 Stage 1.3。
