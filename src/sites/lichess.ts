import { buildLine, findPly, moveTo, parseClocks, variantProblem, type Line } from '../core/game';
import { isFinalResult } from '../core/fairplay';
import type { GameState, Role } from '../core/types';
import { START_FEN } from '../core/types';
import { emptyState, toPlacement, type SiteAdapter } from './adapter';

const SITE = 'Lichess';
const LETTER: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
const SAN = /^(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?$/;

export type Route =
  | { kind: 'game'; id: string; path: string }
  | { kind: 'tv'; path: string }
  | { kind: 'broadcast'; round: string; chapter: string }
  | null;

/** Eight-letter site sections that look like game ids. */
const NOT_GAMES = new Set(['training', 'practice', 'analysis', 'learning', 'timeline', 'streamer', 'patron', 'activity', 'features', 'variants', 'accounts']);

export function parseRoute(path: string): Route {
  if (/^\/tv(\/\w+)?\/?$/.test(path)) return { kind: 'tv', path };
  const b = /^\/broadcast\/[^/]+\/[^/]+\/(\w{8})\/(\w{8})\/?$/.exec(path);
  if (b) return { kind: 'broadcast', round: b[1], chapter: b[2] };
  const g = /^\/(?:game\/)?([A-Za-z0-9]{8})([A-Za-z0-9]{4})?(?:\/(?:white|black))?\/?$/.exec(path);
  if (g && !NOT_GAMES.has(g[1].toLowerCase())) return { kind: 'game', id: g[1], path };
  return null;
}

interface Player {
  name?: string | null;
  color: 'white' | 'black';
  spectator?: boolean;
  user?: { username: string };
  rating?: number;
  ai?: number;
}

/** The round document Lichess serves for a game page; the parts used here. */
export interface RoundJson {
  game: { id: string; variant: { key: string; name: string }; status: { id: number; name: string }; winner?: 'white' | 'black' };
  player: Player;
  opponent: Player;
  clock?: { initial: number; increment: number } | null;
  steps?: { san: string | null; fen: string }[];
}

/** Lichess says outright whether you are a spectator. Missing or odd data never counts as watching. */
export function roleOf(j: RoundJson): Role {
  const id = j.game?.status?.id;
  if (typeof id !== 'number') return 'unknown';
  if (id === 25) return 'none'; // aborted
  if (id >= 30) return 'finished';
  if (j.player?.spectator === true) return 'spectating';
  return 'playing';
}

const nameOf = (p: Player) => p.user?.username ?? p.name ?? (p.ai ? `Stockfish level ${p.ai}` : 'Anonymous');

export function stateFromRound(j: RoundJson): GameState {
  const [w, b] = j.player.color === 'white' ? [j.player, j.opponent] : [j.opponent, j.player];
  const over = (j.game.status?.id ?? 0) >= 30;
  const steps = j.steps ?? [];
  return {
    ...emptyState(SITE),
    role: roleOf(j),
    humanOpponent: !j.player.ai && !j.opponent.ai,
    gameId: j.game.id,
    players: { white: nameOf(w), black: nameOf(b), whiteElo: w.rating?.toString(), blackElo: b.rating?.toString() },
    result: !over ? '*' : j.game.winner === 'white' ? '1-0' : j.game.winner === 'black' ? '0-1' : '1/2-1/2',
    termination: over ? j.game.status.name : undefined,
    timeControl: j.clock ? `${j.clock.initial}+${j.clock.increment}` : undefined,
    unsupportedVariant: ['standard', 'fromPosition'].includes(j.game.variant.key) ? undefined : j.game.variant.name,
    initialFen: steps[0]?.fen ?? START_FEN,
    sans: steps.slice(1).map((s) => s.san!).filter(Boolean),
  };
}

export function stateFromPgn(pgn: string, id: string): GameState {
  const tag = (k: string) => new RegExp(`^\\[${k} "((?:[^"\\\\]|\\\\.)*)"\\]`, 'm').exec(pgn)?.[1];
  const result = tag('Result') ?? '*';
  const body = pgn.replace(/^\[.*\]$/gm, '').replace(/\{[^}]*\}/g, ' ');
  let depth = 0;
  const flat = [...body].filter((ch) => (ch === '(' ? (depth++, false) : ch === ')' ? (depth--, false) : depth === 0)).join('');
  return {
    ...emptyState(SITE),
    // A broadcast relays someone else's game, so it is watched by definition.
    role: isFinalResult(result) ? 'finished' : 'spectating',
    gameId: id,
    players: { white: tag('White') ?? '?', black: tag('Black') ?? '?', whiteElo: tag('WhiteElo'), blackElo: tag('BlackElo') },
    result,
    termination: tag('Termination'),
    timeControl: tag('TimeControl'),
    unsupportedVariant: variantProblem(tag('Variant')),
    initialFen: tag('FEN') ?? START_FEN,
    sans: flat.split(/\s+/).map((t) => t.replace(/^\d+\.+/, '').replace(/[!?]+$/, '')).filter((t) => SAN.test(t)),
    clocks: parseClocks(pgn),
  };
}

