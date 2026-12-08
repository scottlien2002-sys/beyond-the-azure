# CHANGELOG

## [docs] — 2026-12-08 正式美術概念圖入庫
- `docs/references/BTA_ART_TARGET_001.png`（原始 PNG 1672×941，未修改）。
- ART_DIRECTION.md：完成 13 項依圖美術分析（含實測代表色與亮度分布）；列出與 WORLD_LAYOUT 的差異（石板路、水車屋位置、遠景大瀑布）及 7 項概念圖新增元素，均待使用者確認。圖中 UI 不列入規格。

## [0.0.0-stage0-r1] — 2026-12-08 （branch fix/stage0-r1-bootstrap）

### Added
- 備份標籤 `stage0-backup`（指向 Stage 0 最終提交 225abac）。
- `ci.yml`：非 main 分支 CI。首次執行解析依賴、鎖定精確版本（`scripts/pin-versions.mjs`，並檢查 Babylon 套件版本一致且為 9.x）、產生 package-lock.json、以 `npm ci` 驗證可重現，並把 lockfile 與所有測試證據提交回分支。
- `scripts/e2e-boot.ts`：以 GitHub Pages 子路徑 `/beyond-the-azure/` 啟動正式產物，檢查 404、Console/Page Error、WebGL2 初始化、靜態資產路徑、背景暫停/恢復、旋轉、Context Lost 恢復、HUD 欄位。
- iPhone 驗收 HUD：版本、Commit、Babylon 版本、WebGL2、目前/平均 FPS、Frame Time、Draw Calls、三角形、渲染解析度、DPR、GPU、ASTC/ETC2/KTX2、Float/HalfFloat RT、Context Lost、JS Error；展開/收合；Context Lost 測試按鈕。
- 背景切換時停止渲染並排除背景時間；`PerfMonitor.pause()`、目前 FPS；新增單元測試（共 20 項）。
- `tsconfig.node.json`：Vite 設定、腳本、測試的型別檢查；`npm run typecheck` 同時檢查兩者。
- ART_DIRECTION 新增參考圖路徑與概念圖分析項目表（圖片未收到，依圖項目 PENDING）。

- Repository `scottlien2002-sys/beyond-the-azure`；備份分支 `backup/stage0`。
- 依賴鎖定：@babylonjs/core 與 loaders 9.38.1、Vite 7.3.8、TypeScript 6.0.3；package-lock.json 由 CI 產生並提交。
- 部署：https://scottlien2002-sys.github.io/beyond-the-azure/

### Fixed
- HUD 展開/收合後立即重繪（原本要等下一個 0.5 秒更新）。
- CI：延遲/過時的執行不再提交證據；被取消的執行不提交；CI 日誌不再被 .gitignore 排除。
- 部署不再互相取消（舊推送事件曾取消新部署）。

### Removed
- 手動建立標籤 workflow（GitHub 不允許 GITHUB_TOKEN 建立指向含 workflow 檔案之 commit 的標籤）。

### Changed
- `deploy.yml`：只在 main 執行，必須有 lockfile（`npm ci`），部署前需通過型別、測試、資產驗證、建置與產物啟動測試。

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
