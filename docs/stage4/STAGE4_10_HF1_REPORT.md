# Stage 4.10-HF1 — 正式遊戲入口緊急修正

**狀態：修正完成並通過 CI，已部署；等待使用者 iPhone Safari 實機驗收。CI 通過不等於 iPhone 通過。**

- 問題版本：Stage 4.10｜03aa653（備份分支 `backup/stage4-10-deployed`、`backup/stage4-10-pre-acceptance`）
- 修正分支：`hotfix/stage4-10-hf1`
- 範圍：只改遊戲入口、初始化、載入流程與診斷工具。沒有改人物、披風、動畫、貼圖解析度、森林美術，也沒有改效能驗收標準。

## 1. 問題

iPhone 上網頁正常載入，但停在 Rendering Lab（Draw Calls 59、三角形 215,778），進不了第三人稱探索。

## 2. 根本原因（已在舊版上重現，不是猜測）

重現方式：把 `scripts/repro-entry.ts` 放到 Stage 4.10 的程式（03aa653）上，在 CI 用觸控模擬＋iPhone User-Agent 執行。結果在 `reports/hf1/repro-stage4-10.json`，截圖 `reports/hf1/repro_play1.png`。

| 情境（舊版 03aa653） | 結果 |
|---|---|
| R1：直接開啟 `?play=1` | **進不了遊戲**。森林狀態 loading → unloaded，最後停在 Rendering Lab，Draw Calls 59、三角形 215,778（與使用者截圖的數字相同） |
| R1 之後再點「▶ 進入遊戲」 | **按鈕沒有反應**，仍進不了遊戲 |
| R2：首頁，Lab 還沒就緒就點按鈕 | 進得去 |
| R3：首頁，Lab 就緒後點按鈕 | 進得去 |

原因有三個，疊在一起：

1. **進入請求送得太早。** `?play=1` 的處理在頁面啟動時立刻要求切到翡翠森林，但 Rendering Lab 這時還在啟動。Lab 啟動的最後一步會把場景設回預設的「總覽」區；森林載入完成時發現「目前要的已經不是森林」，就把剛載好的森林釋放掉。
2. **進入旗標鎖死。** 入口程式用一個旗標記錄「已經要求進入」，請求失效後旗標沒有清掉，之後每次點按鈕都直接被忽略。所以用 `?play=1` 開啟的頁面，連首頁按鈕也失效。
3. **全程沒有任何提示。** 程式只是每 0.2 秒檢查一次「森林好了沒」，永遠等下去；人物載入失敗也只寫進 console，畫面上看不到。

Stage 4.10 交付時我把 `?play=1` 列為正式遊戲的第一個入口，所以照著連結開啟就會遇到。

**為什麼自動測試沒抓到：** Stage 4.10 的角色測試是用內部測試指令進入遊戲，而且是在 Lab 就緒之後；沒有任何一項測試真的開 `?play=1`、`?charlab=1` 或用觸控點首頁按鈕。這是測試設計的漏洞，不是 CI 環境的限制。

## 3. 逐項排查結果

| 排查項目 | 結果 |
|---|---|
| 按鈕事件監聽 | 有綁定（click）。本身沒壞，但被上述旗標擋掉 |
| pointerdown／pointerup／touchend／click 衝突 | 沒有發現衝突；全站沒有對 touch 事件呼叫 preventDefault 的全域監聽 |
| HUD 是否遮擋按鈕 | 沒有。測試用 `elementFromPoint` 確認手指位置命中的就是按鈕本身 |
| z-index／pointer-events | 按鈕 z-index 45、pointer-events auto；上方沒有覆蓋層 |
| `?play=1`／`?charlab=1` 解析 | 解析正確，但**執行時機錯誤**（根本原因 1） |
| GitHub Pages base path | 正確（測試用 `/beyond-the-azure/` 子路徑執行正式建置） |
| 初始化非同步競態 | **有**（根本原因 1） |
| GLB／KTX2／動畫資產路徑 | 正確；修正後的測試實際載入並確認骨骼 78、人物與三件裝備的三角形數 |
| 資產載入失敗被靜默忽略 | **有**（根本原因 3），已修正 |
| 快取造成新舊不一致 | 不是這次的原因：角色資產是 Stage 4.10 第一次出現，沒有舊版可以混用。另外做了預防（見 §4.6） |
| Lab → 遊戲的生命週期 | 切換本身正常（Engine／Scene／Render Loop 維持 1）；問題在請求被 Lab 啟動流程蓋掉 |
| iPhone Safari／App 內建瀏覽器相容性 | **無法在 CI 驗證**。CI 是 Chromium 的觸控模擬，不是 Safari。按鈕另外加了 pointerup 作為 click 之外的第二條路徑 |

