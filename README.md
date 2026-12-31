# Kibitz

A Chrome extension that analyses chess games with Stockfish, right on the page. It works on finished games, and live on games **other people** are playing. While you are playing, it is off.

*(A kibitzer is someone who watches a game and comments on it.)*

## What it does

- **Review a finished game.** Accuracy, centipawn loss, every move graded, the key moments explained in words, accuracy by phase, and how you used your clock.
- **Follow a live game you are watching.** Evaluation, the top three lines and the move list keep up with the board on your screen, including when you scroll back.
- **Stay in step with the page.** The panel shows whatever position the site's board shows. Click a move or a point on the graph and the site's board goes there.
- **Import.** The toolbar button opens a full-page view when there is no game on the tab. Load recent games by username from Lichess or Chess.com, or paste a PGN from anywhere.
- **Export.** Copy the game as PGN with evaluations and comments.

Everything runs on your computer. No account, no server, no tracking.

| Site | Finished games | Watching live |
|---|---|---|
| Lichess | Game pages | Game pages, Lichess TV, broadcasts |
| Chess.com | Game, event and game-review pages | Game and event pages |
| ChessTempo (beta) | Game database | – |
| Anywhere else | Paste the PGN | – |

Standard chess only for now: no Chess960 or other variants.

## Fair play

The rule lives in [`src/core/fairplay.ts`](src/core/fairplay.ts):

1. Analysis runs only if the game is over, or the site says you are a spectator.
2. If Kibitz can't tell, it assumes you are playing and stays off.
3. While you are playing a person in one tab, analysis is off in **every** tab.
4. Free analysis boards are not supported, because a running game could be copied onto one.
5. There is no setting to change any of this.

While you play, the panel and engine are not loaded, and the site adapter passes on no moves or position. This can't stop someone who sets out to cheat with another browser or device. It makes sure Kibitz never helps by accident.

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
| `npm run package` | Zip for the Chrome Web Store |

How it fits together:

- `src/sites/` has one adapter per site. Each turns a page into a `GameState`: who is playing, whether it is over, the moves, and the position shown.
- `src/content/` runs in the page. It draws the window and arrows. `bridge.ts` reads the board objects of Chess.com and ChessTempo, which only page scripts can see.
- `src/panel/` is the panel, an extension page in a frame. Each tab gets its own, with its own engine, and nothing is shared between tabs except settings and the fair-play lock.
- `src/engine/` runs Stockfish in web workers: one on the position you are looking at, up to three on the rest of the game. They stop when the tab is hidden.
- `src/background.ts` keeps the list of tabs where you are playing.

To add a site, write an adapter, and report `unknown` whenever the page doesn't positively say that the user is watching.

## Licence

Kibitz's code is MIT. It bundles Stockfish, which is GPL-3.0; see [THIRD_PARTY.md](THIRD_PARTY.md).
