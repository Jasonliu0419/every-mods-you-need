# every-mods-you-need

A Claude Code marketplace with three mods, each in its own folder under `plugins/` and installed on its own: **every-mods-you-need** (below), **[usage-left](#usage-left)**, a remaining-usage line above the prompt, and **[kasukabe-buddy](#kasukabe-buddy)**, a warm theme for Claude Desktop with sticky-note message bubbles.

The **every-mods-you-need** mod puts three things in one side pane:

1. **Right now** — an animated card showing what Claude is doing at this moment (reading, editing, searching, running, thinking, done, committed), the git branch and changed-file count, and the files Claude touched this session (Reading / Editing / Opened / Edited / Committed, with an uncommitted mark). The card switches to a tool call as soon as Claude starts writing it (for example, “Claude is editing round-1.md” while a long Write streams); subagent streams leave the card alone, and bookkeeping calls never take over a file card. **Claude touched** shows the three most recent files, counts the rest below, and gives the filename priority over the directory when space is tight. Successful reads stay purple, successful edits stay orange, and failed or denied reads and edits show a light-red **Claude failed** state, including for simple Bash file commands after `cd`. These states stay visible through bookkeeping calls until the next file, search, or Bash call or the end of the turn.
2. **Agents** — every subagent of the session as a pixel crab in its own costume, with its model, context, cost and time. Codex runs Claude starts in Bash, including through `sh -c` or `bash -lc`, join as teal crabs at a terminal. The title uses the Bash description, then the first prompt heading for `handoff.sh run`, then the repo folder or `exec`. Handoffs also show the round. The second line shows `codex` and the folder, followed by the model and effort when known. A gray segment scrolls from left to right while Codex works (static with reduced motion on desktop). The bar fills gray on success or red on failure. Ended agents show their outcome under **Running** for 90 seconds before moving to **Finished**. A nonzero exit shows as failed (exit 3 as “model mismatch”), a stopped background run shows as killed, and a run still going at `/clear` or `/resume` shows as lost. Commands Claude itself runs in the background (`run_in_background`), other than Codex, join as clay machinist crabs (goggles, turning gears) titled by their description and labelled `bash · background`, with the same moving bar and outcomes (`exit N` on a nonzero exit, `killed`, `lost`). Dev servers and simulators Claude starts in the background are left out.
3. **File tree** — the full IDE-style file tree from [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree), unchanged (search, git status, preview, treemap, shortcuts). Its own documentation is in [README.filetree.md](plugins/every-mods-you-need/README.filetree.md).

The pane opens with each session; `/filetree` shows or hides it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install every-mods-you-need --marketplace Jasonliu0419/every-mods-you-need
```

Answer `y` to add the marketplace, then pick the user scope.

From a shell:

```bash
claude plugin install every-mods-you-need --marketplace Jasonliu0419/every-mods-you-need
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `Jasonliu0419/every-mods-you-need`, then **Add plugin**.

If you already have `filetree@claude-code-filetree` or `savvy-progress` installed, disable them so you do not get two panes.

## usage-left

A second mod in this marketplace, installed on its own. It puts one line above the prompt with how much of your plan is left:

```
5h ▓▓▓░░░░░░░ 剩 71% · 4h10m 後重置 │ 週 ▓▓▓▓▓▓▓▓▓░ 剩 14% · 3d19h 後重置
```

- `5h` is the 5-hour window and `週` the weekly window; any other limit shows under its own name after them.
- The bar fills with what is used; `剩 X%` is what is left, green above 30%, yellow from 11% to 30%, red at 10% or less.
- The countdown to the reset refreshes every minute, and the numbers update after every response.
- It reads the rate limits Claude Code already reports and changes nothing. Before the first response of a session it shows `用量：等待第一次回應後顯示`.

Install it the same way as above, with `usage-left` as the plugin name:

```
/plugin install usage-left --marketplace Jasonliu0419/every-mods-you-need
```

```bash
claude plugin install usage-left --marketplace Jasonliu0419/every-mods-you-need
```

In the desktop app, after adding the marketplace, pick **usage-left** in **Add plugin**.

## kasukabe-buddy

A third mod in this marketplace, installed on its own. It restyles Claude Desktop when a session starts:

- **Colors**: a cream-paper day in light mode, and in dark mode a soft graphite gray with warm text, following the app's mode. The accent is sky blue; red is kept for errors and deletions.
- **Message bubbles**: your messages sit on a matcha-green sticky note with uneven corners. On Claude Desktop only Claude's final reply of each turn gets a rounded frame on a paper background; text between tool calls, summaries, and replies in the terminal, VS Code and on mobile stay plain. Tool-call rows use a sans-serif font with tighter padding.
- **Sound**: off until you click the speaker in the window title bar. A faint street ambience plus a "sent" and a "done" cue.
- **Fallback**: if the engine rejects sound or styles, it falls back to colors and styles, then to colors only, and logs why.

The final-reply frame is inferred from the session transcript, so a few turns can miss it or get it by mistake; the cases are listed in [plugins/kasukabe-buddy/README.md](plugins/kasukabe-buddy/README.md). They only affect how replies look.

Install it the same way as above, with `kasukabe-buddy` as the plugin name:

```
/plugin install kasukabe-buddy --marketplace Jasonliu0419/every-mods-you-need
```

```bash
claude plugin install kasukabe-buddy --marketplace Jasonliu0419/every-mods-you-need
```

In the desktop app, after adding the marketplace, pick **kasukabe-buddy** in **Add plugin**. If you already load a local copy through `CLAUDE_CODE_PLUGIN_DIRS`, remove that path first so the theme is not loaded twice.

## Credits

- File tree: [claude-code-filetree](https://github.com/data-goblin/claude-code-filetree) by Kurt Buhler, MIT.
- Agents panel, crabs and their animations: [savvy-progress](https://github.com/johnnyvizz/claude-kit) by johnnyvizz, MIT.

See [LICENSE](LICENSE).
