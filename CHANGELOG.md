# CHANGELOG

## [Stage 6.0 — 四個主動技能與荊棘狼王] — 2026-12-22（分支 feature/stage6-skills，未部署）
- 技能系統（`src/battle/skills.ts`）：星力 100，靠命中、完美閃避與擊殺累積。蒼月斬（貫穿劍氣）、疾風突襲（無敵衝刺）、星芒破陣（範圍擊倒）、天穹裁決（光劍雨＋最後一擊）。鍵盤 1～4。
- 施放動作沿用已驗收的三段攻擊與跑步步態，關鍵格未修改；`CombatMachine` 只新增 `play()`。
- 特效（`src/battle/skillFx.ts`）：所有光效寫入同一個加法混合批次，1 個 draw call、無貼圖，上限 900 個四邊形。
- 精英「荊棘狼王」：連續撲擊、躍地震擊（可跳過或離開）、70%／40% 生命時長嚎召喚兩隻狼、防禦條歸零破防 3.2 秒。上方專屬血條。
- HUD：四個技能鍵（冷卻轉盤、就緒提示、星力不足變暗）、星力條；連擊數左移避開技能鍵。
- 大招時鏡頭視野短暫加寬（`fovKick`，其餘時間為 0，已驗收鏡頭不變）。
- 測試：單元 222（新增 S6-01～S6-09）；瀏覽器新增 D12、D13。iPhone 驗收 PENDING。

## [Stage 5.0 — 森林裡的敵人與戰鬥核心] — 2026-12-21（自主開發模式）
- 森林新增 7 隻荊棘魔狼（原創程式模型＋程序動畫）：發現、追擊、預警、撲擊、破綻、繞行、返回、重生；同時最多 2 隻出手。
- 三段攻擊可命中敵人：傷害、暴擊、硬直、擊退、擊倒、Hit Stop、鏡頭震動、火花、傷害數字、合成音效、出刀自動轉向。
- 玩家生命、受傷無敵時間、戰敗與復活、脫戰回血；經驗／等級／金幣／材料掉落；本機存檔。
- 戰鬥 HUD（生命、等級、經驗、金幣、敵人血條、連擊、戰敗畫面）。`?peace=1` 和平模式。
- 自主開發管理文件：`AUTONOMOUS_DEVELOPMENT.md`、`MASTER_ROADMAP.md`、`TASK_QUEUE.json`、`DEVELOPMENT_STATE.json`、`QUALITY_GATE.json`、`BUG_TRACKER.md`、`AI_INTEGRATION.md`、`COST_APPROVAL.md`、`RELEASE_HISTORY.md`。
- 已驗收的跳躍與三段攻擊程式未修改；`characterSystem.ts` 只加三個掛點。
- 測試：單元 194（新增 S5-01～S5-11，含模擬玩家）；瀏覽器 `e2e-s5` 8／8。自評 45／100。iPhone 驗收 PENDING。

## [Stage 4-R2／R3 使用者目視驗收通過] — 2026-12-17（僅文件與備份，遊戲程式未修改）
- 使用者 iPhone Safari 實機目視驗收 Stage 4-R3 `958193a`：R2 自然跳躍 10／10、R3 三段普通攻擊 14／14、鏡頭／HUD／整體操作 4／4，合計 **28／28 PASS**，FAIL 0、PARTIAL 0、無補充問題。
- 備份分支 `backup/stage4-r3-visual-accepted`（`958193a`）。
- 新增 `docs/stage4/STAGE4_R2_R3_VISUAL_ACCEPTANCE.md`（驗收紀錄）、`docs/stage4/ACCEPTED_ANIMATION_BASELINE.md`（已驗收角色動畫基準與變更規則）。
- 目視驗收 PASS 不代表數值效能 PASS：60 秒效能量測、約 80 秒瓶頸 A/B、10 分鐘穩定性、Stage 4.10 美術及裝備驗收、偶發 CI 啟動測試失敗追蹤仍待完成。
- 決策：不啟動 Stage 4-R4、不重製人物、不購買動畫資產、不使用 Tripo 積分、不修改已驗收動作、不提前進入 Stage 5。

