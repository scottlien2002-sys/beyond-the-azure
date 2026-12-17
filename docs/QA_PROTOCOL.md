# QA_PROTOCOL

## 1. 狀態定義

| 狀態 | 意義 |
|---|---|
| PASS | 已有實際證據（測試輸出、報告檔、截圖、使用者實機確認）證明通過 |
| PARTIAL | 部分完成或仍有問題 |
| FAIL | 未達標 |
| PENDING | 尚未執行，或等待使用者驗收 |

**所有數據必須來自實際執行結果，不得捏造。** 無法執行的項目標記 PENDING 或 FAIL 並說明原因。

## 2. 證據分類（報告中必須分開標示）

| 類別 | 來源 | 可證明 | 不能證明 |
|---|---|---|---|
| A. 自動化單元測試 | `npm test`（Node） | 邏輯正確性 | 渲染、效能、手感 |
| B. Headless 瀏覽器測試 | Playwright + Chromium（軟體 GPU） | 模組可在瀏覽器執行、無錯誤 | iPhone 相容性、iPhone 效能 |
| C. CI 建置 | GitHub Actions | 可安裝、可型別檢查、可建置、可部署 | 實機表現 |
| D. 使用者 iPhone 實機 | 使用者回報 + 截圖/螢幕錄影 | 相容性、效能、美術、觸控 | — |

- 自動化測試 PASS ≠ 美術驗收 PASS。
- 模擬輸入測試與真實手指觸控驗證分開標示。
- 正式美術必須使用者 iPhone 實機目視驗收。

## 3. 每階段報告必含

1. 實際執行的指令與輸出摘要（保存於 `reports/`）。
2. 版本資訊（Babylon.js、TypeScript、Vite、瀏覽器）。
3. 每個驗收項目的狀態與證據類別。
4. 已知問題與風險。
5. 使用者需執行的實機驗收清單。

## 4. iPhone 實機驗收通用清單

1. 以 Safari 開啟部署網址，橫向持握。
2. 加入主畫面後以全螢幕開啟（如需要）。
3. 記錄除錯 HUD：FPS、1% Low、draw calls、err / ctxLost / NaN。
4. 點擊 HUD 展開，截圖記錄 GPU / GL 版本 / DPR。
5. 依階段要求持續運行指定時間（Stage 6 為 15 分鐘），記錄是否發熱降頻、是否崩潰重載。
6. 切換 App 再回來（測試 Context Lost 復原）。
7. 直向/橫向切換，確認畫面與安全區域。
8. 回報截圖給 Claude 判讀。

## 5. Context Lost / NaN / 錯誤

任何一次 WebGL Context Lost、NaN/Infinity 或未處理錯誤即該項 FAIL，需附重現步驟。

## 6. 執行注意事項（Stage 0-R1 起）

- （Stage 0-R2 起已改為 A/B 兩組統計，見 PERFORMANCE_BUDGET §1.1；不再需要等待 60 秒。）
- 此 repository 的推送事件觸發 Actions 可能延遲；Claude 以手動觸發（workflow_dispatch）執行 CI 與部署，並以 run ID 作為證據。
- 已部署版本以 HUD「版本」列的 commit 短碼核對。

## 7. Stage 0-R2 iPhone 實機驗收規範

驗收時以 HUD「複製完整診斷報告」回傳資料；每項結果由使用者實機確認，Claude 不得代為宣告 PASS。

