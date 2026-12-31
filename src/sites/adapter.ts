import type { GameState } from '../core/types';

export interface SiteAdapter {
  /** Starts watching the page. Calls back whenever what it shows changes. */
  start(report: (s: GameState) => void): void;
  /** The board the overlay is following, for drawing arrows on. */
  board(): HTMLElement | null;
  /** Asks the page to show a main-line position. */
  jump(ply: number): void;
}

export const emptyState = (site: string): GameState => ({
  site, role: 'none', gameId: '', players: { white: '', black: '' }, result: '*',
  initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sans: [], ply: null, flipped: false,
});

export const visibleSize = (el: Element): number => {
  const r = el.getBoundingClientRect();
  return r.width * r.height;
};

/** "3 squares from the left" style lookup, as a FEN placement field. */
export function toPlacement(pieces: { file: number; rank: number; ch: string }[]): string | null {
  const grid: (string | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const p of pieces) {
    if (p.file < 0 || p.file > 7 || p.rank < 0 || p.rank > 7 || grid[p.rank][p.file]) return null;
    grid[p.rank][p.file] = p.ch;
  }
  const rows: string[] = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let gap = 0;
    for (const ch of grid[r]) {
      if (ch) {
        row += (gap || '') + ch;
        gap = 0;
      } else gap++;
    }
    rows.push(row + (gap || ''));
  }
  return rows.join('/');
}
