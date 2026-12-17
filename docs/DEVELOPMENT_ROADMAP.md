# DEVELOPMENT_ROADMAP

每階段獨立執行、測試、提交、回報。**未經使用者同意不得進入下一階段。** 狀態：PASS / PARTIAL / FAIL / PENDING。

| Stage | 名稱 | 主要交付 | 退出條件 | 狀態 |
|---|---|---|---|---|
| 0 | 專案初始化及美術技術規範 | 專案骨架、正式文件、資產/授權機制、WebGL2 檢查、啟動測試頁、部署流程、監測介面 | 使用者 iPhone 開啟部署頁並確認 | **完成**（經 R1、R2 修正後由使用者驗收，2026-12-08） |
| 0-R1 | 依賴恢復、Repository、部署、美術方向對齊 | CI 產生並提交 lockfile、完整驗證、產物啟動測試、iPhone HUD 測試頁、Pages 部署 | CI 全綠 + 部署網址 + iPhone 驗收 | 見 reports/STAGE0_R1_REPORT.md |
| 0-R2 | 渲染穩定性與監測準確性 | 唯一事件計數、累計與紀錄分離、手動/自然分類、診斷紀錄、生命週期單例、A/B 效能統計、HUD、診斷報告、20 項測試 | CI 全綠 + iPhone 驗收 A–F | **完成**：使用者接受 A–F（a04feaf）；B–F 最終數值證據待補存 |
| 1 | 高品質渲染框架（1.1 HDRI 環境光照與 PBR 材質基礎 → 工程完成，待 iPhone 目視驗收；1.2 陰影；1.3 Tone Mapping/後處理） | 品質分級、IBL(.env)、太陽光+陰影方案實測比較、後處理管線、tone mapping 比較、KTX2 管線、材質 Plugin 框架、地表材質測試台（含石板路 TEX-TER-005、反重複技術量測）、林間光束 REN-GOD-001 成本評估 | iPhone 實測數據 + 目視驗收 | PENDING |
| 2 | 自然地形及森林植被 | 高度圖地形、地表混合、石板主道路與泥土支線、分區 Thin Instance 植被（反人工感分布）、LOD/剔除、全域風場與風動、岩石群 | 效能預算內 + 美術驗收 | PENDING |
| 3 | 溪流、瀑布、石橋、木屋及遠景 | 水體 Shader、可抵達瀑布與溪中小落差、水花、單拱石橋（木護欄）/水車屋（引水渠、窗燈 VFX-LGT-001、煙囪煙 VFX-SMK-001）/巨樹整合、繩索圍欄 ENV-FNC-001、星紋旗幟 ENV-BNR-001、林間光束 REN-GOD-001、白灰多尖塔城堡、淡雪山脈、遠景大瀑布 ENV-WFL-001、天空雲層 | 同上 | PENDING |
| 4 | 正式人物資產 | 男女主角、服裝、披風、武器 GLB 整合與動畫 | 同上 | PENDING |
| 5 | 第三人稱自由探索 | 觸控搖桿、自由旋轉鏡頭（鏡頭參數實機調校，不採概念圖固定占比）、碰撞、地形貼地、探索 UI、場景 NPC CHR-NPC-001（行走/待機，無對話/任務） | 同上 | PENDING |
| 6 | 完整美術及 iPhone 效能驗收 | 15 分鐘連續遊玩、全部預算檢核、最終美術調校 | 全項 PASS | PENDING |
| 7 | 戰鬥及 RPG 系統 | 戰鬥、怪物 AI、職業、裝備、任務、背包 | 另訂 | PENDING |

## Stage 1 預定內容（待使用者同意後執行）

1. 沿用已鎖定的 Babylon.js 9.38.1（package-lock.json，Stage 0-R1 完成）。
2. 建立 `rendering/QualityTier`：依裝置與實測幀時間自動選擇 High/Medium/Low。
3. 建立 IBL：HDR-SKY-001 → 預過濾 `.env`；環境強度與太陽光平衡。
4. 陰影方案 A/B（CSM 2 層 vs 單張跟隨陰影）實機比較 → 鎖定。
5. `DefaultRenderingPipeline`：tone mapping（ACES vs PBR Neutral 比較頁）、曝光、Color Grading、Bloom、MSAA/FXAA；SSAO 僅做成本量測，不預設開啟。
6. 距離霧與空氣透視基礎版。
7. KTX2/Basis：GitHub Actions 自動轉檔流程 + iPhone ASTC 實測。
8. 材質測試台：TEX-TER-001~005 地表材質球/平面（含石板路），量測 RENDERING_SPEC §1.3 反重複技術成本（測試用，非正式場景）。
9. 林間光束 REN-GOD-001：面片法與低解析度螢幕空間光束兩案成本量測，只做技術評估，不製作正式場景。
10. 渲染統計自動化測試（headless）+ iPhone 實機驗收清單。