| 項目 | 操作 | 通過條件 |
|---|---|---|
| A. 靜置 | Safari 橫向開啟，等「取樣狀態」顯示取樣中後，前景靜置 ≥ 120 秒，不按測試按鈕 | 自然 Context Lost 0；JS Error 0；NaN/Infinity 0；Engine 初始化 1；Scene 初始化 1；Render Loop 數量 1；**穩定前景**平均 FPS ≥ 45、1% Low ≥ 30 |
| B. 操作 | 單指旋轉、雙指縮放，持續 60 秒 | 畫面、材質、陰影正常 |
| C. 背景切換 | 切到背景 10 秒再返回，重複 3 次 | 畫面正常恢復；背景/恢復各 +3；記錄自然 Context Lost 是否發生，若發生須附恢復結果與診斷紀錄 |
| D. 旋轉 | 橫→直→橫，重複 3 次 | 比例與 HUD 正常；Engine/Scene 初始化仍為 1 |
| E. 手動 Context Lost | 連按 3 次（每次等恢復完成） | 測試遺失 +3、測試恢復 +3、自然遺失不增加、未恢復 0；畫面/材質/陰影/鏡頭正常 |
| F. 持續穩定 | 前景 15 分鐘 | 無黑屏、凍結、異常重新初始化；保存完整診斷報告 |

自動化測試（headless Chromium + SwiftShader）全部屬**模擬**，不能取代上表。

## 8. Stage 0 結案紀錄（2026-12-08）

- 使用者完成並接受 Stage 0-R2 A–F 人工實機驗收（版本 a04feaf），證據：`reports/iphone/STAGE0_R2_IPHONE_ACCEPTANCE.md`。
- A 項有完整數值；**B–F 的最終累計診斷數值證據尚待補存**（以使用者人工回報為依據）。
- Stage 0 完成備份分支：`backup/stage0-complete` → a04feaf。

## 9. 證據類別（Stage 1 起沿用）

每項驗收必須標示：**程式邏輯測試**（Node 單元測試）、**瀏覽器模擬測試**（headless Chromium + SwiftShader）、**人工美術驗收**（使用者 iPhone 目視）。前兩者通過不等於美術 PASS。

## 10. Stage 1.1 iPhone 實機驗收（Rendering Lab，美術目視 + 效能）

開啟部署網址（橫向）。Lab 控制面板在右下角，短螢幕預設收合，點「展開 ▲」。每項完成後按 HUD「複製完整診斷報告」回傳。

| # | 操作 | 判定（使用者目視 / 數值） |
|---|---|---|
| 1 | 總覽靜置，等 HUD 取樣狀態為「取樣中」後 60 秒 | 穩定前景平均 FPS ≥ 45、1% Low ≥ 30；自然 Context Lost 0；JS Error 0；NaN 0；Engine/Scene 初始化 1；Render Loop 1；Draw Calls ≤ 60 |
| 2 | HDRI 依序切 A → B → C → D（自然材質區） | 亮度逐級增加；C 不泛白、暗部保留細節；D 是否過亮；A 為無環境光基準 |
| 3 | IBL 關 / 背景 關 / 旋轉 ±45° | 天空與物件光照可分別控制；旋轉時天空與光線方向同步 |
| 4 | 金屬/粗糙度矩陣 | 左下（金屬 0、粗糙 0）有清晰反射；右上（金屬 1、粗糙 1）霧面；無失真或過亮 |
| 5 | 自然材質區近看（單指旋轉、雙指縮放） | 岩石、木材、青苔石材無塑膠感、無不合理高反光；比例自然 |
| 6 | Normal 區 + Normal 強度按鈕 | 0 → 2 凹凸逐級增加；無反向、無過度銳利 |
| 7 | 色彩空間區 | 灰/白/黑中性不偏色；白不過曝、黑有細節；綠/木/岩自然 |
| 8 | 背景切換 ×3、旋轉 ×3、測試 Context Lost ×3 | 恢復後 HDRI、材質、陰影、鏡頭正常 |
| 9 | 「回到預設鏡頭」 | 立即回到該區預設角度 |
| 10 | HUD 展開「Rendering Lab」區 | 記錄貼圖 GPU 估算、Shader 編譯、資產載入、材質切換、各 HDRI 設定的穩定 FPS |

自動化測試（程式邏輯 / 瀏覽器模擬）通過不等於美術 PASS；美術以本表使用者目視為準。

## 11. Stage 1.1-R1 iPhone 實機驗收（KTX2 / ASTC）

