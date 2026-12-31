# Third-party components

- **Stockfish 19**, the lite and the full-size build (`engine/`), through [stockfish.js](https://github.com/nmrugg/stockfish.js), GPL-3.0. Copied unmodified from the `stockfish` npm package at build time; its licence text ships as `engine/COPYING.txt`. Source: https://github.com/official-stockfish/Stockfish and the stockfish.js repository.
- **chess.js**, BSD-2-Clause, https://github.com/jhlywa/chess.js
- **Opening names** from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0.

Kibitz's own code is MIT. A packaged build includes Stockfish, so anyone distributing the package has to follow the GPL-3.0 for it.
