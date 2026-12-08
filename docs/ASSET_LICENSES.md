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
（尚未下載）
<!-- LAB_ASSETS:END -->

## 6. 登記表

| Asset ID | 檔案 | 來源網址 | 作者 | 授權 | 商業使用 | 修改 | 署名 | 驗證日期 | 狀態 |
|---|---|---|---|---|---|---|---|---|---|
| （尚無外部資產） | | | | | | | | | |
