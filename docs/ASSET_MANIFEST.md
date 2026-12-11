# ASSET_MANIFEST — 資產清單

- **唯一資料來源**：`public/assets/manifest.json`。下方表格由 `npm run validate:assets` 自動產生，請勿手動修改表格。
- 驗證規則（`src/assets/assetManifest.ts`）：ID 格式、必填欄位、授權未驗證不得整合、禁止商業用途之資產一律拒絕、未整合不得標示美術 PASS。
- 朝向/Pivot 規範見 RENDERING_SPEC.md §1.1。授權細節見 ASSET_LICENSES.md。

製作方式：`tripo` = 使用者以 Tripo AI 製作；`licensed` = 合法授權現成資產；`procedural` / `claude-shader` = Claude 以程式產生。
類別 `render` = 渲染需求（Shader/技術），不是網格資產，面數預算固定為 0。

每一項都必須有：獨立 ID、製作方式、預定階段、效能預算（面數/貼圖/材質數，必要時加上 draw call 與粒子上限）、驗收條件。驗收條件中的美術項目一律需要使用者 iPhone 目視確認；自動化測試 PASS 不等於美術 PASS。

**2026-12-08 依 REF-001 新增**：TEX-TER-005 石板路、ENV-BNR-001 星紋旗幟、ENV-FNC-001 繩索圍欄、ENV-WFL-001 遠景大瀑布、VFX-LGT-001 窗燈、VFX-SMK-001 煙囪煙、CHR-NPC-001 場景 NPC、REN-GOD-001 林間光束。各項依預定階段製作，不提前大量製作。