證據類別：人工美術驗收 + iPhone 實機數據（CI 結果僅為瀏覽器模擬）。

1. 開啟部署網址，展開 HUD，確認「貼圖模式」= KTX2，「實際 GPU 格式」顯示的格式（預期 ASTC；若不是，請照實回報顯示內容）。
2. 「ASTC／ETC2／BC7／後備」列、「壓縮／未壓縮貼圖」列（預期 9 壓縮 / 0 未壓縮）、「壓縮失敗／後備次數」（預期 0 / 0）。
3. 「GPU 記憶體（估算）」總計（CI 為 44.5 MB）。
4. 預設 C 預設（IBL 1.0）下，於 Lab 面板「貼圖比較」切換 A 原始 JPG / B KTX2，各區（自然材質、Normal、色彩）目視比較：岩石細節、木紋、青苔色、法線凹凸方向、粗糙度反光、AO 暗部、拉遠後的遠距細節（閃爍或糊化）。
5. 切換 10 次以上後畫面與 FPS 正常，無錯誤。
6. 穩定前景至少 60 秒：平均 FPS ≥ 45、1% Low ≥ 30；切到背景再回來；記錄自然 Context Lost（應為 0）。
7. 按「複製完整診斷報告」貼回。

注意：rock_wall_05 僅為暫時測試材質，非正式橋面青苔品質；HDRI 中的郊區房屋僅供測試，不會成為正式遊戲天空。

## 12. Stage 1.1 / 1.1-R1 結案紀錄（2026-12-08）

證據類別：人工美術驗收（使用者 iPhone 實機目視）。

- HDRI 環境光照 5/5、PBR 材質品質 7/7、KTX2 壓縮品質 6/6、操作及穩定性 7/7：合計 **25/25 PASS**，PARTIAL 0、FAIL 0，使用者補充：無。
- 使用者確認：HDRI A–D 切換正常；C 組光照自然不泛白；PBR 反射合理；原始與 KTX2 無明顯視覺差異；Normal 方向及強度正常；原始／KTX2 來回切換 10 次、背景切換 3 次、畫面旋轉 3 組往返、Context Lost 測試 3 次皆正常；KTX2 模式前景靜置 60 秒正常。
- **尚未取得**本階段最終 iPhone 完整診斷報告：實際 GPU 壓縮格式、GPU 記憶體估算、平均 FPS、1% Low、自然 Context Lost 累計 → **PENDING（待補存）**，不得視為已驗收數值。
- 備份分支：`backup/stage1-1-r1-accepted`（e04a1b3）。

## 13. Stage 1.2 iPhone 實機驗收（太陽光與陰影）

證據：人工美術驗收＋iPhone 診斷報告。Lab 面板 → Shadow Lab 區。
1. 補存 Stage 1.1-R1 最終診斷（實際 GPU 格式、GPU 記憶體、FPS、1% Low、自然 Context Lost）。
2. S1 邊緣區依序切換：陰影關／Hard／PCF／PCSS／CSM；看邊緣柔和度、PCSS 接觸處較銳利、遠處較柔。
3. Shadow Map 512／1024／2048 比較清晰度與 FPS；按「緊湊 RT」確認陰影是否正常（R16F，待驗證）。
4. S2 接地感：岩石、木材、石材是否貼地、無漂浮、無條紋（acne）。
5. S3 植被：地面斑駁光、棋盤鏤空板投影是格子而非整片黑。
6. S4 走廊：CSM 2／3 層，鏡頭前後移動看陰影閃爍與層交界。
7. 太陽 A／B／C：暖色陽光、冷色陰影、不過曝、暗部不死黑。
8. 各模式前景靜置 60 秒記錄 FPS（≥45）、1% Low（≥30）；背景切換、Context Lost 3 次。
9. 「恢復預設設定」後回到 PCF 1024、基準太陽；複製完整診斷報告貼回。

## 14. 自主開發模式（Autonomous Development Protocol V1.0，2026-12-08 起）

