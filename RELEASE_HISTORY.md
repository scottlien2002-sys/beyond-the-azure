# 版本及部署紀錄

| 版本 | Commit | 日期 | 內容 | 驗證 | 備份分支 |
|---|---|---|---|---|---|
| Stage 4-R1 | `328d2d3` | 2026-12 | 效能工具、跳躍、三段攻擊、鏡頭淡出、HUD | 部署關卡通過 | — |
| Stage 4-R2 | `654ee84` | 2026-12-15 | 自然跳躍 | 部署關卡通過；使用者目視 10/10 PASS | `backup/stage4-r2-deployed` |
| Stage 4-R3 | `958193a` | 2026-12-16 | 三段攻擊自然度 | 部署關卡通過；使用者目視 28/28 PASS（含 R2） | `backup/stage4-r3-visual-accepted` |
| （文件） | `b5da811` | 2026-12-17 | 驗收紀錄與動畫基準 | 無程式變更 | `backup/pre-autonomous-stage5` |
| Stage 5.0 | `96a1146` | 2026-12-21 | 森林敵人與戰鬥核心 | **未部署**：部署關卡 run 50729751797 中 R1-R14 失敗（HUD 紅色生命條干擾量測，見 BUG B-007）；其餘套件通過（s5 8/8、r2、r3、entry、character、forest、boot-lab、ground-quality-stress） | — |
| Stage 5.1 | （待填） | — | 閃避、體力、完美閃避 + B-007 修正 | 驗證中 | — |
