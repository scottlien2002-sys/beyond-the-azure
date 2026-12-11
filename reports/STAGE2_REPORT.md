# 《蒼穹之境》Stage 2 — 翡翠森林 Emerald Forest 整合報告（自主開發模式）

證據標示：程式邏輯／瀏覽器模擬（SwiftShader）／實際渲染（CI 截圖）。**本報告沒有任何 iPhone 實機數據，也沒有人工美術驗收結果；森林美術不宣告 PASS。**

## A. Stage 1.6 驗收紀錄
目視 10/10 PASS、PARTIAL 0、FAIL 0；iPhone 一鍵自測數值（FPS、1% Low、ASTC、記憶體、長時間）PENDING。已寫入 QA_PROTOCOL §16、CHANGELOG、ROADMAP；備份分支 `backup/stage1-6-visual-accepted`。

## B. Stage 2.1–2.6 內容
- 2.1 地形：150×150 m、1 單位 = 1 m、Seed 20261210、257² 高度格、離線烘焙（hash e6cc0ca8＋SHA-256）；高度／法線／坡度／區域查詢；主道路（坡度 ≤10°）與 2 條泥土支線（≤12°）；溪床、石橋、水車（橋前同側）、城堡（45°、1.5 km）與瀑布視線只預留。
- 2.2 植被：5 種樹 × 2 變體 × 3 LOD（程序化枝幹＋CC0 掃描葉片卡／樹皮，非圓錐／球體）、草叢、灌木（近／遠兩組）；Thin Instances 逐實例 LOD＋視錐剔除；GPU 頂點風（高度平方權重、35–70 m 漸弱）；Alpha Cutout＋覆蓋率保持 mip。
- 2.3 地表：4 層 Splat（連續密度場、遠距反重複、岩石三平面＋遠景旋轉取樣、草色降飽和、乾濕色塊）；Poly Haven 苔蘚岩 2 組、巨石、樹樁 → 15 件 × 3 LOD、535 個擺放。
- 2.4 天空：純天空 HDRI（IBL＋背景，與 Lab 郊區 HDRI 分離、太陽方位一致）、3 km 環形遠景（丘陵→山脈→東北雪山、城堡方位鞍部）、EXP2 霧、半徑 3250 m 天空球。
- 2.5 效能：Draw Calls 由物種×變體×LOD 決定、地被半徑淡入、畫質分級控制植被細節、GPU 記憶體分類稽核。
- 2.6 整合：正式地圖入口、10 個固定觀察點（視線淨空）、小地圖點擊移動、回到預設視角、單指旋轉／雙指縮放、鏡頭不入地、森林一鍵自測（快速約 5 分／長時間約 15 分，可複製文字／JSON）。Lab 技術測試區保留。

## C. 布局與俯視圖
`reports/stage2/map_topdown.png`、`map_topdown.svg`（含標註）、`map_regions.png`。

## D. 資產清單
樹 330（高針葉 122、中針葉 84、高闊葉 43、中闊葉 44、幼樹 37）；地被：草叢 7,848、灌木 2,939（另有蕨類 6,487、花 504 已規劃位置但**未渲染**，見 N）；岩石／樹樁 535（大 26 組群、中、小、樹樁）。

## E. 來源與授權
全部 CC0 1.0（可商用、可修改、不需署名），表格與檔案 SHA-256 見 `docs/ASSET_LICENSES.md` §7（自動產生並驗證，缺項會失敗）。ambientCG：LeafSet024／016／019、Foliage001／006／008、Bark014／012／016。Poly Haven：rock_moss_set_01／02、boulder_01、tree_stump_01、kloofendal_48d_partly_cloudy_puresky。未購買素材、未使用 Tripo。

## F. 截圖（SwiftShader 實際渲染，640×296／400×185，非 iPhone）
- 10 觀察點：`reports/stage2/screens/cmp_forest_views.png`
- 6 個區域各 8 方向（不挑角度）：`screens/dirs_fDense.png`、`dirs_fOpen.png`、`dirs_fClearing.png`、`dirs_fHills.png`、`dirs_fRocks.png`、`dirs_fTrail.png`；石板路 8 方向 `forest_fRoad_dir0–7.png`
- 特寫（草地、灌木、樹皮、樹冠光斑、天空雲層、東北雪山、西南山脈）：`screens/cmp_forest_art.png`
- 低／中／高：`screens/cmp_forest_tiers.png`；岩石：`forest_rocks_close.png`

## G. 與概念圖差距（自評，非驗收）
- 好：地形起伏、石板路、天空雲層、遠山層次與雪頂、霧的空氣感、整體森林密度。
- 差：樹冠由卡片構成，近看仍偏平、偏卡通（葉片團塊邊緣明顯）；遠處針葉樹略細；缺蕨類與花；溪床目前是乾溝（水在 Stage 3）；無樹冠光束與 AO。近距離樹木寫實度未達「電影感半寫實」目標，建議 O 節的 Tripo 樹木。

## H. 除錯紀錄
`docs/decisions/DEBUG_LOG_STAGE2.md`（16 項）。最重要：Babylon 9 thin instance 需副作用匯入（原本每個視角只畫一棵樹）；1000 m skybox 擋住遠景；遠山太高成灰牆；觀察點鏡頭在樹冠裡。決策：`docs/decisions/STAGE2_FOREST.md`。

