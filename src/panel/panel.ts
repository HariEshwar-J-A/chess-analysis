import {
  annotatedPgn, buildReport, formatEval, lineWin, QUALITY, toSan, type MoveReview, type Quality, type Report,
} from '../core/analysis';
import { engineAllowed, judge, type ActiveGame, type Verdict } from '../core/fairplay';
import { buildLine, type Line as GameLine } from '../core/game';
import { START_FEN, type Arrow, type FromPanel, type GameState, type Theme, type ToPanel } from '../core/types';
import { Analyzer } from '../engine/analyzer';
import { workerTransport } from '../engine/uci';
import { drawBoard } from './board';
import { $, fill, h, svg } from './dom';
import { Archive, outcomeFor, stateFromApi, type ApiGame } from './games';

const DEPTHS = { quick: 12, standard: 16, deep: 20 } as const;
type Strength = keyof typeof DEPTHS;
const DEFAULTS = { strength: 'standard' as Strength, arrows: true, autoOpen: true };
type View = 'position' | 'report' | 'settings';

let settings = { ...DEFAULTS };
let state: GameState | null = null;
let active: ActiveGame[] = [];
let verdict: Verdict = judge(null, []);
let line: GameLine = buildLine([], START_FEN);
let report: Report | null = null;
let view: View = 'position';
let engineError = '';
let port: chrome.runtime.Port | null = null;

/** The game on the page, and the old game opened from the list, if any. The old one is shown first. */
let page: GameState | null = null;
let old: GameState | null = null;
let full = false;
/** Where the user has stepped to in the full view; null follows the page. */
let stepped: number | null = null;
let flip = false;
let theme: Theme | null = null;

let user = '';
let archive: Archive | null = null;
let listNote = '';
let loading = false;

const analyzer = new Analyzer({
  depth: DEPTHS.standard,
  workers: Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2))),
  makeTransport: () => workerTransport(chrome.runtime.getURL('engine/stockfish.js'), (e) => {
    engineError = e;
    schedule();
  }),
  onChange: () => schedule(),
});

const send = (m: FromPanel) => port?.postMessage(m);

/** Works out what to show from the page, the opened game and the stepping in the full view. */
function refresh(): void {
  const base = old ?? page;
  if (!base) {
    state = null;
    return apply();
  }
  accept(stepped !== null && full ? { ...base, ply: Math.min(stepped, base.sans.length), variationFen: undefined } : base);
}

function accept(next: GameState): void {
  const reset = !state || next.gameId !== state.gameId || next.initialFen !== state.initialFen || next.site !== state.site;
  state = next;
  apply(reset);
}

function apply(reset = false): void {
  verdict = judge(state, active, page?.role);
  const open = engineAllowed(verdict);
  if (open && state) {
    if (reset || state.sans.length !== line.plies.length || state.sans.at(-1) !== line.plies.at(-1)?.san) {
      try {
        line = buildLine(state.sans, state.initialFen);
      } catch {
        verdict = { mode: 'locked', message: 'This starting position is not one the engine can read.' };
      }
    }
  }
  const allowed = engineAllowed(verdict);
  if (allowed && state) {
    analyzer.setGate(true);
    analyzer.setGame(line.fens, { reset, newestFirst: verdict.mode === 'live' });
    analyzer.focus(shownFen());
  } else {
    analyzer.setGate(false);
    if (reset) analyzer.setGame([], { reset: true, newestFirst: false });
  }
  schedule();
}

const shownFen = (): string => state?.variationFen ?? line.fens[Math.min(state?.ply ?? line.fens.length - 1, line.fens.length - 1)];

let queued = false;
function schedule(): void {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    render();
  }, 80);
}

function render(): void {
  document.body.className = full ? 'full' : 'docked';
  if (full) renderGames();
  const ok = engineAllowed(verdict);
  $('notice').hidden = ok;
  $('content').hidden = !ok;
  if (!ok || !state) {
    $('notice').textContent = verdict.message;
    report = null;
    sendArrows([]);
    // A locked game shows nothing, not even its position.
    renderStage(START_FEN, undefined, []);
    return;
  }
  report = buildReport(line, analyzer.evalOf, state.clocks, state.timeControl);
  renderPlayers();
  renderTabs();
  for (const v of ['position', 'report', 'settings'] as View[]) $(`view-${v}`).hidden = v !== view;
  renderPosition();
  if (view === 'report') renderReport();
  if (view === 'settings') renderSettings();
  renderFooter();
}