- 每階段自動執行：程式邏輯測試、型別檢查、建置、所有瀏覽器測試套件、實際渲染截圖目視檢查；失敗時依「重現 → 證據 → 根因 → 最小修正 → 相關測試 → 全部回歸 → 渲染 → 效能比較 → 判斷」循環，不刪測試、不降標準。
- 自動 PASS ≠ 美術 PASS；瀏覽器（SwiftShader）FPS 只作相對比較，不得當作 iPhone 數據。
- 每個重要決策寫入 `docs/decisions/`：問題、比較方案、測試結果、理由、成本、美術影響、相容性風險、是否需 iPhone 驗證。
- 人工驗收只在 Stage 1.6 結束時一次進行（簡化清單：整體畫面、光影、材質、畫質切換、鏡頭操作、流暢度、長時間穩定）。

## 15. Stage 1.6 人工驗收清單（簡化）

1. 開啟網址 →「自然環境展示」→「一鍵自測」（約 5 分鐘，期間不要切換 App）→ 完成後按「複製文字」貼回對話。
2. 目視：整體畫面質感、陽光與陰影是否自然、草地／泥土／岩石／青苔／石板路材質、遠處是否有格紋或閃爍。
3. 畫質：低／中／高各看一次，畫面差異與流暢度。
4. 鏡頭：拖曳旋轉、雙指縮放、實際轉動手機 2–3 次。
5. 長時間（可選）：「長時間自測」約 15 分鐘，注意發熱。

## 16. Stage 1.6 人工驗收結案（2026-12-10）

使用者 iPhone 整合目視驗收：10/10 PASS（整體質感、陽光與陰影、草地色彩、泥土、岩石與青苔、石板道路、遠處格紋與閃爍、低中高畫質切換、鏡頭旋轉縮放、手機旋轉與操作穩定），PARTIAL 0、FAIL 0。
**PENDING**：Stage 1.6 iPhone 一鍵自測完整診斷（實際 FPS、1% Low、ASTC 格式、記憶體、長時間穩定性）尚未提供，不得填入任何數值。

## 17. Stage 2 翡翠森林 人工驗收清單（簡化）

1. 開啟網址 → 面板「翡翠森林」→ 先點「石板主道路（REF-001 視點）」等待載入。
2. 「森林自測（約 5 分）」→ 完成後「複製文字」貼回對話（期間不要切換 App）。
3. 目視 10 個觀察點：地形起伏、石板路與泥土支線、樹木（近看／遠看）、草與灌木、岩石、天空雲層、遠山與雪頂、霧與空氣感。
4. 右下小地圖點任一處移動；單指旋轉、雙指縮放；「回到預設視角」。
5. 低／中／高畫質各看一次。

## 18. Stage 2.6 人工驗收結案（2026-12-11）

使用者 iPhone 目視驗收 12/12 PASS（森林畫面質感、地形、道路與小徑、樹木美術、植被密度、草地與灌木、岩石與青苔、天空雲層、遠山雪山、陽光與陰影、鏡頭與小地圖、流暢度），PARTIAL 0、FAIL 0、補充無。
使用者接受現有樹木美術品質：取消大規模樹木重製（Stage 2 報告 O 節的 Tripo 樹木需求撤回）。
**PENDING**：Stage 2 iPhone 一鍵自測（FPS、1% Low、ASTC 實際格式、記憶體、長時間穩定性）尚未提供，不得填入數值。
備份：`backup/stage2-6-visual-accepted` → 6130b84。

## 19. Stage 3.7 驗收狀態（2026-12-13 記錄）

- 環境美術：使用者 iPhone 目視驗收 **14/14 PASS**。
- **PENDING**：完整世界的數值效能驗收（FPS、1% Low、Draw Calls、三角形、記憶體）尚未提供。目視 PASS 不等於數值 PASS。
- 備份：`backup/stage3-7-visual-accepted`。

## 20. Stage 4 人工驗收