## 4. 修正內容

### 4.1 入口狀態機（`src/game/playMode.ts`）
首頁按鈕、`?play=1`、`?charlab=1` 現在走同一個狀態機。它會等待真正需要的東西：Lab 就緒 → 森林常駐 → 人物各載入階段 → 著色器準備 → 啟動控制器。Lab 重設場景或森林被釋放時會重新送出請求。重複點擊不會造成問題，也不會鎖死。

### 4.2 載入畫面（真實進度）
點擊後立刻顯示全螢幕載入畫面，逐項打勾：

正在初始化遊戲 → 正在載入翡翠森林 → 正在載入人物模型 → 正在載入人物裝備 → 正在初始化動畫及披風 → 正在準備畫面（著色器）→ 正在初始化角色控制 → 載入完成

每一項對應實際狀態（Lab 的 ready、森林的常駐狀態、人物載入器回報的階段），不是計時器。「正在準備畫面（著色器）」是規格清單以外多加的一項，因為這段時間確實存在。很快完成的階段可能來不及顯示就跳過。

### 4.3 錯誤畫面
載入失敗時顯示：失敗階段、錯誤原因、失敗資產路徑、可複製的診斷資料（JSON：版本、網址、User-Agent、畫面尺寸、畫質、各區域狀態、最近的錯誤）、「重新嘗試」「複製診斷資料」「返回 Rendering Lab」。同一階段超過 180 秒沒有進展也會轉成錯誤畫面，不會無限等待。

### 4.4 人物載入器（`src/character/characterSystem.ts`）
回報載入階段；失敗時記錄階段、原因與資產路徑，並清掉載到一半的東西。新增「只重載人物」的重試（森林不必重載）。

### 4.5 效能量測防誤判
- 遊戲內「效能量測」**只在正式遊戲模式執行**。不在遊戲中時會拒絕並顯示「目前不是正式遊戲模式」。
- 報告新增：Scene Mode、Map ID、Character Loaded、Character Controller Active、Cape Simulation Active、Build Version、Quality Tier。
- 結果分成兩個：**效能達標**（FPS、1% Low、Draw Calls、三角形、貼圖記憶體）與**工程穩定性**（Context Lost、JS Error、NaN、Engine／Scene／Loop）。FPS 沒達標時效能一定顯示 FAIL，不會出現「全部通過」。
- Rendering Lab 的「工程自測」（你上次跑的那個）報告開頭現在會標明 Scene Mode：Rendering Lab，並寫明「這不是正式遊戲的效能」；完成訊息由「全部通過」改為分別顯示工程穩定性與效能是否達標。遊戲進行中不能啟動工程自測。

### 4.6 快取預防
人物的 JSON 資料檔（清單、骨架、對位、披風）網址加上版本參數。GLB 與 KTX2 檔名沒有加版本，GitHub Pages 的快取約 10 分鐘；日後若更換這些檔案的內容，部署後 10 分鐘內可能讀到舊檔。這次沒有更換。

### 4.7 版本
Build Version：`Stage 4.10-HF1 <commit>`。

## 5. 自動測試

新增 `scripts/e2e-entry.ts`（14 項）。環境：GitHub Actions、正式建置、headless Chromium＋SwiftShader、觸控輸入、iPhone User-Agent、640×296。**不是 iPhone Safari。**

