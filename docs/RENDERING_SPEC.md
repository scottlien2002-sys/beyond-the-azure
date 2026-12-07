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

## 5. 水體系統

| 項目 | 方案 |
|---|---|
| 流動 | 兩層 Normal Map 沿 Flow Map 方向偏移，相位錯開避免重複 |
| Fresnel | Schlick Fresnel 混合反射與折射色 |
| 深淺色 | 地形已知 → 建置時烘焙「水深貼圖」，避免每幀額外深度 pass |
| 岸邊泡沫 | 依水深貼圖 + 噪聲在淺處顯示泡沫 |
| 瀑布 | 獨立網格，UV 垂直捲動 + 噪聲、白水遮罩 |
| 水花粒子 | `ParticleSystem`（CPU，數量受限）或 `GPUParticleSystem`（WebGL2），實測後選擇 |
| 反射 | 使用環境 `.env` 立方體貼圖作為低成本反射。**不使用即時平面反射 / SSR 作為預設**；平面反射僅 High Tier 候選並需實測 |

## 6. 遠景系統

- 山脈：低面數程序化/簡化模型，Unlit 或簡化 PBR，顏色向天空混合（空氣透視）。
- 城堡：Tripo 模型製作「遠景專用 LOD」（≈8k–30k 面），單一材質 Atlas。
- 遠景物件：`isPickable = false`、無碰撞、無物理、不投射/不接收即時陰影、`freezeWorldMatrix()`。
- 天空：程序化天空 Shader 或 HDRI 天空盒 + 雲層（雙層捲動雲貼圖），Stage 1 比較。
- 相機遠平面依實測調整；遠景可用獨立渲染群組避免深度精度問題。

## 7. 解析度與幀率控制

- `setHardwareScalingLevel(1 / min(devicePixelRatio, 2))`：iPhone DPR=3 時以 2× 渲染，Stage 1 實測調整。
- 後續加入動態解析度：依 GPU frame time 調整 scaling level。