清單與步驟見 `docs/stage4/STAGE4_IPHONE_ACCEPTANCE.md`（28 項目視＋遊戲內 60 秒效能量測）。全部 PENDING，等待使用者 iPhone Safari 實測。

## 21. Stage 4-R1 驗收

- 自動測試：單元測試 `tests/stage4r1.test.ts`（R-01～R-19，60 Hz 模擬）；瀏覽器測試 `scripts/e2e-r1.ts`（R01～R23，行動裝置模擬、觸控）。兩者都不是 iPhone 證據。
- 效能：iPhone 基準（R1 前）平均 34.5 FPS／1% Low 22.7。R1 後的 iPhone 數據 PENDING；門檻不變（平均 ≥45、1% Low ≥30、Draw Calls ≤250、三角形 ≤300,000、貼圖 ≤128 MB、Context Lost／JS Error／NaN 0）。
- Safari 沒有 GPU 計時器：瓶頸以遊戲內「瓶頸 A/B 測試」在裝置上量測，不得以推論或軟體渲染數據代替。
- 動作品質（跳躍、三段攻擊）由人工目視驗收；程式產生的動作自評 PARTIAL。
- 人工清單：`docs/stage4/STAGE4_R1_IPHONE_CHECKLIST.md`。全部 PENDING。

## 22. Stage 4-R2 驗收（跳躍）

- 自動測試：`tests/stage4r2.test.ts`（R2-01～R2-13，60 Hz 模擬，含 100 次×3 種、10–60 FPS、斜坡、石橋、岩石、披風、鏡頭）；`scripts/e2e-r2.ts`（B01～B12，瀏覽器模擬＋Character Lab 工具）。皆不是 iPhone 證據。
- 量測：`scripts/stage4r2-jump-trace.ts`（逐格數據）、`scripts/stage4r2-jump-frames.ts`（依階段對齊的關鍵幀，配合 `render_poses.py` 產生 R1／R2 正側背比較圖）。
- **功能正常不等於動作品質通過**：動作品質只由使用者目視驗收決定；程式生成動畫自評 PARTIAL。
- 人工清單：`docs/stage4/STAGE4_R2_IPHONE_CHECKLIST.md`。全部 PENDING。

## 23. Stage 4-R3 驗收（三段攻擊）

- 自動測試：`tests/stage4r3.test.ts`（R3-01～R3-11，60 Hz 模擬：上身實際轉角、頭部方向、手肘、手腕、時間曲線、劍身不抖、腳步、劍與身體／劍鞘／披風距離、連段交接、邊走／邊跑／收劍出刀、低幀率命中）；`scripts/e2e-r3.ts`（C01～C06，瀏覽器模擬＋Character Lab）。皆不是 iPhone 證據。
- 量測：`scripts/stage4r3-attack-trace.ts`（逐格數據，可在舊版程式上跑同一份做比較）、`scripts/stage4r3-attack-frames.ts`（依攻擊進度對齊的關鍵幀，配合 `render_poses.py` 產生修正前／後正側背比較圖）、`scripts/stage4r3-hit-lowfps.ts`（低幀率命中統計）。
- **功能正常不等於動作品質通過**：動作品質只由使用者目視驗收決定；程式生成動畫自評 PARTIAL。
- 人工清單：`docs/stage4/STAGE4_R3_IPHONE_CHECKLIST.md`。全部 PENDING。

## 24. 已驗收動作基準（2026-12-17 起）

- 跳躍（R2）與三段攻擊（R3）已由使用者 iPhone 實機目視驗收（`docs/stage4/STAGE4_R2_R3_VISUAL_ACCEPTANCE.md`）。
- 任何會改變這些動作的修改，依 `docs/stage4/ACCEPTED_ANIMATION_BASELINE.md` 第 4 節處理：前後量測比較、既有測試原標準通過、標明需使用者重新目視確認。
- 目視驗收與數值效能驗收分開記錄，互不代替。
