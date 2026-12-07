# Stage 0 完成回報 — 蒼穹之境 Beyond the Azure

報告日期：2026-12-07（Asia/Taipei）。所有數據來自 `reports/stage0-test-log.txt` 與 `reports/stage0-webgl2-headless.json` 實際執行結果。

## A. 專案初始化結果
全新獨立專案已在 Claude 雲端工作區建立（未觸及任何其他專案）。目錄、設定、原始碼、11 份文件、資產清單、測試、部署 workflow 全部完成並提交至本地 git。
**主要阻礙：** 本工作環境無法連線 npm registry（`ENOTFOUND`），因此 Babylon.js 與 Vite 無法安裝，完整建置、版本鎖定、引擎啟動頁的實際渲染均未能在此執行，改由首次 GitHub Actions 執行完成。

## B. Repository / Branch / Commit
- Repository：`beyond-the-azure`（本地 git；**尚未推送** — 此工作階段無可存取的 GitHub repository）
- Branch：`main`
- Stage 0 主要提交：`ca4fd5df8dc377371ad51c73f88cc93b64566bb2`（之後另有一筆提交加入本報告）

## C. 實際版本
| 套件 | 狀態 |
|---|---|
| TypeScript | **6.0.3**（實際使用並鎖定於 package.json） |
| Node.js | v22.23.5（本環境） |
| Babylon.js | 宣告 `^9.0.0`；**未安裝，實際版本 PENDING**（CI 執行後由 `reports/ci-versions.txt` 與 package-lock.json 確認） |
| Vite | 宣告 `^7.0.0`；**未安裝，實際版本 PENDING** |
| 版本鎖定 | **PENDING**：package-lock.json 由首次 CI 產生（workflow 會上傳為 artifact） |

## D. 已建立文件及目錄
文件：README.md、CHANGELOG.md、docs/PROJECT_SPEC.md、ART_DIRECTION.md、RENDERING_SPEC.md、ASSET_MANIFEST.md、ASSET_LICENSES.md、PERFORMANCE_BUDGET.md、WORLD_LAYOUT.md、DEVELOPMENT_ROADMAP.md、QA_PROTOCOL.md。
目錄：依規格建立 src/（14 子目錄）、public/assets/（10 子目錄）、docs、tests、scripts、reports。調整：新增 `.github/workflows/`（部署必須）、`public/assets/manifest.json`（資產唯一資料來源）、`tsconfig.core.json`（無 Babylon 時仍可檢查引擎無關模組）。

## E. Build / TypeScript / 測試
| 項目 | 結果 | 證據 |
|---|---|---|
| 引擎無關模組型別檢查（TS 6.0.3 與 7.0.2） | PASS | exit 0 |
| 完整型別檢查（含 Babylon.js） | FAIL（環境）→ PENDING CI | `vite/client` 型別不存在 |
| 單元測試 | PASS 19/19 | WebGL2 檢查 5、效能統計 6、資產/授權 7、錯誤監測 1 |
| 資產清單驗證 | PASS | 23 項，0 問題 |
| Vite build | 未執行 → PENDING CI | Vite 無法安裝 |

## F. GitHub Pages
**未部署。** 阻礙：(1) 此工作階段無法存取使用者的 GitHub repository；(2) 無套件下載權限。部署 workflow 已完成，repository 建立並推送後即自動部署至 `https://<帳號>.github.io/beyond-the-azure/`。

## G. WebGL2 相容性檢查
- 模組：`src/rendering/webgl2Check.ts`（先於 Babylon.js 執行，不通過則顯示缺少項目）。
- Headless Chromium 158（SwiftShader/llvmpipe 軟體 GPU）：WebGL 2.0、必要項全數通過；建議項缺 `WEBGL_compressed_texture_astc`（軟體 GPU 正常現象）。
- **iPhone 實機：PENDING。**

## H. 初始效能監測
監測介面已完成（PerfMonitor、ErrorMonitor、DebugOverlay）且邏輯經單元測試驗證。**沒有任何實際 FPS / draw call 數據**：引擎啟動頁未能在此環境執行，iPhone 數據 PENDING。

## I. 已知問題及風險
1. 無 registry 存取 → Babylon/Vite 版本、完整型別檢查、建置未驗證；`engineBoot.ts` 的 Babylon API 呼叫未經編譯器檢查，首次 CI 可能需小修。
2. 正式概念圖尚未收到（只收到文字規格）。
3. iPhone ASTC / half-float render target 支援度未實測，影響 KTX2 與 HDR 管線。
4. KTX2 轉檔需在 GitHub Actions 執行（Stage 1 建立）。
5. Tripo 商業授權依使用者方案而定，待確認。
6. 美術目標（電影級半寫實森林）與手機預算衝突是最大長期風險，Stage 1–2 以實測決定取捨。

## J. Stage 1 預定內容
見 docs/DEVELOPMENT_ROADMAP.md「Stage 1 預定內容」。

## K. 第一批正式美術資產需求（依優先順序）
見 docs/ASSET_MANIFEST.md 表格（優先 1–23）。

## L. iPhone 實機驗收項目（部署後）
見對話回報。

## M. Stage 0 最終狀態：**PARTIAL**
