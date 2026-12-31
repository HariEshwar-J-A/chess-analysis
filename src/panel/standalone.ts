import { arrow } from '../content/overlay';
import { importPgn, variantProblem, type ImportedGame } from '../core/game';
import { isFinalResult } from '../core/fairplay';
import type { Arrow, GameState } from '../core/types';
import { emptyState } from '../sites/adapter';
import { $, fill, h, svg } from './dom';

const GLYPH: Record<string, string> = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };

export function stateFromImport(g: ImportedGame): GameState {
  const { headers: t } = g;
  if (!isFinalResult(t.Result)) throw new Error('This game has no final result, so it may still be running. Only finished games can be imported.');
  if (!g.sans.length) throw new Error('No moves found in that PGN.');
  return {
    ...emptyState(t.Site ?? 'PGN'), role: 'finished', gameId: `pgn:${t.White}|${t.Black}|${t.UTCDate ?? t.Date}|${t.UTCTime ?? ''}|${g.sans.join(' ')}`,
    players: { white: t.White ?? 'White', black: t.Black ?? 'Black', whiteElo: t.WhiteElo, blackElo: t.BlackElo },
    result: t.Result, termination: t.Termination, timeControl: t.TimeControl, unsupportedVariant: variantProblem(t.Variant),
    initialFen: g.initialFen, sans: g.sans, clocks: g.clocks, ply: 0,
  };
}

interface Recent { label: string; result: string; pgn: string }

async function get(url: string, accept = 'application/json'): Promise<Response> {
  const r = await fetch(url, { headers: { Accept: accept } });
  if (r.status === 404) throw new Error('No player with that name.');
  if (r.status === 429) throw new Error('The site asked us to slow down. Try again in a minute.');
  if (!r.ok) throw new Error(`The site answered with an error (${r.status}).`);
  return r;
}

async function recentGames(site: string, name: string): Promise<Recent[]> {
  const user = encodeURIComponent(name);
  if (site === 'lichess') {
    const r = await get(`https://lichess.org/api/games/user/${user}?max=20&finished=true&ongoing=false&clocks=true&opening=true`, 'application/x-chess-pgn');
    return (await r.text()).split(/\n\n\n+/).filter((p) => p.includes('[Event')).map(describe);
  }
  const { archives } = await (await get(`https://api.chess.com/pub/player/${user.toLowerCase()}/games/archives`)).json();
  if (!archives?.length) return [];
  const { games } = await (await get(String(archives.at(-1)))).json();
  return games.filter((g: { rules: string; pgn?: string }) => g.rules === 'chess' && g.pgn).slice(-20).reverse().map((g: { pgn: string }) => describe(g.pgn));
}

function describe(pgn: string): Recent {
  const tag = (k: string) => new RegExp(`^\\[${k} "([^"]*)"`, 'm').exec(pgn)?.[1] ?? '?';
  return { label: `${tag('White')} – ${tag('Black')}`, result: `${tag('Result')}  ${tag('UTCDate')}`, pgn };
}

/** The full-page view opened from the toolbar: its own board, plus PGN and username import. */
export class Standalone {
  private status = h('p', { class: 'muted', role: 'status' });
  private board = h('div', { class: 'board', role: 'img' });
  private list = h('div', { class: 'games' });
  private state: GameState | null = null;

