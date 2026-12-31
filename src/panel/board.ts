import { arrow } from '../content/overlay';
import type { Arrow, Theme } from '../core/types';
import { fill, h, svg } from './dom';

const GLYPH: Record<string, string> = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };

/** The full view's own board, drawn with the user's Chess.com board and pieces. */
export function drawBoard(el: HTMLElement, o: { fen: string; last?: string; arrows: Arrow[]; flipped: boolean; theme: Theme | null }): void {
  const look = o.theme && `${o.theme.board?.length}|${o.theme.pieces.wk?.length}|${o.theme.pieces.bp?.length}`;
  fill(el, [o.fen, o.last, o.arrows, o.flipped, look], () => {
    const board = o.theme?.board;
    el.style.backgroundImage = board ? `url("${board}")` : '';
    el.classList.toggle('plain', !board);
    const rows = o.fen.split(' ')[0].split('/').map((r) => [...r.replace(/\d/g, (d) => ' '.repeat(+d))]);
    const cells = Array.from({ length: 64 }, (_, i) => {
      const [r, f] = o.flipped ? [7 - (i >> 3), 7 - (i & 7)] : [i >> 3, i & 7];
      const ch = rows[r][f];
      const sq = 'abcdefgh'[f] + (8 - r);
      const white = ch === ch.toUpperCase();
      const src = o.theme?.pieces[(white ? 'w' : 'b') + ch.toLowerCase()];
      const piece = ch === ' ' ? null : src ? h('img', { src, alt: '', draggable: 'false' }) : h('span', { class: white ? 'pw' : 'pb' }, GLYPH[ch.toLowerCase()] + '\uFE0E');
      const dark = (r + f) % 2 ? 'dark' : 'light';
      return h('div', { class: `${dark}${o.last && (o.last.startsWith(sq) || o.last.slice(2, 4) === sq) ? ' last' : ''}` },
        i % 8 === 0 && h('small', { class: 'rank' }, 8 - r), i >= 56 && h('small', { class: 'file' }, 'abcdefgh'[f]), piece);
    });
    return [...cells, svg('svg', { viewBox: '0 0 8 8' }, ...o.arrows.map((a) => arrow(a, o.flipped)))];
  });
  el.setAttribute('aria-label', `Board: ${o.fen}`);
}