## [Stage 4-R3 — 三段普通攻擊自然度修正] — 2026-12-15（自主開發模式，等待 iPhone 實機目視驗收）
- **根本原因（實測 R2 部署版）**：上身轉動比例沒有累加，胸口只轉到要求的約 1/4（手臂獨自揮動）；頭部反向轉動；握點硬夾 0.97 臂長，手肘打直（6°）；手腕彎曲達 139°；時間只由關鍵格間距決定（出刀一格內 +33.5 m/s、揮完急停）；刃面每格重選與角度繞回，劍身一格轉 76°；腳跟著根節點滑動 2.5 cm／格、A3 雙腳同時離地；A2 劍穿劍鞘與披風；跑步中出刀滑行約 0.5 s。
- **上身**：骨盆→腰→胸累加轉動與前傾，頭部跟隨 35% 看前方。
- **手臂**：鎖骨小幅帶動（≤ 0.05 rad，披風領口蒙皮在鎖骨上）、柔性伸展上限（不鎖肘）、手肘位置與劍自轉一起搜尋以保持手腕在人體範圍（彎曲 ≤ 75°、合計 ≤ 116°）、前臂扭轉分攤到扭轉骨、刃面一次連段只選一次。
- **時間**：全部通道改為依間距的 Hermite 曲線（速度連續）；依劍尖實際路徑的速度曲線（預備→蓄力停頓→出刀加速→判定段中最快→餘勢→回架式），判定窗與連段交接點不變。
- **腳**：著地腳固定在世界座標、離地才移動且低處減速、必要時自動補一步（一次一腳）、以站立架式為基準；A3 腳步獨立軌道（三步不重疊）。
- **控制器**：攻擊減速改以 18 m/s² 煞住（跑步出刀約 0.25 s 停穩）。
- **低幀率**：Lab 木樁 50–100 ms／格 450 次連段 0 漏判（R2 版 7 次）。
- **測試**：單元 183（新增 R3-01～R3-12；R1／R2 全部以原標準通過）；瀏覽器 `e2e-r3`（C01～C06）。
- **自評**：動作品質 PARTIAL（程式生成，非動作捕捉）；所需動畫資產列於報告。
- 報告：`docs/stage4/STAGE4_R3_REPORT.md`、`STAGE4_R3_IPHONE_CHECKLIST.md`、比較圖 `docs/stage4/r3/`。

## [Stage 4-R2 — 自然跳躍動畫重製] — 2026-12-15（自主開發模式，等待 iPhone 實機目視驗收）
- **根本原因（實測）**：R1 在蹲姿時就給起跳速度、腿在空中才伸展；三種跳躍在空中姿勢完全相同；固定大幅收腿；手臂停在前方；所有跳躍 0.9 m；奔跑落地強制減速 55%；鏡頭垂直跟隨 90% 且有延遲；軀幹前傾只套到約 1/4。
- **物理**：原地／行走／奔跑三種（依速度），高度 0.65／0.75／0.9 m，重力 9.81；新增 Takeoff（腳在地上蹬地，離地時才給速度）與 Apex（依垂直速度）；觸地前時間；落地減速改為 100%／90%／95%；保留 Buffer、Coyote、空中控制、碰撞，無二段跳。
- **動畫**：新檔 `jumpPose.ts`，各種類關鍵幀曲線，依實際物理狀態驅動；預備與蹬地鎖腳、腳掌滾動、骨盆以起跳速度離地；空中適度屈膝、行走／奔跑前後錯腿；依觸地前時間伸腳迎地；落地依撞擊速度緩衝；步態從落地腳接回。持劍時右手不擺。
- **Foot IK**：連續權重、空中以各腳地面差計算、與跳躍層不再互相拉扯。
- **披風**：空中降低回到垂掛形狀的拉力（碰撞與拉伸限制不變）。
- **鏡頭**：獨立垂直跟隨（跳躍高度的 40%，臨界阻尼，不下沉；掉落時完全跟隨）。
- **規則**：跳躍中不能拔劍／收劍；落地期間即可攻擊。
- **Character Lab**：跳躍測試（種類、R1／R2 比較、0.25／0.5／1×、暫停、逐格、骨盆與腳掌標記、即時讀數）。
- **測試**：單元 171（新增 R2-01～R2-13，R-01／02／05／06 依 R2 規格改寫）；瀏覽器 `e2e-r2`（B01～B12）；R1 瀏覽器套件的跳躍檢查改為 R2 規格。
- **自評**：動作品質 PARTIAL（程式生成，非動作捕捉）；所需動畫資產列於報告。
- 報告：`docs/stage4/STAGE4_R2_REPORT.md`、`STAGE4_R2_IPHONE_CHECKLIST.md`、逐幀比較 `docs/stage4/r2/`。