function renderPlayers(): void {
  const s = state!, r = report!;
  fill($('players'), [s.players, s.result, r.opening, verdict.mode], () => {
    const [w, b] = s.result === '*' ? ['', ''] : s.result.split('-').map((x) => x.replace('1/2', '½'));
    const row = (c: 'w' | 'b', name: string, elo?: string) => h('div', { class: 'player' }, h('i', { class: `disc ${c}` }), h('span', { title: name }, name), h('span', { class: 'elo' }, elo));
    return [
      row('w', s.players.white, s.players.whiteElo),
      h('div', { class: verdict.mode === 'live' ? 'live' : 'score' }, verdict.mode === 'live' ? '● Live' : w),
      row('b', s.players.black, s.players.blackElo),
      h('div', { class: 'score' }, b),
      r.opening ? h('div', { class: 'opening' }, `${r.opening.eco} ${r.opening.name}`) : null,
    ];
  });
}

function renderTabs(): void {
  fill($('tabs'), view, () => (['position', 'report', 'settings'] as View[]).map((v) =>
    h('button', { role: 'tab', 'aria-selected': v === view ? 'true' : 'false', click: () => ((view = v), schedule()) },
      { position: 'Position', report: 'Game report', settings: 'Settings' }[v])));
}

const badge = (q: Quality) => h('span', { class: `q q-${q}`, title: QUALITY[q].label }, QUALITY[q].glyph);
const moveNo = (m: { ply: number; color: 'w' | 'b' }) => {
  const first = Number(line.initialFen.split(' ')[5]) || 1;
  const offset = line.initialFen.split(' ')[1] === 'b' ? 1 : 0;
  return `${first + Math.floor((m.ply - 1 + offset) / 2)}${m.color === 'w' ? '.' : '…'}`;
};

function renderPosition(): void {
  const s = state!, r = report!;
  const fen = shownFen();
  const ev = analyzer.current();
  const top = ev?.lines[0];
  const pct = top ? lineWin(top) : 50;
  fill($('evalrow'), [top?.cp, top?.mate, ev?.depth, engineError], () => [
    h('strong', {}, formatEval(top)),
    h('div', { class: 'bar', role: 'img', 'aria-label': `White's winning chances ${Math.round(pct)}%` }, h('i', { style: `width:${pct}%` })),
    h('span', { class: engineError ? 'error' : 'depth' }, engineError || (ev ? (ev.depth >= 99 ? 'final' : `depth ${ev.depth}`) : 'thinking…')),
  ]);
  fill($('lines'), [fen, ev?.lines], () => (ev?.lines ?? []).filter((l) => l.pv.length).slice(0, 3).map((l) =>
    h('div', { class: 'pv' }, h('b', {}, formatEval(l)), h('span', {}, toSan(fen, l.pv, 10).join(' ')))));

  const m = s.ply ? r.moves[s.ply - 1] : null;
  fill($('insight'), [s.ply, m, !!s.variationFen, line.plies.length], () => {
    if (s.variationFen) return [h('div', { class: 'head' }, 'Side line'), h('p', {}, 'You are off the game. The engine follows the board.')];
    if (!s.ply) return [h('div', { class: 'head' }, 'Starting position'), h('p', {}, 'Step through the moves to see what each one did.')];
    if (!m) return [h('div', { class: 'head' }, `${moveNo({ ply: s.ply, color: line.plies[s.ply - 1]?.color ?? 'w' })} ${line.plies[s.ply - 1]?.san ?? ''}`), h('p', {}, 'Looking at this move…')];
    const t = m.seconds !== undefined ? ` · ${m.seconds < 10 ? m.seconds.toFixed(1) : Math.round(m.seconds)}s` : '';
    return [
      h('div', { class: 'head' }, badge(m.quality), `${moveNo(m)} ${m.san}`, h('span', { class: 'muted', style: 'font-weight:400' }, `${QUALITY[m.quality].label}${t}`)),
      h('p', {}, m.comment),
    ];
  });

  drawGraph();
  const rebuilt = fill($('moves'), [line.plies.map((p) => p.san), r.moves.map((x) => x?.quality), s.ply], () => {
    const out: Node[] = [];
    line.plies.forEach((p, i) => {
      if (p.color === 'w' || i === 0) out.push(h('span', { class: 'n' }, moveNo({ ply: i + 1, color: 'w' })));
      if (i === 0 && p.color === 'b') out.push(h('span', {}, '…'));
      const q = r.moves[i]?.quality;
      const mark = q && QUALITY[q].nag ? h('i', { class: `q-${q}` }, QUALITY[q].glyph) : null;
      out.push(h('button', { 'aria-current': s.ply === i + 1 ? 'true' : undefined, click: () => jump(i + 1) }, p.san, mark));
    });
    return out;
  });
  if (rebuilt) {
    const cur = $('moves').querySelector<HTMLElement>('[aria-current]');
    if (cur) $('moves').scrollTop = cur.offsetTop - $('moves').offsetTop - 80;
  }

  const arrows: Arrow[] = [];
  const arrowOf = (uci: string, kind: Arrow['kind']) => arrows.push({ from: uci.slice(0, 2), to: uci.slice(2, 4), kind });
  if (settings.arrows && ev && ev.depth >= 8) {
    if (ev.lines[1]?.pv[0] && Math.abs(lineWin(ev.lines[0]) - lineWin(ev.lines[1])) < 5) arrowOf(ev.lines[1].pv[0], 'alt');
    if (ev.lines[0].pv[0]) arrowOf(ev.lines[0].pv[0], 'best');
  }
  sendArrows(arrows);
  renderStage(fen, s.ply ? line.plies[s.ply - 1]?.uci : undefined, arrows, pct);
}