  constructor(private onState: (s: GameState) => void) {
    document.body.classList.add('standalone');
    const text = h('textarea', { placeholder: 'Paste the PGN of a finished game', 'aria-label': 'PGN' }) as HTMLTextAreaElement;
    const name = h('input', { type: 'text', placeholder: 'Username', 'aria-label': 'Username' }) as HTMLInputElement;
    const site = h('select', { 'aria-label': 'Site' }, h('option', { value: 'lichess' }, 'Lichess'), h('option', { value: 'chesscom' }, 'Chess.com')) as HTMLSelectElement;
    const step = (d: number) => () => this.go((this.state?.ply ?? 0) + d);
    const find = async () => {
      if (!name.value.trim()) return;
      this.say('Fetching games…');
      this.list.replaceChildren();
      try {
        const games = await recentGames(site.value, name.value.trim());
        this.say(games.length ? 'Pick a game to analyse.' : 'No recent games found.');
        this.list.replaceChildren(...games.map((g) => h('button', { click: () => this.load(g.pgn) }, h('span', {}, g.label), h('span', { class: 'muted' }, g.result))));
      } catch (e) {
        this.say((e as Error).message, true);
      }
    };
    $('standalone').hidden = false;
    $('standalone').append(
      h('h1', {}, 'Kibitz'), this.board,
      h('div', { class: 'nav' },
        h('button', { click: () => this.go(0), 'aria-label': 'First move' }, '⏮'), h('button', { click: step(-1), 'aria-label': 'Previous move' }, '◀'),
        h('button', { click: step(1), 'aria-label': 'Next move' }, '▶'), h('button', { click: () => this.go(Infinity), 'aria-label': 'Last move' }, '⏭'),
        h('button', { click: () => this.state && this.set({ ...this.state, flipped: !this.state.flipped }) }, 'Flip')),
      h('div', { class: 'import' },
        h('h2', {}, 'Recent games by player'), h('div', { class: 'row' }, site, name, h('button', { class: 'primary', click: () => void find() }, 'Find games')),
        this.status, this.list,
        h('h2', {}, 'Or paste a game'), text, h('div', { class: 'row' }, h('button', { class: 'primary', click: () => this.load(text.value) }, 'Analyse'))),
    );
    name.addEventListener('keydown', (e) => e.key === 'Enter' && void find());
    document.addEventListener('keydown', (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as Element).tagName)) return;
      if (e.key === 'ArrowLeft') step(-1)();
      if (e.key === 'ArrowRight') step(1)();
    });
  }

  go(ply: number): void {
    if (this.state) this.set({ ...this.state, ply: Math.max(0, Math.min(ply, this.state.sans.length)) });
  }

  draw(fen: string, last: string | undefined, arrows: Arrow[], flipped: boolean): void {
    fill(this.board, [fen, last, arrows, flipped], () => {
      const cells: Node[] = [];
      const rows = fen.split(' ')[0].split('/').map((r) => [...r.replace(/\d/g, (d) => ' '.repeat(+d))]);
      for (let i = 0; i < 64; i++) {
        const [r, f] = flipped ? [7 - (i >> 3), 7 - (i & 7)] : [i >> 3, i & 7];
        const ch = rows[r][f];
        const sq = 'abcdefgh'[f] + (8 - r);
        const hl = last && (last.startsWith(sq) || last.slice(2, 4) === sq) ? ' sq-hl' : '';
        const piece = ch !== ' ' && h('span', { class: ch === ch.toUpperCase() ? 'pw' : 'pb' }, GLYPH[ch.toLowerCase()] + '\uFE0E');
        cells.push(h('div', { class: ((r + f) % 2 ? 'sq-d' : 'sq-l') + hl }, piece));
      }
      return [...cells, svg('svg', { viewBox: '0 0 8 8' }, ...arrows.map((a) => arrow(a, flipped)))];
    });
    this.board.setAttribute('aria-label', `Board: ${fen}`);
  }

  private set(s: GameState): void {
    this.state = s;
    this.onState(s);
  }

  private load(pgn: string): void {
    try {
      this.set(stateFromImport(importPgn(pgn)));
      this.say('');
    } catch (e) {
      const m = (e as Error).message;
      this.say(/^(This|No) /.test(m) ? m : "That doesn't read as a PGN game.", true);
    }
  }

  private say(text: string, bad = false): void {
    this.status.textContent = text;
    this.status.className = bad ? 'error' : 'muted';
  }
}
