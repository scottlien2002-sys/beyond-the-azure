# PROJECT_SPEC — 蒼穹之境 Beyond the Azure

> 狀態：Stage 0 正式規格（鎖定）。修改須經使用者同意並記錄於 CHANGELOG.md。

## 1. 專案識別

| 項目 | 規格 |
|---|---|
| 中文名稱 | 蒼穹之境 |
| 英文名稱 | Beyond the Azure |
| Repository | `beyond-the-azure` |
| 遊戲類型 | 第三人稱半開放世界奇幻 RPG |
| 遊戲引擎 | Babylon.js 9.x |
| 開發語言 | TypeScript（strict） |
| 建置工具 | Vite |
| 部署平台 | GitHub Pages（GitHub Actions 自動部署） |
| 主要測試平台 | iPhone Safari（WebGL2） |
| 操作方向 | 橫向全螢幕 |
| 美術設計基準 | 16:9；實際畫面適應手機比例及安全區域（`env(safe-area-inset-*)`） |
| 美術風格 | Stylized Semi-Realistic Fantasy |
| 開發策略 | Environment Art First |
| 世界比例 | 1 Babylon Unit = 1 公尺 |

明確排除：Unreal Engine、Unity、Three.js。不要求使用者操作桌機、Blender 或本機開發環境；使用者透過 iPhone 下指令、上傳資產與實機驗收。

## 2. 專案獨立性

本專案與使用者其他遊戲專案完全獨立：不共用程式碼、不共用資產、不修改其他 repository。

## 3. 第一張測試地圖：翡翠森林 Emerald Forest

- 可探索區域 150 × 150 m；第三人稱自由旋轉鏡頭。
- 遠景城堡、淡雪山脈、高崖大型瀑布不計入可探索範圍，使用獨立低成本渲染資產。
- 必須具備合理地形高低差與自然道路。
- 內容：出生區、古老石板主道路與泥土支線、巨型古樹、花草灌木、岩石群、清澈溪流（含小落差）、古老單拱石橋（木護欄）、水車木屋（主道路同側、石橋前方）、小型瀑布、溪岸繩索圍欄、星紋旗幟、遠景白灰多尖塔城堡、淡雪山脈、遠景高崖大瀑布、天空雲層、林間光束、場景 NPC。
- 美術基準：正式概念圖 REF-001（`docs/references/BTA_ART_TARGET_001.png`），圖中 UI 不列入規格。
- 詳細配置見 [WORLD_LAYOUT.md](WORLD_LAYOUT.md)。

## 4. 技術架構

```
src/
  core/         專案常數、引擎啟動、遊戲生命週期
  rendering/    WebGL2 檢查、渲染管線、後處理、品質分級
  world/        場景組裝、區域/地標配置
  terrain/      地形生成、地表混合
  vegetation/   植被分布、Thin Instances、風動
  water/        溪流、瀑布 Shader、水花粒子
  lighting/     太陽光、IBL、陰影
  camera/       第三人稱鏡頭
  character/    角色載入、動畫
  input/        觸控搖桿、鏡頭拖曳
  assets/       資產清單、授權驗證、載入器
  performance/  幀時間統計、渲染計數器
  ui/           正式遊戲 UI（Stage 5 起）
  debug/        錯誤監測、除錯 HUD
```

**對指定目錄的調整：** 新增 `.github/workflows/`（GitHub Pages 部署必須）、`public/assets/manifest.json`（資產清單機器可讀版本，作為唯一資料來源），並新增 `tsconfig.core.json`（在無法安裝 Babylon.js 的環境中仍可對引擎無關模組做型別檢查）。其餘目錄與指定結構一致。

## 5. 啟動流程

1. `main.ts` 先執行 **WebGL2 相容性檢查**（不載入 Babylon.js）。
2. 不通過 → 顯示缺少的功能，不進入黑畫面。
3. 通過 → 動態 `import()` 載入 Babylon.js 引擎（拆分 bundle，加快首屏）。
4. 啟動效能監測與錯誤監測（未處理錯誤、Promise rejection、WebGL Context Lost、NaN/Infinity）。

## 6. 階段

見 [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md)。每階段獨立執行、測試、提交、回報；未經使用者同意不得進入下一階段。
