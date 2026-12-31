import { Chess } from 'chess.js';
import type { PositionEval } from '../core/types';
import { Engine, type Transport } from './uci';

export interface AnalyzerOptions {
  depth: number;
  workers: number;
  makeTransport: () => Transport;
  onChange: () => void;
}

const FOCUS_LINES = 3;
const FOCUS_DEPTH = 24;
const FOCUS_TIME = 20_000;

/** Checkmate and drawn-by-rule positions need no engine. */
export function terminalEval(fen: string): PositionEval | null {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { depth: 99, lines: [{ mated: c.turn(), mate: 0, pv: [] }] };
  if (c.isStalemate() || c.isInsufficientMaterial()) return { depth: 99, lines: [{ cp: 0, pv: [] }] };
  return null;
}

/**
 * Evaluates every position of a game in the background while keeping one engine on the position
 * being looked at. Nothing runs, and nothing can be read back, while the gate is shut.
 */
export class Analyzer {
  private evals = new Map<string, PositionEval>();
  private game: string[] = [];
  private focusFen: string | null = null;
  private focusEval: { fen: string; ev: PositionEval } | null = null;
  private open = false;
  private paused = false;
  private epoch = 0;
  private focusEpoch = 0;
  private focusEngine: Engine | null = null;
  private batch: { engine: Engine; busy: boolean }[] = [];
  private inFlight = new Set<string>();
  private newestFirst = false;

  constructor(private o: AnalyzerOptions) {}

  setGate(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    if (!open) this.shutdown();
    else this.resume();
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (paused) this.shutdown();
    else this.resume();
  }

  setDepth(depth: number): void {
    if (depth === this.o.depth) return;
    this.o.depth = depth;
    if (this.running) this.pump();
  }

  /** A different game starts from nothing; more moves in the same one keep what is known. */
  setGame(fens: string[], opts: { reset: boolean; newestFirst: boolean }): void {
    if (opts.reset) {
      this.evals.clear();
      this.focusEval = null;
      this.shutdown();
    }
    this.newestFirst = opts.newestFirst;
    this.game = fens;
    this.resume();
  }

  focus(fen: string | null): void {
    if (fen === this.focusFen) return;
    this.focusFen = fen;
    this.startFocus();
  }

  evalOf = (fen: string): PositionEval | undefined => (this.open ? this.evals.get(fen) : undefined);

  /** Best known analysis of the position being looked at, with several lines. */
  current(): PositionEval | undefined {
    if (!this.open || !this.focusFen) return undefined;
    if (this.focusEval?.fen === this.focusFen) return this.focusEval.ev;
    return this.evals.get(this.focusFen);
  }

  get progress(): { done: number; total: number } {
    return { done: this.game.filter((f) => this.isDone(f)).length, total: this.game.length };
  }

  dispose(): void {
    this.open = false;
    this.shutdown();
  }

  private get running(): boolean {
    return this.open && !this.paused;
  }

  private isDone(fen: string): boolean {
    return (this.evals.get(fen)?.depth ?? 0) >= this.o.depth;
  }

  private shutdown(): void {
    this.epoch++;
    this.focusEpoch++;
    this.focusEngine?.close();
    this.focusEngine = null;
    this.batch.forEach((b) => b.engine.close());
    this.batch = [];
    this.inFlight.clear();
  }

  private resume(): void {
    if (!this.running) return;
    this.startFocus();
    this.pump();
  }

  private store(fen: string, ev: PositionEval): void {
    const old = this.evals.get(fen);
    if (!old || ev.depth >= old.depth) this.evals.set(fen, ev);
  }

  private startFocus(): void {
    const token = ++this.focusEpoch;
    this.focusEngine?.stop();
    const fen = this.focusFen;
    if (!this.running || !fen) return;
    const done = terminalEval(fen);
    if (done) {
      this.store(fen, done);
      this.focusEval = { fen, ev: done };
      this.o.onChange();
      return;
    }
    if (this.focusEval?.fen === fen && this.focusEval.ev.depth >= FOCUS_DEPTH) return;
    this.focusEngine ??= new Engine(this.o.makeTransport());
    const known = this.evals.get(fen);
    void this.focusEngine
      .search(fen, { depth: FOCUS_DEPTH, multipv: FOCUS_LINES, movetime: FOCUS_TIME }, () => token !== this.focusEpoch, (ev) => {
        if (token !== this.focusEpoch) return;
        // Don't replace a finished evaluation with the first shallow iterations.
        if (known && ev.depth < Math.min(known.depth, 12)) return;
        this.focusEval = { fen, ev };
        if (ev.depth >= this.o.depth && ev.lines.length > 1) this.store(fen, ev);
        this.o.onChange();
      });
  }

  private next(): string | null {
    const order = this.newestFirst ? [...this.game].reverse() : this.game;
    return order.find((f) => !this.isDone(f) && !this.inFlight.has(f)) ?? null;
  }

  private pump(): void {
    if (!this.running) return;
    for (const f of this.game) {
      if (this.evals.has(f)) continue;
      const t = terminalEval(f);
      if (t) this.evals.set(f, t);
    }
    while (this.batch.length < this.o.workers && this.next()) {
      if (this.batch.some((b) => !b.busy)) break;
      this.batch.push({ engine: new Engine(this.o.makeTransport()), busy: false });
      void this.work(this.batch.at(-1)!);
    }
    for (const b of this.batch) if (!b.busy) void this.work(b);
  }

  private async work(slot: { engine: Engine; busy: boolean }): Promise<void> {
    if (slot.busy) return;
    slot.busy = true;
    const epoch = this.epoch;
    for (let fen = this.next(); fen && epoch === this.epoch; fen = this.next()) {
      this.inFlight.add(fen);
      const ev = await slot.engine.search(fen, { depth: this.o.depth, multipv: 2 }, () => epoch !== this.epoch);
      if (epoch !== this.epoch) return;
      this.inFlight.delete(fen);
      // A search can finish below the asked depth only when the position is solved (forced mate).
      if (ev) this.store(fen, { ...ev, depth: Math.max(ev.depth, this.o.depth) });
      else this.store(fen, { depth: this.o.depth, lines: [{ cp: 0, pv: [] }] });
      this.o.onChange();
    }
    slot.busy = false;
  }
}
