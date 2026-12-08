# RENDERING_SPEC — Babylon.js 9.x 渲染技術方案（iPhone Safari WebGL2）

> 相容性欄位說明：**已知** = 依 WebGL2 / Safari 公開規格可確定；**待實測** = 必須在使用者 iPhone 上量測後才能定案。本文件不含任何未經實測的效能數據。
> Stage 0 環境無法安裝 Babylon.js，以下 API 名稱以 Babylon.js 現行 API 為準，Stage 1 安裝後逐項確認。

## 0. 品質分級（Quality Tier）

所有高成本功能必須掛在分級之下，不得全部同時開啟。

| Tier | 適用 | 說明 |
|---|---|---|
| High | 新款 iPhone（實測後決定門檻） | 2 層陰影、MSAA 4×、適量 Bloom |
| Medium（預設） | iPhone 主要目標 | 1 層 PCF 陰影 + 遠處烘焙陰影、FXAA 或 MSAA 2× |
| Low | 發熱/降頻時自動降級 | 降低渲染解析度與植被密度距離，**不替換正式模型** |

## 1. 材質系統

| 項目 | 方案 | 相容性 |
|---|---|---|
| PBR Metallic Roughness | `PBRMaterial`（glTF 載入自動建立）；自訂地形/水/植被以 `MaterialPluginBase` 或 Node Material 擴充 | 已知 |
| Base Color | sRGB 貼圖 | 已知 |
| Normal Map | 切線空間、Linear、glTF 慣例（+Y） | 已知 |
| Roughness / Metallic / AO | 合併為 ORM 貼圖（R=AO, G=Roughness, B=Metallic），Linear | 已知 |
| Emissive | sRGB；僅用於燈籠、魔法等少數物件 | 已知 |
| 色彩空間 | 光照全程 Linear；sRGB 貼圖由 GPU 硬體解碼；輸出由 Image Processing 做 tone mapping 與 gamma | 已知 |
| 貼圖共用 | 植被/岩石使用 Atlas；相同材質實例共用；`scene.freezeMaterials()` 於靜態場景啟用（待驗證相容性） | 待實測 |

### 1.1 GLB/glTF 匯入規範

- 格式：`.glb`（單檔）。單位公尺、glTF Y-up、角色與建築面向 +Z。
- Pivot：角色/樹/岩石在底部中心；建築在地面中心；可動部件（水車輪）為獨立節點並將 Pivot 放在轉軸。
- 已套用（apply）所有縮放/旋轉；不含相機、燈光、未使用材質。
- 面數、貼圖、材質數不得超過 ASSET_MANIFEST.md 預算。
- Tripo 模型以未壓縮 GLB 交付；Draco / Meshopt 幾何壓縮於整合時評估（Meshopt 解碼成本較低，為首選候選）。

### 1.2 KTX2 / Basis Universal

- Babylon 支援 KTX2（Basis 轉碼 WASM）。iPhone GPU 支援 **ASTC**，KTX2 可轉碼為 ASTC，大幅降低 GPU 記憶體（約為 RGBA8 的 1/4–1/8）。
- 轉檔工具（`toktx` / `basisu`）不可能在 iPhone 執行 → 規劃在 **GitHub Actions** 中自動轉檔，使用者只需上傳 PNG/JPG。
- 本機 headless 測試沒有 ASTC（軟體 GPU），iPhone 上是否回報 `WEBGL_compressed_texture_astc` 需實機確認 → **待實測**。

### 1.3 地表反重複（ART_DIRECTION §8-5）

地表不可呈現明顯貼圖重複。依成本由低到高組合，Stage 1 測試台逐項量測：
1. **雙尺度混合**：細節貼圖（1–3 m）＋大尺度變化貼圖（30–60 m 色調/粗糙度噪聲）。
2. **UV 旋轉/偏移**：依世界座標分區隨機旋轉細節貼圖，區塊交界以噪聲混合。
3. **混合遮罩打散**：石板路、泥土、草地交界使用高度混合（height blend）＋噪聲，避免直線交界。
4. **貼花（Decal）點綴**：落葉、苔斑、水漬等小量貼花打破規律（每畫面 ≤ 20，合併繪製）。
5. **隨機分塊取樣（stochastic / hex tiling）**：效果最好但每層取樣數 ×3，僅在 1–4 不足時對石板路/草地啟用，並記錄 Frame Time 成本。

