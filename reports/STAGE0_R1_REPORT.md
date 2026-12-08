# Stage 0-R1 回報 — Dependency Recovery, Repository & Deployment

報告時間：2026-12-08（Asia/Taipei）。所有數據來自 GitHub Actions 實際執行與本 repository 內的證據檔。

## A. 執行結果
工程驗收全部通過；正式產物已部署至 GitHub Pages。iPhone 實機驗收：PENDING。正式概念圖：**未收到**。

## B. Repository / Branch / Commit
| 項目 | 值 |
|---|---|
| Repository | https://github.com/scottlien2002-sys/beyond-the-azure （Public） |
| 工作分支 | `fix/stage0-r1-bootstrap`（已合併入 `main`） |
| 已驗證並部署的 commit | `051e0e09a3ae52b443f6368bbc0bd212e6d6949a` |
| Stage 0 備份 | 遠端分支 `backup/stage0` → `225abac`；本地標籤 `stage0-backup`（遠端標籤無法建立，見 J） |

## C. 正式概念圖
`docs/references/BTA_ART_TARGET_001.png` — **未入庫**：Stage 0、Stage 0-R1 及本次訊息都沒有附上圖片檔。ART_DIRECTION.md 已加入參考圖路徑、使用限制（UI 非規格、不得當背景）與 13 項分析表，依圖項目維持 PENDING。

## D. 實際版本（CI `npm ls`，reports/ci/versions.txt）
| 套件 | 版本 |
|---|---|
| Node.js | 22.23.5（CI runner，ubuntu） |
| npm | 10.9.9 |
| @babylonjs/core | 9.38.1 |
| @babylonjs/loaders | 9.38.1（與 core 一致） |
| Vite | 7.3.8 |
| TypeScript | 6.0.3（相容，不需調整） |
| tsx / Playwright / @types/node | 4.23.12 / 1.63.0 / 22.20.7 |

## E. package-lock.json
首次 CI（run 47902727480）解析依賴 → `scripts/pin-versions.mjs` 把 package.json 改為精確版本並檢查 Babylon 套件一致且為 9.x → 產生 lockfile → 由 CI 提交回分支（commit 176fb98）。之後每次 CI 執行 `rm -rf node_modules && npm ci` 並確認 lockfile 未被修改：PASS。

## F. 工程驗收（CI run 47951584956，commit 051e0e0）
| 項目 | 結果 | 證據 |
|---|---|---|
| npm ci | PASS | reports/ci/npm-ci.log |
| 完整 TypeScript（src + Node 端，strict） | PASS | reports/ci/typecheck.log |
| 單元測試 | PASS 20/20 | reports/ci/unit-tests.log |
| 資產 manifest | PASS（23 項，0 問題） | reports/ci/validate-assets.log |
| npm run build | PASS | reports/ci/build.log（入口 13.8 kB；Babylon 區塊 1,495.8 kB / gzip 376.1 kB） |
| 產物啟動測試 | PASS 18/18 | reports/stage0-r1-e2e.json、截圖 |

## G. GitHub Actions
| Run | 內容 | 結果 |
|---|---|---|
| 47902727480 | 首次 CI：lockfile 建立，所有建置步驟通過，啟動測試 17/18 | FAIL → 修正 HUD 展開延遲 |
| 47903256103 | CI | PASS |
| 47904322376 | 延遲觸發的舊 push CI：驗證全過，提交證據時分支已前進被拒 | FAIL → 修正 CI 競態 |
| 47951584956 | CI（最終） | PASS |
| 47951568141 | 部署 051e0e0（含部署前產物啟動測試） | PASS |
| 47951581834 | 建立遠端標籤 | FAIL（GitHub 拒絕，見 J） |
其餘紅色/取消的紀錄為推送延遲造成的重複或被取代執行，不影響結果。

## H. GitHub Pages
https://scottlien2002-sys.github.io/beyond-the-azure/
（取自 GitHub 部署紀錄 `environment_url`，狀態 success。此工作環境無法連到 github.io，線上頁面由使用者 iPhone 確認。）

## I. 瀏覽器啟動及 WebGL2（headless Chromium 153，SwiftShader 軟體 GPU — 非 iPhone）
PASS：引擎啟動、WebGL2（Babylon 9.38.1）、持續渲染、Draw Calls 計數、數值皆有限值、`/beyond-the-azure/` 子路徑 JS 載入、`assets/manifest.json` 經 BASE_URL 載入、HUD 全部欄位、背景暫停/恢復、旋轉、Context Lost → 恢復後繼續渲染、無錯誤/NaN/rejection、無 Console Error、無 Page Error、無 HTTP 404。
軟體 GPU 的 FPS 與能力值（如 ASTC「支援」）不代表 iPhone。

## J. 尚未解決
1. 概念圖未收到。
2. 遠端標籤無法建立：此工作環境的 git 代理拒絕推送標籤；改用 Actions 建立時，GitHub 拒絕（`GITHUB_TOKEN` 無 workflows 權限，不能建立指向含 workflow 檔案之 commit 的 ref）。以遠端分支 `backup/stage0` 備份。
3. 推送事件觸發 Actions 有數分鐘到數小時的延遲；我以手動觸發補足，並已讓 CI 對延遲的舊執行安全處理。
4. 統計視窗包含首幀著色器編譯的卡頓；平均 FPS / 1% Low 需在開啟約 60 秒後讀取（視窗 3600 幀）。
5. iPhone 實機數據全部 PENDING。

## L. 最終狀態
Stage 0-R1 工程驗收：PASS（自動化證據）。Stage 0-R1 整體：**PENDING**（等待 iPhone 實機驗收與概念圖）。Stage 0 不標記最終 PASS。