## I. 測試
| 套件 | 結果 | 證據 |
|---|---|---|
| 單元測試（地形 T、植被／岩石／觀察點 V、記憶體 M、自測、既有） | 102/102 | 程式邏輯 |
| 森林瀏覽器測試 F01–F14、F16、F17 | 16/16（CI 48659119375） | 瀏覽器模擬＋實際渲染 |
| F15 遊戲內森林自測 | 選用（SwiftShader 需 1–2 小時，曾因看門狗造成 Context Lost） | — |
| 部署前全套件（啟動、Lab、KTX2、陰影、色彩、地表、畫質、壓力 full、森林） | 全部通過（部署工作流程 48681057106 build＋deploy success） | 瀏覽器模擬 |

## J. GPU 與效能（SwiftShader 估算，非 Apple GPU 實測）
- Draw Calls：全景 93–95、石板路 123、密林 129、空地 100（≤250）。
- 可見三角形（中畫質）：密林 297,577（樹 97k、岩石 33k、地被 11k、其餘地形／遠景）、石板路 222,960、全景 202,241、空地 245,042（≤300k，密林接近上限）。
- GPU 記憶體分類（Estimated）：壓縮貼圖 56.0、未壓縮 16.0、環境 40.5、陰影 RT 12.0、後製 RT 0、framebuffer 6.5、幾何 23.4 MB；貼圖＋RT 合計 124.5 MB（≤128 MB，但展示區與森林同時駐留時）；CPU 解碼暫存 153.3 MB 為暫態估算、非 GPU。Stage 1.6 的 84.2／96.2 MB 只含貼圖＋RT（不含 framebuffer、幾何），並非重複計算。發現 rock_face_03 兩份（展示區與森林各一份，約 5.3 MB），列為 N。
- iPhone FPS／1% Low／ASTC 實際格式：PENDING。

## K. 畫質分級（森林，石板路視點）
低：DC 116、17.3 萬三角形、地被 191；中：DC 123、22.3 萬、地被 380；高：DC 165、29.0 萬、地被 380（高畫質植被細節＝中，因 1.3 倍時達 40 萬超出預算）。CSM 2／PCSS 的森林實測比較 PENDING（iPhone）。

## L. Git、Commit、CI
- 分支：開發累積於 `feature/stage2-1-terrain`，`feature/stage2-2…stage2-6-*` 指向同一完成 commit e771e70（未分段開發，誠實標示）；合併至 main：fa01fca。
- 主要 CI：48659119375（森林 16/16）、48636916068、48619824234、48591385329；失敗與取消的 run 及原因見除錯紀錄。

## M. 部署
https://scottlien2002-sys.github.io/beyond-the-azure/ （部署工作流程 48681057106 成功；本環境無法直接開啟 github.io，網址可用性請以 iPhone 開啟確認）

## N. 未解決問題
1. 蕨類與花未渲染：Poly Haven fern_02 glTF 標示 MASK 但貼圖無透明通道，管線自動略過；需合法帶 alpha 的蕨類／花資產。
2. 樹木近看寫實度不足（卡片樹冠），遠處針葉 LOD2 偏細；無 Impostor。
3. rock_face_03 在展示區與森林各載一份。
4. 密林可見三角形 29.8 萬，接近 30 萬上限。
5. iPhone 實測全部 PENDING；SwiftShader 無法代表 iPhone FPS。
6. 自由探索時鏡頭可能進入樹冠（觀察點已淨空）。

## O. 需要使用者協助的資產（Tripo；未經同意不消耗額度）
| ID | 名稱 | 尺寸 | 美術要求 | 三角形 | 貼圖 | LOD | 方向／樞軸 | 碰撞 |
|---|---|---|---|---|---|---|---|---|
| TRP-TREE-BL | 高闊葉樹（山毛櫸／橡樹型） | 高 16–20 m | 半寫實、樹皮清楚、葉團自然、需 alpha 葉片 | LOD0 ≤ 8k | 2048 樹皮＋1024 葉片 atlas | 3＋Impostor | +Z 前、樹幹底部中心 | 樹幹膠囊 |
| TRP-TREE-CF | 高針葉樹 | 高 18–24 m | 層狀枝條、深綠 | LOD0 ≤ 8k | 同上 | 3＋Impostor | 同上 | 樹幹膠囊 |
| TRP-FERN | 蕨類叢 | 寬 1–1.5 m | 帶 alpha 葉片 | ≤ 1k | 1024 | 2 | 底部中心 | 無 |
| TRP-FLOWER | 野花叢 | 0.3–0.5 m | 小白／黃花 | ≤ 500 | 512 | 2 | 底部中心 | 無 |
參考圖：REF-001 概念圖的前景樹與林下層。

## P. 簡化 iPhone 驗收清單
1. 開網址 → 面板「翡翠森林」→「石板主道路」等載入。
2. 「森林自測（約 5 分）」→「複製文字」貼回（期間不要切換 App）。
3. 逐一點 10 個觀察點看畫面。
4. 小地圖點幾處移動、單指旋轉、雙指縮放、「回到預設視角」。
5. 低／中／高各看一次。
6. 回覆每項 PASS／PARTIAL／FAIL 與感受。

## Q. 各階段真實狀態
| 階段 | 程式／測試 | 實際渲染 | iPhone | 美術驗收 |
|---|---|---|---|---|
| 2.1 地形 | 完成（T 測試、F01–F03） | 有 | PENDING | PENDING |
| 2.2 植被 | 部分完成（缺蕨類、花） | 有 | PENDING | PENDING |
| 2.3 地表／岩石 | 完成 | 有 | PENDING | PENDING |
| 2.4 天空／遠景 | 完成 | 有 | PENDING | PENDING |
| 2.5 效能 | 模擬內達標（密林接近上限） | — | PENDING | — |
| 2.6 整合 | 完成 | 有 | PENDING | PENDING |