驗收：iPhone 上以 10 m、30 m、俯視三種視距截圖，無可辨識的規律重複。

## 2. 光照系統

| 項目 | 方案 | 相容性 |
|---|---|---|
| 太陽光 | 單一 `DirectionalLight`，唯一陰影光源 | 已知 |
| 環境光 | HDRI → 預過濾 `.env`（Babylon 專用格式，含 specular mips）作為 `scene.environmentTexture` | 已知 |
| 補光 | IBL 為主；必要時一盞無陰影 `HemisphericLight` 低強度 | 已知 |
| 陰影過濾 | `ShadowGenerator` + PCF（WebGL2 支援） | 已知，成本待實測 |
| 柔和陰影 | PCSS 成本高，僅 High Tier 候選；預設 PCF | 待實測 |
| 遠近分級 | 方案 A：`CascadedShadowGenerator` 2 層；方案 B：單張 1024–2048 陰影圖跟隨玩家 + 遠處烘焙陰影。Stage 1 實測二選一 | 待實測 |
| 接觸陰影 | 資產烘焙 AO + 地形 AO 貼圖；樹底/石底加接觸陰影貼花（decal 或頂點色） | 已知 |
| 靜態烘焙 | 地形陰影/AO 可在建置時程序化烘焙到地形貼圖；建築使用資產自帶 AO。完整 lightmap 烘焙需外部工具，暫不採用 | 已知 |
| 曝光控制 | 固定曝光 + 有限範圍調整；陰影區由 IBL 補光避免死黑；高光由 tone mapping 壓縮避免過曝 | 已知 |

## 3. 後處理（`DefaultRenderingPipeline`）

| 效果 | 預設 | 備註 |
|---|---|---|
| Tone Mapping | 開 | ACES vs Khronos PBR Neutral 實機比較 |
| Exposure | 開 | 固定值，Stage 1 實機調校 |
| Color Grading | 開 | Color Curves 或 3D LUT（成本低） |
| Bloom | 適量 | 半解析度、閾值高，只讓天空/水面高光溢出 |
| 抗鋸齒 | MSAA（WebGL2 管線取樣）或 FXAA | 植被 Alpha Cutout 搭配 alpha-to-coverage 評估 |
| 距離霧 / 空氣透視 | 開 | Babylon 內建 `FOGMODE_EXP2` 起步；後續地形/遠景 Shader 加入高度霧與天空色混合 |
| SSAO | **預設關** | `SSAO2RenderingPipeline` 需額外深度/法線 pass，手機成本高；僅 High Tier 候選，必須實測 |
| HDR render target | 需 `EXT_color_buffer_half_float` | iPhone 支援度待實測，失敗時退回 LDR 管線 |

## 4. 植被系統

- **Thin Instances** 為主（單 draw call 繪製大量同 mesh），每種植被×LOD 一個 draw call。
- **分區（chunk）**：150 m 地圖切成 16 × 16 m 區塊，每區塊各自 thin instance buffer，以便 Frustum Culling 與距離剔除（Babylon 對整組 thin instance 只做一次包圍盒剔除，所以必須分區）。
- **LOD**：樹 LOD0 / LOD1 / LOD2 / Impostor（面片）；草、花依距離剔除（25–40 m）並在邊緣淡出（dithered fade）避免突然消失。
- **風動 Shader**：頂點位移（主幹擺動 + 枝葉高頻抖動），以頂點色/UV 遮罩控制強度；透過材質 Plugin 注入，保留 PBR。
- **分布**：Poisson Disk + 噪聲群落遮罩；依坡度、高度、與道路/水岸距離限制生長；巨樹周圍空地、溪邊蕨類較密。
- **Alpha**：一律 Alpha Test（Cutout），不使用 Alpha Blend；控制葉片面片重疊（overdraw 是手機主要殺手）。
- **反人工感（ART_DIRECTION §8-4）**：每個實例隨機縮放（±20%）、旋轉、色相/亮度微差（實例屬性）；每種植被至少 2–3 個變體；群落遮罩決定密度，禁止網格或固定間距；驗收時檢查 30 m 視距無可辨識重複圖樣。
- **層次（§8-3）**：前景高密度草花蕨（近處）、中景樹木與灌木、遠景樹海以山坡貼圖/面片呈現。

