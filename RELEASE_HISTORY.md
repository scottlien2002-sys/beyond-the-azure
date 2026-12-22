# 版本及部署紀錄

| 版本 | Commit | 日期 | 內容 | 驗證 | 備份分支 |
|---|---|---|---|---|---|
| Stage 4-R1 | `328d2d3` | 2026-12 | 效能工具、跳躍、三段攻擊、鏡頭淡出、HUD | 部署關卡通過 | — |
| Stage 4-R2 | `654ee84` | 2026-12-15 | 自然跳躍 | 部署關卡通過；使用者目視 10/10 PASS | `backup/stage4-r2-deployed` |
| Stage 4-R3 | `958193a` | 2026-12-16 | 三段攻擊自然度 | 部署關卡通過；使用者目視 28/28 PASS（含 R2） | `backup/stage4-r3-visual-accepted` |
| （文件） | `b5da811` | 2026-12-17 | 驗收紀錄與動畫基準 | 無程式變更 | `backup/pre-autonomous-stage5` |
| Stage 5.0 | `96a1146` | 2026-12-21 | 森林敵人與戰鬥核心 | **未部署**：部署關卡 run 50729751797 中 R1-R14 失敗（HUD 紅色生命條干擾量測，見 BUG B-007）；其餘套件通過（s5 8/8、r2、r3、entry、character、forest、boot-lab、ground-quality-stress） | — |
| Stage 5.1 | `7c274d0` | 2026-12-21 | 閃避、體力、完美閃避 + B-007 修正 | **未部署**：部署關卡 run 50756863972 中 R1-R23 失敗（BUG B-010，後證實為測試腳本競態）；R14 與其餘 8 個群組通過 | — |
| Stage 5.2 | `f3e2fed` | 2026-12-21 | 狼群落腳空地（B-008）；含 5.0、5.1 全部內容 | **未部署**：部署關卡 run 50788499719 中 R1-R23（B-010）與 R2-B03（B-011）失敗；build、boot-lab、ground-quality-stress、forest、character、entry、r3、s5 通過 | — |
| Stage 5.4 | `a4e5279` | 2026-12-22 | 身體反應層、翡翠樹靈、開闊落點；測試腳本修正 B-010、B-011；含 5.0–5.3 | 部署關卡 run 50877680293 **全部通過並已部署**（build、boot-lab、ground-quality-stress、forest、character、entry、r1、r2、r3、s5）。分支：R23 通過（ci/s54-d）、r2 12/12 與 s5 10/10（ci/s54-e） | — |
| Stage 5.4.1 | `12d930e` | 2026-12-22 | iPhone Safari 縮放防護（B-012） | 部署關卡 run 50937524551 **全部通過並已部署**。分支 ci/s541-a：entry 14/14、s5 10/10。防護本身在 iPhone 上未驗證 | — |
| Stage 5.5 | `27df1a3` | 2026-12-22 | 視線清理：擋住鏡頭的灌木縮小（B-008，使用者 iPhone 回報） | 分支 ci/s55-a run 50995023103：s5 11/11（D06 三角形 238,257；D11 開／關對照圖 docs/stage5/shots55/）；entry 13/14——E12 失敗是測試裡寫死的版本字串 5.4 沒跟著改，已改為 5.5，未重跑分支，由部署關卡 run 51002946247 驗證（**進行中**） | — |