/** Reads the board from piece offsets, so it survives Lichess's rotating move-list tag names. */
export function readBoard(wrap: HTMLElement): string | null {
  const board = wrap.querySelector<HTMLElement>('cg-board');
  const size = board?.getBoundingClientRect().width || parseFloat(wrap.querySelector<HTMLElement>('cg-container')?.style.width ?? '');
  if (!board || !size) return null;
  const black = wrap.classList.contains('orientation-black');
  const cell = size / 8;
  const out: { file: number; rank: number; ch: string }[] = [];
  for (const el of board.querySelectorAll<HTMLElement>(':scope > piece')) {
    const cls = el.classList;
    if (cls.contains('ghost') || cls.contains('fading')) continue;
    if (cls.contains('dragging') || cls.contains('anim')) return null;
    const m = /translate\(\s*(-?[\d.]+)px(?:\s*,\s*(-?[\d.]+)px)?/.exec(el.style.transform);
    const type = Object.keys(LETTER).find((k) => cls.contains(k));
    if (!m || !type) return null;
    const x = Math.round(+m[1] / cell), y = Math.round(+(m[2] ?? 0) / cell);
    out.push({ file: black ? 7 - x : x, rank: black ? y : 7 - y, ch: cls.contains('white') ? LETTER[type].toUpperCase() : LETTER[type] });
  }
  return out.length ? toPlacement(out) : null;
}

/** Main-line move elements, found by content because the live page renames its tags. */
export function moveElements(root: ParentNode): HTMLElement[] {
  const analysis = root.querySelector('.analyse__moves .tview2');
  if (analysis) return [...analysis.querySelectorAll<HTMLElement>(':scope > move:not(.empty)')];
  const app = root.querySelector('.round__app');
  if (!app) return [];
  const isMove = (e: Element) => e.children.length === 0 && SAN.test(e.textContent?.trim() ?? '');
  for (const el of app.querySelectorAll('*')) {
    if (el.closest('.cg-wrap') || !isMove(el) || !el.parentElement) continue;
    return [...el.parentElement.children].filter(isMove) as HTMLElement[];
  }
  return [];
}

const POLL_LIVE = 20_000;
const POLL_BROADCAST = 6_000;
const MIN_GAP = 1_500;

export class LichessAdapter implements SiteAdapter {
  private report: (s: GameState) => void = () => {};
  private path = '';
  private base: GameState | null = null;
  private line: Line | null = null;
  private lastFetch = 0;
  private loading = false;
  private sawResult = false;
  private stale = false;
  /** Wait before a refetch. Grows while the page and the server keep disagreeing. */
  private gap = MIN_GAP;
  private lastPly = 0;
  private sent = '';

  start(report: (s: GameState) => void): void {
    this.report = report;
    setInterval(() => this.tick(), 150);
    this.tick();
  }

  board(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.main-board .cg-wrap cg-board, .main-board.cg-wrap cg-board');
  }

  jump(ply: number): void {
    if (ply === 0) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', code: 'Home', bubbles: true }));
      return;
    }
    const el = moveElements(document)[ply - 1];
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    }
  }

  private emit(s: GameState): void {
    const key = JSON.stringify(s);
    if (key === this.sent) return;
    this.sent = key;
    this.report(s);
  }

  private tick(): void {
    const route = parseRoute(location.pathname);
    if (location.pathname !== this.path) {
      this.path = location.pathname;
      this.base = this.line = null;
      this.lastFetch = 0;
      this.gap = MIN_GAP;
      this.lastPly = Number.MAX_SAFE_INTEGER;
      this.sawResult = false;
      if (!route) this.emit(emptyState(SITE));
    }
    if (!route || !this.board()) return;

    const ended = !!document.querySelector('.round__app .result-wrap');
    if ((ended && !this.sawResult) || (!ended && this.sawResult && route.kind === 'tv')) {
      this.stale = true;
      this.gap = MIN_GAP;
    }
    this.sawResult = ended;

    const running = !this.base || this.base.role !== 'finished';
    const every = route.kind === 'broadcast' ? POLL_BROADCAST : POLL_LIVE;
    const age = Date.now() - this.lastFetch;
    if (!this.loading && (!this.base || this.stale || (running && age > every)) && age > this.gap) void this.load(route);
    if (this.base) this.sync();
  }

  private async load(route: NonNullable<Route>): Promise<void> {
    this.loading = true;
    this.gap = this.stale ? Math.min(this.gap * 2, 15_000) : MIN_GAP;
    this.stale = false;
    this.lastFetch = Date.now();
    const path = this.path;
    try {
      let next: GameState;
      if (route.kind === 'broadcast') {
        const r = await fetch(`/study/${route.round}/${route.chapter}.pgn`);
        if (!r.ok) throw new Error(String(r.status));
        next = stateFromPgn(await r.text(), route.chapter);
      } else {
        const r = await fetch(route.path, { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as RoundJson;
        if (!j.game?.id || !j.player || (route.kind === 'game' && j.game.id !== route.id)) throw new Error('not a game');
        next = stateFromRound(j);
        if (next.role === 'finished') {
          const pgn = await fetch(`/game/export/${j.game.id}?clocks=1&evals=0`).then((x) => (x.ok ? x.text() : ''));
          if (pgn) {
            const full = stateFromPgn(pgn, j.game.id);
            next = { ...next, clocks: full.clocks, sans: full.sans.length ? full.sans : next.sans };
          }
        }
      }
      if (path !== this.path) return;
      if (this.base?.gameId !== next.gameId) this.lastPly = Number.MAX_SAFE_INTEGER;
      this.base = next;
      this.line = buildLine(next.sans, next.initialFen);
      this.sync();
    } catch {
      if (path === this.path && !this.base) this.emit({ ...emptyState(SITE), role: 'unknown', gameId: path });
    } finally {
      this.loading = false;
    }
  }

  private sync(): void {
    const s = this.base!;
    let line = this.line!;
    const wrap = this.board()?.closest<HTMLElement>('.cg-wrap');
    if (!wrap) return;
    const flipped = wrap.classList.contains('orientation-black');
    if (s.role === 'playing') {
      // Nothing about the position leaves this file while you are playing.
      this.emit({ ...s, sans: [], ply: null, flipped });
      return;
    }

    if (s.role === 'spectating') {
      const dom = moveElements(document).map((e) => (e.querySelector('san') ?? e).textContent!.trim());
      const same = (a: string[], b: string[]) => a.every((x, i) => x.replace(/[+#]/g, '') === b[i]?.replace(/[+#]/g, ''));
      const known = line.plies.map((p) => p.san);
      if (dom.length !== known.length || !same(dom, known)) {
        if (dom.length > known.length && same(known, dom)) {
          const grown = buildLine(dom, s.initialFen);
          if (grown.brokenAt === undefined) line = this.line = grown;
        } else if (dom.length) this.stale = true; // takeback, or TV moved on to another game
      }
    }

    const shown = readBoard(wrap);
    if (!shown) return;
    let ply = findPly(line.fens, shown, Math.min(this.lastPly, line.fens.length - 1));
    let variationFen: string | undefined;
    if (ply === null) {
      const last = line.fens.length - 1;
      const next = s.role === 'spectating' ? moveTo(line.fens[last], shown) : null;
      if (next) {
        line = this.line = buildLine([...line.plies.map((p) => p.san), next.san], s.initialFen);
        ply = last + 1;
      } else {
        const from = line.fens[Math.min(this.lastPly, last)];
        variationFen = this.variation(from, shown);
        if (!variationFen) {
          if (s.role === 'spectating') this.stale = true;
          return;
        }
      }
    }
    if (ply !== null) {
      if (!this.stale) this.gap = MIN_GAP;
      this.lastPly = ply;
      this.variationHead = undefined;
    }
    this.emit({ ...s, sans: line.plies.map((p) => p.san), ply, variationFen, flipped });
  }

  private variationHead?: string;

  /** Follows moves tried on the analysis board, one at a time. */
  private variation(from: string, shown: string): string | undefined {
    if (this.variationHead?.split(' ')[0] === shown) return this.variationHead;
    const hit = (this.variationHead && moveTo(this.variationHead, shown)) || moveTo(from, shown);
    if (hit) this.variationHead = hit.after;
    return hit?.after;
  }
}
