# 決策紀錄：Stage 1.4 正式地表材質（2026-12-09）

證據：`reports/stage1-4-ground-e2e.json`（R1：CI run 48115779997，15/15）、`reports/stage1-4/screens/`、`reports/stage1-4/asset-selection.json`、`reports/stage1-4/polyhaven-probe.json`＋`probe_grass_moss.png`／`probe_path_rock.png`（候選縮圖色彩統計與對照表）。瀏覽器模擬＋實際渲染（SwiftShader）；**非 iPhone、非美術驗收**。

## 1. 原始問題
五種正式地表材質（自然草地、森林泥土、自然岩石、青苔石材、古老石板道路）：合法來源、正確 PBR 通道、KTX2、真實尺寸 UV、低成本過渡、不明顯重複。

## 2. 第一次選擇失敗（自動測試 14/15，但實際渲染不合格）
| 槽位 | 第一次 | 實際渲染問題 | 根因 |
|---|---|---|---|
| 草地 | grass_path_2 | 乾黃、1 m 週期格紋明顯 | 依名稱挑選；1×1 m 真實尺寸 |
| 泥土 | dirt_floor | 橘色黏土，不像森林土 | 依名稱挑選 |
| 青苔 | rock_pitted_mossy | 幾乎無綠色，青苔看不出（G07 FAIL） | 依名稱挑選 |
| 石板路 | cobblestone_floor_001 | **全黑** | Poly Haven ARM 的 AO 通道 ≈ 0（平均 0.007）→ AO 把整個材質壓黑 |

教訓：自動 PASS ≠ 美術 PASS；G01–G15 有 14 項通過但畫面明顯錯誤。新增保護：CI 計算每張貼圖通道統計（`channelStats`），AO 平均 < 0.08 標為 `aoMissing`，材質不從 ORM 紅色通道讀 AO。

## 3. 重新選擇方法（R1）
CI 抓取 Poly Haven 全部 875 個貼圖資產中與地表相關的 260＋個，量測縮圖平均色、亮度、飽和度、綠色像素比例，並輸出對照表；依概念圖（`BTA_ART_TARGET_001`：亮綠草地、灰色不規則石板路、灰岩帶綠苔、暗褐森林土）目視比對後選擇：

| 槽位 | 選擇 | 作者 | 真實尺寸 | 理由 |
|---|---|---|---|---|
| 自然草地 | leafy_grass | Charlotte Baglioni | 2×2 m | Poly Haven 草地中綠色葉片最多；2 m 週期 |
| 森林泥土 | forest_ground_04 | Rob Tuytel／Rico Cilliers | 3.15×3.15 m | 暗褐土壤＋小石，森林感；週期長 |
| 自然岩石 | rock_face_03 | Dario Barresi／Rico Cilliers | 2.7×2.7 m | 沿用 Stage 1.1 已目視驗收的岩石 |
| 青苔石材 | mossy_rock | Rob Tuytel | 3×3 m | 灰岩帶綠苔，與概念圖岩石一致 |
| 古老石板道路 | grey_stone_path | Amal Kumar | 1.8×1.8 m | 灰色不規則石板，與概念圖路面一致 |

全部 CC0 1.0（可商用、可修改、不需署名），來源與 MD5／SHA-256 記錄於 `docs/ASSET_LICENSES.md` §6。

## 4. 草地色調（材質參數，非後處理）
Poly Haven 沒有翠綠草地掃描：leafy_grass 平均 sRGB (151, 131, 89)（乾黃），概念圖受光草地約 (110, 140, 55)。決定以線性 albedo 乘數 (0.55, 1.0, 0.40) 保留掃描細節、只移動色相（結果約 (115, 131, 59)）。這是美術方向內的材質參數調整，需使用者 iPhone 目視確認；如不接受可改回 (1, 1, 1)。

## 5. 過渡與防重複（低成本）
- 過渡：重疊網格＋程序遮罩（DynamicTexture，uv2）＋ALPHABLEND＋zOffset；岩石青苔用頂點 Alpha（朝上＋雜訊）。無自訂 Shader。
- 防重複：旋轉 0.61 rad、縮放 1.73 的第二層草地＋稀疏泥土斑塊；一個貼圖週期的自相關 0.566 → 0.492（G09）。
- 草↔泥過渡寬度約 4.3 m（G06）；石板路中央磨損亮度 75.5／路旁 90.1（G08）；青苔頂部比側面更綠（G07）。

## 6. 成本
- GPU：15 張 1024² KTX2（iPhone 預期 ASTC 4×4）＝ 20.0 MB（含 mip）；地表區遮罩 5 張 512² RGBA。
- 地表區進入時載入、離開時全部釋放（G11：進出 5 次無增長）。

## 7. 需要 iPhone 驗證
草地色調是否自然、石板路質感、遠景格紋是否可接受、ASTC 實際格式與記憶體。
