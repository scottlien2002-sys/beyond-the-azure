# Stage 1.1 回報 — HDRI Environment Lighting & PBR Material Foundation

日期：2026-12-08（Asia/Taipei）。

證據類別：
- **[邏輯]**：Node 單元測試。
- **[模擬]**：headless Chromium + SwiftShader 軟體 GPU，不是 iPhone。
- **[人工]**：使用者 iPhone 目視驗收，目前 PENDING。

所有數值都來自 CI 的實際執行結果（run 47997924939，commit 6767bfb），證據檔放在 `reports/`。

## A. Stage 0 結案與備份
- Stage 0-R2 的 A–F 項已由使用者驗收（版本 a04feaf）。證據存於 `reports/iphone/STAGE0_R2_IPHONE_ACCEPTANCE.md`，其中 **B–F 項最終數值待補存**。
- 備份分支：`backup/stage0-complete` → a04feaf。

## B. 完成內容
- 環境光照模組：HDRI 預過濾成 .env 作為 IBL，背景天空另用一張，兩者可分開調整亮度並同步旋轉，太陽方向自動對齊 HDRI。
- PBR Material Factory 與貼圖快取：支援 ORM、sRGB 與線性色彩空間，並遵循 glTF 慣例。
- Rendering Lab 測試場，分四區：金屬/粗糙度矩陣、自然材質、Normal 強度、色彩空間。
- 控制面板（展開/收合）與 HUD 的 Lab 指標。
- CI 資產管線：自動下載、驗證 MD5、轉檔，並產生授權紀錄。
- 測試：邏輯 45 項、模擬 21 項；另有 16 張即時渲染截圖與 2 張對照圖。

## C. HDRI
| 項目 | 內容 |
|---|---|
| 資產 | Kloofendal 48d Partly Cloudy（`kloofendal_48d_partly_cloudy`） |
| 網址 | https://polyhaven.com/a/kloofendal_48d_partly_cloudy |
| 作者 | Greg Zaal |
| 授權 | CC0 1.0（https://polyhaven.com/license），可商用、可修改，不需署名 |
| 原始解析度 | 最高 16384×8192；下載 2k .hdr（2048×1024，6,480,797 bytes，MD5 72b472b1…） |
| 遊戲使用 | IBL cube 256²（預過濾，1,156,777 bytes）／背景 cube 512²（4,315,577 bytes） |
| 轉檔 | 在 headless Chromium 以 Babylon.js 9.38.1 執行：HDRCubeTexture（prefilterOnLoad）→ EnvironmentTextureTools.CreateEnvTextureAsync，輸出 PNG RGBD |
| GPU 估算 | IBL 4.0 MB、背景 16.0 MB（RGBA16F 含 mip） |

## D. PBR 材質
| ID | 資產 | 作者 | 檔案（1k JPG，albedo / normal / ORM） |
|---|---|---|---|
| LAB-TEX-ROCK | Rock Face 03（rock_face_03） | Dario Barresi（攝影）、Rico Cilliers（處理） | 927,082 / 1,146,788 / 793,241 bytes |
| LAB-TEX-WOOD | Wood Planks（wood_planks） | Amal Kumar | 609,525 / 652,441 / 383,696 bytes |
| LAB-TEX-MOSS | Rock Wall 05（rock_wall_05） | Charlotte Baglioni（攝影）、Dario Barresi（處理） | 860,317 / 1,229,928 / 779,153 bytes |

- 三項材質都是 CC0，都沒有轉檔。
- 每張貼圖的 GPU 估算為 5.33 MB（RGBA8 含 mip）。
- 完整的授權紀錄與 MD5 在 `docs/ASSET_LICENSES.md` §5 及 `public/assets/lab/lab-assets.json`。

## E. 實作方式
實作細節見 `docs/RENDERING_SPEC.md` §8。

## F. 截圖
- 截圖存於 `reports/stage1-1/screens/`，共 16 張。
- 對照圖：`reports/stage1-1/sheet_hdri_comparison.png`、`sheet_materials.png`。
- 所有截圖都是 SwiftShader 即時渲染，解析度 1280×720。

## G. 效能與記憶體
- 量測結果見 `docs/PERFORMANCE_BUDGET.md` §5。
- Draw Calls 為 59（目標 ≤ 60）。
- **貼圖 GPU 估算 80.5 MB，超出 64 MB 目標。** 我沒有為了符合目標而自行降低畫質。
- SwiftShader 的 FPS 約 5–10，不能代表 iPhone，iPhone 數據為 PENDING。
- 材質切換：最長 1138 ms，發生在切換 HDRI A↔C 需要重新編譯 shader 時；Normal 強度切換約 11 ms。

## H. 測試
- [邏輯] 45/45，其中 Stage 1.1 新增 11 項。
- [模擬] Stage 0 產物啟動測試 22/22。
- [模擬] Lab 測試 21/21（S01–S20 及 S02b）。
- 詳見 `reports/stage1-1-lab-e2e.json`。

## K. 已知問題
1. 貼圖 GPU 估算超出 64 MB。
2. `rock_wall_05` 的青苔量不明顯，還不足以代表 REF-001 中石橋的青苔效果。
3. HDRI 背景是南非郊區山丘（看得到房屋），只作為 Lab 光照參考，不是正式天空。
4. iPhone 數據全部 PENDING。

## M. 狀態
- 工程：PASS（邏輯測試＋模擬測試）。
- 美術與 iPhone：PENDING。
- 整體：**PENDING**（等待使用者 iPhone 目視驗收）。