let lastArrows = '';
function sendArrows(arrows: Arrow[]): void {
  const key = JSON.stringify([arrows, state?.flipped]);
  if (key === lastArrows) return;
  lastArrows = key;
  send({ type: 'arrows', arrows });
}

function jump(ply: number): void {
  if (!full) return send({ type: 'jump', ply });
  const end = line.plies.length;
  const to = Math.max(0, Math.min(ply, end));
  // Stepping to the end of the page's game picks up following it again.
  stepped = !old && to === end ? null : to;
  if (stepped === null && page && page.ply !== end) stepped = to;
  refresh();
}

const step = (d: number) => jump((state?.ply ?? line.plies.length) + d);

function renderStage(fen: string, last: string | undefined, arrows: Arrow[], pct = 50): void {
  if (!full) return;
  const flipped = !!state?.flipped !== flip;
  drawBoard($('board'), { fen, last, arrows, flipped, theme });
  const gauge = $('gauge');
  gauge.classList.toggle('flipped', flipped);
  (gauge.firstElementChild as HTMLElement).style.height = `${pct}%`;
  const s = engineAllowed(verdict) ? state : null;
  const name = (c: 'white' | 'black') => (s ? [h('b', {}, s.players[c]), h('span', { class: 'muted' }, s.players[`${c}Elo`] ? ` (${s.players[`${c}Elo`]})` : ''), clockOf(c)] : [h('b', {}, '\u00a0')]);
  const clockOf = (c: 'white' | 'black') => {
    const i = (s?.ply ?? 0) - 1;
    const at = i >= 0 && line.plies[i]?.color !== c[0] ? i - 1 : i;
    const t = s?.clocks?.[at];
    return t === undefined ? null : h('time', {}, `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`);
  };
  fill($('top'), [s?.players, s?.ply, flipped, s?.clocks?.length], () => name(flipped ? 'white' : 'black'));
  fill($('bottom'), [s?.players, s?.ply, flipped, s?.clocks?.length], () => name(flipped ? 'black' : 'white'));
  fill($('nav'), 'nav', () => [
    h('button', { click: () => jump(0), 'aria-label': 'First move' }, '⏮\uFE0E'), h('button', { click: () => step(-1), 'aria-label': 'Previous move' }, '◀\uFE0E'),
    h('button', { click: () => step(1), 'aria-label': 'Next move' }, '▶\uFE0E'), h('button', { click: () => jump(Infinity), 'aria-label': 'Last move' }, '⏭\uFE0E'),
    h('button', { click: () => { flip = !flip; schedule(); }, 'aria-label': 'Flip board' }, '⇅\uFE0E'),
  ]);
}

async function loadGames(): Promise<void> {
  if (!user || loading) return;
  if (archive?.user !== user) archive = new Archive(user);
  const mine = archive;
  loading = true;
  listNote = '';
  schedule();
  try {
    await mine.load();
    if (!mine.games.length) listNote = 'No finished games yet.';
  } catch (e) {
    if (mine === archive) listNote = (e as Error).message;
  }
  loading = false;
  if (mine !== archive) void loadGames();
  schedule();
}

function setUser(name: string): void {
  if (!name || name.toLowerCase() === user.toLowerCase()) return;
  user = name;
  archive = null;
  if (full) void loadGames();
  schedule();
}

