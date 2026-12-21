# 自主開發執行規範（Autonomous Development）

依據：使用者 2026-12-21 下達的《Autonomous Game Development Program V1.0》及第十八節「全自主持續開發模式」。
本檔是每次工作階段**最先讀取**的文件；狀態在 `DEVELOPMENT_STATE.json`，待辦在 `TASK_QUEUE.json`。

## 1. 接續流程（每次工作階段開始）

1. `git fetch`，讀 `DEVELOPMENT_STATE.json`（目前階段、分支、進行中任務、下一步）。
2. 讀 `TASK_QUEUE.json`，取最高優先且未被阻擋的任務；讀 `BUG_TRACKER.md` 的未結項目。
3. 讀 `docs/stage4/ACCEPTED_ANIMATION_BASELINE.md`（已驗收動作，不得任意破壞）。
4. 從 `DEVELOPMENT_STATE.json.next` 所列步驟繼續，不重新規劃、不重做已完成項目。

## 2. 每個版本的迭代流程

規劃 → 備份分支 → 開發分支實作 → 型別檢查 → 單元測試（含模擬玩家）→ 分支 CI 瀏覽器測試（實際渲染、截圖）→ 看圖審查美術／動畫 → 修正 → 回歸測試 → 品質評分（`QUALITY_GATE.json`）→ 合併 main → 部署關卡全過才部署 → 更新狀態文件 → 下一項任務。

## 3. 角色分工（實際執行方式）

Planner／Developer／Art Director／Combat Designer／Game Designer／QA／Debugger／Performance／Integration／Release 十個職責，目前**由同一個 AI 工作階段依序擔任**，以文件與測試作為交接；沒有獨立常駐的多代理程序。需要獨立審查時可在同一階段內啟動子代理，啟動了才記錄，不預先宣稱。

## 4. 持續執行的真實限制（不得誇大）

- 開發只在「有工作階段在執行」時進行：使用者送出訊息的回合，或（若使用者同意建立）排程任務觸發的新工作階段。**對話結束後沒有常駐程序在開發。**
- GitHub Actions（`ci.yml`、`deploy.yml`）只做建置、測試、部署，不會寫遊戲程式；CI／排程本身不等於自主開發。
- 單一回合有時間與上下文上限；中斷前必須更新 `DEVELOPMENT_STATE.json` 與 `TASK_QUEUE.json`。
- 沙箱沒有 Blender、沒有瀏覽器、沒有 GPU；瀏覽器測試一律在 GitHub Actions（SwiftShader 軟體渲染，<1 FPS）執行。該數據不是 iPhone 數據。
- 排程任務會消耗使用者的方案用量，屬於第 7 條審批範圍，核准後才建立（見 `COST_APPROVAL.md`）。

## 5. 不變的規則

- 不捏造測試、部署、效能或完成狀態；沒跑過就是 PENDING 或 FAIL。
- 證據分級互不代替：程式邏輯／離線預覽／瀏覽器模擬／實際渲染／iPhone 實機／人工目視。
- 不放寬標準、不刪測試、不隱藏錯誤取得 PASS。
- 不索取密碼、Token、API Key；金鑰不得進 Repository。
- 付費、點數、額度、訂閱：先以【資源使用申請】格式取得同意（`COST_APPROVAL.md`）。
- 不更換引擎、不重建專案、不降低既有美術；已驗收的跳躍與三段攻擊依基準文件處理。
- 原創：角色、怪物、世界、介面、劇情、技能不複製既有遊戲資產。
- 重大修改前建立 `backup/...` 分支。

## 6. 需要暫停並通知使用者的情況

付費或消耗點數；缺少平台授權／帳號連接；不可逆的重要變更；無法自行排除的重大問題；iPhone 實機與重大版本目視驗收。其餘自行判斷並繼續。

## 7. 測試為舊功能設的隔離

Stage 5 起森林有敵人。只驗證移動／跳躍／攻擊動作本身的舊套件（`e2e-r1`、`e2e-r2`、`e2e-r3`）以 `?play=1&peace=1` 開啟（敵人存在、會顯示，但不會發現玩家），檢查項目與標準不變。入口測試與 Stage 5 測試使用正常模式。