## 5. 水體系統

| 項目 | 方案 |
|---|---|
| 流動 | 兩層 Normal Map 沿 Flow Map 方向偏移，相位錯開避免重複 |
| Fresnel | Schlick Fresnel 混合反射與折射色 |
| 深淺色 | 地形已知 → 建置時烘焙「水深貼圖」，避免每幀額外深度 pass |
| 岸邊泡沫 | 依水深貼圖 + 噪聲在淺處顯示泡沫 |
| 瀑布（可抵達小瀑布、溪中小落差） | 獨立網格，UV 垂直捲動 + 噪聲、白水遮罩；落差處加少量水花粒子 |
| 水車引水渠 | 與溪流共用水體 Shader；水車葉片接觸處加小量白水與水花 |
| 水花粒子 | `ParticleSystem`（CPU，數量受限）或 `GPUParticleSystem`（WebGL2），實測後選擇 |
| 反射 | 使用環境 `.env` 立方體貼圖作為低成本反射。**不使用即時平面反射 / SSR 作為預設**；平面反射僅 High Tier 候選並需實測 |

## 6. 遠景系統

- 山脈：低面數程序化/簡化模型，Unlit 或簡化 PBR，顏色向天空混合（空氣透視）。
- 城堡：Tripo 模型製作「遠景專用 LOD」（≈8k–30k 面），單一材質 Atlas。
- 遠景物件：`isPickable = false`、無碰撞、無物理、不投射/不接收即時陰影、`freezeWorldMatrix()`。
- 天空：程序化天空 Shader 或 HDRI 天空盒 + 雲層（雙層捲動雲貼圖），Stage 1 比較。
- 相機遠平面依實測調整；遠景可用獨立渲染群組避免深度精度問題。
- 城堡：白灰色多尖塔（ENV-CST-001）；城堡後方淡雪山脈（ENV-MTN-001）。
- **遠景高崖大瀑布（ENV-WFL-001）**：少量網格 + 捲動流動貼圖 + 噪聲，底部 ≤ 8 張水霧面片；不做物理模擬、無碰撞、≤ 3 draw calls。
- 遠景城堡、山脈、大瀑布均不計入 150 × 150 m 可探索範圍。

## 6.1 環境點綴與氛圍效果（REF-001 新增需求）

| ID | 技術方案 | 預算 | 階段 |
|---|---|---|---|
| ENV-BNR-001 星紋旗幟 | 細分平面 + 頂點風動 Shader（沿旗桿遞增擺幅、共用全域風向/強度）；紋章為原創 SVG 轉貼圖；Instances | 全部 ≤ 2 draw calls；30 m 外停用風動 | Stage 3 |
| ENV-FNC-001 繩索圍欄 | 程序化：沿路徑放木樁，繩索以懸鏈線生成管狀網格；Thin Instances | ≤ 2 draw calls | Stage 3 |
| VFX-LGT-001 窗燈/提燈 | Emissive 遮罩併入建築貼圖；Bloom 只產生輕微光暈；不新增即時光源 | 0 額外 draw call、0 光源 | Stage 3 |
| VFX-SMK-001 煙囪煙 | 低數量 Flipbook 粒子，隨全域風向；距離降級 | 每煙囪 ≤ 30 粒子、全部 ≤ 1 draw call | Stage 3 |
| REN-GOD-001 林間光束 | 手動擺放的加成光束面片，深度淡化（避免硬切地面）＋視角淡化（側看/貼近時淡出）；顏色取太陽色；**禁用全螢幕體積光/raymarching**。Stage 1 先量測面片法與低解析度螢幕空間光束（後處理）兩案成本後定案 | ≤ 12 面片、≤ 1 draw call、Frame Time 增加 ≤ 1 ms、峰值亮度不過曝 | Stage 1 評估 / Stage 3 實作 |
| CHR-NPC-001 場景 NPC | GLB + 骨骼動畫（行走/待機），沿固定樣條路線；無 AI、對話、任務；超出 40 m 降低動畫更新頻率 | 同時可見 ≤ 3 名、每名 ≤ 2 draw calls | Stage 5 |