## [Stage 4-R1 — 效能最佳化 × 跳躍 × 三段普通攻擊 × 鏡頭改善] — 2026-12-14（自主開發模式，等待 iPhone 實機驗收）
- **基準**：iPhone 實測（HF1）平均 34.5 FPS、1% Low 22.7、貼圖 127.4 MB。R1 後的 iPhone 數據 PENDING。
- **效能**：獨立 Render Scale（100／90／85／80／75%，HUD 不受影響）；Dynamic Resolution（預設開啟，目標 45–60 FPS，75–100%，有遲滯與冷卻）；釋放進入森林後仍佔用的 Rendering Lab 說明牌貼圖（127.4 → 118.4 MB）；⚙ 新增「瓶頸 A/B 測試」供 iPhone 實測。人物面數、2K Base Color、森林美術未更動。
- **鏡頭**：只淡化實際擋住人物的樹冠、旗幟、屋簷（最多 5 個），其餘不變；鏡頭碰撞與水平 FOV 70° 不變。
- **跳躍**：六段狀態機，高度 0.9 m（與畫格率無關）、Jump Buffer 100 ms、Coyote Time 80 ms、有限空中控制；空中停用 Foot IK。
- **攻擊**：A1 橫斬 0.60 s、A2 反向斜上斬 0.68 s、A3 強力下劈 0.92 s；輸入緩衝、不可狂按跳過收招；收劍時自動完整拔劍再攻擊；空中不可攻擊；測試用命中判定（無怪物、無傷害）。Character Lab 可開關測試木樁。
- **特效與披風**：低成本刀光（只在有效段）；披風對跳躍與揮擊有反應，持劍時劍刃加入碰撞。
- **HUD**：右側攻擊／跳／跑／拔劍收劍；多點觸控；桌面 Space／J 或滑鼠左鍵／Shift／R。修正 Shift 奔跑被取消的舊問題。
- **測試**：單元 R-01～R-19；瀏覽器 R01～R23（觸控、多指、Context Lost）。
- **自評**：跳躍與攻擊為程式產生的動作，品質 PARTIAL；所需動畫資產列於報告。
- 報告：`docs/stage4/STAGE4_R1_REPORT.md`、`STAGE4_R1_BOTTLENECK.md`、`STAGE4_R1_IPHONE_CHECKLIST.md`。

