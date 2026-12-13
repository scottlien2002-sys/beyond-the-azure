# ASSET_LICENSES — 授權管理

## 1. 規則

1. 不得使用來源不明或授權不明的資產。
2. 每個外部資產必須記錄：來源網址、作者、授權條款、商業使用限制、修改權限、是否需署名。
3. 記錄同時寫入 `public/assets/manifest.json` 的 `license` 欄位（機器驗證）與下方登記表（人工閱讀）。
4. 授權狀態未達 `verified` 的資產，驗證腳本禁止標記為 `integrated`。
5. 不得在確認資產需求前要求使用者購買任何付費素材。

## 2. 授權接受標準

| 授權 | 可用 | 條件 |
|---|---|---|
| CC0 / Public Domain | ✅ | 仍記錄來源 |
| CC-BY 4.0 | ✅ | 必須在遊戲 Credits 署名 |
| 商業可用之免版稅授權（使用者購買） | ✅ | 保存授權證明，不得把原始檔公開再散布 |
| CC-BY-SA | ⚠ | 需使用者同意（衍生物需同授權） |
| CC-BY-NC / 任何「非商業」 | ❌ | 拒絕 |
| CC-BY-ND / 禁止修改 | ❌ | 拒絕（需調整材質/LOD） |
| 授權不明、遊戲拆包、網路轉貼 | ❌ | 拒絕 |

## 3. Tripo AI 資產

Tripo 產出物的商業使用權依使用者的 Tripo 帳號方案與當時服務條款而定。每批交付時需記錄：生成日期、帳號方案、條款版本/網址、提示詞或參考圖。**狀態：PENDING（待使用者確認方案條款）。**

## 4. 候選來源（尚未選定任何具體檔案）

- Poly Haven（polyhaven.com）— HDRI、PBR 材質、掃描模型，標示 CC0。
- ambientCG（ambientcg.com）— PBR 材質，標示 CC0。
選定具體檔案時，以該檔案頁面當下標示之授權為準並登記。

## 5. Stage 1.1 Rendering Lab 外部資產（測試場用，自動產生）

來源：`public/assets/lab/lab-assets.json`（CI 透過 Poly Haven 公開 API 下載並驗證 MD5；原始 API 資訊存於 `reports/assets/polyhaven/`）。這些是**測試場資產**，不等於 31 項正式資產已交付；`candidateFor` 欄記錄可能轉為哪一項正式資產。Poly Haven 資產為 CC0，不需署名；API 使用依其 API Terms，於此致謝：Powered by Poly Haven。