## 新增需求排程原則

REF-001 新增的 8 項需求（見 ART_DIRECTION §7.13、ASSET_MANIFEST）依上表階段製作，**不得提前大量製作**。Stage 1 只做 TEX-TER-005 材質測試與 REN-GOD-001 成本評估。

## Stage 0-R2（已批准並執行）

修正 Context Lost 監測、引擎生命週期審查、A/B 雙組效能統計、HUD 與診斷報告、20 項自動化測試。見 reports/STAGE0_R2_REPORT.md。

## Stage 1.1-R1（已執行，待 iPhone 驗收）

KTX2 / ASTC 貼圖最佳化：CI 估算 GPU 記憶體 80.5 → 44.5 MB，115 項自動測試全數通過（瀏覽器模擬）。iPhone 實機 ASTC 格式、FPS 與美術目視待使用者驗收；驗收前不進入 Stage 1.2。

## Stage 1.1 / 1.1-R1 結案（2026-12-08）

使用者 iPhone 目視驗收 25/25 PASS；最終 iPhone 診斷數值待補存。批准進入 Stage 1.2 — Cinematic Sunlight & Shadow Foundation（太陽光模組、陰影技術比較、Shadow Lab；不含完整日夜循環、體積光、SSAO/SSR、正式地圖/角色/建築）。

## Stage 1.2（已執行，待 iPhone 驗收）

太陽光模組＋陰影技術比較＋Shadow Lab；CI 全數通過（62 程式邏輯＋22 Boot＋21 Lab＋20 KTX2＋25 Shadow）。正式陰影方案依 iPhone 結果決定；畫質分級留到 Stage 1.5。不進入 Stage 1.3。

## Stage 1.3–1.6（自主模式，工程完成；iPhone 人工驗收待進行）

- 1.3 色彩：暫定 A 自然寫實（`docs/decisions/STAGE1_3_COLOR.md`）
- 1.4 地表材質：五種 CC0 材質＋測試區（`docs/decisions/STAGE1_4_GROUND.md`）
- 1.5 畫質分級／資源管理（`docs/decisions/STAGE1_5_QUALITY.md`）
- 1.6 自然環境展示＋一鍵自測（`docs/decisions/STAGE1_6_SHOWCASE.md`）

下一步：使用者 iPhone 人工驗收 Stage 1.6。通過前不開始 Stage 2（正式森林地圖）。
## Autonomous Development Protocol V1.0（2026-12-08 啟用）

使用者授權自主模式：Stage 1.2 收尾 → 1.3 色彩／曝光／Tone Mapping → 1.4 正式地表材質 → 1.5 畫質分級與資源管理 → 1.6 渲染框架整合展示，中途不逐階段等待批准；完成 Stage 1.6 後部署並停止，等待使用者 iPhone 人工驗收。不進入 Stage 2（正式森林地圖）。規範見 `docs/AUTONOMOUS_DEVELOPMENT_PROTOCOL.md`。

真實狀態（不得改為 PASS）：Stage 1.2 iPhone 效能與美術驗收未完成；Stage 1.1-R1 最終 iPhone 診斷數值未補存。

## Stage 1.2 收尾（工程）

PCF 1024 為穩定基準；PCSS、CSM 2 層為品質候選；CSM 3 層不作預設（Draw Calls 119–123）；緊縮 RT（R16F）預設關閉，具能力檢測與執行期退回。決策紀錄：`docs/decisions/STAGE1_2_SHADOWS.md`。Shadow Lab 瀏覽器測試 25/25（CI run 48104521817）。

## Stage 1.6 結案（2026-12-10）：目視 10/10 PASS；iPhone 自測數值 PENDING

## Stage 2 — Emerald Forest（自主模式，2.1 → 2.6，完成後交使用者整合驗收）
- 2.1 正式地形與世界布局（150×150 m、固定 Seed、高度／坡度查詢、道路、溪床／石橋／水車／城堡／瀑布預留）
- 2.2 正式森林植被（合法免費資產、LOD、GPU 風動、Alpha Cutout）
- 2.3 地表與自然物件（格紋改善、岩石配置、森林地表細節）
- 2.4 天空與遠景（非郊區 HDRI 的可見天空、山脈、雪山、大氣透視、霧；重新評估曝光）
- 2.5 效能最佳化（Thin Instances、空間分區、LOD、陰影篩選；預算不放寬）
- 2.6 正式森林整合（自由探索鏡頭、觀察點、森林自測路線）
不得進入 Stage 3（水體、石橋、水車、建築）、不做玩家角色與戰鬥。

狀態（2026-12-11）：2.1–2.6 程式與瀏覽器模擬完成、已部署正式測試版本，等待使用者 iPhone 整合驗收。iPhone 效能、人工美術驗收：PENDING。未完成項目：蕨類與花（無合法可用資產）、樹木近距離寫實度（建議 Tripo，見 Stage 2 報告 O 節）。