## [Stage 4.10-HF1 — 正式遊戲入口緊急修正] — 2026-12-13
- **問題**：iPhone 上停在 Rendering Lab，進不了第三人稱探索（P0）。
- **原因**（已在 03aa653 上重現）：`?play=1` 的進入請求在 Lab 啟動完成前送出，被 Lab 啟動流程重設場景而失效；進入旗標沒有清除，之後按鈕也無反應；全程沒有提示。
- **修正**：入口改為單一狀態機（首頁按鈕、`?play=1`、`?charlab=1` 共用）；真實進度的載入畫面；失敗時顯示階段、原因、資產、診斷資料與重新嘗試；人物載入器回報階段與錯誤。
- **效能量測**：只在正式遊戲模式執行；報告加入 Scene Mode、Map ID、Character Loaded、Controller Active、Cape Simulation Active、Build Version、Quality Tier；效能達標與工程穩定性分開顯示。Rendering Lab 工程自測標明不是遊戲量測。
- **測試**：新增入口 E2E 14 項（觸控、兩個網址、載入失敗與重試、重複切換）。
- 沒有更動人物、披風、動畫、貼圖、森林美術與效能標準。報告：`docs/stage4/STAGE4_10_HF1_REPORT.md`。

## [Stage 4.1 ～ 4.10 — 正式角色、裝備、披風布料、第三人稱探索] — 2026-12-13（自主開發模式，等待 iPhone 實機驗收）
### 4.1–4.3 資產
- 五個使用者提供的 GLB（合計 369,473 面、每個 3×4K 貼圖）保存在 `assets-source/`，不部署、不修改。
- 自寫管線（Python＋C，無 Blender）：焊接 → QEM 減面 → 新 UV 圖集 → 由高模烘焙貼圖 → 蒙皮轉移。LOD0 合計 24,696 面（預算 25,000）。
- 區域 PBR 修正（皮膚、頭髮、布料、皮革、金屬、金線分別處理）；KTX2 貼圖，GPU 估算約 14 MB。
- 修正原始蒙皮的手指權重滲漏（6,193 個頂點）。
### 4.4 對位
- 人物 1.82 m、長劍 1.10 m；8 個掛載點；長劍與劍鞘非等比調整到 24 段截面全部吻合；披風依角色重建網格。
### 4.5 動畫
- 行走用 walk.001；待機、奔跑、橫移、後退、轉向為程式產生；腳部 IK（斜坡、石橋）。
### 4.6 披風
- PBD 布料 9×13 質點、17 個人體碰撞代理、High／Medium／Low 三檔；固定時間步、傳送與 Context Lost 重設。
### 4.7 武器
- Sheathed／Drawing／Drawn／Sheathing 狀態機；交接瞬間無瞬移。
### 4.8–4.9 控制與整合
- 虛擬搖桿、鏡頭拖曳、奔跑與拔劍按鈕；跟隨鏡頭（4.8 m、水平 FOV 70°、碰撞拉近）；河流、陡坡、建築、邊界碰撞；石橋可通行。
- 入口：`?play=1` 或「▶ 進入遊戲」；Character Lab：`?charlab=1`。
### 4.10 效能
- 角色陰影改由 LOD2 投射；陰影距離外的 LOD1 樹木不再畫進陰影貼圖（畫面不變）；遊戲鏡頭下樹木／岩石 LOD 距離 ×0.8；⚙ 選單新增 60 秒效能量測（供 iPhone 實測）。
### 測試
- 單元測試 139（Stage 4 新增 21）；角色瀏覽器測試 17 項。報告：`docs/stage4/`。