<!-- LAB_ASSETS:BEGIN -->
| Lab ID | 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始解析度 | 遊戲使用解析度 | 轉檔方式 | 檔案 | GPU 記憶體估算 | 下載日 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| LAB-HDR-001 | [Kloofendal 48d Partly Cloudy](https://polyhaven.com/a/kloofendal_48d_partly_cloudy) | Greg Zaal（All） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 最高 16384×8192（Poly Haven 原始）；下載 2k .hdr（2048×1024 equirect，Radiance RGBE） | IBL：cube 256/面（預過濾 mip 鏈 + 球諧）；背景：cube 512/面 | Babylon.js 9.38.1 HDRCubeTexture → EnvironmentTextureTools.CreateEnvTextureAsync (PNG RGBD)；Chromium 153.0.8010.12 (SwiftShader) | ibl: .env 256² 1130 KB<br>bg: .env 512² 4214 KB | ibl 2.0–4.0 MB；bg 8.0–16.0 MB | 2026-12-08 |
| LAB-TEX-ROCK | [Rock Face 03](https://polyhaven.com/a/rock_face_03) | Dario Barresi（Photography）、Rico Cilliers（Processing） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 最高 16384×16384（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | 未轉檔（直接使用 Poly Haven 1k JPG/PNG；KTX2/ASTC 留待後續階段） | albedo: jpg 1024×1024 905 KB md5 e4c34abb；KTX2 1024×1024 11 mips 1207 KB sha256 0e617cf8<br>normal: jpg 1024×1024 1120 KB md5 cbd30858；KTX2 1024×1024 11 mips 1295 KB sha256 5ceefd35<br>orm: jpg 1024×1024 775 KB md5 351c58da；KTX2 1024×1024 11 mips 1126 KB sha256 2e438f87 | 16.0 MB（RGBA8+mips） | 2026-12-08 |
| LAB-TEX-WOOD | [Wood Planks](https://polyhaven.com/a/wood_planks) | Amal Kumar（All） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 最高 8192×8192（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | 未轉檔（直接使用 Poly Haven 1k JPG/PNG；KTX2/ASTC 留待後續階段） | albedo: jpg 1024×1024 595 KB md5 922505c3；KTX2 1024×1024 11 mips 1029 KB sha256 95b014cd<br>normal: jpg 1024×1024 637 KB md5 98d23131；KTX2 1024×1024 11 mips 1033 KB sha256 feaeb5df<br>orm: jpg 1024×1024 375 KB md5 71881487；KTX2 1024×1024 11 mips 477 KB sha256 867031f2 | 16.0 MB（RGBA8+mips） | 2026-12-08 |
| LAB-TEX-MOSS | [Rock Wall 05](https://polyhaven.com/a/rock_wall_05) | Dario Barresi（Processing ）、Charlotte Baglioni（Photography） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 最高 8192×8192（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | 未轉檔（直接使用 Poly Haven 1k JPG/PNG；KTX2/ASTC 留待後續階段） | albedo: jpg 1024×1024 840 KB md5 0688cec9；KTX2 1024×1024 11 mips 1190 KB sha256 f6c29d2f<br>normal: jpg 1024×1024 1201 KB md5 c3bc2057；KTX2 1024×1024 11 mips 1309 KB sha256 92439f44<br>orm: jpg 1024×1024 761 KB md5 cc64fc88；KTX2 1024×1024 11 mips 1086 KB sha256 10fef9eb | 16.0 MB（RGBA8+mips） | 2026-12-08 |
<!-- LAB_ASSETS:END -->

## 6. 登記表

| Asset ID | 檔案 | 來源網址 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 驗證日期 | 狀態 |
|---|---|---|---|---|---|---|---|---|---|
| （尚無外部資產） | | | | | | | | | |

## Stage 1.1-R1 KTX2 工具鏈

<!-- KTX2_TOOLCHAIN:BEGIN -->
| 元件 | 版本 | 授權 | 用途 | 來源 | 檔案（SHA-256 前 12 碼） |
|---|---|---|---|---|---|
| toktx (Khronos KTX-Software)（KTX-Software 編碼器，僅建置時使用，不隨遊戲發佈） | toktx v4.3.0~28 | Apache-2.0（[條款](https://github.com/KhronosGroup/KTX-Software/blob/main/LICENSE.md)） | 9 張 PBR 貼圖 → KTX2 Basis UASTC | GitHub release asset KTX-Software-4.3.2-Linux-x86_64.deb | fa0670f157b7 |
| Babylon.js KTX2 decoder + transcoders（自架，隨遊戲發佈） | 9.38.1 | Apache-2.0 (Babylon.js, incl. KTX2 decoder and Basis Universal transcoders); zstddec: BSD-3-Clause (Zstandard)（[條款](https://github.com/BabylonJS/Babylon.js/blob/master/license.md)） | 執行期 KTX2 解碼、UASTC→ASTC/BC7/ETC2/RGBA 轉碼 | https://cdn.babylonjs.com/v9.38.1/babylon.ktx2Decoder.js<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_astc.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_bc7.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_rgba8_unorm_v2.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_rgba8_srgb_v2.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_r8_unorm.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/uastc_rg8_unorm.wasm<br>https://cdn.babylonjs.com/ktx2Transcoders/1/msc_basis_transcoder.js<br>https://cdn.babylonjs.com/ktx2Transcoders/1/msc_basis_transcoder.wasm<br>https://cdn.babylonjs.com/zstddec.wasm | babylon.ktx2Decoder.js 327c43a0c07b<br>uastc_astc.wasm 6846c972b4a5<br>uastc_bc7.wasm be442ab8c0cb<br>uastc_rgba8_unorm_v2.wasm b7470b26a847<br>uastc_rgba8_srgb_v2.wasm 1f4d2e8bfef4<br>uastc_r8_unorm.wasm 0467c98b150a<br>uastc_rg8_unorm.wasm fb45a2c103c5<br>msc_basis_transcoder.js b8906bae7e55<br>msc_basis_transcoder.wasm 29becbf0eef2<br>zstddec.wasm 67d12d34f82e |
<!-- KTX2_TOOLCHAIN:END -->

## Stage 1.2 Shadow Lab

未新增任何外部素材。葉片遮罩（`shadowlab:leafmask`）與 8×8 鏤空板（`shadowlab:holes`）於執行時以 Canvas 程序繪製，原創、無授權限制；僅供陰影測試，不是正式森林資產。

## 6. Stage 1.4 正式地表材質（自動產生）

來源：`public/assets/ground/ground-assets.json`（CI 透過 Poly Haven 公開 API 下載、MD5 驗證、KTX2 UASTC 編碼；選擇過程存於 `reports/stage1-4/asset-selection.json`）。Stage 1.6 自然環境展示共用同一組貼圖。全部 CC0：可商用、可修改、不需署名。

<!-- GROUND_ASSETS:BEGIN -->
| ID | 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 真實尺寸 | 原始解析度 | 遊戲使用解析度 | 檔案 | 下載日 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| GRD-GRASS | [Leafy Grass](https://polyhaven.com/a/leafy_grass) | Charlotte Baglioni（All） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 2.00×2.00 m | 最高 8192×8192（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | albedo: jpg 1024×1024 1167 KB md5 0dbc071e；KTX2 11 mips 1292 KB sha256 67a574c2<br>normal: jpg 1024×1024 1432 KB md5 8279e096；KTX2 11 mips 1273 KB sha256 b93e6c55<br>orm: jpg 1024×1024 986 KB md5 44fb4e40；KTX2 11 mips 1173 KB sha256 ce8af8f6 | 2026-12-08 |
| GRD-DIRT | [Forest Ground 04](https://polyhaven.com/a/forest_ground_04) | Rob Tuytel（Photography, Processing）、Rico Cilliers（Minor adjustment） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 3.15×3.15 m | 最高 8192×8192（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | albedo: jpg 1024×1024 1088 KB md5 6ad9df4d；KTX2 11 mips 1219 KB sha256 2db43c70<br>normal: jpg 1024×1024 1296 KB md5 a010a080；KTX2 11 mips 1294 KB sha256 5400027f<br>orm: jpg 1024×1024 862 KB md5 3fbb079d；KTX2 11 mips 1170 KB sha256 ff939383 | 2026-12-08 |
| GRD-ROCK | [Rock Face 03](https://polyhaven.com/a/rock_face_03) | Dario Barresi（Photography）、Rico Cilliers（Processing） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 2.70×2.70 m | 最高 16384×16384（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | albedo: jpg 1024×1024 905 KB md5 e4c34abb；KTX2 11 mips 1207 KB sha256 0e617cf8<br>normal: jpg 1024×1024 1120 KB md5 cbd30858；KTX2 11 mips 1295 KB sha256 5ceefd35<br>orm: jpg 1024×1024 775 KB md5 351c58da；KTX2 11 mips 1126 KB sha256 2e438f87 | 2026-12-08 |
| GRD-MOSS | [Mossy Rock](https://polyhaven.com/a/mossy_rock) | Rob Tuytel（All） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 3.00×3.00 m | 最高 8192×8192（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | albedo: jpg 1024×1024 1098 KB md5 a57fbbf5；KTX2 11 mips 1294 KB sha256 e9f43ad8<br>normal: jpg 1024×1024 972 KB md5 59370f9b；KTX2 11 mips 1257 KB sha256 2a3d7028<br>orm: jpg 1024×1024 905 KB md5 aa606bf7；KTX2 11 mips 1176 KB sha256 0d53691e | 2026-12-08 |
| GRD-PATH | [Grey Stone Path](https://polyhaven.com/a/grey_stone_path) | Amal Kumar（All） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 1.80×1.80 m | 最高 16384×16384（Poly Haven 原始） | 1k：albedo 1024×1024、normal 1024×1024、orm 1024×1024 | albedo: jpg 1024×1024 820 KB md5 587730d9；KTX2 11 mips 1170 KB sha256 9149675f<br>normal: jpg 1024×1024 893 KB md5 8a25acc9；KTX2 11 mips 1197 KB sha256 b658d388<br>orm: jpg 1024×1024 763 KB md5 1bb04953；KTX2 11 mips 1115 KB sha256 2b5d967b | 2026-12-08 |
<!-- GROUND_ASSETS:END -->

## 7. Stage 2 翡翠森林資產（自動產生）

全部 CC0：可商用、可修改、不需署名；未購買任何素材、未使用 Tripo。

<!-- STAGE2_ASSETS:BEGIN -->
### 葉片卡、草卡與樹皮（ambientCG，CC0 1.0）

| 來源 ID | 用途 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始檔 | 原始 SHA-256 |
|---|---|---|---|---|---|---|---|---|
| [LeafSet024](https://ambientcg.com/view?id=LeafSet024) | 葉片卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | LeafSet024_2K-JPG.zip 14855 KB | 5e750c97b02717b9… |
| [LeafSet016](https://ambientcg.com/view?id=LeafSet016) | 葉片卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | LeafSet016_2K-JPG.zip 12492 KB | 70993c9ff7a002ec… |
| [LeafSet019](https://ambientcg.com/view?id=LeafSet019) | 葉片卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | LeafSet019_2K-JPG.zip 16145 KB | 3b2b26b9120fa29b… |
| [Foliage001](https://ambientcg.com/view?id=Foliage001) | 草卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Foliage001_1K-JPG.zip 3808 KB | 9d24074827b412ad… |
| [Foliage006](https://ambientcg.com/view?id=Foliage006) | 草卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Foliage006_1K-JPG.zip 2227 KB | e842382a2967cb3e… |
| [Foliage008](https://ambientcg.com/view?id=Foliage008) | 草卡 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Foliage008_1K-JPG.zip 2793 KB | 3feeee164be2ed6a… |
| [Bark014](https://ambientcg.com/view?id=Bark014) | 樹皮 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Bark014_1K-JPG.zip 8497 KB | c73728c32d6f0f36… |
| [Bark012](https://ambientcg.com/view?id=Bark012) | 樹皮 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Bark012_1K-JPG.zip 10094 KB | 6e26e4c24fe53cf5… |
| [Bark016](https://ambientcg.com/view?id=Bark016) | 樹皮 | ambientCG (Lennart Demes) | CC0 1.0（[條款](https://docs.ambientcg.com/license/)） | 允許 | 允許 | 不需要 | Bark016_1K-JPG.zip 9224 KB | 68dd19eb9308feed… |

| 衍生資產 | 解析度 | KTX2 | 備註 |
|---|---|---|---|
| 卡片 broadleaf | 1024×1024 | albedo 318 KB（11 mips）、normal 272 KB | alpha cutoff 0.45、覆蓋率 19%；由單片葉掃描合成（腳本 fetch-foliage.py，固定 seed） |
| 卡片 oak | 1024×1024 | albedo 387 KB（11 mips）、normal 330 KB | alpha cutoff 0.45、覆蓋率 24%；由單片葉掃描合成（腳本 fetch-foliage.py，固定 seed） |
| 卡片 conifer | 1024×1024 | albedo 677 KB（11 mips）、normal 621 KB | alpha cutoff 0.5、覆蓋率 42%；由單片葉掃描合成（腳本 fetch-foliage.py，固定 seed） |
| 卡片 grass | 1024×512 | albedo 394 KB（11 mips）、normal 277 KB | alpha cutoff 0.4、覆蓋率 34%；由單片葉掃描合成（腳本 fetch-foliage.py，固定 seed） |
| 樹皮 Bark014 | 1024×1024 | albedo 1287 KB、normal 1249 KB、roughness 1054 KB | 平鋪 |
| 樹皮 Bark012 | 1024×1024 | albedo 1282 KB、normal 1277 KB、roughness 1028 KB | 平鋪 |
| 樹皮 Bark016 | 1024×1024 | albedo 1303 KB、normal 1280 KB、roughness 1024 KB | 平鋪 |

### 岩石與樹樁（Poly Haven 掃描，CC0 1.0）

| 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始三角形 | 拆件 | LOD0／1／2 三角形（每件） | 貼圖 | 原始 glTF |
|---|---|---|---|---|---|---|---|---|---|---|
| [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01) | Kless Gyzen | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 63,127 | 6 | 2400/600/144；2400/600/204；2400/600/144；2400/600/144；1600/400/96；1600/400/96 | 1k：albedo 826 KB、normal 829 KB、orm 509 KB | rock_moss_set_01_1k.gltf c36675aca9c6<br>textures/rock_moss_set_01_nor_gl_1k.jpg eb4aad3f207f<br>rock_moss_set_01.bin de8360e61758<br>textures/rock_moss_set_01_rough_1k.jpg 4d6ec46623ab<br>textures/rock_moss_set_01_diff_1k.jpg 40cea65d8aa4 |
| [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) | Kless Gyzen | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 57,647 | 7 | 1600/400/96；1600/400/96；1600/400/96；1600/400/96；1600/400/96；1599/399/95；1600/400/96 | 1k：albedo 950 KB、normal 976 KB、orm 670 KB | rock_moss_set_02_1k.gltf c3b992a7622e<br>textures/rock_moss_set_02_nor_gl_1k.jpg dd2503789089<br>textures/rock_moss_set_02_diff_1k.jpg 91dd2cc77d51<br>textures/rock_moss_set_02_rough_1k.jpg 12252219a98a<br>rock_moss_set_02.bin 2df9d8eaaca4 |
| [Boulder 01](https://polyhaven.com/a/boulder_01) | Rico Cilliers | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 66,122 | 1 | 1600/400/96 | 1k：albedo 1272 KB、normal 1272 KB、orm 911 KB | boulder_01_1k.gltf 51487934db89<br>textures/boulder_01_arm_1k.jpg c57187c5746b<br>textures/boulder_01_diff_1k.jpg c38f0e918f6d<br>boulder_01.bin 7f5b06503d62<br>textures/boulder_01_nor_gl_1k.jpg 0810cf6e89d8 |
| [Tree Stump 01](https://polyhaven.com/a/tree_stump_01) | Rob Tuytel | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 41,046 | 1 | 1599/400/96 | 1k：albedo 1250 KB、normal 1267 KB、orm 922 KB | tree_stump_01_1k.gltf 9c66ba87d693<br>tree_stump_01.bin b4d9ca70b3c9<br>textures/tree_stump_01_diff_1k.jpg 781ebe420ac4<br>textures/tree_stump_01_nor_gl_1k.jpg 425117514b03<br>textures/tree_stump_01_arm_1k.jpg d845cd6ab452 |

### 正式天空（Poly Haven，CC0 1.0）

| 資產 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 原始檔 | 衍生 |
|---|---|---|---|---|---|---|---|
| [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | Greg Zaal（Original）、Jarod Guest（Sky edits） | CC0 1.0（[條款](https://polyhaven.com/license)） | 允許 | 允許 | 不需要 | 2k HDR 5324 KB md5 2eba3a4d、sha256 5244534e9cf5 | ibl 256 775 KB、bg 512 2681 KB |

### 世界資料（原創，程序生成）

地形高度、材質權重、植被分佈與遠景地形全部由本專案程式以固定 Seed 20261210 生成（terrain hash e6cc0ca8），無外部授權限制。樹木枝幹為程序幾何，非外部模型。
<!-- STAGE2_ASSETS:END -->

## Stage 4 角色與裝備（使用者提供）

| 資產 | 原始檔（assets-source/，不部署） | SHA-256（前 8 碼） | 來源 | 授權 |
|---|---|---|---|---|
| CHR-001 冒險者（靜態母模型） | characters/CHR-001_Adventurer_MASTER.glb | 9846dc01 | 使用者提供（Tripo 生成） | **待使用者確認**；本專案未自行宣稱 |
| CHR-001 冒險者（骨架版） | characters/CHR-001_Adventurer_RIG.glb | 7b878a78 | 同上 | 同上 |
| EQP-001 星辰披風 | equipment/EQP-001_Star_Cape_MASTER.glb | b6645ba3 | 同上 | 同上 |
| WPN-001 蒼穹長劍 | weapons/WPN-001_Azure_Sword_MASTER.glb | 51b854f2 | 同上 | 同上 |
| WPN-002 蒼穹劍鞘 | weapons/WPN-002_Azure_Scabbard_MASTER.glb | 05bfcffb | 同上 | 同上 |

- 正式遊戲使用的是由上述原始檔經本專案管線（`tools/asset-pipeline/`）產生的衍生檔：減面網格、重新烘焙的貼圖、重建的披風網格。
- Stage 4 沒有購買任何素材、沒有使用 Tripo 額度、沒有呼叫付費生成服務。
- 奔跑、待機、橫移、後退、轉向、拔劍、收劍動畫為本專案程式產生（原創）；行走使用骨架檔內附的 walk.001。