## Stage 2.6 結案與 Stage 2-R1／3.1–3.7（2026-12-11 起，自主開發）
- Stage 2.6：目視 12/12 PASS（iPhone 自測 PENDING）。
- 2-R1 森林補強：蕨類與野花、貼圖共用與引用計數、森林可見三角形最佳化目標 18–22 萬。
- 3.1 溪流與水體、3.2 石橋、3.3 水車屋、3.4 遠景城堡與瀑布、3.5 環境細節與動態、3.6 效能整合、3.7 完整世界整合與部署。
- 禁止：Stage 4 人物、戰鬥、NPC 任務、改美術方向、重製已驗收森林、縮小地圖、購買資產、使用 Tripo 額度。

## Stage 4.1–4.10（2026-12-12 起，自主開發）
- Stage 3.7：環境美術目視 14/14 PASS；數值效能驗收 PENDING。
- 4.1 資產保全、4.2 GLB 檢查、4.3 減面與材質、4.4 比例與對位、4.5 動畫、4.6 披風布料、4.7 拔劍收劍、4.8 第三人稱控制、4.9 森林整合、4.10 效能與穩定。
- 完成後停在 4.10，等待使用者 iPhone Safari 實機驗收（28 項目視＋數值）。
- 禁止：進入 Stage 5／Stage 7、戰鬥系統、購買資產、使用 Tripo 額度、重做已驗收場景。

## Stage 4.10-HF1（2026-12-13）
- 正式遊戲入口修正；使用者已在 iPhone 進入遊戲並回報 60 秒效能：平均 34.5 FPS、1% Low 22.7（效能未達標，工程穩定性通過）。

## Stage 4-R1（2026-12-14，自主開發）
- R1.1 瓶頸分析、R1.2 Render Scale／Dynamic Resolution 與貼圖記憶體、R1.3 鏡頭遮擋、R1.4 跳躍、R1.5 三段普通攻擊、R1.6 刀光與披風、R1.7 HUD、R1.8 動畫 QA、R1.9 測試、R1.10 部署。
- 完成後停在 R1，等待使用者 iPhone Safari 實機驗收（清單：`docs/stage4/STAGE4_R1_IPHONE_CHECKLIST.md`）。
- 禁止：正式怪物、技能、傷害數值、Stage 5；人物再次大幅減面；未經比較把人物 Base Color 降為 1K；購買資產、使用 Tripo 額度；重做已驗收的森林、人物、披風、武器美術。

## Stage 4-R2（2026-12-15，自主開發）
- 使用者 iPhone 實測後認為 R1 跳躍不自然 → 重製跳躍動畫、物理同步、Foot IK、披風、鏡頭銜接；新增 Character Lab 跳躍測試工具。
- 完成後停止，等待使用者 iPhone Safari 實機目視驗收（`docs/stage4/STAGE4_R2_IPHONE_CHECKLIST.md`）。R1 的 iPhone 效能量測仍待回報。
- 若程式生成動作仍不足：需要 Jump_Idle／Jump_Walk_L/R／Jump_Run_L/R 動畫資產（見報告第 5 節），由使用者決定來源。

## Stage 4-R3（2026-12-15，自主開發）
- 使用者回報三段攻擊不自然 → 以逐格量測找出原因後修正上身轉動、頭部、持劍手臂與手腕、時間曲線、腳步、跑步出刀停穩；跳躍（R2）不變。
- 完成後停止，等待使用者 iPhone Safari 實機目視驗收（`docs/stage4/STAGE4_R3_IPHONE_CHECKLIST.md`）。R1 效能量測、R2 跳躍驗收仍待回報。
- 若程式生成動作仍不足：需要 Attack_A1／A2／A3（及選用的持劍待機、跑動出刀）動畫資產（見報告第 5 節），由使用者決定來源。

## Stage 4-R2／R3 目視驗收（2026-12-17）
- **已驗收**：使用者 iPhone Safari 實機目視 28／28 PASS（R2 跳躍 10、R3 攻擊 14、鏡頭／HUD／操作 4），版本 `958193a`，備份 `backup/stage4-r3-visual-accepted`。
- 已驗收動作列為基準（`docs/stage4/ACCEPTED_ANIMATION_BASELINE.md`）；後續開發不得任意破壞，變更需重新目視確認。
- 不啟動 Stage 4-R4、不重製人物、不購買動畫資產、不使用 Tripo、不提前進入 Stage 5。
- **目前狀態：停止開發，等待使用者回傳效能數據。** 待完成：
  1. 最新版 iPhone 60 秒正式遊戲效能量測（45 FPS／1% Low 30）。
  2. 約 80 秒瓶頸 A/B 測試。
  3. 10 分鐘連續遊玩穩定性測試。
  4. Stage 4.10 原有尚未完成的美術及裝備驗收。
  5. 既有偶發 CI 啟動測試失敗原因追蹤。
