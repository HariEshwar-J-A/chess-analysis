import type { Arrow } from '../core/types';

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.win, .pill { position: fixed; z-index: 2147483000; font: 13px/1.4 system-ui, sans-serif; color: #f1efe9; }
.win { display: flex; flex-direction: column; background: #1d1f22; border: 1px solid #3a3d42; border-radius: 10px;
  box-shadow: 0 12px 40px rgb(0 0 0 / .45); overflow: hidden; resize: both; min-width: 300px; min-height: 260px; max-width: 96vw; max-height: 96vh; }
.bar { display: flex; align-items: center; gap: 6px; height: 34px; padding: 0 6px 0 12px; background: #26292d; cursor: move; user-select: none; touch-action: none; flex: none; }
.bar b { font-weight: 600; flex: 1; letter-spacing: .01em; }
button { all: unset; cursor: pointer; width: 26px; height: 24px; text-align: center; border-radius: 5px; color: #c9c6bd; }
button:hover { background: #3a3d42; color: #fff; }
button:focus-visible { outline: 2px solid #6fb1ff; }
iframe { flex: 1; width: 100%; border: 0; background: #1d1f22; }
.dragging iframe { pointer-events: none; }
.pill { right: 16px; bottom: 16px; max-width: 280px; padding: 8px 14px; background: #26292d; border: 1px solid #3a3d42; border-radius: 18px; box-shadow: 0 4px 16px rgb(0 0 0 / .35); }
.pill.open { cursor: pointer; width: auto; height: auto; text-align: left; }
svg { position: fixed; z-index: 2147482000; pointer-events: none; }
[hidden] { display: none !important; }
`;

const COLOR: Record<Arrow['kind'], string> = { best: '#2f9e6e', alt: '#4a8fd6', played: '#d2583f' };

/** Everything the extension adds to a page: a window holding the panel, a pill, and board arrows. */
export class Overlay {
  private host = document.createElement('div');
  private root = this.host.attachShadow({ mode: 'closed' });
  private win = document.createElement('div');
  private pill = document.createElement('button');
  private svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private frame: HTMLIFrameElement | null = null;
  private arrows: Arrow[] = [];
  private flipped = false;
  private drawn = '';
  minimised = false;

  constructor(private board: () => HTMLElement | null, onToggle: () => void) {
    const style = document.createElement('style');
    style.textContent = CSS;
    this.win.className = 'win';
    this.win.setAttribute('role', 'complementary');
    this.win.setAttribute('aria-label', 'Kibitz analysis');
    Object.assign(this.win.style, { width: '372px', height: 'min(680px, 88vh)', right: '12px', top: '64px' });
    const bar = document.createElement('div');
    bar.className = 'bar';
    const title = document.createElement('b');
    title.textContent = 'Kibitz';
    const min = document.createElement('button');
    min.textContent = '–';
    min.title = 'Minimise';
    min.setAttribute('aria-label', 'Minimise');
    min.onclick = onToggle;
    bar.append(title, min);
    this.win.append(bar);
    this.pill.className = 'pill open';
    this.pill.onclick = onToggle;
    this.win.hidden = this.pill.hidden = true;
    this.root.append(style, this.svg, this.win, this.pill);
    this.makeDraggable(bar);
    document.documentElement.append(this.host);
    setInterval(() => this.draw(), 100);
  }

  hide(): void {
    this.closePanel();
    this.pill.hidden = true;
  }

  /** A notice with no panel behind it: the engine is not even loaded. */
  showNotice(text: string): void {
    this.closePanel();
    this.pill.hidden = false;
    this.pill.textContent = text;
  }

  showPanel(): void {
    if (!this.frame) {
      this.frame = document.createElement('iframe');
      this.frame.src = chrome.runtime.getURL('panel.html');
      this.frame.title = 'Kibitz analysis';
      this.win.append(this.frame);
    }
    this.win.hidden = this.minimised;
    this.pill.hidden = !this.minimised;
    this.pill.textContent = 'Kibitz: open analysis';
  }

  setArrows(arrows: Arrow[], flipped: boolean): void {
    this.arrows = arrows;
    this.flipped = flipped;
    this.draw();
  }

  private closePanel(): void {
    this.frame?.remove();
    this.frame = null;
    this.win.hidden = true;
    this.arrows = [];
    this.draw();
  }

  private draw(): void {
    const el = this.arrows.length && !this.minimised ? this.board() : null;
    if (!el) {
      if (this.drawn) this.svg.replaceChildren();
      this.drawn = '';
      return;
    }
    const r = el.getBoundingClientRect();
    const key = JSON.stringify([r.left, r.top, r.width, this.flipped, this.arrows]);
    if (key === this.drawn) return;
    this.drawn = key;
    Object.assign(this.svg.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.width}px` });
    this.svg.setAttribute('viewBox', '0 0 8 8');
    this.svg.replaceChildren(...this.arrows.map((a) => arrow(a, this.flipped)));
  }

  private makeDraggable(bar: HTMLElement): void {
    bar.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('button')) return;
      const r = this.win.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      bar.setPointerCapture(e.pointerId);
      this.win.classList.add('dragging');
      const move = (m: PointerEvent) => {
        const x = Math.min(Math.max(m.clientX - dx, 60 - r.width), innerWidth - 60);
        const y = Math.min(Math.max(m.clientY - dy, 0), innerHeight - 34);
        Object.assign(this.win.style, { left: `${x}px`, top: `${y}px`, right: 'auto' });
      };
      const up = () => {
        bar.removeEventListener('pointermove', move);
        this.win.classList.remove('dragging');
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up, { once: true });
      bar.addEventListener('pointercancel', up, { once: true });
    });
  }
}

export function arrow(a: Arrow, flipped: boolean): SVGElement {
  const at = (sq: string): [number, number] => {
    const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1;
    return flipped ? [7.5 - f, r + 0.5] : [f + 0.5, 7.5 - r];
  };
  const [x1, y1] = at(a.from), [x2, y2] = at(a.to);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const w = a.kind === 'best' ? 0.085 : 0.06, head = 0.34, wing = 0.2;
  const bx = x2 - ux * head, by = y2 - uy * head;
  const pts = [
    [x1 + ux * 0.3 - uy * w, y1 + uy * 0.3 + ux * w], [bx - uy * w, by + ux * w], [bx - uy * wing, by + ux * wing],
    [x2, y2], [bx + uy * wing, by - ux * wing], [bx + uy * w, by - ux * w], [x1 + ux * 0.3 + uy * w, y1 + uy * 0.3 - ux * w],
  ];
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  p.setAttribute('points', pts.map((q) => q.map((n) => n.toFixed(3)).join(',')).join(' '));
  p.setAttribute('fill', COLOR[a.kind]);
  p.setAttribute('opacity', a.kind === 'alt' ? '0.55' : '0.85');
  return p;
}