## [Stage 2-R1 ～ Stage 3.7 — 溪流、石橋、水車屋、遠景城堡與瀑布] — 2026-12-11（自主開發模式，等待 iPhone 整合驗收）
### 2-R1 森林補強（不重做已驗收樹木）
- 羊齒（36 三角形，ambientCG CC0 葉片合成）與白／黃／淡紫野花卡；道路邊、岩石周圍、溪岸、空地；10 m 空間格只走訪鏡頭附近。
- 相同內容貼圖依清單 SHA-256 共用 GPU（lab-ktx2 與 ground-ktx2 的 rock_face_03 原本各上傳一次），引用計數安全釋放；GPU 帳目不重複計算（e2e F06 重複 0）。
- LOD：樹 24/70 m、岩石 12/32 m、地形 36 m；高畫質植被密度 = 中畫質。
### 3.1 溪流與水體
- 步池水面＋三處落差、引水渠、北側小瀑布；PBR 水外掛（流動漣漪 1–3 階、深淺色、泡沫條紋、Fresnel／IBL 反射，無 SSR、無逐幀反射）；落差水花與水霧粒子（離開森林即清空）；`waterAt()` 流向／水面高查詢。
### 3.2 古老單拱石橋
- 逐塊拱券石、分層砌石拱肩與翼牆、石板橋面、路緣石、石柱與木欄杆；與石板路平台連續；橋面高度查詢、簡化碰撞、LOD、Poly Haven CC0 medieval_blocks_03（KTX2）。
### 3.3 水車屋
- 半木構灰泥牆、毛石基座、石板瓦、煙囪細煙、暖色自發光窗（無動態光源）；下射式水車（獨立樞軸，轉向與渠水一致）、水花；碰撞與入口預留位置。
### 3.4 遠景城堡與大瀑布
- 45° 方位 1.5 km 岩壁上的白灰色多尖塔城堡（1.5× 放大）、> 80 m 大瀑布（同一水材質）與水霧；三個地圖位置驗證可見。
### 3.5 細節
- 繩欄、原創八角星紋章旗（與樹同風）、柔邊林間光束（低畫質關閉）、岸石與落差唇石。
### 3.6 效能與穩定
- 正式地圖中釋放 Lab 測試 HDRI（環境貼圖 42.5 → 20.5 MB）；GPU 估算 148 → 125.4 MB；鏡頭不會轉進建築。
### 3.7 整合
- 9 個新觀察點；全世界路線自測（約 5／15 分），報告標示「CI 模擬／iPhone 實機」來源。
### 測試
- 單元測試 118；森林瀏覽器測試 21 項（F15 全世界自測為選用）。決策：`docs/decisions/STAGE3_WORLD.md`；報告：`reports/STAGE3_REPORT.md`。

## [Stage 2.6 驗收結案] — 2026-12-11
- 使用者 iPhone 目視 12/12 PASS；接受現有樹木，取消樹木重製；iPhone 自測數值 PENDING。備份 `backup/stage2-6-visual-accepted`（6130b84）。

## [Stage 2 — 翡翠森林 Emerald Forest 2.1–2.6] — 2026-12-11（自主開發模式，等待使用者整合驗收）
### 2.1 地形與布局
- 150×150 m 固定 Seed 地形（離線烘焙＋hash／SHA-256）、高度／坡度／區域查詢；石板主道路與泥土支線（坡度上限、填挖方）；溪床、石橋、水車、城堡與瀑布視線只做預留。俯視圖與區域圖：`reports/stage2/map_*.png`。
### 2.2 植被
- 5 種樹（程序化枝幹＋ambientCG CC0 葉片／樹皮卡），每種 2 變體 × 3 LOD，Thin Instances 逐實例 LOD／視錐剔除；草叢、灌木（近／遠兩組）；GPU 頂點風（樹幹不彎、距離漸弱）；Alpha Cutout 與覆蓋率保持 mip。
- 修正：Babylon 9 thin instance 副作用模組未匯入（每個視角只看到一棵樹）。
### 2.3 地表與自然物件
- 4 層 Splat 地表（連續密度場、遠距反重複、岩石遠景旋轉取樣、草色降飽和＋乾濕變化）；Poly Haven CC0 苔蘚岩、巨石、樹樁掃描 → 減面 3 級 LOD，535 個擺放（接地單元測試）。
### 2.4 天空與遠景
- 純天空 HDRI（IBL＋背景，與 Lab 郊區 HDRI 分離）、3 km 環形遠景（丘陵→山脈→東北雪山）、EXP2 大氣霧；天空球取代會擋住遠景的 1000 m skybox。
### 2.5 效能
- Draw Calls 80–130、可見三角形中畫質 ≤ 30 萬（SwiftShader 量測）；畫質分級影響植被細節；GPU 記憶體分類稽核（Estimated）。
### 2.6 整合
- 正式地圖入口與 10 個固定觀察點（視線淨空）、小地圖點擊移動、回到預設視角、單指旋轉／雙指縮放、鏡頭不入地；森林一鍵自測（約 5／15 分）。
### 測試
- 單元測試 102；森林瀏覽器測試 16 項（F15 森林自測為選用）。決策：`docs/decisions/STAGE2_FOREST.md`；除錯：`docs/decisions/DEBUG_LOG_STAGE2.md`。

