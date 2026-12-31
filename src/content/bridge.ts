/**
 * Runs in the page's own world, because Chess.com and ChessTempo keep the game on their board
 * elements where an isolated content script cannot see it. Read-only, except for moving the
 * page's own move cursor when the user clicks a move in the overlay.
 */
import type { ChessComSnapshot } from '../sites/chesscom';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const attempt = <T>(f: () => T): T | null => {
  try {
    return f() ?? null;
  } catch {
    return null;
  }
};

const post = (msg: object) => window.postMessage(msg, location.origin);

function chessComBoard(): Any {
  let best: Any = null;
  let size = 0;
  for (const el of document.querySelectorAll<HTMLElement>('wc-chess-board')) {
    const w = el.getBoundingClientRect().width;
    if ((el as Any).game && w > size) [best, size] = [el, w];
  }
  if (best && !best.hasAttribute('data-kibitz')) {
    document.querySelectorAll('wc-chess-board[data-kibitz]').forEach((e) => e.removeAttribute('data-kibitz'));
    best.setAttribute('data-kibitz', '');
  }
  return best;
}

let pgnKey = '';
let pgn = '';

function readChessCom(): ChessComSnapshot | null {
  const el = chessComBoard();
  if (!el) return null;
  const g = el.game;
  const main: Any[] | null = attempt(() => g.getRawLines()[0]);
  const sans: string[] = main ? main.map((n) => n.san) : attempt(() => g.getHistorySANs()) ?? [];
  const ids: Any = attempt(() => g.getSelectedNode()?.ids);
  const result = attempt(() => g.getResult()) as string | null;
  const headers = (attempt(() => g.getHeaders()) ?? {}) as Record<string, string>;
  const key = `${location.pathname}|${sans.length}|${sans.at(-1)}|${result}`;
  if (key !== pgnKey) {
    pgnKey = key;
    pgn = attempt(() => g.getPGN()) ?? '';
  }
  return {
    path: location.pathname,
    mode: attempt(() => g.getMode().name),
    playingAs: attempt(() => g.getPlayingAs()),
    result,
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])),
    variant: attempt(() => g.getVariant()),
    sans,
    initialFen: main?.[0]?.beforeFen ?? null,
    fen: attempt(() => g.getFEN()) ?? '',
    ply: ids ? (ids.line === 0 ? ids.move + 1 : null) : 0,
    flipped: el.classList.contains('flipped') || !!attempt(() => g.getOptions().flipped),
    user: attempt(() => (window as Any).context.user.username),
    hasPlayerControls: !!document.querySelector('[class*="resign-button"], [data-cy*="resign"], button[aria-label="Resign"]'),
    pgn,
  };
}

function readChessTempo() {
  const list: Any = document.querySelector('move-list');
  const board = document.querySelector('chess-board');
  if (!list || !board) return null;
  return {
    pgn: String(attempt(() => list.moveList.toPGN()) ?? ''),
    result: list.querySelector('.ct-move-list-result-resultstring')?.textContent ?? '',
    header: (document.querySelector('game-header') as HTMLElement | null)?.innerText ?? '',
    fen: /FEN: ([^<]+)/.exec(board.querySelector('.ct-board-accessibility-description')?.textContent ?? '')?.[1]?.match(/^\S+ [wb] \S+ \S+ \d+ \d+/)?.[0] ?? null,
    flipped: !!attempt(() => (board as Any).flipped),
  };
}

function jumpTo(ply: number): void {
  const g = chessComBoard()?.game;
  if (!g) return;
  const at = (): number | null => {
    const ids = attempt(() => g.getSelectedNode()?.ids) as Any;
    return ids ? (ids.line === 0 ? ids.move + 1 : null) : 0;
  };
  if (at() === null) attempt(() => g.resetToMainLine());
  if (at() === null) attempt(() => g.selectLineStart());
  for (let guard = 0; guard < 600; guard++) {
    const now = at();
    if (now === null || now === ply) return;
    attempt(() => (now < ply ? g.moveForward() : g.moveBackward()));
    if (at() === now) return;
  }
}

if (location.hostname.endsWith('chess.com')) {
  let had = false;
  setInterval(() => {
    if (document.hidden) return;
    const snapshot = readChessCom();
    if (snapshot || had) post({ kibitz: 'snapshot', snapshot });
    had = !!snapshot;
  }, 200);
  window.addEventListener('message', (e) => {
    if (e.source === window && e.data?.kibitz === 'jump') jumpTo(Number(e.data.ply));
  });
} else if (location.hostname.endsWith('chesstempo.com')) {
  setInterval(() => {
    const d = document.hidden ? null : readChessTempo();
    if (d) post({ kibitz: 'chesstempo', ...d });
  }, 300);
}
