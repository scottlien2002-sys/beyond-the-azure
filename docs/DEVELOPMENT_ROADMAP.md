# DEVELOPMENT_ROADMAP

每階段獨立執行、測試、提交、回報。**未經使用者同意不得進入下一階段。** 狀態：PASS / PARTIAL / FAIL / PENDING。

| Stage | 名稱 | 主要交付 | 退出條件 | 狀態 |
|---|---|---|---|---|
| 0 | 專案初始化及美術技術規範 | 專案骨架、正式文件、資產/授權機制、WebGL2 檢查、啟動測試頁、部署流程、監測介面 | 使用者 iPhone 開啟部署頁並確認 | PARTIAL（reports/STAGE0_REPORT.md） |
| 0-R1 | 依賴恢復、Repository 與部署 | CI 產生並提交 lockfile、完整驗證、產物啟動測試、iPhone HUD 測試頁、Pages 部署 | CI 全綠 + 部署網址 + iPhone 驗收 | 見 reports/STAGE0_R1_REPORT.md |
| 1 | 高品質渲染框架 | 品質分級、IBL(.env)、太陽光+陰影方案實測比較、後處理管線、tone mapping 比較、KTX2 管線、材質 Plugin 框架、地表材質測試台 | iPhone 實測數據 + 目視驗收 | PENDING |
| 2 | 自然地形及森林植被 | 高度圖地形、地表混合、道路、分區 Thin Instance 植被、LOD/剔除、風動、岩石群 | 效能預算內 + 美術驗收 | PENDING |
| 3 | 溪流、瀑布、石橋、木屋及遠景 | 水體 Shader、瀑布、水花、石橋/水車屋/巨樹整合、山脈、城堡、天空雲層 | 同上 | PENDING |
| 4 | 正式人物資產 | 男女主角、服裝、披風、武器 GLB 整合與動畫 | 同上 | PENDING |
| 5 | 第三人稱自由探索 | 觸控搖桿、自由旋轉鏡頭、碰撞、地形貼地、探索 UI | 同上 | PENDING |
| 6 | 完整美術及 iPhone 效能驗收 | 15 分鐘連續遊玩、全部預算檢核、最終美術調校 | 全項 PASS | PENDING |
| 7 | 戰鬥及 RPG 系統 | 戰鬥、怪物 AI、職業、裝備、任務、背包 | 另訂 | PENDING |

## Stage 1 預定內容（待使用者同意後執行）

1. 安裝並鎖定 Babylon.js 9.x（以 CI 產生之 package-lock.json 為準）。
2. 建立 `rendering/QualityTier`：依裝置與實測幀時間自動選擇 High/Medium/Low。
3. 建立 IBL：HDR-SKY-001 → 預過濾 `.env`；環境強度與太陽光平衡。
4. 陰影方案 A/B（CSM 2 層 vs 單張跟隨陰影）實機比較 → 鎖定。
5. `DefaultRenderingPipeline`：tone mapping（ACES vs PBR Neutral 比較頁）、曝光、Color Grading、Bloom、MSAA/FXAA；SSAO 僅做成本量測，不預設開啟。
6. 距離霧與空氣透視基礎版。
7. KTX2/Basis：GitHub Actions 自動轉檔流程 + iPhone ASTC 實測。
8. 材質測試台：TEX-TER-001~004 地表材質球/平面（測試用，非正式場景）。
9. 渲染統計自動化測試（headless）+ iPhone 實機驗收清單。
