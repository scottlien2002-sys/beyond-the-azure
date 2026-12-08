# Stage 1.1-R1 — KTX2 / ASTC Texture Optimization 報告

證據類別：除特別註明外，所有數據皆為 **瀏覽器模擬測試**（GitHub Actions、headless Chromium、SwiftShader 軟體 GPU）。**不是 iPhone 實機結果，也不是美術驗收。**

- 基準：main 34dd6e8；備份分支 `backup/stage1-1-original`；工作分支 `fix/stage1-1-r1-texture-compression`
- 全綠 CI：run 48014239203（commit 943e81e）

## B. 編碼與轉碼
| 用途 | 設定 | 色彩空間 |
|---|---|---|
| Base Color | UASTC 品質 3、RDO λ 0.5、zstd 19 | sRGB |
| Normal | UASTC 品質 4、無 RDO、zstd 19、RGB 三通道 | linear |
| ORM | UASTC 品質 3、RDO λ 0.25、zstd 19、不重排通道 | linear |

共通：1024×1024，完整 11 層 mip（wrap 邊界 Lanczos3，Base Color 線性空間平均，Normal 逐層正規化），bottom-up 方向。轉碼：ASTC → BC7 → ETC2 → RGBA8；失敗退回原始 JPG。

## C. 檔案大小（bytes）
| 貼圖 | JPG | KTX2 |
|---|---|---|
| rock_face_03 albedo / normal / orm | 927,082 / 1,146,788 / 793,241 | 1,236,259 / 1,326,496 / 1,152,766 |
| wood_planks albedo / normal / orm | 609,525 / 652,441 / 383,696 | 1,053,802 / 1,057,287 / 488,915 |
| rock_wall_05 albedo / normal / orm | 860,317 / 1,229,928 / 779,153 | 1,218,870 / 1,340,241 / 1,112,037 |
| 合計 | 6.40 MB | 9.52 MB |

KTX2 下載量較大；GPU 記憶體為原本 1/4。

## D. GPU 記憶體（估算）
80.5 MB → **44.5 MB**（材質 48.0 → 12.0；環境 20.0、標籤 4.0、BRDF 0.5、陰影 RT 8.0 不變）。比較模式切換暫態峰值 92.5 MB（僅切換期間約 0.2–0.3 s）。Draw calls 59（不變）。

## E. 實際格式
CI（SwiftShader）回報 ASTC 4×4 RGBA（0x93B0）；隱藏能力模擬：BC7、ETC2 RGB8、RGBA8 皆正確選擇。**iPhone 實際格式：PENDING（待實機）。**

## F. 比較圖（`reports/stage1-1-r1/compare/`，原始截圖 `raw/`）
| 畫面 | PSNR | 平均色差 | 細節相關 | 細節能量 |
|---|---|---|---|---|
| 岩石 | 47.7 dB | 0.09 | 0.993 | 6.84→6.87 |
| 木材 | 49.1 dB | 0.08 | 0.992 | 4.73→4.77 |
| 青苔（暫時材質） | 48.8 dB | 0.02 | 0.993 | 6.12→6.13 |
| Normal 近拍 | 45.3 dB | 0.06 | 0.988 | 7.84→7.78 |
| 粗糙度反射 | 50.3 dB | 0.09 | 0.994 | 4.01→4.04 |
| AO 暗部 | 50.7 dB | 0.05 | 0.995 | 4.75→4.80 |
| 遠距 mip | 53.8 dB | 0.03 | 1.000 | 8.64→8.66 |
| 完整 Lab | 63.9 dB | 0.00 | 1.000 | 2.94→2.95 |

## G. 測試
程式邏輯 52/52、Boot 22/22、Rendering Lab 21/21、KTX2 20/20、授權驗證 0 問題、TypeScript、Build：全部通過（瀏覽器模擬／程式邏輯）。

## H. Context Lost 與釋放
壓縮貼圖於 Context Restore 後重建（格式、記憶體、畫面一致），連續 3 次無資源增長；20 次切換無增長；切換後舊貼圖從場景與 GPU 移除。

## K. 尚未解決
- iPhone ASTC 實際格式、FPS、1% Low、美術目視：PENDING。
- Base Color 以 ASTC RGBA（非硬體 sRGB）上傳，由 shader 轉換（色差 ≤ 0.09/255）。
- KTX2 下載量比 JPG 多約 49%。
- GPU 上傳時間 WebGL 無法量測（Unavailable）；解碼/轉碼時間為 Estimated。

## M. 狀態
自動測試完成；**iPhone 實機與美術驗收 PENDING**。不進入 Stage 1.2。