<!-- ASSET_TABLE:BEGIN -->
| 優先 | Asset ID | 名稱 | 用途 | 尺寸 | 朝向 | Pivot | 面數預算 | 貼圖 | 材質數 | LOD | 碰撞 | 效能預算 | 製作方式 | 授權狀態 | 交付 | 美術驗收 | 預定階段 | 驗收條件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | HDR-SKY-001 | 晴朗午後天空 HDRI | 環境光照 IBL + 天空參考 | — | N/A | N/A | N/A | 2K EXR → 預過濾 .env 256 | 1 | N/A | N/A | .env ≤ 4 MB 下載 | licensed | pending | planned | PENDING | Stage 1 | 授權已驗證；轉為 .env 後 iPhone 載入成功；暖色太陽方向與 REF-001 一致（右上偏後）；陰影區不死黑（亮度第 5 百分位 ≥ 15/255） |
| 2 | TEX-TER-001 | 森林草地 PBR 地表 | 地表混合層：草地 | 平鋪 2×2 m | N/A | N/A | N/A | 2048 (BaseColor/Normal/ORM) → KTX2 | 1 | Mip | N/A | — | licensed | pending | planned | PENDING | Stage 1 | KTX2 版本 iPhone 載入成功；10 m 與 30 m 視距截圖無明顯重複圖樣（搭配反重複技術）；色調符合 REF-001 受光黃綠/陰影橄欖綠 |
| 3 | TEX-TER-002 | 森林泥土 PBR 地表 | 地表混合層：泥土/腐葉 | 平鋪 2×2 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | — | licensed | pending | planned | PENDING | Stage 1 | 同 TEX-TER-001；與草地、石板路交界自然過渡，無硬邊 |
| 4 | TEX-TER-003 | 岩壁/碎石 PBR 地表 | 地表混合層：陡坡岩面 | 平鋪 4×4 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | — | licensed | pending | planned | PENDING | Stage 1 | 同 TEX-TER-001；陡坡自動套用，無拉伸變形（triplanar 或坡度投影） |
| 5 | TEX-TER-005 | 古老石板路 PBR 地表 | 主要道路：風化、裂縫、石縫青苔、自然磨損與高低差 | 平鋪 3×3 m + 大尺度變化遮罩 | N/A | N/A | N/A | 2048 (BaseColor/Normal/ORM/Height) → KTX2 | 1 | Mip | N/A | 併入地形材質，不新增 draw call；貼圖 ≤ 4 MB（ASTC） | licensed | pending | planned | PENDING | Stage 2 | 石縫青苔與磨損符合 REF-001；10 m 與 30 m 視距無明顯重複（反重複技術 + 大尺度變化）；路面高低差以 Height/Normal 呈現，路緣與草地不規則交界；iPhone 目視驗收 |
| 6 | TEX-TER-004 | 林間泥土小徑 PBR 地表 | 地表混合層：森林支線泥土小徑（主道路改為石板路 TEX-TER-005） | 平鋪 2×2 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | — | licensed | pending | planned | PENDING | Stage 1 | 同 TEX-TER-001；小徑邊緣不規則、與草地自然交錯 |
| 7 | TEX-MOS-001 | 青苔細節貼圖 | 石橋/岩石/樹根/石板縫隙青苔覆蓋層 | 平鋪 1×1 m | N/A | N/A | N/A | 1024 → KTX2 | 1 | Mip | N/A | — | licensed | pending | planned | PENDING | Stage 2 | 依朝上法線與遮蔽遮罩分布，不呈均勻覆蓋；iPhone 目視確認 |
| 8 | VEG-TRE-001 | 森林闊葉樹 A | 主要森林樹種 | 高 14–18 m | glTF +Z | 樹幹底部中心 | 12000 | 樹皮 2048 / 葉片 Atlas 2048 | 2 | LOD0/LOD1(4k)/LOD2(800)/Impostor | 樹幹膠囊 | — | licensed | pending | planned | PENDING | Stage 2 | 寫實風格（非低多邊形）；LOD 切換無明顯跳動；搭配大小/旋轉/色差變化後，連續 30 m 樹林無可辨識重複排列 |
| 9 | VEG-TRE-002 | 森林針葉/混合樹 B | 森林層次變化 | 高 16–22 m | glTF +Z | 樹幹底部中心 | 10000 | 2048 Atlas | 2 | LOD0/LOD1/LOD2/Impostor | 樹幹膠囊 | — | licensed | pending | planned | PENDING | Stage 2 | 同 VEG-TRE-001 |
| 10 | ENV-RCK-001 | 自然岩石組（5–8 種） | 岩石群、溪岸、坡地 | 0.5–4 m | glTF +Z | 底部中心 | 5000 | 2048 共用 Atlas | 1 | LOD0/LOD1/LOD2 | 簡化凸包 | — | licensed | pending | planned | PENDING | Stage 2 | 掃描或寫實岩石；半埋入地形無懸空；苔面朝上；岸邊大苔石符合 REF-001 |
| 11 | VEG-GRS-001 | 草叢（3–4 種） | 地面草地覆蓋 Thin Instances | 高 0.2–0.6 m | N/A | 底部中心 | 120 | 1024 Atlas (Alpha Cutout) | 1 | 距離剔除 25–40 m | 無 | — | licensed | pending | planned | PENDING | Stage 2 | 群落式分布（非網格/均勻撒點）；距離淡出無突然消失；草地透明重疊不造成 Frame Time 超出預算 |
| 12 | VEG-FRN-001 | 蕨類（2–3 種） | 林下植被 | 0.4–1.2 m | N/A | 底部中心 | 600 | 1024 Atlas | 1 | LOD0/LOD1，40 m 剔除 | 無 | — | licensed | pending | delivered | PENDING | Stage 2 | 集中於溪邊、樹根、陰影處；同 VEG-GRS-001 分布要求 |
| 13 | VEG-BSH-001 | 灌木（2–3 種） | 林緣與道路兩側 | 0.8–2 m | N/A | 底部中心 | 2000 | 1024 Atlas | 1 | LOD0/LOD1/Impostor | 無（可選簡化碰撞） | — | licensed | pending | planned | PENDING | Stage 2 | 林緣與道路兩側成片；同 VEG-GRS-001 分布要求 |
| 14 | VEG-FLW-001 | 野花（3–5 種） | 花草點綴（粉紫、紫、白小花，依 REF-001） | 0.1–0.5 m | N/A | 底部中心 | 300 | 1024 Atlas | 1 | 30 m 剔除 | 無 | — | licensed | pending | delivered | PENDING | Stage 2 | 成群出現於路緣、岸邊、樹下；顏色符合 REF-001 |
| 15 | BLD-BRG-001 | 古老單拱石橋（木製護欄） | 跨溪主要地標：灰石單拱、青苔與水漬風化、石墩橋頭、木製護欄 | 長 14 × 寬 4 × 高 5 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 橋面中心點，Y=橋底 | 25000 | 2048 + 青苔細節共用 | 2 | LOD0/LOD1(8k)/LOD2(2k) | 簡化 Mesh 碰撞（橋面+護欄） | ≤ 3 draw calls（含護欄） | procedural | not-required | integrated | PENDING | Stage 3 | 單拱結構、木護欄、青苔分布符合 REF-001；碰撞可行走且護欄阻擋；iPhone 目視驗收 |
| 16 | BLD-MIL-001 | 中世紀奇幻水車木屋 | 主道路同側、石橋前方的地標：半木構白灰泥牆、石砌基座、石板瓦屋頂、多煙囪、暖黃窗燈；水車浸入溪流或引水渠 | 10 × 8 × 高 9 m（水車直徑 5 m） | glTF +Z 前方 (Babylon 匯入後自動轉換) | 建築地面中心；水車軸心另設 Pivot | 40000 | 2048 ×2 | 3 | LOD0/LOD1/LOD2 | Box 組合碰撞 | ≤ 6 draw calls（建築 + 水車 + 窗燈） | procedural | not-required | integrated | PENDING | Stage 3 | 水車葉片實際接觸水面（溪流或引水渠），轉動方向與水流一致；窗燈使用 Emissive 貼圖（VFX-LGT-001）；煙囪位置提供煙霧掛點（VFX-SMK-001）；iPhone 目視驗收 |
| 17 | VFX-LGT-001 | 水車木屋窗燈與提燈 | 暖黃色窗燈與門口提燈（Emissive），增加生活感 | — | N/A | N/A | N/A | Emissive 遮罩併入 BLD-MIL-001 貼圖 | 1 | N/A | N/A | 0 額外 draw call、0 額外即時光源 | claude-shader | not-required | integrated | PENDING | Stage 3 | 窗燈為暖黃色、日間不過曝（Bloom 只產生輕微光暈）；不使用額外即時光源 |
| 18 | VFX-SMK-001 | 水車木屋煙囪煙霧 | 多支煙囪的緩慢上升煙霧 | 上升高度 4–8 m | N/A | 煙囪口 | 200 | 煙霧 Flipbook 512 | 1 | 40 m 外降低粒子數，80 m 外停用 | 無 | 每支煙囪 ≤ 30 粒子；全部 ≤ 1 draw call | claude-shader | not-required | integrated | PENDING | Stage 3 | 柔和半透明、隨全域風向飄移、無明顯粒子跳出；不遮擋主要構圖 |
| 19 | ENV-TRE-001 | 巨型古樹 | 森林中央視覺焦點 | 高 25–30 m，樹幹直徑 4 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 樹幹底部中心 | 30000 | 樹皮 2048 / 葉片 2048 | 2 | LOD0/LOD1/LOD2/Impostor | 樹幹與主根膠囊組 | — | tripo | not-required | planned | PENDING | Stage 3 | 樹根外露、苔面與 REF-001 前景巨樹一致；LOD/Impostor 切換無明顯跳動 |
| 20 | ENV-FNC-001 | 木樁繩索圍欄 | 溪流沿岸局部圍欄：老舊木樁 + 自然下垂粗繩 | 木樁高 1.0–1.2 m，間距 2–3 m | N/A | 木樁底部中心 | 500 | 木材 1024 共用 + 繩索 512 | 2 | LOD0/LOD1，60 m 剔除 | 木樁膠囊（繩索無碰撞） | 木樁與繩索各 1 組 Thin Instances，合計 ≤ 2 draw calls | procedural | not-required | integrated | PENDING | Stage 3 | 繩索為懸鏈線下垂、隨路徑程序化生成；木樁風化有裂紋；只在部分岸段出現，不連續包圍溪流 |
| 21 | ENV-BNR-001 | 星紋旗幟與木旗桿 | 橋頭與道路旁的原創奇幻紋章旗（藍底星紋），自然風動 | 旗面 0.8 × 1.6 m，旗桿高 4 m | 旗面朝 +Z | 旗桿底部中心 | 600 | 紋章 512（原創 SVG 轉貼圖）+ 木材共用 | 2 | LOD0/LOD1（30 m 後停用風動） | 旗桿膠囊 | 全部旗幟 ≤ 2 draw calls | procedural | not-required | integrated | PENDING | Stage 3 | 紋章為原創設計（不得使用既有品牌/作品紋章）；風動由頂點 Shader 驅動，擺幅自然、無穿模、與全域風向一致；全部旗幟以 Instances 繪製 |
| 22 | REN-GOD-001 | 林間陽光光束 | 樹冠間柔和光束（god rays），不使用全場景體積光 | 單束長 8–20 m | N/A | N/A | N/A | 漸層遮罩 256 | 1 | 依視角與距離淡出 | N/A | 全部光束 ≤ 1 draw call、≤ 12 面片；禁用全螢幕體積光 | claude-shader | not-required | integrated | PENDING | Stage 3 | 以少量手動擺放的加成光束面片（深度淡化 + 視角淡化）實作；畫面亮度不過曝（光束區域峰值亮度 ≤ 0.9）；繞行 360° 時無面片邊緣破綻；iPhone 開關前後 Frame Time 增加 ≤ 1 ms |
| 23 | ENV-CST-001 | 遠景白灰色多尖塔奇幻城堡 | 東北遠方高崖頂地標（不可抵達、不計入可探索範圍）：白灰石牆、多座尖塔、藍灰尖頂 | 約 200 × 150 × 高 120 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 地基中心 | 30000 | 2048 Atlas | 1 | 單一遠景 LOD（另附更低階 8k） | 無 | — | procedural | not-required | integrated | PENDING | Stage 3 | 從出生區道路與石橋前視點皆可見；剪影符合 REF-001；空氣透視混合 20–30% 天空色；無碰撞、不投射即時陰影 |
| 24 | ENV-MTN-001 | 遠景淡雪山脈與峭壁 | 城堡後方淡雪山脈與城堡下方高崖（不可抵達、不計入可探索範圍） | 數公里 | N/A | N/A | 20000 | 1024–2048 + 空氣透視漸層 | 1 | 遠景專用 | 無 | — | procedural | not-required | planned | PENDING | Stage 3 | 偏藍低對比、山頂淡雪；與天空交界無硬邊；無碰撞 |
| 25 | ENV-WFL-001 | 遠景高崖大型瀑布 | 城堡下方高崖落下的大瀑布與水霧（不可抵達、不計入可探索範圍） | 落差約 80–120 m（遠景） | N/A | 瀑布頂部中心 | 2000 | 流動貼圖 512–1024 + 水霧面片 | 2 | 遠景單一 LOD | 無 | ≤ 3 draw calls；水霧面片 ≤ 8 | claude-shader | not-required | integrated | PENDING | Stage 3 | 從石橋前視點可見且呈現流動感；捲動 UV + 噪聲，不做物理模擬；底部水霧柔和不過曝 |
| 26 | CHR-HM-001 | 男主角 | 玩家角色 | 身高 1.80 m | glTF +Z | 雙腳中間地面 | 40000 | 2048 ×3–4 | 4 | LOD0/LOD1(15k)/LOD2(5k) | 膠囊 (r 0.35, h 1.8) | — | tripo | not-required | planned | PENDING | Stage 4 | 寫實比例約 7.5 頭身；材質方向依 ART_DIRECTION 7.11（粗布/皮革/拉絲鋼）；iPhone 目視驗收 |
| 27 | CHR-HF-001 | 女主角 | 玩家角色 | 身高 1.68 m | glTF +Z | 雙腳中間地面 | 40000 | 2048 ×3–4 | 4 | LOD0/LOD1(15k)/LOD2(5k) | 膠囊 (r 0.32, h 1.68) | — | tripo | not-required | planned | PENDING | Stage 4 | 寫實比例；需另行設計（REF-001 未包含女主角），設計稿經使用者確認後製作 |
| 28 | CHR-CPE-001 | 主角披風 | 鐵鏽紅連帽披風（磨損破邊、原創白色紋章），骨骼或頂點動畫 | 長 1.1 m | glTF +Z | 肩部掛點 | 3000 | 1024 | 1 | LOD0/LOD1 | 無 | — | tripo | not-required | planned | PENDING | Stage 4 | 顏色與磨損符合 REF-001；動態不穿透身體；紋章為原創 |
| 29 | WPN-SWD-001 | 初始單手劍 | 主角背負長劍（十字護手、劍首嵌藍寶石） | 長 1.0 m | 刀尖朝 +Y | 握把中心 | 5000 | 1024 | 1 | LOD0/LOD1 | 無（戰鬥階段另定） | — | tripo | not-required | planned | PENDING | Stage 4 | 造型方向符合 REF-001；背負與手持掛點正確 |
| 30 | CHR-NPC-001 | 場景 NPC（村民） | 增加世界生活感：沿固定路線行走/待機，無對話與任務系統 | 身高 1.65–1.80 m | glTF +Z | 雙腳中間地面 | 15000 | 1024–2048 | 2 | LOD0/LOD1(6k)/LOD2(2k) | 膠囊（玩家不可穿越） | 同時可見 ≤ 3 名；每名 ≤ 2 draw calls | tripo | not-required | planned | PENDING | Stage 5 | 寫實比例與服裝符合世界觀；沿路線循環行走與待機，5 m 視距無明顯滑步；不含對話、任務、AI 戰鬥；動畫來源需合法授權並登記 |
| 31 | ENV-RUI-001 | 古代遺跡 | 探索點綴（後續地圖） | 依設計 5–15 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 地面中心 | 25000 | 2048 | 2 | LOD0/LOD1/LOD2 | 簡化 Mesh | — | tripo | not-required | planned | PENDING | Stage 5+ | 後續地圖需求，屆時另訂 |
<!-- ASSET_TABLE:END -->