function openOld(g: ApiGame | null): void {
  try {
    old = g ? stateFromApi(g, user) : null;
    stepped = g ? 0 : null;
    flip = false;
    listNote = '';
    refresh();
  } catch (e) {
    listNote = (e as Error).message;
    schedule();
  }
}

function renderGames(): void {
  const onPage = page && (page.role === 'finished' || page.role === 'spectating') ? page : null;
  fill($('games'), [user, archive?.games.length, archive?.more, listNote, loading, old?.gameId, onPage?.gameId, onPage?.role], () => {
    const out: Node[] = [];
    if (onPage) {
      out.push(h('h2', {}, 'On this page'), h('button', { class: 'game', 'aria-current': old ? undefined : 'true', click: () => openOld(null) },
        h('span', { class: 'who' }, `${onPage.players.white} vs ${onPage.players.black}`),
        h('span', { class: onPage.role === 'spectating' ? 'live' : 'muted' }, onPage.role === 'spectating' ? '● Live now' : onPage.result.replace(/1\/2/g, '½'))));
    }
    const input = h('input', { type: 'text', placeholder: 'Your Chess.com username', 'aria-label': 'Chess.com username', value: user }) as HTMLInputElement;
    const form = h('form', { submit: (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      setUser(name);
      void chrome.storage.local.set({ user: name });
    } }, input, h('button', { class: 'primary' }, 'Show'));
    out.push(h('h2', {}, 'Your games'), form);
    for (const g of archive?.games ?? []) {
      const me = g.white.username.toLowerCase() === user.toLowerCase();
      const them = me ? g.black : g.white;
      const won = outcomeFor(g, user);
      out.push(h('button', { class: 'game', 'aria-current': old?.gameId === g.url ? 'true' : undefined, click: () => openOld(g) },
        h('i', { class: `res ${won}`, title: { win: 'Won', loss: 'Lost', draw: 'Drawn' }[won] }, { win: '+', loss: '−', draw: '=' }[won]),
        h('span', { class: 'who' }, h('i', { class: `disc ${me ? 'w' : 'b'}`, title: me ? 'You had White' : 'You had Black' }), `${them.username} (${them.rating})`),
        h('span', { class: 'muted' }, `${g.time_class[0].toUpperCase()}${g.time_class.slice(1)} · ${new Date(g.end_time * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`)));
    }
    if (loading) out.push(h('p', { class: 'muted', role: 'status' }, 'Loading games…'));
    else if (listNote) out.push(h('p', { class: 'error', role: 'status' }, listNote));
    if (archive?.games.length && archive.more && !loading) out.push(h('button', { class: 'more', click: () => void loadGames() }, 'Load older games'));
    return out;
  });
}

function wear(t: Theme): void {
  theme = t;
  for (const [k, v] of Object.entries(t.colors)) document.documentElement.style.setProperty(`--${k}`, v);
  if (t.headingFont && ![...document.fonts].some((f) => f.family.includes('Chess Sans'))) {
    const f = new FontFace('Chess Sans', `url("${t.headingFont}")`, { weight: '600 900' });
    document.fonts.add(f);
    void f.load().catch(() => {});
  }
  schedule();
}

