import { isFinalResult } from '../core/fairplay';
import type { GameState } from '../core/types';
import { emptyState, type SiteAdapter } from './adapter';
import { stateFromPgn } from './lichess';

const SITE = 'ChessTempo';

/**
 * Beta. ChessTempo's game database holds finished games, but its board also accepts typed-in
 * moves, so analysis needs a loaded game with a result.
 */
export function stateFromChessTempo(path: string, pgn: string, result: string, header: string, fen: string | null, flipped: boolean): GameState {
  if (!/^\/game-database\b/.test(path) || !pgn.trim()) return emptyState(SITE);
  const score = result.replace(/½/g, '1/2').trim();
  if (!isFinalResult(score) || !header.trim()) return { ...emptyState(SITE), role: 'unknown', gameId: path };
  const s = stateFromPgn(pgn, header);
  const names = header.split(/\s+(?:vs\.?|-|–)\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  return {
    ...s, site: SITE, role: 'finished', result: score, flipped,
    players: { white: s.players.white !== '?' ? s.players.white : names[0] ?? 'White', black: s.players.black !== '?' ? s.players.black : names[1] ?? 'Black' },
    variationFen: fen ?? undefined,
  };
}

export class ChessTempoAdapter implements SiteAdapter {
  start(report: (s: GameState) => void): void {
    let sent = '';
    window.addEventListener('message', (e) => {
      if (e.source !== window || e.data?.kibitz !== 'chesstempo') return;
      const d = e.data;
      const s = stateFromChessTempo(location.pathname, d.pgn, d.result, d.header, d.fen, d.flipped);
      const key = JSON.stringify(s);
      if (key === sent) return;
      sent = key;
      report(s);
    });
  }

  board(): HTMLElement | null {
    return document.querySelector<HTMLElement>('chess-board');
  }

  jump(): void {}
}
