# CHANGELOG

## [0.0.0-stage0] — 2026-12-07

### Added
- 專案骨架（src / public/assets / docs / tests / scripts / reports）。
- 正式文件：README、PROJECT_SPEC、ART_DIRECTION、RENDERING_SPEC、ASSET_MANIFEST、ASSET_LICENSES、PERFORMANCE_BUDGET、WORLD_LAYOUT、DEVELOPMENT_ROADMAP、QA_PROTOCOL、CHANGELOG。
- 資產清單 `public/assets/manifest.json`（23 項規劃資產）與驗證器、授權管理規則。
- WebGL2 相容性檢查模組（不依賴 Babylon.js，先於引擎執行）。
- 效能監測（平均 FPS、1% Low、幀時間、渲染計數器）、錯誤監測（錯誤、rejection、Context Lost、NaN）、除錯 HUD。
- 最小化引擎啟動測試頁（PBR 探測球 + 測試平面 + 太陽光陰影；非正式遊戲畫面）。
- GitHub Actions：安裝 → 型別檢查 → 測試 → 資產驗證 → 建置 → 部署 GitHub Pages。
- 單元測試 19 項、headless WebGL2 檢查腳本。

### Known limitations
- 本版在無套件下載權限的環境建立：Babylon.js / Vite 未安裝，完整建置與版本鎖定待首次 CI 執行。