## [Stage 1.6 驗收結案] — 2026-12-10
- 使用者 iPhone 整合目視驗收 10/10 PASS；一鍵自測數值 PENDING。開始 Stage 2 — Emerald Forest（備份 `backup/stage1-6-visual-accepted` = 09a3bc0）。

## [Stage 1.3–1.6] — 2026-12-09（自主開發模式，等待 iPhone 人工驗收）
### Stage 1.3 色彩／曝光／Tone Mapping
- 4 組色彩方案（基準、A 自然寫實、B 電影暖陽、C 柔和奇幻），固定鏡頭比較；遊戲區暫定 A（KHR PBR Neutral、無 Bloom、無 Vignette）。決策：`docs/decisions/STAGE1_3_COLOR.md`。
### Stage 1.4 正式地表材質
- Poly Haven CC0：leafy_grass、forest_ground_04、rock_face_03、mossy_rock、grey_stone_path（KTX2）；程序遮罩過渡、防重複層、AO 缺失防護、草地色調。決策：`docs/decisions/STAGE1_4_GROUND.md`。
### Stage 1.5 畫質分級與資源管理
- 低／中（預設）／高畫質；QualityManager、AreaResidency（重複載入防護、Shader 預熱、區域釋放）。決策：`docs/decisions/STAGE1_5_QUALITY.md`。
### Stage 1.6 渲染框架整合
- 自然環境展示區、遊戲內一鍵自測（可複製／下載報告）、壓力與長時間測試。決策：`docs/decisions/STAGE1_6_SHOWCASE.md`；除錯紀錄：`docs/decisions/DEBUG_LOG_STAGE1_2_TO_1_6.md`。

## [Stage 1.2 收尾] — 2026-12-08（自主開發模式）
### Added
- `docs/AUTONOMOUS_DEVELOPMENT_PROTOCOL.md`；陰影決策紀錄 `docs/decisions/STAGE1_2_SHADOWS.md`。
- 緊縮 RT（R16F）能力檢測（無 WebGL2 浮點顏色渲染時停用）與執行期驗證，失敗自動退回 RGBA 並記錄原因。
- CI 可選擇瀏覽器測試套件（iteration 用；合併與部署仍跑全部）；bias 研究改為選用（`SHADOW_STUDY=1`）。
### Unchanged
- 預設仍為 PCF 1024、30 m、bias 0.002／normal bias 0.03；Shadow Lab 25/25（瀏覽器模擬）。iPhone 驗收仍未完成。

## [0.1.3-stage1-2] — 2026-12-08 Cinematic Sunlight & Shadow Foundation
### Added
- SunLighting 模組（方位／仰角／強度／色溫、HDRI 同步與方位對齊、A／B／C 測試光照、保存／恢復）。
- ShadowSystem（Hard／PCF／PCSS／CSM 2–3 層＋濾波組合、512–2048、bias／normal bias／品質／距離、單一 Generator、R16F 選項）。
- Shadow Lab 四區、控制面板（不支援選項停用並說明）、HUD 18 個陰影欄位＋報告。
- 測試：程式邏輯 +10（共 62）、Shadow Lab 瀏覽器測試 25 項、Babylon API 型別驗證、bias 研究、實際渲染截圖與鏡頭序列。
### Changed
- 預設 bias 0.002／normal bias 0.03（緊密深度範圍下原值有 acne）；GPU 記憶體估算改為引擎全部貼圖（含深度貼圖）。