全域風場：旗幟、植被、煙霧共用同一組風向/強度 uniform，確保動態一致。

## 6.2 360° 畫面品質

鏡頭為第三人稱自由旋轉；渲染與場景組裝不得只針對 REF-001 單一角度最佳化。驗收時於每個重點區域做 8 方位（每 45°）截圖，任一方位不得出現空白、未完成或明顯低品質的區域。

## 7. 解析度與幀率控制

- `setHardwareScalingLevel(1 / min(devicePixelRatio, 2))`：iPhone DPR=3 時以 2× 渲染，Stage 1 實測調整。
- 後續加入動態解析度：依 GPU frame time 調整 scaling level。

## 8. Stage 1.1 實作紀錄（HDRI 環境光照與 PBR 材質基礎）

| 模組 | 檔案 | 重點 |
|---|---|---|
| 環境光照 | `src/lab/environmentLighting.ts` | `.env`（Babylon 預過濾格式）IBL 256²/面 + 獨立背景 512²/面；`scene.environmentIntensity` 控制 IBL、`texture.level` 控制背景（背景使用 BackgroundMaterial，不受 environmentIntensity 影響，兩者真正獨立）；Y 軸旋轉同步套用到兩張 cube 與太陽；無每幀重新生成 |
| 太陽對齊 | 同上 | 以 IBL 一階球諧的亮度加權方向估算主光方向；旋轉換算 world = M⁻¹·dir（shader 以 M·worldDir 取樣），已用「僅 IBL 照明的粗糙白球左右亮度」在 90°/270° 實測驗證（e2e S02b） |
| 貼圖快取 | `src/lab/textureCache.ts` | 依 (URL, 類型, tiling) 共用；引用計數；最後一個使用者釋放時 dispose；記錄載入時間 |
| 材質工廠 | `src/lab/materialFactory.ts` | Base Color / Emissive：硬體 sRGB 解碼（與 glTF 載入器 useSRGBBuffers 一致）；Normal / ORM：線性；OpenGL(+Y) 法線：invertNormalMapX = !rightHanded、invertNormalMapY = rightHanded；ORM：R=AO、G=粗糙度、B=金屬，scalar 為係數；有法線貼圖時 forceIrradianceInFragment = true（glTF 慣例，讓法線影響 IBL 漫反射）；Normal 強度為每材質獨立（貼圖 clone，共用同一 GPU 貼圖）；材質依名稱共用、可釋放 |
| 測試場 | `src/lab/renderingLab.ts`、`labPanel.ts`、`labPresets.ts` | 四區：金屬/粗糙度矩陣、自然材質、Normal 強度、色彩空間；控制面板；HUD 指標 |

**固定基準值（Stage 1.3 才做完整比較）**：Tone Mapping ACES、Exposure 1.0、Contrast 1.0、太陽強度 2.2、太陽色 (1.0, 0.94, 0.86) 線性、陰影 1024 PCF Medium（僅基準，Stage 1.2 研究）、HDRI 預設旋轉 180°（使此 HDRI 的太陽位於鏡頭左前方）。
**HDRI 預設**：A 無 HDRI（IBL 0、無背景）；B IBL 0.5 / 背景 0.6；C IBL 1.0 / 背景 1.0（預設）；D IBL 1.6 / 背景 1.4。

**glTF 相容性**：e2e S09 以同一組岩石貼圖載入最小 glTF，與工廠材質比對 invertNormalMapX/Y、forceIrradianceInFragment、ORM 通道旗標、Base Color sRGB 解碼、Normal/ORM 不使用 sRGB 解碼 —— 一致。差異（已知、等價）：載入器以 ambientTexture 讀 occlusion 的 R 通道，工廠以 metallicTexture 的 R 通道（useAmbientOcclusionFromMetallicTextureRed）；Babylon 不對 Normal/ORM 做 gamma 轉換，載入器保留 gammaSpace = true 無影響，工廠明確設為 false。

**本階段未做**：KTX2/ASTC 壓縮（見 PERFORMANCE_BUDGET §5 的建議）、SSAO、SSR、體積光、即時反射探針、完整後處理比較。

