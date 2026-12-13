# Stage 4 — iPhone Safari 實機驗收（STAGE4_IPHONE_ACCEPTANCE）

**狀態：全部 PENDING。** 以下項目只有使用者在 iPhone 上才能判定；CI（SwiftShader 軟體渲染）的結果不能代替。

## 進入方式

- 正式遊戲：開啟 `https://scottlien2002-sys.github.io/beyond-the-azure/?play=1`，或在首頁點「▶ 進入遊戲」。
- Character Lab：開啟 `…/beyond-the-azure/?charlab=1`，或在遊戲中點左上 ⚙ →「Character Lab（角色檢視）」。
- 請用橫向畫面。左下搖桿移動、右半畫面拖曳轉鏡頭、右下「跑」「拔劍」。

## A. 目視驗收（28 項）— 請填 PASS／FAIL／PARTIAL

| # | 項目 | 結果 | 備註 |
|---|---|---|---|
| 1 | 人物整體美術符合半寫實奇幻風格 | PENDING | |
| 2 | 人物皮膚及頭髮質感自然 | PENDING | |
| 3 | 人物與森林光影融合 | PENDING | |
| 4 | 人物待機動畫自然 | PENDING | 程式產生 |
| 5 | 人物行走動畫自然 | PENDING | walk.001 |
| 6 | 人物奔跑動畫自然 | PENDING | 程式產生 |
| 7 | 人物轉向及急停自然 | PENDING | 程式產生 |
| 8 | 人物沒有明顯滑步 | PENDING | |
| 9 | 人物上下坡腳步合理 | PENDING | |
| 10 | 披風肩部及背部服貼 | PENDING | |
| 11 | 披風待機時自然垂落 | PENDING | |
| 12 | 披風行走時自然擺動 | PENDING | |
| 13 | 披風奔跑時自然向後飄起 | PENDING | |
| 14 | 披風轉身及急停具有慣性 | PENDING | |
| 15 | 披風沒有明顯穿模 | PENDING | |
| 16 | 披風沒有不合理拉伸或抖動 | PENDING | |
| 17 | 劍鞘與腰帶自然貼合 | PENDING | |
| 18 | 長劍與劍鞘尺寸吻合 | PENDING | |
| 19 | 拔劍動畫自然 | PENDING | 程式產生 |
| 20 | 收劍動畫自然 | PENDING | 程式產生 |
| 21 | 持劍待機及移動自然 | PENDING | |
| 22 | 第三人稱鏡頭操作流暢 | PENDING | |
| 23 | 鏡頭碰撞正常 | PENDING | |
| 24 | 虛擬搖桿操作正常 | PENDING | |
| 25 | 森林道路、斜坡及石橋通行正常 | PENDING | |
| 26 | 人物及裝備陰影自然 | PENDING | 陰影由低面數模型投射 |
| 27 | 正式遊戲 HUD 不遮擋主要畫面 | PENDING | |
| 28 | 整體探索體驗流暢 | PENDING | |

建議路線：出生點 → 森林道路 → 密林 → 草地 → 上坡 → 下坡 → 河岸 → 石橋 → 水車木屋 → 城堡觀景。途中各拔劍、收劍一次，並試一次急停與原地轉身。

## B. 數值驗收（請用遊戲內建的量測工具）

1. 進入遊戲後點左上 ⚙ →「效能量測（60 秒，請邊走邊跑）」。
2. 60 秒內照上面的路線走與跑（至少包含草地與出生點一帶，這兩處三角形最多）。
3. 結束後畫面會出現結果表，點「複製結果」貼回來，或直接截圖。

| 指標 | 目標 | iPhone 實測 |
|---|---|---|
| 平均 FPS | ≥ 45 | PENDING |
| 1% Low | ≥ 30 | PENDING |
| Draw Calls（最大） | ≤ 250 | PENDING |
| 可見三角形（最大） | ≤ 300,000 | PENDING |
| GPU 貼圖估算 | ≤ 128 MB | PENDING |
| Context Lost | 0 | PENDING |
| JavaScript Error | 0 | PENDING |
| NaN | 0 | PENDING |
| Engine／Scene／Render Loop | 1／1／1 | PENDING |
| GPU Time、JavaScript Heap | — | Safari 不提供，工具會顯示 Unsupported |

另請做一次 **10 分鐘連續遊玩**（規格的長時間穩定測試），結束前再跑一次效能量測，確認 FPS 沒有下滑、沒有 Context Lost。

請註明：iPhone 機型、iOS 版本、畫質檔（預設為「中」）。

## C. Stage 3.7 尚未完成的數值驗收

Stage 3.7 環境美術已通過 14/14 項目視驗收，但完整世界的數值效能驗收還沒做。B 的量測包含整個森林加上角色，可以一併作為該項的實測數據。目視 PASS 不等於數值 PASS。

## D. 回報方式

把 A 的 28 項結果、B 的量測結果貼回對話即可。有 FAIL 或 PARTIAL 的項目，請盡量附截圖或描述在哪個位置、做什麼動作時發生。