function drawGraph(): void {
  const s = state!, r = report!;
  const evs = line.fens.map((f) => analyzer.evalOf(f));
  const wins = evs.map((e) => (e ? lineWin(e.lines[0]) : null));
  fill($('graph'), [wins, r.moves.map((m) => m?.quality), s.ply], () => {
    const n = Math.max(1, wins.length - 1);
    const x = (i: number) => (i / n) * 1000;
    const y = (w: number) => 100 - w;
    let d = '', last = 50;
    wins.forEach((w, i) => {
      last = w ?? last;
      d += `L${x(i).toFixed(1)},${y(last).toFixed(1)}`;
    });
    const g = svg('svg', { viewBox: '0 0 1000 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': "White's winning chances through the game" },
      svg('path', { d: `M0,100${d}L1000,100Z`, fill: 'var(--white-side)' }),
      svg('line', { x1: 0, x2: 1000, y1: 50, y2: 50, stroke: '#8a8d92', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }));
    if (s.ply !== null) g.append(svg('line', { x1: x(s.ply), x2: x(s.ply), y1: 0, y2: 100, stroke: '#4a8fd6', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
    const dots = r.moves.filter((m): m is MoveReview => !!m && (m.quality === 'blunder' || m.quality === 'mistake' || m.quality === 'brilliant')).map((m) =>
      h('i', { class: `q-${m.quality}`, style: `position:absolute;width:8px;height:8px;margin:-4px;border-radius:50%;background:var(--c);box-shadow:0 0 0 2px var(--bg);pointer-events:none;left:${x(m.ply) / 10}%;top:${(y(wins[m.ply] ?? 50) / 100) * 84}px` }));
    const tip = h('div', { class: 'tip', hidden: true });
    const at = (e: MouseEvent) => {
      const b = g.getBoundingClientRect();
      return Math.max(0, Math.min(n, Math.round(((e.clientX - b.left) / b.width) * n)));
    };
    g.addEventListener('mousemove', (e) => {
      const i = Math.min(at(e as MouseEvent), line.plies.length);
      const p = line.plies[i - 1];
      tip.hidden = false;
      tip.style.left = `${Math.max(16, Math.min(84, x(i) / 10))}%`;
      tip.textContent = `${p ? `${moveNo({ ply: i, color: p.color })} ${p.san}` : 'Start'}  ${formatEval(evs[i]?.lines[0])}`;
    });
    g.addEventListener('mouseleave', () => (tip.hidden = true));
    g.addEventListener('click', (e) => jump(at(e as MouseEvent)));
    return [g, ...dots, tip];
  });
}

const pctText = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toFixed(1));

function renderReport(): void {
  const s = state!, r = report!;
  const { done, total } = analyzer.progress;
  fill($('view-report'), [r.moves, done, total, verdict.mode], () => {
    const table = (head: string, rows: [Node | string, string | number, string | number][]) =>
      h('table', {}, h('tr', {}, h('th', {}, head), h('th', {}, 'White'), h('th', {}, 'Black')), ...rows.map((c) => h('tr', {}, ...c.map((x) => h('td', {}, x)))));
    const kinds: Quality[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'blunder'];
    const label = (q: Quality) => h('span', {}, badge(q), QUALITY[q].label);
    const phases = (['opening', 'middlegame', 'endgame'] as const).filter((p) => r.white.phases[p] !== undefined || r.black.phases[p] !== undefined);
    const timed = r.moves.filter((m): m is MoveReview => m?.seconds !== undefined);
    const time = (c: 'w' | 'b') => timed.filter((m) => m.color === c);
    const avg = (c: 'w' | 'b') => (time(c).length ? `${(time(c).reduce((a, m) => a + m.seconds!, 0) / time(c).length).toFixed(1)}s` : '–');
    const longest = (c: 'w' | 'b') => {
      const m = time(c).sort((a, b) => b.seconds! - a.seconds!)[0];
      return m ? `${m.san} ${Math.round(m.seconds!)}s` : '–';
    };
    const startClock = Number(/^(\d+)/.exec(s.timeControl ?? '')?.[1] ?? 0);
    const rushed = (c: 'w' | 'b') => time(c).filter((m) => startClock && s.clocks![m.ply - 1] < startClock * 0.1 && /mistake|blunder/.test(m.quality)).length;
    return [
      done < total ? h('p', { class: 'progress', role: 'status' }, `Analysed ${done} of ${total} positions. Numbers settle as this finishes.`) : null,
      h('div', { class: 'acc' }, ...(['white', 'black'] as const).map((c) => h('div', {}, h('span', { class: 'muted' }, `${s.players[c]} accuracy`), h('strong', {}, pctText(r[c].accuracy)),
        h('span', { class: 'muted' }, r[c].acpl === null ? '' : `${Math.round(r[c].acpl!)} centipawns lost per move`)))),
      h('h2', {}, 'Key moments'),
      ...(r.keyMoments.length ? r.keyMoments.map((m) => h('button', { class: 'moment', click: () => { jump(m.ply); view = 'position'; schedule(); } }, badge(m.quality), h('span', {}, `${moveNo(m)} ${m.san}`), h('p', {}, m.comment)))
        : [h('p', { class: 'muted' }, done < total ? 'None found yet.' : 'No big swings: a steady game from both sides.')]),
      h('h2', {}, 'Moves'), table('', kinds.map((q) => [label(q), r.white.counts[q], r.black.counts[q]])),
      ...(phases.length ? [h('h2', {}, 'Accuracy by phase'), table('', phases.map((p) => [p[0].toUpperCase() + p.slice(1), pctText(r.white.phases[p]), pctText(r.black.phases[p])]))] : []),
      ...(timed.length ? [h('h2', {}, 'Clock'), table('', [['Average per move', avg('w'), avg('b')], ['Longest think', longest('w'), longest('b')], ['Errors with under 10% of the clock', rushed('w'), rushed('b')]])] : []),
    ];
  });
}

function renderSettings(): void {
  fill($('view-settings'), settings, () => {
    const select = h('select', { change: (e) => void save({ strength: (e.target as HTMLSelectElement).value as Strength }) },
      ...(Object.keys(DEPTHS) as Strength[]).map((k) => h('option', { value: k, selected: k === settings.strength }, `${k[0].toUpperCase()}${k.slice(1)} (depth ${DEPTHS[k]})`)));
    const box = (key: 'arrows' | 'autoOpen', text: string) => h('label', { class: 'set' }, text,
      h('input', { type: 'checkbox', checked: settings[key], change: (e) => void save({ [key]: (e.target as HTMLInputElement).checked }) }));
    return [
      h('label', { class: 'set' }, 'Game analysis strength', select),
      box('arrows', "Draw the engine's move on the board"),
      box('autoOpen', 'Open by itself when a game can be analysed'),
      h('p', { class: 'muted' }, 'While you are playing, analysis is off in every tab. That is not a setting.'),
    ];
  });
}

async function save(change: Partial<typeof settings>): Promise<void> {
  settings = { ...settings, ...change };
  analyzer.setDepth(DEPTHS[settings.strength]);
  schedule();
  await chrome.storage.local.set(settings);
}

function renderFooter(): void {
  const { done, total } = analyzer.progress;
  fill($('footer'), [done, total, verdict.mode], () => [
    h('span', {}, done < total ? `Analysing ${done}/${total}` : 'Stockfish 19 lite, on your computer'),
    h('button', { class: 'link', click: (e) => void copyPgn(e.target as HTMLElement) }, 'Copy annotated PGN'),
  ]);
}

async function copyPgn(btn: HTMLElement): Promise<void> {
  const s = state!;
  const tags: Record<string, string> = { Event: 'Analysed game', Site: old ? old.gameId : s.site, White: s.players.white, Black: s.players.black, Result: s.result };
  if (s.players.whiteElo) tags.WhiteElo = s.players.whiteElo;
  if (s.players.blackElo) tags.BlackElo = s.players.blackElo;
  if (report?.opening) Object.assign(tags, { ECO: report.opening.eco, Opening: report.opening.name });
  const text = annotatedPgn(tags, line, report!, analyzer.evalOf);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // The clipboard API can be blocked inside a frame; the older route still works on a click.
    const t = h('textarea', { style: 'position:fixed;opacity:0' }) as HTMLTextAreaElement;
    t.value = text;
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  btn.textContent = 'Copied';
  setTimeout(() => (btn.textContent = 'Copy annotated PGN'), 1500);
}

async function start(): Promise<void> {
  settings = { ...DEFAULTS, ...((await chrome.storage.local.get(DEFAULTS)) as typeof DEFAULTS) };
  analyzer.setDepth(DEPTHS[settings.strength]);
  user = String((await chrome.storage.local.get({ user: '' })).user);
  active = ((await chrome.storage.session.get('active')) as { active?: ActiveGame[] }).active ?? [];
  chrome.storage.session.onChanged.addListener((c) => {
    if (!c.active) return;
    active = (c.active.newValue as ActiveGame[] | undefined) ?? [];
    apply();
  });
  const visible = () => analyzer.setPaused(document.hidden);
  document.addEventListener('visibilitychange', visible);
  visible();

  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) return;
  port = chrome.tabs.connect(tab.id, { name: 'kibitz-panel', frameId: 0 });
  port.onMessage.addListener((m: ToPanel) => {
    if (m.type === 'state') {
      if (page && m.state.gameId !== page.gameId) stepped = old ? stepped : null;
      page = m.state;
      refresh();
    } else if (m.type === 'theme') wear(m.theme);
    else if (m.type === 'account') setUser(m.user ?? '');
    else {
      full = m.full;
      if (!full) old = stepped = null;
      else if (user && !archive) void loadGames();
      document.body.className = full ? 'full' : 'docked';
      if (state || page) refresh();
      schedule();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (/INPUT|SELECT/.test((e.target as Element).tagName)) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'Escape' && full) send({ type: 'view', full: false });
    else return;
    e.preventDefault();
  });
  port.onDisconnect.addListener(() => {
    port = null;
    analyzer.setGate(false);
  });
}

void start();
