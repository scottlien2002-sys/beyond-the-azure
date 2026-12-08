# 決策紀錄：Stage 1.2 陰影配置（2026-12-09）

證據：`reports/stage1-2-shadow-e2e.json`（CI run 48075868692，SwiftShader 瀏覽器模擬）、`reports/stage1-2-bias-study.json`、`reports/stage1-2/screens/`。

## 1. 原始問題
選出能在 iPhone 上維持 ≥45 FPS 的柔和、穩定、接地的陰影基準，以及品質候選方案。

## 2. 比較方案與結果（Shadow Lab，太陽 B）
| 方案 | Shadow RT | GPU 總計 | Draw Calls | 視覺 |
|---|---|---|---|---|
| Hard 1024 | 12 MB | 54.2 MB | 35 | 邊緣鋸齒；bias 不足時 acne 最明顯 |
| **PCF 1024（30 m）** | 12 MB | 54.2 MB | 35 | 柔和、穩定；30 m 外無陰影 |
| PCSS 1024（光源 0.02） | 12 MB | 54.2 MB | 35 | 接觸硬化（柱底 19.7 px／懸空板 53.5 px）；SwiftShader 下走廊幀時間約 PCF 的 4 倍 |
| CSM 2 層 PCF（60 m） | 24 MB | 66.2 MB | 84–88 | 近遠都有陰影；分割 10.73／60 m |
| CSM 3 層 PCF（60 m） | 36 MB | 78.2 MB | 119–123 | 近景最銳利；Draw Calls 超出 100 |
| R16F 緊湊 RT | Shadow RT 減半 | −6～−18 MB | 不變 | 與 RGBA16F 畫面差 0 |

Bias 研究（72 組）：bias 0.002＋normal bias 0.03 為四種技術皆無 acne、接觸陰影不分離的最小組合。

## 3. 選擇
- **穩定基準（預設）：PCF 1024、30 m、bias 0.002／normal 0.03、RGBA16F。**
- 品質候選：CSM 2 層 PCF 1024（60 m）、PCSS 1024（近景）。
- CSM 3 層：不作預設（Draw Calls 超出 100；需 Stage 2 合併／實例化後重評）。
- 緊湊 RT：預設關閉。能力偵測（WebGL2＋浮點顏色渲染）＋執行期驗證（GL error、實際格式為 RED），失敗自動退回 RGBA 並記錄。

## 4. 成本與風險
- PCSS 在 iPhone 的實際成本未知（SwiftShader 只供相對比較）。
- R16F 在 iOS Safari 的可渲染性：有自動 fallback，仍需 iPhone 確認。
- 單張陰影圖 30 m 外無陰影 → 中／高畫質用 CSM 2 層補足遠景（Stage 1.5）。

## 5. 需要 iPhone 驗證
PCF／PCSS／CSM 2 層的 FPS、1% Low；R16F；長時間穩定與發熱。
