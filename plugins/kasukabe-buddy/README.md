# Kasukabe buddy

Claude Code function-hooks mod：在 Claude Desktop 套上奶油紙色的「春日部」日夜配色、便條紙訊息泡泡，以及很小聲的傍晚街聲。主題在 `session.start` 套用，輸入框上方不另外加內容。

## 內容

- **配色**：淺色是奶油色的白天；深色是帶一點暖調的石墨深灰，層次很淡，文字維持暖色。跟著應用程式的模式切換。主色天藍，紅色只留給錯誤和刪除。
- **對話泡泡**：你的訊息用抹茶綠便條紙。在 Claude Desktop，只有 Claude 每輪的最終回覆有圓角外框和紙色背景；工具呼叫之間的文字、摘要，以及終端機、VS Code 和手機上的回覆都維持純文字。工具呼叫列採無襯線字體與較小的留白，保留不透明底色。
  外框依賴工作階段對話紀錄的內部格式（`message.id`、`stop_reason`）；若新版 Claude Code 無法辨識回覆，會維持純文字。
- **聲音**：要在視窗標題列按喇叭才會播。內容是微弱的街聲，加上「送出」和「完成」兩個提示音。
- **退回機制**：如果引擎版本不接受聲音或樣式，會依序退成「配色＋樣式」、再退成「只有配色」，並把被拒絕的原因寫進 log。

## 已知限制

最終回覆的外框是從對話紀錄檔推斷出來的，以下情況已知不準確。結果都只影響畫面，不影響對話內容：

- **少框**：一輪對話中途被自動壓縮（compaction），那一輪的最終回覆不會加框。
- **少框**：最終回覆和這一輪開始的位置之間，對話紀錄超過 4 MB（例如工具輸出很多），那一輪不會加框。
- **少框**：回覆後執行了 `/model` 這類本機指令，再重新載入 mod 時，載入前的最後一則回覆不會補框。
- **多框**：Stop hook 用附件要求繼續，而程式在繼續之前就結束；下次開啟並重新載入時，那則還沒做完的回覆可能會被加框。

## 驗證

在 repo 根目錄執行：

```sh
claude plugin validate plugins/kasukabe-buddy
claude plugin test plugins/kasukabe-buddy
```

`plugin test` 需要 2.1.330 以上的引擎；2.1.327 會在測試攔截器之前就拒絕 `style`。

## 安裝

```
/plugin install kasukabe-buddy --marketplace Jasonliu0419/every-mods-you-need
```

如果已經用 `CLAUDE_CODE_PLUGIN_DIRS` 載入本機的 kasukabe-buddy 資料夾，安裝前先把那個路徑拿掉，不然同一個 mod 會載入兩次。
