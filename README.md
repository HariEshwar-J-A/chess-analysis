# Kibitz

Free game analysis on Chess.com: a Chrome extension that adds Stockfish analysis to the site itself, in the site's own style. It works on your finished games, and live on games **other people** are playing. While you are playing, it is off.

*(A kibitzer is someone who watches a game and comments on it.)*

## What it does

- **Your old games.** Choose Kibitz in Chess.com's left menu. Your games are listed (from Chess.com's public API); click one to analyse it without leaving the page.
- **The game on the page.** Game pages get a Kibitz tab in the sidebar. It follows the position on the board, and clicking a move or the graph moves the board.
- **Live games you are watching.** Evaluation, the top three lines and the move list keep up with the game.
- **Game report.** Accuracy, every move graded, how the game went, key moments explained in words, what the errors were about, accuracy by phase and by piece, clock use, and what each player could work on.
- **Grades on the board.** The move just played carries its grade on the piece, and the black-and-white chart has a coloured mark for every move. Click one to go there.
- **Your own ideas.** Move a piece during a review and it becomes a side line under the game, graded like any other move. The game itself never changes. Side lines are kept on your computer.
- **Two engines.** Stockfish 19 Lite (default) or the full-size Stockfish 19. A quick pass gives a complete report early, then a deeper one refines it, with the progress shown.
- **Export.** Copy or download the PGN with evaluations, comments and your side lines.

Arrow keys: left and right step through the moves, up and down go to the start and the end, and the space bar plays and pauses.

The engine runs on your computer. There is no Kibitz account, server or tracking. Colours, board and pieces are read from the page, so they match your Chess.com theme.

Standard chess only for now: no Chess960 or other variants. Kibitz is not affiliated with Chess.com.

## Fair play

The rule lives in [`src/core/fairplay.ts`](src/core/fairplay.ts):

1. Analysis runs only if the game is over, or the site says you are a spectator.
2. If Kibitz can't tell, it assumes you are playing and stays off.
3. While you are playing a person in one tab, analysis is off in **every** tab.
4. Free analysis boards are not supported, because a running game could be copied onto one.
5. There is no setting to change any of this.

While you play, the panel and engine are not loaded, and the page reader passes on no moves or position. This can't stop someone who sets out to cheat with another browser or device. It makes sure Kibitz never helps by accident.

## Install

1. `npm install && npm run build` (or unzip a packaged build).
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and pick the `dist` folder.

## Develop

| Command | |
|---|---|
| `npm run dev` | Rebuild on change |
| `npm run typecheck` / `npm test` | Types and unit tests |
| `npm run test:e2e` | The built extension in Chromium against stand-in pages (`npx playwright install chromium` first) |
| `npm run package` | Zip for the Chrome Web Store ([how to publish](PUBLISHING.md)) |

How it fits together:

- `src/sites/chesscom.ts` turns the page into a `GameState` (who is playing, whether it is over, the moves, the position shown) and finds where Kibitz fits in the layout.
- `src/content/` runs in the page. It places the panel, draws arrows and reads the theme. `bridge.ts` reads Chess.com's board object, which only page scripts can see.
- `src/core/` holds the grading, the insights and the side lines, with no browser code.
- `src/panel/` is the analysis view, an extension page in a frame. Each tab gets its own, with its own engine. Tabs share only settings and the fair-play lock.
- `src/engine/` runs Stockfish in web workers: one on the position you are looking at, the others on the rest of the game (a quick pass, then a deep one). They stop when the tab is hidden.
- `src/background.ts` keeps the list of tabs where you are playing.

## Privacy

Nothing is sent to the developer. See [PRIVACY.md](PRIVACY.md).

## Licence

Kibitz's code is MIT. It bundles Stockfish, which is GPL-3.0; see [THIRD_PARTY.md](THIRD_PARTY.md).