## [Stage 1.1 / 1.1-R1 結案] — 2026-12-08
- 使用者 iPhone 實機目視驗收 25/25 PASS（HDRI 5、PBR 7、KTX2 6、操作穩定 7），PARTIAL 0、FAIL 0。
- 最終 iPhone 診斷報告（實際 GPU 格式、GPU 記憶體、FPS、1% Low、自然 Context Lost）尚未取得 → 待補存。
- 備份分支 `backup/stage1-1-r1-accepted`（e04a1b3）；批准進入 Stage 1.2。

## [0.1.2-stage1-1-r1] — 2026-12-08 KTX2 / ASTC Texture Optimization
### Added
- 9 張 PBR 貼圖 KTX2（Basis UASTC，依用途設定；1024²、完整 11 層 mip；原始 JPG 保留）。
- 自架 Babylon 9.38.1 KTX2 decoder + WASM（版本固定、SHA-256 紀錄、不走 CDN）。
- 實際 GPU 格式偵測（ASTC/BC7/ETC2/RGBA）、載入失敗自動退回原始圖、HUD 15 個 KTX2 欄位（含 Estimated/Unavailable 標示）並寫入診斷報告。
- Rendering Lab「貼圖比較」A 原始 JPG / B KTX2；記憶體分類（GPU 貼圖 / render target / 下載 / CPU 解碼暫存）及兩種模式估算。
- 測試：程式邏輯 +7（共 52）；瀏覽器模擬 e2e-ktx2 20 項 + 8 組比較圖（原始截圖 + 對照表）。
### Changed
- GPU 記憶體估算 80.5 MB → 44.5 MB（CI，ASTC）。
### Fixed（CI 中發現）
- toktx 選擇性參數不接受 `--opt=value`；`--wmode` 被拒 → 自行產生 wrap 邊界 mip。
- KTX2 上下顛倒（細節相關 0.15）→ 以 bottom-up 方向編碼（修正後 0.988）。
- 退回原始圖時同一錯誤被計算兩次 → 只計算目前貼圖的錯誤。

## [0.1.1-stage1-1] — 2026-12-08 HDRI Environment Lighting & PBR Material Foundation
### Added
- EnvironmentLighting（.env IBL 256 + 背景 512、獨立控制、旋轉、太陽對齊）、TextureCache、MaterialFactory（ORM、sRGB/線性、glTF 慣例）、Rendering Lab 四區、Lab 控制面板、HUD Lab 指標、各設定穩定 FPS。
- CI 資產管線：Poly Haven API 下載 + MD5/大小驗證 + HDR→.env（Babylon 於 headless Chromium）+ lab-assets.json 授權紀錄；資產：kloofendal_48d_partly_cloudy、rock_face_03、wood_planks、rock_wall_05（CC0）。
- 測試：程式邏輯 +11（共 45）；瀏覽器模擬 e2e-lab 21 項 + 16 張即時渲染截圖；Stage 0 產物啟動測試 22 項保留。
### Fixed（CI 中發現）
- Normal 強度存在共用貼圖上（全部材質同時改變）→ 每材質 clone。
- IBL 漫反射忽略法線 → forceIrradianceInFragment（glTF 慣例）。
- 自行觸發的 Context Lost 在慢幀下被誤判為自然 → 由執行遺失的程式設定較長請求視窗（預設 3 s 不變）。
- 短螢幕 Lab 面板遮住鏡頭拖曳區 → 預設收合。
- 鏡頭重設未清除慣性。
### Known
- 貼圖 GPU 估算 80.5 MB > 64 MB 目標（見 PERFORMANCE_BUDGET §5）。

