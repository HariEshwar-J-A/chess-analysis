import { isFinalResult } from '../core/fairplay';
import { parseClocks, variantProblem } from '../core/game';
import type { GameState, Role } from '../core/types';
import { START_FEN } from '../core/types';
import { emptyState, type SiteAdapter } from './adapter';

const SITE = 'Chess.com';

/** What the page-side bridge reads off the board element. */
export interface ChessComSnapshot {
  path: string;
  mode: string | null;
  playingAs: number | null;
  result: string | null;
  headers: Record<string, string>;
  variant: string | null;
  sans: string[];
  initialFen: string | null;
  fen: string;
  ply: number | null;
  flipped: boolean;
  user: string | null;
  hasPlayerControls: boolean;
  pgn: string;
}

const GAME_PAGE = /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(?:game\/|live\b|play\b|events\/|analysis\/game\/)/;

/**
 * Chess.com's board reports its own mode: "playing" for a participant, "observing" for a viewer.
 * A running game counts as watched only when that and every other sign agree.
 */
export function roleOfChessCom(s: ChessComSnapshot): Role {
  if (!GAME_PAGE.test(s.path)) return 'none';
  if (isFinalResult(s.result)) return s.sans.length ? 'finished' : 'none';
  if (s.playingAs || s.mode === 'playing' || s.hasPlayerControls) return 'playing';
  const me = s.user?.toLowerCase();
  if (me && [s.headers.White, s.headers.Black].some((n) => n?.toLowerCase() === me)) return 'playing';
  if (s.mode === 'observing' && !s.path.includes('/analysis/') && s.result === '*') return 'spectating';
  return 'unknown';
}

export function stateFromSnapshot(s: ChessComSnapshot): GameState {
  const role = roleOfChessCom(s);
  const h = s.headers;
  const real = (v: string | undefined) => (v && v !== 'null' && v !== '?' ? v : undefined);
  const id = /\/(?:live|daily|computer|game)\/(\d+)/.exec(s.path)?.[1] ?? s.path;
  const base: GameState = {
    ...emptyState(SITE),
    role,
    humanOpponent: !/bot|computer|coach/i.test(`${h.Event ?? ''} ${s.path}`) && (s.sans.length > 0 || s.path.includes('/game/')),
    gameId: `${id}|${real(h.White) ?? ''}|${real(h.Black) ?? ''}`,
    players: {
      white: real(h.White) ?? 'White', black: real(h.Black) ?? 'Black',
      whiteElo: real(h.WhiteElo), blackElo: real(h.BlackElo),
    },
    result: role === 'finished' ? s.result! : '*',
    termination: h.Termination,
    timeControl: real(h.TimeControl),
    unsupportedVariant: variantProblem(real(h.Variant) ?? s.variant ?? undefined),
    initialFen: real(h.FEN) ?? s.initialFen ?? START_FEN,
    flipped: s.flipped,
  };
  // Nothing about the position leaves this file while you are playing.
  if (role !== 'spectating' && role !== 'finished') return base;
  return { ...base, sans: s.sans, clocks: parseClocks(s.pgn), ply: s.ply, variationFen: s.ply === null ? s.fen : undefined };
}

export class ChessComAdapter implements SiteAdapter {
  start(report: (s: GameState) => void): void {
    let sent = '';
    window.addEventListener('message', (e) => {
      if (e.source !== window || e.data?.kibitz !== 'snapshot') return;
      const snap = e.data.snapshot as ChessComSnapshot | null;
      const s = snap ? stateFromSnapshot(snap) : emptyState(SITE);
      const key = JSON.stringify(s);
      if (key === sent) return;
      sent = key;
      report(s);
    });
  }

  board(): HTMLElement | null {
    return document.querySelector<HTMLElement>('wc-chess-board[data-kibitz], wc-chess-board');
  }

  jump(ply: number): void {
    window.postMessage({ kibitz: 'jump', ply }, location.origin);
  }
}
