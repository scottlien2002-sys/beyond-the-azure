# ASSET_MANIFEST — 資產清單

- **唯一資料來源**：`public/assets/manifest.json`。下方表格由 `npm run validate:assets` 自動產生，請勿手動修改表格。
- 驗證規則（`src/assets/assetManifest.ts`）：ID 格式、必填欄位、授權未驗證不得整合、禁止商業用途之資產一律拒絕、未整合不得標示美術 PASS。
- 朝向/Pivot 規範見 RENDERING_SPEC.md §1.1。授權細節見 ASSET_LICENSES.md。

製作方式：`tripo` = 使用者以 Tripo AI 製作；`licensed` = 合法授權現成資產；`procedural` / `claude-shader` = Claude 以程式產生。

<!-- ASSET_TABLE:BEGIN -->
| 優先 | Asset ID | 名稱 | 用途 | 尺寸 | 朝向 | Pivot | 面數預算 | 貼圖 | 材質數 | LOD | 碰撞 | 製作方式 | 授權狀態 | 交付 | 美術驗收 | 首次需要 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | HDR-SKY-001 | 晴朗午後天空 HDRI | 環境光照 IBL + 天空參考 | — | N/A | N/A | N/A | 2K EXR → 預過濾 .env 256 | 1 | N/A | N/A | licensed | pending | planned | PENDING | Stage 1 |
| 2 | TEX-TER-001 | 森林草地 PBR 地表 | 地表混合層：草地 | 平鋪 2×2 m | N/A | N/A | N/A | 2048 (BaseColor/Normal/ORM) → KTX2 | 1 | Mip | N/A | licensed | pending | planned | PENDING | Stage 1 |
| 3 | TEX-TER-002 | 森林泥土 PBR 地表 | 地表混合層：泥土/腐葉 | 平鋪 2×2 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | licensed | pending | planned | PENDING | Stage 1 |
| 4 | TEX-TER-003 | 岩壁/碎石 PBR 地表 | 地表混合層：陡坡岩面 | 平鋪 4×4 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | licensed | pending | planned | PENDING | Stage 1 |
| 5 | TEX-TER-004 | 林間步道 PBR 地表 | 地表混合層：自然道路 | 平鋪 2×2 m | N/A | N/A | N/A | 2048 → KTX2 | 1 | Mip | N/A | licensed | pending | planned | PENDING | Stage 1 |
| 6 | TEX-MOS-001 | 青苔細節貼圖 | 石橋/岩石/樹根青苔覆蓋層 | 平鋪 1×1 m | N/A | N/A | N/A | 1024 → KTX2 | 1 | Mip | N/A | licensed | pending | planned | PENDING | Stage 2 |
| 7 | VEG-TRE-001 | 森林闊葉樹 A | 主要森林樹種 | 高 14–18 m | glTF +Z | 樹幹底部中心 | 12000 | 樹皮 2048 / 葉片 Atlas 2048 | 2 | LOD0/LOD1(4k)/LOD2(800)/Impostor | 樹幹膠囊 | licensed | pending | planned | PENDING | Stage 2 |
| 8 | VEG-TRE-002 | 森林針葉/混合樹 B | 森林層次變化 | 高 16–22 m | glTF +Z | 樹幹底部中心 | 10000 | 2048 Atlas | 2 | LOD0/LOD1/LOD2/Impostor | 樹幹膠囊 | licensed | pending | planned | PENDING | Stage 2 |
| 9 | ENV-RCK-001 | 自然岩石組（5–8 種） | 岩石群、溪岸、坡地 | 0.5–4 m | glTF +Z | 底部中心 | 5000 | 2048 共用 Atlas | 1 | LOD0/LOD1/LOD2 | 簡化凸包 | licensed | pending | planned | PENDING | Stage 2 |
| 10 | VEG-GRS-001 | 草叢（3–4 種） | 地面草地覆蓋 Thin Instances | 高 0.2–0.6 m | N/A | 底部中心 | 120 | 1024 Atlas (Alpha Cutout) | 1 | 距離剔除 25–40 m | 無 | licensed | pending | planned | PENDING | Stage 2 |
| 11 | VEG-FRN-001 | 蕨類（2–3 種） | 林下植被 | 0.4–1.2 m | N/A | 底部中心 | 600 | 1024 Atlas | 1 | LOD0/LOD1，40 m 剔除 | 無 | licensed | pending | planned | PENDING | Stage 2 |
| 12 | VEG-BSH-001 | 灌木（2–3 種） | 林緣與道路兩側 | 0.8–2 m | N/A | 底部中心 | 2000 | 1024 Atlas | 1 | LOD0/LOD1/Impostor | 無（可選簡化碰撞） | licensed | pending | planned | PENDING | Stage 2 |
| 13 | VEG-FLW-001 | 野花（3–5 種） | 花草點綴 | 0.1–0.5 m | N/A | 底部中心 | 300 | 1024 Atlas | 1 | 30 m 剔除 | 無 | licensed | pending | planned | PENDING | Stage 2 |
| 14 | BLD-BRG-001 | 古老拱形石橋 | 跨溪主要地標 | 長 14 × 寬 4 × 高 5 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 橋面中心點，Y=橋底 | 25000 | 2048 + 青苔細節共用 | 2 | LOD0/LOD1(8k)/LOD2(2k) | 簡化 Mesh 碰撞（橋面+護欄） | tripo | not-required | planned | PENDING | Stage 3 |
| 15 | BLD-MIL-001 | 中世紀奇幻水車木屋 | 溪邊地標建築；水車為獨立節點可旋轉 | 10 × 8 × 高 9 m（水車直徑 5 m） | glTF +Z 前方 (Babylon 匯入後自動轉換) | 建築地面中心；水車軸心另設 Pivot | 40000 | 2048 ×2 | 3 | LOD0/LOD1/LOD2 | Box 組合碰撞 | tripo | not-required | planned | PENDING | Stage 3 |
| 16 | ENV-TRE-001 | 巨型古樹 | 森林中央視覺焦點 | 高 25–30 m，樹幹直徑 4 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 樹幹底部中心 | 30000 | 樹皮 2048 / 葉片 2048 | 2 | LOD0/LOD1/LOD2/Impostor | 樹幹與主根膠囊組 | tripo | not-required | planned | PENDING | Stage 3 |
| 17 | ENV-CST-001 | 遠景大型城堡 | 遠方地平線地標（不可抵達） | 約 200 × 150 × 高 120 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 地基中心 | 30000 | 2048 Atlas | 1 | 單一遠景 LOD（另附更低階 8k） | 無 | tripo | not-required | planned | PENDING | Stage 3 |
| 18 | ENV-MTN-001 | 遠景山脈與峭壁 | 遠景天際線 | 數公里 | N/A | N/A | 20000 | 1024–2048 + 空氣透視漸層 | 1 | 遠景專用 | 無 | procedural | not-required | planned | PENDING | Stage 3 |
| 19 | CHR-HM-001 | 男主角 | 玩家角色 | 身高 1.80 m | glTF +Z | 雙腳中間地面 | 40000 | 2048 ×3–4 | 4 | LOD0/LOD1(15k)/LOD2(5k) | 膠囊 (r 0.35, h 1.8) | tripo | not-required | planned | PENDING | Stage 4 |
| 20 | CHR-HF-001 | 女主角 | 玩家角色 | 身高 1.68 m | glTF +Z | 雙腳中間地面 | 40000 | 2048 ×3–4 | 4 | LOD0/LOD1(15k)/LOD2(5k) | 膠囊 (r 0.32, h 1.68) | tripo | not-required | planned | PENDING | Stage 4 |
| 21 | CHR-CPE-001 | 主角披風 | 可動布料披風（骨骼或頂點動畫） | 長 1.1 m | glTF +Z | 肩部掛點 | 3000 | 1024 | 1 | LOD0/LOD1 | 無 | tripo | not-required | planned | PENDING | Stage 4 |
| 22 | WPN-SWD-001 | 初始單手劍 | 主角武器 | 長 1.0 m | 刀尖朝 +Y | 握把中心 | 5000 | 1024 | 1 | LOD0/LOD1 | 無（戰鬥階段另定） | tripo | not-required | planned | PENDING | Stage 4 |
| 23 | ENV-RUI-001 | 古代遺跡 | 探索點綴（後續地圖） | 依設計 5–15 m | glTF +Z 前方 (Babylon 匯入後自動轉換) | 地面中心 | 25000 | 2048 | 2 | LOD0/LOD1/LOD2 | 簡化 Mesh | tripo | not-required | planned | PENDING | Stage 5+ |
<!-- ASSET_TABLE:END -->
