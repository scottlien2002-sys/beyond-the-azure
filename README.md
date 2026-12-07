# 蒼穹之境 Beyond the Azure

第三人稱半開放世界奇幻 RPG｜Babylon.js 9.x + TypeScript + Vite｜iPhone Safari 橫向優先｜GitHub Pages 部署

> 目前階段：**Stage 0-R1 — 依賴恢復、Repository 與部署**。部署頁只是引擎啟動測試，不是正式遊戲畫面。

## 文件

| 文件 | 內容 |
|---|---|
| [PROJECT_SPEC](docs/PROJECT_SPEC.md) | 正式專案規格與架構 |
| [ART_DIRECTION](docs/ART_DIRECTION.md) | 美術方向與禁止風格 |
| [RENDERING_SPEC](docs/RENDERING_SPEC.md) | 材質、光照、後處理、植被、水體、遠景技術方案 |
| [ASSET_MANIFEST](docs/ASSET_MANIFEST.md) | 資產清單（由 manifest.json 產生） |
| [ASSET_LICENSES](docs/ASSET_LICENSES.md) | 授權規則與登記 |
| [PERFORMANCE_BUDGET](docs/PERFORMANCE_BUDGET.md) | 效能預算 |
| [WORLD_LAYOUT](docs/WORLD_LAYOUT.md) | 翡翠森林地圖配置 |
| [DEVELOPMENT_ROADMAP](docs/DEVELOPMENT_ROADMAP.md) | 階段規劃 |
| [QA_PROTOCOL](docs/QA_PROTOCOL.md) | 驗收流程 |
| [CHANGELOG](CHANGELOG.md) | 版本紀錄 |

## 只用 iPhone 的部署方式

1. 在 GitHub（Safari 或 GitHub App）建立公開 repository `beyond-the-azure`。
2. 上傳本專案所有檔案（或授權 Claude 推送）。
3. Repository → Settings → Pages → Source 選 **GitHub Actions**。
4. 推送到 `main` 後，Actions 會自動：安裝 → 型別檢查 → 測試 → 資產驗證 → 建置 → 部署。
5. 部署網址：`https://<你的帳號>.github.io/beyond-the-azure/`。

## 指令（CI 或開發環境）

```bash
npm install            # 首次產生 package-lock.json
npm run typecheck      # 完整型別檢查（含 Babylon.js）
npm run typecheck:core # 引擎無關模組型別檢查
npm test               # 單元測試
npm run validate:assets
npm run check:webgl2   # headless Chromium WebGL2 檢查（非 iPhone 結果）
npm run test:e2e       # 正式產物啟動測試（需先 GITHUB_PAGES=true npm run build）
npm run build
```

## 除錯 HUD

左上角顯示 FPS / 1% Low / 幀時間 / draw calls / 三角形 / 錯誤計數；點擊展開 GPU、GL 版本、DPR。