每一項「進入成功」的判定條件：森林是作用中區域且已常駐、人物已載入、骨骼 78、人物／披風／長劍／劍鞘的三角形數都大於 0、控制器啟動、遊戲 HUD 顯示。不以「按鈕存在」或「網址改變」判定。

| # | 項目 | 結果 | 實測 |
|---|---|---|---|
| E01 | 直接開啟 ?play=1：進入正式遊戲（森林、人物、骨架、裝備實際載入），不停留在 Rendering Lab | 通過 | 開啟時 Lab 就緒=false、載入畫面已顯示=true；playing=true 森林 active=true/built=true/resident 人物 loaded=true 骨骼 78 三角形 人物 16000／披風 3696／劍 3000／鞘 2000 HUD play=true；Lab 面板與入口按鈕已隱藏=true；耗時 7 s（SwiftShader） |
| E02 | 載入進度對應實際初始化階段（不是假進度） | 通過 | 階段紀錄（由 Lab／森林常駐狀態／人物載入器回報，輪詢 150 ms）：init@0.0s → forest@0.4s → model@3.3s → equipment@4.7s → controller@7.2s → done@7.2s |
| E03 | 第三人稱鏡頭正常 | 通過 | 距離 4.80 m、水平 FOV 70.0°、俯仰 11.5° |
| E04 | 虛擬搖桿（觸控拖曳）可移動人物 | 通過 | 觸控拖曳 56 px：移動 5.67 m、拖曳中速度 1.60 m/s、放開後 0.00 m/s；HUD 狀態「收劍・行走」 |
| E05 | 拔劍／收劍按鈕存在且可用觸控操作 | 通過 | 按鈕「拔劍」可見、手指位置命中 playSword；點一下 → Drawn（按鈕變「…」）；再點 → Sheathed；跑按鈕命中 playRun |
| E06 | 正式遊戲效能量測可執行，報告標示 Scene Mode 等欄位，效能與工程穩定性分開 | 通過 | Scene Mode Game／Map emerald-forest／人物 true／控制器 true／披風模擬 true／Stage 4.10-HF1 8e13f08／畫質 medium；此處 0.6 FPS（SwiftShader，非 iPhone）→ 效能達標 FAIL、工程穩定性 PASS；缺少欄位 0 |
| E07 | 重複切換（遊戲 ↔ Rendering Lab ↔ Character Lab）不造成資源洩漏，Engine／Scene／Render Loop 維持 1 | 通過 | 3 輪 1: 離開=true Lab=true 遊戲=true；2: 離開=true Lab=true 遊戲=true；3: 離開=true Lab=true 遊戲=true；網格 323→323、材質 101→101、貼圖快取 78→78；Engine 1／Scene 1／Loop 1 |
| E08 | 不在正式遊戲時，效能量測拒絕執行並明確提示；Rendering Lab 自測報告標示 Scene Mode | 通過 | Scene Mode Rendering Lab、measured=false；提示：「正式遊戲效能量測 — 未執行 目前不是正式遊戲模式（Scene Mode：Rendering Lab）。 請先進入遊戲（▶ 進入遊戲），再從 ⚙ 選單執行效能量測。 Build V」 |
| E09 | 首頁：按鈕一出現就用觸控點擊（Lab 尚未就緒）也能進入遊戲 — HF1 之前會卡在 Rendering Lab | 通過 | 點擊當下 Lab 就緒=false；手指位置命中 playEnter（z-index 45、pointer-events auto）；載入畫面立即顯示=true；playing=true 森林 active=true/built=true/resident 人物 loaded=true 骨骼 78 三角形 人物 16000／披風 3696／劍 3000／鞘 2000 HUD play=true；階段 init@0.0s → forest@6.2s → model@9.5s → equipment@10.5s → controller@12.1s → done@12.1s |
| E10 | 首頁：Lab 就緒後觸控點擊（連點兩下）進入遊戲 | 通過 | 點擊前在 Rendering Lab（Draw Calls 59）；手指位置命中 playEnter；playing=true 森林 active=true/built=true/resident 人物 loaded=true 骨骼 78 三角形 人物 16000／披風 3696／劍 3000／鞘 2000 HUD play=true |
| E11 | 直接開啟 ?charlab=1：進入 Character Lab（人物實際載入並站上檢視台） | 通過 | Character Lab 面板顯示=true、不在遊戲模式=true；森林 active=true；人物 loaded=true、骨骼 78、裝備三角形 劍 3000／鞘 2000／披風 3696；階段 init@0.0s → forest@0.4s → model@4.0s → controller@6.1s → done@6.1s |
| E12 | 資產載入失敗時顯示錯誤：失敗階段、原因、資產路徑、可複製的診斷資料、重新嘗試按鈕 | 通過 | （測試攔截了人物 GLB）失敗階段「正在載入人物模型」；原因「無法載入模型 assets/characters/CHR-001_Adventurer.glb；重新嘗試／複製／返回按鈕 true/true/true；重新嘗試按鈕在 640×296 畫面內不必捲動=true；未進入遊戲=true |
| E13 | 資產恢復後按「重新嘗試」可進入遊戲（不必重新整理） | 通過 | 按下後重新開始=true；playing=true 森林 active=true/built=true/resident 人物 loaded=true 骨骼 78 三角形 人物 16000／披風 3696／劍 3000／鞘 2000 HUD play=true；階段 init@0.0s → model@0.0s → equipment@0.2s → controller@0.5s → done@0.5s |
| E14 | 各頁面生命週期：Engine／Scene／Render Loop = 1，無 JS Error／Rejection／NaN | 通過 | ?play=1 頁面: 1/1/1、JS 0、Rej 0、NaN 0；首頁提早點擊: 1/1/1、JS 0、Rej 0、NaN 0；首頁就緒後點擊: 1/1/1、JS 0、Rej 0、NaN 0；?charlab=1 頁面: 1/1/1、JS 0、Rej 0、NaN 0；失敗後重試頁面: 1/1/1、JS 0、Rej 0、NaN 0 |