## [Stage 0 結案] — 2026-12-08
- 使用者完成並接受 Stage 0-R2 A–F iPhone 人工驗收（a04feaf）：穩定前景 165.078 s、平均 59.98 FPS、1% Low 47.12、P99 18.1 ms、自然 Context Lost 0、錯誤 0。
- 證據保存：`reports/iphone/STAGE0_R2_IPHONE_ACCEPTANCE.md`；B–F 最終累計數值證據待補存。
- 備份分支 `backup/stage0-complete`（a04feaf）。

## [0.0.0-stage0-r2] — 2026-12-08 Rendering Stability & Telemetry Accuracy
### Fixed
- Context Lost 重複計數（DOM + Babylon）→ 只以 DOM 事件計數，Babylon 僅診斷。
- 手動/自然遺失混合 → 武裝式測試請求（來源 + requestId，3 秒視窗），其餘一律自然；原因一律 Unknown。
- HUD 計數依附 200 筆紀錄清單 → 工作階段累計計數與 Ring Buffer 分離（JS Error、Rejection、NaN 同步修正）。
- Context 遺失時診斷解析度為 0（drawing buffer 歸零）→ 改用 canvas 實際尺寸。
### Added
- ContextLossTracker（事件 ID、配對、重複/孤立回呼統計、恢復耗時、診斷紀錄）、Telemetry（累計計數、DOM 監聽登錄表）、診斷報告產生器。
- PerfSampler + FrameHistogram：A 完整工作階段 / B 穩定前景（10 秒預熱、背景與遺失不取樣）/ 恢復預熱區間；P95、P99、1% Low。
- 引擎生命週期：Engine/Scene 單例、Render Loop 冪等、AbortController 監聽、pagehide/pageshow、旋轉追蹤、dispose()。
- HUD：所有 R2 欄位（data-k 可測）、「重新開始效能取樣」「複製完整診斷報告」。
- 測試：單元 12 項（共 34）；產物啟動測試 T01–T20（22 項檢查，模擬）。
- 文件：PERFORMANCE_BUDGET §1.1 統計方式、QA_PROTOCOL §7 iPhone 驗收規範、reports/STAGE0_R2_REPORT.md。
### CI
- 證據逐檔提交（一個檔案缺失不再導致整批不提交）。

## [docs] — 2026-12-08 Stage 0-R1 美術方向對齊
### Changed
- WORLD_LAYOUT：主道路改為古老石板路、森林支線泥土小徑；水車木屋移至主道路同側、石橋前方並以引水渠接溪；單拱石橋＋木護欄；溪岸局部繩索圍欄；新增遠景高崖大瀑布；保留溪中小落差與小瀑布；白灰多尖塔城堡＋淡雪山脈；遠景不計入 150 × 150 m；新增 REF-001 參考視點與 360° 原則。
- ART_DIRECTION：差異項目定案；新增 §8 正式美術品質要求；角色占比只作構圖參考。
- RENDERING_SPEC：地表反重複 §1.3、植被反人工感、環境點綴與氛圍效果 §6.1、360° 驗收 §6.2。
- PERFORMANCE_BUDGET：因新增需求重新分配預算（總 draw call 維持 250；3 名 NPC 同時可見時三角形預計超出約 18k，列為已知風險）。
- DEVELOPMENT_ROADMAP、PROJECT_SPEC：同步新增需求的階段。
### Added
- 資產清單新增 8 項：TEX-TER-005、ENV-BNR-001、ENV-FNC-001、ENV-WFL-001、VFX-LGT-001、VFX-SMK-001、CHR-NPC-001、REN-GOD-001（共 31 項）。
- 資產 schema：必填 `acceptance`（驗收條件）與 `neededBy`（預定階段），新增選填 `perfBudget`，新增 `render` 類別；驗證器與單元測試同步（22 項）。
- reports/CONTEXT_LOST_AUDIT.md：Context Lost 監測審查（確認雙重計數等 3 項缺陷，提出 Stage 0-R2 修正方案；未修改監測程式）。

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