## 9. Stage 1.1-R1 KTX2 / Basis UASTC 實作紀錄

- 編碼（CI，`scripts/encode-ktx2.mjs`，toktx v4.3.0~28 / KTX-Software 4.3.2 .deb）：1024×1024，完整 11 層 mip；`--lower_left_maps_to_s0t0`（WebGL 上傳方向與 JPG invertY 一致）。
  - Base Color：UASTC 品質 3、RDO λ 0.5、zstd 19、sRGB 傳遞函數。
  - Normal：UASTC 品質 4（最高）、不使用 RDO、線性、保留 RGB 三通道。
  - ORM：UASTC 品質 3、RDO λ 0.25、線性、不重排通道（R=AO、G=粗糙度、B=金屬）。
  - Mip：`scripts/ktx2-mips.py` 自行產生（Lanczos3、wrap 邊界避免平鋪接縫；Base Color 在線性空間平均；Normal 逐層重新正規化）；第 0 層為原始像素。
- 解碼（執行期）：Babylon 9.38.1 KTX2 decoder + WASM 轉碼器自架於 `public/vendor/babylon-ktx2/9.38.1/`（SHA-256 記錄於 lab-assets.json），`KhronosTextureContainer2.URLConfig` 指向同源絕對路徑，不使用 CDN。
- 轉碼目標：ASTC → BC7 → ETC2 → RGBA8（`useRGBAIfASTCBC7NotAvailableWhenUASTC = false`）；載入失敗自動退回原始 JPG 並記錄。
- Base Color 目前上傳為 ASTC RGBA（非硬體 sRGB 格式），由 shader 做 sRGB→線性轉換；渲染色差 ≤ 0.09/255（CI）。
- Rendering Lab「貼圖比較」：A 原始 JPG / B KTX2，同 HDRI、燈光、材質參數、Normal 強度、鏡頭與曝光；先建立並載入新材質，再替換網格、釋放舊材質。

## 10. Stage 1.2 太陽光與陰影實作紀錄（CI run 48075868692）

- **SunLighting**（`src/lab/sunLighting.ts`、`src/lighting/sunMath.ts`）：單一 DirectionalLight；方位角（0°=+Z、90°=+X）、仰角 3–85°、強度、色溫（黑體擬合→線性 RGB）；「基準」模式跟隨 HDRI 主光（Stage 1.1 已驗收的顏色 [1, 0.94, 0.86]、強度 2.2）；手動模式可旋轉 HDRI 讓主光方位一致；保存／恢復（此瀏覽器 localStorage）。測試光照 A 上午 120°/32°/5000 K/1.8、B 午後 215°/52°/5600 K/2.2、C 低角度 250°/11°/3400 K/1.6。曝光、色調映射、IBL C 固定。
- **ShadowSystem**（`src/lab/shadowSystem.ts`）：同時只存在一個 Generator；切換技術／解析度／層數／RT 格式時先 dispose 舊的。Hard（FILTER_NONE）、PCF、PCSS（useContactHardeningShadow）、CSM（CascadedShadowGenerator + 無濾波／PCF／PCSS）。單張陰影圖：光源位置隨鏡頭焦點、`autoCalcShadowZBounds`、只投射焦點 30 m 內物件；CSM：`shadowMaxZ`=有效距離，`stabilizeCascades`、lambda 0.7、blend 0.1。
- **預設**：PCF 1024 中品質、bias 0.002、normalBias 0.03（CI bias 研究；Stage 1.1 的 0.00005 在新的緊密深度範圍下出現 acne）、距離 30 m、PCSS 光源 0.02。
- **API 驗證**：`reports/stage1-2/babylon-shadow-api.md`（自已安裝 9.38.1 型別定義讀取）＋ TypeScript 完整檢查。
- **Shadow Lab**（`src/lab/shadowLab.ts`）：S1 邊緣、S2 接地感、S3 植被（程序生成 Alpha Cutout，非正式資產）、S4 遠近走廊（150 m 測試尺度）。與 Stage 1.1 測試區不同時啟用。
- **不實作**：日夜循環、體積光、SSAO／SSR、自製接觸陰影 Shader。