結果：14／14 通過。來源 `reports/stage4-entry-e2e.json`；截圖 `reports/stage4/entry/`（`play1_game.png` 正式遊戲、`charlab1.png` Character Lab、`load_failed.png` 錯誤畫面、`play1_loading.png`／`home_tap_loading.png` 載入畫面）。

開發過程中這個套件失敗過三次（重試流程的兩個錯誤、一個測試時序問題），都已修正後重跑；紀錄在 GitHub Actions。

回歸：

| 項目 | 結果 |
|---|---|
| TypeScript 型別檢查、正式建置、單元測試 139 項、資產清單驗證 | 通過 |
| Stage 4 角色瀏覽器測試（Character Lab、遊戲、披風、武器、預算…） | 17／17 通過 |
| 啟動測試、Stage 1.6 壓力／長時間 | 通過 |
| 部署前驗證（啟動／Lab／KTX2／陰影／色彩、地表／畫質／壓力、森林、角色、**入口**，五組平行） | 五組全部通過後已部署（commit 679c470，部署執行 49123226686，一次通過） |

## 6. 已知未解決問題

1. **iPhone Safari 與 App 內建瀏覽器沒有實測。** 根本原因是在 Chromium 模擬環境重現並修正的；我相信它就是你遇到的問題（數字與截圖一致），但只有你的 iPhone 能確認。
2. 載入時間：CI 上進入遊戲約 7–11 秒（本機伺服器）。iPhone 走行動網路會更久，現在有進度畫面可以看到卡在哪一步。
3. GLB／KTX2 沒有版本化檔名（§4.6）。
4. Stage 4.10 原有的已知問題都還在（動作多為程式產生、高畫質超出預算、貼圖記憶體餘量 0.6 MB 等），本次依規定沒有處理。
5. Stage 4 的 28 項目視與效能數值驗收仍然全部 PENDING。
