# Stage 2 — 翡翠森林 Emerald Forest 技術決策紀錄

證據分級：程式邏輯／瀏覽器模擬（SwiftShader）／實際渲染（SwiftShader 截圖）／iPhone 實機（PENDING）／人工美術驗收（PENDING）。

## D-2.1 地形：離線烘焙 + 固定 Seed
- 150×150 m、257×257 高度格（0.586 m/格），Seed 20261210。`buildTerrain()` 為純函式，`scripts/bake-emerald.ts` 輸出 `emerald-heights.bin`（Float32）、`emerald-splat.png`、`emerald-plants.bin`、`emerald-world.json`（hash、SHA-256）。
- 原因：Splat 建置約 11 s，在 iPhone 上執行期計算不可接受；固定資料讓 CI、iPhone、截圖完全一致（F01 驗證重算一致）。
- 道路：主道路與支線以移動平均 + 坡度上限（主 10°、支 12°）整平，填挖方帶寬 `min(12, 1.5+|Δ|·4)`；溪流河床由地面推導並單調下降；Stage 3 場址（橋、水車、城堡視線）只預留平台，不建造。

## D-2.2 樹木：程序化枝幹骨架 + 掃描葉片卡片（不是圓錐／球體）
- Poly Haven 樹木為英雄級掃描（fir_tree_01 780 萬、pine_tree_01 1700 萬三角形），無法作為遊戲樹。改採 SpeedTree 式作法：程序化枝幹（樹皮 ambientCG CC0 掃描）＋ 由 ambientCG 單片葉掃描合成的枝葉卡（闊葉、橡樹、針葉、草），保留覆蓋率的 mip。
- 每物種 2 變體 × 3 LOD，thin instances，每 0.3 s 依距離與視錐重新分桶（真正的逐實例剔除）。
- 若人工驗收認為樹木品質不足，Tripo 需求清單見最終報告 O 節（不擅自消耗額度）。

## D-2.3 地表：4 層 Splat MaterialPlugin
- 9 個取樣器（splat + 4 albedo + 4 normal），不用逐層 ORM（取樣器預算），roughness 0.93。
- 遠景格線：第二次取樣（旋轉、×0.27）依距離混合 + 巨觀噪聲 0.2；岩石三平面投影。

## D-2.3b 岩石：Poly Haven CC0 掃描，離線減面
- rock_moss_set_01／02（苔蘚岩，pine_forest 系列）、boulder_01、tree_stump_01。連通元件拆件、底部為樞軸、pymeshlab 保留 UV 的 QEM 減面為 LOD0／1／2（約 100%／28%／7%），KTX2 UASTC。
- 擺放：`scatterRocks()` 純函式；底部放在足跡最低點再下沉 12%（V-06 驗證不浮空、不在道路／溪流保留區／場址）。

## D-2.4 天空：純天空 HDRI 與 Lab HDRI 分離
- Stage 1.1 郊區 HDRI 不作正式天空。正式地圖使用 Poly Haven `kloofendal_48d_partly_cloudy_puresky`（同地點、同太陽方位、無地面）作 IBL 與背景，太陽方向一致。
- 遠景：3 km 環形地形（丘陵 → 山脈 → 東北雪山，城堡方位留鞍部），頂點色 + EXP2 霧形成大氣透視，360° 無單一角度背板。

## D-2.5 效能
- Draw calls 以 物種×變體×LOD 為上限，不隨樹木數增加；地被只在相機半徑內實例化並在邊緣縮放淡出（無跳出）。
- 風：頂點 MaterialPlugin，權重為高度平方（樹幹基部不動），35–70 m 漸弱。
- 記憶體：`memoryAudit()` 分類（壓縮貼圖、未壓縮、環境、陰影 RT、後製 RT、framebuffer+MSAA、幾何、CPU、其他）並檢查重複計算；全部為 Estimated。

## D-2.6 自由探索
- ArcRotate：單指旋轉、雙指縮放（Babylon 內建觸控）；小地圖點擊移動（`forestGoto`）；鏡頭每幀不低於地形 0.6 m；「回到預設視角」。
- 森林自測：路線 9 區（石板路、密林、疏林、空地、丘陵、岩石、溪床、支線、全景），每區 FPS／1% Low／DC／三角形／可見樹木與 LOD／貼圖格式；快速約 5 分、長時間約 15 分。
